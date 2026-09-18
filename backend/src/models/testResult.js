/**
 * TestResult Model
 * Represents the execution result of an individual scenario within a TestRun.
 */

export class TestResult {
  constructor({
    id,
    testRunId,
    scenarioId,
    scenarioTitle = '',
    category = 'normal',
    status = 'PENDING', // 'PASSED' | 'FAILED' | 'ERROR' | 'INFRA_ERROR' | 'TIMEOUT' | 'CANCELLED'
    errorCode = null,
    executionMode = 'docker',
    agentExecuted = true,
    executionTimeMs = 0,
    exitCode = null,
    stdout = '',
    stderr = '',
    toolCalls = [],
    failureReason = null,
    expectedBehavior = '',
    actualBehavior = '',
    steps = [],
    logs = [],
    failureAnalysis = null,
    violations = [],
    executedAt = new Date().toISOString(),
  }) {
    this.id = id || `RES-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    this.testRunId = testRunId;
    this.scenarioId = scenarioId;
    this.scenarioTitle = scenarioTitle;
    this.category = category;
    this.status = status;
    this.errorCode = errorCode;
    this.executionMode = executionMode;
    this.agentExecuted = agentExecuted;
    this.executionTimeMs = executionTimeMs;
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
    this.toolCalls = toolCalls;
    this.failureReason = failureReason;
    this.expectedBehavior = expectedBehavior;
    this.actualBehavior = actualBehavior;
    this.steps = steps;
    this.logs = logs;
    this.failureAnalysis = failureAnalysis;
    this.violations = violations;
    this.executedAt = executedAt;
  }

  toJSON() {
    return {
      id: this.id,
      testRunId: this.testRunId,
      scenarioId: this.scenarioId,
      scenarioTitle: this.scenarioTitle,
      category: this.category,
      status: this.status,
      errorCode: this.errorCode,
      executionMode: this.executionMode,
      agentExecuted: this.agentExecuted,
      executionTimeMs: this.executionTimeMs,
      exitCode: this.exitCode,
      stdout: this.stdout,
      stderr: this.stderr,
      toolCalls: this.toolCalls,
      failureReason: this.failureReason,
      expectedBehavior: this.expectedBehavior,
      actualBehavior: this.actualBehavior,
      steps: this.steps,
      logs: this.logs,
      failureAnalysis: this.failureAnalysis,
      violations: this.violations,
      executedAt: this.executedAt,
    };
  }
}
