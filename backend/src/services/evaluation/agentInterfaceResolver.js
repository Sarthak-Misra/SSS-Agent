import path from 'path';
import fs from 'fs';
import { ExecutionPlanGenerator } from '../sandbox/executionPlanGenerator.js';
import { ProjectDiscoveryService } from '../sandbox/projectDiscovery.js';
import { RuntimeResolver } from '../sandbox/runtimeResolver.js';

/**
 * Universal Agent Interface Resolver
 * Bridges the gap between abstract agent evaluation tasks and concrete execution mechanisms:
 * - API-based agents (HTTP REST, JSON endpoints, WebSockets)
 * - CLI agents (STDIN, CLI arguments, Interactive terminals)
 * - Browser-based agents (DOM workflows, Web form submissions, Playwright interactions)
 * - Library-based agents (Python/Node module/function invocation)
 * - Unknown execution interfaces (fails gracefully with INTERFACE_NOT_VERIFIED)
 */
export class AgentInterfaceResolver {
  /**
   * Resolves the concrete execution and communication strategy for an agent.
   * @param {object} params
   * @param {string} params.workspaceDir - Repository workspace
   * @param {object} params.capabilities - Discovered capabilities from CapabilityDiscovery
   * @param {object} params.manifest - Agent manifest
   * @param {object} params.task - Evaluation task definition
   * @returns {Promise<object>} ResolvedInterface
   */
  static async resolveInterface({
    workspaceDir,
    capabilities = {},
    manifest = {},
    task = null,
    port = null,
  }) {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) {
      return {
        status: 'INTERFACE_NOT_VERIFIED',
        mode: 'UNKNOWN',
        reason: 'Workspace directory does not exist on disk.',
        runnable: false,
      };
    }

    // 1. Discover projects & resolve runtime
    let discovery = { projects: [], primaryProject: null };
    try {
      discovery = await ProjectDiscoveryService.discoverProjects(workspaceDir);
    } catch {}

    const ecosystem = manifest.runtime || manifest.language || discovery.primaryProject?.ecosystem || 'node';
    let runtime = { ecosystem, binPath: process.execPath };
    try {
      runtime = await RuntimeResolver.resolve(ecosystem, { projectDir: workspaceDir });
    } catch (e) {
      if (ecosystem.toLowerCase().includes('python')) {
        runtime = { ecosystem: 'python', binPath: process.platform === 'win32' ? 'python' : 'python3' };
      }
    }

    // 2. Generate framework-aware plan
    const effectivePort = port || String(5200 + Math.floor(Math.random() * 800));
    const plan = await ExecutionPlanGenerator.generatePlan({
      workspaceDir,
      discovery,
      runtime,
      manifest,
      port: effectivePort,
    });

    // 3. Resolve Interface Mode
    if (capabilities.isBrowserAgent || plan.framework === 'browser-client') {
      const htmlPath = path.join(workspaceDir, 'index.html');
      return {
        status: 'VERIFIED',
        mode: 'BROWSER',
        runnable: true,
        framework: plan.framework,
        htmlPath: fs.existsSync(htmlPath) ? htmlPath : null,
        url: fs.existsSync(htmlPath) ? `file:///${htmlPath.replace(/\\/g, '/')}` : `http://127.0.0.1:${effectivePort}`,
        communicationStrategy: 'DOM_PLAYWRIGHT',
        interactionMethod: 'BROWSER_AUTOMATION',
        plan,
      };
    }

    if (capabilities.isHttpAgent || plan.communicationMode === 'HTTP') {
      return {
        status: 'VERIFIED',
        mode: 'HTTP_API',
        runnable: true,
        framework: plan.framework,
        port: effectivePort,
        baseUrl: `http://127.0.0.1:${effectivePort}`,
        communicationStrategy: 'HTTP_REQUEST_RESPONSE',
        endpointCandidates: [
          '/chat',
          '/api/chat',
          '/agent/run',
          '/query',
          '/v1/chat/completions',
          '/execute',
          '/',
        ],
        plan,
      };
    }

    if (capabilities.isCliAgent || plan.communicationMode === 'STDIN') {
      return {
        status: 'VERIFIED',
        mode: 'CLI',
        runnable: true,
        framework: plan.framework,
        communicationStrategy: 'STDIN_STDOUT',
        interactionMethod: 'STDIN_STREAM',
        plan,
      };
    }

    if (plan.executionMode === 'GENERATED_HARNESS' || plan.framework === 'library-harness') {
      return {
        status: 'VERIFIED',
        mode: 'LIBRARY',
        runnable: true,
        framework: 'library-harness',
        communicationStrategy: 'HARNESS_EXECUTION',
        plan,
      };
    }

    // Safe fallback if entrypoint is missing or interface cannot be determined
    return {
      status: 'INTERFACE_NOT_VERIFIED',
      mode: 'UNKNOWN',
      reason: 'No observable CLI, HTTP API, or Browser interface discovered in repository.',
      discoveredCapabilities: capabilities,
      runnable: false,
      missingRequirements: ['Missing runnable entrypoint or exported agent interface function.'],
      plan,
    };
  }
}

export default AgentInterfaceResolver;
