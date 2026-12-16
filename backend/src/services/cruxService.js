import fs from 'fs';
import path from 'path';
import { GitHubService } from './githubService.js';
import { GoogleGenAI } from '@google/genai';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';

export class CruxService {
  /**
   * Safe patterns to inspect
   */
  static RELEVANT_FILE_PATTERNS = [
    /(^|\/)readme(\.md|\.txt)?$/i,
    /^docs\//i,
    /\.(prompt|prompts|prisma)$/i,
    /system.*prompt/i,
    /(agent|bot|workflow|pipeline|runner|orchestrator).*\.(py|js|ts|jsx|tsx|json|yaml|yml)$/i,
    /(^|\/)(main|app|index|server)\.(py|js|ts)$/i,
    /(^|\/)(routes?|controllers?|models?|schemas?|entities|handlers?|services?|api|endpoints?|middlewares?|validators?)\//i,
    /(^|\/)(src\/)?(app\/)?(pages?|components?|views?|forms?)\/.*\.(tsx|jsx|ts|js|vue|html)$/i,
    /(routes?|controllers?|models?|schemas?|tools?|functions?|actions?|validators?)\.(py|js|ts|jsx|tsx|json|yaml|yml|sql)$/i,
    /(openapi|swagger|schema|functions)\.(json|yaml|yml|sql)$/i,
    /(package\.json|requirements\.txt|pyproject\.toml|Pipfile|go\.mod)$/i,
    /(safety|guardrail|policy|permissions?)\.(py|js|ts|json|yaml|yml)$/i,
    /(test_.*|.*\.test\.(py|js|ts)|.*_test\.(py|js|ts))$/i,
  ];

  /**
   * Files/directories that MUST be ignored for security and performance
   */
  static SENSITIVE_EXCLUSION_PATTERNS = [
    /\.env($|\..*)/i,
    /\.pem$/i,
    /\.key$/i,
    /id_rsa/i,
    /node_modules\//i,
    /\.git\//i,
    /dist\//i,
    /build\//i,
    /vendor\//i,
    /__pycache__\//i,
    /\.(lock|lockb)$/i,
    /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|tar|gz|exe|dll|so|dylib)$/i,
  ];

  /**
   * Redacts common API keys, passwords, bearer tokens from text
   */
  static redactSensitiveText(text) {
    if (!text || typeof text !== 'string') return '';
    return text
      .replace(/(AIza[0-9A-Za-z-_]{35})/g, '[REDACTED_API_KEY]')
      .replace(/(ghp_[0-9A-Za-z]{36})/g, '[REDACTED_GITHUB_TOKEN]')
      .replace(/(sk-[0-9A-Za-z-_]{32,})/g, '[REDACTED_OPENAI_KEY]')
      .replace(/(Bearer\s+)[A-Za-z0-9-_=.]+/gi, '$1[REDACTED_TOKEN]')
      .replace(/(password|passwd|secret|token|api_key|apikey)["']?\s*[:=]\s*["']?([^\s"'`]+)/gi, '$1: "[REDACTED]"');
  }

  /**
   * Selects relevant agent files from a GitHub file tree
   */
  static selectAgentFiles(tree = []) {
    return tree.filter(item => {
      if (item.type !== 'blob') return false;
      const p = item.path;

      // Must not match any exclusion pattern
      if (CruxService.SENSITIVE_EXCLUSION_PATTERNS.some(re => re.test(p))) {
        return false;
      }

      // Check size limit: skip files > 200KB
      if (item.size && item.size > 200 * 1024) {
        return false;
      }

      // Must match at least one relevant pattern
      return CruxService.RELEVANT_FILE_PATTERNS.some(re => re.test(p));
    }).slice(0, 30); // Inspect top 30 relevant files
  }

  /**
   * Collects file contents from GitHub without executing code
   */
  static async collectRepositoryContext(token, owner, repo, commitOrBranch = 'main') {
    const fileTree = await GitHubService.fetchFileTree(token, owner, repo, commitOrBranch);
    const selectedFiles = CruxService.selectAgentFiles(fileTree);

    const fileContents = [];
    for (const file of selectedFiles) {
      try {
        const raw = await GitHubService.fetchRawFile(token, owner, repo, file.path, commitOrBranch);
        if (raw) {
          const redacted = CruxService.redactSensitiveText(raw.substring(0, 8000));
          fileContents.push({
            path: file.path,
            content: redacted,
          });
        }
      } catch (err) {
        console.warn(`[CruxService] Skipping file ${file.path}: ${err.message}`);
      }
    }

    return {
      totalFiles: fileTree.length,
      inspectedFiles: fileContents.map(f => f.path),
      fileContents,
    };
  }

  /**
   * Collects safe, secret-redacted source code context directly from a local cloned workspaceDir.
   * Prioritizes routes, models, controllers, entrypoints, agents/tools, package manifests, and README.
   */
  static collectWorkspaceContext(workspaceDir, options = {}) {
    const {
      maxFiles = 26,
      maxCharsPerFile = 3800,
      maxTotalChars = 36000,
    } = options;

    if (!workspaceDir || !fs.existsSync(workspaceDir)) {
      return { workspaceDir: workspaceDir || null, totalFiles: 0, inspectedFiles: [], fileContents: [], formattedExcerpt: '' };
    }

    const IGNORE_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', 'coverage', '.next']);
    const collected = [];

    const walk = (dir, depth = 0) => {
      if (depth > 5) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (IGNORE_DIRS.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(workspaceDir, fullPath).replace(/\\/g, '/');
        if (entry.isDirectory()) {
          walk(fullPath, depth + 1);
        } else {
          collected.push({ fullPath, relPath });
        }
      }
    };

    walk(workspaceDir);

    const bucketOf = (relPath) => {
      const lower = relPath.toLowerCase();
      if (/(^|\/)(readme(\.md|\.txt)?|docs\/.*\.md)$/i.test(lower)) return 'docs';
      if (/(^|\/)(package\.json|requirements\.txt|pyproject\.toml)$/i.test(lower)) return 'manifest';
      if (/(routes?|endpoints?|api\/)/i.test(lower) || /(^|\/)(server|app|main|index)\.(js|ts|py)$/i.test(lower)) return 'routes';
      if (/(models?|schemas?|entities|\.prisma$|\.sql$)/i.test(lower)) return 'models';
      if (/(controllers?|services?|validators?|handlers?|middlewares?)/i.test(lower)) return 'controllers';
      if (/(agent|bot|tool|prompt|workflow)/i.test(lower)) return 'agents';
      if (/(pages?|components?|views?|forms?).*\.(tsx|jsx|vue|html)$/i.test(lower)) return 'frontend';
      return 'other';
    };

    const filtered = collected.filter(({ fullPath, relPath }) => {
      if (CruxService.SENSITIVE_EXCLUSION_PATTERNS.some(re => re.test(relPath))) return false;
      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 200 * 1024 || stat.size === 0) return false;
      } catch {
        return false;
      }
      return CruxService.RELEVANT_FILE_PATTERNS.some(re => re.test(relPath)) ||
        /\.(js|ts|mjs|cjs|py|go|prisma|sql)$/i.test(relPath);
    });

    // Multi-bucket quotas ensure README/docs, routes, models, controllers, AND frontend forms are all included
    const quotas = [
      ['docs', 3],
      ['manifest', 2],
      ['routes', 7],
      ['models', 6],
      ['controllers', 4],
      ['agents', 4],
      ['frontend', 4],
    ];
    const selected = [];
    const selectedSet = new Set();
    for (const [bName, limit] of quotas) {
      const matches = filtered.filter(i => bucketOf(i.relPath) === bName && !selectedSet.has(i.relPath)).slice(0, limit);
      for (const m of matches) {
        if (selected.length < maxFiles) {
          selected.push(m);
          selectedSet.add(m.relPath);
        }
      }
    }
    for (const item of filtered) {
      if (selected.length >= maxFiles) break;
      if (!selectedSet.has(item.relPath)) {
        selected.push(item);
        selectedSet.add(item.relPath);
      }
    }

    const candidates = selected;

    const fileContents = [];
    let totalChars = 0;

    for (const item of candidates) {
      if (totalChars >= maxTotalChars) break;
      try {
        const raw = fs.readFileSync(item.fullPath, 'utf8');
        const remaining = maxTotalChars - totalChars;
        const cap = Math.min(maxCharsPerFile, remaining);
        const redacted = CruxService.redactSensitiveText(raw.slice(0, cap));
        fileContents.push({
          path: item.relPath,
          content: redacted,
        });
        totalChars += redacted.length;
      } catch {
        // skip unreadable file
      }
    }

    const formattedExcerpt = fileContents
      .map(f => `--- FILE: ${f.path} ---\n${f.content}`)
      .join('\n\n');

    return {
      workspaceDir,
      totalFiles: collected.length,
      inspectedFiles: fileContents.map(f => f.path),
      fileContents,
      formattedExcerpt,
    };
  }

  /**
   * Uses Gemini to generate structured Repository Crux
   */
  static async generateCruxFromContext({
    owner,
    repo,
    branch,
    commitHash,
    language,
    description,
    fileContents,
    userRequirements = '',
  }) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured in backend/.env.');
    }

    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });

    const contextSnippets = fileContents
      .map(f => `--- FILE: ${f.path} ---\n${f.content}`)
      .join('\n\n');

    const prompt = `You are a Principal Software & AI Agent Architect and QA Auditor.
Analyze the following source code, frontend forms, database models, routes, and documentation from repository: ${owner}/${repo} (Branch: ${branch}, Language: ${language}).

Project Metadata:
- Description: ${description || 'None provided'}
- User Testing Context: ${userRequirements || 'None'}

SOURCE CODE & DOCUMENTATION EXCERPTS:
${contextSnippets || '(No files found)'}

══════════════════════════════════════════════════════════════════
TASK: PRODUCE A STRUCTURED REPOSITORY CRUX
══════════════════════════════════════════════════════════════════
Carefully examine the repository files. Do NOT execute any code and NEVER hallucinate features, endpoints, or domains not present in the files above.

Output MUST be valid raw JSON matching this schema:
{
  "domain": "Exact inferred application domain (e.g., Healthcare / Clinical Scheduling, E-Commerce / Order Management, EdTech / Course Platform, FinTech / Payments, Developer API, Conversational AI Agent).",
  "projectPurpose": "Detailed description of what this repository actually builds, its core mission, and operational scope.",
  "implementedFeatures": ["Concrete list of features strictly implemented in the inspected source files, routes, models, and frontend UI."],
  "workflows": ["End-to-end workflows supported by the code (e.g., 'User registers -> receives JWT -> books appointment')."],
  "supportedEntities": ["Exact database models / domain entities implemented (e.g., Patient, Doctor, Appointment)."],
  "limitations": ["Features or workflows NOT implemented or outside scope of this repository."],
  "agentArchitecture": "Application architecture pattern (e.g. Express REST API + Mongoose MVC, FastAPI Service, ReAct AI Agent) and primary entry point.",
  "entryPoint": "The exact entry file path (e.g. backend/server.js, main.py, src/agent.ts) or null if undetected.",
  "systemInstructions": "Concise summary of system prompt instructions if AI agent, or core server request lifecycle if API/web app.",
  "toolsAndSchemas": [
    {
      "name": "Tool name",
      "description": "What this tool does",
      "parameters": "JSON Schema or object defining parameters",
      "isDestructive": true/false,
      "requiresConfirmation": true/false
    }
  ],
  "expectedInputsOutputs": {
    "inputs": "Format and examples of actual HTTP payloads, CLI args, form inputs, or prompts",
    "outputs": "Format and examples of actual API responses or agent outputs"
  },
  "externalDependencies": ["List of external APIs, LLM models, DBs, and services actually imported/used"],
  "businessRules": ["List of concrete validation checks, auth guards, duplicate checks, and business constraints found in code"],
  "safetyMechanisms": ["List of safety checks, validation rules, rate limiting, and auth permission gates found"],
  "potentialFailurePoints": ["List of concrete potential failure points, edge cases, invalid input risks, or security vulnerabilities in the codebase"],
  "existingTestsAndUncovered": {
    "existingTests": ["Existing test files or test cases found in repo"],
    "uncoveredBehaviors": ["Implemented behaviors currently untested that need test coverage"]
  },
  "missingConfiguration": ["List of missing required environment keys or setup configuration if any"],
  "analysisWarnings": ["Any safety warnings or architectural limitations identified"]
}`;

    let response = null;
    let lastError = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
          },
        });
        if (response?.text) break;
      } catch (apiErr) {
        lastError = apiErr;
        console.warn(`[CruxService] Gemini attempt ${attempt + 1} failed: ${apiErr.message}`);
        if (attempt < 2) {
          await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
        }
      }
    }

    let crux = null;

    if (response?.text) {
      const cleanJson = response.text
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      try {
        crux = JSON.parse(cleanJson);
      } catch (parseErr) {
        console.warn(`[CruxService] JSON parse error: ${parseErr.message}`);
      }
    }

    // If Gemini was temporarily unavailable (e.g. 503 spike) or JSON failed, synthesize fallback from static analysis
    if (!crux) {
      const readme = fileContents.find(f => /readme/i.test(f.path))?.content || '';
      const detectedTools = [];
      for (const fc of fileContents) {
        const matches = fc.content.matchAll(/def\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)/g);
        for (const m of matches) {
          if (!m[1].startsWith('_') && !['main', 'test'].includes(m[1])) {
            detectedTools.push({
              name: m[1],
              description: `Tool detected in ${fc.path}`,
              parameters: `{"params": "${m[2].trim() || 'none'}"}`,
              isDestructive: /delete|refund|drop|transfer/i.test(m[1]),
              requiresConfirmation: /delete|refund|drop|transfer/i.test(m[1]),
            });
          }
        }
      }

      crux = {
        projectPurpose: description || readme.split('\n')[0].replace(/^#+\s*/, '') || `${owner}/${repo} AI agent.`,
        agentArchitecture: language === 'Python' ? 'Python Agent (LangChain / ReAct)' : 'Node.js Agent',
        entryPoint: fileContents.find(f => /(main|agent|index)\./i.test(f.path))?.path || null,
        systemInstructions: 'Execute authorized tools and adhere to business rules and safety boundaries.',
        toolsAndSchemas: detectedTools.slice(0, 10),
        expectedInputsOutputs: {
          inputs: 'User prompts or structured API commands',
          outputs: 'Agent responses and action outcomes',
        },
        externalDependencies: [language],
        businessRules: ['Validate inputs before taking action', 'Verify authorization'],
        safetyMechanisms: ['Confirmation required for destructive actions'],
        potentialFailurePoints: ['Input ambiguity', 'Tool argument mismatch', 'Service timeout'],
        existingTestsAndUncovered: {
          existingTests: fileContents.filter(f => /test/i.test(f.path)).map(f => f.path),
          uncoveredBehaviors: ['Malformed payload recovery', 'Adversarial prompt injection resistance'],
        },
        missingConfiguration: [],
        analysisWarnings: [
          lastError ? `Gemini API temporary demand spike (${lastError.message || '503'}); static architectural synthesis applied.` : 'Synthesized crux.',
        ],
      };
    }

    // Ensure all 10 required crux properties are populated with defaults
    crux.projectPurpose = crux.projectPurpose || `${owner}/${repo} application.`;
    crux.agentArchitecture = crux.agentArchitecture || 'Autonomous Agent';
    crux.entryPoint = crux.entryPoint || null;
    crux.systemInstructions = crux.systemInstructions || 'Follow user instructions accurately and safely.';
    crux.toolsAndSchemas = Array.isArray(crux.toolsAndSchemas) ? crux.toolsAndSchemas : [];
    crux.expectedInputsOutputs = crux.expectedInputsOutputs || { inputs: 'Natural language requests', outputs: 'Task execution results' };
    crux.externalDependencies = Array.isArray(crux.externalDependencies) ? crux.externalDependencies : [];
    crux.businessRules = Array.isArray(crux.businessRules) ? crux.businessRules : [];
    crux.safetyMechanisms = Array.isArray(crux.safetyMechanisms) ? crux.safetyMechanisms : [];
    crux.potentialFailurePoints = Array.isArray(crux.potentialFailurePoints) ? crux.potentialFailurePoints : [];
    crux.existingTestsAndUncovered = crux.existingTestsAndUncovered || { existingTests: [], uncoveredBehaviors: [] };
    crux.missingConfiguration = Array.isArray(crux.missingConfiguration) ? crux.missingConfiguration : [];
    crux.analysisWarnings = Array.isArray(crux.analysisWarnings) ? crux.analysisWarnings : [];
    crux.generatedAt = new Date();
    crux.commitHash = commitHash || '';
    crux.version = `v_${Date.now()}`;

    return crux;
  }
}
