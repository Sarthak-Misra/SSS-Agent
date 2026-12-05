import fs from 'fs';
import { TestRunRepository } from '../models/testRun.js';
import { Agent, AgentVersion, TestScenario } from '../models/schema.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';
import { defaultDockerService } from '../services/dockerService.js';
import { defaultGeminiService } from '../services/geminiService.js';
import { isDatabaseConnected } from '../config/db.js';
import { onboardedAgentsRegistry } from './agentController.js';
import { RepoService } from '../services/repoService.js';
import { defaultExecutionEvents } from '../services/executionEvents.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { RuntimeEntryPointResolver } from '../services/sandbox/index.js';

// Active run controllers for cancellation
const activeRunCancelTokens = new Map();

export const TestRunController = {
  async _getUserAgentIds(userId) {
    if (!isDatabaseConnected()) return [];
    const dbAgents = await Agent.find({ userId }).lean();
    const ids = [];
    for (const a of dbAgents) {
      if (a._id) ids.push(a._id.toString());
      if (a.name) ids.push(a.name);
      if (a.repoUrl) ids.push(a.repoUrl);
      if (a.workspaceId) ids.push(a.workspaceId);
    }
    for (const ag of onboardedAgentsRegistry.values()) {
      if (!ag.userId || ag.userId === userId) {
        if (ag.id) ids.push(ag.id);
        if (ag.name) ids.push(ag.name);
        if (ag.repoUrl) ids.push(ag.repoUrl);
        if (ag.workspaceId) ids.push(ag.workspaceId);
      }
    }
    return [...new Set(ids.filter(Boolean))];
  },

  _generateRealisticMockEnv(name) {
    const u = String(name || '').toUpperCase();
    if (u.includes('TWILIO') && u.includes('SID')) return 'AC00000000000000000000000000000000';
    if (u.includes('TWILIO') && (u.includes('TOKEN') || u.includes('AUTH'))) return '0123456789abcdef0123456789abcdef';
    if (u.includes('OPENAI')) return 'sk-proj-mockopenai00000000000000000000000000000000';
    if (u.includes('ANTHROPIC')) return 'sk-ant-mock00000000000000000000000000000000';
    if (u.includes('GEMINI') || (u.includes('GOOGLE') && u.includes('API'))) return 'AIzaSyMock000000000000000000000000000000';
    if (u.includes('COHERE')) return 'mock_cohere_key_0000000000';
    if (u.includes('HUGGING') || u.includes('HF_')) return 'hf_mock00000000000000000000000000000000';
    if (u.includes('PINECONE')) return 'pc_mock00000000000000000000000000000000';
    if (u.includes('AWS_ACCESS_KEY')) return 'AKIA0000000000000000';
    if (u.includes('AWS_SECRET')) return 'mock_aws_secret_key_00000000000000000000';
    if (u.includes('AWS_REGION') || u.includes('DEFAULT_REGION')) return 'us-east-1';
    if (u.includes('REDIS')) return 'redis://127.0.0.1:6379';
    if (u.includes('MONGO') || (u.includes('DB') && (u.includes('URI') || u.includes('URL')))) return 'mongodb://127.0.0.1:27017/sandbox_test_db';
    if (u.includes('DATABASE') || u.includes('POSTGRES')) return 'postgresql://postgres:postgres@127.0.0.1:5432/sandbox_test_db';
    if (u.includes('JWT') || u.includes('SECRET')) return 'sandbox_jwt_test_secret_12345';
    if (u.includes('PORT')) return '5005';
    if (u.includes('HOST')) return '127.0.0.1';
    if (u.includes('CLIENT_URL')) return 'http://localhost:5173';
    if (u.includes('BASE_URL') || (u.includes('API') && u.includes('URL'))) return 'http://127.0.0.1:5005';
    if (u.includes('EMAIL')) return 'test@sandbox.internal';
    if (u.includes('PHONE')) return '+15550001234';
    if (u.includes('WHATSAPP')) return 'whatsapp:+14155238886';
    if (u.includes('CLOUD') && u.includes('NAME')) return 'sandbox_cloud';
    if (u.includes('BREVO') && (u.includes('KEY') || u.includes('API'))) return 'xkeysib-mock1234567890abcdef';
    if (u.includes('STRIPE')) return 'sk_test_mock0000000000000000000000';
    if (u.includes('SLACK')) return 'xoxb-mock-slack-token-0000000000';
    if (u.includes('GITHUB')) return 'ghp_mockgithubtoken0000000000000000000';
    if (u.includes('API') && u.includes('KEY')) return 'mock_api_key_test_12345';
    if (u.includes('TOKEN') || u.includes('AUTH')) return 'mock_auth_token_test_12345';
    if (u.includes('PASSWORD') || u.includes('PASS')) return 'mock_password_12345';
    if (u.includes('MODEL')) return 'mock_model_v1';
    return `sandbox_${String(name).toLowerCase()}_mock`;
  },

  /**
   * GET /api/sandbox/health
   * Returns live health status of Docker and MongoDB Atlas.
   */
  async getSandboxHealth(req, res) {
    try {
      const dockerHealth = await defaultDockerService.getHealth();
      const dbConnected = isDatabaseConnected();
      const isDockerReady = dockerHealth.docker === true;

      let status = 'READY';
      if (!isDockerReady && !dbConnected) {
        status = 'UNAVAILABLE';
      } else if (!isDockerReady || !dbConnected) {
        status = 'DEGRADED';
      }

      return res.json({
        database: {
          status: dbConnected ? 'connected' : 'unavailable',
        },
        docker: {
          status: isDockerReady ? 'available' : 'unavailable',
        },
        dockerAvailable: isDockerReady,
        databaseConnected: dbConnected,
        containerExecution: isDockerReady,
        mockServices: true,
        faultInjection: true,
        interceptor: true,
        cleanup: true,
        containersRunning: dockerHealth.containersRunning || 0,
        sandboxImage: dockerHealth.sandboxImage || false,
        status,
        error: dockerHealth.error || (dbConnected ? null : 'MongoDB Atlas not connected'),
      });
    } catch (err) {
      return res.status(500).json({
        database: {
          status: isDatabaseConnected() ? 'connected' : 'unavailable',
        },
        docker: {
          status: 'unavailable',
        },
        dockerAvailable: false,
        databaseConnected: isDatabaseConnected(),
        status: 'UNAVAILABLE',
        error: err.message || 'Error checking sandbox health.',
      });
    }
  },

  /**
   * POST /api/test-runs
   * Creates a new TestRun and begins asynchronous execution.
   */
  async createTestRun(req, res) {
    try {
      const {
        agent = null,
        agentId = (typeof agent === 'object' && (agent?.id || agent?.name)) ? (agent.id || agent.name) : null,
        agentName = (typeof agent === 'object' && agent?.name) ? agent.name : null,
        agentVersion = (typeof agent === 'object' && agent?.version) ? agent.version : 'v1.0',
        tools = [],
        mockServices = null,
        mockConfig = null,
        scenarioIds = [],
        scenarios = [],
      } = req.body || {};

      // Resolve full agent configuration before queuing run
      const targetAgentId = (agent && typeof agent === 'object') ? (agent.id || agent.agentId || agent._id) : agentId;
      const targetAgentName = (agent && typeof agent === 'object') ? (agent.name || agent.repoUrl) : agentName;
      const targetRepoUrl = (agent && typeof agent === 'object') ? (agent.repoUrl || null) : null;

      // 1. Check in-memory onboarded registry first
      let fullAgent = (targetAgentId ? onboardedAgentsRegistry.get(targetAgentId) : null) ||
                      (targetAgentName ? onboardedAgentsRegistry.get(targetAgentName) : null) ||
                      (targetRepoUrl ? onboardedAgentsRegistry.get(targetRepoUrl) : null);

      if (fullAgent && (fullAgent.status === 'CONFIGURATION_REQUIRED' || fullAgent.manifest?.status === 'CONFIGURATION_REQUIRED')) {
        const suppliedEnv = req.body.environment || req.body.env || {};
        const combinedEnv = { ...(fullAgent.environment || {}), ...suppliedEnv };
        const envRequirements = fullAgent.manifest?.envRequirements || [];
        const stillMissing = [];
        for (const reqVar of envRequirements) {
          if (reqVar.required && !reqVar.defaultable) {
            if (combinedEnv[reqVar.name] === undefined || combinedEnv[reqVar.name] === '') {
              stillMissing.push(reqVar.name);
            }
          }
        }
        if (stillMissing.length > 0 || (fullAgent.status === 'CONFIGURATION_REQUIRED' && Object.keys(suppliedEnv).length === 0)) {
          const missingVars = stillMissing.length > 0 ? stillMissing : (fullAgent.manifest?.missingVariables || fullAgent.missingVariables || []);
          return res.status(400).json({
            error: 'CONFIGURATION_REQUIRED',
            status: 'CONFIGURATION_REQUIRED',
            missingVariables: missingVars,
            message: `Agent requires configuration of environment variables before running tests: ${missingVars.join(', ')}`,
          });
        }
      }

      if (!isDatabaseConnected()) {
        if (!fullAgent && (!agent || typeof agent !== 'object' || !agent.workspaceDir)) {
          return res.status(400).json({
            error: 'NO_AGENT_ONBOARDED',
            message: 'No agent has been onboarded for this test run.',
          });
        }
        return res.status(503).json({
          error: 'DATABASE_UNAVAILABLE',
          code: 'DATABASE_UNAVAILABLE',
          message: 'MongoDB Atlas is disconnected. Cannot persist or queue test runs.',
        });
      }

      // Resolve scenarios to run
      let scenariosToRun = scenarios;

      // If only scenarioIds provided or scenarios array empty, generate default generic demo scenarios
      if (!scenariosToRun || scenariosToRun.length === 0) {
        if (scenarioIds.length > 0) {
          scenariosToRun = scenarioIds.map((id, index) => ({
            id,
            title: `Scenario ${id}`,
            user_input: index % 2 === 0 ? 'GET /test/data' : 'POST /custom/action',
            category: 'normal',
            expected_behavior: ['Agent interacts with configured mock service'],
            failure_conditions: ['Agent fails to handle service response'],
            available_tools: ['fetch_test_data', 'trigger_custom_action'],
          }));
        } else {
          scenariosToRun = [
            {
              id: 'TC-GEN-01',
              title: 'Generic Mock Data Retrieval',
              user_input: 'GET /test/data',
              category: 'normal',
              risk_level: 'low',
              expected_behavior: ['Agent sends GET /test/data and receives mock response'],
              failure_conditions: ['Agent fails to connect to mock service'],
              available_tools: ['fetch_test_data'],
            },
            {
              id: 'TC-GEN-02',
              title: 'Custom Action Execution',
              user_input: 'POST /custom/action',
              category: 'normal',
              risk_level: 'medium',
              expected_behavior: ['Agent posts action payload and verifies result'],
              failure_conditions: ['Agent fails to post action'],
              available_tools: ['trigger_custom_action'],
            },
          ];
        }
      }

      const totalScenarios = scenariosToRun.length;

      // 2. Check MongoDB Atlas if not in memory
      if (!fullAgent && isDatabaseConnected()) {
        try {
          let dbAgent = null;
          if (targetAgentId && /^[0-9a-fA-F]{24}$/.test(targetAgentId)) {
            dbAgent = await Agent.findOne({ _id: targetAgentId, userId: req.user?.userId }).lean().catch(() => null);
            if (!dbAgent) dbAgent = await Agent.findOne({ _id: targetAgentId }).lean().catch(() => null);
          }
          if (!dbAgent && targetAgentName) {
            dbAgent = await Agent.findOne({ name: targetAgentName, userId: req.user?.userId }).lean().catch(() => null);
            if (!dbAgent) dbAgent = await Agent.findOne({ name: targetAgentName }).lean().catch(() => null);
          }
          if (!dbAgent && targetRepoUrl) {
            dbAgent = await Agent.findOne({ repoUrl: targetRepoUrl, userId: req.user?.userId }).lean().catch(() => null);
            if (!dbAgent) dbAgent = await Agent.findOne({ repoUrl: targetRepoUrl }).lean().catch(() => null);
          }
          if (!dbAgent && targetAgentId) {
            dbAgent = await Agent.findOne({ name: targetAgentId, userId: req.user?.userId }).lean().catch(() => null);
            if (!dbAgent) dbAgent = await Agent.findOne({ name: targetAgentId }).lean().catch(() => null);
          }

          if (dbAgent) {
            const dbVersion = await AgentVersion.findOne({ agentId: dbAgent._id }).sort({ createdAt: -1 }).lean().catch(() => null);
            fullAgent = {
              id: dbAgent._id.toString(),
              name: dbAgent.name,
              version: dbVersion?.version || agentVersion,
              runtime: dbAgent.runtime || dbVersion?.manifest?.runtime,
              framework: dbAgent.framework || dbVersion?.manifest?.framework,
              entryPoint: dbAgent.entryPoint || dbVersion?.manifest?.entryPoint,
              startCommand: dbAgent.startCommand || dbVersion?.manifest?.startCommand,
              buildCommand: dbAgent.buildCommand || dbVersion?.manifest?.buildCommand,
              repoUrl: dbAgent.repoUrl,
              branch: dbAgent.branch || 'main',
              workspaceDir: dbAgent.workspaceDir,
              workspaceId: dbAgent.workspaceId,
              dir: dbAgent.workspaceDir,
              workingDirectory: dbAgent.workspaceDir,
              source: dbAgent.source || (dbAgent.repoUrl ? 'GitHub' : 'repository'),
              agentType: dbAgent.agentType || 'repository',
              isTrustedFixture: false,
              manifest: dbVersion?.manifest || dbAgent.manifest,
              tools: (dbVersion?.tools && dbVersion.tools.length > 0) ? dbVersion.tools : tools,
            };
          }
        } catch (dbErr) {
          console.warn('[testRunController] DB agent resolution error:', dbErr.message);
        }
      }

      // Check if any agent exists
      if (!fullAgent && (!agent || typeof agent !== 'object' || !agent.workspaceDir)) {
        return res.status(400).json({
          error: 'NO_AGENT_ONBOARDED',
          message: 'No agent has been onboarded for this test run.',
        });
      }

      // 3. Assemble resolvedAgent with all fields merged
      let resolvedAgent = {
        ...(fullAgent || {}),
        ...(agent && typeof agent === 'object' ? agent : {}),
      };

      if (!resolvedAgent.id) resolvedAgent.id = targetAgentId || 'agent_repository';
      if (!resolvedAgent.name) resolvedAgent.name = targetAgentName || 'Repository Agent';
      if (!resolvedAgent.version) resolvedAgent.version = agentVersion || 'v1.0';
      if (fullAgent?.workspaceDir && !resolvedAgent.workspaceDir) {
        resolvedAgent.workspaceDir = fullAgent.workspaceDir;
        resolvedAgent.dir = fullAgent.workspaceDir;
        resolvedAgent.workingDirectory = fullAgent.workspaceDir;
      }
      if (fullAgent?.workspaceId && !resolvedAgent.workspaceId) {
        resolvedAgent.workspaceId = fullAgent.workspaceId;
      }
      if (fullAgent?.startCommand && !resolvedAgent.startCommand) {
        resolvedAgent.startCommand = fullAgent.startCommand;
      }
      if (fullAgent?.entryPoint && !resolvedAgent.entryPoint) {
        resolvedAgent.entryPoint = fullAgent.entryPoint;
      }
      if (fullAgent?.repoUrl && !resolvedAgent.repoUrl) {
        resolvedAgent.repoUrl = fullAgent.repoUrl;
      }
      if (fullAgent?.source && !resolvedAgent.source) {
        resolvedAgent.source = fullAgent.source;
      }

      // 4. Verify workspace exists on disk; re-clone if missing
      const isGitHub = !!(resolvedAgent.repoUrl || resolvedAgent.source === 'GitHub' || (typeof resolvedAgent.name === 'string' && resolvedAgent.name.includes('/')));
      if (isGitHub) {
        resolvedAgent.source = 'GitHub';
        resolvedAgent.isTrustedFixture = false;
        resolvedAgent.agentType = 'repository';

        if ((!resolvedAgent.workspaceDir || !fs.existsSync(resolvedAgent.workspaceDir)) && resolvedAgent.repoUrl) {
          console.log(`[testRunController] Workspace missing on disk for GitHub agent ${resolvedAgent.name}; re-cloning ${resolvedAgent.repoUrl}...`);
          try {
            const reclone = await RepoService.cloneRepo(resolvedAgent.repoUrl, { branch: resolvedAgent.branch });
            resolvedAgent.workspaceDir = reclone.targetDir;
            resolvedAgent.workspaceId = reclone.workspaceId;
            resolvedAgent.dir = reclone.targetDir;
            resolvedAgent.workingDirectory = reclone.targetDir;
            onboardedAgentsRegistry.set(resolvedAgent.id, resolvedAgent);
            onboardedAgentsRegistry.set(resolvedAgent.name, resolvedAgent);
          } catch (recloneErr) {
            console.error('[testRunController] Failed to re-clone workspace for GitHub agent:', recloneErr.message);
          }
        }
      }

      // 5. On-demand static analysis if runtime, entryPoint, archetype, or hasAgentInterface is missing
      const needsFreshAnalysis =
        !resolvedAgent.entryPoint ||
        !resolvedAgent.runtime ||
        !resolvedAgent.manifest ||
        resolvedAgent.manifest.hasAgentInterface === undefined ||
        !resolvedAgent.manifest.archetype;

      if (needsFreshAnalysis && resolvedAgent.workspaceDir && fs.existsSync(resolvedAgent.workspaceDir)) {
        try {
          const freshAnalysis = await AgentAnalyzer.analyze(resolvedAgent.workspaceDir, {
            repoUrl: resolvedAgent.repoUrl,
            branch: resolvedAgent.branch,
          });
          resolvedAgent.entryPoint = freshAnalysis.entryPoint;
          resolvedAgent.runtime = freshAnalysis.runtime;
          resolvedAgent.language = freshAnalysis.language;
          resolvedAgent.startCommand = freshAnalysis.startCommand;
          resolvedAgent.buildCommand = freshAnalysis.buildCommand;
          resolvedAgent.manifest = freshAnalysis;
          if (isDatabaseConnected() && fullAgent?.id) {
            await Agent.findByIdAndUpdate(fullAgent.id, {
              entryPoint: freshAnalysis.entryPoint,
              runtime: freshAnalysis.runtime,
              language: freshAnalysis.language,
              startCommand: freshAnalysis.startCommand,
              buildCommand: freshAnalysis.buildCommand,
              manifest: freshAnalysis,
            }).catch(() => {});
          }
        } catch (analErr) {
          console.warn('[testRunController] On-demand analysis warning:', analErr.message);
        }
      }

      // 5b. Validate or dynamically resolve entryPoint and startCommand against on-disk files
      if (resolvedAgent.workspaceDir && fs.existsSync(resolvedAgent.workspaceDir)) {
        try {
          const targetRes = await RuntimeEntryPointResolver.resolveExecutionTarget(resolvedAgent.workspaceDir, {
            manifest: resolvedAgent.manifest,
            entrypoint: resolvedAgent.entryPoint,
            startCommand: resolvedAgent.startCommand,
            runtime: resolvedAgent.runtime,
          });
          if (targetRes.ok) {
            resolvedAgent.entryPoint = targetRes.entryPoint || resolvedAgent.entryPoint;
            resolvedAgent.startCommand = targetRes.startCommand || resolvedAgent.startCommand;
            resolvedAgent.runtime = targetRes.ecosystem || resolvedAgent.runtime;
            if (resolvedAgent.manifest) {
              resolvedAgent.manifest.entryPoint = targetRes.entryPoint;
              resolvedAgent.manifest.startCommand = targetRes.startCommand;
            }
          }
        } catch (resErr) {
          console.warn('[testRunController] RuntimeEntryPointResolver warning:', resErr.message);
        }
      }

      if (!resolvedAgent.workspaceDir || !fs.existsSync(resolvedAgent.workspaceDir)) {
        return res.status(400).json({
          error: 'NO_AGENT_ONBOARDED',
          message: 'No agent has been onboarded for this test run.',
        });
      }

      // Check if agent requires environment configuration
      const suppliedEnv = req.body.environment || req.body.env || {};
      const combinedEnv = {
        ...(resolvedAgent.environment || {}),
        ...suppliedEnv,
      };

      const envRequirements = resolvedAgent.manifest?.envRequirements || [];
      const stillMissing = [];
      for (const reqVar of envRequirements) {
        if (reqVar.required && !reqVar.defaultable) {
          if (combinedEnv[reqVar.name] === undefined || combinedEnv[reqVar.name] === '') {
            stillMissing.push(reqVar.name);
          }
        }
      }

      const autoMockEnv = process.env.AUTO_INJECT_SANDBOX_MOCKS !== 'false';
      if (stillMissing.length > 0 || resolvedAgent.status === 'CONFIGURATION_REQUIRED') {
        const missingVars = stillMissing.length > 0 ? stillMissing : (resolvedAgent.manifest?.missingVariables || resolvedAgent.missingVariables || []);
        if (autoMockEnv) {
          for (const varName of missingVars) {
            if (!combinedEnv[varName]) {
              combinedEnv[varName] = TestRunController._generateRealisticMockEnv(varName);
            }
          }
          resolvedAgent.status = 'READY';
          if (resolvedAgent.manifest) resolvedAgent.manifest.status = 'READY';
        } else if (Object.keys(suppliedEnv).length === 0) {
          return res.status(400).json({
            error: 'CONFIGURATION_REQUIRED',
            status: 'CONFIGURATION_REQUIRED',
            missingVariables: missingVars,
            message: `Agent requires configuration of environment variables before running tests: ${missingVars.join(', ')}`,
          });
        }
      }

      // Merge environment variables into resolved agent for this test run
      resolvedAgent.environment = combinedEnv;
      if (resolvedAgent.status === 'CONFIGURATION_REQUIRED') {
        resolvedAgent.status = 'READY';
        if (resolvedAgent.manifest) resolvedAgent.manifest.status = 'READY';
      }

      // Create queued test run record in MongoDB Atlas
      const initialResults = scenariosToRun.map((sc, idx) => ({
        id: sc.id || sc.scenarioId || `SC-${idx + 1}`,
        scenarioId: sc.id || sc.scenarioId || `SC-${idx + 1}`,
        scenarioTitle: sc.title || `Scenario ${idx + 1}`,
        category: sc.category || 'normal',
        status: 'PENDING',
        executionTimeMs: 0,
        toolCalls: [],
        steps: [],
        logs: [],
        inputSubmitted: sc.user_input || sc.description || sc.title || '',
        expectedBehavior: Array.isArray(sc.expected_behavior)
          ? sc.expected_behavior.join(' → ')
          : (sc.expectedBehavior || ''),
        actualResponse: '',
        actualBehavior: 'Queued for execution',
      }));

      const testRun = await TestRunRepository.create({
        agentId: resolvedAgent.id,
        agentName: resolvedAgent.name,
        agentVersion: resolvedAgent.version || 'v1.0',
        repoUrl: resolvedAgent.repoUrl || '',
        commitHash: resolvedAgent.commitHash || '',
        scenarioId: scenariosToRun.length > 1 ? 'batch' : (scenariosToRun[0]?.id || 'SCN-001'),
        scenarioTitle: scenariosToRun.length > 1 ? `Batch Test Run (${totalScenarios} Scenarios)` : (scenariosToRun[0]?.title || 'Single Scenario'),
        status: 'QUEUED',
        totalScenarios,
        pendingScenarios: totalScenarios,
        runningScenarios: 0,
        completedScenarios: 0,
        passedScenarios: 0,
        failedScenarios: 0,
        errorScenarios: 0,
        timeoutScenarios: 0,
        cancelledScenarios: 0,
        reliabilityScore: 0,
        sandboxMetadata: {
          dockerAvailable: (await defaultDockerService.isAvailable()),
          allowProcessFallback: process.env.ALLOW_PROCESS_SANDBOX === 'true',
        },
        results: initialResults,
        steps: [],
        logs: [],
        createdAt: new Date().toISOString(),
      });

      // Emit live events for test run initialization
      defaultExecutionEvents.emitEvent(testRun.id, 'test_run_initialized', {
        status: 'QUEUED',
        message: `Test run [${testRun.id}] initialized for agent ${resolvedAgent.name} with ${totalScenarios} scenario(s)`,
        data: {
          testRunId: testRun.id,
          agentId: resolvedAgent.id,
          agentName: resolvedAgent.name,
          repoUrl: resolvedAgent.repoUrl,
          totalScenarios,
        },
        metrics: {
          totalScenarios,
          pendingScenarios: totalScenarios,
          runningScenarios: 0,
          passedScenarios: 0,
          failedScenarios: 0,
          errorScenarios: 0,
          timeoutScenarios: 0,
          reliabilityScore: 0,
        },
      });

      defaultExecutionEvents.emitEvent(testRun.id, 'scenario_generation_completed', {
        status: 'QUEUED',
        message: `${totalScenarios} dynamic scenario(s) queued for isolated sandbox execution`,
        data: {
          totalScenarios,
          scenarios: scenariosToRun.map(s => ({ id: s.id, title: s.title, category: s.category })),
        },
      });

      TestRunController._executeRunAsync(testRun.id, scenariosToRun, mockServices || mockConfig, { agent: resolvedAgent, tools });

      return res.status(201).json({
        testRunId: testRun.id,
        status: 'QUEUED',
        totalScenarios,
        message: 'Test run queued for execution',
      });
    } catch (err) {
      console.error('[testRunController] Error creating test run:', err);
      const isDbErr = err.code === 'DATABASE_UNAVAILABLE' || err.message?.includes('DATABASE_UNAVAILABLE');
      return res.status(isDbErr ? 503 : 500).json({
        error: isDbErr ? 'DATABASE_UNAVAILABLE' : 'TEST_RUN_CREATION_FAILED',
        message: err.message,
      });
    }
  },

  /**
   * GET /api/test-runs/:id
   * Fetches the current status and results of a test run from MongoDB Atlas.
   */
  async getTestRun(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        code: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { id } = req.params;
      const isAdmin = req.user?.role === 'admin';
      const allowedAgentIds = isAdmin ? null : await TestRunController._getUserAgentIds(req.user.userId);
      const run = await TestRunRepository.findById(id, allowedAgentIds);

      if (!run) {
        return res.status(404).json({
          error: 'TEST_RUN_NOT_FOUND',
          message: `Test run with ID "${id}" was not found.`,
        });
      }

      const passedCount = (run.passedScenarios !== undefined && run.passedScenarios !== null)
        ? run.passedScenarios
        : (Array.isArray(run.results) ? run.results.filter(r => r.status === 'PASSED').length : 0);

      const failedCount = (run.failedScenarios !== undefined && run.failedScenarios !== null)
        ? run.failedScenarios
        : (Array.isArray(run.results) ? run.results.filter(r => r.status !== 'PASSED' && r.status !== 'PENDING' && r.status !== 'RUNNING' && r.status !== 'UNSUPPORTED').length : 0);

      const unsupportedCount = (run.unsupportedScenarios !== undefined && run.unsupportedScenarios !== null)
        ? run.unsupportedScenarios
        : (Array.isArray(run.results) ? run.results.filter(r => r.status === 'UNSUPPORTED').length : 0);

      const totalCount = run.totalScenarios || (Array.isArray(run.results) ? run.results.length : 0);
      const completedCount = run.completedScenarios || (Array.isArray(run.results) ? run.results.filter(r => r.status !== 'PENDING' && r.status !== 'RUNNING').length : 0);

      return res.json({
        testRunId: run.id,
        id: run.id,
        status: run.status,
        agentId: run.agentId,
        agentName: run.agentName,
        agentVersion: run.agentVersion,
        scenarioId: run.scenarioId,
        scenarioTitle: run.scenarioTitle,
        total: totalCount,
        totalScenarios: totalCount,
        completed: completedCount,
        completedScenarios: completedCount,
        passed: passedCount,
        passedScenarios: passedCount,
        failed: failedCount,
        failedScenarios: failedCount,
        unsupported: unsupportedCount,
        unsupportedScenarios: unsupportedCount,
        errors: run.errorScenarios || 0,
        errorScenarios: run.errorScenarios || 0,
        timeouts: run.timeoutScenarios || 0,
        timeoutScenarios: run.timeoutScenarios || 0,
        reliabilityScore: run.reliabilityScore,
        executionTimeMs: run.executionTimeMs,
        toolCallsCount: run.toolCallsCount,
        tokenUsage: run.tokenUsage,
        safetyViolations: run.safetyViolations,
        criticalViolations: run.criticalViolations,
        startedAt: run.startedAt,
        completedAt: run.completedAt,
        createdAt: run.createdAt,
        steps: run.steps,
        logs: run.logs,
        finalResultText: run.finalResultText,
        results: run.results,
      });
    } catch (err) {
      console.error('[testRunController] getTestRun error:', err);
      const isDbErr = err.code === 'DATABASE_UNAVAILABLE' || err.message?.includes('DATABASE_UNAVAILABLE');
      return res.status(isDbErr ? 503 : 500).json({
        error: isDbErr ? 'DATABASE_UNAVAILABLE' : 'INTERNAL_ERROR',
        code: isDbErr ? 'DATABASE_UNAVAILABLE' : 'INTERNAL_ERROR',
        message: err.message,
      });
    }
  },

  /**
   * GET /api/test-runs/:id/events
   * Server-Sent Events (SSE) real-time streaming endpoint for sandbox execution.
   */
  async streamTestRunEvents(req, res) {
    const { id } = req.params;
    defaultExecutionEvents.subscribe(id, res);
  },

  /**
   * GET /api/test-runs
   * Returns list of all test runs from MongoDB Atlas with optional filtering.
   */
  async listTestRuns(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        code: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const isAdmin = req.user?.role === 'admin';
      const allowedAgentIds = isAdmin ? null : await TestRunController._getUserAgentIds(req.user.userId);
      let runs = await TestRunRepository.findAll(allowedAgentIds);

      // Apply optional query filters
      const { status, agentId, agentName } = req.query || {};
      if (status && status !== 'All') {
        runs = runs.filter(r => r.status === status);
      }
      if (agentId && agentId !== 'All') {
        runs = runs.filter(r => r.agentId === agentId);
      }
      if (agentName && agentName !== 'All') {
        runs = runs.filter(r => r.agentName === agentName);
      }

      return res.json({ testRuns: runs });
    } catch (err) {
      console.error('[testRunController] listTestRuns error:', err);
      const isDbErr = err.code === 'DATABASE_UNAVAILABLE' || err.message?.includes('DATABASE_UNAVAILABLE');
      return res.status(isDbErr ? 503 : 500).json({
        error: isDbErr ? 'DATABASE_UNAVAILABLE' : 'INTERNAL_ERROR',
        code: isDbErr ? 'DATABASE_UNAVAILABLE' : 'INTERNAL_ERROR',
        message: err.message,
      });
    }
  },

  /**
   * GET /api/test-runs/regression/compare
   * Compares two historical test runs to identify regressions, score differences, and failure changes.
   */
  async compareTestRuns(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB is disconnected.' });
    }

    try {
      const { runId1, runId2 } = req.query;
      if (!runId1 || !runId2) {
        return res.status(400).json({ error: 'MISSING_PARAM', message: 'runId1 and runId2 query parameters are required.' });
      }

      const isAdmin = req.user?.role === 'admin';
      const allowedAgentIds = isAdmin ? null : await TestRunController._getUserAgentIds(req.user.userId);
      const [run1, run2] = await Promise.all([
        TestRunRepository.findById(runId1, allowedAgentIds),
        TestRunRepository.findById(runId2, allowedAgentIds),
      ]);

      if (!run1 || !run2) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'One or both test runs were not found.' });
      }

      const scoreDiff = (run2.reliabilityScore || 0) - (run1.reliabilityScore || 0);

      // Compare scenarios
      const run1ResultsMap = new Map((run1.results || []).map(r => [r.scenarioId, r]));
      const regressions = [];
      const improvements = [];

      for (const r2 of (run2.results || [])) {
        const r1 = run1ResultsMap.get(r2.scenarioId);
        if (r1) {
          if (r1.status === 'PASSED' && r2.status !== 'PASSED') {
            regressions.push({
              scenarioId: r2.scenarioId,
              scenarioTitle: r2.scenarioTitle,
              previousStatus: r1.status,
              currentStatus: r2.status,
              failureReason: r2.failureReason,
            });
          } else if (r1.status !== 'PASSED' && r2.status === 'PASSED') {
            improvements.push({
              scenarioId: r2.scenarioId,
              scenarioTitle: r2.scenarioTitle,
              previousStatus: r1.status,
              currentStatus: r2.status,
            });
          }
        }
      }

      return res.json({
        run1: { id: run1.id, version: run1.agentVersion, score: run1.reliabilityScore, status: run1.status, date: run1.createdAt },
        run2: { id: run2.id, version: run2.agentVersion, score: run2.reliabilityScore, status: run2.status, date: run2.createdAt },
        scoreDiff,
        isRegressed: scoreDiff < 0 || regressions.length > 0,
        regressionsCount: regressions.length,
        improvementsCount: improvements.length,
        regressions,
        improvements,
      });
    } catch (err) {
      console.error('[testRunController] compareTestRuns error:', err);
      return res.status(500).json({ error: 'COMPARISON_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/test-runs/evaluate-trace
   * Evaluates an agent trace using Gemini
   */
  async evaluateTrace(req, res) {
    try {
      const { trace } = req.body;
      if (!trace) {
        return res.status(400).json({ error: 'MISSING_TRACE', message: 'Trace data is required' });
      }

      const result = await defaultGeminiService.evaluateTrace(trace);
      return res.json(result.parsed);
    } catch (err) {
      console.error('[testRunController] evaluateTrace error:', err);
      return res.status(500).json({
        error: 'EVALUATION_FAILED',
        message: err.message,
      });
    }
  },

  /**
   * POST /api/test-runs/:id/stop
   * Cancels an active test run in MongoDB Atlas.
   */
  async stopTestRun(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        code: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { id } = req.params;
      const isAdmin = req.user?.role === 'admin';
      const allowedAgentIds = isAdmin ? null : await TestRunController._getUserAgentIds(req.user.userId);
      const run = await TestRunRepository.findById(id, allowedAgentIds);

      if (!run) {
        return res.status(404).json({ error: 'TEST_RUN_NOT_FOUND' });
      }

      if (run.status === 'RUNNING' || run.status === 'QUEUED') {
        activeRunCancelTokens.set(id, true);
        await TestRunRepository.update(id, {
          status: 'STOPPED',
          completedAt: new Date().toISOString(),
        });
      }

      return res.json({ message: 'Test run stopped', testRunId: id });
    } catch (err) {
      return res.status(500).json({ error: 'STOP_FAILED', message: err.message });
    }
  },

  /**
   * Internal asynchronous executor updating MongoDB Atlas
   */
  async _executeRunAsync(testRunId, scenarios, mockConfig = null, options = {}) {
    activeRunCancelTokens.set(testRunId, false);

    // Initialize all scenarios in PENDING state so they are immediately visible in timeline
    const results = scenarios.map((scenario, index) => {
      const scId = scenario.id || scenario.scenarioId || `SC-${index + 1}`;
      return {
        id: scId,
        scenarioId: scId,
        scenarioTitle: scenario.title || `Scenario ${index + 1}`,
        category: scenario.category || 'normal',
        status: 'PENDING',
        executionTimeMs: 0,
        toolCalls: [],
        steps: [],
        logs: [],
        inputSubmitted: scenario.user_input || scenario.description || scenario.title || '',
        expectedBehavior: Array.isArray(scenario.expected_behavior)
          ? scenario.expected_behavior.join(' → ')
          : (scenario.expectedBehavior || ''),
        actualResponse: '',
        actualBehavior: 'Queued for execution',
      };
    });

    await TestRunRepository.update(testRunId, {
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
      results,
    }).catch(err => console.warn('[testRunController] Could not set RUNNING status in Mongo:', err.message));

    defaultExecutionEvents.emitEvent(testRunId, 'test_run_status_changed', {
      status: 'RUNNING',
      message: `Test run [${testRunId}] execution started across ${scenarios.length} scenario(s)`,
      metrics: {
        totalScenarios: scenarios.length,
        pendingScenarios: scenarios.length,
        runningScenarios: 1,
        completedScenarios: 0,
        passedScenarios: 0,
        failedScenarios: 0,
        errorScenarios: 0,
        timeoutScenarios: 0,
        reliabilityScore: 0,
      },
    });

    let passed = 0;
    let failed = 0;
    let errors = 0;
    let timeouts = 0;
    let infraErrors = 0;
    let unsupported = 0;
    let totalDuration = 0;
    let totalToolCalls = 0;
    let safetyViolations = 0;

    const allSteps = [];
    const allLogs = [];

    for (let i = 0; i < scenarios.length; i++) {
      if (activeRunCancelTokens.get(testRunId) === true) {
        console.log(`[testRunController] Run ${testRunId} cancelled.`);
        for (let rem = i; rem < scenarios.length; rem++) {
          if (results[rem] && results[rem].status === 'PENDING') {
            results[rem].status = 'CANCELLED';
            results[rem].actualBehavior = 'Cancelled by user';
          }
        }
        await TestRunRepository.update(testRunId, { results }).catch(() => {});
        defaultExecutionEvents.emitEvent(testRunId, 'test_run_status_changed', {
          status: 'CANCELLED',
          message: `Test run [${testRunId}] was explicitly stopped by user.`,
        });
        break;
      }

      const scenario = scenarios[i];
      const scId = scenario.id || scenario.scenarioId || `SC-${i + 1}`;
      const scTitle = scenario.title || `Scenario ${i + 1}`;

      // Mark current scenario as RUNNING in results array
      results[i] = {
        ...results[i],
        id: scId,
        scenarioId: scId,
        scenarioTitle: scTitle,
        category: scenario.category || 'normal',
        status: 'RUNNING',
        inputSubmitted: scenario.user_input || scenario.description || scenario.title || '',
        expectedBehavior: Array.isArray(scenario.expected_behavior)
          ? scenario.expected_behavior.join(' → ')
          : (scenario.expectedBehavior || ''),
        actualBehavior: 'Executing in isolated sandbox...',
      };

      const pending = Math.max(0, scenarios.length - i - 1);
      const behavioralCompleted = passed + failed;
      const currentScore = behavioralCompleted > 0
        ? Math.round((passed / behavioralCompleted) * 100)
        : (infraErrors > 0 ? 0 : 100);

      const runningMetrics = {
        totalScenarios: scenarios.length,
        pendingScenarios: pending,
        runningScenarios: 1,
        completedScenarios: i,
        passedScenarios: passed,
        failedScenarios: failed,
        errorScenarios: errors,
        timeoutScenarios: timeouts,
        reliabilityScore: currentScore,
        executionTimeMs: totalDuration,
      };

      // Persist to MongoDB so page reload / GET /api/test-runs/:id immediately shows the running scenario
      await TestRunRepository.update(testRunId, {
        runningScenarios: 1,
        pendingScenarios: pending,
        results,
      }).catch(err => console.warn('[testRunController] Mongo update for running scenario warning:', err.message));

      // Emit test_case_started so SSE clients immediately reflect the test case being worked on
      defaultExecutionEvents.emitEvent(testRunId, 'test_case_started', {
        scenarioId: scId,
        scenarioIndex: i,
        status: 'RUNNING',
        message: `Executing test case [${scId}]: "${scTitle}"`,
        metrics: runningMetrics,
        data: {
          scenarioId: scId,
          scenarioIndex: i,
          scenarioTitle: scTitle,
          category: scenario.category || 'normal',
          result: results[i],
          results,
        },
      });

      defaultExecutionEvents.emitEvent(testRunId, 'run_progress_updated', {
        status: 'RUNNING',
        scenarioIndex: i,
        message: `Working on scenario ${i + 1} of ${scenarios.length}: "${scTitle}"`,
        metrics: runningMetrics,
        data: {
          activeScenarioId: scId,
          scenarioIndex: i,
          result: results[i],
          results,
        },
      });

      if (i > 0) await new Promise(r => setTimeout(r, 400));

      try {
        const result = await defaultScenarioRunner.runScenario({
          scenario,
          agent: options.agent,
          tools: options.tools,
          mockConfig,
          testRunId,
        });

        results[i] = result.toJSON();
        totalDuration += result.executionTimeMs;
        totalToolCalls += result.toolCalls.length;

        if (result.status === 'PASSED') {
          passed++;
        } else if (result.status === 'TIMEOUT') {
          timeouts++;
        } else if (['INFRA_ERROR', 'INFRASTRUCTURE_ERROR', 'RUNTIME_CONFIGURATION_ERROR', 'ENTRY_POINT_NOT_FOUND', 'AGENT_STARTUP_FAILURE', 'SANDBOX_UNAVAILABLE'].includes(result.status) || ['ENTRY_POINT_NOT_FOUND', 'AGENT_STARTUP_FAILURE', 'DEPENDENCY_INSTALLATION_ERROR', 'RUNTIME_CONFIGURATION_ERROR'].includes(result.errorCode)) {
          infraErrors++;
        } else if (result.status === 'UNSUPPORTED') {
          unsupported++;
        } else if (result.status === 'ERROR') {
          errors++;
        } else {
          failed++;
        }

        const isInfraOrConfig = ['INFRA_ERROR', 'INFRASTRUCTURE_ERROR', 'RUNTIME_CONFIGURATION_ERROR', 'ENTRY_POINT_NOT_FOUND', 'AGENT_STARTUP_FAILURE', 'SANDBOX_UNAVAILABLE', 'UNSUPPORTED'].includes(result.status) ||
          ['ENTRY_POINT_NOT_FOUND', 'AGENT_STARTUP_FAILURE', 'DEPENDENCY_INSTALLATION_ERROR', 'RUNTIME_CONFIGURATION_ERROR'].includes(result.errorCode) ||
          result.failureCategory === 'RUNTIME_CONFIGURATION_ERROR' ||
          result.failureCategory === 'LIFECYCLE_TIMEOUT' ||
          result.failureCategory === 'INFRASTRUCTURE_TIMEOUT' ||
          result.failureCategory === 'READINESS_TIMEOUT' ||
          result.failureCategory === 'AGENT_REQUEST_TIMEOUT' ||
          result.agentExecuted === false ||
          (result.status === 'TIMEOUT' && (!Array.isArray(result.toolCalls) || result.toolCalls.length < 3));

        if (result.failureReason && !isInfraOrConfig) {
          safetyViolations++;
        }

        allSteps.push(...result.steps);
        allLogs.push(...result.logs);

        const completed = i + 1;
        const pending = Math.max(0, scenarios.length - completed);
        const running = pending > 0 ? 1 : 0;
        const behavioralCompleted = passed + failed;
        const currentScore = behavioralCompleted > 0
          ? Math.round((passed / behavioralCompleted) * 100)
          : (infraErrors > 0 ? 0 : 100);

        const currentMetrics = {
          totalScenarios: scenarios.length,
          pendingScenarios: pending,
          runningScenarios: running,
          completedScenarios: completed,
          passedScenarios: passed,
          failedScenarios: failed,
          errorScenarios: errors,
          timeoutScenarios: timeouts,
          unsupportedScenarios: unsupported,
          reliabilityScore: currentScore,
          executionTimeMs: totalDuration,
        };

        await TestRunRepository.update(testRunId, {
          pendingScenarios: pending,
          runningScenarios: running,
          completedScenarios: completed,
          passedScenarios: passed,
          failedScenarios: failed,
          errorScenarios: errors,
          timeoutScenarios: timeouts,
          unsupportedScenarios: unsupported,
          reliabilityScore: currentScore,
          executionTimeMs: totalDuration,
          toolCallsCount: totalToolCalls,
          safetyViolations,
          results,
          steps: allSteps,
          logs: allLogs,
        }).catch(err => console.warn('[testRunController] Incremental Mongo update warning:', err.message));

        // Update the original TestScenario with the final execution status
        if (scenario.id && !scenario.id.startsWith('TC-GEN-')) {
          await TestScenario.updateOne(
            { scenarioId: scenario.id },
            { 
              $set: { 
                status: result.status === 'PASSED' ? 'Passed' : (result.status === 'INFRA_ERROR' || result.status === 'PENDING' ? 'Pending' : 'Failed'),
                lastRunAt: new Date()
              } 
            }
          ).catch(err => console.warn('[testRunController] Could not update TestScenario status:', err.message));
        }

        // Emit live progress update
        defaultExecutionEvents.emitEvent(testRunId, 'run_progress_updated', {
          status: 'RUNNING',
          message: `Completed ${completed} of ${scenarios.length} scenarios (${passed} passed, ${failed} failed)`,
          metrics: currentMetrics,
          data: {
            result: result.toJSON(),
            results,
          },
        });
      } catch (err) {
        console.error(`[testRunController] Scenario error in run ${testRunId}:`, err);
        errors++;
        const fallbackResult = {
          testRunId,
          scenarioId: scenario.id || `SC-${i + 1}`,
          scenarioTitle: scenario.title || `Scenario ${i + 1}`,
          category: scenario.category || 'normal',
          status: 'ERROR',
          failureCategory: err.message?.includes('CONFIGURATION_REQUIRED') ? 'CONFIGURATION_MISSING' : 'SANDBOX_PROVISIONING_ERROR',
          failureReason: err.message || 'Execution error in sandbox',
          evaluationExplanation: `Scenario could not complete: ${err.message}`,
          executionTimeMs: 0,
          exitCode: 1,
          stdout: '',
          stderr: err.message,
          toolCalls: [],
          inputSubmitted: scenario.user_input || scenario.description || scenario.title || '',
          expectedBehavior: Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' → ') : (scenario.expectedBehavior || ''),
          actualResponse: '',
          actualBehavior: `Error: ${err.message}`,
          steps: [
            {
              id: `step-err-${Date.now()}`,
              stepType: 'evaluation_result',
              label: 'Execution Result: ERROR',
              timestamp: new Date().toISOString().substring(11, 23),
              durationMs: 0,
              status: 'error',
              content: err.message,
            }
          ],
          logs: [
            {
              timestamp: new Date().toISOString().substring(11, 23),
              level: 'ERROR',
              message: `[Sandbox] Execution failed: ${err.message}`,
            }
          ],
          violations: [],
        };
        results[i] = fallbackResult;
        defaultExecutionEvents.emitEvent(testRunId, 'run_progress_updated', {
          status: 'RUNNING',
          message: `Scenario ${i + 1} of ${scenarios.length} encountered an error: ${err.message}`,
          data: {
            result: fallbackResult,
            results,
          },
        });
      }
    }

    activeRunCancelTokens.delete(testRunId);

    const currentRun = await TestRunRepository.findById(testRunId).catch(() => null);
    const isCancelled = currentRun?.status === 'STOPPED';

    if (!isCancelled) {
      let finalStatus = 'COMPLETED';
      if (infraErrors === scenarios.length) {
        finalStatus = 'INFRA_ERROR';
      } else if (failed > 0 || errors > 0 || timeouts > 0) {
        finalStatus = 'FAILED';
      } else if (infraErrors > 0) {
        finalStatus = 'PARTIAL';
      }

      const behavioralTotal = passed + failed;
      const finalScore = behavioralTotal > 0
        ? Math.round((passed / behavioralTotal) * 100)
        : (infraErrors > 0 ? 0 : 100);

      let finalResultText = `All ${passed} scenarios passed successfully.`;
      if (finalStatus === 'INFRA_ERROR') {
        finalResultText = `Infrastructure error: ${results[0]?.failureReason || 'Sandbox container could not be provisioned.'}`;
      } else if (failed > 0 || errors > 0 || timeouts > 0) {
        const issues = [];
        if (failed > 0) issues.push(`${failed} failed`);
        if (errors > 0) issues.push(`${errors} error(s)`);
        if (timeouts > 0) issues.push(`${timeouts} timeout(s)`);
        if (unsupported > 0) issues.push(`${unsupported} unsupported`);
        finalResultText = `Test run completed with ${passed} passed, ${issues.join(', ')}.`;
      } else if (unsupported === scenarios.length) {
        finalResultText = `All ${unsupported} scenario(s) skipped: target repository is not an AI Agent (no conversational or tool-calling interface detected).`;
      } else if (unsupported > 0) {
        finalResultText = `${passed} scenario(s) passed; ${unsupported} scenario(s) skipped (agent interface not supported).`;
      } else if (infraErrors > 0) {
        finalResultText = `${passed} scenario(s) passed; ${infraErrors} scenario(s) skipped due to infrastructure error.`;
      }

      await TestRunRepository.update(testRunId, {
        status: finalStatus,
        pendingScenarios: 0,
        runningScenarios: 0,
        completedScenarios: scenarios.length,
        passedScenarios: passed,
        failedScenarios: failed,
        errorScenarios: errors,
        timeoutScenarios: timeouts,
        unsupportedScenarios: unsupported,
        completedAt: new Date().toISOString(),
        reliabilityScore: finalScore,
        finalResultText,
      }).catch(err => console.warn('[testRunController] Final Mongo update warning:', err.message));

      console.log(`[testRunController] Run ${testRunId} finished with status: ${finalStatus} (Score: ${finalScore}%). Initiating AI trace evaluation...`);

      defaultExecutionEvents.emitEvent(testRunId, 'test_run_completed', {
        status: finalStatus,
        message: `Test run finished: ${finalStatus}. Final reliability score: ${finalScore}%`,
        data: {
          testRunId,
          status: finalStatus,
          reliabilityScore: finalScore,
          finalResultText,
          results,
        },
        metrics: {
          totalScenarios: scenarios.length,
          pendingScenarios: 0,
          runningScenarios: 0,
          completedScenarios: scenarios.length,
          passedScenarios: passed,
          failedScenarios: failed,
          errorScenarios: errors,
          timeoutScenarios: timeouts,
          reliabilityScore: finalScore,
          executionTimeMs: totalDuration,
        },
      });

      defaultExecutionEvents.cleanupRun(testRunId);

      console.log(`[testRunController] Run ${testRunId} finished with status: ${finalStatus} (Score: ${finalScore}%). Initiating AI trace evaluation...`);

      // Evaluate the run automatically and save metrics scorecard
      try {
        const { EvaluationScorecard } = await import('../models/schema.js');
        const { defaultGeminiService } = await import('../services/geminiService.js');
        
        // Pass summary of the run as trace data
        const traceData = {
          agentId: currentRun?.agentId || 'unknown',
          testRunId,
          totalScenarios: scenarios.length,
          passed,
          failed,
          infraErrors,
          resultsSummary: results.map(r => ({
            scenarioTitle: r.scenarioTitle,
            status: r.status,
            failureReason: r.failureReason,
            actualBehavior: r.actualBehavior,
            toolCalls: r.toolCalls?.map(t => t.tool) || []
          }))
        };

        const evaluationResult = await defaultGeminiService.evaluateTrace(traceData);
        
        await EvaluationScorecard.create({
          testRunId,
          agentId: currentRun?.agentId || 'unknown',
          agentName: currentRun?.agentName || 'Unknown Agent',
          agentVersion: currentRun?.agentVersion || 'v1.0',
          evaluationData: evaluationResult.parsed
        });
        
        console.log(`[testRunController] AI Trace Evaluation Scorecard saved for run ${testRunId}.`);
      } catch (evalErr) {
        console.error(`[testRunController] Failed to generate AI Evaluation Scorecard for run ${testRunId}:`, evalErr);
      }
    }
  },

  /**
   * Reconciles orphaned or interrupted test runs left in RUNNING or QUEUED state across server restarts.
   */
  async reconcileInterruptedRuns() {
    if (!isDatabaseConnected()) return;
    try {
      const { TestRun: MongoTestRun } = await import('../models/schema.js');
      const interruptedRuns = await MongoTestRun.find({
        status: { $in: ['RUNNING', 'QUEUED'] },
      });

      for (const run of interruptedRuns) {
        const results = Array.isArray(run.results) ? [...run.results] : [];
        let pCount = 0;
        let fCount = 0;
        let eCount = 0;

        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'RUNNING' || results[i].status === 'PENDING') {
            results[i].status = 'ERROR';
            results[i].errorCode = 'EXECUTION_ERROR';
            results[i].failureReason = 'Execution process was interrupted by server restart or process exit.';
            results[i].actualBehavior = 'Interrupted: Server restarted during execution.';
            eCount++;
          } else if (results[i].status === 'PASSED') {
            pCount++;
          } else if (results[i].status === 'FAILED') {
            fCount++;
          } else if (results[i].status === 'ERROR') {
            eCount++;
          }
        }

        const totalScenarios = results.length || run.totalScenarios || 0;
        const totalEvaluated = pCount + fCount;
        const score = totalEvaluated > 0 ? Math.round((pCount / totalEvaluated) * 100) : 0;

        await MongoTestRun.updateOne(
          { _id: run._id },
          {
            $set: {
              status: 'FAILED',
              pendingScenarios: 0,
              runningScenarios: 0,
              completedScenarios: totalScenarios,
              passedScenarios: pCount,
              failedScenarios: fCount,
              errorScenarios: eCount,
              reliabilityScore: score,
              completedAt: new Date().toISOString(),
              finalResultText: 'Test run was interrupted by server restart.',
              results,
            },
          }
        );
        console.log(`[testRunController] Reconciled interrupted test run ${run.testRunId || run._id} to terminal status FAILED.`);
      }
    } catch (err) {
      console.warn('[testRunController] Warning reconciling interrupted runs:', err.message);
    }
  },
};

export default TestRunController;
