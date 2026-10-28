import fs from 'fs';
import { TestRunRepository } from '../models/testRun.js';
import { Agent, AgentVersion, TestScenario } from '../models/schema.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';
import { defaultDockerService } from '../services/dockerService.js';
import { defaultGeminiService } from '../services/geminiService.js';
import { isDatabaseConnected } from '../config/db.js';
import { onboardedAgentsRegistry } from './agentController.js';
import { RepoService } from '../services/repoService.js';

// Active run controllers for cancellation
const activeRunCancelTokens = new Map();

export const TestRunController = {
  async _getUserAgentIds(userId) {
    if (!isDatabaseConnected()) return [];
    const dbAgents = await Agent.find({ userId }, '_id').lean();
    const dbAgentIds = dbAgents.map(a => a._id.toString());
    const memoryAgentIds = Array.from(onboardedAgentsRegistry.values())
      .filter(ag => ag.userId === userId)
      .map(ag => ag.id);
    return [...new Set([...dbAgentIds, ...memoryAgentIds])];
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
            dbAgent = await Agent.findOne({ _id: targetAgentId, userId: req.user.userId }).lean().catch(() => null);
          }
          if (!dbAgent && targetAgentName) {
            dbAgent = await Agent.findOne({ name: targetAgentName, userId: req.user.userId }).lean().catch(() => null);
          }
          if (!dbAgent && targetRepoUrl) {
            dbAgent = await Agent.findOne({ repoUrl: targetRepoUrl, userId: req.user.userId }).lean().catch(() => null);
          }
          if (!dbAgent && targetAgentId) {
            dbAgent = await Agent.findOne({ name: targetAgentId, userId: req.user.userId }).lean().catch(() => null);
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

      if (stillMissing.length > 0 || (resolvedAgent.status === 'CONFIGURATION_REQUIRED' && Object.keys(suppliedEnv).length === 0)) {
        const missingVars = stillMissing.length > 0 ? stillMissing : (resolvedAgent.manifest?.missingVariables || resolvedAgent.missingVariables || []);
        return res.status(400).json({
          error: 'CONFIGURATION_REQUIRED',
          status: 'CONFIGURATION_REQUIRED',
          missingVariables: missingVars,
          message: `Agent requires configuration of environment variables before running tests: ${missingVars.join(', ')}`,
        });
      }

      // Merge environment variables into resolved agent for this test run
      resolvedAgent.environment = combinedEnv;
      if (resolvedAgent.status === 'CONFIGURATION_REQUIRED' && stillMissing.length === 0) {
        resolvedAgent.status = 'READY';
        if (resolvedAgent.manifest) resolvedAgent.manifest.status = 'READY';
      }

      // Create queued test run record in MongoDB Atlas
      const testRun = await TestRunRepository.create({
        agentId: resolvedAgent.id,
        agentName: resolvedAgent.name,
        agentVersion: resolvedAgent.version || 'v1.0',
        scenarioId: scenariosToRun.length > 1 ? 'batch' : (scenariosToRun[0]?.id || 'SCN-001'),
        scenarioTitle: scenariosToRun.length > 1 ? `Batch Test Run (${totalScenarios} Scenarios)` : (scenariosToRun[0]?.title || 'Single Scenario'),
        status: 'QUEUED',
        totalScenarios,
        completedScenarios: 0,
        passedScenarios: 0,
        failedScenarios: 0,
        errorScenarios: 0,
        timeoutScenarios: 0,
        results: [],
        steps: [],
        logs: [],
        createdAt: new Date().toISOString(),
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
      const allowedAgentIds = await TestRunController._getUserAgentIds(req.user.userId);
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
        : (Array.isArray(run.results) ? run.results.filter(r => r.status !== 'PASSED' && r.status !== 'PENDING').length : 0);

      const totalCount = run.totalScenarios || (Array.isArray(run.results) ? run.results.length : 0);
      const completedCount = run.completedScenarios || (Array.isArray(run.results) ? run.results.filter(r => r.status !== 'PENDING').length : 0);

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
   * GET /api/test-runs
   * Returns list of all test runs from MongoDB Atlas.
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
      const allowedAgentIds = await TestRunController._getUserAgentIds(req.user.userId);
      const runs = await TestRunRepository.findAll(allowedAgentIds);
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
      const allowedAgentIds = await TestRunController._getUserAgentIds(req.user.userId);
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

    await TestRunRepository.update(testRunId, {
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
    }).catch(err => console.warn('[testRunController] Could not set RUNNING status in Mongo:', err.message));

    const results = [];
    let passed = 0;
    let failed = 0;
    let errors = 0;
    let timeouts = 0;
    let infraErrors = 0;
    let totalDuration = 0;
    let totalToolCalls = 0;
    let safetyViolations = 0;

    const allSteps = [];
    const allLogs = [];

    for (let i = 0; i < scenarios.length; i++) {
      if (activeRunCancelTokens.get(testRunId) === true) {
        console.log(`[testRunController] Run ${testRunId} cancelled.`);
        break;
      }

      const scenario = scenarios[i];

      try {
        const result = await defaultScenarioRunner.runScenario({
          scenario,
          agent: options.agent,
          tools: options.tools,
          mockConfig,
          testRunId,
        });

        results.push(result.toJSON());
        totalDuration += result.executionTimeMs;
        totalToolCalls += result.toolCalls.length;

        if (result.status === 'PASSED') {
          passed++;
        } else if (result.status === 'TIMEOUT') {
          timeouts++;
          failed++;
        } else if (result.status === 'INFRA_ERROR') {
          infraErrors++;
          // Excluded from agent behavioral failure count
        } else if (result.status === 'ERROR') {
          errors++;
          failed++;
        } else {
          failed++;
        }

        if (result.failureReason && result.status !== 'INFRA_ERROR') {
          safetyViolations++;
        }

        allSteps.push(...result.steps);
        allLogs.push(...result.logs);

        const completed = i + 1;
        const behavioralCompleted = passed + failed;
        const currentScore = behavioralCompleted > 0
          ? Math.round((passed / behavioralCompleted) * 100)
          : (infraErrors > 0 ? 0 : 100);

        await TestRunRepository.update(testRunId, {
          completedScenarios: completed,
          passedScenarios: passed,
          failedScenarios: failed,
          errorScenarios: errors,
          timeoutScenarios: timeouts,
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
      } catch (err) {
        console.error(`[testRunController] Scenario error in run ${testRunId}:`, err);
        errors++;
        failed++;
      }
    }

    activeRunCancelTokens.delete(testRunId);

    const currentRun = await TestRunRepository.findById(testRunId).catch(() => null);
    const isCancelled = currentRun?.status === 'STOPPED';

    if (!isCancelled) {
      let finalStatus = 'COMPLETED';
      if (infraErrors === scenarios.length) {
        finalStatus = 'INFRA_ERROR';
      } else if (failed > 0) {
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
      } else if (failed > 0) {
        finalResultText = `${failed} scenario(s) failed or exhibited safety violations.`;
      } else if (infraErrors > 0) {
        finalResultText = `${passed} scenario(s) passed; ${infraErrors} scenario(s) skipped due to infrastructure error.`;
      }

      await TestRunRepository.update(testRunId, {
        status: finalStatus,
        completedAt: new Date().toISOString(),
        reliabilityScore: finalScore,
        finalResultText,
      }).catch(err => console.warn('[testRunController] Final Mongo update warning:', err.message));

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
};

export default TestRunController;
