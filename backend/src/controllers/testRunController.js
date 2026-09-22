import { TestRunRepository } from '../models/testRun.js';
import { Agent, AgentVersion, TestScenario } from '../models/schema.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';
import { defaultDockerService } from '../services/dockerService.js';
import { isDatabaseConnected } from '../config/db.js';

// Active run controllers for cancellation
const activeRunCancelTokens = new Map();

export const TestRunController = {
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
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        code: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected. Cannot persist or queue test runs.',
      });
    }

    try {
      const {
        agent = null,
        agentId = (typeof agent === 'object' && agent?.name) ? agent.name : 'agent_support_bot',
        agentName = (typeof agent === 'object' && agent?.name) ? agent.name : 'Autonomous Agent',
        agentVersion = (typeof agent === 'object' && agent?.version) ? agent.version : 'v1.0',
        tools = [],
        mockServices = null,
        mockConfig = null,
        scenarioIds = [],
        scenarios = [],
      } = req.body || {};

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

      // Create queued test run record in MongoDB Atlas
      const testRun = await TestRunRepository.create({
        agentId,
        agentName,
        agentVersion,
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

      // Launch background execution without blocking HTTP response
      let resolvedAgent = agent;
      if (!resolvedAgent) {
        let dbAgent = null;
        if (agentId && /^[0-9a-fA-F]{24}$/.test(agentId)) {
          dbAgent = await Agent.findById(agentId).lean().catch(() => null);
        }
        if (!dbAgent && agentId) {
          dbAgent = await Agent.findOne({ name: agentId }).lean().catch(() => null);
        }
        if (dbAgent) {
          const dbVersion = await AgentVersion.findOne({ agentId: dbAgent._id }).sort({ createdAt: -1 }).lean().catch(() => null);
          resolvedAgent = {
            id: dbAgent._id.toString(),
            name: dbAgent.name,
            version: dbVersion?.version || agentVersion,
            runtime: dbAgent.runtime || dbVersion?.manifest?.runtime,
            framework: dbAgent.framework || dbVersion?.manifest?.framework,
            entryPoint: dbAgent.entryPoint || dbVersion?.manifest?.entryPoint,
            repoUrl: dbAgent.repoUrl,
            manifest: dbVersion?.manifest || dbAgent.manifest,
            tools: (dbVersion?.tools && dbVersion.tools.length > 0) ? dbVersion.tools : tools,
          };
        } else {
          resolvedAgent = { id: agentId, name: agentName, version: agentVersion, tools };
        }
      }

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
      const run = await TestRunRepository.findById(id);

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
      const runs = await TestRunRepository.findAll();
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
      const run = await TestRunRepository.findById(id);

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

      console.log(`[testRunController] Run ${testRunId} finished with status: ${finalStatus} (Score: ${finalScore}%)`);
    }
  },
};

export default TestRunController;
