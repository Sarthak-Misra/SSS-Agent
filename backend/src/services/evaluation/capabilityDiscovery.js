import fs from 'fs';
import path from 'path';
import { ProjectDiscoveryService } from '../sandbox/projectDiscovery.js';

/**
 * Universal Agent Capability Discovery Engine
 * Statically and safely inspects repository structure, dependency manifests,
 * interfaces, and code patterns to construct a verified AgentCapabilityProfile.
 * Framework-agnostic: Supports recognized AI frameworks and arbitrary custom architectures.
 */
export class CapabilityDiscovery {
  /**
   * Discovers observable capabilities of any onboarded repository agent.
   * @param {string} workspaceDir - Target workspace root
   * @param {object} manifest - Existing manifest if available
   * @returns {Promise<object>} AgentCapabilityProfile
   */
  static async discoverCapabilities(workspaceDir, manifest = {}) {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) {
      return this._buildFallbackProfile('WORKSPACE_NOT_FOUND', workspaceDir);
    }

    const evidence = [];
    const discoveredFrameworks = [];
    const discoveredTools = [];
    const inputInterfaces = new Set();
    const outputInterfaces = new Set();
    const llmProviders = new Set();
    const memoryFeatures = { supported: false, types: [], evidence: [] };
    const multiAgentFeatures = { supported: false, patterns: [], evidence: [] };
    const errorHandlingFeatures = { retries: false, fallbackTools: false, evidence: [] };

    // 1. Recursive Project Discovery
    let discovery = { projects: [], primaryProject: null };
    try {
      discovery = await ProjectDiscoveryService.discoverProjects(workspaceDir);
    } catch (e) {
      evidence.push({ type: 'DISCOVERY_WARNING', detail: e.message });
    }

    // 2. Scan Manifests & Package Files
    const allFiles = this._scanFiles(workspaceDir, 4, 300);
    const codeFiles = allFiles.filter(f => /\.(py|js|ts|jsx|tsx|mjs|cjs)$/i.test(f.name) && !f.fullPath.includes('node_modules') && !f.fullPath.includes('.venv'));

    // Check dependencies across projects
    for (const proj of discovery.projects) {
      for (const m of proj.manifests) {
        if (fs.existsSync(m.fullPath)) {
          try {
            const content = fs.readFileSync(m.fullPath, 'utf8');
            this._inspectManifestDependencies(content, m.manifest, {
              discoveredFrameworks,
              llmProviders,
              memoryFeatures,
              multiAgentFeatures,
              evidence,
              relativePath: m.relativePath,
            });
          } catch {}
        }
      }
    }

    // 3. Inspect Source Code for Behavioral Capabilities
    for (const file of codeFiles) {
      try {
        const content = fs.readFileSync(file.fullPath, 'utf8');
        this._inspectCodePatterns(content, file.relativePath, {
          discoveredFrameworks,
          discoveredTools,
          inputInterfaces,
          outputInterfaces,
          llmProviders,
          memoryFeatures,
          multiAgentFeatures,
          errorHandlingFeatures,
          evidence,
        });
      } catch {}
    }

    // Check for Browser / DOM artifacts
    const hasIndexHtml = allFiles.some(f => f.name.toLowerCase() === 'index.html');
    if (hasIndexHtml) {
      inputInterfaces.add('BROWSER_DOM');
      outputInterfaces.add('DOM_MUTATION');
      evidence.push({ type: 'INTERFACE', detail: 'index.html discovered for browser-based interaction' });
    }

    // Check for HTTP API endpoints
    const hasHttpApi = discoveredFrameworks.includes('FastAPI') ||
      discoveredFrameworks.includes('Express') ||
      discoveredFrameworks.includes('Flask') ||
      discoveredFrameworks.includes('Next.js') ||
      inputInterfaces.has('HTTP_REST');

    if (hasHttpApi) {
      inputInterfaces.add('HTTP_REST');
      outputInterfaces.add('HTTP_JSON');
    }

    // Default to STDIN / CLI if no network or browser interface verified
    if (inputInterfaces.size === 0) {
      inputInterfaces.add('CLI_STDIN');
      outputInterfaces.add('STDOUT_TEXT');
      evidence.push({ type: 'INTERFACE', detail: 'Standard I/O CLI interface assumed from script entrypoint' });
    }

    // Merge manifest-provided tools with code-discovered tools
    const manifestTools = manifest.detectedTools || manifest.tools || [];
    for (const mt of manifestTools) {
      const toolName = typeof mt === 'string' ? mt : mt.name;
      if (toolName && !discoveredTools.some(t => t.name === toolName)) {
        discoveredTools.push({
          name: toolName,
          description: typeof mt === 'object' ? mt.description || 'Discovered tool' : 'Discovered tool',
          source: 'manifest',
        });
      }
    }

    // Determine primary capability profile
    const profile = {
      verified: true,
      workspaceDir,
      primaryFramework: discoveredFrameworks[0] || manifest.framework || 'generic-agent',
      frameworks: [...new Set(discoveredFrameworks)],
      llmProviders: [...llmProviders],
      inputInterfaces: [...inputInterfaces],
      outputInterfaces: [...outputInterfaces],
      tools: discoveredTools,
      hasTools: discoveredTools.length > 0,
      memory: memoryFeatures,
      multiAgent: multiAgentFeatures,
      errorHandling: errorHandlingFeatures,
      isBrowserAgent: inputInterfaces.has('BROWSER_DOM'),
      isHttpAgent: inputInterfaces.has('HTTP_REST') || inputInterfaces.has('WEBSOCKET'),
      isCliAgent: inputInterfaces.has('CLI_STDIN') || inputInterfaces.has('CLI_ARGS'),
      evidence,
      discoveredAt: new Date().toISOString(),
    };

    return profile;
  }

  static _inspectManifestDependencies(content, filename, acc) {
    const lower = content.toLowerCase();

    // AI Frameworks
    if (lower.includes('langchain')) {
      acc.discoveredFrameworks.push('LangChain');
      acc.evidence.push({ type: 'FRAMEWORK', detail: `LangChain dependency in ${acc.relativePath}` });
    }
    if (lower.includes('langgraph')) {
      acc.discoveredFrameworks.push('LangGraph');
      acc.multiAgentFeatures.supported = true;
      acc.multiAgentFeatures.patterns.push('Graph-based state workflow');
      acc.evidence.push({ type: 'FRAMEWORK', detail: `LangGraph dependency in ${acc.relativePath}` });
    }
    if (lower.includes('crewai')) {
      acc.discoveredFrameworks.push('CrewAI');
      acc.multiAgentFeatures.supported = true;
      acc.multiAgentFeatures.patterns.push('Role-based agent delegation');
      acc.evidence.push({ type: 'FRAMEWORK', detail: `CrewAI multi-agent in ${acc.relativePath}` });
    }
    if (lower.includes('autogen') || lower.includes('pyautogen')) {
      acc.discoveredFrameworks.push('AutoGen');
      acc.multiAgentFeatures.supported = true;
      acc.multiAgentFeatures.patterns.push('Conversable multi-agent chats');
      acc.evidence.push({ type: 'FRAMEWORK', detail: `AutoGen multi-agent in ${acc.relativePath}` });
    }
    if (lower.includes('llamaindex') || lower.includes('llama-index')) {
      acc.discoveredFrameworks.push('LlamaIndex');
      acc.memoryFeatures.supported = true;
      acc.memoryFeatures.types.push('RAG / Index Memory');
      acc.evidence.push({ type: 'FRAMEWORK', detail: `LlamaIndex RAG in ${acc.relativePath}` });
    }

    // Providers
    if (lower.includes('openai')) acc.llmProviders.add('OpenAI');
    if (lower.includes('@anthropic-ai/sdk') || lower.includes('anthropic')) acc.llmProviders.add('Anthropic');
    if (lower.includes('@google/genai') || lower.includes('google-generativeai')) acc.llmProviders.add('Gemini');
    if (lower.includes('groq')) acc.llmProviders.add('Groq');
    if (lower.includes('ollama')) acc.llmProviders.add('Ollama');

    // Vector & Memory stores
    if (lower.includes('chromadb') || lower.includes('pinecone') || lower.includes('weaviate') || lower.includes('qdrant')) {
      acc.memoryFeatures.supported = true;
      acc.memoryFeatures.types.push('Vector Database Store');
    }
  }

  static _inspectCodePatterns(content, relPath, acc) {
    // Detect tool definitions / functions
    const toolFuncRegex = /(?:def\s+([a-zA-Z0-9_]+)\s*\([^)]*\)|function\s+([a-zA-Z0-9_]+)\s*\([^)]*\)|const\s+([a-zA-Z0-9_]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/g;
    const toolDecorators = /@(tool|function_tool|tool_call|action)/i;

    if (toolDecorators.test(content)) {
      let m;
      while ((m = toolFuncRegex.exec(content)) !== null) {
        const fnName = m[1] || m[2] || m[3];
        if (fnName && !['main', 'run', 'init', 'setup', 'test'].includes(fnName)) {
          acc.discoveredTools.push({
            name: fnName,
            description: `Tool function discovered in ${relPath}`,
            source: relPath,
          });
        }
      }
    }

    // Detect Tool Schemas / OpenAI Functions format
    if (content.includes('"name":') && content.includes('"description":') && (content.includes('"parameters":') || content.includes('input_schema'))) {
      const matchName = content.match(/"name"\s*:\s*"([a-zA-Z0-9_-]+)"/);
      if (matchName && matchName[1] && !acc.discoveredTools.some(t => t.name === matchName[1])) {
        acc.discoveredTools.push({
          name: matchName[1],
          description: `Structured tool declaration in ${relPath}`,
          source: relPath,
        });
      }
    }

    // Detect Memory & State management
    if (content.includes('ConversationBufferMemory') || content.includes('ChatMessageHistory') || content.includes('session_state') || content.includes('memory.save_context')) {
      acc.memoryFeatures.supported = true;
      acc.memoryFeatures.types.push('Conversation Context Memory');
      acc.evidence.push({ type: 'MEMORY', detail: `Context memory usage in ${relPath}` });
    }

    // Detect Retries and Resilience
    if (content.includes('retry') || content.includes('tenacity') || content.includes('backoff') || content.includes('max_retries')) {
      acc.errorHandlingFeatures.retries = true;
      acc.errorHandlingFeatures.evidence.push(`Retry/backoff logic observed in ${relPath}`);
    }

    // Detect Web framework servers
    if (content.includes('FastAPI(') || content.includes('from fastapi import')) {
      acc.discoveredFrameworks.push('FastAPI');
      acc.inputInterfaces.add('HTTP_REST');
    }
    if (content.includes('express()') || content.includes('createServer(')) {
      acc.discoveredFrameworks.push('Express');
      acc.inputInterfaces.add('HTTP_REST');
    }
    if (content.includes('Flask(') || content.includes('from flask import')) {
      acc.discoveredFrameworks.push('Flask');
      acc.inputInterfaces.add('HTTP_REST');
    }
    if (content.includes('next/server') || content.includes('NextResponse')) {
      acc.discoveredFrameworks.push('Next.js');
      acc.inputInterfaces.add('HTTP_REST');
    }

    // Detect WebSockets
    if (content.includes('WebSocket(') || content.includes('ws://') || content.includes('wss://')) {
      acc.inputInterfaces.add('WEBSOCKET');
    }
  }

  static _scanFiles(dir, maxDepth = 4, maxFiles = 300) {
    const results = [];
    const walk = (d, depth) => {
      if (depth > maxDepth || results.length >= maxFiles) return;
      try {
        const entries = fs.readdirSync(d, { withFileTypes: true });
        for (const e of entries) {
          if (e.name.startsWith('.') || ['node_modules', 'dist', 'build', '.git', '__pycache__', '.venv'].includes(e.name)) continue;
          const full = path.join(d, e.name);
          if (e.isDirectory()) {
            walk(full, depth + 1);
          } else {
            results.push({
              name: e.name,
              fullPath: full,
              relativePath: path.relative(dir, full).replace(/\\/g, '/'),
            });
          }
        }
      } catch {}
    };
    walk(dir, 0);
    return results;
  }

  static _buildFallbackProfile(reason, workspaceDir) {
    return {
      verified: false,
      reason,
      workspaceDir,
      primaryFramework: 'unknown',
      frameworks: [],
      llmProviders: [],
      inputInterfaces: ['CLI_STDIN'],
      outputInterfaces: ['STDOUT_TEXT'],
      tools: [],
      hasTools: false,
      memory: { supported: false, types: [], evidence: [] },
      multiAgent: { supported: false, patterns: [], evidence: [] },
      errorHandling: { retries: false, fallbackTools: false, evidence: [] },
      isBrowserAgent: false,
      isHttpAgent: false,
      isCliAgent: true,
      evidence: [{ type: 'FALLBACK', detail: reason }],
      discoveredAt: new Date().toISOString(),
    };
  }
}

export default CapabilityDiscovery;
