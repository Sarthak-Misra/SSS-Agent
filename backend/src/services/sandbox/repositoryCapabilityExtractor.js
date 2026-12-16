/**
 * RepositoryCapabilityExtractor
 *
 * Repository-independent static analyzer that builds a structured capability model
 * from any supported workspace (Express/Node/Mongoose, FastAPI/Flask/SQLAlchemy, etc.):
 * - API routes & HTTP methods
 * - Auth & role-based authorization middleware
 * - Models, collections, required fields, enums, unique fields, and relationships
 * - External service dependencies
 */
import fs from 'fs';
import path from 'path';

const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'venv', '.venv', 'coverage']);

function walkFiles(dir, maxFiles = 250) {
  const out = [];
  if (!dir || !fs.existsSync(dir)) return out;
  const queue = [dir];
  while (queue.length > 0 && out.length < maxFiles) {
    const cur = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (IGNORE_DIRS.has(e.name)) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) queue.push(full);
      else if (/\.(js|mjs|cjs|ts|py)$/i.test(e.name)) out.push(full);
      if (out.length >= maxFiles) break;
    }
  }
  return out;
}

function inferRolesFromMiddleware(mwText = '') {
  const roles = [];
  const lower = mwText.toLowerCase();
  if (/hospitalonly|hospital_only|requirehospital/i.test(lower)) roles.push('hospital');
  if (/adminonly|admin_only|requireadmin/i.test(lower)) roles.push('admin');
  if (/doctoronly|doctor_only|requiredoctor/i.test(lower)) roles.push('doctor');
  if (/patientonly|patient_only|requirepatient/i.test(lower)) roles.push('patient');
  const authMatch = mwText.match(/authorize(?:Roles)?\s*\(([^)]+)\)/i);
  if (authMatch) {
    for (const m of authMatch[1].matchAll(/['"]([a-zA-Z0-9_-]+)['"]/g)) {
      roles.push(m[1].toLowerCase());
    }
  }
  return [...new Set(roles)];
}

export class RepositoryCapabilityExtractor {
  static extractFromWorkspace(workspaceDir, manifest = {}) {
    const routes = [];
    const models = {};
    const externalServices = new Set(Array.isArray(manifest?.externalServices) ? manifest.externalServices : []);

    const files = walkFiles(workspaceDir);

    // 1. Discover Express mount prefixes from server.js / app.js / index.js
    const mountPrefixes = new Map();
    for (const f of files) {
      if (!/(?:server|app|index)\.(js|mjs|ts)$/i.test(f)) continue;
      let content = '';
      try { content = fs.readFileSync(f, 'utf8'); } catch { continue; }
      for (const m of content.matchAll(/app\.use\(\s*['"]([^'"]+)['"]\s*,\s*([a-zA-Z0-9_]+)/g)) {
        mountPrefixes.set(m[2].toLowerCase(), m[1]);
      }
      if (/mongoose|mongodb/i.test(content)) externalServices.add('mongodb');
      if (/cloudinary/i.test(content)) externalServices.add('cloudinary');
      if (/brevo|sendinblue|nodemailer/i.test(content)) externalServices.add('email');
      if (/stripe/i.test(content)) externalServices.add('stripe');
    }

    // 2. Parse route files (Express & FastAPI/Flask)
    for (const f of files) {
      let content = '';
      try { content = fs.readFileSync(f, 'utf8'); } catch { continue; }
      const rel = workspaceDir ? path.relative(workspaceDir, f).replace(/\\/g, '/') : f;

      // Express router.<method>('/path', mw1, mw2, handler)
      if (/routes?/i.test(rel) || /router\.(get|post|put|patch|delete)\s*\(/i.test(content)) {
        const baseName = path.basename(f, path.extname(f)).toLowerCase().replace(/routes?$/i, '');
        let prefix = '';
        for (const [varName, mountPath] of mountPrefixes.entries()) {
          if (varName.includes(baseName) || baseName.includes(varName.replace(/routes?$/i, ''))) {
            prefix = mountPath.replace(/\/$/, '');
            break;
          }
        }
        for (const m of content.matchAll(/router\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]\s*,([\s\S]{0,240}?)\)/gi)) {
          const method = m[1].toUpperCase();
          const subPath = m[2];
          const args = m[3];
          const fullPath = `${prefix}${subPath === '/' && prefix ? '' : subPath}`;
          const authRequired = /\b(protect|authenticate|requireAuth|verifyToken|jwt|authMiddleware)\b/i.test(args);
          const requiredRoles = inferRolesFromMiddleware(args);
          routes.push({
            method,
            path: fullPath.startsWith('/') ? fullPath : `/${fullPath}`,
            authRequired: authRequired || requiredRoles.length > 0,
            requiredRoles,
            file: rel,
          });
        }
      }

      // FastAPI / Flask decorators: @app.get("/path") / @router.post("/path")
      if (f.endsWith('.py')) {
        for (const m of content.matchAll(/@(?:app|router|bp)\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]([\s\S]{0,200}?)\)\s*\n\s*(?:async\s+)?def\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)/gi)) {
          const method = m[1].toUpperCase() === 'ROUTE' ? 'GET' : m[1].toUpperCase();
          const fullPath = m[2];
          const fnSig = `${m[3]} ${m[5]}`;
          const authRequired = /Depends\([^)]*(?:auth|user|token|role|current_)/i.test(fnSig);
          const requiredRoles = inferRolesFromMiddleware(fnSig);
          routes.push({
            method,
            path: fullPath,
            authRequired: authRequired || requiredRoles.length > 0,
            requiredRoles,
            file: rel,
          });
        }
      }

      // 3. Mongoose Models
      if (/mongoose\.Schema|new Schema\s*\(/i.test(content)) {
        const modelMatch = content.match(/mongoose\.model(?:<[^>]+>)?\s*\(\s*['"]([a-zA-Z0-9_]+)['"]/);
        const modelName = modelMatch?.[1] || path.basename(f, path.extname(f));
        const collection = `${modelName.toLowerCase().replace(/y$/, 'ie')}s`;
        const requiredFields = [];
        const enumFields = {};
        const uniqueFields = [];
        const refs = {};
        const fields = {};

        for (const fm of content.matchAll(/([a-zA-Z0-9_]+)\s*:\s*\{([^{}]{1,260})\}/g)) {
          const field = fm[1];
          const block = fm[2];
          const typeM = block.match(/type\s*:\s*(?:mongoose\.Schema\.Types\.)?([A-Za-z0-9_]+)/);
          if (typeM) fields[field] = typeM[1];
          if (/required\s*:\s*(?:true|\[true)/i.test(block)) requiredFields.push(field);
          if (/unique\s*:\s*true/i.test(block)) uniqueFields.push(field);
          const refM = block.match(/ref\s*:\s*['"]([a-zA-Z0-9_]+)['"]/);
          if (refM) refs[field] = refM[1];
          const enumM = block.match(/enum\s*:\s*\[([^\]]+)\]/);
          if (enumM) {
            enumFields[field] = [...enumM[1].matchAll(/['"]([^'"]+)['"]/g)].map(x => x[1]);
          }
        }
        models[modelName] = { collection, fields, requiredFields, enumFields, uniqueFields, refs, file: rel };
      }
    }

    return {
      extractedAt: new Date().toISOString(),
      routeCount: routes.length,
      routes,
      models,
      externalServices: [...externalServices],
    };
  }

  static matchRoute(capabilities, method, endpointPath) {
    if (!capabilities || !Array.isArray(capabilities.routes)) return null;
    const normMethod = String(method || '').toUpperCase();
    const cleanPath = String(endpointPath || '').split('?')[0].replace(/\/+$/, '') || '/';
    const segs = cleanPath.split('/').filter(Boolean);

    for (const r of capabilities.routes) {
      if (r.method !== normMethod) continue;
      const rSegs = String(r.path || '').split('/').filter(Boolean);
      if (rSegs.length !== segs.length) continue;
      let match = true;
      for (let i = 0; i < rSegs.length; i++) {
        if (rSegs[i].startsWith(':')) continue;
        if (rSegs[i].toLowerCase() !== segs[i].toLowerCase()) {
          match = false;
          break;
        }
      }
      if (match) return r;
    }
    return null;
  }
}

export default RepositoryCapabilityExtractor;
