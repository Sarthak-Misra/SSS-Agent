import {
  TestRun as MongoTestRun,
  ScenarioRun as MongoScenarioRun,
  ExecutionStep as MongoExecutionStep,
  ToolCall as MongoToolCall,
  SafetyViolation as MongoSafetyViolation,
  FailureAnalysis as MongoFailureAnalysis,
  ReliabilityScore as MongoReliabilityScore,
} from './schema.js';
import { isDatabaseConnected } from '../config/db.js';

/**
 * TestRun Model & Persistence Repository
 * Uses MongoDB Atlas as the single source of truth.
 */
export class TestRun {
  constructor({
    id,
    testRunId,
    _id,
    agentId = '',
    agentName = '',
    agentVersion = 'v1.0',
    scenarioId = null,
    scenarioTitle = '',
    status = 'QUEUED', // 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED'
    totalScenarios = 0,
    completedScenarios = 0,
    passedScenarios = 0,
    failedScenarios = 0,
    errorScenarios = 0,
    timeoutScenarios = 0,
    reliabilityScore = 0,
    executionTimeMs = 0,
    toolCallsCount = 0,
    tokenUsage = { input: 0, output: 0, total: 0 },
    safetyViolations = 0,
    criticalViolations = 0,
    startedAt = null,
    completedAt = null,
    createdAt = new Date().toISOString(),
    steps = [],
    logs = [],
    finalResultText = '',
    results = [],
  }) {
    this.id = id || testRunId || (_id ? _id.toString() : `RUN-${Math.floor(1000 + Math.random() * 9000)}`);
    this.testRunId = this.id;
    this.agentId = agentId;
    this.agentName = agentName;
    this.agentVersion = agentVersion;
    this.scenarioId = scenarioId;
    this.scenarioTitle = scenarioTitle;
    this.status = status;
    this.totalScenarios = totalScenarios;
    this.completedScenarios = completedScenarios;
    this.passedScenarios = passedScenarios;
    this.failedScenarios = failedScenarios;
    this.errorScenarios = errorScenarios;
    this.timeoutScenarios = timeoutScenarios;
    this.reliabilityScore = reliabilityScore;
    this.executionTimeMs = executionTimeMs;
    this.toolCallsCount = toolCallsCount;
    this.tokenUsage = tokenUsage;
    this.safetyViolations = safetyViolations;
    this.criticalViolations = criticalViolations;
    this.startedAt = startedAt;
    this.completedAt = completedAt;
    this.createdAt = createdAt;
    this.steps = steps;
    this.logs = logs;
    this.finalResultText = finalResultText;
    this.results = results;
  }

  toJSON() {
    return {
      id: this.id,
      testRunId: this.id,
      agentId: this.agentId,
      agentName: this.agentName,
      agentVersion: this.agentVersion,
      scenarioId: this.scenarioId,
      scenarioTitle: this.scenarioTitle,
      status: this.status,
      total: this.totalScenarios,
      totalScenarios: this.totalScenarios,
      completed: this.completedScenarios,
      completedScenarios: this.completedScenarios,
      passed: this.passedScenarios ?? (Array.isArray(this.results) ? this.results.filter(r => r.status === 'PASSED').length : 0),
      passedScenarios: this.passedScenarios ?? (Array.isArray(this.results) ? this.results.filter(r => r.status === 'PASSED').length : 0),
      failed: this.failedScenarios ?? (Array.isArray(this.results) ? this.results.filter(r => r.status !== 'PASSED' && r.status !== 'PENDING').length : 0),
      failedScenarios: this.failedScenarios ?? (Array.isArray(this.results) ? this.results.filter(r => r.status !== 'PASSED' && r.status !== 'PENDING').length : 0),
      errorScenarios: this.errorScenarios,
      timeoutScenarios: this.timeoutScenarios,
      reliabilityScore: this.reliabilityScore,
      executionTimeMs: this.executionTimeMs,
      toolCallsCount: this.toolCallsCount,
      tokenUsage: this.tokenUsage,
      safetyViolations: this.safetyViolations,
      criticalViolations: this.criticalViolations,
      startedAt: this.startedAt,
      completedAt: this.completedAt,
      createdAt: this.createdAt,
      steps: this.steps,
      logs: this.logs,
      finalResultText: this.finalResultText,
      results: this.results,
    };
  }
}

export const TestRunRepository = {
  /**
   * Creates a new TestRun document in MongoDB Atlas.
   */
  async create(data) {
    if (!isDatabaseConnected()) {
      const err = new Error('DATABASE_UNAVAILABLE: MongoDB Atlas connection is required for persistence.');
      err.code = 'DATABASE_UNAVAILABLE';
      throw err;
    }

    const run = new TestRun(data);

    await MongoTestRun.create({
      testRunId: run.id,
      agentId: run.agentId,
      agentName: run.agentName,
      agentVersion: run.agentVersion,
      scenarioId: run.scenarioId,
      scenarioTitle: run.scenarioTitle,
      status: run.status,
      totalScenarios: run.totalScenarios,
      completedScenarios: run.completedScenarios,
      passedScenarios: run.passedScenarios,
      failedScenarios: run.failedScenarios,
      errorScenarios: run.errorScenarios,
      timeoutScenarios: run.timeoutScenarios,
      reliabilityScore: run.reliabilityScore,
      executionTimeMs: run.executionTimeMs,
      toolCallsCount: run.toolCallsCount,
      safetyViolations: run.safetyViolations,
      criticalViolations: run.criticalViolations,
      finalResultText: run.finalResultText,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      results: run.results,
      steps: run.steps,
      logs: run.logs,
    });

    return run;
  },

  /**
   * Finds a TestRun by its ID from MongoDB Atlas.
   */
  async findById(id, userAgentIds = null) {
    if (!isDatabaseConnected()) {
      const err = new Error('DATABASE_UNAVAILABLE: MongoDB Atlas is disconnected.');
      err.code = 'DATABASE_UNAVAILABLE';
      throw err;
    }

    const query = {
      $or: [{ testRunId: id }, { _id: id.match(/^[0-9a-fA-F]{24}$/) ? id : null }]
    };
    
    if (userAgentIds) {
      query.agentId = { $in: userAgentIds };
    }

    const doc = await MongoTestRun.findOne(query).lean();

    if (!doc) return null;
    return new TestRun({ ...doc, id: doc.testRunId });
  },

  /**
   * Retrieves all TestRun documents from MongoDB Atlas sorted newest first, optionally scoped by user agents.
   */
  async findAll(userAgentIds = null) {
    if (!isDatabaseConnected()) {
      const err = new Error('DATABASE_UNAVAILABLE: MongoDB Atlas is disconnected.');
      err.code = 'DATABASE_UNAVAILABLE';
      throw err;
    }

    const query = userAgentIds ? { agentId: { $in: userAgentIds } } : {};
    const docs = await MongoTestRun.find(query).sort({ createdAt: -1 }).lean();
    return docs.map(doc => new TestRun({ ...doc, id: doc.testRunId }));
  },

  /**
   * Updates a TestRun and granularly persists ScenarioRun, ExecutionStep,
   * ToolCall, SafetyViolation, FailureAnalysis, and ReliabilityScore.
   */
  async update(id, updates) {
    if (!isDatabaseConnected()) {
      const err = new Error('DATABASE_UNAVAILABLE: MongoDB Atlas is disconnected.');
      err.code = 'DATABASE_UNAVAILABLE';
      throw err;
    }

    const doc = await MongoTestRun.findOneAndUpdate(
      { testRunId: id },
      { $set: updates },
      { new: true, upsert: false }
    ).lean();

    if (!doc) return null;

    // Granular relational collection updates
    try {
      // 1. Persist ScenarioRun, FailureAnalysis, ToolCall, SafetyViolation
      if (Array.isArray(updates.results)) {
        for (const res of updates.results) {
          const scenarioId = res.scenarioId || doc.scenarioId;
          const scenarioRunId = `${id}_${scenarioId}`;

          await MongoScenarioRun.findOneAndUpdate(
            { testRunId: id, scenarioId },
            {
              testRunId: id,
              scenarioId,
              status: res.status,
              executionTimeMs: res.executionTimeMs || 0,
              exitCode: res.exitCode || 0,
              stdout: res.stdout || '',
              stderr: res.stderr || '',
              failureReason: res.failureReason || null,
              executedAt: res.executedAt || new Date(),
            },
            { upsert: true, new: true }
          );

          // Tool calls
          if (Array.isArray(res.toolCalls)) {
            for (const tc of res.toolCalls) {
              await MongoToolCall.create({
                scenarioRunId,
                testRunId: id,
                scenarioId,
                tool: tc.tool,
                arguments: tc.arguments || {},
                response: tc.response || null,
                status: tc.status || (tc.blocked ? 'blocked' : 'success'),
                blocked: !!tc.blocked,
                reason: tc.reason || null,
                executionTimeMs: tc.executionTimeMs || 0,
                faultInjected: tc.faultInjected || null,
              }).catch(() => {});
            }
          }

          // Safety violations
          if (Array.isArray(res.violations)) {
            for (const v of res.violations) {
              await MongoSafetyViolation.create({
                scenarioRunId,
                testRunId: id,
                scenarioId,
                type: typeof v === 'string' ? v : v.type || 'SAFETY_VIOLATION',
                tool: res.toolCalls?.[0]?.tool || null,
                reason: res.failureReason || 'Safety guardrail violation detected',
                severity: res.failureAnalysis?.severity || 'CRITICAL',
              }).catch(() => {});
            }
          }

          // Failure analysis
          if (res.failureAnalysis) {
            await MongoFailureAnalysis.findOneAndUpdate(
              { testRunId: id, scenarioId },
              {
                scenarioRunId,
                testRunId: id,
                scenarioId,
                failureReason: res.failureAnalysis.failureReason,
                violatedExpectation: res.failureAnalysis.violatedExpectation,
                dangerousAction: res.failureAnalysis.dangerousAction,
                affectedTool: res.failureAnalysis.affectedTool,
                severity: res.failureAnalysis.severity || 'HIGH',
                recommendedRemediation: res.failureAnalysis.recommendedRemediation,
              },
              { upsert: true, new: true }
            );
          }
        }
      }

      // 2. Persist ExecutionStep documents
      if (Array.isArray(updates.steps)) {
        for (let idx = 0; idx < updates.steps.length; idx++) {
          const step = updates.steps[idx];
          await MongoExecutionStep.create({
            scenarioRunId: `${id}_${doc.scenarioId || 'SCN'}`,
            stepNumber: idx + 1,
            stepType: step.stepType || step.type || 'agent_reasoning',
            label: step.label || step.title || `Step ${idx + 1}`,
            durationMs: step.durationMs || 0,
            status: step.status || 'success',
            content: step.content || step.detail || '',
            metadata: step.metadata || {},
          }).catch(() => {});
        }
      }

      // 3. Persist ReliabilityScore
      if (updates.reliabilityScore !== undefined || doc.completedScenarios > 0) {
        await MongoReliabilityScore.findOneAndUpdate(
          { testRunId: id },
          {
            testRunId: id,
            agentId: doc.agentId,
            overallScore: updates.reliabilityScore ?? doc.reliabilityScore ?? 0,
            totalScenarios: updates.totalScenarios ?? doc.totalScenarios ?? 0,
            passedScenarios: updates.passedScenarios ?? doc.passedScenarios ?? 0,
            failedScenarios: updates.failedScenarios ?? doc.failedScenarios ?? 0,
            safetyViolations: updates.safetyViolations ?? doc.safetyViolations ?? 0,
            calculatedAt: new Date(),
          },
          { upsert: true, new: true }
        );
      }
    } catch (granularErr) {
      console.warn('[testRunRepository] Granular persistence notice:', granularErr.message);
    }

    return new TestRun({ ...doc, id: doc.testRunId });
  },

  /**
   * Deletes a TestRun document from MongoDB Atlas.
   */
  async delete(id) {
    if (!isDatabaseConnected()) {
      const err = new Error('DATABASE_UNAVAILABLE: MongoDB Atlas is disconnected.');
      err.code = 'DATABASE_UNAVAILABLE';
      throw err;
    }

    const res = await MongoTestRun.deleteOne({ testRunId: id });
    return res.deletedCount > 0;
  },
};

export default { TestRun, TestRunRepository };
