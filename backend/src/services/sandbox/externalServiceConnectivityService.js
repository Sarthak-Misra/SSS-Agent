import crypto from 'crypto';
import dns from 'node:dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import tls from 'tls';
import mongoose from 'mongoose';
import { Agent, AgentVersion } from '../../models/schema.js';
import { onboardedAgentsRegistry } from '../../controllers/agentController.js';
import { SecureSecretVault } from './secureSecretVault.js';

// In-memory cache of latest verification snapshots keyed by `${agentId}`
const serviceVerificationCache = new Map();

export function invalidateServiceVerificationCache(agentId = null) {
  if (!agentId) {
    serviceVerificationCache.clear();
    return;
  }
  const key = String(agentId);
  serviceVerificationCache.delete(key);
}

function redactSecrets(text = '', env = {}) {
  let out = String(text || '').replace(
    /((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis(?:s)?):\/\/[^:/\s]+:)([^@/\s]+)(@)/gi,
    '$1***REDACTED***$3'
  );
  out = out.replace(/cloudinary:\/\/[^:/\s]+:([^@/\s]+)@/gi, 'cloudinary://***:***@');
  for (const [k, v] of Object.entries(env || {})) {
    const str = String(v || '');
    if (str.length >= 8 && /key|secret|token|pass|uri|url|auth/i.test(k) && !/^https?:\/\/localhost|^http:\/\/127\.0\.0\.1/i.test(str)) {
      if (out.includes(str)) {
        out = out.split(str).join('***REDACTED***');
      }
    }
  }
  return out;
}

function parseCloudinaryUrl(urlStr = '') {
  const m = String(urlStr || '').match(/^cloudinary:\/\/([^:]+):([^@]+)@([^/?#]+)/i);
  if (!m) return null;
  return { apiKey: m[1], apiSecret: m[2], cloudName: m[3] };
}

function extractMongoHost(uri = '') {
  const m = String(uri || '').match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]+@)?([^/?#,]+)/i);
  if (!m) return null;
  return m[1].split(':')[0] || null;
}

/**
 * Dynamic External Service Definitions — auto-detected from repo env vars, imports, and package dependencies.
 * Zero repository-specific hardcoding.
 */
const SERVICE_CATALOG = [
  {
    serviceKey: 'mongodb',
    name: 'MongoDB Atlas',
    category: 'Database',
    host: null,
    envKeys: ['MONGODB_URI', 'MONGO_URI', 'MONGODB_URL', 'DATABASE_URL'],
    depPatterns: [/^mongoose$/, /^mongodb$/],
    importPatterns: [/from\s+['"](?:mongoose|mongodb)['"]|require\(['"](?:mongoose|mongodb)['"]\)|MONGODB_URI|MONGO_URI/i],
  },
  {
    serviceKey: 'brevo',
    name: 'Brevo',
    category: 'Email / Notifications',
    host: 'api.brevo.com',
    envKeys: ['BREVO_API_KEY', 'SENDINBLUE_API_KEY', 'BREVO_SMTP_KEY', 'BREVO_SMTP_USER', 'BREVO_SMTP_PASS', 'BREVO_SENDER_EMAIL', 'BREVO_SENDER_NAME', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'],
    depPatterns: [/^@getbrevo\/brevo$/, /^sib-api-v3-sdk$/, /^nodemailer$/],
    importPatterns: [/api\.brevo\.com|@getbrevo\/brevo|sib-api-v3-sdk|BREVO_API_KEY|SENDINBLUE_API_KEY/i],
  },
  {
    serviceKey: 'cloudinary',
    name: 'Cloudinary',
    category: 'Media Storage',
    host: 'api.cloudinary.com',
    envKeys: ['CLOUDINARY_URL', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
    depPatterns: [/^cloudinary$/],
    importPatterns: [/from\s+['"]cloudinary['"]|require\(['"]cloudinary['"]\)|CLOUDINARY_CLOUD_NAME|CLOUDINARY_URL/i],
  },
  {
    serviceKey: 'openai',
    name: 'OpenAI',
    category: 'AI / LLM',
    host: 'api.openai.com',
    envKeys: ['OPENAI_API_KEY'],
    depPatterns: [/^openai$/],
    importPatterns: [/from\s+['"]openai['"]|OPENAI_API_KEY/i],
  },
  {
    serviceKey: 'gemini',
    name: 'Google Gemini',
    category: 'AI / LLM',
    host: 'generativelanguage.googleapis.com',
    envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    depPatterns: [/^@google\/genai$/, /^@google\/generative-ai$/],
    importPatterns: [/@google\/genai|@google\/generative-ai|GEMINI_API_KEY/i],
  },
  {
    serviceKey: 'anthropic',
    name: 'Anthropic Claude',
    category: 'AI / LLM',
    host: 'api.anthropic.com',
    envKeys: ['ANTHROPIC_API_KEY'],
    depPatterns: [/^@anthropic-ai\/sdk$/],
    importPatterns: [/@anthropic-ai\/sdk|ANTHROPIC_API_KEY/i],
  },
  {
    serviceKey: 'stripe',
    name: 'Stripe',
    category: 'Payments',
    host: 'api.stripe.com',
    envKeys: ['STRIPE_SECRET_KEY', 'STRIPE_API_KEY'],
    depPatterns: [/^stripe$/],
    importPatterns: [/from\s+['"]stripe['"]|STRIPE_SECRET_KEY/i],
  },
  {
    serviceKey: 'twilio',
    name: 'Twilio',
    category: 'Messaging / SMS',
    host: 'api.twilio.com',
    envKeys: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN'],
    depPatterns: [/^twilio$/],
    importPatterns: [/from\s+['"]twilio['"]|TWILIO_ACCOUNT_SID/i],
  },
  {
    serviceKey: 'resend',
    name: 'Resend',
    category: 'Email / Notifications',
    host: 'api.resend.com',
    envKeys: ['RESEND_API_KEY'],
    depPatterns: [/^resend$/],
    importPatterns: [/from\s+['"]resend['"]|RESEND_API_KEY/i],
  },
  {
    serviceKey: 'sendgrid',
    name: 'SendGrid',
    category: 'Email / Notifications',
    host: 'api.sendgrid.com',
    envKeys: ['SENDGRID_API_KEY'],
    depPatterns: [/^@sendgrid\/mail$/],
    importPatterns: [/@sendgrid\/mail|SENDGRID_API_KEY/i],
  },
];

// Minimal valid 1x1 transparent PNG (68 bytes) for synthetic Cloudinary upload probe
const SYNTHETIC_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

async function resolveDnsHost(host, isSrv = false) {
  try {
    if (isSrv) {
      const records = await dns.resolveSrv(`_mongodb._tcp.${host}`);
      let txt = [];
      try { txt = await dns.resolveTxt(host); } catch { /* optional */ }
      return { ok: true, recordsCount: records.length, txtCount: txt.length, detail: `SRV resolved (${records.length} shard(s))` };
    }
    const addrs = await dns.resolve4(host);
    return { ok: true, recordsCount: addrs.length, detail: `Resolved (${addrs[0]})` };
  } catch (sysErr) {
    // Compare with public DNS (8.8.8.8 / 1.1.1.1) to differentiate local DNS block vs nonexistent host
    const pub = new dns.Resolver();
    pub.setServers(['8.8.8.8', '1.1.1.1']);
    let pubResolved = false;
    try {
      if (isSrv) {
        const srv = await pub.resolveSrv(`_mongodb._tcp.${host}`);
        pubResolved = srv.length > 0;
      } else {
        const a = await pub.resolve4(host);
        pubResolved = a.length > 0;
      }
    } catch { /* ignore */ }
    return {
      ok: false,
      code: sysErr.code || 'ENOTFOUND',
      pubResolved,
      detail: isSrv
        ? `querySrv ${sysErr.code || 'ENOTFOUND'} _mongodb._tcp.${host} (public DNS: ${pubResolved ? 'resolved' : 'ENOTFOUND'})`
        : `${sysErr.code || 'ENOTFOUND'} ${host} (public DNS: ${pubResolved ? 'resolved' : 'ENOTFOUND'})`,
    };
  }
}

async function probeSmtpTls({ host, port = 587, timeoutMs = 4500 }) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port: Number(port) });
    let finished = false;
    const done = (payload) => {
      if (finished) return;
      finished = true;
      try { socket.destroy(); } catch { /* ignore */ }
      resolve({ ...payload, latencyMs: Date.now() - start });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.once('data', (buf) => {
        const banner = buf.toString('utf8').trim().slice(0, 120);
        if (Number(port) === 465) {
          const t = tls.connect({ socket, servername: host });
          t.once('secureConnect', () => {
            t.destroy();
            done({ ok: true, detail: `SMTP TLS connected (${banner})` });
          });
          t.once('error', (err) => done({ ok: false, error: err.message }));
        } else {
          done({ ok: true, detail: `SMTP reachable (${banner})` });
        }
      });
    });
    socket.once('timeout', () => done({ ok: false, error: 'SMTP connection timed out' }));
    socket.once('error', (err) => done({ ok: false, error: err.message }));
  });
}

function makeBaseResult(def, detectedKeys = []) {
  return {
    serviceKey: def.serviceKey,
    name: def.name,
    category: def.category,
    detectedEnvKeys: detectedKeys,
    status: 'Not Verified',
    configurationStatus: 'Not Configured',
    dnsStatus: 'Not Checked',
    networkStatus: 'Not Checked',
    authStatus: 'Not Checked',
    functionalStatus: 'Not Checked',
    responseTimeMs: null,
    lastCheckedAt: null,
    errorReason: null,
    recommendedResolution: null,
    details: {},
  };
}

export class ExternalServiceConnectivityService {
  /**
   * Resolves the connected repository / agent doc and merges env vars safely (never exposing values).
   */
  static async resolveAgentAndEnv({ agentId = '', userId = null } = {}) {
    let agentDoc = null;
    if (agentId) {
      const mem = onboardedAgentsRegistry.get(String(agentId));
      if (mem) agentDoc = mem;

      if (!agentDoc && mongoose.connection.readyState === 1) {
        if (/^[0-9a-fA-F]{24}$/.test(String(agentId))) {
          agentDoc = await Agent.findById(agentId).lean().catch(() => null);
        }
        if (!agentDoc) {
          const filter = { $or: [{ name: agentId }, { fullName: agentId }] };
          if (userId) filter.$and = [{ $or: [{ userId }, { userId: { $exists: false } }, { userId: null }] }];
          agentDoc = await Agent.findOne(filter).sort({ updatedAt: -1 }).lean().catch(() => null);
        }
      }
    }

    if (!agentDoc) {
      throw new Error('Connected repository/agent not found.');
    }

    let verManifest = null;
    if (agentDoc._id && mongoose.connection.readyState === 1) {
      const ver = await AgentVersion.findOne({ agentId: agentDoc._id }).sort({ createdAt: -1 }).lean().catch(() => null);
      verManifest = ver?.manifest || null;
    }

    const idStr = String(agentDoc._id || agentDoc.id || agentId);
    const mergedEnv = {
      ...(verManifest?.environment || {}),
      ...(agentDoc.manifest?.environment || {}),
      ...(agentDoc.environment || {}),
      ...SecureSecretVault.getSecrets(idStr),
    };

    return {
      agent: agentDoc,
      agentId: idStr,
      repositoryName: agentDoc.fullName || agentDoc.name || idStr,
      manifest: agentDoc.manifest || verManifest || {},
      workspaceDir: agentDoc.workspaceDir || agentDoc.manifest?.workspaceDir || '',
      env: mergedEnv,
    };
  }

  /**
   * Automatically scans repository dependencies, manifest, env keys, and source imports
   * to discover all required external services.
   */
  static detectExternalServices({ manifest = {}, env = {}, workspaceDir = '' } = {}) {
    const depNames = new Set(
      (Array.isArray(manifest?.dependencies) ? manifest.dependencies : [])
        .map(d => String(typeof d === 'string' ? d : d?.name || '').toLowerCase())
    );
    const envKeysPresent = Object.keys(env || {});
    const manifestEnvKeys = (manifest?.envRequirements || []).map(r => r.name);
    const allKnownEnvKeys = new Set([...envKeysPresent, ...manifestEnvKeys]);

    // Quick static scan of source files (bounded for speed)
    let codeCorpus = '';
    if (workspaceDir && fs.existsSync(workspaceDir)) {
      const scanFiles = (dir, depth = 0) => {
        if (depth > 3 || codeCorpus.length > 80000) return;
        try {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (['node_modules', '.git', 'dist', 'build', '__pycache__', '.venv'].includes(ent.name)) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) scanFiles(full, depth + 1);
            else if (/\.(js|mjs|cjs|ts|py|env\.example)$/i.test(ent.name)) {
              try {
                codeCorpus += '\n' + fs.readFileSync(full, 'utf8').slice(0, 6000);
              } catch { /* skip */ }
            }
          }
        } catch { /* skip */ }
      };
      scanFiles(workspaceDir);
    }

    const detected = [];
    for (const def of SERVICE_CATALOG) {
      const matchedEnvKeys = def.envKeys.filter(k => allKnownEnvKeys.has(k));
      const configuredEnvKeys = def.envKeys.filter(k => env[k] !== undefined && String(env[k]).trim() !== '');
      const matchedDep = Array.from(depNames).some(d => def.depPatterns.some(rx => rx.test(d)));
      const matchedImport = codeCorpus ? def.importPatterns.some(rx => rx.test(codeCorpus)) : false;

      // Special-case MongoDB detection if databaseRequirements mentions Mongo
      const matchedDbReq = def.serviceKey === 'mongodb' &&
        (manifest?.databaseRequirements || []).some(r => /mongo/i.test(String(r)));

      if (matchedEnvKeys.length > 0 || matchedDep || matchedImport || matchedDbReq) {
        detected.push({
          ...def,
          matchedEnvKeys,
          configuredEnvKeys,
          configurationStatus: configuredEnvKeys.length > 0 ? 'Configured' : (matchedEnvKeys.length > 0 ? 'Missing Configuration' : 'Not Configured'),
        });
      }
    }

    return detected;
  }

  /**
   * Lists detected external services and merges any previously cached live verification status.
   */
  static async listServices({ agentId = '', userId = null } = {}) {
    const ctx = await this.resolveAgentAndEnv({ agentId, userId });
    const detected = this.detectExternalServices(ctx);
    const cachedMap = serviceVerificationCache.get(ctx.agentId) || {};

    const services = detected.map((def) => {
      const cached = cachedMap[def.serviceKey];
      if (cached) {
        return {
          ...cached,
          detectedEnvKeys: def.matchedEnvKeys,
          configurationStatus: def.configurationStatus,
        };
      }
      const base = makeBaseResult(def, def.matchedEnvKeys);
      base.configurationStatus = def.configurationStatus;
      if (def.configurationStatus === 'Missing Configuration') {
        base.status = 'Missing Configuration';
        base.recommendedResolution = `Configure ${def.envKeys.slice(0, 3).join(', ')} in Environment Credentials.`;
      } else if (def.configurationStatus === 'Not Configured') {
        base.status = 'Not Configured';
        base.recommendedResolution = `Add credentials for ${def.name} if this feature is required for testing.`;
      } else {
        base.status = 'Not Verified';
      }
      return base;
    });

    return {
      agentId: ctx.agentId,
      repositoryName: ctx.repositoryName,
      services,
    };
  }

  /**
   * Performs real live verification for MongoDB Atlas.
   */
  static async _verifyMongoDb(def, env) {
    const start = Date.now();
    const res = makeBaseResult(def, def.matchedEnvKeys || def.envKeys);
    res.lastCheckedAt = new Date().toISOString();

    const uriKey = ['MONGODB_URI', 'MONGO_URI', 'MONGODB_URL', 'DATABASE_URL'].find(k => env[k] && /mongodb/i.test(String(env[k])));
    const uri = uriKey ? String(env[uriKey]).trim() : '';

    if (!uri) {
      res.status = 'Missing Configuration';
      res.configurationStatus = 'Missing Configuration';
      res.errorReason = 'No MONGODB_URI / MONGO_URI configured for this repository.';
      res.recommendedResolution = 'Set a valid MongoDB Atlas or MongoDB URI in Environment Credentials.';
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    res.configurationStatus = 'Configured';
    const isSrv = /^mongodb\+srv:\/\//i.test(uri);
    const host = extractMongoHost(uri);
    if (!host) {
      res.status = 'Missing Configuration';
      res.errorReason = `Invalid connection string format in ${uriKey}.`;
      res.recommendedResolution = `Fix ${uriKey} format (mongodb+srv://user:pass@host/db).`;
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    const dnsRes = await resolveDnsHost(host, isSrv);
    if (!dnsRes.ok) {
      res.dnsStatus = 'Failed';
      res.networkStatus = 'Unreachable';
      res.status = 'DNS Resolution Failed';
      res.errorReason = redactSecrets(dnsRes.detail, env);
      res.recommendedResolution = dnsRes.pubResolved
        ? `Host "${host}" resolves on public DNS (8.8.8.8/1.1.1.1) but not locally. Check VPN/firewall DNS or use mongodb:// shard seedlist.`
        : `Host "${host}" does not exist in system OR public DNS. Verify the MongoDB Atlas cluster is active and update ${uriKey} with the current connection string.`;
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    res.dnsStatus = 'Passed';
    const conn = mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000 });
    try {
      await conn.asPromise();
      res.networkStatus = 'Connected';
      await conn.db.command({ ping: 1 });
      res.authStatus = 'Authenticated';

      // Non-destructive read metadata check (no patient/user records read or modified!)
      const collections = await conn.db.listCollections({}, { nameOnly: true }).toArray();
      res.functionalStatus = 'Verified';
      res.status = 'Connected';
      res.details = {
        databaseName: conn.db.databaseName,
        collectionsCount: collections.length,
        host,
        srv: isSrv,
      };
    } catch (err) {
      const msg = redactSecrets(err.message || err, env);
      res.errorReason = msg;
      if (/authentication failed|bad auth/i.test(msg)) {
        res.networkStatus = 'Connected';
        res.authStatus = 'Failed';
        res.status = 'Authentication Failed';
        res.recommendedResolution = `Verify username and password in ${uriKey}.`;
      } else if (/not authorized|unauthorized/i.test(msg)) {
        res.networkStatus = 'Connected';
        res.authStatus = 'Authenticated';
        res.functionalStatus = 'Permission Denied';
        res.status = 'Permission Denied';
        res.recommendedResolution = 'Grant readWrite permissions on the target test database to the database user.';
      } else if (/enotfound|eai_again|querysrv|etimedout/i.test(msg) && /_mongodb\._tcp|srv/i.test(msg)) {
        res.dnsStatus = 'Failed';
        res.networkStatus = 'Unreachable';
        res.status = 'DNS Resolution Failed';
        res.recommendedResolution = `Local DNS intermittently failed to resolve SRV records for "${host}" (recently resumed cluster negative DNS cache). Flush DNS cache (ipconfig /flushdns) or use public DNS (8.8.8.8 / 1.1.1.1).`;
      } else {
        res.networkStatus = 'Blocked';
        res.status = 'Network Blocked';
        res.recommendedResolution = 'Verify MongoDB Atlas IP Access List allows this host IP and outbound port 27017 is open.';
      }
    } finally {
      await conn.close().catch(() => {});
      res.responseTimeMs = Date.now() - start;
    }

    return res;
  }

  /**
   * Extensible HTTP error classifier for external service providers (Brevo, Cloudinary, etc.).
   * Distinguishes IP allowlist restrictions from invalid, expired, or revoked credentials
   * using the actual provider response message. Never modifies credentials or generates keys.
   */
  static classifyProviderHttpError({ provider = 'generic', httpStatus = 0, message = '', bodyText = '' } = {}) {
    const raw = String(message || bodyText || '').trim();
    const lower = raw.toLowerCase();
    const providerKey = String(provider || 'generic').toLowerCase();

    const settingsLinks = {
      brevo: 'https://app.brevo.com/security/authorised_ips',
    };

    // 1. IP restriction / allowlist rejection (takes precedence over generic 401/403)
    const isIpRestriction = /unrecogni[sz]ed\s+ip(?:\s+address)?|ip(?:\s+address)?[^\n]{0,60}not\s+(?:authori[sz]ed|allowed|whitelisted|permitted)|authori[sz]ed_ips|ip\s+allowlist|ip\s+restriction/i.test(raw);
    if (isIpRestriction) {
      const ipMatch = raw.match(/\b((?:[0-9]{1,3}\.){3}[0-9]{1,3}|(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4})\b/);
      const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/i);
      const rejectedIp = ipMatch ? ipMatch[1] : null;
      const settingsUrl = urlMatch ? urlMatch[0].replace(/[.,;)]+$/, '') : (settingsLinks[providerKey] || null);
      const ipLabel = rejectedIp ? ` (${rejectedIp})` : '';
      const linkNote = settingsUrl ? ` Open ${settingsUrl},` : ' Open your provider security/IP allowlist settings,';
      return {
        errorCode: 'IP_NOT_AUTHORIZED',
        status: 'IP Not Authorized',
        authStatus: 'Failed',
        rejectedIp,
        settingsUrl,
        recommendedResolution: `Your API key was NOT rejected as invalid — ${providerKey === 'brevo' ? 'Brevo' : provider} blocked the request from an unrecognised IP address${ipLabel}.${linkNote} add${ipLabel || ' this IP address'} to the authorized IP list, then retry verification. Do not replace or regenerate your existing API key.`,
      };
    }

    // 2. HTTP 401 variants
    if (httpStatus === 401) {
      if (/\bexpired\b/i.test(lower)) {
        return {
          errorCode: 'API_KEY_EXPIRED',
          status: 'Authentication Failed',
          authStatus: 'Failed',
          rejectedIp: null,
          settingsUrl: null,
          recommendedResolution: `The configured ${providerKey === 'brevo' ? 'BREVO_API_KEY' : 'API credential'} appears to be expired. Verify its expiration status in your provider dashboard and update Environment Credentials if needed.`,
        };
      }
      if (/\b(revoked|deactivated|disabled|suspended)\b/i.test(lower)) {
        return {
          errorCode: 'API_KEY_REVOKED',
          status: 'Authentication Failed',
          authStatus: 'Failed',
          rejectedIp: null,
          settingsUrl: null,
          recommendedResolution: `The configured ${providerKey === 'brevo' ? 'BREVO_API_KEY' : 'API credential'} appears to be revoked or deactivated. Reactivate it or update Environment Credentials in your provider dashboard.`,
        };
      }
      return {
        errorCode: 'INVALID_API_KEY',
        status: 'Authentication Failed',
        authStatus: 'Failed',
        rejectedIp: null,
        settingsUrl: null,
        recommendedResolution: `The configured ${providerKey === 'brevo' ? 'BREVO_API_KEY' : 'API credential'} is invalid. Verify the saved key matches an active key in your provider dashboard and update Environment Credentials.`,
      };
    }

    // 3. HTTP 403
    if (httpStatus === 403) {
      return {
        errorCode: 'PERMISSION_DENIED',
        status: 'Permission Denied',
        authStatus: 'Authenticated',
        rejectedIp: null,
        settingsUrl: settingsLinks[providerKey] || null,
        recommendedResolution: `Check ${providerKey === 'brevo' ? 'Brevo' : provider} API key permissions and IP allowlist restrictions.`,
      };
    }

    // 4. HTTP 429
    if (httpStatus === 429) {
      return {
        errorCode: 'RATE_LIMITED',
        status: 'Rate Limited',
        authStatus: 'Authenticated',
        rejectedIp: null,
        settingsUrl: null,
        recommendedResolution: 'Wait for the rate-limit window to reset before retrying.',
      };
    }

    return {
      errorCode: 'SERVICE_UNAVAILABLE',
      status: 'Service Unavailable',
      authStatus: 'Not Checked',
      rejectedIp: null,
      settingsUrl: null,
      recommendedResolution: `Verify ${providerKey === 'brevo' ? 'Brevo' : provider} service status and retry.`,
    };
  }

  /**
   * Performs real live verification for Brevo (API key GET /v3/account OR SMTP TLS check).
   * NEVER sends emails/OTPs to real patients or users!
   */
  static async _verifyBrevo(def, env) {
    const start = Date.now();
    const res = makeBaseResult(def, def.matchedEnvKeys || def.envKeys);
    res.lastCheckedAt = new Date().toISOString();

    const apiKey = String(env.BREVO_API_KEY || env.SENDINBLUE_API_KEY || '').trim();
    const smtpHost = String(env.SMTP_HOST || (env.BREVO_SMTP_KEY ? 'smtp-relay.brevo.com' : '')).trim();
    const smtpPort = Number(env.SMTP_PORT || 587);

    if (!apiKey && !smtpHost) {
      res.status = 'Missing Configuration';
      res.configurationStatus = 'Missing Configuration';
      res.errorReason = 'No BREVO_API_KEY (or SMTP configuration) found.';
      res.recommendedResolution = 'Add BREVO_API_KEY (and BREVO_SENDER_EMAIL) in Environment Credentials.';
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    res.configurationStatus = 'Configured';
    const targetHost = apiKey ? 'api.brevo.com' : smtpHost;
    const dnsRes = await resolveDnsHost(targetHost, false);
    if (!dnsRes.ok) {
      res.dnsStatus = 'Failed';
      res.networkStatus = 'Unreachable';
      res.status = 'DNS Resolution Failed';
      res.errorReason = redactSecrets(dnsRes.detail, env);
      res.recommendedResolution = `Check DNS connectivity to ${targetHost}.`;
      res.responseTimeMs = Date.now() - start;
      return res;
    }
    res.dnsStatus = 'Passed';

    if (apiKey) {
      try {
        const resp = await fetch('https://api.brevo.com/v3/account', {
          method: 'GET',
          headers: { 'api-key': apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(7000),
        });
        res.networkStatus = 'Connected';
        const bodyText = await resp.text();
        let data = null;
        try { data = JSON.parse(bodyText); } catch { /* ignore */ }

        if (resp.status === 200) {
          res.authStatus = 'Authenticated';
          const emailPlans = Array.isArray(data?.plan) ? data.plan : [];
          const hasSenderEnv = Boolean(env.BREVO_SENDER_EMAIL);
          res.functionalStatus = 'Verified';
          res.status = 'Connected';
          res.details = {
            mode: 'API',
            accountEmail: data?.email || null,
            companyName: data?.companyName || null,
            senderConfigured: hasSenderEnv,
            planTypes: emailPlans.map(p => ({ type: p.type, credits: p.credits })),
          };
          if (!hasSenderEnv) {
            res.recommendedResolution = 'Set BREVO_SENDER_EMAIL to a verified Brevo sender address.';
          }
        } else {
          const classified = this.classifyProviderHttpError({
            provider: 'brevo',
            httpStatus: resp.status,
            message: data?.message || '',
            bodyText: bodyText.slice(0, 500),
          });
          res.errorCode = classified.errorCode;
          res.authStatus = classified.authStatus;
          res.status = classified.status;
          res.errorReason = redactSecrets(`HTTP ${resp.status}: ${data?.message || bodyText.slice(0, 300)}`, env);
          res.recommendedResolution = classified.recommendedResolution;
          res.details = {
            ...(res.details || {}),
            errorCode: classified.errorCode,
            ...(classified.rejectedIp ? { rejectedIp: classified.rejectedIp } : {}),
            ...(classified.settingsUrl ? { authorizedIpSettingsUrl: classified.settingsUrl } : {}),
          };
        }
      } catch (err) {
        res.networkStatus = 'Blocked';
        res.status = 'Network Blocked';
        res.errorReason = redactSecrets(err.message || err, env);
        res.recommendedResolution = 'Ensure outbound HTTPS (port 443) to api.brevo.com is permitted.';
      }
    } else {
      const smtp = await probeSmtpTls({ host: smtpHost, port: smtpPort });
      if (smtp.ok) {
        res.networkStatus = 'Connected';
        res.authStatus = 'Not Checked';
        res.functionalStatus = 'Partial';
        res.status = 'Connected';
        res.details = { mode: 'SMTP', detail: smtp.detail, host: smtpHost, port: smtpPort };
        res.recommendedResolution = 'SMTP endpoint reachable. Configure BREVO_API_KEY for full account/credit verification.';
      } else {
        res.networkStatus = 'Blocked';
        res.status = 'Network Blocked';
        res.errorReason = smtp.error;
        res.recommendedResolution = `Ensure outbound TCP port ${smtpPort} to ${smtpHost} is allowed.`;
      }
    }

    res.responseTimeMs = Date.now() - start;
    return res;
  }

  /**
   * Performs real live verification for Cloudinary:
   * DNS -> HTTPS -> Authenticated ping -> Optional synthetic 1x1 PNG upload + GET verify + DELETE ONLY agent asset.
   */
  static async _verifyCloudinary(def, env, { runFunctionalProbe = true } = {}) {
    const start = Date.now();
    const res = makeBaseResult(def, def.matchedEnvKeys || def.envKeys);
    res.lastCheckedAt = new Date().toISOString();

    const parsedUrl = env.CLOUDINARY_URL ? parseCloudinaryUrl(env.CLOUDINARY_URL) : null;
    const cloudName = String(env.CLOUDINARY_CLOUD_NAME || parsedUrl?.cloudName || '').trim();
    const apiKey = String(env.CLOUDINARY_API_KEY || parsedUrl?.apiKey || '').trim();
    const apiSecret = String(env.CLOUDINARY_API_SECRET || parsedUrl?.apiSecret || '').trim();

    if (!cloudName || !apiKey || !apiSecret) {
      res.status = 'Missing Configuration';
      res.configurationStatus = 'Missing Configuration';
      const missing = [
        !cloudName ? 'CLOUDINARY_CLOUD_NAME' : null,
        !apiKey ? 'CLOUDINARY_API_KEY' : null,
        !apiSecret ? 'CLOUDINARY_API_SECRET' : null,
      ].filter(Boolean);
      res.errorReason = `Missing Cloudinary credential(s): ${missing.join(', ')}`;
      res.recommendedResolution = `Configure ${missing.join(', ')} (or CLOUDINARY_URL) in Environment Credentials.`;
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    res.configurationStatus = 'Configured';
    const dnsRes = await resolveDnsHost('api.cloudinary.com', false);
    if (!dnsRes.ok) {
      res.dnsStatus = 'Failed';
      res.networkStatus = 'Unreachable';
      res.status = 'DNS Resolution Failed';
      res.errorReason = redactSecrets(dnsRes.detail, env);
      res.recommendedResolution = 'Verify DNS connectivity to api.cloudinary.com.';
      res.responseTimeMs = Date.now() - start;
      return res;
    }
    res.dnsStatus = 'Passed';

    const authHeader = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;
    try {
      const pingResp = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/ping`, {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      res.networkStatus = 'Connected';
      const pingText = await pingResp.text();
      let pingData = null;
      try { pingData = JSON.parse(pingText); } catch { /* ignore */ }

      if (pingResp.status === 401) {
        res.authStatus = 'Failed';
        res.status = 'Authentication Failed';
        res.errorReason = redactSecrets(`HTTP 401: ${pingData?.error?.message || pingText.slice(0, 200)}`, env);
        res.recommendedResolution = 'Verify CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET match your Cloudinary product environment.';
        res.responseTimeMs = Date.now() - start;
        return res;
      }
      if (pingResp.status === 403) {
        res.authStatus = 'Authenticated';
        res.status = 'Permission Denied';
        res.errorReason = redactSecrets(`HTTP 403: ${pingData?.error?.message || pingText.slice(0, 200)}`, env);
        res.recommendedResolution = 'Verify API key permissions for Admin API ping in Cloudinary.';
        res.responseTimeMs = Date.now() - start;
        return res;
      }
      if (pingResp.status === 429) {
        res.authStatus = 'Authenticated';
        res.status = 'Rate Limited';
        res.errorReason = 'HTTP 429: Cloudinary API rate limit reached.';
        res.recommendedResolution = 'Wait for rate limit reset and retry.';
        res.responseTimeMs = Date.now() - start;
        return res;
      }
      if (pingResp.status !== 200) {
        res.status = 'Service Unavailable';
        res.errorReason = redactSecrets(`HTTP ${pingResp.status}: ${pingData?.error?.message || pingText.slice(0, 200)}`, env);
        res.recommendedResolution = 'Check Cloudinary cloud name and service status.';
        res.responseTimeMs = Date.now() - start;
        return res;
      }

      res.authStatus = 'Authenticated';
      res.details = { cloudName, pingStatus: pingData?.status || 'ok', uploadProbe: 'skipped' };

      if (runFunctionalProbe) {
        const probePublicId = `sss_agent_probe_${crypto.randomUUID().slice(0, 12)}`;
        const timestamp = Math.floor(Date.now() / 1000);
        const signParams = (params) => {
          const sorted = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('&');
          return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
        };

        try {
          const uploadSig = signParams({ public_id: probePublicId, timestamp });
          const form = new FormData();
          form.append('file', `data:image/png;base64,${SYNTHETIC_PNG_BASE64}`);
          form.append('public_id', probePublicId);
          form.append('timestamp', String(timestamp));
          form.append('api_key', apiKey);
          form.append('signature', uploadSig);

          const upResp = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(10000),
          });
          const upData = await upResp.json().catch(() => ({}));
          if (!upResp.ok || !upData.secure_url) {
            throw new Error(upData?.error?.message || `Upload probe returned HTTP ${upResp.status}`);
          }

          // Verify uploaded asset is accessible via HTTPS GET
          const getResp = await fetch(upData.secure_url, { method: 'GET', signal: AbortSignal.timeout(7000) });
          const accessible = getResp.ok;

          // Delete ONLY the exact synthetic asset created by SSS Agent
          const delTs = Math.floor(Date.now() / 1000);
          const delSig = signParams({ public_id: probePublicId, timestamp: delTs });
          const delForm = new FormData();
          delForm.append('public_id', probePublicId);
          delForm.append('timestamp', String(delTs));
          delForm.append('api_key', apiKey);
          delForm.append('signature', delSig);
          const delResp = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`, {
            method: 'POST',
            body: delForm,
            signal: AbortSignal.timeout(7000),
          });
          const delData = await delResp.json().catch(() => ({}));

          res.functionalStatus = accessible ? 'Verified' : 'Partial';
          res.status = 'Connected';
          res.details = {
            ...res.details,
            uploadProbe: 'passed',
            probePublicId,
            assetAccessible: accessible,
            probeDeleted: delData?.result === 'ok',
          };
        } catch (probeErr) {
          res.functionalStatus = 'Failed';
          res.status = 'Connected'; // Authenticated ping passed; note functional probe issue clearly
          res.errorReason = redactSecrets(`Ping succeeded, but synthetic upload probe failed: ${probeErr.message}`, env);
          res.recommendedResolution = 'Verify Cloudinary upload/destroy permissions for this API key.';
        }
      } else {
        res.functionalStatus = 'Verified';
        res.status = 'Connected';
      }
    } catch (err) {
      res.networkStatus = 'Blocked';
      res.status = 'Network Blocked';
      res.errorReason = redactSecrets(err.message || err, env);
      res.recommendedResolution = 'Ensure outbound HTTPS (port 443) to api.cloudinary.com is permitted.';
    }

    res.responseTimeMs = Date.now() - start;
    return res;
  }

  /**
   * Generic safe DNS + HTTPS check for any other detected external service.
   */
  static async _verifyGenericService(def, env) {
    const start = Date.now();
    const res = makeBaseResult(def, def.matchedEnvKeys || def.envKeys);
    res.lastCheckedAt = new Date().toISOString();

    const hasAnyKey = def.envKeys.some(k => env[k] && String(env[k]).trim() !== '');
    if (!hasAnyKey) {
      res.status = 'Missing Configuration';
      res.configurationStatus = 'Missing Configuration';
      res.errorReason = `Missing environment variable(s): ${def.envKeys.join(', ')}`;
      res.recommendedResolution = `Configure ${def.envKeys[0]} in Environment Credentials.`;
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    res.configurationStatus = 'Configured';
    if (!def.host) {
      res.status = 'Not Verified';
      res.responseTimeMs = Date.now() - start;
      return res;
    }

    const dnsRes = await resolveDnsHost(def.host, false);
    if (!dnsRes.ok) {
      res.dnsStatus = 'Failed';
      res.networkStatus = 'Unreachable';
      res.status = 'DNS Resolution Failed';
      res.errorReason = dnsRes.detail;
      res.recommendedResolution = `Check DNS connectivity to ${def.host}.`;
      res.responseTimeMs = Date.now() - start;
      return res;
    }
    res.dnsStatus = 'Passed';

    try {
      const resp = await fetch(`https://${def.host}/`, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
      res.networkStatus = 'Connected';
      res.authStatus = 'Not Checked';
      res.functionalStatus = resp.status < 500 ? 'Reachable' : 'Unavailable';
      res.status = resp.status < 500 ? 'Not Verified' : 'Service Unavailable';
      res.details = { httpStatus: resp.status, host: def.host };
      res.recommendedResolution = `HTTPS endpoint reachable (HTTP ${resp.status}). Full auth check requires service-specific endpoint probe.`;
    } catch (err) {
      res.networkStatus = 'Blocked';
      res.status = 'Network Blocked';
      res.errorReason = redactSecrets(err.message || err, env);
      res.recommendedResolution = `Verify outbound HTTPS to ${def.host}.`;
    }

    res.responseTimeMs = Date.now() - start;
    return res;
  }

  /**
   * Verifies a single detected external service and persists snapshot in memory cache.
   */
  static async verifyService({ agentId = '', serviceKey = '', userId = null, runFunctionalProbe = true } = {}) {
    const ctx = await this.resolveAgentAndEnv({ agentId, userId });
    const detected = this.detectExternalServices(ctx);
    const def = detected.find(d => d.serviceKey === serviceKey) ||
      SERVICE_CATALOG.find(d => d.serviceKey === serviceKey);
    if (!def) {
      throw new Error(`Unknown external service "${serviceKey}".`);
    }

    let result;
    if (def.serviceKey === 'mongodb') {
      result = await this._verifyMongoDb(def, ctx.env);
    } else if (def.serviceKey === 'brevo') {
      result = await this._verifyBrevo(def, ctx.env);
    } else if (def.serviceKey === 'cloudinary') {
      result = await this._verifyCloudinary(def, ctx.env, { runFunctionalProbe });
    } else {
      result = await this._verifyGenericService(def, ctx.env);
    }

    const existingMap = serviceVerificationCache.get(ctx.agentId) || {};
    existingMap[def.serviceKey] = result;
    serviceVerificationCache.set(ctx.agentId, existingMap);

    return result;
  }

  /**
   * Verifies all detected external services for the connected repository in parallel.
   */
  static async verifyAllServices({ agentId = '', userId = null, runFunctionalProbe = true } = {}) {
    const ctx = await this.resolveAgentAndEnv({ agentId, userId });
    const detected = this.detectExternalServices(ctx);
    const results = await Promise.all(
      detected.map(def => this.verifyService({ agentId: ctx.agentId, serviceKey: def.serviceKey, userId, runFunctionalProbe }))
    );
    return {
      agentId: ctx.agentId,
      repositoryName: ctx.repositoryName,
      checkedAt: new Date().toISOString(),
      services: results,
    };
  }

  /**
   * Infers external service dependencies for an individual test scenario based on its endpoint,
   * feature, description, and expected behavior (generic across repositories).
   */
  static inferScenarioDependencies(scenario = {}, detectedServiceKeys = []) {
    const keysSet = new Set(detectedServiceKeys || []);
    const deps = new Set();
    const text = [
      scenario.title,
      scenario.description,
      scenario.targetFeature,
      scenario.userInput,
      scenario.user_input,
      scenario.endpoint,
      scenario.sourceReference?.endpoint,
    ].filter(Boolean).join(' ').toLowerCase();

    if (keysSet.has('mongodb')) {
      if (!/^get\s+\/(?:api\/)?(?:health|ping|ready|live)\b/i.test(String(scenario.userInput || scenario.user_input || '').trim())) {
        deps.add('mongodb');
      }
    }
    if (keysSet.has('brevo') && /(email|mail|otp|verify-email|email-template|notification|welcome\s+email|reset\s+password)/i.test(text)) {
      deps.add('brevo');
    }
    if (keysSet.has('cloudinary') && /(upload|cloudinary|image|avatar|photo|gallery|profileimage|policydocument|file)/i.test(text)) {
      deps.add('cloudinary');
    }
    if (keysSet.has('stripe') && /(stripe|payment|checkout|invoice|refund|subscription)/i.test(text)) {
      deps.add('stripe');
    }
    if (keysSet.has('twilio') && /(twilio|sms|whatsapp)/i.test(text)) {
      deps.add('twilio');
    }

    return Array.from(deps);
  }
}

export default ExternalServiceConnectivityService;
