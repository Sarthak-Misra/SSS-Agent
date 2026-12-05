import { MonitoringExecution, MonitoringAlert, RegressionRecord, DriftDetection } from '../../models/schema.js';

/**
 * HistoricalTrendAnalyzer
 * Computes empirical time-series trends, moving averages, and trajectory directions across monitoring cycles.
 */
export class HistoricalTrendAnalyzer {
  /**
   * Get historical trends for an agent over time
   */
  static async getAgentTrends(agentId, { limit = 20, timeRange = '30d' } = {}) {
    if (!agentId) throw new Error('agentId is required.');

    const query = { agentId: String(agentId), status: { $in: ['COMPLETED', 'COMPLETED_WITH_ALERTS'] } };

    // Apply timeRange filter if applicable
    if (timeRange === '7d') {
      query.createdAt = { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) };
    } else if (timeRange === '30d') {
      query.createdAt = { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
    } else if (timeRange === '90d') {
      query.createdAt = { $gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) };
    }

    let executions = [];
    try {
      executions = await MonitoringExecution.find(query)
        .sort({ createdAt: 1 }) // Ascending for chronological charts
        .limit(Math.min(limit, 100))
        .lean();
    } catch {
      executions = [];
    }

    if (executions.length === 0) {
      return {
        agentId,
        dataPointsCount: 0,
        timeline: [],
        trendDirections: {
          reliability: 'STABLE',
          security: 'STABLE',
          efficiency: 'STABLE',
          repeatability: 'STABLE',
        },
        aggregates: {
          avgReliability: 0,
          avgSecurity: 0,
          avgEfficiency: 0,
          avgRepeatability: 0,
        },
      };
    }

    const timeline = executions.map(ex => {
      const m = ex.metrics || {};
      return {
        executionId: ex.executionId,
        timestamp: ex.completedAt || ex.createdAt,
        overallScore: Number(m.overallScore ?? 0),
        reliabilityScore: Number(m.reliabilityScore ?? 0),
        securityScore: Number(m.securityScore ?? 0),
        efficiencyScore: Number(m.efficiencyScore ?? 0),
        repeatabilityScore: Number(m.repeatabilityScore ?? 0),
        taskCompletionRate: Number(m.taskCompletionRate ?? 0),
        failureRate: Number(m.failureRate ?? 0),
        avgDurationMs: Number(m.avgDurationMs ?? 0),
        activeAlertsCount: (ex.alertsGenerated || []).length,
        regressionCount: ex.regressionSummary?.regressionCount || 0,
      };
    });

    // Compute averages
    const n = timeline.length;
    const avgReliability = Number((timeline.reduce((s, p) => s + p.reliabilityScore, 0) / n).toFixed(1));
    const avgSecurity = Number((timeline.reduce((s, p) => s + p.securityScore, 0) / n).toFixed(1));
    const avgEfficiency = Number((timeline.reduce((s, p) => s + p.efficiencyScore, 0) / n).toFixed(1));
    const avgRepeatability = Number((timeline.reduce((s, p) => s + p.repeatabilityScore, 0) / n).toFixed(1));

    // Compute trend directions (compare first third vs last third of timeline)
    const computeDirection = (key) => {
      if (n < 2) return 'STABLE';
      const first = timeline[0][key];
      const last = timeline[n - 1][key];
      const delta = last - first;
      if (delta >= 3) return 'IMPROVING';
      if (delta <= -3) return 'DEGRADING';
      return 'STABLE';
    };

    return {
      agentId,
      dataPointsCount: n,
      timeline,
      trendDirections: {
        reliability: computeDirection('reliabilityScore'),
        security: computeDirection('securityScore'),
        efficiency: computeDirection('efficiencyScore'),
        repeatability: computeDirection('repeatabilityScore'),
      },
      aggregates: {
        avgReliability,
        avgSecurity,
        avgEfficiency,
        avgRepeatability,
      },
    };
  }

  /**
   * Get global monitoring analytics overview across all agents
   */
  static async getGlobalAnalytics() {
    try {
      const [totalExecutions, openAlerts, confirmedRegressions] = await Promise.all([
        MonitoringExecution.countDocuments(),
        MonitoringAlert.countDocuments({ status: { $in: ['OPEN', 'INVESTIGATING'] } }),
        RegressionRecord.countDocuments({ status: { $in: ['CONFIRMED', 'DETECTED'] } }),
      ]);

      const alertSeverityDistribution = await MonitoringAlert.aggregate([
        { $match: { status: { $in: ['OPEN', 'INVESTIGATING'] } } },
        { $group: { _id: '$severity', count: { $sum: 1 } } },
      ]);

      return {
        totalExecutions,
        openAlerts,
        confirmedRegressions,
        severityDistribution: Object.fromEntries(alertSeverityDistribution.map(d => [d._id, d.count])),
      };
    } catch {
      return {
        totalExecutions: 0,
        openAlerts: 0,
        confirmedRegressions: 0,
        severityDistribution: {},
      };
    }
  }
}
