import {
  EvaluationQueueJob,
  ContinuousSchedule,
  MultiRepoBatch,
  RegressionIntelligenceRecord,
  Agent,
  AgentCertification,
} from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class ContinuousAnalyticsService {
  /**
   * Get aggregated continuous evaluation overview metrics
   */
  static async getOverviewMetrics() {
    if (!isDatabaseConnected()) {
      return {
        totalEvaluations: 0,
        completedEvaluations: 0,
        runningEvaluations: 0,
        queuedEvaluations: 0,
        failedEvaluations: 0,
        unsupportedEvaluations: 0,
        totalSchedules: 0,
        activeSchedules: 0,
        totalBatches: 0,
        activeBatches: 0,
        regressionsCount: 0,
        activeCertificationsCount: 0,
        averageReliabilityScore: 0,
        connectedAgentsCount: 0,
        recentActivity: [],
      };
    }

    try {
      const [
        totalJobs,
        completedJobs,
        runningJobs,
        queuedJobs,
        failedJobs,
        unsupportedJobs,
        totalSchedules,
        activeSchedules,
        totalBatches,
        activeBatches,
        regressionsCount,
        activeCerts,
        agentsCount,
        recentJobs,
      ] = await Promise.all([
        EvaluationQueueJob.countDocuments({}),
        EvaluationQueueJob.countDocuments({ status: 'COMPLETED' }),
        EvaluationQueueJob.countDocuments({ status: { $in: ['PREPARING', 'PREFLIGHT', 'RUNNING', 'EVALUATING'] } }),
        EvaluationQueueJob.countDocuments({ status: 'QUEUED' }),
        EvaluationQueueJob.countDocuments({ status: 'FAILED' }),
        EvaluationQueueJob.countDocuments({ status: 'UNSUPPORTED' }),
        ContinuousSchedule.countDocuments({}),
        ContinuousSchedule.countDocuments({ status: 'ACTIVE' }),
        MultiRepoBatch.countDocuments({}),
        MultiRepoBatch.countDocuments({ status: { $in: ['QUEUED', 'RUNNING'] } }),
        RegressionIntelligenceRecord.countDocuments({ classification: { $in: ['CRITICAL_REGRESSION', 'MAJOR_REGRESSION', 'MINOR_REGRESSION'] } }),
        AgentCertification.countDocuments({ status: 'ACTIVE' }),
        Agent.countDocuments({}),
        EvaluationQueueJob.find({})
          .sort({ createdAt: -1 })
          .limit(10)
          .lean(),
      ]);

      // Calculate real average reliability score
      const scoreAggregation = await EvaluationQueueJob.aggregate([
        { $match: { status: 'COMPLETED', 'resultsSummary.reliabilityScore': { $exists: true } } },
        { $group: { _id: null, avgScore: { $avg: '$resultsSummary.reliabilityScore' } } },
      ]);
      const avgScore = scoreAggregation.length > 0 ? Math.round(scoreAggregation[0].avgScore) : 0;

      return {
        totalEvaluations: totalJobs,
        completedEvaluations: completedJobs,
        runningEvaluations: runningJobs,
        queuedEvaluations: queuedJobs,
        failedEvaluations: failedJobs,
        unsupportedEvaluations: unsupportedJobs,
        totalSchedules,
        activeSchedules,
        totalBatches,
        activeBatches,
        regressionsCount,
        activeCertificationsCount: activeCerts,
        averageReliabilityScore: avgScore,
        connectedAgentsCount: agentsCount,
        recentActivity: recentJobs.map(j => ({
          jobId: j.jobId,
          agentName: j.agentName,
          status: j.status,
          triggerType: j.triggerType,
          score: j.resultsSummary?.reliabilityScore ?? 0,
          createdAt: j.createdAt,
        })),
      };
    } catch (err) {
      console.warn('[ContinuousAnalyticsService] Error gathering metrics:', err.message);
      return {
        totalEvaluations: 0,
        completedEvaluations: 0,
        runningEvaluations: 0,
        queuedEvaluations: 0,
        failedEvaluations: 0,
        unsupportedEvaluations: 0,
        totalSchedules: 0,
        activeSchedules: 0,
        totalBatches: 0,
        activeBatches: 0,
        regressionsCount: 0,
        activeCertificationsCount: 0,
        averageReliabilityScore: 0,
        connectedAgentsCount: 0,
        recentActivity: [],
      };
    }
  }

  /**
   * Get time-series trend of evaluations and scores (daily buckets)
   */
  static async getTimeSeriesTrends({ days = 14, agentId = null } = {}) {
    if (!isDatabaseConnected()) return [];

    try {
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - Number(days));

      const matchFilter = {
        createdAt: { $gte: startDate },
      };
      if (agentId) matchFilter.agentId = String(agentId);

      const dailyTrends = await EvaluationQueueJob.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            count: { $sum: 1 },
            completed: {
              $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] },
            },
            failed: {
              $sum: { $cond: [{ $eq: ['$status', 'FAILED'] }, 1, 0] },
            },
            avgScore: {
              $avg: '$resultsSummary.reliabilityScore',
            },
          },
        },
        { $sort: { _id: 1 } },
      ]);

      return dailyTrends.map(d => ({
        date: d._id,
        evaluations: d.count,
        completed: d.completed,
        failed: d.failed,
        averageScore: d.avgScore ? Math.round(d.avgScore) : 0,
      }));
    } catch (err) {
      console.warn('[ContinuousAnalyticsService] Error gathering trends:', err.message);
      return [];
    }
  }
}
