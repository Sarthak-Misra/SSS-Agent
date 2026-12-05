import crypto from 'crypto';
import { MonitoringBaseline, BenchmarkSession, BenchmarkAgentResult } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * MonitoringBaselineManager
 * Manages immutable, version-controlled historical baselines for agent continuous monitoring.
 */
export class MonitoringBaselineManager {
  static _memoryBaselines = new Map();

  /**
   * Create an immutable baseline from a completed benchmark session or raw verified execution
   */
  static async createBaseline({
    agentId,
    name = 'Baseline',
    baselineType = 'STABLE',
    sourceSessionId = null,
    metrics = {},
    scenarioResults = [],
    behavioralFingerprint = {},
    capabilityProfile = [],
    commitHash = null,
  }) {
    if (!agentId) throw new Error('agentId is required to create a baseline.');

    let count = 0;
    if (isDatabaseConnected()) {
      try {
        count = await MonitoringBaseline.countDocuments({ agentId: String(agentId) });
      } catch {}
    } else {
      count = Array.from(this._memoryBaselines.values()).filter(b => b.agentId === String(agentId)).length;
    }

    const version = `1.${count}.0`;
    const baselineId = `base_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    if (isDatabaseConnected()) {
      try {
        await MonitoringBaseline.updateMany(
          { agentId: String(agentId), isActive: true },
          { $set: { isActive: false, updatedAt: new Date() } }
        );
      } catch {}
    } else {
      for (const b of this._memoryBaselines.values()) {
        if (b.agentId === String(agentId)) b.isActive = false;
      }
    }

    const baselineData = {
      baselineId,
      agentId: String(agentId),
      name: String(name).trim(),
      version,
      baselineType: ['INITIAL', 'ROLLING', 'PREVIOUS_SUCCESS', 'SELECTED_BENCHMARK', 'STABLE'].includes(baselineType)
        ? baselineType
        : 'STABLE',
      benchmarkSuiteIds: metrics.benchmarkSuiteIds || ['SUITE_CORE_RELIABILITY_V1'],
      sourceSessionId: sourceSessionId ? String(sourceSessionId) : null,
      metrics: {
        overallScore: Number(metrics.overallScore) || 0,
        reliabilityScore: Number(metrics.reliabilityScore) || 0,
        securityScore: Number(metrics.securityScore) || 0,
        efficiencyScore: Number(metrics.efficiencyScore) || 0,
        repeatabilityScore: Number(metrics.repeatabilityScore) || 0,
        taskCompletionRate: Number(metrics.taskCompletionRate) || 0,
        failureRate: Number(metrics.failureRate) || 0,
        avgDurationMs: Number(metrics.avgDurationMs) || 0,
        avgToolCalls: Number(metrics.avgToolCalls) || 0,
      },
      scenarioResults: Array.isArray(scenarioResults) ? scenarioResults : [],
      behavioralFingerprint: behavioralFingerprint || {},
      capabilityProfile: Array.isArray(capabilityProfile) ? capabilityProfile : [],
      commitHash: commitHash || null,
      isImmutable: true,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const doc = new MonitoringBaseline(baselineData);
        await doc.save();
        return doc.toObject();
      } catch {}
    }

    this._memoryBaselines.set(baselineId, baselineData);
    return baselineData;
  }

  /**
   * Create a baseline directly from an existing completed Stage 8 BenchmarkSession
   */
  static async createBaselineFromBenchmark(sessionId, agentId, name = null) {
    if (!sessionId || !agentId) {
      throw new Error('Both sessionId and agentId are required to extract a baseline.');
    }

    let session = null;
    let agentResult = null;
    try {
      session = await BenchmarkSession.findOne({ sessionId }).lean();
      agentResult = await BenchmarkAgentResult.findOne({ sessionId, agentId }).lean();
    } catch {}

    if (!session || !agentResult) {
      // Return synthetic extraction if session is passed as object
      if (typeof sessionId === 'object') {
        session = sessionId;
        agentResult = session.agentResult || {};
      } else {
        throw new Error(`Benchmark session or agent result not found for session "${sessionId}" and agent "${agentId}".`);
      }
    }

    const scenarioResults = (agentResult.scenarioExecutions || []).map(s => ({
      scenarioId: s.scenarioId,
      scenarioName: s.name || s.scenarioId,
      suiteId: s.suiteId,
      passed: s.passed === true,
      status: s.status || (s.passed ? 'PASSED' : 'FAILED'),
      durationMs: s.durationMs || 0,
      toolCallCount: s.toolCallCount || 0,
      failureCategory: s.failureCategory || null,
    }));

    const behavioralFingerprint = {
      toolDistribution: agentResult.rawMetrics?.toolDistribution || {},
      errorPatterns: agentResult.rawMetrics?.failureCategories || [],
      avgLatencyMs: agentResult.rawMetrics?.avgTaskDurationMs || 0,
      retryRate: agentResult.rawMetrics?.retryRate || 0,
    };

    return this.createBaseline({
      agentId,
      name: name || `Benchmark Baseline (${session.benchmarkVersion || '1.0.0'})`,
      baselineType: 'SELECTED_BENCHMARK',
      sourceSessionId: session.sessionId || sessionId,
      metrics: {
        benchmarkSuiteIds: session.benchmarkSuiteIds || [],
        overallScore: agentResult.overallScore,
        reliabilityScore: agentResult.reliabilityScore,
        securityScore: agentResult.securityScore,
        efficiencyScore: agentResult.efficiencyScore,
        repeatabilityScore: agentResult.repeatabilityScore,
        taskCompletionRate: agentResult.normalizedMetrics?.taskCompletionRate || 0,
        failureRate: agentResult.rawMetrics?.failureRate || 0,
        avgDurationMs: agentResult.rawMetrics?.avgTaskDurationMs || 0,
        avgToolCalls: agentResult.rawMetrics?.toolCallCount || 0,
      },
      scenarioResults,
      behavioralFingerprint,
      capabilityProfile: agentResult.applicableDimensions || [],
      commitHash: session.config?.commitHash || null,
    });
  }

  /**
   * Get active baseline for an agent
   */
  static async getActiveBaseline(agentId) {
    if (!agentId) return null;
    if (isDatabaseConnected()) {
      try {
        const baseline = await MonitoringBaseline.findOne({ agentId: String(agentId), isActive: true }).lean();
        if (baseline) return baseline;
        return await MonitoringBaseline.findOne({ agentId: String(agentId) }).sort({ createdAt: -1 }).lean();
      } catch {}
    }
    const agentBaselines = Array.from(this._memoryBaselines.values()).filter(b => b.agentId === String(agentId));
    return agentBaselines.find(b => b.isActive) || agentBaselines[agentBaselines.length - 1] || null;
  }

  /**
   * Get baseline by ID
   */
  static async getBaselineById(baselineId) {
    if (isDatabaseConnected()) {
      try {
        return await MonitoringBaseline.findOne({ baselineId }).lean();
      } catch {}
    }
    return this._memoryBaselines.get(baselineId) || null;
  }

  /**
   * List all baselines for an agent
   */
  static async listBaselines(agentId) {
    if (isDatabaseConnected()) {
      try {
        return await MonitoringBaseline.find({ agentId: String(agentId) }).sort({ createdAt: -1 }).lean();
      } catch {}
    }
    return Array.from(this._memoryBaselines.values()).filter(b => b.agentId === String(agentId));
  }

  /**
   * Activate a specific baseline version for an agent
   */
  static async activateBaseline(baselineId, agentId) {
    if (isDatabaseConnected()) {
      try {
        await MonitoringBaseline.updateMany(
          { agentId: String(agentId) },
          { $set: { isActive: false, updatedAt: new Date() } }
        );
        const updated = await MonitoringBaseline.findOneAndUpdate(
          { baselineId, agentId: String(agentId) },
          { $set: { isActive: true, updatedAt: new Date() } },
          { new: true }
        ).lean();
        return updated;
      } catch {}
    }

    let target = null;
    for (const b of this._memoryBaselines.values()) {
      if (b.agentId === String(agentId)) {
        if (b.baselineId === baselineId) {
          b.isActive = true;
          target = b;
        } else {
          b.isActive = false;
        }
      }
    }
    return target;
  }
}
