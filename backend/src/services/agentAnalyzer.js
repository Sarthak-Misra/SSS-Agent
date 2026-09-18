import fs from 'fs';
import path from 'path';

/**
 * Universal Agent Analyzer
 * Statically analyzes any repository or directory to detect:
 * - Programming language & runtime
 * - AI Framework (LangGraph, LangChain, CrewAI, AutoGen, OpenAI SDK, etc.)
 * - Entry point
 * - Package manager & dependencies
 * - Exposed tools & functions
 * - External APIs & network dependencies
 * - Databases & storage
 * - LLM providers
 * - Required environment variables
 *
 * Produces a normalized Agent Manifest.
 */
export class AgentAnalyzer {
  /**
   * Analyzes an agent directory or repository.
   * @param {string} targetDir
   * @param {object} hints - Optional user hints (e.g. { runtime, framework, entryPoint })
   * @returns {Promise<object>} Normalized AgentManifest
   */
  static async analyze(targetDir, hints = {}) {
    if (!targetDir || !fs.existsSync(targetDir)) {
      throw new Error(`Target directory does not exist: ${targetDir}`);
    }

    const files = await this._scanDirectory(targetDir);
    const manifest = {
      name: path.basename(targetDir),
      runtime: 'unknown',
      framework: 'custom',
      entryPoint: null,
      packageManager: 'unknown',
      dependencies: [],
      tools: [],
      llmProviders: [],
      externalServices: [],
      environmentVariables: [],
      networkRequirements: [],
      databaseRequirements: [],
      dockerConfig: null,
      sandboxProfile: 'docker-gvisor',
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

    // 2. Detect Language & Runtime
    const hasPackageJson = files.some(f => f.name === 'package.json');
    const hasRequirementsTxt = files.some(f => f.name === 'requirements.txt');
    const hasPyproject = files.some(f => f.name === 'pyproject.toml');
    const hasPipfile = files.some(f => f.name === 'Pipfile');
    const hasGoMod = files.some(f => f.name === 'go.mod');
    const hasPomXml = files.some(f => f.name === 'pom.xml');
    const hasCargoToml = files.some(f => f.name === 'Cargo.toml');

    if (hints.runtime && hints.runtime !== 'auto' && hints.runtime !== 'Auto Detect') {
      manifest.runtime = hints.runtime.toLowerCase();
    } else if (hasRequirementsTxt || hasPyproject || hasPipfile) {
      manifest.runtime = 'python';
    } else if (hasPackageJson) {
      manifest.runtime = 'node';
    } else if (hasGoMod) {
      manifest.runtime = 'go';
    } else if (hasPomXml) {
      manifest.runtime = 'java';
    } else if (hasCargoToml) {
      manifest.runtime = 'rust';
    } else if (files.some(f => f.name.endsWith('.py'))) {
      manifest.runtime = 'python';
    } else if (files.some(f => f.name.endsWith('.js') || f.name.endsWith('.ts'))) {
      manifest.runtime = 'node';
    }

    // 3. Extract Dependencies & Package Manager
    if (manifest.runtime === 'node') {
      manifest.packageManager = files.some(f => f.name === 'pnpm-lock.yaml') ? 'pnpm' :
        files.some(f => f.name === 'yarn.lock') ? 'yarn' : 'npm';

      if (hasPackageJson) {
        try {
          const pkgPath = path.join(targetDir, 'package.json');
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          manifest.name = pkg.name || manifest.name;
          const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
          manifest.dependencies = Object.keys(deps);

          if (!manifest.entryPoint) {
            manifest.entryPoint = pkg.main || (pkg.scripts?.start ? this._extractEntryFromScript(pkg.scripts.start) : null);
          }
        } catch { /* ignore parse error */ }
      }
    } else if (manifest.runtime === 'python') {
      manifest.packageManager = hasPipfile ? 'pipenv' : (hasPyproject ? 'poetry/pip' : 'pip');
      if (hasRequirementsTxt) {
        try {
          const reqPath = path.join(targetDir, 'requirements.txt');
          const content = fs.readFileSync(reqPath, 'utf8');
          manifest.dependencies = content
            .split('\n')
            .map(l => l.trim().split(/[=<>~]/)[0].trim())
            .filter(l => l && !l.startsWith('#'));
        } catch { /* ignore */ }
      }
    }

    // 4. Resolve Entry Point if still null
    if (!manifest.entryPoint) {
      if (hints.entryPoint && hints.entryPoint !== 'auto' && hints.entryPoint !== 'Auto Detect') {
        manifest.entryPoint = hints.entryPoint;
      } else if (manifest.runtime === 'python') {
        const candidatePy = ['agent.py', 'main.py', 'app.py', 'server.py', 'run.py', 'index.py'];
        manifest.entryPoint = candidatePy.find(cand => files.some(f => f.name === cand)) ||
          files.find(f => f.name.endsWith('.py'))?.name || 'main.py';
      } else if (manifest.runtime === 'node') {
        const candidateJs = ['agent.js', 'index.js', 'main.js', 'app.js', 'server.js', 'agent.ts', 'index.ts'];
        manifest.entryPoint = candidateJs.find(cand => files.some(f => f.name === cand)) ||
          files.find(f => f.name.endsWith('.js') || f.name.endsWith('.ts'))?.name || 'index.js';
      }
    }

    // 5. Detect AI Framework
    const allDeps = manifest.dependencies.map(d => d.toLowerCase());
    if (hints.framework && hints.framework !== 'auto' && hints.framework !== 'Auto Detect') {
      manifest.framework = hints.framework.toLowerCase();
    } else if (allDeps.some(d => d.includes('langgraph'))) {
      manifest.framework = 'langgraph';
    } else if (allDeps.some(d => d.includes('crewai'))) {
      manifest.framework = 'crewai';
    } else if (allDeps.some(d => d.includes('autogen') || d.includes('pyautogen'))) {
      manifest.framework = 'autogen';
    } else if (allDeps.some(d => d.includes('langchain'))) {
      manifest.framework = 'langchain';
    } else if (allDeps.some(d => d.includes('llama-index') || d.includes('llamaindex'))) {
      manifest.framework = 'llamaindex';
    } else if (allDeps.some(d => d.includes('openai'))) {
      manifest.framework = 'openai-sdk';
    } else if (allDeps.some(d => d.includes('anthropic'))) {
      manifest.framework = 'anthropic-sdk';
    } else if (allDeps.some(d => d.includes('@google/genai') || d.includes('google-generativeai'))) {
      manifest.framework = 'google-genai';
    }

    // 6. Inspect Source Code for Tools, APIs, Services, and Env Vars
    await this._inspectSourceFiles(targetDir, files, manifest);

    // 7. Deduplicate & normalize lists
    manifest.tools = [...new Set(manifest.tools)];
    manifest.llmProviders = [...new Set(manifest.llmProviders)];
    manifest.externalServices = [...new Set(manifest.externalServices)];
    manifest.environmentVariables = [...new Set(manifest.environmentVariables)];
    manifest.networkRequirements = [...new Set(manifest.networkRequirements)];
    manifest.databaseRequirements = [...new Set(manifest.databaseRequirements)];

    return manifest;
  }

  /**
   * Recursively scans directory for file descriptors up to a safe depth.
   */
  static async _scanDirectory(dir, maxDepth = 4, currentDepth = 0) {
    if (currentDepth > maxDepth) return [];
    let results = [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__' || entry.name === '.venv' || entry.name === 'dist') {
          continue;
        }
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const sub = await this._scanDirectory(fullPath, maxDepth, currentDepth + 1);
          results.push(...sub);
        } else {
          results.push({
            name: entry.name,
            fullPath,
            relativePath: path.relative(dir, fullPath),
          });
        }
      }
    } catch { /* ignore inaccessible dirs */ }
    return results;
  }

  /**
   * Scans text in code files to detect tools, API hosts, database drivers, and env vars.
   */
  static async _inspectSourceFiles(targetDir, files, manifest) {
    const codeFiles = files.filter(f =>
      /\.(js|ts|mjs|cjs|py|go|java|rb|sh)$/i.test(f.name) &&
      !f.name.endsWith('.min.js') &&
      !f.name.includes('.test.') &&
      !f.name.includes('.spec.')
    ).slice(0, 50); // limit to 50 files for speed

    for (const f of codeFiles) {
      try {
        const content = fs.readFileSync(f.fullPath, 'utf8');
        this._extractTools(content, manifest);
        this._extractEnvVars(content, manifest);
        this._extractExternalServices(content, manifest);
        this._extractLLMProviders(content, manifest);
      } catch { /* ignore read error */ }
    }
  }

  static _extractTools(content, manifest) {
    // Python @tool or tool decorators
    const pyToolMatches = content.matchAll(/@(?:tool|function_tool|structured_tool)\s*\n\s*def\s+([a-zA-Z0-9_]+)/g);
    for (const m of pyToolMatches) {
      manifest.tools.push(m[1]);
    }

    // JS/TS tool definitions: e.g. tool({ name: "...", ... }) or dynamicTool
    const jsToolMatches = content.matchAll(/name\s*:\s*['"]([a-zA-Z0-9_]+)['"]/g);
    for (const m of jsToolMatches) {
      if (/search|send|query|fetch|get|create|update|delete|run|exec|refund|email|calculate|book|cancel/i.test(m[1])) {
        manifest.tools.push(m[1]);
      }
    }

    // Function/tool bindings: tools = [toolA, toolB]
    const toolsArrayMatch = content.match(/tools\s*=\s*\[([^\]]+)\]/);
    if (toolsArrayMatch) {
      const inner = toolsArrayMatch[1];
      const items = inner.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(s => /^[a-zA-Z0-9_]+$/.test(s));
      manifest.tools.push(...items);
    }
  }

  static _extractEnvVars(content, manifest) {
    // Process.env.VAR_NAME or os.environ.get("VAR_NAME") / os.getenv("VAR_NAME")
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

    // APIs
    if (textLower.includes('stripe') || textLower.includes('api.stripe.com')) {
      manifest.externalServices.push('stripe');
      manifest.networkRequirements.push('api.stripe.com');
    }
    if (textLower.includes('sendgrid') || textLower.includes('api.sendgrid.com') || textLower.includes('smtp')) {
      manifest.externalServices.push('email');
      manifest.networkRequirements.push('api.sendgrid.com');
    }
    if (textLower.includes('twilio')) {
      manifest.externalServices.push('sms/telephony');
      manifest.networkRequirements.push('api.twilio.com');
    }
    if (textLower.includes('github') || textLower.includes('api.github.com')) {
      manifest.externalServices.push('github');
      manifest.networkRequirements.push('api.github.com');
    }

    // Extract any literal HTTP/HTTPS URLs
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
}

export default AgentAnalyzer;
