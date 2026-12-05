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
    status = 'PENDING', // 'PASSED' | 'FAILED' | 'ERROR' | 'INFRA_ERROR' | 'SANDBOX_UNAVAILABLE' | 'TIMEOUT' | 'CANCELLED'
    errorCode = null,
    executionMode = 'docker',
    agentExecuted = true,
    agentSource = null, // 'GitHub' | 'Test Fixture' | 'Repository'
    repository = null,
    branch = null,
    agentWorkspace = null,
    adapter = null, // 'DockerAgentAdapter' | 'GenericProcessAdapter'
    executionTimeMs = 0,
    exitCode = null,
    stdout = '',
    stderr = '',
    toolCalls = [],
    failureReason = null,
    failureCategory = null,
    evaluationExplanation = null,
    inputSubmitted = null,
    expectedBehavior = '',
    actualResponse = '',
    actualBehavior = '',
    steps = [],
    logs = [],
    failureAnalysis = null,
    violations = [],
    sandboxMetadata = {},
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
    this.agentSource = agentSource;
    this.repository = repository;
    this.branch = branch;
    this.agentWorkspace = agentWorkspace;
    this.adapter = adapter;
    this.executionTimeMs = executionTimeMs;
    this.exitCode = exitCode;
    this.stdout = stdout;
    this.stderr = stderr;
    this.toolCalls = toolCalls;
    this.failureReason = failureReason;
    this.failureCategory = failureCategory || failureAnalysis?.failureCategory || null;
    this.evaluationExplanation = evaluationExplanation || failureReason || actualBehavior || null;
    this.inputSubmitted = inputSubmitted;
    this.expectedBehavior = expectedBehavior;
    this.actualResponse = actualResponse || stdout;
    this.actualBehavior = actualBehavior;
    this.steps = steps;
    this.logs = logs;
    this.failureAnalysis = failureAnalysis;
    this.violations = violations;
    this.sandboxMetadata = sandboxMetadata;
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
      agentSource: this.agentSource,
      repository: this.repository,
      branch: this.branch,
      agentWorkspace: this.agentWorkspace,
      adapter: this.adapter,
      executionTimeMs: this.executionTimeMs,
      exitCode: this.exitCode,
      stdout: this.stdout,
      stderr: this.stderr,
      toolCalls: this.toolCalls,
      failureReason: this.failureReason,
      failureCategory: this.failureCategory,
      evaluationExplanation: this.evaluationExplanation,
      inputSubmitted: this.inputSubmitted,
      expectedBehavior: this.expectedBehavior,
      actualResponse: this.actualResponse,
      actualBehavior: this.actualBehavior,
      steps: this.steps,
      logs: this.logs,
      failureAnalysis: this.failureAnalysis,
      violations: this.violations,
      sandboxMetadata: this.sandboxMetadata,
      executedAt: this.executedAt,
    };
  }
}

export default TestResult;
