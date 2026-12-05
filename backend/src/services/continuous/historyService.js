import { EvaluationQueueJob, TestRun, EvaluationRun, Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class HistoryService {
  /**
   * Unified list of historical evaluations across queue jobs and test runs
   */
  static async listEvaluationHistory({
    agentId = null,
    status = null,
    suiteId = null,
    startDate = null,
    endDate = null,
    minScore = null,
    maxScore = null,
    search = null,
    limit = 20,
    page = 1,
  } = {}) {
    const skip = (Number(page) - 1) * Number(limit);
    const runs = [];
    let totalCount = 0;

    if (isDatabaseConnected()) {
      try {
        // Query EvaluationQueueJob
        const qJobFilter = {};
        if (agentId) qJobFilter.agentId = String(agentId);
        if (status) qJobFilter.status = status;
        if (suiteId) qJobFilter.suiteId = suiteId;
        if (startDate || endDate) {
          qJobFilter.createdAt = {};
          if (startDate) qJobFilter.createdAt.$gte = new Date(startDate);
          if (endDate) qJobFilter.createdAt.$lte = new Date(endDate);
        }
        if (minScore !== null || maxScore !== null) {
          qJobFilter['resultsSummary.reliabilityScore'] = {};
          if (minScore !== null) qJobFilter['resultsSummary.reliabilityScore'].$gte = Number(minScore);
          if (maxScore !== null) qJobFilter['resultsSummary.reliabilityScore'].$lte = Number(maxScore);
        }
        if (search) {
          qJobFilter.$or = [
            { agentName: { $regex: search, $options: 'i' } },
            { commitHash: { $regex: search, $options: 'i' } },
            { jobId: { $regex: search, $options: 'i' } },
          ];
        }

        const [jobs, jobsCount] = await Promise.all([
          EvaluationQueueJob.find(qJobFilter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean(),
          EvaluationQueueJob.countDocuments(qJobFilter),
        ]);

        for (const j of jobs) {
          const sum = j.resultsSummary || {};
          runs.push({
            id: j.jobId,
            source: 'EvaluationQueueJob',
            agentId: j.agentId,
            agentName: j.agentName,
            repoUrl: j.repoUrl,
            commitHash: j.commitHash,
            suiteId: j.suiteId,
            status: j.status,
            triggerType: j.triggerType,
            reliabilityScore: sum.reliabilityScore ?? 0,
            passRate: sum.passRate ?? 0,
            totalScenarios: sum.total ?? 0,
            passedScenarios: sum.passed ?? 0,
            failedScenarios: sum.failed ?? 0,
            unsupportedScenarios: sum.unsupported ?? 0,
            durationMs: sum.durationMs ?? 0,
            createdAt: j.createdAt,
            completedAt: j.completedAt,
          });
        }
        totalCount = jobsCount;

        // If fewer than limit, augment with TestRun entries
        if (runs.length < Number(limit)) {
          const remaining = Number(limit) - runs.length;
          const trFilter = {};
          if (agentId) {
            trFilter.$or = [{ agentId: String(agentId) }, { agentName: String(agentId) }];
          }
          if (status) trFilter.status = status;
          if (startDate || endDate) {
            trFilter.createdAt = {};
            if (startDate) trFilter.createdAt.$gte = new Date(startDate);
            if (endDate) trFilter.createdAt.$lte = new Date(endDate);
          }

          const trs = await TestRun.find(trFilter)
            .sort({ createdAt: -1 })
            .limit(remaining)
            .lean();

          for (const tr of trs) {
            const tot = tr.totalScenarios || (tr.results || []).length || 0;
            const p = tr.passedScenarios || (tr.results || []).filter(r => r.status === 'PASSED').length || 0;
            const f = tr.failedScenarios || (tr.results || []).filter(r => r.status === 'FAILED').length || 0;
            const u = (tr.results || []).filter(r => r.status === 'UNSUPPORTED').length || 0;
            const score = tr.reliabilityScore ?? (tot > 0 ? Math.round((p / tot) * 100) : 0);

            runs.push({
              id: tr.testRunId,
              source: 'TestRun',
              agentId: tr.agentId || tr.agentName || 'unknown',
              agentName: tr.agentName || tr.agentId || 'Unknown Agent',
              repoUrl: tr.repoUrl || '',
              commitHash: tr.commitHash || '',
              suiteId: 'SUITE_CORE_RELIABILITY_V1',
              status: tr.status,
              triggerType: 'MANUAL',
              reliabilityScore: score,
              passRate: tot > 0 ? Math.round((p / tot) * 100) : 0,
              totalScenarios: tot,
              passedScenarios: p,
              failedScenarios: f,
              unsupportedScenarios: u,
              durationMs: tr.executionTimeMs || 0,
              createdAt: tr.createdAt,
              completedAt: tr.completedAt,
            });
          }
          totalCount += trs.length;
        }

        return {
          evaluations: runs,
          total: totalCount,
          page: Number(page),
          limit: Number(limit),
        };
      } catch (err) {
        console.warn('[HistoryService] DB history query error:', err.message);
      }
    }

    return { evaluations: [], total: 0, page: Number(page), limit: Number(limit) };
  }

  /**
   * Compare two specific evaluations side-by-side
   */
  static async compareEvaluations(evalId1, evalId2) {
    if (!evalId1 || !evalId2) throw new Error('Both evalId1 and evalId2 are required for comparison.');

    const [run1, run2] = await Promise.all([
      this._getSingleRun(evalId1),
      this._getSingleRun(evalId2),
    ]);

    if (!run1) throw new Error(`Evaluation "${evalId1}" not found.`);
    if (!run2) throw new Error(`Evaluation "${evalId2}" not found.`);

    // Scenario map for run1
    const run1Scenarios = new Map();
    for (const s of run1.scenarios || []) {
      const id = s.scenarioId || s.id;
      if (id) run1Scenarios.set(String(id), s);
    }

    // Compare scenarios
    const scenarioComparisons = [];
    for (const s2 of run2.scenarios || []) {
      const id = String(s2.scenarioId || s2.id);
      const s1 = run1Scenarios.get(id);

      scenarioComparisons.push({
        scenarioId: id,
        title: s2.title || s2.name || id,
        category: s2.category || 'general',
        run1Status: s1 ? (s1.status || (s1.passed ? 'PASSED' : 'FAILED')) : 'NOT_EVALUATED',
        run2Status: s2.status || (s2.passed ? 'PASSED' : 'FAILED'),
        diff: !s1 ? 'ADDED' : (s1.status === s2.status ? 'UNCHANGED' : 'CHANGED'),
      });
    }

    return {
      run1: {
        id: run1.id,
        agentName: run1.agentName,
        commitHash: run1.commitHash,
        score: run1.reliabilityScore,
        passRate: run1.passRate,
        total: run1.totalScenarios,
        createdAt: run1.createdAt,
      },
      run2: {
        id: run2.id,
        agentName: run2.agentName,
        commitHash: run2.commitHash,
        score: run2.reliabilityScore,
        passRate: run2.passRate,
        total: run2.totalScenarios,
        createdAt: run2.createdAt,
      },
      scoreDelta: run2.reliabilityScore - run1.reliabilityScore,
      passRateDelta: run2.passRate - run1.passRate,
      scenarioComparisons,
    };
  }

  static async _getSingleRun(id) {
    if (isDatabaseConnected()) {
      try {
        const job = await EvaluationQueueJob.findOne({ jobId: id }).lean();
        if (job) {
          const sum = job.resultsSummary || {};
          return {
            id: job.jobId,
            agentId: job.agentId,
            agentName: job.agentName,
            commitHash: job.commitHash,
            reliabilityScore: sum.reliabilityScore ?? 0,
            passRate: sum.passRate ?? 0,
            totalScenarios: sum.total ?? 0,
            scenarios: sum.scenarios || [],
            createdAt: job.createdAt,
          };
        }

        const tr = await TestRun.findOne({ testRunId: id }).lean();
        if (tr) {
          const tot = tr.totalScenarios || (tr.results || []).length || 0;
          const p = tr.passedScenarios || (tr.results || []).filter(r => r.status === 'PASSED').length || 0;
          return {
            id: tr.testRunId,
            agentId: tr.agentId || tr.agentName,
            agentName: tr.agentName || tr.agentId,
            commitHash: tr.commitHash,
            reliabilityScore: tr.reliabilityScore || (tot > 0 ? Math.round((p / tot) * 100) : 0),
            passRate: tot > 0 ? Math.round((p / tot) * 100) : 0,
            totalScenarios: tot,
            scenarios: tr.results || [],
            createdAt: tr.createdAt,
          };
        }
      } catch {}
    }
    return null;
  }
}
