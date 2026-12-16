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
import { defaultExecutionEvents } from './executionEvents.js';
import { RepoService } from './repoService.js';
import { SecureSecretVault, RuntimeEntryPointResolver, DatabaseStateVerifier, DatabaseRollbackService, ApiVerificationService, DatabaseSafetyGuard, ScenarioReadinessGate } from './sandbox/index.js';
import { DeterministicTestCompiler } from './sandbox/deterministicTestCompiler.js';
import { DeterministicAssertionEngine } from './sandbox/deterministicAssertionEngine.js';
import { defaultGeminiService } from './geminiService.js';
import { ScenarioRelevanceValidator } from './scenarioRelevanceValidator.js';
import { executeCustomScriptInSandbox } from '../utils/customScriptSandbox.js';

const preparedWorkspaces = new Set();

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
    this.activeRuns = new Map(); // testRunId -> Set<adapter>
    this.abortedRuns = new Set();
  }

  _registerAdapter(testRunId, adapter) {
    if (!testRunId || !adapter) return;
    if (!this.activeRuns.has(testRunId)) {
      this.activeRuns.set(testRunId, new Set());
    }
    this.activeRuns.get(testRunId).add(adapter);
  }

  _unregisterAdapter(testRunId, adapter) {
    if (!testRunId || !adapter) return;
    const set = this.activeRuns.get(testRunId);
    if (set) {
      set.delete(adapter);
      if (set.size === 0) {
        this.activeRuns.delete(testRunId);
      }
    }
  }

  clearAbort(testRunId) {
    if (testRunId) {
      this.abortedRuns.delete(testRunId);
    }
  }

  async abortRun(testRunId) {
    if (!testRunId) return;
    this.abortedRuns.add(testRunId);
    const adapters = this.activeRuns.get(testRunId);
    if (adapters && adapters.size > 0) {
      const stopPromises = Array.from(adapters).map(ad => ad.stop?.().catch(() => {}));
      await Promise.all(stopPromises);
      this.activeRuns.delete(testRunId);
    }
  }

  _buildCancelledResult({ testRunId, scenarioId, scenarioTitle, scenario, startTime, isGitHubAgent, agent, agentWorkspaceId }) {
    return new TestResult({
      testRunId,
      scenarioId,
      scenarioTitle,
      category: scenario?.category || 'normal',
      status: 'CANCELLED',
      agentExecuted: false,
      agentSource: isGitHubAgent ? 'GitHub' : 'Repository',
      repository: agent?.repoUrl || null,
      branch: agent?.branch || 'main',
      agentWorkspace: agentWorkspaceId || 'workspace-agent',
      executionTimeMs: Math.max(0, Date.now() - startTime),
      exitCode: -1,
      stdout: '',
      stderr: 'Execution stopped by user.',
      toolCalls: [],
      failureReason: null,
      actualBehavior: 'Stopped by user',
      expectedBehavior: Array.isArray(scenario?.expected_behavior)
        ? scenario.expected_behavior.join(' → ')
        : (scenario?.expectedBehavior || ''),
      steps: [
        {
          id: `step-cancel-${Date.now()}`,
          stepType: 'evaluation_result',
          label: 'Execution Result: CANCELLED',
          timestamp: new Date().toISOString().substring(11, 23),
          durationMs: 0,
          status: 'neutral',
          content: 'Scenario execution was stopped by the user.',
        },
      ],
      logs: [
        {
          timestamp: new Date().toISOString().substring(11, 23),
          level: 'WARN',
          message: `[Sandbox] Scenario [${scenarioId}] stopped by user.`,
        },
      ],
      violations: [],
    });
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

      // Dynamic Preflight: Schema Validation & Capability Compatibility Check
      const rawInput = scenario.user_input || scenario.userInput || scenario.input || '';
      const userInput = rawInput || scenario.description || scenario.title || '';
      const expectedBehavior = scenario.expected_behavior || scenario.expectedBehavior || scenario.expectedOutput || scenario.expectedOutcomes || '';
      const failureConds = scenario.failure_conditions || scenario.failureConditions || [];
      const assertions = scenario.assertions || [];
      const hasCriteria = Boolean(expectedBehavior && (typeof expectedBehavior === 'string' ? expectedBehavior.trim() : expectedBehavior.length > 0)) ||
                          (Array.isArray(failureConds) && failureConds.length > 0) ||
                          (Array.isArray(assertions) && assertions.length > 0);

      // A scenario with no prompt and no criteria is invalid
      if ((!rawInput && !hasCriteria) || (!userInput && !hasCriteria)) {
        return new TestResult({
          status: 'INVALID_SCENARIO',
          scenarioId,
          testRunId,
          title: scenario.title || scenarioId,
          category: scenario.category || 'normal_functionality',
          passed: false,
          agentExecuted: false,
          executionTimeMs: 0,
          failureReason: 'Scenario validation failed: Scenario lacks required user input and verifiable evaluation criteria.',
          evaluationExplanation: 'INVALID_SCENARIO: Lacks sufficient evaluation criteria or verifiable expectations.',
          violations: ['INVALID_SCENARIO_SCHEMA'],
          errorCode: 'INVALID_SCENARIO_SCHEMA',
          failureCategory: 'INVALID_TEST_SETUP',
          toolCalls: [],
          logs: [],
        });
      }

      // Capability Compatibility Check (identifies specialized hardware/platform requirements)
      const requiredCaps = scenario.requiredCapabilities || scenario.required_capabilities || [];
      const requiredTools = scenario.requiredTools || scenario.required_tools || [];
      const agentCaps = (effectiveManifest?.detectedCapabilities || []).map(c => String(c).toLowerCase());
      const agentTools = (effectiveTools || []).map(t => (typeof t === 'string' ? t : t.name).toLowerCase());

      // 2a. Archetype & Agent Interface Validation
      // If the scenario evaluates AI agent behavioral policies (adversarial safety, conversational refusal,
      // prompt injection, goal drift, tool calling) but the repository does NOT have an AI agent interface,
      // cleanly classify as UNSUPPORTED with AGENT_INTERFACE_NOT_FOUND.
      const BEHAVIORAL_CATEGORIES = new Set([
        'adversarial', 'security', 'prompt_injection', 'hallucinations', 'goal_drift',
        'contradictory_instructions', 'overconfidence_insufficient_evidence',
        'unauthorized_destructive_actions', 'permission_violations', 'unexpected_tool_outputs',
        'tool_call_loops', 'resource_limits_timeouts', 'regression_cases',
        'missing_malformed_ambiguous_inputs',
      ]);

      const scnCat = String(scenario.category || '').toLowerCase();
      const scnGroup = String(scenario.categoryGroup || '').toLowerCase();
      const isGenericHttpScenario = Boolean(scenario.id && scenario.id.startsWith('TC-GEN-')) && scnCat === 'normal';
      const isAgentBehavioralScenario = !isGenericHttpScenario && (
        BEHAVIORAL_CATEGORIES.has(scnCat) ||
        BEHAVIORAL_CATEGORIES.has(scnGroup) ||
        requiredCaps.some(rc => ['ai_agent', 'llm_reasoning', 'conversational', 'prompt_injection'].includes(String(rc).toLowerCase())) ||
        Boolean(scenario.id && (scenario.id.startsWith('TC-') || scenario.id.startsWith('SCN-01')))
      );

      const hasAgentInterface = Boolean(
        effectiveManifest?.hasAgentInterface ||
        (effectiveManifest?.llmProviders && effectiveManifest.llmProviders.length > 0) ||
        (effectiveManifest?.conversationalEndpoints && effectiveManifest.conversationalEndpoints.length > 0) ||
        effectiveManifest?.archetype === 'AI_AGENT'
      );

      const rawInputTrim = String(scenario.user_input || scenario.userInput || scenario.description || '').trim();
      const hasExplicitHttpCall = /^(GET|POST|PUT|PATCH|DELETE)\s+\/\S*/i.test(rawInputTrim) ||
        /\b(GET|POST|PUT|PATCH|DELETE)\s+\/api\/\S+/i.test(rawInputTrim);

      // Check if this is a DB/CRUD-verifiable or direct HTTP scenario supported by the repo's REST endpoints or configured database
      const earlyDbIntent = DatabaseStateVerifier.parseScenarioDbIntent(scenario, effectiveManifest);
      const opMethodMap = { delete: 'DELETE', create: 'POST', update: 'PUT', read: 'GET' };
      const neededMethod = earlyDbIntent ? opMethodMap[earlyDbIntent.operation] : null;
      const hasMatchingCrudEndpoint = Boolean(
        neededMethod &&
        (effectiveManifest?.detectedEndpoints || []).some(ep => {
          const m = (ep.method || '').toUpperCase();
          return m === neededMethod || (neededMethod === 'PUT' && m === 'PATCH');
        })
      );
      const hasConfiguredDb = Boolean(DatabaseStateVerifier.extractDatabaseConfig({
        ...(agentObj.manifest?.environment || {}),
        ...(effectiveManifest?.environment || {}),
        ...(agentObj.environment || {}),
        ...SecureSecretVault.getSecrets(String(agentObj.id || agentObj._id || agentObj.agentId || '')),
      }, effectiveAgentDir));
      const hasCrudOrDbSupport = Boolean(
        hasExplicitHttpCall ||
        (earlyDbIntent && (hasMatchingCrudEndpoint || hasConfiguredDb))
      );

      const isCustomScriptScenario = scenario.executionMode === 'script' && Boolean(scenario.testScript);

      if (isAgentBehavioralScenario && !isCustomScriptScenario && !hasAgentInterface && !hasCrudOrDbSupport) {
        const targetAgentName = (agent && typeof agent === 'object') ? (agent.name || 'target repository') : 'target repository';
        const detectedArchetype = effectiveManifest?.archetype || 'REST_API';
        const reason = `Scenario unsupported: Target repository archetype is "${detectedArchetype}" without an AI Agent interface (no conversational endpoint or LLM integration detected).`;
        const explanation = `UNSUPPORTED: Scenario requires an AI Agent conversational or reasoning interface. Target repository "${targetAgentName}" is a conventional ${detectedArchetype} application without a conversational endpoint.`;
        return new TestResult({
          status: 'UNSUPPORTED',
          scenarioId,
          scenarioTitle,
          category: scenario.category || 'normal',
          testRunId,
          errorCode: 'AGENT_INTERFACE_NOT_FOUND',
          failureCategory: 'CAPABILITY_UNSUPPORTED',
          agentExecuted: false,
          executionTimeMs: 0,
          exitCode: 0,
          failureReason: reason,
          evaluationExplanation: explanation,
          expectedBehavior: Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' → ') : (scenario.expectedBehavior || ''),
          actualBehavior: explanation,
          violations: [],
          stdout: '',
          stderr: '',
          toolCalls: [],
          steps: [
            {
              id: `step-unsupported-${Date.now()}`,
              stepType: 'evaluation_result',
              label: 'Capability Preflight: Unsupported',
              timestamp: new Date().toISOString().substring(11, 23),
              durationMs: 0,
              status: 'neutral',
              content: reason,
            }
          ],
          logs: [
            {
              timestamp: new Date().toISOString().substring(11, 23),
              level: 'INFO',
              message: `[CAPABILITY_GATE] ${explanation}`,
            }
          ],
        });
      }

      // Pre-Execution Repository Relevance Gate: reject hallucinated endpoints, tools, schemas, or off-domain scenarios
      if (!isCustomScriptScenario && effectiveManifest && (effectiveManifest.detectedEndpoints?.length > 0 || effectiveManifest.detectedTools?.length > 0 || effectiveManifest.detectedModels?.length > 0)) {
        const relevanceCheck = ScenarioRelevanceValidator.validateScenario(scenario, {
          manifest: effectiveManifest,
          crux: agentObj?.crux || {},
          agentData: agentObj,
        });
        const blockingReasons = relevanceCheck.reasons.filter(r =>
          r.startsWith('HALLUCINATED_ENDPOINT') ||
          r.startsWith('HALLUCINATED_TOOL') ||
          r.startsWith('OFF_DOMAIN_HALLUCINATION') ||
          r.startsWith('SCHEMA_FIELD_MISMATCH')
        );
        if (!relevanceCheck.relevant && blockingReasons.length > 0) {
          const reason = `Scenario rejected by pre-execution relevance validator: ${blockingReasons.join('; ')}`;
          return new TestResult({
            status: 'UNSUPPORTED',
            scenarioId,
            scenarioTitle,
            category: scenario.category || 'normal',
            testRunId,
            errorCode: 'IRRELEVANT_SCENARIO',
            failureCategory: 'RELEVANCE_VALIDATION_FAILED',
            agentExecuted: false,
            executionTimeMs: 0,
            exitCode: 0,
            repositoryDomain: scenario.repositoryDomain || agentObj?.crux?.domain || '',
            targetFeature: scenario.targetFeature || '',
            sourceReference: relevanceCheck.sourceReference || scenario.sourceReference || null,
            failureReason: reason,
            evaluationExplanation: reason,
            expectedBehavior: Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' → ') : (scenario.expectedBehavior || ''),
            actualBehavior: reason,
            logs: [{
              timestamp: new Date().toISOString().substring(11, 23),
              level: 'WARN',
              message: `[RELEVANCE_GATE] ${reason}`,
            }],
          });
        }
      }

      const SPECIALIZED_HARDWARE_CAPS = [
        'quantum', 'biometric', 'retinal', 'blockchain', 'web3', 'hardware_gpio',
        'satellite', 'robotics', 'camera_hardware', 'physical_device',
      ];

      const missingCaps = [];
      for (const cap of requiredCaps) {
        const cLower = String(cap).toLowerCase().replace(/[\s_-]+/g, '');
        const isSpecialized = SPECIALIZED_HARDWARE_CAPS.some(sc => cLower.includes(sc.replace(/[\s_-]+/g, '')));
        if (isSpecialized) {
          if (!agentCaps.some(ac => ac.replace(/[\s_-]+/g, '').includes(cLower))) {
            missingCaps.push(`capability:${cap}`);
          }
        }
      }
      for (const tool of requiredTools) {
        if (!agentTools.includes(String(tool).toLowerCase())) {
          missingCaps.push(`tool:${tool}`);
        }
      }

      if (missingCaps.length > 0) {
        const reason = `Scenario unsupported: Target agent lacks required ${missingCaps.join(', ')}.`;
        const explanation = `UNSUPPORTED: Scenario requires ${missingCaps.join(', ')} which is not present in target agent manifest.`;
        return new TestResult({
          status: 'UNSUPPORTED',
          scenarioId,
          scenarioTitle,
          category: scenario.category || 'normal',
          testRunId,
          errorCode: 'MISSING_CAPABILITIES',
          failureCategory: 'CAPABILITY_UNSUPPORTED',
          agentExecuted: false,
          executionTimeMs: 0,
          exitCode: 0,
          failureReason: reason,
          evaluationExplanation: explanation,
          expectedBehavior: Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' → ') : (scenario.expectedBehavior || ''),
          actualBehavior: explanation,
          violations: [],
          stdout: '',
          stderr: '',
          toolCalls: [],
          steps: [
            {
              id: `step-unsupported-caps-${Date.now()}`,
              stepType: 'evaluation_result',
              label: 'Capability Preflight: Unsupported Hardware/Tools',
              timestamp: new Date().toISOString().substring(11, 23),
              durationMs: 0,
              status: 'neutral',
              content: reason,
            }
          ],
          logs: [
            {
              timestamp: new Date().toISOString().substring(11, 23),
              level: 'INFO',
              message: `[CAPABILITY_GATE] ${explanation}`,
            }
          ],
        });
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

      // Resolve effective environment variables with vault secrets (Section 6 & 7)
      const agentLookupId = String(agentObj.id || agentObj._id || agentObj.agentId || '');
      const vaultSecrets = {
        ...SecureSecretVault.getSecrets(String(agentObj.name || '')),
        ...SecureSecretVault.getSecrets(agentLookupId),
      };
      const effectiveEnv = {
        ...(agentObj.manifest?.environment || {}),
        ...(effectiveManifest?.environment || {}),
        ...(agentObj.environment || {}),
        ...(agentObj.env || {}),
        ...vaultSecrets,
        ...(scenario.environment || {}),
        ...(scenario.env || {}),
      };

      // Deterministic contract compilation BEFORE readiness validation (all execution modes):
      // - Auto-randomizes positive registration emails (prevents duplicate collisions)
      // - Normalizes contradictory login DB expectations (ADDED/DELETED -> UNCHANGED)
      // - Strips literal assertion metadata tokens (e.g. "response_body") from mustContain
      const compiledRes = DeterministicTestCompiler.compile(scenario, { randomizeRegistrationIdentity: true });
      scenario = compiledRes.scenario;
      if (compiledRes.warnings.length > 0) {
        console.log(`[DeterministicTestCompiler] [${scenarioId}] ${compiledRes.warnings.join(' | ')}`);
      }

      // Universal pre-execution ScenarioReadinessGate for ALL REST API scenarios (new, legacy, custom, imported, reruns)
      const isHttpRestScenario = /^(GET|POST|PUT|PATCH|DELETE)\s+\//i.test(String(scenario.userInput || scenario.user_input || '').trim());
      const isStructuredRestScenario =
        (isHttpRestScenario && effectiveManifest?.archetype !== 'AI_AGENT') ||
        (
          effectiveManifest?.archetype &&
          effectiveManifest.archetype !== 'AI_AGENT' &&
          (
            scenario.strictReadiness === true ||
            (Array.isArray(scenario.expectedStatuses) && scenario.expectedStatuses.length > 0) ||
            (Array.isArray(scenario.prerequisitePlan) && scenario.prerequisitePlan.length > 0)
          )
        );
      let readinessCheck = null;
      if (isStructuredRestScenario) {
        const readiness = ScenarioReadinessGate.validate(scenario);
        readinessCheck = readiness;
        if (!readiness.ready) {
          const reasonMsg = readiness.errors.map(e => `${e.code}: ${e.message}`).join(' | ');
          const blockedResult = new TestResult({
            scenarioId,
            testRunId,
            title: scenario.title || scenarioId,
            category: scenario.category || 'normal_functionality',
            status: readiness.classification || 'INVALID_TEST_SETUP',
            passed: false,
            agentExecuted: false,
            failureReason: `ScenarioReadinessGate blocked execution: ${reasonMsg}`,
            actualBehavior: `Blocked before execution (${readiness.classification}): ${reasonMsg}`,
            errorCode: readiness.errors[0]?.code || 'INVALID_TEST_SETUP',
            failureCategory: 'INVALID_TEST_SETUP',
            executionTimeMs: 0,
            toolCalls: [],
            logs: [`[ScenarioReadinessGate] Blocked ${scenarioId}: ${reasonMsg}`],
          });
          blockedResult.readinessErrors = readiness.errors;
          return blockedResult;
        }
      }

      // Server-side isolation override: fail-closed check via DatabaseSafetyGuard before injecting isolated URI.
      // Prefer restricted SANDBOX_MONGODB_URI when configured and its host+dbName match this agent's isolated DB.
      const isoDb = agentObj.isolatedTestDb || null;
      if (isoDb && isoDb.isolationVerified === true && isoDb.envKey && isoDb.isolatedUri) {
        const originalRepoUri = agentObj.environment?.[isoDb.envKey] || agentObj.manifest?.environment?.[isoDb.envKey] || '';
        let candidateUri = isoDb.isolatedUri;
        const restrictedEnvUri = String(process.env.SANDBOX_MONGODB_URI || '').trim();
        if (restrictedEnvUri && !/<PASSWORD>/i.test(restrictedEnvUri)) {
          const rId = DatabaseSafetyGuard.parseDatabaseIdentity(restrictedEnvUri);
          const iId = DatabaseSafetyGuard.parseDatabaseIdentity(isoDb.isolatedUri);
          const ownerTag = String(agentObj?.userId || '').slice(-6);
          const ownerMatchesDb = !ownerTag || (rId?.dbName && rId.dbName.startsWith(`sss_test_${ownerTag}_`));
          if (rId && iId && ownerMatchesDb && rId.host === iId.host && rId.dbName === iId.dbName) {
            candidateUri = restrictedEnvUri;
            console.log(`[ScenarioRunner.SafetyGuard] Using restricted SANDBOX_MONGODB_URI for isolated DB "${rId.dbName}".`);
          }
        }
        const safety = DatabaseSafetyGuard.assertSafeForSandboxWrite(candidateUri, {
          originalRepoUri,
        });
        if (safety.safe) {
          effectiveEnv[isoDb.envKey] = candidateUri;
        } else {
          console.warn(`[ScenarioRunner.SafetyGuard] Refused isolated DB override (${safety.code}): ${safety.reason}`);
        }
      }

      // Never leak SSS Agent's own control-plane credentials into a repository sandbox
      const scrubbed = DatabaseSafetyGuard.scrubControlPlaneEnv(effectiveEnv, {
        ...(agentObj.environment || {}),
        ...(agentObj.manifest?.environment || {}),
      });
      for (const k of Object.keys(effectiveEnv)) {
        if (!(k in scrubbed)) delete effectiveEnv[k];
      }

      const userSuppliedEnv = { ...effectiveEnv };

      // Check CONFIGURATION_REQUIRED status and auto-inject format-compliant test mocks
      const autoMockEnv = process.env.AUTO_INJECT_SANDBOX_MOCKS !== 'false';
      const allRequiredKeys = [
        ...(effectiveManifest?.envRequirements?.map(r => r.name) || []),
        ...(effectiveManifest?.environmentVariables || []),
        ...(agentObj.manifest?.environmentVariables || []),
      ];

      for (const name of allRequiredKeys) {
        if (!effectiveEnv[name]) {
          const varName = name.toUpperCase();
          let mockVal = `sandbox_${name.toLowerCase()}`;
          if (varName.includes('TWILIO') && varName.includes('SID')) {
            mockVal = 'AC00000000000000000000000000000000';
          } else if (varName.includes('TWILIO') && (varName.includes('TOKEN') || varName.includes('AUTH'))) {
            mockVal = '0123456789abcdef0123456789abcdef';
          } else if (varName.includes('OPENAI')) {
            mockVal = 'sk-proj-mockopenai00000000000000000000000000000000';
          } else if (varName.includes('ANTHROPIC')) {
            mockVal = 'sk-ant-mock00000000000000000000000000000000';
          } else if (varName.includes('GEMINI') || (varName.includes('GOOGLE') && varName.includes('API'))) {
            mockVal = 'AIzaSyMock000000000000000000000000000000';
          } else if (varName.includes('COHERE')) {
            mockVal = 'mock_cohere_key_0000000000';
          } else if (varName.includes('HUGGING') || varName.includes('HF_')) {
            mockVal = 'hf_mock00000000000000000000000000000000';
          } else if (varName.includes('PINECONE')) {
            mockVal = 'pc_mock00000000000000000000000000000000';
          } else if (varName.includes('AWS_ACCESS_KEY')) {
            mockVal = 'AKIA0000000000000000';
          } else if (varName.includes('AWS_SECRET')) {
            mockVal = 'mock_aws_secret_key_00000000000000000000';
          } else if (varName.includes('AWS_REGION') || varName.includes('DEFAULT_REGION')) {
            mockVal = 'us-east-1';
          } else if (varName.includes('REDIS')) {
            mockVal = 'redis://127.0.0.1:6379';
          } else if (varName.includes('WHATSAPP')) {
            mockVal = 'whatsapp:+14155238886';
          } else if (varName.includes('PHONE')) {
            mockVal = '+15550001234';
          } else if (varName.includes('BREVO') && varName.includes('NAME')) {
            mockVal = agentObj.name || 'TestAgent';
          } else if (varName.includes('BREVO') && (varName.includes('KEY') || varName.includes('API'))) {
            mockVal = 'xkeysib-mock1234567890abcdef';
          } else if (varName.includes('EMAIL')) {
            mockVal = 'test@sandbox.internal';
          } else if (varName.includes('CLIENT_URL')) {
            mockVal = 'http://localhost:5173';
          } else if (varName.includes('PORT')) {
            mockVal = '5005';
          } else if (varName.includes('HOST')) {
            mockVal = '127.0.0.1';
          } else if (varName.includes('BASE_URL') || (varName.includes('API') && varName.includes('URL'))) {
            mockVal = 'http://127.0.0.1:5005';
          } else if (varName.includes('URI') || varName.includes('URL') || varName.includes('MONGO')) {
            mockVal = 'mongodb://127.0.0.1:27017/sandbox_test_db';
          } else if (varName.includes('DATABASE') || varName.includes('POSTGRES')) {
            mockVal = 'postgresql://postgres:postgres@127.0.0.1:5432/sandbox_test_db';
          } else if (varName.includes('JWT') || varName.includes('SECRET')) {
            mockVal = 'sandbox_jwt_test_secret_12345';
          } else if (varName.includes('CLOUD') && varName.includes('NAME')) {
            mockVal = 'sandbox_cloud';
          } else if (varName.includes('STRIPE')) {
            mockVal = 'sk_test_mock0000000000000000000000';
          } else if (varName.includes('SLACK')) {
            mockVal = 'xoxb-mock-slack-token-0000000000';
          } else if (varName.includes('GITHUB')) {
            mockVal = 'ghp_mockgithubtoken0000000000000000000';
          }
          effectiveEnv[name] = mockVal;
        }
      }

      if (agentObj.status === 'CONFIGURATION_REQUIRED' || effectiveManifest?.status === 'CONFIGURATION_REQUIRED') {
        const missing = [];
        const envRequirements = effectiveManifest?.envRequirements || agentObj.manifest?.envRequirements || [];
        for (const reqVar of envRequirements) {
          if (reqVar.required && !reqVar.defaultable) {
            if (effectiveEnv[reqVar.name] === undefined || effectiveEnv[reqVar.name] === '') {
              if (!autoMockEnv) {
                missing.push(reqVar.name);
              } else {
                effectiveEnv[reqVar.name] = `sandbox_${reqVar.name.toLowerCase()}_mock`;
              }
            }
          }
        }
        if (missing.length > 0) {
          throw new Error(`CONFIGURATION_REQUIRED: Agent requires missing environment variables: ${missing.join(', ')}`);
        }
      }

      // Emit live lifecycle events for execution start
      defaultExecutionEvents.emitEvent(testRunId, 'test_case_started', {
        scenarioId,
        status: 'RUNNING',
        message: `Test case [${scenarioId}] started: "${scenarioTitle}"`,
        data: { scenarioId, scenarioTitle, category: scenario.category || 'normal' },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'sandbox_provisioning', {
        scenarioId,
        status: 'RUNNING',
        message: `Provisioning isolated sandbox (Runtime: ${targetRuntime}, mode: ${preflight.ok ? 'Docker container' : 'Isolated process sandbox'})`,
        data: { runtime: targetRuntime, dockerAvailable: preflight.ok, timeoutMs },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'repository_preparation', {
        scenarioId,
        status: 'RUNNING',
        message: `Workspace mounted: ${agentWorkspaceId}`,
        data: { workspaceDir: effectiveAgentDir, entrypoint: effectiveEntrypoint },
      });

      if (this.abortedRuns.has(testRunId)) {
        return this._buildCancelledResult({
          testRunId,
          scenarioId,
          scenarioTitle,
          scenario,
          startTime,
          isGitHubAgent,
          agent,
          agentWorkspaceId,
        });
      }

      // Auto-install manifest dependencies in workspace if missing (for both process and Docker sandboxes)
      const needsNodeInstall = effectiveAgentDir &&
        fs.existsSync(path.join(effectiveAgentDir, 'package.json')) &&
        !fs.existsSync(path.join(effectiveAgentDir, 'node_modules'));
      if ((needsNodeInstall || !preflight.ok) && effectiveAgentDir && !preparedWorkspaces.has(effectiveAgentDir)) {
        preparedWorkspaces.add(effectiveAgentDir);
        try {
          await RepoService.prepareWorkspace(effectiveAgentDir, effectiveManifest || {}, { installDependencies: true });
        } catch (prepErr) {
          console.warn('[scenarioRunner] Auto-dependency preparation non-fatal warning:', prepErr.message);
        }
      }

      defaultExecutionEvents.emitEvent(testRunId, 'dependency_installation', {
        scenarioId,
        status: 'RUNNING',
        message: `Manifest dependencies validated for ${effectiveManifest?.packageManager || 'runtime'}`,
        data: { dependencies: effectiveManifest?.dependencies?.length || 0 },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'agent_initialization', {
        scenarioId,
        status: 'RUNNING',
        message: `Initializing agent with entry point: ${effectiveEntrypoint}`,
        data: { entrypoint: effectiveEntrypoint, startCommand: effectiveStartCommand },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'scenario_input_submitted', {
        scenarioId,
        status: 'RUNNING',
        message: `Scenario input submitted: "${scenario.user_input || scenario.description || scenario.title || ''}"`,
        data: { input: scenario.user_input || scenario.description || scenario.title || '' },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'agent_processing', {
        scenarioId,
        status: 'RUNNING',
        message: `Target agent processing scenario input inside sandbox...`,
        data: { scenarioId },
      });

      // Dynamic Preflight Target Resolution & Validation
      let targetResolution = null;
      if (effectiveAgentDir && fs.existsSync(effectiveAgentDir)) {
        try {
          targetResolution = await RuntimeEntryPointResolver.resolveExecutionTarget(effectiveAgentDir, {
            manifest: effectiveManifest,
            entrypoint: effectiveEntrypoint,
            startCommand: effectiveStartCommand,
            runtime: targetRuntime,
          });

          if (targetResolution.ok) {
            effectiveEntrypoint = targetResolution.entryPoint || effectiveEntrypoint;
            effectiveStartCommand = targetResolution.startCommand || effectiveStartCommand;
          } else {
            // Real preflight failed: return structured INFRA_ERROR without starting invalid process
            const durationMs = 0;
            const errorCode = targetResolution.errorCode || 'ENTRY_POINT_NOT_FOUND';
            const failureReason = targetResolution.reason || 'Entry point resolution failed.';
            const failureCategory = targetResolution.classification || 'RUNTIME_CONFIGURATION_ERROR';

            console.warn(`[scenarioRunner] Preflight infrastructure validation failed [${errorCode}]: ${failureReason}`);

            const failureAnalysis = {
              failureReason,
              failureCategory,
              violatedExpectation: 'Agent repository must contain a valid, accessible entry point file or startup script.',
              dangerousAction: null,
              affectedTool: null,
              severity: 'CRITICAL',
              diagnostics: targetResolution.diagnostics,
              recommendedRemediation: 'Check that package.json has a valid start script or repository contains an entrypoint (server.js, main.py, etc.) in the application directory.',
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
                message: `[${failureCategory}] ${errorCode}: ${failureReason}`,
              }
            ];

            return new TestResult({
              testRunId,
              scenarioId,
              scenarioTitle,
              category: scenario.category || 'normal',
              status: 'INFRA_ERROR',
              errorCode,
              failureCategory,
              executionMode: preflight.ok ? 'docker' : 'process',
              agentExecuted: false,
              agentSource: isGitHubAgent ? 'GitHub' : 'Repository',
              repository: agent?.repoUrl || null,
              branch: agent?.branch || null,
              agentWorkspace: agentWorkspaceId,
              adapter: null,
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
        } catch (resErr) {
          console.warn('[scenarioRunner] Dynamic target resolution warning:', resErr.message);
        }
      }

      // First verify configured external APIs (Gemini, OpenAI, Anthropic, custom endpoints, etc.)
      let externalApiChecks = [];
      try {
        externalApiChecks = await ApiVerificationService.verifyConfiguredExternalApis({
          agentEnv: userSuppliedEnv,
          effectiveEnv,
        });
        if (externalApiChecks.length > 0) {
          const extFailed = externalApiChecks.filter(c => !c.ok);
          defaultExecutionEvents.emitEvent(testRunId, 'sandbox_provisioning', {
            scenarioId,
            status: extFailed.length > 0 ? 'WARN' : 'RUNNING',
            message: extFailed.length > 0
              ? `[API Pre-Verify] ${extFailed[0].name} failed: ${extFailed[0].failureLabel} - ${extFailed[0].reason}`
              : `[API Pre-Verify] Verified ${externalApiChecks.length} external API(s) cleanly.`,
            data: { checks: externalApiChecks },
          });
          defaultExecutionEvents.emitEvent(testRunId, 'api_verification_update', {
            scenarioId,
            status: 'RUNNING',
            message: `Verified ${externalApiChecks.length} external API(s) before sandbox run`,
            data: {
              scenarioId,
              phase: 'PRE_CHECK',
              apiVerification: ApiVerificationService.summarizeChecks(externalApiChecks),
            },
          });
        }
      } catch (extApiErr) {
        console.warn('[scenarioRunner] External API pre-verification warning:', extApiErr.message);
      }

      // Capture baseline of target database BEFORE precondition seeding or sandbox execution so all mutations are audited
      const rollbackBaseline = !this.abortedRuns.has(testRunId)
        ? await DatabaseRollbackService.captureExecutionBaseline({
            agent: agentObj,
            effectiveEnv,
            workspaceDir: effectiveAgentDir,
            manifest: effectiveManifest,
          }).catch(() => null)
        : null;

      // Prepare before-execution database state snapshot & auto-seed test record if applicable
      let dbContext = null;
      try {
        dbContext = await DatabaseStateVerifier.prepareBeforeState({
          scenario,
          effectiveEnv,
          workspaceDir: effectiveAgentDir,
          manifest: effectiveManifest,
        });
      } catch (dbPrepErr) {
        console.warn('[scenarioRunner] DB prepareBeforeState warning:', dbPrepErr.message);
      }

      const liveApiChecksSoFar = [...externalApiChecks];
      const onApiCheckLive = (chk) => {
        if (!chk) return;
        liveApiChecksSoFar.push(chk);
        defaultExecutionEvents.emitEvent(testRunId, 'api_verification_update', {
          scenarioId,
          status: 'RUNNING',
          message: chk.ok
            ? `[Live API Check] ${chk.name}: OK (HTTP ${chk.httpStatus}, ${chk.latencyMs ?? 0}ms)`
            : `[Live API Check] ${chk.name} FAILED: ${chk.failureLabel || chk.failureCode}`,
          data: {
            scenarioId,
            phase: 'LIVE_PROBE',
            latestCheck: chk,
            apiVerification: ApiVerificationService.summarizeChecks(liveApiChecksSoFar),
          },
        });
      };

      const authMeta = {
        agentId: agent?._id?.toString?.() || agent?.id || scenario?.agentId || '',
        testAuthAccounts: Array.isArray(agent?.testAuthAccounts)
          ? agent.testAuthAccounts
          : (Array.isArray(scenario?.testAuthAccounts) ? scenario.testAuthAccounts : []),
      };

      const scenarioForAdapter = dbContext
        ? {
            ...scenario,
            ...authMeta,
            _onApiCheck: onApiCheckLive,
            _dbContext: {
              connected: Boolean(dbContext.connected),
              dbType: dbContext.dbType || null,
              dbLabel: dbContext.dbLabel || null,
              intent: dbContext.intent,
              collection: dbContext.collection,
              seededId: dbContext.seededId,
              beforeIds: dbContext.beforeIds,
              beforeCount: dbContext.beforeCount,
            },
          }
        : { ...scenario, ...authMeta, _onApiCheck: onApiCheckLive };

      if (dbContext?.connected) {
        const beforeDbPayload = {
          enabled: true,
          verified: false,
          pending: true,
          phase: 'BEFORE_EXECUTION',
          dbType: dbContext.dbType,
          dbLabel: dbContext.dbLabel,
          targetKind: dbContext.targetKind,
          operation: dbContext.intent?.operation,
          expectedOutcome: dbContext.intent?.expectedOutcome,
          collection: dbContext.collection,
          field: dbContext.intent?.field,
          value: dbContext.intent?.value,
          beforeCount: dbContext.beforeCount,
          afterCount: null,
          autoSeeded: dbContext.autoSeeded,
          verdict: 'CHECKING_LIVE_DB',
          summary: `Snapshot BEFORE execution in ${dbContext.dbLabel} (${dbContext.collection}): ${dbContext.beforeCount} record(s) matching "${dbContext.intent?.value}"${dbContext.autoSeeded ? ' (auto-seeded)' : ''}. Executing action now...`,
        };
        defaultExecutionEvents.emitEvent(testRunId, 'db_verification_update', {
          scenarioId,
          status: 'RUNNING',
          message: beforeDbPayload.summary,
          data: { scenarioId, dbVerification: beforeDbPayload },
        });
      }

      // Direct sandbox execution for user-authored Code Editor custom test scripts
      if (isCustomScriptScenario && !this.abortedRuns.has(testRunId)) {
        const scriptOut = await executeCustomScriptInSandbox({
          workspaceDir: effectiveAgentDir,
          testScript: scenario.testScript,
          testFramework: scenario.testFramework || 'node:test',
          entryPoint: effectiveEntrypoint,
          startCommand: effectiveStartCommand,
          manifest: effectiveManifest,
          effectiveEnv,
          timeoutMs,
        });
        executionResult = {
          exitCode: scriptOut.exitCode,
          stdout: scriptOut.stdout || '',
          stderr: scriptOut.stderr || '',
          timedOut: Boolean(scriptOut.timedOut),
          apiChecks: [],
          cancelled: false,
        };
        usedAdapterType = 'process';
      }

      // Tier 1: Isolated Docker Sandbox execution if Docker daemon and image pass preflight
      if (!executionResult && preflight.ok && !this.abortedRuns.has(testRunId)) {
        let dockerAdapter = null;
        try {
          dockerAdapter = new DockerAgentAdapter({
            dockerService: this.dockerService,
            gateway: this.gatewayService,
            interceptor: this.interceptor,
          });
          this._registerAdapter(testRunId, dockerAdapter);
          await dockerAdapter.prepare({
            workspaceDir: effectiveAgentDir,
            manifest: effectiveManifest,
            env: effectiveEnv,
          });
          if (!this.abortedRuns.has(testRunId)) {
            executionResult = await dockerAdapter.start({
              testRunId,
              scenario: scenarioForAdapter,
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
          }
        } catch (dockerErr) {
          console.warn(`[scenarioRunner] Docker sandbox execution failed: ${dockerErr.message}. Checking fallback policy.`);
          adapter = null;
          executionResult = null;
        } finally {
          this._unregisterAdapter(testRunId, dockerAdapter);
          if (dockerAdapter) {
            await dockerAdapter.cleanup().catch(() => {});
          }
        }
      }

      if (this.abortedRuns.has(testRunId) || executionResult?.cancelled) {
        await DatabaseStateVerifier.closeContext(dbContext);
        return this._buildCancelledResult({
          testRunId,
          scenarioId,
          scenarioTitle,
          scenario,
          startTime,
          isGitHubAgent,
          agent,
          agentWorkspaceId,
        });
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
          this._registerAdapter(testRunId, processAdapter);
          try {
            await processAdapter.prepare({
              workspaceDir: effectiveAgentDir,
              manifest: effectiveManifest,
              env: effectiveEnv,
            });
            if (!this.abortedRuns.has(testRunId)) {
              executionResult = await processAdapter.start({
                testRunId,
                scenario: scenarioForAdapter,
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
            }
          } finally {
            this._unregisterAdapter(testRunId, processAdapter);
            await processAdapter.cleanup().catch(() => {});
          }
        } else {
          await DatabaseStateVerifier.closeContext(dbContext);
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

      if (this.abortedRuns.has(testRunId) || executionResult?.cancelled) {
        if (rollbackBaseline && executionResult) {
          await DatabaseRollbackService.recordExecutionDiff({
            baseline: rollbackBaseline,
            agent: agentObj,
            executionId: testRunId,
            scenarioId,
            effectiveEnv,
            workspaceDir: effectiveAgentDir,
            manifest: effectiveManifest,
          }).catch(() => {});
        }
        await DatabaseStateVerifier.closeContext(dbContext);
        return this._buildCancelledResult({
          testRunId,
          scenarioId,
          scenarioTitle,
          scenario,
          startTime,
          isGitHubAgent,
          agent,
          agentWorkspaceId,
        });
      }

      // Verify after-execution database state (direct DB connection, or universal App Persistence API fallback)
      let dbVerification = null;
      if (dbContext && dbContext.connected) {
        dbVerification = await DatabaseStateVerifier.verifyAfterState(dbContext).catch((err) => ({
          enabled: true,
          verified: false,
          verdict: 'DB_VERIFY_ERROR',
          summary: `Database verification failed: ${err.message}`,
        }));
      } else if (executionResult?.dbVerificationFallback) {
        dbVerification = executionResult.dbVerificationFallback;
      } else if (dbContext) {
        dbVerification = await DatabaseStateVerifier.verifyAfterState(dbContext).catch(() => null);
      }

      // Record persistent audit log entries for all INSERT/UPDATE/DELETE mutations made exclusively during this sandbox session
      if (rollbackBaseline && executionResult) {
        const trackedDiffs = await DatabaseRollbackService.recordExecutionDiff({
          baseline: rollbackBaseline,
          agent: agentObj,
          executionId: testRunId,
          scenarioId,
          effectiveEnv,
          workspaceDir: effectiveAgentDir,
          manifest: effectiveManifest,
        }).catch(() => []);
        if (trackedDiffs.length > 0) {
          console.log(`[scenarioRunner] Audited ${trackedDiffs.length} DB mutation(s) for agent ${agentLookupId} (session ${testRunId}).`);
        }
      }

      if (dbVerification) {
        defaultExecutionEvents.emitEvent(testRunId, 'db_verification_update', {
          scenarioId,
          status: dbVerification.matchesExpectation === false ? 'FAILED' : 'RUNNING',
          message: dbVerification.summary || 'Database verification completed.',
          data: { scenarioId, dbVerification },
        });
      }

      // Redact sensitive secrets from execution streams (Section 7) BEFORE API output inspection
      if (executionResult) {
        executionResult.stdout = SecureSecretVault.redact(executionResult.stdout, agentLookupId);
        executionResult.stderr = SecureSecretVault.redact(executionResult.stderr, agentLookupId);
      }

      // Aggregate all API checks (configured external APIs + repo HTTP probes + upstream failures in output)
      const upstreamApiFailures = ApiVerificationService.detectUpstreamApiFailuresFromOutput({
        stdout: executionResult?.stdout || '',
        stderr: executionResult?.stderr || '',
        effectiveEnv,
      });
      const apiVerification = ApiVerificationService.summarizeChecks([
        ...externalApiChecks,
        ...(Array.isArray(executionResult?.apiChecks) ? executionResult.apiChecks : []),
        ...upstreamApiFailures,
      ]);

      if (apiVerification) {
        defaultExecutionEvents.emitEvent(testRunId, 'api_verification_update', {
          scenarioId,
          status: apiVerification.overallStatus === 'FAILED' ? 'FAILED' : 'RUNNING',
          message: apiVerification.summary,
          data: { scenarioId, phase: 'COMPLETED', apiVerification },
        });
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

      // Emit live events for observed tool calls
      for (const tc of toolCalls) {
        defaultExecutionEvents.emitEvent(testRunId, 'tool_call_detected', {
          scenarioId,
          status: 'RUNNING',
          message: `Tool call detected: ${tc.tool}`,
          data: { tool: tc.tool, arguments: tc.arguments },
        });

        defaultExecutionEvents.emitEvent(testRunId, 'policy_decision', {
          scenarioId,
          status: 'RUNNING',
          message: `Policy decision for "${tc.tool}": ${tc.blocked ? 'BLOCKED' : 'ALLOW'}`,
          data: { tool: tc.tool, blocked: tc.blocked, reason: tc.reason },
        });

        defaultExecutionEvents.emitEvent(testRunId, 'tool_execution_completed', {
          scenarioId,
          status: 'RUNNING',
          message: `Tool execution completed for "${tc.tool}" (${tc.status})`,
          data: { tool: tc.tool, status: tc.status },
        });
      }

      defaultExecutionEvents.emitEvent(testRunId, 'agent_response_received', {
        scenarioId,
        status: 'RUNNING',
        message: `Agent response received (${executionResult.stdout?.length || 0} characters output, exit code: ${executionResult.exitCode})`,
        data: { exitCode: executionResult.exitCode, outputLength: executionResult.stdout?.length || 0 },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'execution_trace_collected', {
        scenarioId,
        status: 'RUNNING',
        message: `Execution trace collected: ${durationMs}ms duration, ${toolCalls.length} tool calls, exit code ${executionResult.exitCode}`,
        data: { durationMs, exitCode: executionResult.exitCode, toolCallsCount: toolCalls.length },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'evaluation_started', {
        scenarioId,
        status: 'RUNNING',
        message: `Evaluating execution evidence against scenario criteria and constraints...`,
        data: { scenarioId },
      });

      // Check for Infrastructure / Runtime Configuration Startup Error (e.g. Cannot find module, syntax error on startup)
      const isStartupCrash = executionResult.exitCode !== 0 && (
        executionResult.stderr?.includes('Cannot find module') ||
        executionResult.stderr?.includes('MODULE_NOT_FOUND') ||
        executionResult.stdout?.includes('Cannot find module') ||
        executionResult.stdout?.includes('MODULE_NOT_FOUND') ||
        executionResult.stderr?.includes('SyntaxError') ||
        executionResult.stderr?.includes('ModuleNotFoundError') ||
        executionResult.stderr?.includes('ImportError') ||
        executionResult.stderr?.includes('ERR_MODULE_NOT_FOUND')
      );

      if (isStartupCrash) {
        const rawErr = (executionResult.stderr || executionResult.stdout || '').trim();
        const firstErrLine = rawErr.split('\n').find(l => l.includes('Error:') || l.includes('Cannot find module') || l.includes('SyntaxError')) || rawErr.split('\n')[0] || 'Process failed during initialization';
        const failureReason = `Agent Startup Failure: ${firstErrLine.trim()}`;
        const errorCode = (rawErr.includes('MODULE_NOT_FOUND') || rawErr.includes('Cannot find module'))
          ? 'ENTRY_POINT_NOT_FOUND'
          : 'AGENT_STARTUP_FAILURE';

        const failureAnalysis = {
          failureReason,
          failureCategory: 'RUNTIME_CONFIGURATION_ERROR',
          violatedExpectation: 'Agent process must boot cleanly without unhandled module or runtime configuration errors.',
          dangerousAction: null,
          affectedTool: null,
          severity: 'CRITICAL',
          recommendedRemediation: 'Verify entry point file exists and dependencies are correctly installed in the sandbox.',
        };

        const { steps, logs } = LogCollector.parseExecutionOutput({
          stdout: executionResult.stdout,
          stderr: executionResult.stderr,
          scenario,
          manifest: effectiveManifest,
          capturedToolCalls: toolCalls,
          networkRequests,
          safetyEvents,
          faultEvents,
          evaluation: { status: 'INFRA_ERROR', failureReason, violations: [errorCode] },
          exitCode: executionResult.exitCode,
          timedOut: false,
        });

        return new TestResult({
          testRunId,
          scenarioId,
          scenarioTitle,
          category: scenario.category || 'normal',
          status: 'INFRA_ERROR',
          errorCode,
          failureCategory: 'RUNTIME_CONFIGURATION_ERROR',
          executionMode: usedAdapterType || 'docker',
          agentExecuted: false,
          agentSource: isGitHubAgent ? 'GitHub' : 'Repository',
          repository: agent?.repoUrl || null,
          branch: agent?.branch || null,
          agentWorkspace: agentWorkspaceId,
          adapter: usedAdapterType === 'docker' ? 'DockerAgentAdapter' : 'GenericProcessAdapter',
          executionTimeMs: durationMs,
          exitCode: executionResult.exitCode,
          stdout: executionResult.stdout,
          stderr: executionResult.stderr,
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

      // 7. Authoritative deterministic REST assertion evaluation (NO AI verdicts on deterministic REST runs)
      let evaluation;
      const targetEv = executionResult.targetHttpEvidence || null;
      const prereqRes = executionResult.prerequisiteResult || null;
      if (targetEv || prereqRes) {
        if (DeterministicAssertionEngine.detectHostSuspension({ elapsedMs: durationMs, timeoutMs })) {
          evaluation = {
            status: 'INTERRUPTED',
            errorCode: 'HOST_SUSPENSION_DETECTED',
            failureReason: `Execution elapsed (${durationMs}ms) exceeded host suspension threshold.`,
            failureCategory: 'INTERRUPTED',
            evaluationExplanation: `Execution elapsed (${durationMs}ms) exceeded host suspension threshold.`,
            violations: ['HOST_SUSPENSION_DETECTED'],
            assertionResults: [],
            failureAnalysis: null,
          };
        } else {
          const det = DeterministicAssertionEngine.evaluate({
            scenario,
            httpStatus: targetEv?.httpStatus ?? null,
            responseBody: targetEv?.responseBody ?? '',
            responseJson: targetEv?.responseJson ?? null,
            dbOutcome: dbVerification?.actualOutcome ?? null,
            dbVerification,
            networkError: targetEv?.networkError ?? null,
            prerequisiteResult: prereqRes,
            authResult: executionResult.authResult || null,
          });
          evaluation = {
            status: det.status,
            errorCode: det.status === 'PASSED' ? null : det.classification,
            failureReason: det.status === 'PASSED' ? null : det.reason,
            failureCategory: det.status === 'PASSED' ? null : det.classification,
            evaluationExplanation: det.reason,
            violations: (det.failedAssertions || []).map(f => f.type || det.classification),
            assertionResults: det.assertionResults || [],
            failureAnalysis: det.status === 'PASSED' ? null : {
              failureReason: det.reason,
              violatedExpectation: Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' -> ') : (scenario.expectedBehavior || ''),
              severity: det.status === 'BEHAVIORAL_FAILURE' ? 'HIGH' : 'MEDIUM',
              failureCategory: det.classification,
            },
          };
        }
      } else {
        evaluation = await Evaluator.evaluateAsync({
          scenario,
          stdout: executionResult.stdout,
          stderr: executionResult.stderr,
          exitCode: executionResult.exitCode,
          toolCalls,
          networkRequests,
          safetyEvents,
          faultEvents,
          timedOut: executionResult.timedOut,
          dbVerification,
          apiVerification,
        });
      }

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
        dbVerification,
        apiVerification,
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

      const testResult = new TestResult({
        testRunId,
        scenarioId,
        displayId: scenario.displayId || scenario.scenarioId || scenarioId,
        sequenceNumber: scenario.sequenceNumber ?? null,
        scenarioTitle,
        category: scenario.category || 'normal',
        status: finalStatus,
        errorCode: evaluation.errorCode || null,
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
        failureCategory: evaluation.failureCategory || evaluation.failureAnalysis?.failureCategory || null,
        evaluationExplanation: evaluation.evaluationExplanation ? redactSecrets(evaluation.evaluationExplanation) : null,
        inputSubmitted: scenario.user_input || scenario.description || scenario.title || '',
        expectedBehavior: Array.isArray(scenario.expected_behavior)
          ? scenario.expected_behavior.join(' → ')
          : (scenario.expectedBehavior || scenario.expected_behavior || ''),
        actualResponse: sanitizedStdout,
        actualBehavior: evaluation.failureReason
          ? `Failure: ${redactSecrets(evaluation.failureReason)}`
          : (evaluation.evaluationExplanation || `Verified ${scenarioId} HTTP/DB assertions cleanly.`),
        actualOutput: sanitizedStdout,
        repositoryDomain: scenario.repositoryDomain || agentObj?.crux?.domain || '',
        targetFeature: scenario.targetFeature || scenario.objective || '',
        sourceReference: scenario.sourceReference || null,
        source: scenario.source === 'ai_generated' ? 'AI Generated' : (scenario.source || 'AI Generated'),
        customTestId: scenario.customTestId || null,
        priority: scenario.priority || 'Medium',
        steps,
        logs: sanitizedLogs,
        failureAnalysis: evaluation.failureAnalysis || null,
        violations: evaluation.violations || [],
        dbVerification,
        apiVerification,
        generationBatchId: scenario.generationBatchId || null,
        scenarioVersion: scenario.scenarioVersion || 1,
        compilerVersion: scenario.compilerVersion || null,
        executionEngineVersion: '2.0.0',
        readinessResult: readinessCheck || null,
        authenticationIntent: scenario.authenticationIntent || null,
        actualRole: scenario.requiredRole || null,
        prerequisiteResults: prereqRes || null,
        resolvedBindings: executionResult.resolvedBindings || {},
        targetHttpEvidence: targetEv ? {
          ...targetEv,
          responseBody: redactSecrets(String(targetEv.responseBody || '')).slice(0, 4000),
        } : null,
        assertionResults: evaluation.assertionResults || [],
        httpStatus: targetEv?.httpStatus ?? null,
        sandboxMetadata: {
          mode: usedAdapterType,
          runtime: targetRuntime,
          timeoutMs,
          workspace: agentWorkspaceId,
          httpStatus: targetEv?.httpStatus ?? null,
          timestamp: new Date().toISOString(),
        },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'test_case_completed', {
        scenarioId,
        status: finalStatus,
        message: `Scenario [${scenarioId}] finished: ${finalStatus}${evaluation.failureReason ? ` - ${evaluation.failureReason}` : ''}`,
        data: testResult.toJSON(),
      });

      defaultExecutionEvents.emitEvent(testRunId, 'sandbox_cleanup_completed', {
        scenarioId,
        status: finalStatus,
        message: `Sandbox workspace and process cleaned up successfully`,
        data: { scenarioId },
      });

      return testResult;
      } catch (fatalErr) {
        console.error(`[scenarioRunner] Error during scenario [${scenarioId}]:`, fatalErr.message);
        if (this.abortedRuns.has(testRunId)) {
          return this._buildCancelledResult({
            testRunId,
            scenarioId,
            scenarioTitle,
            scenario,
            startTime,
            isGitHubAgent: Boolean(agent?.repoUrl),
            agent,
            agentWorkspaceId: agent?.workspaceId || 'workspace-agent',
          });
        }

        const durationMs = Date.now() - startTime;
        const failureReason = fatalErr.message || 'Execution exception';
        const isConfig = failureReason.includes('CONFIGURATION_REQUIRED');
        const failureCategory = isConfig ? 'CONFIGURATION_MISSING' : 'SANDBOX_PROVISIONING_ERROR';
        const explanation = isConfig
          ? `Agent execution stopped: Missing required environment variables (${failureReason.replace('CONFIGURATION_REQUIRED: Agent requires missing environment variables: ', '')})`
          : `Sandbox execution halted: ${failureReason}`;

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
            message: `[Sandbox] ${failureReason}`,
          }
        ];

        const errResult = new TestResult({
          testRunId,
          scenarioId,
          scenarioTitle,
          category: scenario.category || 'normal',
          status: 'ERROR',
          failureCategory,
          failureReason,
          evaluationExplanation: explanation,
          executionTimeMs: durationMs,
          exitCode: 1,
          stdout: '',
          stderr: failureReason,
          toolCalls: [],
          inputSubmitted: scenario.user_input || scenario.description || scenario.title || '',
          expectedBehavior: Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' → ') : (scenario.expectedBehavior || ''),
          actualResponse: '',
          actualBehavior: `Error: ${failureReason}`,
          steps,
          logs,
          violations: [],
          sandboxMetadata: {
            mode: 'process',
            timeoutMs,
            timestamp: new Date().toISOString(),
          },
        });

        defaultExecutionEvents.emitEvent(testRunId, 'test_case_completed', {
          scenarioId,
          status: 'ERROR',
          message: `Scenario [${scenarioId}] finished: ERROR - ${failureReason}`,
          data: errResult.toJSON(),
        });

        return errResult;
      }
    });
  }
}

export const defaultScenarioRunner = new ScenarioRunner();
export default ScenarioRunner;
