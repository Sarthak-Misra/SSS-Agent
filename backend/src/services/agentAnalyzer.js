import fs from 'fs';
import path from 'path';
import { ProjectDiscoveryService } from './sandbox/index.js';

/**
 * Universal Domain-Agnostic Agent Analyzer
 * Statically analyzes any repository or directory to detect:
 * - Programming language & runtime
 * - AI Framework (LangGraph, LangChain, CrewAI, AutoGen, OpenAI SDK, etc.)
 * - Entry point
 * - Build command & start command
 * - Package manager & dependencies
 * - Exposed tools & functions
 * - HTTP endpoints
 * - External APIs & network dependencies
 * - Databases & storage
 * - LLM providers
 * - Required environment variables
 * - True detected capabilities (no fabrication)
 *
 * Produces a normalized Agent Manifest. Untrusted code is NEVER executed during analysis.
 */
export class AgentAnalyzer {
  /**
   * Analyzes an agent directory or repository.
   * @param {string} targetDir
   * @param {object} hints - Optional user hints (e.g. { runtime, framework, entryPoint, repoUrl, branch })
   * @returns {Promise<object>} Normalized AgentManifest
   */
  static async analyze(targetDir, hints = {}) {
    if (!targetDir || !fs.existsSync(targetDir)) {
      throw new Error(`Target directory does not exist: ${targetDir}`);
    }

    const files = await this._scanDirectory(targetDir);

    const manifest = {
      name: path.basename(targetDir),
      repoUrl: hints.repoUrl || '',
      branch: hints.branch || 'main',
      language: 'unknown',
      runtime: 'unknown',
      framework: 'custom',
      packageManager: 'unknown',
      entryPoint: null,
      buildCommand: null,
      startCommand: null,
      dependencies: [],
      detectedTools: [],
      detectedEndpoints: [],
      detectedModels: [],
      detectedFrontendFeatures: [],
      detectedBusinessRules: [],
      detectedCapabilities: [],
      structureSummary: await this.analyzeStructure(targetDir),
      // Auxiliary system properties
      tools: [],
      llmProviders: [],
      externalServices: [],
      environmentVariables: [],
      envRequirements: [],
      missingVariables: [],
      networkRequirements: [],
      databaseRequirements: [],
      dockerConfig: null,
      sandboxProfile: 'docker-isolated',
      status: 'ANALYZED',
      analyzedAt: new Date().toISOString(),
    };

    // 1. Detect Docker configuration
    const dockerfile = files.find(f => f.name.toLowerCase() === 'dockerfile');
    const composeFile = files.find(f => /docker-compose\.ya?ml$/i.test(f.name));
    if (dockerfile || composeFile) {
      manifest.dockerConfig = {
        hasDockerfile: !!dockerfile,
        hasCompose: !!composeFile,
        dockerfilePath: dockerfile?.relativePath || null,
      };
    }

    // 2. Discover projects and manifests recursively
    const discovery = await ProjectDiscoveryService.discoverProjects(targetDir);
    manifest.discovery = discovery;
    const primaryProj = discovery.primaryProject;

    const hasPackageJson = files.some(f => f.name === 'package.json');
    const hasRequirementsTxt = files.some(f => f.name === 'requirements.txt');
    const hasPyproject = files.some(f => f.name === 'pyproject.toml');
    const hasPipfile = files.some(f => f.name === 'Pipfile');
    const hasGoMod = files.some(f => f.name === 'go.mod');
    const hasPomXml = files.some(f => f.name === 'pom.xml');
    const hasBuildGradle = files.some(f => f.name === 'build.gradle');
    const hasCargoToml = files.some(f => f.name === 'Cargo.toml');
    const hasTsConfig = files.some(f => f.name === 'tsconfig.json');

    // Dynamically locate any package.json across discovered projects (prioritizing primary runnable project)
    const pkgProjects = discovery.projects.filter(p => p.manifests.some(m => m.manifest === 'package.json'));
    const effectivePkgProj = pkgProjects.find(p => p === primaryProj) ||
      pkgProjects.find(p => p.scripts?.start) ||
      pkgProjects.find(p => p.relativePath === '.') ||
      pkgProjects[0];
    const effectivePkgPath = effectivePkgProj
      ? effectivePkgProj.manifests.find(m => m.manifest === 'package.json')?.fullPath
      : null;
    const subPkgPrefix = (effectivePkgProj && effectivePkgProj.relativePath !== '.') ? effectivePkgProj.relativePath : '';
    const hasEffectivePkg = !!effectivePkgPath;
    const countJs = files.filter(f => f.name.endsWith('.js') || f.name.endsWith('.ts')).length;
    const countPy = files.filter(f => f.name.endsWith('.py')).length;

    if (hints.runtime && hints.runtime !== 'auto' && hints.runtime !== 'Auto Detect') {
      const lowerHint = hints.runtime.toLowerCase();
      if (lowerHint.includes('python') || lowerHint === 'py') {
        manifest.language = 'Python';
        manifest.runtime = 'python';
      } else if (lowerHint.includes('node') || lowerHint.includes('js') || lowerHint.includes('ts')) {
        manifest.language = hasTsConfig ? 'TypeScript' : 'JavaScript';
        manifest.runtime = 'node';
      } else {
        manifest.runtime = hints.runtime;
        manifest.language = hints.runtime;
      }
    } else if (primaryProj && primaryProj.ecosystem !== 'unknown') {
      manifest.runtime = primaryProj.ecosystem;
      if (primaryProj.ecosystem === 'python') {
        manifest.language = 'Python';
      } else if (primaryProj.ecosystem === 'node') {
        manifest.language = (hasTsConfig || files.some(f => f.name.endsWith('.ts'))) ? 'TypeScript' : 'JavaScript';
      } else if (primaryProj.ecosystem === 'go') {
        manifest.language = 'Go';
      } else if (primaryProj.ecosystem === 'java') {
        manifest.language = 'Java';
      } else if (primaryProj.ecosystem === 'rust') {
        manifest.language = 'Rust';
      }
    } else if (hasEffectivePkg && (countJs >= countPy || !hasRequirementsTxt)) {
      manifest.language = (hasTsConfig || files.some(f => f.name.endsWith('.ts'))) ? 'TypeScript' : 'JavaScript';
      manifest.runtime = 'node';
    } else if (hasRequirementsTxt || hasPyproject || hasPipfile || (countPy > countJs)) {
      manifest.language = 'Python';
      manifest.runtime = 'python';
    } else if (hasPackageJson || hasEffectivePkg || files.some(f => f.name.endsWith('.js') || f.name.endsWith('.ts'))) {
      manifest.language = (hasTsConfig || files.some(f => f.name.endsWith('.ts'))) ? 'TypeScript' : 'JavaScript';
      manifest.runtime = 'node';
    } else if (hasGoMod || files.some(f => f.name.endsWith('.go'))) {
      manifest.language = 'Go';
      manifest.runtime = 'go';
    } else if (hasPomXml || hasBuildGradle || files.some(f => f.name.endsWith('.java'))) {
      manifest.language = 'Java';
      manifest.runtime = 'java';
    } else if (hasCargoToml || files.some(f => f.name.endsWith('.rs'))) {
      manifest.language = 'Rust';
      manifest.runtime = 'rust';
    }

    // 3. Extract Dependencies, Package Manager, Build & Start Commands
    if (manifest.language === 'JavaScript' || manifest.language === 'TypeScript' || hasPackageJson || hasEffectivePkg) {
      manifest.packageManager = files.some(f => f.name === 'pnpm-lock.yaml') ? 'pnpm' :
        files.some(f => f.name === 'yarn.lock') ? 'yarn' : 'npm';

      if (effectivePkgPath) {
        try {
          const pkg = JSON.parse(fs.readFileSync(effectivePkgPath, 'utf8'));
          manifest.name = pkg.name || manifest.name;
          const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          manifest.dependencies = Object.keys(deps);

          if (pkg.scripts?.build) {
            manifest.buildCommand = subPkgPrefix ? `npm --prefix ${subPkgPrefix} run build` : `${manifest.packageManager} run build`;
          }

          if (pkg.scripts?.start) {
            manifest.startCommand = subPkgPrefix ? `npm --prefix ${subPkgPrefix} start` : `${manifest.packageManager} start`;
            if (!manifest.entryPoint) {
              const rawEntry = this._extractEntryFromScript(pkg.scripts.start);
              manifest.entryPoint = subPkgPrefix && rawEntry && !rawEntry.startsWith(subPkgPrefix)
                ? `${subPkgPrefix}/${rawEntry}`
                : rawEntry;
            }
          }

          if (!manifest.entryPoint && pkg.main) {
            manifest.entryPoint = subPkgPrefix ? `${subPkgPrefix}/${pkg.main}` : pkg.main;
          }
        } catch { /* ignore parse error */ }
      }
    } else if (manifest.language === 'Python' || hasRequirementsTxt || hasPyproject) {
      manifest.packageManager = hasPipfile ? 'pipenv' : (hasPyproject ? 'poetry' : 'pip');

      const reqManifest = discovery.projects.flatMap(p => p.manifests).find(m => m.manifest.toLowerCase() === 'requirements.txt');
      const pypManifest = discovery.projects.flatMap(p => p.manifests).find(m => m.manifest.toLowerCase() === 'pyproject.toml');

      if (reqManifest && fs.existsSync(reqManifest.fullPath)) {
        try {
          const content = fs.readFileSync(reqManifest.fullPath, 'utf8');
          manifest.dependencies = content
            .split('\n')
            .map(l => l.trim().split(/[=<>~;#]/)[0].trim())
            .filter(l => l && !l.startsWith('#') && !l.startsWith('-'));
        } catch { /* ignore */ }
      } else if (pypManifest && fs.existsSync(pypManifest.fullPath)) {
        try {
          const content = fs.readFileSync(pypManifest.fullPath, 'utf8');
          const depMatches = content.matchAll(/([a-zA-Z0-9_-]+)\s*=\s*["'][^"']+["']/g);
          for (const m of depMatches) {
            if (!['name', 'version', 'description'].includes(m[1].toLowerCase())) {
              manifest.dependencies.push(m[1]);
            }
          }
        } catch { /* ignore */ }
      }
    } else if (manifest.language === 'Go') {
      manifest.packageManager = 'go';
      manifest.buildCommand = 'go build ./...';
    } else if (manifest.language === 'Java') {
      manifest.packageManager = hasPomXml ? 'maven' : 'gradle';
      manifest.buildCommand = hasPomXml ? 'mvn clean package -DskipTests' : './gradlew build -x test';
    } else if (manifest.language === 'Rust') {
      manifest.packageManager = 'cargo';
      manifest.buildCommand = 'cargo build --release';
    }

    // 4. Resolve Entry Point if still null
    if (!manifest.entryPoint) {
      if (hints.entryPoint && hints.entryPoint !== 'auto' && hints.entryPoint !== 'Auto Detect') {
        manifest.entryPoint = hints.entryPoint;
      } else if (primaryProj && primaryProj.entrypointCandidates.length > 0) {
        const cand = primaryProj.entrypointCandidates[0];
        manifest.entryPoint = (primaryProj.relativePath && primaryProj.relativePath !== '.' && !cand.startsWith(primaryProj.relativePath))
          ? `${primaryProj.relativePath}/${cand}`
          : cand;
      } else if (manifest.language === 'Python') {
        const candidatePy = [
          'agent.py', 'main.py', 'app.py', 'server.py', 'run.py', 'index.py',
          'src/agent.py', 'src/main.py', 'src/app.py',
          'backend/main.py', 'backend/app.py', 'backend/server.py', 'backend/src/main.py', 'backend/src/app.py',
          'server/main.py', 'server/app.py', 'server/server.py', 'api/main.py', 'api/app.py',
        ];
        for (const cand of candidatePy) {
          const match = files.find(f => f.relativePath.replace(/\\/g, '/') === cand || f.name === cand);
          if (match) {
            manifest.entryPoint = match.relativePath.replace(/\\/g, '/');
            break;
          }
        }
        if (!manifest.entryPoint) {
          const anyPy = files.find(f => f.name.endsWith('.py') && !f.name.startsWith('test_') && !f.name.endsWith('_test.py'));
          manifest.entryPoint = anyPy?.relativePath.replace(/\\/g, '/') || null;
        }
      } else if (manifest.language === 'JavaScript' || manifest.language === 'TypeScript') {
        const candidateJs = [
          'agent.js', 'index.js', 'main.js', 'app.js', 'server.js',
          'agent.ts', 'index.ts', 'main.ts', 'app.ts',
          'src/agent.js', 'src/index.js', 'src/main.js', 'src/agent.ts', 'src/index.ts', 'src/main.ts',
          'backend/src/server.js', 'backend/src/index.js', 'backend/src/app.js', 'backend/server.js', 'backend/index.js',
          'server/server.js', 'server/index.js', 'api/server.js', 'api/index.js',
        ];
        for (const cand of candidateJs) {
          const match = files.find(f => f.relativePath.replace(/\\/g, '/') === cand || f.name === cand);
          if (match) {
            manifest.entryPoint = match.relativePath.replace(/\\/g, '/');
            break;
          }
        }
        if (!manifest.entryPoint) {
          const anyJs = files.find(f => (f.name.endsWith('.js') || f.name.endsWith('.ts')) && !f.name.includes('.test.') && !f.name.includes('.spec.'));
          manifest.entryPoint = anyJs?.relativePath.replace(/\\/g, '/') || null;
        }
      }
    }

    // Set default start command if not explicitly defined
    if (!manifest.startCommand && manifest.entryPoint) {
      const allDepsLower = manifest.dependencies.map(d => d.toLowerCase());
      if (manifest.language === 'Python') {
        if (allDepsLower.some(d => d.includes('fastapi')) || manifest.framework === 'FastAPI') {
          const mod = manifest.entryPoint.replace(/\.py$/, '').replace(/[\\/]/g, '.');
          manifest.startCommand = `uvicorn ${mod}:app --port 8000`;
        } else {
          manifest.startCommand = `python ${manifest.entryPoint}`;
        }
      } else if (/\.(js|mjs|cjs)$/i.test(manifest.entryPoint) || manifest.language === 'JavaScript') {
        manifest.startCommand = `node ${manifest.entryPoint}`;
      } else if (manifest.language === 'TypeScript' && !/\.(js|mjs|cjs)$/i.test(manifest.entryPoint)) {
        manifest.startCommand = `npx ts-node ${manifest.entryPoint}`;
      } else {
        manifest.startCommand = `node ${manifest.entryPoint}`;
      }
    }

    // 5. Detect AI Framework
    const allDeps = manifest.dependencies.map(d => d.toLowerCase());
    if (hints.framework && hints.framework !== 'auto' && hints.framework !== 'Auto Detect') {
      manifest.framework = hints.framework;
    } else if (allDeps.some(d => d.includes('langgraph'))) {
      manifest.framework = 'LangGraph';
    } else if (allDeps.some(d => d.includes('crewai'))) {
      manifest.framework = 'CrewAI';
    } else if (allDeps.some(d => d.includes('autogen') || d.includes('pyautogen'))) {
      manifest.framework = 'AutoGen';
    } else if (allDeps.some(d => d.includes('langchain'))) {
      manifest.framework = 'LangChain';
    } else if (allDeps.some(d => d.includes('llama-index') || d.includes('llamaindex'))) {
      manifest.framework = 'LlamaIndex';
    } else if (allDeps.some(d => d.includes('openai'))) {
      manifest.framework = 'OpenAI SDK';
    } else if (allDeps.some(d => d.includes('anthropic'))) {
      manifest.framework = 'Anthropic SDK';
    } else if (allDeps.some(d => d.includes('@google/genai') || d.includes('google-generativeai'))) {
      manifest.framework = 'Google GenAI';
    } else if (allDeps.some(d => d.includes('fastapi'))) {
      manifest.framework = 'FastAPI';
    } else if (allDeps.some(d => d.includes('express'))) {
      manifest.framework = 'Express';
    }

    // 6. Inspect Source Code for Tools, Endpoints, External APIs, and Env Vars
    await this._inspectSourceFiles(targetDir, files, manifest);

    // 7. Deduplicate & normalize
    manifest.dependencies = [...new Set(manifest.dependencies)];
    manifest.detectedTools = [...new Set(manifest.detectedTools)];
    manifest.tools = [...manifest.detectedTools]; // Backwards compatibility
    manifest.llmProviders = [...new Set(manifest.llmProviders)];
    manifest.externalServices = [...new Set(manifest.externalServices)];
    manifest.environmentVariables = [...new Set(manifest.environmentVariables)];
    manifest.networkRequirements = [...new Set(manifest.networkRequirements)];
    manifest.databaseRequirements = [...new Set(manifest.databaseRequirements)];

    // 7. Multi-source Environment Requirements Analysis
    const envAnalysis = await this._detectEnvironmentRequirements(targetDir, files, manifest, hints.environment || {});
    manifest.envRequirements = envAnalysis.envRequirements;
    manifest.environmentVariables = [...new Set([...manifest.environmentVariables, ...envAnalysis.environmentVariables])];
    manifest.missingVariables = envAnalysis.missingVariables;

    // Deduplicate endpoints by method + path (prefer entries with richer metadata)
    const endpointMap = new Map();
    for (const ep of manifest.detectedEndpoints) {
      const cleanPath = ep.path?.startsWith('/') ? ep.path : `/${ep.path || ''}`;
      const key = `${ep.method}:${cleanPath}`;
      const existingEp = endpointMap.get(key);
      if (!existingEp || ((ep.bodyFields?.length || 0) > (existingEp.bodyFields?.length || 0))) {
        endpointMap.set(key, { ...ep, path: cleanPath });
      }
    }
    manifest.detectedEndpoints = Array.from(endpointMap.values());

    // Deduplicate detected models by name
    const modelMap = new Map();
    for (const m of manifest.detectedModels || []) {
      const key = (m.name || '').toLowerCase();
      if (!key) continue;
      const existingM = modelMap.get(key);
      if (!existingM) {
        modelMap.set(key, {
          name: m.name,
          fields: [...new Set(m.fields || [])].slice(0, 25),
          source: m.source || '',
        });
      } else {
        existingM.fields = [...new Set([...existingM.fields, ...(m.fields || [])])].slice(0, 25);
      }
    }
    manifest.detectedModels = Array.from(modelMap.values());

    // 8. Infer Capabilities purely from evidence — never fabricate or assume domains
    const KNOWN_AI_FRAMEWORKS = [
      'LangGraph', 'CrewAI', 'AutoGen', 'LangChain', 'LlamaIndex',
      'OpenAI SDK', 'Anthropic SDK', 'Google GenAI',
    ];
    const isAiFramework = KNOWN_AI_FRAMEWORKS.some(f => (manifest.framework || '').toLowerCase().includes(f.toLowerCase()));

    const capabilities = new Set();
    if (manifest.llmProviders.length > 0 || isAiFramework) {
      capabilities.add('llm_reasoning');
    }
    if (manifest.detectedTools.length > 0 && (manifest.llmProviders.length > 0 || isAiFramework)) {
      capabilities.add('tool_execution');
    }
    if (manifest.detectedEndpoints.length > 0) {
      capabilities.add('http_service');
    }
    if (manifest.databaseRequirements.length > 0) {
      capabilities.add('database_storage');
    }
    if (manifest.externalServices.length > 0 || manifest.networkRequirements.length > 0) {
      capabilities.add('external_api_calls');
    }

    // 8b. Robust Archetype & Interaction Protocol Detection (Distinguishes AI Agents from conventional Web Apps/APIs)
    const conversationalEndpoints = (manifest.detectedEndpoints || []).filter(e => {
      const p = (e.path || '').toLowerCase();
      return p.includes('chat') || p.includes('agent') || p.includes('bot') ||
             p.includes('completions') || p.includes('generate') || p.includes('ask') ||
             p.includes('query') || p.includes('predict') || p.includes('conversation');
    });

    const hasLlmProviders = (manifest.llmProviders || []).length > 0;
    const hasAgentFramework = isAiFramework;
    const hasConversationalEndpoint = conversationalEndpoints.length > 0;
    const hasAgentTools = (manifest.detectedTools || []).length > 0 && (hasLlmProviders || hasAgentFramework);

    const hasAgentInterface = hasLlmProviders || hasAgentFramework || hasConversationalEndpoint || hasAgentTools;

    let archetype = 'CLI_APPLICATION';
    let interactionProtocol = 'CLI_BATCH';

    if (hasAgentInterface) {
      archetype = 'AI_AGENT';
      capabilities.add('ai_agent');
      interactionProtocol = hasConversationalEndpoint ? 'HTTP_CHAT_API' : 'CLI_STDIN_STDOUT';
    } else if (manifest.detectedEndpoints.length > 0) {
      archetype = 'REST_API';
      interactionProtocol = 'REST_API';
    } else if (manifest.framework === 'browser-client' || (!manifest.entryPoint && files.some(f => f.name === 'index.html'))) {
      archetype = 'STATIC_FRONTEND';
      interactionProtocol = 'STATIC_WEB';
    } else if (manifest.entryPoint) {
      archetype = 'CLI_APPLICATION';
      interactionProtocol = 'CLI_BATCH';
    }

    manifest.archetype = archetype;
    manifest.hasAgentInterface = hasAgentInterface;
    manifest.conversationalEndpoints = conversationalEndpoints;
    manifest.interactionProtocol = interactionProtocol;
    manifest.detectedCapabilities = [...capabilities];

    // Status: CONFIGURATION_REQUIRED if missing required environment variables, READY if entry point was detected, else ANALYZED
    if (manifest.missingVariables && manifest.missingVariables.length > 0) {
      manifest.status = 'CONFIGURATION_REQUIRED';
    } else {
      manifest.status = manifest.entryPoint ? 'READY' : 'ANALYZED';
    }

    return manifest;
  }

  /**
   * Recursively scans directory for file descriptors up to a safe depth.
   */
  static async _scanDirectory(dir, maxDepth = 4, currentDepth = 0, rootDir = dir) {
    if (currentDepth > maxDepth) return [];
    let results = [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.git' ||
          entry.name === '__pycache__' ||
          entry.name === '.venv' ||
          entry.name === 'venv' ||
          entry.name === 'dist' ||
          entry.name === 'build'
        ) {
          continue;
        }
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const sub = await this._scanDirectory(fullPath, maxDepth, currentDepth + 1, rootDir);
          results.push(...sub);
        } else {
          results.push({
            name: entry.name,
            fullPath,
            relativePath: path.relative(rootDir, fullPath).replace(/\\/g, '/'),
          });
        }
      }
    } catch { /* ignore inaccessible dirs */ }
    return results;
  }

  /**
   * Scans text in code files to statically detect tools, HTTP endpoints, APIs, and env vars.
   * Does NOT execute code.
   */
  static async _inspectSourceFiles(targetDir, files, manifest) {
    const priorityScore = (relPath) => {
      const lower = relPath.toLowerCase().replace(/\\/g, '/');
      const isFrontend = /\.(tsx|jsx|vue)$/i.test(lower);
      // Backend entrypoints, routes, controllers, models, and schemas always come first
      if (!isFrontend && /(?:^|\/)(?:server|app|main|index)\.(?:js|ts|mjs|cjs|py|go|java|rb)$/i.test(lower)) return 0;
      if (!isFrontend && /(?:routes?|routers?|controllers?|endpoints?|models?|schemas?|entities|handlers?|services?)/i.test(lower)) return 0;
      if (/\.(prisma|sql)$/i.test(lower)) return 0;
      if (!isFrontend && /(?:middleware|api|agent|tool|bot|prompt|db|database|config|utils?)/i.test(lower)) return 1;
      if (!isFrontend) return 2;
      // Frontend UI files scanned after backend so they never crowd out API routes
      if (/(?:pages?|components?|forms?|api|services?)/i.test(lower)) return 3;
      return 4;
    };

    const allCodeFiles = files
      .filter(f =>
        /\.(js|ts|mjs|cjs|py|go|java|rb|sh|prisma|sql|tsx|jsx|vue)$/i.test(f.name) &&
        !f.name.endsWith('.min.js') &&
        !f.name.includes('.test.') &&
        !f.name.includes('.spec.')
      )
      .sort((a, b) => priorityScore(a.relativePath) - priorityScore(b.relativePath));

    // Keep all priority-0/1 backend files unconditionally, plus up to 120 additional files (total cap 250)
    const coreBackendFiles = allCodeFiles.filter(f => priorityScore(f.relativePath) <= 1);
    const remainingFiles = allCodeFiles.filter(f => priorityScore(f.relativePath) > 1).slice(0, 120);
    const codeFiles = [...coreBackendFiles, ...remainingFiles].slice(0, 250);

    const loadedFiles = [];
    for (const f of codeFiles) {
      try {
        const content = fs.readFileSync(f.fullPath, 'utf8');
        loadedFiles.push({ ...f, content });
      } catch { /* ignore read error */ }
    }

    const routePrefixMap = this._buildRoutePrefixMap(loadedFiles);

    for (const f of loadedFiles) {
      const prefixes = routePrefixMap.get(f.relativePath) || [];
      if (/\.(prisma|sql)$/i.test(f.name)) {
        this._extractModels(f.content, f.relativePath, manifest);
        continue;
      }
      if (/\.(tsx|jsx|vue)$/i.test(f.name)) {
        this._extractFrontendFeatures(f.content, f.relativePath, manifest);
        this._extractEnvVars(f.content, manifest);
        continue;
      }
      this._extractTools(f.content, f.name, manifest);
      this._extractEndpoints(f.content, manifest, prefixes, f.relativePath);
      this._extractModels(f.content, f.relativePath, manifest);
      this._extractBusinessRules(f.content, f.relativePath, manifest);
      this._extractEnvVars(f.content, manifest);
      this._extractExternalServices(f.content, manifest);
      this._extractLLMProviders(f.content, manifest);
    }
  }

  static _extractFrontendFeatures(content, relativePath, manifest) {
    const formFields = new Set();
    for (const m of content.matchAll(/\b(?:name|id)\s*=\s*["']([a-zA-Z0-9_.-]{2,40})["']/g)) {
      if (!['root', 'app', 'main', 'viewport', 'description'].includes(m[1].toLowerCase())) {
        formFields.add(m[1]);
      }
    }
    for (const m of content.matchAll(/const\s*\[\s*([a-zA-Z][a-zA-Z0-9_]{1,30})\s*,\s*set[A-Z][a-zA-Z0-9_]*\s*\]\s*=\s*useState/g)) {
      if (!['loading', 'error', 'open', 'isOpen', 'active', 'tab', 'step'].includes(m[1])) {
        formFields.add(m[1]);
      }
    }
    const apiCalls = new Set();
    for (const m of content.matchAll(/['"`](\/api\/[a-zA-Z0-9_\/:${}.-]+)['"`]/g)) {
      apiCalls.add(m[1]);
    }
    const validations = [];
    if (/required\b|isRequired|yup\.|zod\.|pattern=|minLength|maxLength/i.test(content)) {
      validations.push('form validation / required fields');
    }
    if (formFields.size > 0 || apiCalls.size > 0) {
      manifest.detectedFrontendFeatures.push({
        file: relativePath,
        feature: path.basename(relativePath, path.extname(relativePath)),
        formFields: Array.from(formFields).slice(0, 12),
        apiCalls: Array.from(apiCalls).slice(0, 10),
        validations,
      });
    }
  }

  static _extractBusinessRules(content, relativePath, manifest) {
    if (!/(controller|service|validator|middleware|route)/i.test(relativePath)) return;
    const errorMsgs = new Set();
    for (const m of content.matchAll(/res\.status\s*\(\s*(400|401|403|404|409|422)\s*\)\s*\.json\s*\(\s*\{\s*(?:error|message)\s*:\s*['"`]([^'"`]{4,100})['"`]/g)) {
      errorMsgs.add(`HTTP ${m[1]}: ${m[2]}`);
    }
    const checks = new Set();
    if (/findOne\s*\(|already exists|duplicate/i.test(content)) checks.add('duplicate/conflict enforcement');
    if (/protect|jwt\.verify|req\.user|role\s*!==|role\s*===/i.test(content)) checks.add('role & token authorization');
    if (/required|!\w+\s*\|\|/i.test(content)) checks.add('mandatory input validation');
    if (/status\s*===|transition|state/i.test(content)) checks.add('workflow status check');

    if (errorMsgs.size > 0 || checks.size > 0) {
      manifest.detectedBusinessRules.push({
        file: relativePath,
        checks: Array.from(checks),
        errorResponses: Array.from(errorMsgs).slice(0, 8),
      });
    }
  }

  static _extractTools(content, fileName, manifest) {
    // 1. Python @tool or tool decorators: @tool, @function_tool, @structured_tool
    const pyToolMatches = content.matchAll(/@(?:tool|function_tool|structured_tool|agent\.tool)\s*(?:\(.*?\))?\s*\n\s*def\s+([a-zA-Z0-9_]+)/g);
    for (const m of pyToolMatches) {
      manifest.detectedTools.push(m[1]);
    }

    // 2. Python tool definitions inside tools.py or tool_*.py
    if (/tool/i.test(fileName) && fileName.endsWith('.py')) {
      const funcMatches = content.matchAll(/def\s+([a-zA-Z0-9_]+)\s*\([^)]*\):\s*(?:"""|''')/g);
      for (const m of funcMatches) {
        if (!m[1].startsWith('_')) {
          manifest.detectedTools.push(m[1]);
        }
      }
    }

    // 3. JS/TS tool definitions: tool({ name: "...", ... }) or dynamicTool({ name: "..." })
    const toolCallDefMatches = content.matchAll(/tool\(\s*\{\s*name:\s*['"]([a-zA-Z0-9_]+)['"]/g);
    for (const m of toolCallDefMatches) {
      manifest.detectedTools.push(m[1]);
    }

    // 4. OpenAI / LangChain tools array: tools = [tool1, tool2]
    const toolsArrayMatch = content.match(/tools\s*=\s*\[([^\]]+)\]/);
    if (toolsArrayMatch) {
      const inner = toolsArrayMatch[1];
      const items = inner.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(s => /^[a-zA-Z0-9_]+$/.test(s));
      manifest.detectedTools.push(...items);
    }

    // 5. Generic Tool schema: name: "..." alongside description: "..."
    const jsToolMatches = content.matchAll(/name\s*:\s*['"]([a-zA-Z0-9_]+)['"]\s*,\s*description\s*:/g);
    for (const m of jsToolMatches) {
      manifest.detectedTools.push(m[1]);
    }
  }

  static _resolveImportTarget(fromRelPath, spec, knownPaths) {
    if (!spec || (!spec.startsWith('.') && !spec.includes('/'))) return null;
    const fromDir = path.posix.dirname(fromRelPath.replace(/\\/g, '/'));
    const normalizedSpec = spec.replace(/\\/g, '/').replace(/\.(js|ts|mjs|cjs|py)$/i, '');
    const joined = spec.startsWith('.')
      ? path.posix.normalize(path.posix.join(fromDir, normalizedSpec))
      : normalizedSpec;

    for (const kp of knownPaths) {
      const kpNoExt = kp.replace(/\.(js|ts|mjs|cjs|py)$/i, '');
      if (kpNoExt === joined || kpNoExt === `${joined}/index` || kpNoExt === `${joined}/__init__`) {
        return kp;
      }
    }
    return null;
  }

  static _buildRoutePrefixMap(loadedFiles) {
    const prefixMap = new Map();
    const knownPaths = loadedFiles.map(f => f.relativePath.replace(/\\/g, '/'));
    const addPrefix = (targetRel, prefix) => {
      if (!targetRel || !prefix) return;
      const clean = prefix.startsWith('/') ? prefix : `/${prefix}`;
      if (!prefixMap.has(targetRel)) prefixMap.set(targetRel, new Set());
      prefixMap.get(targetRel).add(clean);
    };

    for (const f of loadedFiles) {
      const rel = f.relativePath.replace(/\\/g, '/');
      const varToFile = new Map();

      // JS ES imports: import x from './routes/x.js' or import { a as x } from './routes/x'
      for (const m of f.content.matchAll(/import\s+(?:\*\s+as\s+)?([a-zA-Z0-9_$]+)\s+from\s+['"]([^'"]+)['"]/g)) {
        const target = this._resolveImportTarget(rel, m[2], knownPaths);
        if (target) varToFile.set(m[1], target);
      }
      for (const m of f.content.matchAll(/import\s*\{([^}]+)\}\s*from\s+['"]([^'"]+)['"]/g)) {
        const target = this._resolveImportTarget(rel, m[2], knownPaths);
        if (target) {
          for (const part of m[1].split(',')) {
            const alias = part.trim().split(/\s+as\s+/).pop().trim();
            if (alias) varToFile.set(alias, target);
          }
        }
      }
      // JS CommonJS requires: const x = require('./routes/x')
      for (const m of f.content.matchAll(/(?:const|let|var)\s+(?:\{[^}]+\}|([a-zA-Z0-9_$]+))\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const target = this._resolveImportTarget(rel, m[2], knownPaths);
        if (target && m[1]) varToFile.set(m[1], target);
      }
      // Python: from pkg.mod import router as x  OR  import pkg.mod as x
      for (const m of f.content.matchAll(/from\s+([a-zA-Z0-9_.]+)\s+import\s+([a-zA-Z0-9_,\s]+?)(?:\r?\n|$)/g)) {
        const modPath = m[1].replace(/^\.+/, '').replace(/\./g, '/');
        const target = knownPaths.find(kp => kp.replace(/\.(py)$/i, '') === modPath || kp.endsWith(`/${modPath}.py`) || kp.endsWith(`/${modPath}/__init__.py`));
        if (target) {
          for (const part of m[2].split(',')) {
            const alias = part.trim().split(/\s+as\s+/).pop().trim();
            if (alias) varToFile.set(alias, target);
          }
        }
      }

      // Express mounts: app.use('/api/patients', patientRoutes) or app.use('/api/patients', require('./routes/patients'))
      for (const m of f.content.matchAll(/(?:app|router|server|api)\s*\.\s*use\s*\(\s*['"]([^'"]+)['"]\s*,\s*(?:require\s*\(\s*['"]([^'"]+)['"]\s*\)|([a-zA-Z0-9_$]+))/g)) {
        const mountPath = m[1];
        const reqSpec = m[2];
        const varName = m[3];
        const target = reqSpec ? this._resolveImportTarget(rel, reqSpec, knownPaths) : varToFile.get(varName);
        if (target) addPrefix(target, mountPath);
      }

      // FastAPI include_router(routerVar, prefix='/api/items')
      for (const m of f.content.matchAll(/(?:app|router|api)\s*\.\s*include_router\s*\(\s*([a-zA-Z0-9_]+)\s*,[^)]*prefix\s*=\s*['"]([^'"]+)['"]/g)) {
        const target = varToFile.get(m[1]);
        if (target) addPrefix(target, m[2]);
      }
    }

    const result = new Map();
    for (const [k, set] of prefixMap.entries()) {
      result.set(k, Array.from(set));
    }
    return result;
  }

  static _joinRoutePath(prefix, routePath) {
    const cleanRoute = (routePath || '').trim();
    if (!prefix || prefix === '/') return cleanRoute.startsWith('/') ? cleanRoute : `/${cleanRoute}`;
    const normPrefix = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    const normRoute = cleanRoute.startsWith('/') ? cleanRoute : `/${cleanRoute}`;
    if (normRoute === normPrefix || normRoute.startsWith(`${normPrefix}/`)) return normRoute;
    if (normRoute === '/') return normPrefix;
    return `${normPrefix}${normRoute}`;
  }

  static _extractBodyFieldHints(slice) {
    const fields = new Set();
    for (const m of slice.matchAll(/const\s*\{([^}]{1,160})\}\s*=\s*req\.body/g)) {
      for (const raw of m[1].split(',')) {
        const key = raw.split(':')[0].split('=')[0].trim();
        if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) fields.add(key);
      }
    }
    for (const m of slice.matchAll(/req\.body\.([a-zA-Z_][a-zA-Z0-9_]*)/g)) {
      fields.add(m[1]);
    }
    return Array.from(fields).slice(0, 10);
  }

  static _extractEndpoints(content, manifest, routePrefixes = [], fileRelativePath = '') {
    // Detect same-file router/blueprint prefix (e.g., APIRouter(prefix="/api/items"))
    const localPrefixes = [];
    for (const m of content.matchAll(/(?:APIRouter|Blueprint)\s*\([^)]*(?:prefix|url_prefix)\s*=\s*['"]([^'"]+)['"]/g)) {
      localPrefixes.push(m[1]);
    }

    const fileGlobalAuth = /\brouter\.use\s*\(\s*(?:protect|authenticate|verifyToken|requireAuth|authMiddleware)\b/.test(content);

    const pushEndpoint = (method, rawPath, receiver, matchIndex) => {
      const routeDeclSlice = content.slice(matchIndex, matchIndex + 220);
      const lineEnd = routeDeclSlice.indexOf('\n');
      const declLine = lineEnd >= 0 ? routeDeclSlice.slice(0, lineEnd) : routeDeclSlice;
      const prevSlice = content.slice(Math.max(0, matchIndex - 200), matchIndex);
      const hasRouteAuth = /\b(protect|authenticate|verifyToken|requireAuth|authMiddleware|adminOnly|hospitalOnly|doctorOnly|patientOnly|Depends\s*\(\s*get_current)/i.test(declLine) ||
        /@(?:login_required|jwt_required|auth_required)/i.test(prevSlice);
      const requiresAuth = Boolean(hasRouteAuth || (receiver === 'router' && fileGlobalAuth));

      const hints = this._extractBodyFieldHints(content.slice(matchIndex, matchIndex + 450));
      const usePrefixes = (receiver === 'router' || receiver === 'api_router') && routePrefixes.length > 0
        ? routePrefixes
        : (localPrefixes.length > 0 && receiver === 'router' ? localPrefixes : [null]);

      for (const pfx of usePrefixes) {
        const fullPrefix = pfx && localPrefixes.length > 0 && pfx !== localPrefixes[0]
          ? this._joinRoutePath(pfx, localPrefixes[0])
          : (pfx || (localPrefixes.length > 0 && receiver === 'router' ? localPrefixes[0] : null));
        const finalPath = fullPrefix ? this._joinRoutePath(fullPrefix, rawPath) : rawPath;
        manifest.detectedEndpoints.push({
          method: method.toUpperCase(),
          path: finalPath,
          requiresAuth,
          ...(hints.length > 0 ? { bodyFields: hints } : {}),
          ...(fileRelativePath ? { source: fileRelativePath } : {}),
        });
      }
    };

    // Python FastAPI / Flask / Django: @app.get('/path'), @router.post('/path')
    const pyEndpoints = content.matchAll(/@([a-zA-Z0-9_]*router|app|api)\.(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/gi);
    for (const m of pyEndpoints) {
      const receiver = m[1].toLowerCase().includes('router') ? 'router' : 'app';
      pushEndpoint(m[2], m[3], receiver, m.index || 0);
    }

    // JS/TS Express / Fastify: app.get('/path'), router.post('/path'), and chained router.route('/path').get().post()
    const jsEndpoints = content.matchAll(/([a-zA-Z0-9_]*[Rr]outer|app|server)\.(get|post|put|delete|patch)\s*\(\s*['"]([^'"]+)['"]/g);
    for (const m of jsEndpoints) {
      const receiver = m[1].toLowerCase().includes('router') ? 'router' : 'app';
      pushEndpoint(m[2], m[3], receiver, m.index || 0);
    }

    const chainedRoutes = content.matchAll(/([a-zA-Z0-9_]*[Rr]outer|app|server)\.route\s*\(\s*['"]([^'"]+)['"]\s*\)\s*([^\n;]{0,200})/g);
    for (const m of chainedRoutes) {
      const receiver = m[1].toLowerCase().includes('router') ? 'router' : 'app';
      const subMethods = m[3].matchAll(/\.(get|post|put|delete|patch)\s*\(/gi);
      for (const sm of subMethods) {
        pushEndpoint(sm[1], m[2], receiver, m.index || 0);
      }
    }
  }

  static _extractBraceBlock(str, openIndex) {
    if (openIndex < 0 || str[openIndex] !== '{') return null;
    let depth = 0;
    for (let i = openIndex; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) return str.slice(openIndex + 1, i);
      }
    }
    return null;
  }

  static _extractModels(content, relativePath, manifest) {
    // 1. Mongoose schemas + model names (balanced-brace extraction for nested field options)
    const schemaFieldsByVar = new Map();
    for (const m of content.matchAll(/(?:const|let|var)\s+([a-zA-Z0-9_$]+)\s*=\s*new\s+(?:mongoose\.)?Schema\s*\(\s*\{/g)) {
      const varName = m[1];
      const openIdx = (m.index || 0) + m[0].length - 1;
      const body = this._extractBraceBlock(content, openIdx) || '';
      // Extract only top-level field keys (at brace depth 0 inside the schema body)
      const fields = [];
      let depth = 0;
      for (const line of body.split('\n')) {
        if (depth === 0) {
          const fm = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
          if (fm && !['type', 'required', 'default', 'unique', 'enum', 'ref', 'trim', 'timestamps', 'min', 'max'].includes(fm[1])) {
            fields.push(fm[1]);
          }
        }
        for (const ch of line) {
          if (ch === '{') depth++;
          else if (ch === '}') depth = Math.max(0, depth - 1);
        }
      }
      schemaFieldsByVar.set(varName, fields);
    }
    let matchedMongooseModel = false;
    for (const m of content.matchAll(/mongoose\.model\s*(?:<[^>]+>)?\s*\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*,\s*([a-zA-Z0-9_$]+|new\s+(?:mongoose\.)?Schema\b)/g)) {
      matchedMongooseModel = true;
      const modelName = m[1];
      const schemaRef = m[2];
      const fields = schemaFieldsByVar.get(schemaRef) || [];
      manifest.detectedModels.push({ name: modelName, fields, source: relativePath });
    }
    if (!matchedMongooseModel && schemaFieldsByVar.size > 0) {
      for (const [varName, fields] of schemaFieldsByVar.entries()) {
        const inferredName = varName.replace(/Schema$/i, '') || path.basename(relativePath, path.extname(relativePath));
        if (fields.length > 0) {
          manifest.detectedModels.push({ name: inferredName, fields, source: relativePath });
        }
      }
    }

    // 2. Prisma models
    if (relativePath.endsWith('.prisma')) {
      for (const m of content.matchAll(/model\s+([a-zA-Z0-9_]+)\s*\{([\s\S]{1,2000}?)\}/g)) {
        const fields = [];
        for (const fm of m[2].matchAll(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s+[A-Za-z]/gm)) {
          fields.push(fm[1]);
        }
        manifest.detectedModels.push({ name: m[1], fields, source: relativePath });
      }
    }

    // 3. SQL CREATE TABLE
    for (const m of content.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z_][a-zA-Z0-9_]*)[`"']?\s*\(([\s\S]{1,2000}?)\)\s*;/gi)) {
      const fields = [];
      for (const line of m[2].split('\n')) {
        const col = line.trim().match(/^[`"']?([a-zA-Z_][a-zA-Z0-9_]*)[`"']?\s+(?:INT|INTEGER|BIGINT|SERIAL|VARCHAR|TEXT|CHAR|BOOLEAN|BOOL|FLOAT|DOUBLE|DECIMAL|NUMERIC|DATE|DATETIME|TIMESTAMP|JSON|UUID)/i);
        if (col && !['PRIMARY', 'FOREIGN', 'CONSTRAINT', 'UNIQUE', 'INDEX', 'KEY', 'CHECK'].includes(col[1].toUpperCase())) {
          fields.push(col[1]);
        }
      }
      manifest.detectedModels.push({ name: m[1], fields, source: relativePath });
    }

    // 4. Python Pydantic / SQLAlchemy classes
    for (const m of content.matchAll(/class\s+([A-Z][a-zA-Z0-9_]*)\s*\(\s*(?:BaseModel|db\.Model|Model|Base|SQLModel)\s*\)\s*:([\s\S]{1,1500}?)(?=\nclass\s|\ndef\s|\n@|$)/g)) {
      const fields = [];
      for (const fm of m[2].matchAll(/^\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::|=)/gm)) {
        if (!fm[1].startsWith('_') && fm[1] !== 'tablename' && fm[1] !== 'Config') {
          fields.push(fm[1]);
        }
      }
      if (fields.length > 0) {
        manifest.detectedModels.push({ name: m[1], fields, source: relativePath });
      }
    }
  }

  static _extractEnvVars(content, manifest) {
    const jsEnv = content.matchAll(/process\.env\.([A-Z0-9_]+)/g);
    for (const m of jsEnv) {
      manifest.environmentVariables.push(m[1]);
    }

    const pyEnv = content.matchAll(/(?:os\.getenv|os\.environ\.get|os\.environ\[)['"]([A-Z0-9_]+)['"]/g);
    for (const m of pyEnv) {
      manifest.environmentVariables.push(m[1]);
    }
  }

  static _extractExternalServices(content, manifest) {
    const textLower = content.toLowerCase();

    // Databases
    if (textLower.includes('postgres') || textLower.includes('psycopg') || textLower.includes('pg_pool')) {
      manifest.externalServices.push('postgresql');
      manifest.databaseRequirements.push('postgresql');
    }
    if (textLower.includes('mongodb') || textLower.includes('mongoose') || textLower.includes('pymongo')) {
      manifest.externalServices.push('mongodb');
      manifest.databaseRequirements.push('mongodb');
    }
    if (textLower.includes('redis') || textLower.includes('ioredis')) {
      manifest.externalServices.push('redis');
      manifest.databaseRequirements.push('redis');
    }
    if (textLower.includes('mysql') || textLower.includes('mysql2')) {
      manifest.externalServices.push('mysql');
      manifest.databaseRequirements.push('mysql');
    }
    if (textLower.includes('sqlite')) {
      manifest.externalServices.push('sqlite');
    }

    // Network / API requests
    const urlMatches = content.matchAll(/https?:\/\/([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g);
    for (const u of urlMatches) {
      const host = u[1].toLowerCase();
      if (!host.includes('localhost') && !host.includes('127.0.0.1') && !host.includes('example.com')) {
        manifest.networkRequirements.push(host);
      }
    }
  }

  static _extractLLMProviders(content, manifest) {
    const textLower = content.toLowerCase();
    if (textLower.includes('openai') || textLower.includes('gpt-')) manifest.llmProviders.push('openai');
    if (textLower.includes('anthropic') || textLower.includes('claude-')) manifest.llmProviders.push('anthropic');
    if (textLower.includes('google') || textLower.includes('gemini')) manifest.llmProviders.push('gemini');
    if (textLower.includes('ollama')) manifest.llmProviders.push('ollama');
    if (textLower.includes('mistral')) manifest.llmProviders.push('mistral');
    if (textLower.includes('groq')) manifest.llmProviders.push('groq');
  }

  static _extractEntryFromScript(script) {
    const parts = script.trim().split(/\s+/);
    for (const part of parts) {
      if (/\.(js|ts|py)$/i.test(part)) return part;
    }
    return null;
  }

  /**
   * Analyzes the complete repository / directory structure.
   * Categorizes root-level files, source directories, tool directories,
   * API/route directories, service directories, model directories, config files,
   * test files, Docker files, dependency files, and documentation.
   */
  static async analyzeStructure(targetDir) {
    if (!targetDir || !fs.existsSync(targetDir)) {
      throw new Error(`Target directory does not exist: ${targetDir}`);
    }

    const files = await this._scanDirectory(targetDir);
    const directories = new Set();
    const categorized = {
      rootFiles: [],
      sourceDirs: [],
      toolDirs: [],
      apiDirs: [],
      serviceDirs: [],
      modelDirs: [],
      configFiles: [],
      testFiles: [],
      dockerFiles: [],
      dependencyFiles: [],
      documentation: [],
      totalFiles: files.length,
    };

    for (const f of files) {
      const relDir = path.dirname(f.relativePath).replace(/\\/g, '/');
      if (relDir !== '.' && relDir !== '') {
        directories.add(relDir);
      } else {
        categorized.rootFiles.push(f.name);
      }

      const lowerName = f.name.toLowerCase();
      const lowerRel = f.relativePath.toLowerCase();

      if (lowerName === 'dockerfile' || lowerName.includes('docker-compose')) {
        categorized.dockerFiles.push(f.relativePath);
      }
      if (['package.json', 'requirements.txt', 'pyproject.toml', 'pipfile', 'pom.xml', 'build.gradle', 'cargo.toml', 'go.mod'].includes(lowerName)) {
        categorized.dependencyFiles.push(f.relativePath);
      }
      if (lowerName.startsWith('readme') || lowerName.endsWith('.md')) {
        categorized.documentation.push(f.relativePath);
      }
      if (lowerRel.includes('test') || lowerRel.includes('spec')) {
        categorized.testFiles.push(f.relativePath);
      }
      if (lowerRel.includes('tool') || lowerRel.includes('function')) {
        categorized.toolDirs.push(f.relativePath);
      }
      if (lowerRel.includes('route') || lowerRel.includes('api') || lowerRel.includes('controller') || lowerRel.includes('endpoint')) {
        categorized.apiDirs.push(f.relativePath);
      }
      if (lowerRel.includes('service')) {
        categorized.serviceDirs.push(f.relativePath);
      }
      if (lowerRel.includes('model') || lowerRel.includes('schema') || lowerRel.includes('data')) {
        categorized.modelDirs.push(f.relativePath);
      }
      if (lowerRel.includes('src') || lowerRel.includes('lib') || lowerRel.includes('app')) {
        categorized.sourceDirs.push(f.relativePath);
      }
      if (['.env.example', 'config.json', 'tsconfig.json', 'settings.py', 'config.py', 'config.yaml', 'config.yml'].includes(lowerName)) {
        categorized.configFiles.push(f.relativePath);
      }
    }

    categorized.directories = Array.from(directories);
    return categorized;
  }

  /**
   * Scans .env.example, .env.sample, README, Dockerfile, docker-compose, package.json, pyproject.toml,
   * and source code to detect environment variable requirements.
   * Categorizes: name, required, optional, secret, non-secret, defaultable, defaultValue, sources.
   * Never extracts or logs secret values.
   */
  static async _detectEnvironmentRequirements(targetDir, files, manifest, userEnv = {}) {
    const SECRET_KEYWORD_REGEX = /(_KEY|_SECRET|_TOKEN|_PASSWORD|_PASS|_AUTH|_CREDENTIAL|_PRIVATE|_CERT|_SIGNING|APIKEY|ACCESS_KEY|SECRET_KEY)/i;
    const SYSTEM_ENV_VARS = new Set([
      'SCENARIO_INPUT', 'TEST_RUN_ID', 'SCENARIO_ID', 'TOOLS', 'AVAILABLE_TOOLS',
      'MOCK_SERVICES', 'MOCK_SERVER_URL', 'AGENT_ENTRYPOINT', 'SANDBOX_CONFIG',
      'NODE_ENV', 'CI', 'PATH', 'PWD', 'HOME', 'LANG', 'TERM', 'PYTHONUNBUFFERED',
      'PYTHONPATH', 'npm_config_loglevel', 'npm_package_json'
    ]);

    // Map: varName -> { name, required, optional, secret, defaultable, defaultValue, sources: Set }
    const requirementsMap = new Map();

    const getOrCreate = (name) => {
      const cleanName = name.trim();
      if (!requirementsMap.has(cleanName)) {
        const isSecret = SECRET_KEYWORD_REGEX.test(cleanName);
        requirementsMap.set(cleanName, {
          name: cleanName,
          required: false,
          optional: true,
          secret: isSecret,
          defaultable: false,
          defaultValue: null,
          sources: new Set(),
        });
      }
      return requirementsMap.get(cleanName);
    };

    // 1. Inspect .env.example, .env.sample, .env.template, .env.defaults, .env.dist
    const envExampleFiles = files.filter(f =>
      /^\.env[\.\-_](example|sample|template|defaults|dist)$/i.test(f.name) ||
      f.name.toLowerCase() === '.env.example' ||
      f.name.toLowerCase() === '.env.sample'
    );

    for (const ef of envExampleFiles) {
      try {
        const content = fs.readFileSync(ef.fullPath, 'utf8');
        const lines = content.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const isCommented = trimmed.startsWith('#');
          const stripped = isCommented ? trimmed.replace(/^#+\s*/, '') : trimmed;
          const match = stripped.match(/^([A-Z0-9_]{2,})\s*=\s*(.*)$/);
          if (match) {
            const varName = match[1];
            if (SYSTEM_ENV_VARS.has(varName)) continue;
            const rawVal = match[2].trim().replace(/^['"]|['"]$/g, '');
            const item = getOrCreate(varName);
            item.sources.add(ef.name);

            const isPlaceholder = !rawVal ||
              /^(your[-_]?|placeholder|changeme|xxx|<|todo|my[-_]|enter[-_])/i.test(rawVal) ||
              rawVal.includes('...');

            if (!isPlaceholder && rawVal.length > 0 && !isCommented) {
              item.defaultable = true;
              item.defaultValue = rawVal;
              item.required = false;
              item.optional = true;
            } else if (!isCommented) {
              item.required = true;
              item.optional = false;
            }
          }
        }
      } catch { /* ignore read error */ }
    }

    // 2. Inspect README and documentation files
    const readmeFiles = files.filter(f =>
      /^readme(\.md|\.txt|\.markdown)?$/i.test(f.name) ||
      (f.relativePath.startsWith('docs/') && f.name.endsWith('.md'))
    );

    for (const rf of readmeFiles) {
      try {
        const content = fs.readFileSync(rf.fullPath, 'utf8');
        const exportMatches = content.matchAll(/export\s+([A-Z0-9_]{2,})\s*=\s*(.*)/g);
        for (const m of exportMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('README');
          const val = m[2].trim().replace(/^['"]|['"]$/g, '');
          if (val && !/^(your|<|xxx)/i.test(val)) {
            item.defaultable = true;
            item.defaultValue = val;
          } else {
            item.required = true;
            item.optional = false;
          }
        }

        const backtickMatches = content.matchAll(/`([A-Z0-9_]{3,})`/g);
        for (const m of backtickMatches) {
          const varName = m[1];
          if (SECRET_KEYWORD_REGEX.test(varName) && !SYSTEM_ENV_VARS.has(varName)) {
            const item = getOrCreate(varName);
            item.sources.add('README');
            item.required = true;
            item.optional = false;
          }
        }
      } catch { /* ignore */ }
    }

    // 3. Inspect Dockerfile and docker-compose
    const dockerFiles = files.filter(f =>
      f.name.toLowerCase() === 'dockerfile' ||
      /docker-compose.*\.ya?ml$/i.test(f.name)
    );

    for (const df of dockerFiles) {
      try {
        const content = fs.readFileSync(df.fullPath, 'utf8');
        const envMatches = content.matchAll(/ENV\s+([A-Z0-9_]{2,})(?:=|\s+)([^\n\r]+)/g);
        for (const m of envMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add(df.name);
          const val = m[2].trim().replace(/^['"]|['"]$/g, '');
          if (val && !/^(your|<|xxx)/i.test(val)) {
            item.defaultable = true;
            item.defaultValue = val;
          }
        }

        const composeEnvMatches = content.matchAll(/^\s*(?:-\s*)?([A-Z0-9_]{2,})(?::|=)\s*(.*)$/gm);
        for (const m of composeEnvMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add(df.name);
        }
      } catch { /* ignore */ }
    }

    // 4. Inspect package.json and pyproject.toml
    const pkgJson = files.find(f => f.name === 'package.json');
    if (pkgJson) {
      try {
        const content = fs.readFileSync(pkgJson.fullPath, 'utf8');
        const envInScripts = content.matchAll(/(?:cross-env\s+)?([A-Z0-9_]{2,})=([^\s&]+)/g);
        for (const m of envInScripts) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('package.json');
          item.defaultable = true;
          item.defaultValue = m[2];
        }
      } catch { /* ignore */ }
    }

    // 5. Inspect source code
    const codeFiles = files.filter(f =>
      /\.(js|ts|mjs|cjs|py|go|java|sh)$/i.test(f.name) &&
      !f.name.endsWith('.min.js') &&
      !f.name.includes('.test.') &&
      !f.name.includes('.spec.')
    ).slice(0, 100);

    for (const cf of codeFiles) {
      try {
        const content = fs.readFileSync(cf.fullPath, 'utf8');

        // Python os.environ['VAR'] -> strictly required
        const pyStrictMatches = content.matchAll(/os\.environ\[['"]([A-Z0-9_]+)['"]\]/g);
        for (const m of pyStrictMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('source_code');
          item.required = true;
          item.optional = false;
        }

        // Python os.getenv('VAR', default) or os.environ.get('VAR', default)
        const pyGetMatches = content.matchAll(/os\.(?:getenv|environ\.get)\(['"]([A-Z0-9_]+)['"](?:\s*,\s*([^)]+))?\)/g);
        for (const m of pyGetMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('source_code');
          if (m[2]) {
            const rawDefault = m[2].trim().replace(/^['"]|['"]$/g, '');
            if (rawDefault && rawDefault !== 'None') {
              item.defaultable = true;
              item.defaultValue = rawDefault;
            }
          } else if (item.secret) {
            item.required = true;
            item.optional = false;
          }
        }

        // JS process.env.VAR
        const jsMatches = content.matchAll(/process\.env\.([A-Z0-9_]+)/g);
        for (const m of jsMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('source_code');
          if (item.secret) {
            item.required = true;
            item.optional = false;
          }
        }

        // JS process.env.VAR || 'default' or ?? 'default'
        const jsDefaultMatches = content.matchAll(/process\.env\.([A-Z0-9_]+)\s*(?:\|\||\?\?)\s*['"]([^'"]+)['"]/g);
        for (const m of jsDefaultMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('source_code');
          item.defaultable = true;
          item.defaultValue = m[2];
          item.required = false;
          item.optional = true;
        }

        // JS throw/exit if !process.env.VAR
        const jsRequiredMatches = content.matchAll(/if\s*\(\s*!process\.env\.([A-Z0-9_]+)\s*\)\s*(?:throw|process\.exit)/g);
        for (const m of jsRequiredMatches) {
          const varName = m[1];
          if (SYSTEM_ENV_VARS.has(varName)) continue;
          const item = getOrCreate(varName);
          item.sources.add('source_code');
          item.required = true;
          item.optional = false;
        }
      } catch { /* ignore */ }
    }

    // 6. Check workspace local .env file for already satisfied variables
    const workspaceEnv = {};
    const localEnvPath = path.join(targetDir, '.env');
    if (fs.existsSync(localEnvPath)) {
      try {
        const raw = fs.readFileSync(localEnvPath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
          const m = line.trim().match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
          if (m) {
            const v = m[2].trim().replace(/^['"]|['"]$/g, '');
            if (v && !/^(your[-_]|placeholder|<|xxx)/i.test(v)) {
              workspaceEnv[m[1]] = v;
            }
          }
        }
      } catch { /* ignore */ }
    }

    // 7. Finalize requirements and detect missing
    const envRequirements = [];
    const missingVariables = [];

    for (const [name, req] of requirementsMap.entries()) {
      if (req.defaultable && req.defaultValue) {
        req.required = false;
        req.optional = true;
      }

      const reqObj = {
        name: req.name,
        required: req.required,
        optional: !req.required,
        secret: req.secret,
        defaultable: req.defaultable,
        defaultValue: req.defaultValue,
        sources: Array.from(req.sources),
      };
      envRequirements.push(reqObj);

      if (req.required && !req.defaultable) {
        const hasUserVal = userEnv && userEnv[req.name] !== undefined && userEnv[req.name] !== '';
        const hasWorkspaceVal = workspaceEnv[req.name] !== undefined && workspaceEnv[req.name] !== '';
        if (!hasUserVal && !hasWorkspaceVal) {
          missingVariables.push(req.name);
        }
      }
    }

    return {
      envRequirements,
      environmentVariables: envRequirements.map(r => r.name),
      missingVariables: [...new Set(missingVariables)],
    };
  }
}

export default AgentAnalyzer;
