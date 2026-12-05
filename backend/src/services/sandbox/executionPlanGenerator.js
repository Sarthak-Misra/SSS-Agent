import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Universal Dynamic Execution Plan Generator
 * Analyzes repository structure, entrypoint code, and framework signatures
 * to construct a fully generic, repository-agnostic execution plan.
 */
export class ExecutionPlanGenerator {
  /**
   * Generates a concrete execution plan for a repository or workspace.
   * @param {object} params
   * @param {string} params.workspaceDir - Path to repository workspace
   * @param {object} params.discovery - ProjectDiscovery result
   * @param {object} params.runtime - Resolved runtime from RuntimeResolver
   * @param {object} params.manifest - Agent manifest
   * @param {object} params.extraEnv - Additional environment variables
   * @returns {Promise<object>} Execution plan
   */
  static async generatePlan({
    workspaceDir,
    discovery,
    runtime,
    manifest = {},
    extraEnv = {},
    port = null,
  }) {
    const primaryProj = discovery.primaryProject || {
      directory: workspaceDir,
      relativePath: '.',
      ecosystem: runtime.ecosystem || 'unknown',
      entrypointCandidates: [],
    };

    const projectDir = primaryProj.directory || workspaceDir;
    const ecosystem = primaryProj.ecosystem || runtime.ecosystem || 'node';
    const effectivePort = port || extraEnv.PORT || String(5200 + Math.floor(Math.random() * 800));

    // Resolve DOM Shim path safely
    const domShimPath = path.resolve(__dirname, '..', '..', 'adapters', 'domShim.cjs');

    let plan = {
      ecosystem,
      projectDir,
      workspaceDir,
      entrypoint: null,
      command: runtime.binPath,
      args: [],
      workingDirectory: projectDir,
      communicationMode: 'STDIN', // 'HTTP' | 'STDIN' | 'CLIENT_DOM'
      port: effectivePort,
      env: {},
      readinessStrategy: 'PROCESS_HEALTH', // 'HTTP_PROBE' | 'PROCESS_HEALTH' | 'IMMEDIATE'
      framework: 'custom',
    };

    if (ecosystem === 'python') {
      plan = await this._planPythonExecution(plan, primaryProj, runtime, manifest);
    } else if (ecosystem === 'node' || ecosystem === 'javascript' || ecosystem === 'typescript') {
      plan = await this._planNodeExecution(plan, primaryProj, runtime, manifest, domShimPath);
    } else if (ecosystem === 'java') {
      plan = await this._planJavaExecution(plan, primaryProj, runtime, manifest);
    } else if (ecosystem === 'go') {
      plan = await this._planGoExecution(plan, primaryProj, runtime, manifest);
    } else {
      // Generic fallback
      plan.entrypoint = primaryProj.entrypointCandidates[0] || null;
      if (plan.entrypoint) {
        plan.args = [path.resolve(projectDir, plan.entrypoint)];
      }
    }

    // Build unified environment variables
    const basePythonPath = [
      projectDir,
      workspaceDir,
      path.join(projectDir, 'src'),
      path.join(projectDir, 'app'),
      path.join(workspaceDir, 'server'),
      path.join(workspaceDir, 'server', 'app'),
      path.join(workspaceDir, 'backend'),
      path.join(workspaceDir, 'app'),
      path.join(workspaceDir, 'src'),
      process.env.PYTHONPATH || '',
    ].filter(Boolean).join(path.delimiter);

    const baseNodePath = [
      path.join(projectDir, 'node_modules'),
      path.join(workspaceDir, 'node_modules'),
      process.env.NODE_PATH || '',
    ].filter(Boolean).join(path.delimiter);

    plan.env = {
      ...process.env,
      ...extraEnv,
      PORT: effectivePort,
      PYTHONPATH: basePythonPath,
      NODE_PATH: baseNodePath,
      NODE_ENV: 'development',
      CI: 'true',
    };

    return plan;
  }

  /**
   * Plans Python execution: checks for FastAPI, Flask, Django, or CLI scripts.
   */
  static async _planPythonExecution(basePlan, project, runtime, manifest) {
    const plan = { ...basePlan };
    const projectDir = project.directory;
    const workspaceDir = basePlan.workspaceDir || projectDir;
    const candidates = project.entrypointCandidates || [];

    // Search for code files to inspect framework usage
    let hasFastAPI = false;
    let hasFlask = false;
    let asgiModuleSpec = null;
    let primaryScript = null;

    // Check manifest hints
    const manifestEntry = manifest.entryPoint;
    if (manifestEntry) {
      if (fs.existsSync(path.resolve(projectDir, manifestEntry))) {
        candidates.unshift(manifestEntry);
      } else if (fs.existsSync(path.resolve(basePlan.workspaceDir, manifestEntry))) {
        candidates.unshift(path.relative(projectDir, path.resolve(basePlan.workspaceDir, manifestEntry)).replace(/\\/g, '/'));
      }
    }

    // Also check standard Python server/app entrypoints if not present
    const extraPatterns = ['app/main.py', 'server/app/main.py', 'main.py', 'run.py', 'server/run.py', 'src/main.py'];
    for (const pat of extraPatterns) {
      if (!candidates.includes(pat)) {
        if (fs.existsSync(path.resolve(projectDir, pat))) {
          candidates.push(pat);
        } else if (fs.existsSync(path.resolve(basePlan.workspaceDir, pat))) {
          candidates.push(path.relative(projectDir, path.resolve(basePlan.workspaceDir, pat)).replace(/\\/g, '/'));
        }
      }
    }

    for (const cand of candidates) {
      let fullCandPath = path.resolve(projectDir, cand);
      if (!fs.existsSync(fullCandPath) && fs.existsSync(path.resolve(basePlan.workspaceDir, cand))) {
        fullCandPath = path.resolve(basePlan.workspaceDir, cand);
      }
      if (fs.existsSync(fullCandPath)) {
        try {
          const content = fs.readFileSync(fullCandPath, 'utf8');
          if (content.includes('FastAPI(') || content.includes('from fastapi import') || content.includes('import fastapi')) {
            hasFastAPI = true;
            // Determine module spec relative to projectDir
            const relToProj = path.relative(projectDir, fullCandPath).replace(/\\/g, '/');
            const modPath = relToProj.replace(/\.py$/, '').replace(/\//g, '.');
            asgiModuleSpec = `${modPath}:app`;
            primaryScript = fullCandPath;
            break;
          }
          if (content.includes('Flask(') || content.includes('from flask import')) {
            hasFlask = true;
            primaryScript = fullCandPath;
            break;
          }
          if (!primaryScript && cand.endsWith('.py')) {
            primaryScript = fullCandPath;
          }
        } catch { /* ignore read error */ }
      }
    }

    if (hasFastAPI && asgiModuleSpec) {
      plan.framework = 'fastapi';
      plan.communicationMode = 'HTTP';
      plan.readinessStrategy = 'HTTP_PROBE';
      plan.entrypoint = path.relative(projectDir, primaryScript).replace(/\\/g, '/');
      plan.command = runtime.binPath;
      plan.args = [
        '-m', 'uvicorn',
        asgiModuleSpec,
        '--host', '127.0.0.1',
        '--port', String(plan.port),
      ];
    } else if (hasFlask && primaryScript) {
      plan.framework = 'flask';
      plan.communicationMode = 'HTTP';
      plan.readinessStrategy = 'HTTP_PROBE';
      plan.entrypoint = path.relative(projectDir, primaryScript).replace(/\\/g, '/');
      plan.command = runtime.binPath;
      plan.args = [primaryScript];
    } else if (primaryScript) {
      plan.framework = 'python-script';
      plan.communicationMode = 'STDIN';
      plan.readinessStrategy = 'PROCESS_HEALTH';
      plan.entrypoint = path.relative(projectDir, primaryScript).replace(/\\/g, '/');
      plan.command = runtime.binPath;
      plan.args = [primaryScript];
    } else {
      // Library repository analysis: search for module files with exported functions (Section 8)
      const libFiles = this._findPythonModuleFiles(projectDir);
      if (libFiles.length > 0) {
        const libTarget = libFiles[0];
        const harness = this._generatePythonLibraryHarness(projectDir, libTarget);
        if (harness) {
          plan.framework = 'library-harness';
          plan.isGeneratedHarness = true;
          plan.executionMode = 'GENERATED_HARNESS';
          plan.communicationMode = 'STDIN';
          plan.readinessStrategy = 'PROCESS_HEALTH';
          plan.entrypoint = '__harness.py';
          plan.command = runtime.binPath;
          plan.args = [harness.fullPath];
          plan.harnessTarget = libTarget.relPath;
          return plan;
        }
      }

      // No safe runnable entrypoint or harness
      plan.framework = 'library';
      plan.isRunnable = false;
      plan.unrunnableReason = 'No runnable entrypoint or exported agent interface found in library repository.';
      plan.entrypoint = null;
      plan.args = [];
    }

    return plan;
  }

  /**
   * Discovers Python module files in a library project.
   */
  static _findPythonModuleFiles(projectDir) {
    const results = [];
    const walk = (d) => {
      try {
        const entries = fs.readdirSync(d, { withFileTypes: true });
        for (const e of entries) {
          if (e.name.startsWith('.') || e.name === '__pycache__' || e.name === 'node_modules') continue;
          const full = path.join(d, e.name);
          if (e.isDirectory()) walk(full);
          else if (e.name.endsWith('.py') && !e.name.startsWith('test_')) {
            results.push({ fullPath: full, relPath: path.relative(projectDir, full).replace(/\\/g, '/') });
          }
        }
      } catch {}
    };
    walk(projectDir);
    return results;
  }

  /**
   * Synthesizes a safe isolated harness script for a library repository.
   */
  static _generatePythonLibraryHarness(projectDir, libFile) {
    try {
      const code = fs.readFileSync(libFile.fullPath, 'utf8');
      const funcMatch = code.match(/def\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)/);
      if (!funcMatch) return null;

      const funcName = funcMatch[1];
      const params = funcMatch[2].split(',').map(p => p.trim().split('=')[0].trim()).filter(Boolean);

      // Generate dummy arguments matching param count
      const testArgs = params.map((_, i) => i + 1).join(', ');
      const modRel = libFile.relPath.replace(/\.py$/, '').replace(/\//g, '.');

      const harnessPath = path.join(projectDir, '__harness.py');
      const harnessContent = `import sys, os
sys.path.insert(0, os.path.abspath('.'))
try:
    from ${modRel} import ${funcName}
    res = ${funcName}(${testArgs})
    print(f"[Agent Response] Library function '${funcName}' executed via isolated harness with result: {res}")
    sys.exit(0)
except Exception as e:
    print(f"Library execution error: {e}", file=sys.stderr)
    sys.exit(1)
`;
      fs.writeFileSync(harnessPath, harnessContent, 'utf8');
      return { fullPath: harnessPath, funcName };
    } catch {
      return null;
    }
  }

  /**
   * Plans Node.js execution: checks for Next.js, Vite/React, HTTP servers (Express), or DOM client scripts.
   */
  static async _planNodeExecution(basePlan, project, runtime, manifest, domShimPath) {
    const plan = { ...basePlan };
    const projectDir = project.directory;
    const workspaceDir = basePlan.workspaceDir || projectDir;
    const candidates = project.entrypointCandidates || [];
    const isWin = process.platform === 'win32';
    plan.environmentLimitations = [];

    let pkg = {};
    const pkgManifest = (project.manifests || []).find(m => m.manifest === 'package.json');
    if (pkgManifest && fs.existsSync(pkgManifest.fullPath)) {
      try {
        pkg = JSON.parse(fs.readFileSync(pkgManifest.fullPath, 'utf8'));
      } catch { /* ignore */ }
    }

    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };

    // 1. Next.js Detection (Section 2)
    const isNext = Boolean(
      allDeps.next ||
      fs.existsSync(path.join(projectDir, 'next.config.js')) ||
      fs.existsSync(path.join(projectDir, 'next.config.mjs')) ||
      fs.existsSync(path.join(projectDir, 'next.config.ts'))
    );

    if (isNext) {
      plan.framework = 'nextjs';
      plan.communicationMode = 'HTTP';
      plan.readinessStrategy = 'HTTP_PROBE';
      plan.entrypoint = 'package.json';

      // Detect API routes for targeted agent interaction
      const pagesApiDir = path.join(projectDir, 'pages', 'api');
      const appApiDir = path.join(projectDir, 'app', 'api');
      let detectedApiRoute = null;

      if (fs.existsSync(pagesApiDir)) {
        try {
          const files = fs.readdirSync(pagesApiDir);
          const routeFile = files.find(f => /\.(js|ts)$/i.test(f));
          if (routeFile) {
            detectedApiRoute = `/api/${routeFile.replace(/\.(js|ts)$/i, '')}`;
          }
        } catch {}
      } else if (fs.existsSync(appApiDir)) {
        try {
          const subdirs = fs.readdirSync(appApiDir, { withFileTypes: true });
          for (const d of subdirs) {
            if (d.isDirectory() && fs.existsSync(path.join(appApiDir, d.name, 'route.js')) || fs.existsSync(path.join(appApiDir, d.name, 'route.ts'))) {
              detectedApiRoute = `/api/${d.name}`;
              break;
            }
          }
        } catch {}
      }
      plan.targetEndpoint = detectedApiRoute || '/api/chat';

      const hasNextInstalled = fs.existsSync(path.join(projectDir, 'node_modules', 'next'));
      if (hasNextInstalled) {
        plan.command = isWin ? 'npx.cmd' : 'npx';
        plan.args = ['next', 'dev', '-p', String(plan.port), '-H', '127.0.0.1'];
      } else {
        plan.environmentLimitations.push('Next.js dependency (next) not installed in node_modules');
        plan.command = isWin ? 'npm.cmd' : (runtime.npmCommand || 'npm');
        plan.args = ['run', 'dev', '--', '-p', String(plan.port)];
      }
      return plan;
    }

    // 2. Vite / React Detection (Section 3)
    const isVite = Boolean(
      allDeps.vite ||
      allDeps['@vitejs/plugin-react'] ||
      fs.existsSync(path.join(projectDir, 'vite.config.js')) ||
      fs.existsSync(path.join(projectDir, 'vite.config.ts')) ||
      fs.existsSync(path.join(projectDir, 'vite.config.mjs'))
    );

    if (isVite) {
      plan.framework = 'vite-react';
      plan.communicationMode = 'HTTP';
      plan.readinessStrategy = 'HTTP_PROBE';
      plan.entrypoint = 'index.html';

      const hasViteInstalled = fs.existsSync(path.join(projectDir, 'node_modules', 'vite'));
      if (hasViteInstalled) {
        plan.command = isWin ? 'npx.cmd' : 'npx';
        plan.args = ['vite', '--port', String(plan.port), '--host', '127.0.0.1'];
      } else {
        plan.environmentLimitations.push('Vite dependency (vite) not installed in node_modules');
        plan.command = isWin ? 'npm.cmd' : (runtime.npmCommand || 'npm');
        plan.args = ['run', 'dev', '--', '--port', String(plan.port), '--host', '127.0.0.1'];
      }
      return plan;
    }

    // 3. General Node / Express / Vanilla Client
    let primaryScript = null;
    let isClientDom = false;
    let isHttpServer = false;

    // Check manifest entrypoint first (resolving against both projectDir and workspaceDir)
    const manifestEntry = manifest?.entryPoint;
    if (manifestEntry) {
      if (fs.existsSync(path.resolve(projectDir, manifestEntry))) {
        primaryScript = path.resolve(projectDir, manifestEntry);
      } else if (fs.existsSync(path.resolve(workspaceDir, manifestEntry))) {
        primaryScript = path.resolve(workspaceDir, manifestEntry);
      }
    }

    if (!primaryScript && pkg.main && fs.existsSync(path.resolve(projectDir, pkg.main))) {
      primaryScript = path.resolve(projectDir, pkg.main);
    }

    if (!primaryScript && candidates.length > 0) {
      for (const cand of candidates) {
        if (fs.existsSync(path.resolve(projectDir, cand))) {
          primaryScript = path.resolve(projectDir, cand);
          break;
        } else if (fs.existsSync(path.resolve(workspaceDir, cand))) {
          primaryScript = path.resolve(workspaceDir, cand);
          break;
        }
      }
    }

    if (!primaryScript && fs.existsSync(projectDir)) {
      try {
        const dirEntries = fs.readdirSync(projectDir);
        const fallbackJs = dirEntries.find(f => /^(script|index|app|main|agent|server)\.(js|ts)$/i.test(f))
          || dirEntries.find(f => /\.(js|ts)$/i.test(f) && !f.endsWith('.min.js'));
        if (fallbackJs) {
          primaryScript = path.resolve(projectDir, fallbackJs);
        } else {
          // Check src/ directory
          const srcDir = path.join(projectDir, 'src');
          if (fs.existsSync(srcDir)) {
            const srcEntries = fs.readdirSync(srcDir);
            const srcJs = srcEntries.find(f => /^(main|index|app|server)\.(js|jsx|ts|tsx)$/i.test(f))
              || srcEntries.find(f => /\.(js|jsx|ts|tsx)$/i.test(f));
            if (srcJs) {
              primaryScript = path.resolve(srcDir, srcJs);
            }
          }
        }
      } catch { /* ignore */ }
    }

    // Inspect script content for DOM or HTTP patterns
    if (primaryScript && fs.existsSync(primaryScript)) {
      try {
        const content = fs.readFileSync(primaryScript, 'utf8');
        if (
          content.includes('document.querySelector') ||
          content.includes('document.getElementById') ||
          content.includes('window.addEventListener') ||
          content.includes('document.body') ||
          content.includes('getContext(')
        ) {
          isClientDom = true;
        } else if (
          content.includes('express()') ||
          content.includes('createServer(') ||
          content.includes('fastify(') ||
          content.includes('app.listen(') ||
          content.includes('server.listen(')
        ) {
          isHttpServer = true;
        }
      } catch { /* ignore */ }
    }

    // Check for index.html presence in directory
    const hasIndexHtml = fs.existsSync(path.join(projectDir, 'index.html'));
    if (hasIndexHtml && !isHttpServer) {
      isClientDom = true;
    }

    if (!primaryScript) {
      if (hasIndexHtml) {
        plan.framework = 'browser-client';
        plan.communicationMode = 'CLIENT_DOM';
        plan.readinessStrategy = 'IMMEDIATE';
        plan.entrypoint = 'index.html';
        plan.executionTier = 'TIER1_DOM_SIMULATION';
        return plan;
      }

      // Library repository analysis: check for modules in subdirectories
      const jsFiles = [];
      const walkJs = (d) => {
        try {
          const entries = fs.readdirSync(d, { withFileTypes: true });
          for (const e of entries) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue;
            const full = path.join(d, e.name);
            if (e.isDirectory()) walkJs(full);
            else if (/\.(js|mjs|cjs)$/i.test(e.name) && !e.name.includes('.test.') && !e.name.includes('.spec.')) {
              jsFiles.push({ fullPath: full, relPath: path.relative(projectDir, full).replace(/\\/g, '/') });
            }
          }
        } catch {}
      };
      walkJs(projectDir);

      if (jsFiles.length > 0) {
        const libTarget = jsFiles[0];
        try {
          const harnessPath = path.join(projectDir, '__harness.js');
          const harnessContent = `
try {
  const mod = require('./${libTarget.relPath.replace(/\\/g, '/')}');
  console.log('[Agent Response] Node library loaded via isolated harness. Exports:', Object.keys(mod));
  process.exit(0);
} catch (e) {
  console.error('Library harness failed:', e.message);
  process.exit(1);
}
`;
          fs.writeFileSync(harnessPath, harnessContent, 'utf8');
          plan.framework = 'library-harness';
          plan.isGeneratedHarness = true;
          plan.executionMode = 'GENERATED_HARNESS';
          plan.communicationMode = 'STDIN';
          plan.readinessStrategy = 'PROCESS_HEALTH';
          plan.entrypoint = '__harness.js';
          plan.command = runtime.binPath;
          plan.args = [harnessPath];
          return plan;
        } catch {}
      }

      plan.framework = 'library';
      plan.isRunnable = false;
      plan.unrunnableReason = 'No runnable entrypoint or exported module found in Node repository.';
      plan.entrypoint = null;
      plan.args = [];
      return plan;
    }

    if (primaryScript) {
      if (primaryScript.startsWith(projectDir)) {
        plan.workingDirectory = projectDir;
      } else if (primaryScript.startsWith(workspaceDir)) {
        plan.workingDirectory = path.dirname(primaryScript);
      }
      plan.entrypoint = path.relative(plan.workingDirectory, primaryScript).replace(/\\/g, '/');
    } else {
      plan.entrypoint = 'index.js';
    }
    plan.command = runtime.binPath;

    if (isClientDom) {
      plan.framework = 'browser-client';
      plan.communicationMode = 'CLIENT_DOM';
      plan.readinessStrategy = 'IMMEDIATE';
      plan.executionTier = 'TIER1_DOM_SIMULATION';
      // Load DOM shim safely via -r
      if (fs.existsSync(domShimPath)) {
        try {
          const localShim = path.join(projectDir, '__domShim.cjs');
          fs.copyFileSync(domShimPath, localShim);
          plan.args = ['-r', './__domShim.cjs', plan.entrypoint];
        } catch {
          plan.args = ['-r', domShimPath, plan.entrypoint];
        }
      } else {
        plan.args = [plan.entrypoint];
      }
    } else if (isHttpServer) {
      plan.framework = 'express';
      plan.communicationMode = 'HTTP';
      plan.readinessStrategy = 'HTTP_PROBE';
      plan.args = [plan.entrypoint];
    } else {
      plan.framework = 'node-cli';
      plan.communicationMode = 'STDIN';
      plan.readinessStrategy = 'PROCESS_HEALTH';
      plan.args = [plan.entrypoint];
    }

    return plan;
  }

  /**
   * Plans execution for Java repositories (Spring Boot, JAR, CLI, single-file source).
   */
  static async _planJavaExecution(basePlan, project, runtime, manifest = {}) {
    const plan = { ...basePlan };
    const projectDir = project.directory || plan.workspaceDir;

    // 1. Locate JAR candidates (pre-built or packaged)
    const jarCandidates = (project.entrypointCandidates || []).filter(c => c.endsWith('.jar'));
    let selectedJar = jarCandidates[0] || null;

    if (!selectedJar) {
      // Check target/ or build/libs/ directly
      const targetDir = path.join(projectDir, 'target');
      const buildLibsDir = path.join(projectDir, 'build', 'libs');
      for (const d of [targetDir, buildLibsDir]) {
        if (fs.existsSync(d)) {
          try {
            const files = fs.readdirSync(d);
            const jar = files.find(f => f.endsWith('.jar') && !f.includes('-sources') && !f.includes('-javadoc'));
            if (jar) {
              selectedJar = path.relative(projectDir, path.join(d, jar)).replace(/\\/g, '/');
              break;
            }
          } catch {}
        }
      }
    }

    // 2. Detect Spring Boot or HTTP framework
    let isSpringBoot = false;
    const pomPath = path.join(projectDir, 'pom.xml');
    const gradlePath = path.join(projectDir, 'build.gradle');
    for (const manifestPath of [pomPath, gradlePath]) {
      if (fs.existsSync(manifestPath)) {
        try {
          const content = fs.readFileSync(manifestPath, 'utf8');
          if (content.includes('spring-boot')) isSpringBoot = true;
        } catch {}
      }
    }

    if (selectedJar) {
      plan.entrypoint = selectedJar;
      plan.command = runtime.binPath;
      if (isSpringBoot) {
        plan.framework = 'spring-boot';
        plan.communicationMode = 'HTTP';
        plan.readinessStrategy = 'HTTP_PROBE';
        plan.args = [`-Dserver.port=${plan.port}`, '-jar', path.resolve(projectDir, selectedJar)];
      } else {
        plan.framework = 'java-jar';
        plan.communicationMode = 'STDIN';
        plan.readinessStrategy = 'PROCESS_HEALTH';
        plan.args = ['-jar', path.resolve(projectDir, selectedJar)];
      }
      return plan;
    }

    // 3. Locate source entrypoints (Main.java, App.java, etc.)
    const javaSourceCandidates = (project.entrypointCandidates || []).filter(c => c.endsWith('.java'));
    const selectedSource = javaSourceCandidates[0] || null;

    if (selectedSource) {
      const fullSourcePath = path.resolve(projectDir, selectedSource);
      plan.entrypoint = selectedSource;
      plan.command = runtime.binPath;

      // Check if source code contains HTTP server
      let isHttp = false;
      try {
        const sourceCode = fs.readFileSync(fullSourcePath, 'utf8');
        if (/HttpServer\.create|SpringBootApplication|spark\.Spark|javalin/i.test(sourceCode)) {
          isHttp = true;
        }
      } catch {}

      if (isHttp) {
        plan.framework = 'java-http';
        plan.communicationMode = 'HTTP';
        plan.readinessStrategy = 'HTTP_PROBE';
      } else {
        plan.framework = 'java-cli';
        plan.communicationMode = 'STDIN';
        plan.readinessStrategy = 'PROCESS_HEALTH';
      }

      // Modern Java 11+ executes single-file source directly: java Main.java
      plan.args = [fullSourcePath];
      return plan;
    }

    // Fallback: library repository
    plan.framework = 'java-library';
    plan.isRunnable = false;
    plan.unrunnableReason = 'No executable JAR or Main.java entrypoint found in Java repository.';
    return plan;
  }

  /**
   * Plans execution for Go repositories.
   */
  static async _planGoExecution(basePlan, project, runtime, manifest = {}) {
    const plan = { ...basePlan };
    const projectDir = project.directory || plan.workspaceDir;

    const goCandidates = (project.entrypointCandidates || []).filter(c => c.endsWith('.go'));
    const selectedEntrypoint = goCandidates[0] || null;

    if (selectedEntrypoint) {
      const fullPath = path.resolve(projectDir, selectedEntrypoint);
      plan.entrypoint = selectedEntrypoint;
      plan.command = runtime.binPath;

      // Detect HTTP server in Go source
      let isHttp = false;
      try {
        const content = fs.readFileSync(fullPath, 'utf8');
        if (/http\.ListenAndServe|gin\.Default|fiber\.New|echo\.New|chi\.NewRouter/i.test(content)) {
          isHttp = true;
        }
      } catch {}

      if (isHttp) {
        plan.framework = 'go-http';
        plan.communicationMode = 'HTTP';
        plan.readinessStrategy = 'HTTP_PROBE';
      } else {
        plan.framework = 'go-cli';
        plan.communicationMode = 'STDIN';
        plan.readinessStrategy = 'PROCESS_HEALTH';
      }

      plan.args = ['run', fullPath];
      return plan;
    }

    // Check if `main.go` exists in root or `cmd/`
    const mainGo = path.join(projectDir, 'main.go');
    if (fs.existsSync(mainGo)) {
      plan.entrypoint = 'main.go';
      plan.command = runtime.binPath;
      plan.framework = 'go-cli';
      plan.communicationMode = 'STDIN';
      plan.readinessStrategy = 'PROCESS_HEALTH';
      plan.args = ['run', mainGo];
      return plan;
    }

    plan.framework = 'go-module';
    plan.isRunnable = false;
    plan.unrunnableReason = 'No runnable main.go entrypoint found in Go repository.';
    return plan;
  }
}

export default ExecutionPlanGenerator;
