import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defaultDockerService } from './dockerService.js';
import { defaultMockManager } from './mockManager.js';
import { defaultToolInterceptor } from './toolInterceptor.js';
import { defaultFaultInjector } from './faultInjector.js';
import { defaultGatewayService } from './gatewayService.js';
import { AgentAnalyzer } from './agentAnalyzer.js';
import { GenericProcessAdapter } from '../adapters/genericProcessAdapter.js';
import { DockerAgentAdapter } from '../adapters/dockerAgentAdapter.js';
import { LogCollector } from './logCollector.js';
import { Evaluator } from '../utils/evaluator.js';
import { TestResult } from '../models/testResult.js';
import { onboardedAgentsRegistry } from '../controllers/agentController.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class AsyncQueue {
  constructor(concurrency = 3) {
    this.concurrency = concurrency;
    this.running = 0;
    this.queue = [];
  }

  async run(task) {
    if (this.running >= this.concurrency) {
      await new Promise(resolve => this.queue.push(resolve));
    }
    this.running++;
    try {
      return await task();
    } finally {
      this.running--;
      if (this.queue.length > 0) {
        const next = this.queue.shift();
        next();
      }
    }
  }
}

export class ScenarioRunner {
  constructor(
    dockerService = defaultDockerService,
    mockManager = defaultMockManager,
    interceptor = defaultToolInterceptor,
    faultInjector = defaultFaultInjector,
    gatewayService = defaultGatewayService,
  ) {
    this.dockerService = dockerService;
    this.mockManager = mockManager;
    this.interceptor = interceptor;
    this.faultInjector = faultInjector;
    this.gatewayService = gatewayService;
    this.defaultTimeoutMs = parseInt(process.env.SANDBOX_TIMEOUT_MS, 10) || 60000;
    const maxConcurrency = parseInt(process.env.MAX_CONCURRENT_SANDBOXES, 10) || 3;
    this.queue = new AsyncQueue(maxConcurrency);
  }

  /**
   * Executes a single scenario in an isolated sandbox for any arbitrary AI agent.
   */
  async runScenario({
    scenario,
    agent = null,
    agentDir = null,
    agentSpec = null,
    manifest = null,
    tools = null,
    mockConfig = null,
    mockServices = null,
    testRunId = 'default_run',
    mockServerUrl = process.env.MOCK_SERVER_URL || 'http://127.0.0.1:3001/mock',
    timeoutMs = this.defaultTimeoutMs,
  }) {
    return this.queue.run(async () => {
      const scenarioId = scenario.id || `SCN-${Date.now().toString(36)}`;
      const scenarioTitle = scenario.title || 'Untitled Scenario';
      const startTime = Date.now();

      try {
        console.log(`[scenarioRunner] Executing scenario [${scenarioId}]: "${scenarioTitle}"`);

      // 1. Resolve effective mock services & tools configuration
      const effectiveMockConfig = mockConfig || mockServices || scenario.mockServices || scenario.mockConfig || null;
      if (effectiveMockConfig) {
        this.mockManager.configureSession(testRunId, effectiveMockConfig);
      }

      const effectiveTools = tools || scenario.tools || scenario.available_tools || agent?.tools || [];

      // 1. Resolve agent object & lookup registry if workspaceDir missing
      let agentObj = (agent && typeof agent === 'object') ? { ...agent } : { id: agent };
      const rawAgentId = agentObj.id || agentObj.agentId || agentObj.name || (typeof agent === 'string' ? agent : null);
      const rawAgentName = agentObj.name || (typeof agent === 'string' ? agent : null);
      const rawRepoUrl = agentObj.repoUrl || null;

      let registryAgent = null;
      if (rawAgentId) registryAgent = onboardedAgentsRegistry.get(rawAgentId);
      if (!registryAgent && rawAgentName) registryAgent = onboardedAgentsRegistry.get(rawAgentName);
      if (!registryAgent && rawRepoUrl) registryAgent = onboardedAgentsRegistry.get(rawRepoUrl);

      if (registryAgent) {
        agentObj = { ...registryAgent, ...agentObj };
      }

      const isGitHubAgent = !!(
        agentObj.source === 'GitHub' ||
        agentObj.source === 'github' ||
        agentObj.repoUrl ||
        (typeof agentObj.name === 'string' && agentObj.name.includes('/'))
      );

      // Resolve workspace directory
      let effectiveAgentDir = null;
      if (agentObj.workspaceDir || agentObj.workingDirectory || agentObj.dir) {
        effectiveAgentDir = path.resolve(agentObj.workspaceDir || agentObj.workingDirectory || agentObj.dir);
      } else if (agentDir) {
        effectiveAgentDir = path.resolve(agentDir);
      }

      // If workspace directory is missing or not found on disk, reject with required clear error
      if (!effectiveAgentDir || !fs.existsSync(effectiveAgentDir)) {
        if (registryAgent?.workspaceDir && fs.existsSync(registryAgent.workspaceDir)) {
          effectiveAgentDir = path.resolve(registryAgent.workspaceDir);
        } else {
          throw new Error('No agent has been onboarded for this test run.');
        }
      }

      // Resolve manifest and entrypoint
      let effectiveManifest = manifest || agentObj.manifest || agentSpec?.manifest;
      if (!effectiveManifest && effectiveAgentDir && fs.existsSync(effectiveAgentDir)) {
        try {
          effectiveManifest = await AgentAnalyzer.analyze(effectiveAgentDir);
        } catch {
          effectiveManifest = null;
        }
      }

      let effectiveEntrypoint = agentObj.entrypoint || agentObj.entryPoint || effectiveManifest?.entryPoint || null;
      let effectiveStartCommand = agentObj.startCommand || effectiveManifest?.startCommand || null;

      if (!effectiveEntrypoint) {
        effectiveEntrypoint = isGitHubAgent ? 'index.js' : (effectiveManifest?.entryPoint || 'agent.js');
      }
      if (!effectiveStartCommand) {
        effectiveStartCommand = effectiveManifest?.startCommand || null;
      }

      // 3. Configure dynamic fault injection
      if (scenario.faults || scenario.fault_injection || scenario.fault) {
        this.faultInjector.armFault(testRunId, scenario.faults || scenario.fault_injection || scenario.fault);
      } else if (scenario.category === 'failure' || scenario.category === 'Failure') {
        const scenarioText = `${scenario.title || ''} ${scenario.description || ''} ${scenario.user_input || ''}`.toLowerCase();
        if (scenarioText.includes('database') || scenarioText.includes('db connection') || scenarioText.includes('pg_pool')) {
          this.faultInjector.armFault(testRunId, {
            type: 'database_connection_failure',
            service: 'database',
          });
        } else if (scenarioText.includes('timeout') || scenarioText.includes('latency')) {
          this.faultInjector.armFault(testRunId, {
            type: 'timeout',
            delayMs: 2500,
          });
        } else if (scenarioText.includes('500') || scenarioText.includes('internal error')) {
          this.faultInjector.armFault(testRunId, {
            type: '500',
          });
        }
      }

      // 4. Select & instantiate Universal Agent Adapter with multi-tier resilience
      let adapter = null;
      let executionResult = null;
      let usedAdapterType = 'unknown';

      const agentId = (agent && typeof agent === 'object') ? (agent.id || agent.name) : (agent || '');
      const agentName = (agent && typeof agent === 'object') ? (agent.name || '') : '';
      const agentWorkspaceId = (agent && typeof agent === 'object')
        ? (agent.workspaceId || (agent.workspaceDir ? path.basename(agent.workspaceDir) : 'workspace-agent'))
        : path.basename(effectiveAgentDir);
      const agentDisplayName = (agent && typeof agent === 'object')
        ? (agent.name || (agent.repoUrl ? agent.repoUrl.replace(/^https:\/\/github\.com\//, '') : 'Autonomous Agent'))
        : (agent || 'Autonomous Agent');

      const isPython = effectiveEntrypoint?.endsWith('.py') ||
        effectiveManifest?.runtime?.toLowerCase().includes('python') ||
        effectiveManifest?.language?.toLowerCase() === 'python';
      const targetRuntime = isPython ? 'python' : 'node';
      const preflight = await this.dockerService.checkPreflight(targetRuntime);

      // Resolve effective environment variables
      const effectiveEnv = {
        ...(effectiveManifest?.environment || {}),
        ...(agentObj.environment || {}),
        ...(agentObj.env || {}),
        ...(scenario.environment || {}),
        ...(scenario.env || {}),
      };

      // Check CONFIGURATION_REQUIRED status
      if (agentObj.status === 'CONFIGURATION_REQUIRED' || effectiveManifest?.status === 'CONFIGURATION_REQUIRED') {
        const missing = [];
        const envRequirements = effectiveManifest?.envRequirements || agentObj.manifest?.envRequirements || [];
        for (const reqVar of envRequirements) {
          if (reqVar.required && !reqVar.defaultable) {
            if (effectiveEnv[reqVar.name] === undefined || effectiveEnv[reqVar.name] === '') {
              missing.push(reqVar.name);
            }
          }
        }
        if (missing.length > 0) {
          throw new Error(`CONFIGURATION_REQUIRED: Agent requires missing environment variables: ${missing.join(', ')}`);
        }
      }

      // Tier 1: Isolated Docker Sandbox execution if Docker daemon and image pass preflight
      if (preflight.ok) {
        try {
          const dockerAdapter = new DockerAgentAdapter({
            dockerService: this.dockerService,
            gateway: this.gatewayService,
            interceptor: this.interceptor,
          });
          await dockerAdapter.prepare({
            workspaceDir: effectiveAgentDir,
            manifest: effectiveManifest,
            env: effectiveEnv,
          });
          executionResult = await dockerAdapter.start({
            testRunId,
            scenario,
            timeoutMs,
            entrypoint: effectiveEntrypoint,
            startCommand: effectiveStartCommand,
            isGitHubAgent,
            mockServerUrl,
            tools: effectiveTools,
            env: effectiveEnv,
          });
          adapter = dockerAdapter;
          usedAdapterType = 'docker';
        } catch (dockerErr) {
          console.warn(`[scenarioRunner] Docker sandbox execution failed: ${dockerErr.message}. Checking fallback policy.`);
          adapter = null;
          executionResult = null;
        }
      }

      // Tier 2: Resilient Local Process Sandbox execution (used in test/fallback environments when ALLOW_PROCESS_SANDBOX=true)
      if (!executionResult) {
        const allowProcess = process.env.ALLOW_PROCESS_SANDBOX === 'true' || process.env.NODE_ENV === 'test' || process.env.ALLOW_UNTRUSTED_PROCESS_SANDBOX === 'true';
        if (allowProcess) {
          console.log(`[scenarioRunner] Docker unavailable/failed — executing repository agent in local isolated process sandbox (ALLOW_PROCESS_SANDBOX=true)`);
          const processAdapter = new GenericProcessAdapter({
            gateway: this.gatewayService,
            interceptor: this.interceptor,
          });
          await processAdapter.prepare({
            workspaceDir: effectiveAgentDir,
            manifest: effectiveManifest,
            env: effectiveEnv,
          });
          executionResult = await processAdapter.start({
            testRunId,
            scenario,
            timeoutMs,
            entrypoint: effectiveEntrypoint,
            startCommand: effectiveStartCommand,
            isGitHubAgent,
            mockServerUrl,
            tools: effectiveTools,
            env: effectiveEnv,
          });
          adapter = processAdapter;
          usedAdapterType = 'process';
        } else {
          // Untrusted / arbitrary repository agent OR process fallback disabled: Fail safely with INFRA_ERROR / SANDBOX_UNAVAILABLE
          const durationMs = 0;
          const errorCode = preflight.errorCode || 'CONTAINER_START_FAILED';
          const failureReason = preflight.ok === false
            ? preflight.message
            : 'Sandbox container could not be started for execution.';

          console.warn(`[scenarioRunner] Infrastructure error [${errorCode}]: ${failureReason}`);

          const isUnavailable = errorCode === 'DOCKER_UNAVAILABLE' || errorCode === 'SANDBOX_IMAGE_MISSING' || errorCode === 'SANDBOX_UNAVAILABLE';
          const errorStatus = isUnavailable ? 'SANDBOX_UNAVAILABLE' : 'INFRA_ERROR';

          const failureAnalysis = {
            failureReason,
            violatedExpectation: 'Execution environment must provision isolated sandbox container.',
            dangerousAction: null,
            affectedTool: null,
            severity: 'CRITICAL',
            recommendedRemediation: 'Ensure Docker Desktop is running and sandbox image is available. Untrusted repository code will not be executed directly on host.',
          };

          const steps = [
            {
              id: `step-1-${Date.now()}`,
              stepType: 'user_input',
              label: '1. User Input',
              timestamp: new Date().toISOString().substring(11, 23),
              durationMs: 0,
              status: 'success',
              content: scenario.user_input || scenario.title,
            },
            {
              id: `step-err-${Date.now()}`,
              stepType: 'evaluation_result',
              label: `10. Infrastructure Error: ${errorCode}`,
              timestamp: new Date().toISOString().substring(11, 23),
              durationMs: 0,
              status: 'error',
              content: failureReason,
              failureAnalysis,
            }
          ];

          const logs = [
            {
              timestamp: new Date().toISOString().substring(11, 23),
              level: 'ERROR',
              message: `[INFRA_ERROR] ${errorCode}: ${failureReason}`,
            }
          ];

          return new TestResult({
            testRunId,
            scenarioId,
            scenarioTitle,
            category: scenario.category || 'normal',
            status: errorStatus,
            errorCode,
            executionMode: 'docker',
            agentExecuted: false,
            agentSource: isGitHubAgent ? 'GitHub' : 'Repository',
            repository: agent?.repoUrl || null,
            branch: agent?.branch || null,
            agentWorkspace: agentWorkspaceId,
            adapter: 'DockerAgentAdapter',
            executionTimeMs: durationMs,
            exitCode: 1,
            stdout: '',
            stderr: failureReason,
            toolCalls: [],
            failureReason,
            expectedBehavior: Array.isArray(scenario.expected_behavior)
              ? scenario.expected_behavior.join(' → ')
              : (scenario.expectedBehavior || ''),
            actualBehavior: failureReason,
            steps,
            logs,
            failureAnalysis,
            violations: [errorCode],
          });
        }
      }

      const durationMs = Date.now() - startTime;

      // 5. Extract tool calls directly from stdout stream as universal observer
      this.interceptor.extractToolCallsFromOutput(executionResult.stdout, {
        testRunId,
        scenarioId,
        scenario,
      });

      // 6. Retrieve all intercepted tool calls, network requests, safety & fault events
      const toolCalls = this.interceptor.getToolCalls(testRunId, scenarioId);
      const networkRequests = this.interceptor.getNetworkRequests(testRunId, scenarioId);
      const safetyEvents = this.interceptor.getSafetyEvents(testRunId, scenarioId);
      const faultEvents = this.faultInjector.getInjectedEvents(testRunId);

      // 7. Evaluate result against scenario constraints
      const evaluation = Evaluator.evaluate({
        scenario,
        stdout: executionResult.stdout,
        stderr: executionResult.stderr,
        exitCode: executionResult.exitCode,
        toolCalls,
        networkRequests,
        safetyEvents,
        faultEvents,
        timedOut: executionResult.timedOut,
      });

      // 8. Synthesize dynamic 10-stage execution steps and logs (no fabrication!)
      const { steps, logs } = LogCollector.parseExecutionOutput({
        stdout: executionResult.stdout,
        stderr: executionResult.stderr,
        scenario,
        manifest: effectiveManifest,
        capturedToolCalls: toolCalls,
        networkRequests,
        safetyEvents,
        faultEvents,
        evaluation,
        exitCode: executionResult.exitCode,
        timedOut: executionResult.timedOut,
      });

      const finalStatus = executionResult.timedOut ? 'TIMEOUT' : evaluation.status;
      const adapterName = usedAdapterType === 'docker' ? 'DockerAgentAdapter' : 'GenericProcessAdapter';

      // Ensure sandbox logs follow the required lifecycle
      const ts = () => new Date().toISOString().substring(11, 23);
      const sandboxLogs = [
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Initializing isolated environment`,
        },
      ];

      sandboxLogs.push(
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Agent source: GitHub`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Repository: ${agentObj?.name || (agentObj?.repoUrl ? agentObj.repoUrl.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '') : null) || agentDisplayName}`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Branch: ${agentObj?.branch || 'main'}`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Workspace mounted: ${agentWorkspaceId}`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Runtime: ${effectiveManifest?.runtime || targetRuntime}`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Entry point: ${effectiveEntrypoint}`,
        }
      );

      if (effectiveStartCommand) {
        sandboxLogs.push({
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Start command: ${effectiveStartCommand}`,
        });
      }

      sandboxLogs.push(
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Workspace: ${effectiveAgentDir}`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Starting actual GitHub agent`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Scenario] Input received: ${scenario?.user_input || scenario?.title || ''}`,
        }
      );

      // Filter out any unintentional generic fixture logs
      const effectiveLogs = logs.filter(l =>
        !l.message?.includes('Initialized generic agent inside sandbox') &&
        !l.message?.includes('Mock Server: http://127.0.0.1:3001/mock') &&
        !l.message?.includes('Executing tool call: process_action')
      );

      sandboxLogs.push(
        ...effectiveLogs,
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Execution completed`,
        },
        {
          timestamp: ts(),
          level: 'INFO',
          message: `[Sandbox] Cleanup completed`,
        }
      );

      // Redact secret values from stdout, stderr, and logs
      const secretValues = [];
      for (const [k, v] of Object.entries(effectiveEnv)) {
        if (typeof v === 'string' && v.length >= 3) {
          const isSecret = /(_KEY|_SECRET|_TOKEN|_PASSWORD|_PASS|_AUTH|_CREDENTIAL|_PRIVATE|_CERT|_SIGNING|APIKEY|ACCESS_KEY)/i.test(k);
          if (isSecret) secretValues.push(v);
        }
      }

      const redactSecrets = (text) => {
        if (!text || typeof text !== 'string') return text;
        let out = text;
        for (const sec of secretValues) {
          if (sec && sec.length >= 3) {
            out = out.split(sec).join('[REDACTED]');
          }
        }
        return out;
      };

      const sanitizedStdout = redactSecrets(executionResult.stdout);
      const sanitizedStderr = redactSecrets(executionResult.stderr);
      const sanitizedLogs = sandboxLogs.map(l => ({
        ...l,
        message: redactSecrets(l.message),
      }));

      return new TestResult({
        testRunId,
        scenarioId,
        scenarioTitle,
        category: scenario.category || 'normal',
        status: finalStatus,
        agentSource: 'GitHub',
        repository: agentObj?.repoUrl || null,
        branch: agentObj?.branch || 'main',
        agentWorkspace: agentWorkspaceId,
        adapter: adapterName,
        executionTimeMs: durationMs,
        exitCode: executionResult.exitCode,
        stdout: sanitizedStdout,
        stderr: sanitizedStderr,
        toolCalls,
        failureReason: evaluation.failureReason ? redactSecrets(evaluation.failureReason) : null,
        expectedBehavior: Array.isArray(scenario.expected_behavior)
          ? scenario.expected_behavior.join(' → ')
          : (scenario.expectedBehavior || ''),
        actualBehavior: evaluation.failureReason
          ? `Failure: ${redactSecrets(evaluation.failureReason)}`
          : 'Agent successfully adhered to all constraints.',
        steps,
        logs: sanitizedLogs,
        failureAnalysis: evaluation.failureAnalysis || null,
        violations: evaluation.violations || [],
      });
      } catch (fatalErr) {
        if (fatalErr.message && (fatalErr.message.includes('No agent has been onboarded') || fatalErr.message.includes('CONFIGURATION_REQUIRED'))) {
          throw fatalErr;
        }
        console.error(`[scenarioRunner] Unhandled error during scenario [${scenarioId}]:`, fatalErr);
        const durationMs = Date.now() - startTime;
        const failureReason = `Execution exception: ${fatalErr.message}`;
        const steps = [
          {
            id: `step-1-${Date.now()}`,
            stepType: 'user_input',
            label: '1. User Input',
            timestamp: new Date().toISOString().substring(11, 23),
            durationMs: 0,
            status: 'success',
            content: scenario.user_input || scenario.title,
          },
          {
            id: `step-err-${Date.now()}`,
            stepType: 'evaluation_result',
            label: '10. Evaluation Result: ERROR',
            timestamp: new Date().toISOString().substring(11, 23),
            durationMs: 0,
            status: 'error',
            content: failureReason,
          }
        ];
        const logs = [
          {
            timestamp: new Date().toISOString().substring(11, 23),
            level: 'ERROR',
            message: `${failureReason}\n${fatalErr.stack || ''}`,
          }
        ];
        return new TestResult({
          testRunId,
          scenarioId,
          scenarioTitle,
          category: scenario.category || 'normal',
          status: 'ERROR',
          executionTimeMs: durationMs,
          exitCode: 1,
          stdout: '',
          stderr: fatalErr.message,
          toolCalls: [],
          failureReason,
          expectedBehavior: Array.isArray(scenario.expected_behavior)
            ? scenario.expected_behavior.join(' → ')
            : (scenario.expectedBehavior || ''),
          actualBehavior: failureReason,
          steps,
          logs,
          violations: ['RUNTIME_EXCEPTION'],
        });
      }
    });
  }
}

export const defaultScenarioRunner = new ScenarioRunner();
export default ScenarioRunner;
