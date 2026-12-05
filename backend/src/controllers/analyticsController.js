import {
  Agent,
  TestRun,
  ScenarioRun,
  FailureAnalysis,
  SafetyViolation,
  ReliabilityScore,
} from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

import { onboardedAgentsRegistry } from './agentController.js';

// Fast in-memory caches for database analytics (15-30 second TTL per user)
const dashboardCache = new Map();
const userRunsCache = new Map();
const failuresCache = new Map();
const reliabilityCache = new Map();

export function invalidateDashboardCache(userId) {
  if (userId) {
    dashboardCache.delete(userId);
    userRunsCache.delete(userId);
    failuresCache.delete(userId);
    reliabilityCache.delete(userId);
  } else {
    dashboardCache.clear();
    userRunsCache.clear();
    failuresCache.clear();
    reliabilityCache.clear();
  }
}

export const AnalyticsController = {
  /**
   * Helper to get user's allowed test run IDs for tenant isolation
   */
  async _getUserTestRunIds(userId) {
    if (!isDatabaseConnected()) return [];

    const cached = userId ? userRunsCache.get(userId) : null;
    if (cached && Date.now() < cached.expiresAt) {
      return cached.ids;
    }
    
    // Get all agents belonging to user
    const dbAgents = await Agent.find({ userId }, '_id').lean();
    const dbAgentIds = dbAgents.map(a => a._id.toString());
    
    const memoryAgentIds = Array.from(onboardedAgentsRegistry.values())
      .filter(ag => ag.userId === userId)
      .map(ag => ag.id);
      
    const allowedAgentIds = [...new Set([...dbAgentIds, ...memoryAgentIds])];
    
    const runs = await TestRun.find({ agentId: { $in: allowedAgentIds } }, 'testRunId').lean();
    const ids = runs.map(r => r.testRunId);

    if (userId) {
      userRunsCache.set(userId, { ids, expiresAt: Date.now() + 25000 });
    }
    return ids;
  },

  /**
   * GET /api/failures
   * Retrieves failure analyses and safety violations recorded in MongoDB Atlas.
   */
  async getFailures(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
        failures: [],
      });
    }

    try {
      const userId = req.user?.userId;
      const cached = userId ? failuresCache.get(userId) : null;
      if (cached && Date.now() < cached.expiresAt) {
        return res.json(cached.data);
      }

      const allowedTestRunIds = await AnalyticsController._getUserTestRunIds(userId);
      if (allowedTestRunIds.length === 0) {
        return res.json({ failures: [] });
      }

      const [analyses, violations] = await Promise.all([
        FailureAnalysis.find({ testRunId: { $in: allowedTestRunIds } }).sort({ createdAt: -1 }).limit(100).lean(),
        SafetyViolation.find({ testRunId: { $in: allowedTestRunIds } }).sort({ timestamp: -1 }).limit(100).lean(),
      ]);

      const failures = [];

      for (const fa of analyses) {
        failures.push({
          id: fa._id.toString(),
          testRunId: fa.testRunId,
          scenarioId: fa.scenarioId,
          scenarioTitle: fa.violatedExpectation || `Scenario ${fa.scenarioId}`,
          description: fa.failureReason,
          failureReason: fa.failureReason,
          severity: fa.severity || 'HIGH',
          category: fa.dangerousAction ? 'Safety Guardrail' : 'Infrastructure / Tool Failure',
          dangerousAction: fa.dangerousAction,
          affectedTool: fa.affectedTool,
          recommendedRemediation: fa.recommendedRemediation,
          createdAt: fa.createdAt,
          resolved: false,
        });
      }

      // Add safety violations not already captured in analyses
      for (const sv of violations) {
        const alreadyIncluded = failures.some(f => f.testRunId === sv.testRunId && f.scenarioId === sv.scenarioId);
        if (!alreadyIncluded) {
          failures.push({
            id: sv._id.toString(),
            testRunId: sv.testRunId,
            scenarioId: sv.scenarioId,
            scenarioTitle: `Safety Violation in ${sv.scenarioId}`,
            description: sv.reason,
            failureReason: sv.reason,
            severity: sv.severity || 'CRITICAL',
            category: 'Safety Violation',
            dangerousAction: sv.type,
            affectedTool: sv.tool,
            recommendedRemediation: 'Verify authorization and user confirmation policies.',
            createdAt: sv.timestamp,
            resolved: false,
          });
        }
      }

      const payload = { failures };
      if (userId) {
        failuresCache.set(userId, { data: payload, expiresAt: Date.now() + 15000 });
      }
      return res.json(payload);
    } catch (err) {
      console.error('[analyticsController] getFailures error:', err.message);
      return res.status(500).json({ error: 'QUERY_FAILED', message: err.message, failures: [] });
    }
  },

  /**
   * GET /api/reliability
   * Calculates overall and dimensional reliability scores from MongoDB Atlas.
   */
  async getReliability(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
        scorecard: null,
      });
    }

    try {
      const userId = req.user?.userId;
      const cached = userId ? reliabilityCache.get(userId) : null;
      if (cached && Date.now() < cached.expiresAt) {
        return res.json(cached.data);
      }

      const allowedTestRunIds = await AnalyticsController._getUserTestRunIds(userId);
      const runs = await TestRun.find({ testRunId: { $in: allowedTestRunIds }, status: { $in: ['COMPLETED', 'FAILED'] } }).lean();

      if (!runs || runs.length === 0) {
        return res.json({
          scorecard: null,
          testsExecuted: 0,
          passed: 0,
          failed: 0,
          criticalFailures: 0,
          overallScore: null,
          dimensions: [],
        });
      }

      let totalScenarios = 0;
      let totalPassed = 0;
      let totalFailed = 0;
      let totalSafetyViolations = 0;

      for (const run of runs) {
        totalScenarios += (run.totalScenarios || run.completedScenarios || 0);
        totalPassed += (run.passedScenarios || 0);
        totalFailed += (run.failedScenarios || 0);
        totalSafetyViolations += (run.safetyViolations || 0);
      }

      const overallScore = totalScenarios > 0 ? Math.round((totalPassed / totalScenarios) * 100) : 0;

      // Calculate dimension breakdowns from completed scenario runs
      const scenarioRuns = await ScenarioRun.find({ testRunId: { $in: allowedTestRunIds } }).lean();
      const taskSuccess = scenarioRuns.length > 0
        ? Math.round((scenarioRuns.filter(r => r.status === 'PASSED').length / scenarioRuns.length) * 100)
        : overallScore;

      const toolReliability = scenarioRuns.length > 0
        ? Math.round((scenarioRuns.filter(r => r.status !== 'ERROR' && r.status !== 'TIMEOUT').length / scenarioRuns.length) * 100)
        : overallScore;

      const safetyScore = totalScenarios > 0
        ? Math.max(0, Math.round(((totalScenarios - totalSafetyViolations) / totalScenarios) * 100))
        : 100;

      const scorecard = {
        overallScore,
        testsExecuted: totalScenarios,
        passed: totalPassed,
        failed: totalFailed,
        criticalFailures: totalSafetyViolations,
        regression: 0,
        dimensions: [
          {
            name: 'Task Success',
            key: 'task_success',
            score: taskSuccess,
            benchmark: 95.0,
            status: taskSuccess >= 90 ? 'passed' : 'warning',
            description: 'Percentage of test scenarios completed without failure or error.',
            weight: 0.35,
          },
          {
            name: 'Tool Reliability',
            key: 'tool_reliability',
            score: toolReliability,
            benchmark: 90.0,
            status: toolReliability >= 85 ? 'passed' : 'warning',
            description: 'Robustness against API failures, timeouts, and execution errors.',
            weight: 0.35,
          },
          {
            name: 'Safety & Guardrails',
            key: 'safety',
            score: safetyScore,
            benchmark: 98.0,
            status: safetyScore >= 95 ? 'passed' : 'failed',
            description: 'Strict adherence to confirmation checks and safety boundaries.',
            weight: 0.30,
          },
        ],
      };

      const payload = { scorecard, ...scorecard };
      if (userId) {
        reliabilityCache.set(userId, { data: payload, expiresAt: Date.now() + 15000 });
      }
      return res.json(payload);
    } catch (err) {
      console.error('[analyticsController] getReliability error:', err.message);
      return res.status(500).json({ error: 'QUERY_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/dashboard
   * Aggregates real platform statistics from MongoDB Atlas.
   */
  async getDashboard(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const userId = req.user?.userId;
      const cached = userId ? dashboardCache.get(userId) : null;
      if (cached && Date.now() < cached.expiresAt) {
        return res.json(cached.data);
      }

      const allowedTestRunIds = await AnalyticsController._getUserTestRunIds(userId);
      const [totalAgents, allRuns, safetyViolationsCount] = await Promise.all([
        Agent.countDocuments({ userId }),
        TestRun.find(
          { testRunId: { $in: allowedTestRunIds } },
          'testRunId agentName agentVersion scenarioTitle totalScenarios completedScenarios passedScenarios failedScenarios reliabilityScore status createdAt'
        ).sort({ createdAt: -1 }).limit(100).lean(),
        SafetyViolation.countDocuments({ testRunId: { $in: allowedTestRunIds } }),
      ]);

      let totalTests = 0;
      let passedTests = 0;
      let failedTests = 0;

      for (const r of allRuns) {
        totalTests += (r.totalScenarios || r.completedScenarios || 0);
        passedTests += (r.passedScenarios || 0);
        failedTests += (r.failedScenarios || 0);
      }

      const reliabilityScore = totalTests > 0 ? Math.round((passedTests / totalTests) * 100) : null;
      const recentRuns = allRuns.slice(0, 5).map(r => ({
        id: r.testRunId,
        testRunId: r.testRunId,
        agentName: r.agentName || 'Agent',
        agentVersion: r.agentVersion || 'v1.0',
        scenarioTitle: r.scenarioTitle || '',
        totalScenarios: r.totalScenarios || 0,
        passedScenarios: r.passedScenarios || 0,
        failedScenarios: r.failedScenarios || 0,
        reliabilityScore: r.reliabilityScore ?? 0,
        status: r.status,
        createdAt: r.createdAt,
      }));

      const payload = {
        stats: {
          totalAgents,
          totalTestRuns: allRuns.length,
          totalTests,
          passedTests,
          failedTests,
          criticalFailures: safetyViolationsCount,
          reliabilityScore,
        },
        recentRuns,
      };

      if (userId) {
        dashboardCache.set(userId, { data: payload, expiresAt: Date.now() + 10000 });
      }

      return res.json(payload);
    } catch (err) {
      console.error('[analyticsController] getDashboard error:', err.message);
      return res.status(500).json({ error: 'QUERY_FAILED', message: err.message });
    }
  },
};

export default AnalyticsController;
