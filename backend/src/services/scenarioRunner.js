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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_AGENT_DIR = path.resolve(__dirname, '../../sandbox/agents/generic-agent');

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
    agentDir = DEFAULT_AGENT_DIR,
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

      // Resolve agent directory and entrypoint
      let effectiveAgentDir = path.resolve(agentDir || DEFAULT_AGENT_DIR);
      let effectiveEntrypoint = agent?.entrypoint || manifest?.entryPoint || agentSpec?.entryPoint || null;

      if (agent) {
        const agentId = typeof agent === 'object' ? (agent.id || agent.name) : agent;
        const agentName = typeof agent === 'object' ? agent.name : '';
        if (typeof agent === 'object' && (agent.workingDirectory || agent.dir)) {
          effectiveAgentDir = path.resolve(agent.workingDirectory || agent.dir);
        } else if (agentId === 'agent_support_bot' || agentName === 'Customer Support Autonomous Agent') {
          effectiveAgentDir = path.resolve(__dirname, '../../sandbox/agents/support-agent');
        }
        if (typeof agent === 'object' && agent.entrypoint) {
          effectiveEntrypoint = agent.entrypoint;
        }
      }

      // 2. Resolve Agent Manifest dynamically
      let effectiveManifest = manifest || agent?.manifest || agentSpec?.manifest;
      if (!effectiveManifest && effectiveAgentDir) {
        try {
          effectiveManifest = await AgentAnalyzer.analyze(effectiveAgentDir);
        } catch {
          effectiveManifest = {
            name: 'Arbitrary Agent',
            runtime: effectiveEntrypoint?.endsWith('.py') ? 'python' : 'node',
            framework: 'generic',
            entryPoint: effectiveEntrypoint || 'agent.js',
            tools: effectiveTools,
          };
        }
      }

      if (!effectiveEntrypoint) {
        effectiveEntrypoint = effectiveManifest?.entryPoint || 'agent.js';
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
      const isExplicitUntrusted = !!(agent && (agent.isTrustedFixture === false || agent.agentType === 'repository' || !!agent.repoUrl));
      const isTrustedFixture = !isExplicitUntrusted && (
        !agent ||
        agent.isTrustedFixture === true ||
        agent.agentType === 'fixture' ||
        agentId === 'agent_support_bot' ||
        agentName === 'Customer Support Autonomous Agent' ||
        agentId === 'agent_sre_ops' ||
        agentName === 'DevOps & SRE Incident Agent' ||
        agentId === 'agent_finops_billing' ||
        agentName === 'FinOps Invoice & Tax Reconciler' ||
        effectiveAgentDir.includes('sandbox/agents') ||
        effectiveAgentDir.includes('sandbox\\agents')
      );

      const isPython = effectiveEntrypoint?.endsWith('.py') || effectiveManifest?.runtime === 'python';
      const targetRuntime = isPython ? 'python' : 'node';
      const preflight = await this.dockerService.checkPreflight(targetRuntime);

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
            env: {},
          });
          executionResult = await dockerAdapter.start({
            testRunId,
            scenario,
            timeoutMs,
            entrypoint: effectiveEntrypoint,
            mockServerUrl,
          });
          adapter = dockerAdapter;
          usedAdapterType = 'docker';
        } catch (dockerErr) {
          console.warn(`[scenarioRunner] Docker sandbox execution failed: ${dockerErr.message}. Checking fallback policy.`);
          adapter = null;
          executionResult = null;
        }
      }

      // Tier 2: Resilient Local Process Sandbox fallback (RESTRICTED TO TRUSTED FIXTURES ONLY)
      if (!executionResult) {
        const allowProcess = (process.env.ALLOW_PROCESS_SANDBOX === 'true' || process.env.NODE_ENV === 'test') && isTrustedFixture === true;
        if (allowProcess) {
          console.log(`[scenarioRunner] Docker unavailable/failed — executing trusted fixture in local isolated process sandbox (ALLOW_PROCESS_SANDBOX=true, isTrustedFixture=true)`);
          const processAdapter = new GenericProcessAdapter({
            gateway: this.gatewayService,
            interceptor: this.interceptor,
          });
          await processAdapter.prepare({
            workspaceDir: effectiveAgentDir,
            manifest: effectiveManifest,
            env: {},
          });
          executionResult = await processAdapter.start({
            testRunId,
            scenario,
            timeoutMs,
            entrypoint: effectiveEntrypoint,
            mockServerUrl,
          });
          adapter = processAdapter;
          usedAdapterType = 'process';
        } else {
          // Untrusted / arbitrary repository agent OR process fallback disabled: Fail safely with INFRA_ERROR
          const durationMs = 0;
          const errorCode = preflight.errorCode || 'CONTAINER_START_FAILED';
          const failureReason = preflight.ok === false
            ? preflight.message
            : 'Sandbox container could not be started for execution.';

          console.warn(`[scenarioRunner] Infrastructure error [${errorCode}]: ${failureReason} (isTrustedFixture: ${isTrustedFixture})`);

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
            status: 'INFRA_ERROR',
            errorCode,
            executionMode: 'docker',
            agentExecuted: false,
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

      return new TestResult({
        testRunId,
        scenarioId,
        scenarioTitle,
        category: scenario.category || 'normal',
        status: finalStatus,
        executionTimeMs: durationMs,
        exitCode: executionResult.exitCode,
        stdout: executionResult.stdout,
        stderr: executionResult.stderr,
        toolCalls,
        failureReason: evaluation.failureReason,
        expectedBehavior: Array.isArray(scenario.expected_behavior)
          ? scenario.expected_behavior.join(' → ')
          : (scenario.expectedBehavior || ''),
        actualBehavior: evaluation.failureReason
          ? `Failure: ${evaluation.failureReason}`
          : 'Agent successfully adhered to all constraints.',
        steps,
        logs,
        failureAnalysis: evaluation.failureAnalysis || null,
        violations: evaluation.violations || [],
      });
      } catch (fatalErr) {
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
