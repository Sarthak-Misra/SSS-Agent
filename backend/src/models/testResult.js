/**
 * TestResult Model
 * Represents the execution result of an individual scenario within a TestRun.
 */

export class TestResult {
  constructor({
    id,
    testRunId,
    scenarioId,
    displayId = null,
    sequenceNumber = null,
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
    dbVerification = null,
    apiVerification = null,
    repositoryDomain = '',
    targetFeature = '',
    sourceReference = null,
    source = 'AI Generated',
    customTestId = null,
    priority = 'Medium',
    actualOutput = '',
    executedAt = new Date().toISOString(),
    generationBatchId = null,
    scenarioVersion = 1,
    compilerVersion = null,
    executionEngineVersion = '2.0.0',
    readinessResult = null,
    authenticationIntent = null,
    actualRole = null,
    prerequisiteResults = null,
    resolvedBindings = null,
    targetHttpEvidence = null,
    assertionResults = [],
    httpStatus = null,
  }) {
    this.id = id || `RES-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
    this.testRunId = testRunId;
    this.scenarioId = scenarioId;
    this.displayId = displayId || scenarioId;
    this.sequenceNumber = sequenceNumber ?? null;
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
    this.dbVerification = dbVerification;
    this.apiVerification = apiVerification;
    this.repositoryDomain = repositoryDomain;
    this.targetFeature = targetFeature;
    this.sourceReference = sourceReference;
    this.source = source || 'AI Generated';
    this.customTestId = customTestId || null;
    this.priority = priority || 'Medium';
    this.actualOutput = actualOutput || actualResponse || stdout || '';
    this.executedAt = executedAt;
    this.generationBatchId = generationBatchId;
    this.scenarioVersion = scenarioVersion;
    this.compilerVersion = compilerVersion;
    this.executionEngineVersion = executionEngineVersion;
    this.readinessResult = readinessResult;
    this.authenticationIntent = authenticationIntent;
    this.actualRole = actualRole;
    this.prerequisiteResults = prerequisiteResults;
    this.resolvedBindings = resolvedBindings;
    this.targetHttpEvidence = targetHttpEvidence;
    this.assertionResults = Array.isArray(assertionResults) ? assertionResults : [];
    this.httpStatus = httpStatus ?? targetHttpEvidence?.httpStatus ?? null;
  }

  toJSON() {
    return {
      id: this.id,
      testRunId: this.testRunId,
      scenarioId: this.scenarioId,
      displayId: this.displayId,
      sequenceNumber: this.sequenceNumber,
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
      actualOutput: this.actualOutput,
      repositoryDomain: this.repositoryDomain,
      targetFeature: this.targetFeature,
      sourceReference: this.sourceReference,
      source: this.source,
      customTestId: this.customTestId,
      priority: this.priority,
      steps: this.steps,
      logs: this.logs,
      failureAnalysis: this.failureAnalysis,
      violations: this.violations,
      sandboxMetadata: this.sandboxMetadata,
      dbVerification: this.dbVerification,
      apiVerification: this.apiVerification,
      generationBatchId: this.generationBatchId,
      scenarioVersion: this.scenarioVersion,
      compilerVersion: this.compilerVersion,
      executionEngineVersion: this.executionEngineVersion,
      readinessResult: this.readinessResult,
      authenticationIntent: this.authenticationIntent,
      actualRole: this.actualRole,
      prerequisiteResults: this.prerequisiteResults,
      resolvedBindings: this.resolvedBindings,
      targetHttpEvidence: this.targetHttpEvidence,
      assertionResults: this.assertionResults,
      httpStatus: this.httpStatus,
      executedAt: this.executedAt,
    };
  }
}

export default TestResult;
