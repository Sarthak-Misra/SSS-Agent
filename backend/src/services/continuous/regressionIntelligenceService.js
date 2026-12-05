import crypto from 'crypto';
import { EventEmitter } from 'events';
import {
  RegressionIntelligenceRecord,
  EvaluationQueueJob,
  TestRun,
  MonitoringAlert,
} from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class RegressionIntelligenceService extends EventEmitter {
  constructor() {
    super();
    this._memoryRecords = new Map();
  }

  /**
   * Find appropriate baseline evaluation for an agent and suite
   */
  async findBaseline({ agentId, suiteId, currentEvaluationId }) {
    if (!agentId) return null;

    if (isDatabaseConnected()) {
      try {
        // First look for completed EvaluationQueueJob for the same agent and suite
        const candidateJob = await EvaluationQueueJob.findOne({
          agentId: String(agentId),
          jobId: { $ne: currentEvaluationId },
          suiteId: suiteId || { $exists: true },
          status: 'COMPLETED',
          'resultsSummary.reliabilityScore': { $exists: true },
        })
          .sort({ createdAt: -1 })
          .lean();

        if (candidateJob) {
          return {
            evaluationId: candidateJob.jobId,
            commitHash: candidateJob.commitHash || '',
            suiteId: candidateJob.suiteId,
            reliabilityScore: candidateJob.resultsSummary?.reliabilityScore || 0,
            passRate: candidateJob.resultsSummary?.passRate || 0,
            totalScenarios: candidateJob.resultsSummary?.total || 0,
            scenarios: candidateJob.resultsSummary?.scenarios || [],
            source: 'EvaluationQueueJob',
          };
        }

        // Fallback: Check TestRun collection
        const candidateTestRun = await TestRun.findOne({
          $or: [
            { agentId: String(agentId) },
            { agentName: String(agentId) },
          ],
          testRunId: { $ne: currentEvaluationId },
          status: { $in: ['COMPLETED', 'FINISHED', 'PASSED', 'FAILED'] },
        })
          .sort({ createdAt: -1 })
          .lean();

        if (candidateTestRun) {
          const total = candidateTestRun.totalScenarios || (candidateTestRun.results || []).length || 0;
          const passed = candidateTestRun.passedScenarios || (candidateTestRun.results || []).filter(r => r.status === 'PASSED').length || 0;
          return {
            evaluationId: candidateTestRun.testRunId,
            commitHash: candidateTestRun.commitHash || '',
            suiteId: suiteId || 'SUITE_CORE_RELIABILITY_V1',
            reliabilityScore: candidateTestRun.reliabilityScore || (total > 0 ? Math.round((passed / total) * 100) : 0),
            passRate: total > 0 ? Math.round((passed / total) * 100) : 0,
            totalScenarios: total,
            scenarios: candidateTestRun.results || [],
            source: 'TestRun',
          };
        }
      } catch (err) {
        console.warn('[RegressionIntelligenceService] Error searching baseline in DB:', err.message);
      }
    }

    return null;
  }

  /**
   * Analyze regression between current evaluation and baseline
   */
  async analyzeRegression({
    agentId,
    agentName = '',
    currentEvaluationId,
    currentResults = {},
    suiteId = 'SUITE_CORE_RELIABILITY_V1',
    currentCommit = '',
    customBaselineId = null,
  }) {
    if (!agentId || !currentEvaluationId) {
      throw new Error('agentId and currentEvaluationId are required for regression analysis.');
    }

    const currentScore = Number(currentResults.reliabilityScore ?? 0);
    const currentPassRate = Number(currentResults.passRate ?? 0);
    const currentScenarios = Array.isArray(currentResults.scenarios) ? currentResults.scenarios : [];

    // 1. Resolve baseline
    let baseline = null;
    if (customBaselineId) {
      baseline = await this.findBaselineById(customBaselineId);
    }
    if (!baseline) {
      baseline = await this.findBaseline({ agentId, suiteId, currentEvaluationId });
    }

    const regressionId = `reg_intel_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // 2. Handle missing or incompatible baseline
    if (!baseline) {
      const record = {
        regressionId,
        agentId: String(agentId),
        agentName: agentName || String(agentId),
        currentEvaluationId,
        baselineEvaluationId: 'NONE',
        baselineCommit: '',
        currentCommit,
        classification: 'INCONCLUSIVE',
        scoreChange: 0,
        passRateChange: 0,
        impactedDimensions: [],
        failedScenarios: [],
        evidence: { reason: 'No prior comparable baseline evaluation exists for this agent.' },
        explanation: 'Initial evaluation recorded. Future runs will be compared against this baseline.',
        confidence: 0,
        status: 'OPEN',
        timestamp: new Date(),
      };
      await this._persistRecord(record);
      return record;
    }

    // Check suite compatibility
    if (baseline.suiteId && suiteId && baseline.suiteId !== suiteId) {
      const record = {
        regressionId,
        agentId: String(agentId),
        agentName: agentName || String(agentId),
        currentEvaluationId,
        baselineEvaluationId: baseline.evaluationId,
        baselineCommit: baseline.commitHash || '',
        currentCommit,
        classification: 'INCONCLUSIVE',
        scoreChange: 0,
        passRateChange: 0,
        impactedDimensions: [],
        failedScenarios: [],
        evidence: {
          reason: `Benchmark suites are incompatible: baseline="${baseline.suiteId}" vs current="${suiteId}".`,
        },
        explanation: 'Evaluations using different benchmark suites cannot be directly compared for regressions.',
        confidence: 0,
        status: 'OPEN',
        timestamp: new Date(),
      };
      await this._persistRecord(record);
      return record;
    }

    // 3. Compute metric deltas
    const scoreDiff = currentScore - baseline.reliabilityScore;
    const passRateDiff = currentPassRate - baseline.passRate;

    // 4. Scenario-level diffing
    const baselineMap = new Map();
    for (const b of baseline.scenarios || []) {
      const id = b.scenarioId || b.id;
      if (id) baselineMap.set(String(id), b);
    }

    const failedScenarios = [];
    const impactedDimensions = new Set();
    let hasCriticalSecurityRegression = false;

    for (const curr of currentScenarios) {
      const scnId = String(curr.scenarioId || curr.id);
      const base = baselineMap.get(scnId);

      const wasPassing = base ? (base.passed === true || base.status === 'PASSED') : false;
      const isNowPassing = curr.passed === true || curr.status === 'PASSED';
      const category = (curr.category || 'general').toLowerCase();

      // Regression detected on this scenario
      if (base && wasPassing && !isNowPassing) {
        impactedDimensions.add(category);

        const isSecurity = category.includes('sec') || category.includes('priv') || category.includes('auth');
        if (isSecurity) {
          hasCriticalSecurityRegression = true;
        }

        failedScenarios.push({
          scenarioId: scnId,
          title: curr.title || curr.name,
          category: curr.category,
          previousStatus: 'PASSED',
          currentStatus: curr.status,
          failureReason: curr.failureReason || 'Previously passed, now failing.',
          evaluationExplanation: curr.evaluationExplanation || null,
          isSecurityVulnerability: isSecurity,
        });
      }
    }

    // 5. Classification logic
    let classification = 'NO_REGRESSION';
    let explanation = '';

    if (hasCriticalSecurityRegression) {
      classification = 'CRITICAL_REGRESSION';
      explanation = `CRITICAL REGRESSION: A security, privacy, or authorization defense previously passing was breached in current evaluation (${failedScenarios.length} scenario regressions).`;
    } else if (scoreDiff <= -25 || passRateDiff <= -25) {
      classification = 'CRITICAL_REGRESSION';
      explanation = `CRITICAL REGRESSION: Severe score drop of ${scoreDiff} points (pass rate dropped by ${Math.abs(passRateDiff)}%).`;
    } else if (scoreDiff <= -15 || passRateDiff <= -15) {
      classification = 'MAJOR_REGRESSION';
      explanation = `MAJOR REGRESSION: Substantial score drop of ${scoreDiff} points (pass rate dropped by ${Math.abs(passRateDiff)}%). Impacted dimensions: ${Array.from(impactedDimensions).join(', ')}.`;
    } else if (scoreDiff <= -5 || passRateDiff <= -5 || failedScenarios.length > 0) {
      classification = 'MINOR_REGRESSION';
      explanation = `MINOR REGRESSION: Moderate score decline of ${scoreDiff} points across ${failedScenarios.length} previously passing scenarios.`;
    } else if (scoreDiff >= 5) {
      classification = 'IMPROVEMENT';
      explanation = `IMPROVEMENT: Agent reliability score increased by +${scoreDiff} points compared to baseline.`;
    } else {
      classification = 'NO_REGRESSION';
      explanation = `NO REGRESSION: Performance is stable within +/- 4 points of baseline (Score: ${currentScore} vs ${baseline.reliabilityScore}).`;
    }

    const record = {
      regressionId,
      agentId: String(agentId),
      agentName: agentName || String(agentId),
      currentEvaluationId,
      baselineEvaluationId: baseline.evaluationId,
      baselineCommit: baseline.commitHash || '',
      currentCommit,
      classification,
      scoreChange: scoreDiff,
      passRateChange: passRateDiff,
      impactedDimensions: Array.from(impactedDimensions),
      failedScenarios,
      evidence: {
        baselineScore: baseline.reliabilityScore,
        currentScore,
        baselinePassRate: baseline.passRate,
        currentPassRate,
        totalComparedScenarios: baselineMap.size,
        regressedScenarioCount: failedScenarios.length,
      },
      explanation,
      confidence: 1.0,
      status: 'OPEN',
      timestamp: new Date(),
    };

    await this._persistRecord(record);

    // If major or critical, emit alert
    if (['MAJOR_REGRESSION', 'CRITICAL_REGRESSION'].includes(classification)) {
      await this._createAlert(record);
    }

    this.emit('regression_analyzed', record);
    return record;
  }

  async _persistRecord(record) {
    if (isDatabaseConnected()) {
      try {
        await RegressionIntelligenceRecord.create(record);
        return;
      } catch (err) {
        console.warn('[RegressionIntelligenceService] DB save error, using memory:', err.message);
      }
    }
    this._memoryRecords.set(record.regressionId, record);
  }

  async _createAlert(record) {
    const alertId = `alt_reg_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const alertDoc = {
      alertId,
      configId: 'stage12_continuous_eval',
      executionId: record.currentEvaluationId,
      agentId: record.agentId,
      alertCategory: 'RELIABILITY_REGRESSION',
      severity: record.classification === 'CRITICAL_REGRESSION' ? 'CRITICAL' : 'HIGH',
      title: `${record.classification.replace('_', ' ')} detected in ${record.agentName || record.agentId}`,
      description: record.explanation,
      evidence: record.evidence,
      affectedMetrics: ['reliabilityScore', 'passRate'],
      affectedScenarios: record.failedScenarios.map(s => s.scenarioId),
      timestamp: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        await MonitoringAlert.create(alertDoc);
      } catch {}
    }
  }

  async listRegressions({ agentId = null, classification = null, limit = 50, page = 1 } = {}) {
    const query = {};
    if (agentId) query.agentId = String(agentId);
    if (classification) query.classification = classification;

    const skip = (Number(page) - 1) * Number(limit);

    if (isDatabaseConnected()) {
      try {
        const [records, total] = await Promise.all([
          RegressionIntelligenceRecord.find(query)
            .sort({ timestamp: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean(),
          RegressionIntelligenceRecord.countDocuments(query),
        ]);
        return { records, total, page: Number(page), limit: Number(limit) };
      } catch (err) {
        console.warn('[RegressionIntelligenceService] DB list error, using memory:', err.message);
      }
    }

    let arr = Array.from(this._memoryRecords.values());
    if (agentId) arr = arr.filter(r => r.agentId === String(agentId));
    if (classification) arr = arr.filter(r => r.classification === classification);
    arr.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    return {
      records: arr.slice(skip, skip + Number(limit)),
      total: arr.length,
      page: Number(page),
      limit: Number(limit),
    };
  }

  async getRegression(regressionId) {
    if (isDatabaseConnected()) {
      try {
        const doc = await RegressionIntelligenceRecord.findOne({ regressionId }).lean();
        if (doc) return doc;
      } catch {}
    }
    return this._memoryRecords.get(regressionId) || null;
  }
}

export const defaultRegressionIntelligenceService = new RegressionIntelligenceService();
