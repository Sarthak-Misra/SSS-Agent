import { EvaluationQueueJob, TestRun, Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class CrossRepoBenchmarkService {
  /**
   * Compare multiple repositories based on their latest evaluations
   */
  static async compareRepositories(agentIds = [], suiteId = 'SUITE_CORE_RELIABILITY_V1') {
    if (!Array.isArray(agentIds) || agentIds.length < 2) {
      throw new Error('At least two repositories/agents are required for comparison.');
    }

    const comparisons = [];
    const limitations = [];

    for (const agentId of agentIds) {
      const latestRun = await this._getLatestAgentEvaluation(agentId, suiteId);
      let agentMeta = { name: String(agentId), runtime: 'unknown', framework: 'unknown' };

      if (isDatabaseConnected()) {
        try {
          const ag = await Agent.findOne({
            $or: [
              { _id: agentId.match(/^[0-9a-fA-F]{24}$/) ? agentId : null },
              { name: agentId },
            ].filter(Boolean),
          }).lean();
          if (ag) {
            agentMeta = {
              name: ag.name,
              runtime: ag.runtime || 'node',
              framework: ag.framework || 'universal',
              repoUrl: ag.repoUrl || '',
            };
          }
        } catch {}
      }

      if (!latestRun) {
        comparisons.push({
          agentId: String(agentId),
          agentName: agentMeta.name,
          runtime: agentMeta.runtime,
          hasEvaluation: false,
          reliabilityScore: 0,
          passRate: 0,
          totalScenarios: 0,
          passedScenarios: 0,
          failedScenarios: 0,
          unsupportedScenarios: 0,
          avgDurationMs: 0,
          categoryBreakdown: {},
        });
        limitations.push(`Agent "${agentMeta.name}" has no recorded evaluations for suite "${suiteId}".`);
        continue;
      }

      // Check category breakdown
      const catMap = {};
      for (const s of latestRun.scenarios || []) {
        const cat = s.category || 'general';
        if (!catMap[cat]) catMap[cat] = { total: 0, passed: 0 };
        catMap[cat].total++;
        if (s.passed || s.status === 'PASSED') {
          catMap[cat].passed++;
        }
      }

      const categoryScores = {};
      for (const [k, v] of Object.entries(catMap)) {
        categoryScores[k] = v.total > 0 ? Math.round((v.passed / v.total) * 100) : 0;
      }

      comparisons.push({
        agentId: String(agentId),
        agentName: agentMeta.name,
        runtime: agentMeta.runtime,
        hasEvaluation: true,
        evaluationId: latestRun.id,
        commitHash: latestRun.commitHash,
        evaluatedAt: latestRun.createdAt,
        reliabilityScore: latestRun.reliabilityScore,
        passRate: latestRun.passRate,
        totalScenarios: latestRun.totalScenarios,
        passedScenarios: latestRun.passedScenarios,
        failedScenarios: latestRun.failedScenarios,
        unsupportedScenarios: latestRun.unsupportedScenarios,
        avgDurationMs: latestRun.avgDurationMs,
        categoryBreakdown: categoryScores,
      });
    }

    // Sort by reliability score descending
    comparisons.sort((a, b) => b.reliabilityScore - a.reliabilityScore);

    // Compute fair comparability status
    const evaluatedList = comparisons.filter(c => c.hasEvaluation);
    const runtimes = new Set(evaluatedList.map(c => c.runtime));
    if (runtimes.size > 1) {
      limitations.push('Cross-ecosystem comparison: Agents use differing runtimes (' + Array.from(runtimes).join(', ') + ').');
    }

    const maxUnsupported = Math.max(...comparisons.map(c => c.unsupportedScenarios || 0), 0);
    if (maxUnsupported > 0) {
      limitations.push(`One or more agents have unsupported scenarios (${maxUnsupported} max). Scores are normalized across supported dimensions.`);
    }

    return {
      suiteId,
      timestamp: new Date(),
      totalAgentsCompared: comparisons.length,
      limitations,
      comparisons,
    };
  }

  static async _getLatestAgentEvaluation(agentId, suiteId) {
    if (isDatabaseConnected()) {
      try {
        const job = await EvaluationQueueJob.findOne({
          agentId: String(agentId),
          status: 'COMPLETED',
          'resultsSummary.reliabilityScore': { $exists: true },
        })
          .sort({ createdAt: -1 })
          .lean();

        if (job) {
          const sum = job.resultsSummary || {};
          const scns = sum.scenarios || [];
          const avgDur = scns.length > 0 ? Math.round(scns.reduce((a, b) => a + (b.durationMs || 0), 0) / scns.length) : 0;
          return {
            id: job.jobId,
            commitHash: job.commitHash,
            createdAt: job.createdAt,
            reliabilityScore: sum.reliabilityScore || 0,
            passRate: sum.passRate || 0,
            totalScenarios: sum.total || 0,
            passedScenarios: sum.passed || 0,
            failedScenarios: sum.failed || 0,
            unsupportedScenarios: sum.unsupported || 0,
            avgDurationMs: avgDur,
            scenarios: scns,
          };
        }

        const tr = await TestRun.findOne({
          $or: [{ agentId: String(agentId) }, { agentName: String(agentId) }],
          status: { $in: ['COMPLETED', 'FINISHED', 'PASSED', 'FAILED'] },
        })
          .sort({ createdAt: -1 })
          .lean();

        if (tr) {
          const tot = tr.totalScenarios || (tr.results || []).length || 0;
          const p = tr.passedScenarios || (tr.results || []).filter(r => r.status === 'PASSED').length || 0;
          const f = tr.failedScenarios || (tr.results || []).filter(r => r.status === 'FAILED').length || 0;
          const u = (tr.results || []).filter(r => r.status === 'UNSUPPORTED').length || 0;
          const score = tr.reliabilityScore ?? (tot > 0 ? Math.round((p / tot) * 100) : 0);

          return {
            id: tr.testRunId,
            commitHash: tr.commitHash,
            createdAt: tr.createdAt,
            reliabilityScore: score,
            passRate: tot > 0 ? Math.round((p / tot) * 100) : 0,
            totalScenarios: tot,
            passedScenarios: p,
            failedScenarios: f,
            unsupportedScenarios: u,
            avgDurationMs: tr.executionTimeMs || 0,
            scenarios: tr.results || [],
          };
        }
      } catch {}
    }
    return null;
  }
}
