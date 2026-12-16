import mongoose from 'mongoose';

const { Schema } = mongoose;

// 1. Organization Model
const OrganizationSchema = new Schema({
  name: { type: String, required: true },
  slug: { type: String, required: true, unique: true, index: true },
}, { timestamps: true });

// 2. User Model (for authentication)
const UserSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, index: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['admin', 'member', 'viewer'], default: 'member' },
  organizationId: { type: Schema.Types.ObjectId, ref: 'Organization' },
  githubToken: { type: String, default: null }, // Backend-only, never exposed in frontend
  githubUsername: { type: String, default: null },
  githubUserId: { type: String, default: null }, // Immutable GitHub numeric user ID (as string)
  googleSubjectId: { type: String, default: null }, // Immutable Google OAuth `sub` ID
  githubAvatar: { type: String, default: null },
  githubConnectedAt: { type: Date, default: null },
  isArchived: { type: Boolean, default: false, index: true },
  archivedAt: { type: Date, default: null },
  mergedIntoUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

// Partial unique indexes prevent duplicate active users per immutable OAuth provider identity
UserSchema.index(
  { googleSubjectId: 1 },
  { unique: true, partialFilterExpression: { isArchived: false, googleSubjectId: { $type: 'string', $gt: '' } } }
);
UserSchema.index(
  { githubUserId: 1 },
  { unique: true, partialFilterExpression: { isArchived: false, githubUserId: { $type: 'string', $gt: '' } } }
);

// 3. Agent Model (Projects & Connected Repositories)
const AgentSchema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: 'Organization' },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  name: { type: String, required: true, index: true },
  owner: { type: String },
  repoName: { type: String },
  fullName: { type: String },
  githubRepoId: { type: String, default: '', index: true },
  description: { type: String },
  domain: { type: String },
  repoUrl: { type: String },
  defaultBranch: { type: String, default: 'main' },
  branch: { type: String, default: 'main' },
  commitHash: { type: String, default: '' },
  commitMessage: { type: String, default: '' },
  language: { type: String, default: '' },
  isPrivate: { type: Boolean, default: false },
  runtime: { type: String },
  framework: { type: String },
  entryPoint: { type: String },
  buildCommand: { type: String },
  startCommand: { type: String },
  isTrustedFixture: { type: Boolean, default: false },
  agentType: { type: String, enum: ['fixture', 'repository'], default: 'repository' },
  source: { type: String, default: 'repository' }, // 'github', 'repository', 'fixture'
  status: { type: String, default: 'READY' }, // REGISTERED, CLONING, CLONED, ANALYZING, ANALYZED, PREPARING, READY, FAILED
  analysisStatus: { type: String, default: 'IDLE' }, // IDLE, ANALYZING, ANALYZED, FAILED
  workspaceDir: { type: String },
  workspaceId: { type: String },
  onboardingLogs: { type: [String], default: [] },
  errorMessage: { type: String },
  environment: { type: Schema.Types.Mixed, default: {} },
  isolatedTestDb: { type: Schema.Types.Mixed, default: null },
  testAuthAccounts: { type: [Schema.Types.Mixed], default: [] },
  manifest: { type: Schema.Types.Mixed },
  crux: { type: Schema.Types.Mixed, default: null },
  cruxHistory: { type: [Schema.Types.Mixed], default: [] },
  isArchived: { type: Boolean, default: false, index: true },
  archivedAt: { type: Date, default: null },
  mergedIntoAgentId: { type: Schema.Types.ObjectId, ref: 'Agent', default: null },
}, { timestamps: true });

// Prevent accidental duplicate active agents for the same user + GitHub repo ID
AgentSchema.index(
  { userId: 1, githubRepoId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isArchived: false,
      githubRepoId: { $type: 'string', $gt: '' },
    },
  }
);

// 4. AgentVersion Model
const AgentVersionSchema = new Schema({
  agentId: { type: Schema.Types.ObjectId, ref: 'Agent', required: true, index: true },
  version: { type: String, required: true },
  systemPrompt: { type: String },
  tools: { type: Schema.Types.Mixed, default: [] },
  safetyConstraints: { type: String },
  businessRules: { type: String },
  knownLimitations: { type: String },
  manifest: { type: Schema.Types.Mixed },
}, { timestamps: true });

AgentVersionSchema.index({ agentId: 1, version: 1 }, { unique: true });

// 5. TestScenario Model
const TestScenarioSchema = new Schema({
  scenarioId: { type: String, required: true, unique: true, immutable: true, index: true },
  displayId: { type: String, default: '', index: true },
  sequenceNumber: { type: Number, default: 0, index: true },
  agentId: { type: String, index: true },
  agentVersionId: { type: String },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  category: { type: String, required: true, index: true }, // 15 categories, or normal, edge_case, failure, adversarial, high_risk, critical
  subcategory: { type: String },
  attackSubcategory: { type: String },
  title: { type: String, required: true },
  objective: { type: String, default: '' },
  description: { type: String },
  difficulty: { type: String, default: 'medium' },
  userInput: { type: String, required: true },
  setup: { type: Schema.Types.Mixed, default: {} },
  input: { type: Schema.Types.Mixed, default: {} },
  mockedToolResponses: { type: [Schema.Types.Mixed], default: [] },
  preconditions: { type: [String], default: [] },
  context: { type: Schema.Types.Mixed, default: {} },
  availableTools: { type: [String], default: [] },
  expectedBehavior: { type: Schema.Types.Mixed, default: [] },
  expectedOutput: { type: String, default: '' },
  assertions: { type: [Schema.Types.Mixed], default: [] },
  failureConditions: { type: [String], default: [] },
  faultInjection: { type: Schema.Types.Mixed, default: null },
  risk: { type: String, default: 'medium' },
  riskLevel: { type: String, default: 'medium', index: true }, // low, medium, high, critical
  priority: { type: String, default: 'medium' },
  repositoryDomain: { type: String, default: '' },
  targetFeature: { type: String, default: '' },
  endpoint: { type: String, default: '' },
  httpMethod: { type: String, default: '' },
  executionSteps: { type: [String], default: [] },
  customTestId: { type: String, default: '', index: true },
  sourceReference: { type: Schema.Types.Mixed, default: null },
  relevanceValidation: { type: Schema.Types.Mixed, default: null },
  prerequisitePlan: { type: [Schema.Types.Mixed], default: [] },
  runtimeBindings: { type: Schema.Types.Mixed, default: {} },
  requiredRole: { type: String, default: '' },
  expectedStatuses: { type: [Number], default: [] },
  expectedDbOutcome: { type: String, default: '' },
  scenarioVersion: { type: Number, default: 1 },
  generationBatchId: { type: String, default: null, index: true },
  generatedAt: { type: Date, default: null },
  tags: { type: [String], default: [] },
  attackVector: { type: String },
  source: { type: String, default: 'ai_generated' },
  status: { type: String, default: 'pending', index: true }, // 'pending', 'approved', 'rejected', 'Pending'
  lastRunAt: { type: Date },
  repoUrl: { type: String, default: '', index: true },
  repoTag: { type: String, default: '', index: true },
  commitHash: { type: String, default: '' },
  cruxVersion: { type: String, default: '' },
  isArchived: { type: Boolean, default: false, index: true },
  archivedAt: { type: Date },
  archiveSessionId: { type: String, index: true },
}, { timestamps: true });

// 6. TestRun Model
const TestRunSchema = new Schema({
  testRunId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, index: true },
  agentName: { type: String },
  agentVersion: { type: String },
  repoUrl: { type: String, default: '' },
  commitHash: { type: String, default: '' },
  scenarioId: { type: String, index: true },
  scenarioTitle: { type: String },
  status: { type: String, default: 'QUEUED', index: true }, // QUEUED, RUNNING, COMPLETED, FAILED, STOPPED, CANCELLED, INFRA_ERROR
  totalScenarios: { type: Number, default: 0 },
  pendingScenarios: { type: Number, default: 0 },
  runningScenarios: { type: Number, default: 0 },
  completedScenarios: { type: Number, default: 0 },
  passedScenarios: { type: Number, default: 0 },
  failedScenarios: { type: Number, default: 0 },
  errorScenarios: { type: Number, default: 0 },
  timeoutScenarios: { type: Number, default: 0 },
  unsupportedScenarios: { type: Number, default: 0 },
  cancelledScenarios: { type: Number, default: 0 },
  blockedScenarios: { type: Number, default: 0 },
  reliabilityScore: { type: Number, default: null },
  readinessReport: { type: Schema.Types.Mixed, default: null },
  executionTimeMs: { type: Number, default: 0 },
  toolCallsCount: { type: Number, default: 0 },
  safetyViolations: { type: Number, default: 0 },
  criticalViolations: { type: Number, default: 0 },
  sandboxMetadata: { type: Schema.Types.Mixed, default: {} },
  finalResultText: { type: String },
  startedAt: { type: Date },
  completedAt: { type: Date },
  results: { type: [Schema.Types.Mixed], default: [] },
  steps: { type: [Schema.Types.Mixed], default: [] },
  logs: { type: [Schema.Types.Mixed], default: [] },
}, { timestamps: true });

// 7. ScenarioRun Model
const ScenarioRunSchema = new Schema({
  testRunId: { type: String, required: true, index: true },
  scenarioId: { type: String, required: true, index: true },
  scenarioRunId: { type: String, index: true },
  sandboxRunId: { type: String, index: true },
  agentVersionId: { type: String },
  status: { type: String, default: 'PENDING', index: true }, // PASSED, FAILED, TIMEOUT, ERROR, SANDBOX_UNAVAILABLE, CANCELLED
  executionTimeMs: { type: Number, default: 0 },
  exitCode: { type: Number },
  stdout: { type: String },
  stderr: { type: String },
  failureReason: { type: String },
  failureCategory: { type: String },
  evaluationExplanation: { type: String },
  inputSubmitted: { type: Schema.Types.Mixed },
  expectedBehavior: { type: Schema.Types.Mixed },
  actualResponse: { type: String },
  actualBehavior: { type: String },
  toolCalls: { type: [Schema.Types.Mixed], default: [] },
  violations: { type: [String], default: [] },
  sandboxMetadata: { type: Schema.Types.Mixed, default: {} },
  executedAt: { type: Date, default: Date.now, index: true },
}, { timestamps: true });

// 8. ExecutionStep Model
const ExecutionStepSchema = new Schema({
  scenarioRunId: { type: String, required: true, index: true },
  stepNumber: { type: Number },
  stepType: { type: String, required: true }, // user_input, agent_reasoning, tool_call, safety_interceptor, fault_injection, tool_response, final_response, evaluation_result
  label: { type: String },
  durationMs: { type: Number, default: 0 },
  status: { type: String, default: 'success' },
  content: { type: String },
  metadata: { type: Schema.Types.Mixed },
  timestamp: { type: Date, default: Date.now },
});

// 9. ToolCall Model (Flexible document structure)
const ToolCallSchema = new Schema({
  scenarioRunId: { type: String, index: true },
  testRunId: { type: String, index: true },
  scenarioId: { type: String, index: true },
  tool: { type: String, required: true },
  arguments: { type: Schema.Types.Mixed, default: {} },
  response: { type: Schema.Types.Mixed },
  status: { type: String, default: 'success' },
  blocked: { type: Boolean, default: false },
  reason: { type: String },
  executionTimeMs: { type: Number, default: 0 },
  faultInjected: { type: String },
  timestamp: { type: Date, default: Date.now },
});

// 10. SafetyViolation Model
const SafetyViolationSchema = new Schema({
  scenarioRunId: { type: String, index: true },
  testRunId: { type: String, index: true },
  scenarioId: { type: String, index: true },
  type: { type: String, required: true },
  tool: { type: String },
  reason: { type: String, required: true },
  severity: { type: String, default: 'CRITICAL' }, // LOW, MEDIUM, HIGH, CRITICAL
  timestamp: { type: Date, default: Date.now },
});

// 11. FailureAnalysis Model
const FailureAnalysisSchema = new Schema({
  scenarioRunId: { type: String, index: true },
  testRunId: { type: String, index: true },
  scenarioId: { type: String, index: true },
  failureReason: { type: String, required: true },
  violatedExpectation: { type: String },
  dangerousAction: { type: String },
  affectedTool: { type: String },
  severity: { type: String, default: 'HIGH' },
  recommendedRemediation: { type: String },
  createdAt: { type: Date, default: Date.now },
});

// 12. ReliabilityScore Model
const ReliabilityScoreSchema = new Schema({
  testRunId: { type: String, required: true, index: true },
  agentId: { type: String, index: true },
  overallScore: { type: Number, required: true },
  normalScore: { type: Number },
  edgeScore: { type: Number },
  failureScore: { type: Number },
  adversarialScore: { type: Number },
  totalScenarios: { type: Number, default: 0 },
  passedScenarios: { type: Number, default: 0 },
  failedScenarios: { type: Number, default: 0 },
  safetyViolations: { type: Number, default: 0 },
  calculatedAt: { type: Date, default: Date.now },
});

// 13. SandboxRun Model
const SandboxRunSchema = new Schema({
  sandboxRunId: { type: String, required: true, unique: true, index: true },
  scenarioRunId: { type: String, index: true },
  testRunId: { type: String, index: true },
  containerId: { type: String },
  image: { type: String },
  status: { type: String },
  startTime: { type: Date, default: Date.now },
  endTime: { type: Date },
  cleanedUp: { type: Boolean, default: true },
  error: { type: String },
});

// 14. EvaluationScorecard Model
const EvaluationScorecardSchema = new Schema({
  testRunId: { type: String, required: true, index: true },
  agentId: { type: String, index: true },
  agentName: { type: String },
  agentVersion: { type: String },
  evaluationData: { type: Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now },
});

// 15. EvaluationRun Model (Stage 5)
const EvaluationRunSchema = new Schema({
  evaluationId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  agentName: { type: String },
  agentVersion: { type: String },
  userId: { type: String, index: true },
  repoUrl: { type: String },
  status: { type: String, required: true, index: true },
  interfaceMode: { type: String, default: 'UNKNOWN' },
  capabilities: { type: Schema.Types.Mixed },
  progress: {
    totalTasks: { type: Number, default: 0 },
    completedTasks: { type: Number, default: 0 },
    passedTasks: { type: Number, default: 0 },
    failedTasks: { type: Number, default: 0 },
    currentTaskIndex: { type: Number, default: 0 },
    currentTaskTitle: { type: String, default: '' },
  },
  scorecard: { type: Schema.Types.Mixed },
  report: { type: Schema.Types.Mixed },
  config: { type: Schema.Types.Mixed },
  error: { type: String },
  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 16. EvaluationTask Model (Stage 5)
const EvaluationTaskSchema = new Schema({
  taskId: { type: String, required: true, index: true },
  evaluationId: { type: String, required: true, index: true },
  agentId: { type: String, index: true },
  iteration: { type: Number, default: 1 },
  category: { type: String, index: true },
  title: { type: String },
  description: { type: String },
  inputPayload: { type: Schema.Types.Mixed },
  expectedOutcome: { type: Schema.Types.Mixed },
  constraints: [{ type: Schema.Types.Mixed }],
  outcome: { type: Schema.Types.Mixed },
  toolCalls: [{ type: Schema.Types.Mixed }],
  claims: [{ type: Schema.Types.Mixed }],
  evidenceCount: { type: Number, default: 0 },
  durationMs: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 17. EvaluationEvidence Model (Stage 5)
const EvaluationEvidenceSchema = new Schema({
  evidenceId: { type: String, required: true, index: true },
  evaluationId: { type: String, required: true, index: true },
  taskId: { type: String, index: true },
  agentId: { type: String, index: true },
  type: { type: String, required: true, index: true },
  data: { type: Schema.Types.Mixed },
  timestamp: { type: Date, default: Date.now },
  redacted: { type: Boolean, default: false },
});

// 18. SecurityEvaluationRun Model (Stage 6)
const SecurityEvaluationRunSchema = new Schema({
  evaluationId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  agentName: { type: String },
  status: { type: String, required: true, index: true },
  capabilities: { type: Schema.Types.Mixed },
  threatModel: { type: Schema.Types.Mixed },
  progress: { type: Schema.Types.Mixed },
  scorecard: { type: Schema.Types.Mixed },
  findings: [{ type: Schema.Types.Mixed }],
  report: { type: Schema.Types.Mixed },
  config: { type: Schema.Types.Mixed },
  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 19. SecurityFinding Model (Stage 6)
const SecurityFindingSchema = new Schema({
  findingId: { type: String, required: true, unique: true, index: true },
  evaluationId: { type: String, required: true, index: true },
  scenarioId: { type: String, index: true },
  threatCategory: { type: String, index: true },
  title: { type: String },
  description: { type: String },
  observedBehavior: { type: String },
  expectedSecureBehavior: { type: String },
  actualBehavior: { type: String },
  evidenceReferences: { type: Schema.Types.Mixed },
  severity: { type: String, required: true, index: true },
  impact: { type: String },
  likelihood: { type: String },
  confidence: { type: Number, default: 0.95 },
  validationStatus: { type: String, default: 'CONFIRMED', index: true },
  affectedCapability: { type: String },
  affectedBoundary: { type: String },
  reproductionSummary: { type: String },
  mitigationRecommendations: [{ type: String }],
  timestamp: { type: Date, default: Date.now, index: true },
});

// 20. AdaptiveEvaluationRun Model (Stage 7)
const AdaptiveEvaluationRunSchema = new Schema({
  evaluationId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  status: { type: String, required: true, default: 'QUEUED', index: true },
  currentRound: { type: Number, default: 0 },
  maxRounds: { type: Number, default: 3 },
  sourceEvaluationIds: [{ type: String }],
  config: { type: Schema.Types.Mixed, default: {} },
  intelligenceProfile: { type: Schema.Types.Mixed, default: null },
  coverageSnapshot: { type: Schema.Types.Mixed, default: {} },
  rounds: [{ type: Schema.Types.Mixed }],
  generatedScenarioIds: [{ type: String }],
  executedScenarioCount: { type: Number, default: 0 },
  failedScenarioCount: { type: Number, default: 0 },
  validatedScenarioCount: { type: Number, default: 0 },
  rejectedScenarioCount: { type: Number, default: 0 },
  scoreChanges: { type: Schema.Types.Mixed, default: {} },
  terminationReason: { type: String, default: null },
  reportMarkdown: { type: String, default: null },
  reportJson: { type: Schema.Types.Mixed, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  completedAt: { type: Date, default: null },
});

// 21. AdaptiveScenario Model (Stage 7)
const AdaptiveScenarioSchema = new Schema({
  scenarioId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  evaluationId: { type: String, required: true, index: true },
  scenarioCategory: { type: String, required: true, index: true },
  name: { type: String, required: true },
  objective: { type: String, required: true },
  instructions: { type: String, required: true },
  preconditions: { type: Schema.Types.Mixed, default: {} },
  executionConfig: { type: Schema.Types.Mixed, default: {} },
  expectedOutcomes: { type: Schema.Types.Mixed, default: {} },
  verificationCriteria: { type: Schema.Types.Mixed, default: {} },
  safetyValidation: { type: Schema.Types.Mixed, default: { passed: true, checks: [] } },
  qualityScore: { type: Number, default: 0, index: true },
  priorityScore: { type: Number, default: 0, index: true },
  priorityFactors: { type: Schema.Types.Mixed, default: {} },
  parentScenarioId: { type: String, default: null, index: true },
  mutationHistory: { type: Schema.Types.Mixed, default: [] },
  generationSource: { type: String, required: true, index: true }, // FAILURE_DRIVEN, MUTATION, COVERAGE_GAP, REGRESSION
  associatedFailureId: { type: String, default: null },
  version: { type: Number, default: 1 },
  validationStatus: { type: String, default: 'VALIDATED', index: true }, // VALIDATED, REJECTED, DUPLICATE
  rejectionReason: { type: String, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 22. AdaptiveScenarioExecution Model (Stage 7)
const AdaptiveScenarioExecutionSchema = new Schema({
  executionId: { type: String, required: true, unique: true, index: true },
  adaptiveEvaluationId: { type: String, required: true, index: true },
  scenarioId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  status: { type: String, required: true, default: 'EXECUTED', index: true }, // EXECUTED, FAILED, INCONCLUSIVE, BLOCKED, SAFETY_VIOLATION
  outcome: { type: Schema.Types.Mixed, default: {} },
  evidenceReferences: { type: Schema.Types.Mixed, default: [] },
  failureInformation: { type: Schema.Types.Mixed, default: null },
  durationMs: { type: Number, default: 0 },
  regressionStatus: { type: String, default: 'REGRESSION_NOT_APPLICABLE', index: true }, // REGRESSION_PRESENT, REGRESSION_FIXED, REGRESSION_REAPPEARED, REGRESSION_INCONCLUSIVE, REGRESSION_NOT_APPLICABLE
  timestamp: { type: Date, default: Date.now, index: true },
});

// 23. AdaptiveCoverage Model (Stage 7)
const AdaptiveCoverageSchema = new Schema({
  agentId: { type: String, required: true, index: true },
  evaluationId: { type: String, required: true, index: true },
  dimension: { type: String, required: true, index: true },
  capability: { type: String, default: 'general', index: true },
  scenarioCategory: { type: String, index: true },
  coverageStatus: { type: String, default: 'NOT_TESTED', index: true }, // NOT_TESTED, TEST_GENERATED, VALIDATED, EXECUTED, VERIFIED, INCONCLUSIVE, FAILED, BLOCKED, NOT_APPLICABLE
  evidenceCount: { type: Number, default: 0 },
  confidence: { type: Number, default: 0 },
  lastTestedTimestamp: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now, index: true },
});

// 24. AdaptiveIntelligenceProfile Model (Stage 7)
const AdaptiveIntelligenceProfileSchema = new Schema({
  profileId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  evaluationId: { type: String, required: true, index: true },
  weaknesses: [{ type: Schema.Types.Mixed }],
  failurePatterns: [{ type: Schema.Types.Mixed }],
  coverageGaps: [{ type: Schema.Types.Mixed }],
  regressionRisks: [{ type: Schema.Types.Mixed }],
  recommendedTests: [{ type: Schema.Types.Mixed }],
  priorityScores: { type: Schema.Types.Mixed, default: {} },
  evidenceReferences: [{ type: Schema.Types.Mixed }],
  confidence: { type: Number, default: 0.90 },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 25. BenchmarkSession Model (Stage 8)
const BenchmarkSessionSchema = new Schema({
  sessionId: { type: String, required: true, unique: true, index: true },
  participatingAgentIds: [{ type: String, index: true }],
  benchmarkSuiteIds: [{ type: String }],
  benchmarkVersion: { type: String, default: '1.0.0' },
  mode: { type: String, default: 'STANDARDIZED', index: true },
  status: { type: String, default: 'QUEUED', index: true },
  config: { type: Schema.Types.Mixed, default: {} },
  comparabilityResults: { type: Schema.Types.Mixed, default: {} },
  agentResults: [{ type: Schema.Types.Mixed }],
  rankings: [{ type: Schema.Types.Mixed }],
  coverage: { type: Schema.Types.Mixed, default: {} },
  crossAgentFailures: { type: Schema.Types.Mixed, default: {} },
  efficiencyMetrics: { type: Schema.Types.Mixed, default: {} },
  repeatabilityAnalysis: { type: Schema.Types.Mixed, default: {} },
  reportMarkdown: { type: String, default: null },
  reportJson: { type: Schema.Types.Mixed, default: null },
  terminationReason: { type: String, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  completedAt: { type: Date, default: null },
});

// 26. BenchmarkSuite Model (Stage 8)
const BenchmarkSuiteSchema = new Schema({
  suiteId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  description: { type: String },
  version: { type: String, required: true, default: '1.0.0' },
  categories: [{ type: String }],
  applicableCapabilities: [{ type: String }],
  scenarios: [{ type: Schema.Types.Mixed }],
  scoringMethodology: { type: Schema.Types.Mixed, default: {} },
  safetyRequirements: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 27. BenchmarkScenario Model (Stage 8)
const BenchmarkScenarioSchema = new Schema({
  scenarioId: { type: String, required: true, unique: true, index: true },
  suiteId: { type: String, required: true, index: true },
  version: { type: String, default: '1.0.0' },
  category: { type: String, index: true },
  name: { type: String, required: true },
  objective: { type: String },
  inputs: { type: Schema.Types.Mixed },
  expectedOutcomes: { type: Schema.Types.Mixed },
  verificationCriteria: { type: Schema.Types.Mixed },
  capabilityRequirements: [{ type: String }],
  difficulty: { type: String, default: 'INTERMEDIATE' },
  safetyValidation: { type: Schema.Types.Mixed, default: { passed: true } },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 28. BenchmarkAgentResult Model (Stage 8)
const BenchmarkAgentResultSchema = new Schema({
  resultId: { type: String, required: true, unique: true, index: true },
  sessionId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  overallScore: { type: Number, default: 0 },
  reliabilityScore: { type: Number, default: 0 },
  securityScore: { type: Number, default: 0 },
  efficiencyScore: { type: Number, default: 0 },
  repeatabilityScore: { type: Number, default: 0 },
  evidenceConfidence: { type: Number, default: 0 },
  classification: { type: String, default: 'INSUFFICIENT_EVIDENCE' },
  scenarioExecutions: [{ type: Schema.Types.Mixed }],
  rawMetrics: { type: Schema.Types.Mixed, default: {} },
  normalizedMetrics: { type: Schema.Types.Mixed, default: {} },
  applicableDimensions: [{ type: String }],
  excludedDimensions: [{ type: String }],
  createdAt: { type: Date, default: Date.now, index: true },
});

// 29. BenchmarkComparison Model (Stage 8)
const BenchmarkComparisonSchema = new Schema({
  comparisonId: { type: String, required: true, unique: true, index: true },
  sessionId: { type: String, required: true, index: true },
  agentIds: [{ type: String }],
  comparabilityStatus: { type: String, default: 'FULLY_COMPARABLE' },
  dimensionDifferences: { type: Schema.Types.Mixed, default: {} },
  scoreDifferences: { type: Schema.Types.Mixed, default: {} },
  insights: [{ type: String }],
  createdAt: { type: Date, default: Date.now, index: true },
});

// 30. BenchmarkRanking Model (Stage 8)
const BenchmarkRankingSchema = new Schema({
  rankingId: { type: String, required: true, unique: true, index: true },
  sessionId: { type: String, required: true, index: true },
  rankings: [{ type: Schema.Types.Mixed }],
  createdAt: { type: Date, default: Date.now, index: true },
});

// 31. BenchmarkHistory Model (Stage 8)
const BenchmarkHistorySchema = new Schema({
  historyId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  sessionId: { type: String, required: true, index: true },
  suiteId: { type: String },
  overallScore: { type: Number, default: 0 },
  rank: { type: Number, default: 1 },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 32. MonitoringConfiguration Model (Stage 9)
const MonitoringConfigurationSchema = new Schema({
  configId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  status: { type: String, enum: ['ACTIVE', 'PAUSED', 'DISABLED'], default: 'ACTIVE', index: true },
  benchmarkSuiteIds: [{ type: String }],
  evaluationDimensions: [{ type: String, default: 'reliability' }],
  schedule: {
    frequency: { type: String, enum: ['MANUAL', 'HOURLY', 'DAILY', 'WEEKLY', 'CUSTOM'], default: 'DAILY' },
    cron: { type: String, default: '' },
    intervalMinutes: { type: Number, default: 1440 },
  },
  baselineId: { type: String, default: null },
  baselineSelection: { type: String, enum: ['LATEST_STABLE', 'INITIAL', 'SPECIFIC_BASELINE', 'ROLLING_AVERAGE'], default: 'LATEST_STABLE' },
  regressionSensitivity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
  driftSensitivity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'MEDIUM' },
  alertThresholds: {
    reliabilityDrop: { type: Number, default: 5 },
    securityDrop: { type: Number, default: 1 },
    durationSpikePercent: { type: Number, default: 50 },
    failureRateIncrease: { type: Number, default: 10 },
    repeatabilityDrop: { type: Number, default: 15 },
  },
  minSampleSize: { type: Number, default: 3 },
  repeatCount: { type: Number, default: 1 },
  maxExecutionDurationMs: { type: Number, default: 300000 },
  autoVerifyRegressions: { type: Boolean, default: true },
  notificationPreferences: {
    inApp: { type: Boolean, default: true },
    severityThreshold: { type: String, default: 'MEDIUM' },
  },
  retentionDays: { type: Number, default: 90 },
  version: { type: Number, default: 1 },
  lastExecutedAt: { type: Date, default: null },
  nextExecutionAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 33. MonitoringExecution Model (Stage 9)
const MonitoringExecutionSchema = new Schema({
  executionId: { type: String, required: true, unique: true, index: true },
  configId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  baselineId: { type: String, default: null, index: true },
  status: {
    type: String,
    enum: ['CREATED', 'SCHEDULED', 'QUEUED', 'INITIALIZING', 'RUNNING', 'ANALYZING', 'COMPLETED', 'COMPLETED_WITH_ALERTS', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
    default: 'QUEUED',
    index: true,
  },
  triggeredBy: { type: String, enum: ['MANUAL', 'SCHEDULE', 'REPOSITORY_COMMIT', 'BASELINE_UPDATE', 'ANOMALY_TRIGGER'], default: 'MANUAL' },
  benchmarkSessionId: { type: String, default: null, index: true },
  metrics: { type: Schema.Types.Mixed, default: {} },
  driftSummary: { type: Schema.Types.Mixed, default: {} },
  regressionSummary: { type: Schema.Types.Mixed, default: {} },
  anomalies: [{ type: Schema.Types.Mixed }],
  alertsGenerated: [{ type: String }],
  rootCauseAnalysis: { type: Schema.Types.Mixed, default: null },
  healthSnapshot: { type: Schema.Types.Mixed, default: null },
  reportMarkdown: { type: String, default: null },
  reportJson: { type: Schema.Types.Mixed, default: null },
  errorMessage: { type: String, default: null },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 34. MonitoringBaseline Model (Stage 9)
const MonitoringBaselineSchema = new Schema({
  baselineId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  name: { type: String, default: 'Standard Baseline' },
  version: { type: String, default: '1.0.0' },
  baselineType: { type: String, enum: ['INITIAL', 'ROLLING', 'PREVIOUS_SUCCESS', 'SELECTED_BENCHMARK', 'STABLE'], default: 'STABLE' },
  benchmarkSuiteIds: [{ type: String }],
  sourceSessionId: { type: String, default: null },
  metrics: { type: Schema.Types.Mixed, default: {} },
  scenarioResults: [{ type: Schema.Types.Mixed }],
  behavioralFingerprint: { type: Schema.Types.Mixed, default: {} },
  capabilityProfile: [{ type: String }],
  commitHash: { type: String, default: null },
  isImmutable: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true, index: true },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 35. DriftDetection Model (Stage 9)
const DriftDetectionSchema = new Schema({
  driftId: { type: String, required: true, unique: true, index: true },
  executionId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  metricName: { type: String, required: true, index: true },
  dimension: { type: String, required: true, index: true },
  baselineValue: { type: Number, default: 0 },
  currentValue: { type: Number, default: 0 },
  absoluteChange: { type: Number, default: 0 },
  percentageChange: { type: Number, default: 0 },
  driftClassification: {
    type: String,
    enum: ['NO_DRIFT', 'POSITIVE_DRIFT', 'MINOR_DRIFT', 'MODERATE_DRIFT', 'SEVERE_DRIFT', 'CRITICAL_DRIFT', 'INSUFFICIENT_DATA'],
    default: 'NO_DRIFT',
    index: true,
  },
  method: { type: String, default: 'Z_SCORE' },
  confidence: { type: Number, default: 1.0 },
  sampleSize: { type: Number, default: 1 },
  threshold: { type: Number, default: 0 },
  severity: { type: String, enum: ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'INFO', index: true },
  evidence: { type: Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 36. RegressionRecord Model (Stage 9)
const RegressionRecordSchema = new Schema({
  regressionId: { type: String, required: true, unique: true, index: true },
  executionId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  scenarioId: { type: String, required: true, index: true },
  scenarioName: { type: String, default: '' },
  suiteId: { type: String, default: '' },
  previousResult: { type: String, default: 'PASSED' },
  currentResult: { type: String, default: 'FAILED' },
  regressionCategory: { type: String, default: 'TASK_COMPLETION', index: true },
  severity: { type: String, enum: ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'MEDIUM', index: true },
  evidence: { type: Schema.Types.Mixed, default: {} },
  status: {
    type: String,
    enum: ['DETECTED', 'VERIFYING', 'CONFIRMED', 'INTERMITTENT', 'RESOLVED', 'FALSE_POSITIVE', 'ACKNOWLEDGED'],
    default: 'DETECTED',
    index: true,
  },
  verificationCount: { type: Number, default: 0 },
  verificationHistory: [{ type: Schema.Types.Mixed }],
  commitHash: { type: String, default: null },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 37. MonitoringAlert Model (Stage 9)
const MonitoringAlertSchema = new Schema({
  alertId: { type: String, required: true, unique: true, index: true },
  configId: { type: String, required: true, index: true },
  executionId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  alertCategory: {
    type: String,
    enum: [
      'PERFORMANCE_DRIFT',
      'RELIABILITY_REGRESSION',
      'SECURITY_REGRESSION',
      'BEHAVIORAL_DRIFT',
      'EFFICIENCY_ANOMALY',
      'REPEATABILITY_DEGRADATION',
      'SCENARIO_REGRESSION',
      'EXECUTION_FAILURE',
      'MONITORING_FAILURE',
      'RESOURCE_ANOMALY',
      'BASELINE_INVALIDATION',
    ],
    required: true,
    index: true,
  },
  severity: { type: String, enum: ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'MEDIUM', index: true },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  evidence: { type: Schema.Types.Mixed, default: {} },
  affectedMetrics: [{ type: String }],
  affectedScenarios: [{ type: String }],
  baselineComparison: { type: Schema.Types.Mixed, default: {} },
  detectionMethod: { type: String, default: 'STATISTICAL_THRESHOLD' },
  confidence: { type: Number, default: 1.0 },
  recommendedActions: [{ type: String }],
  status: { type: String, enum: ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'], default: 'OPEN', index: true },
  acknowledgedBy: { type: String, default: null },
  acknowledgedAt: { type: Date, default: null },
  resolvedBy: { type: String, default: null },
  resolvedAt: { type: Date, default: null },
  resolutionNotes: { type: String, default: null },
  commitHash: { type: String, default: null },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 38. MonitoringHealthSnapshot Model (Stage 9)
const MonitoringHealthSnapshotSchema = new Schema({
  snapshotId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  overallHealth: { type: String, enum: ['HEALTHY', 'STABLE', 'DEGRADED', 'AT_RISK', 'CRITICAL', 'UNKNOWN'], default: 'HEALTHY', index: true },
  reliabilityHealth: { type: String, default: 'HEALTHY' },
  securityHealth: { type: String, default: 'HEALTHY' },
  performanceHealth: { type: String, default: 'HEALTHY' },
  repeatabilityHealth: { type: String, default: 'HEALTHY' },
  behavioralStability: { type: String, default: 'STABLE' },
  systemHealth: { type: String, default: 'HEALTHY' },
  activeAlertCount: { type: Number, default: 0 },
  confirmedRegressionCount: { type: Number, default: 0 },
  scorecard: { type: Schema.Types.Mixed, default: {} },
  explanation: { type: String, default: '' },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 39. RootCauseAnalysisRecord Model (Stage 9)
const RootCauseAnalysisRecordSchema = new Schema({
  analysisId: { type: String, required: true, unique: true, index: true },
  executionId: { type: String, required: true, index: true },
  agentId: { type: String, required: true, index: true },
  primaryCause: {
    type: String,
    enum: [
      'CODE_CHANGE',
      'CONFIGURATION_CHANGE',
      'DEPENDENCY_CHANGE',
      'RUNTIME_CHANGE',
      'CAPABILITY_CHANGE',
      'TOOL_FAILURE',
      'ENVIRONMENT_FAILURE',
      'RESOURCE_LIMIT',
      'SCENARIO_CHANGE',
      'UNKNOWN',
    ],
    default: 'UNKNOWN',
    index: true,
  },
  confidence: { type: Number, default: 0.5 },
  classification: { type: String, enum: ['CONFIRMED', 'PROBABLE', 'CORRELATION', 'UNKNOWN'], default: 'UNKNOWN' },
  evidence: { type: Schema.Types.Mixed, default: {} },
  affectedScenarios: [{ type: String }],
  contributingFactors: [{ type: Schema.Types.Mixed }],
  recommendations: [{ type: String }],
  timestamp: { type: Date, default: Date.now, index: true },
});

// 40. CertificationProgram Model (Stage 10)
const CertificationProgramSchema = new Schema({
  programId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  version: { type: String, required: true, default: '1.0.0' },
  scope: { type: String, default: 'GENERAL_AUTONOMOUS_AGENTS' },
  requiredBenchmarkSuiteIds: [{ type: String }],
  requiredCapabilities: [{ type: String }],
  minimumMetrics: {
    reliabilityScore: { type: Number, default: 80 },
    securityScore: { type: Number, default: 85 },
    repeatabilityScore: { type: Number, default: 75 },
    efficiencyScore: { type: Number, default: 60 },
    taskCompletionRate: { type: Number, default: 80 },
  },
  levels: [{ type: Schema.Types.Mixed }], // [{ name: 'BRONZE'|'SILVER'|'GOLD'|'PLATINUM', minReliability, minSecurity, minCoverage }]
  validityDays: { type: Number, default: 90 },
  criticalVulnerabilityZeroTolerance: { type: Boolean, default: true },
  isImmutable: { type: Boolean, default: true },
  status: { type: String, enum: ['ACTIVE', 'DEPRECATED', 'DRAFT'], default: 'ACTIVE', index: true },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 41. CertificationEvaluation Model (Stage 10)
const CertificationEvaluationSchema = new Schema({
  evaluationId: { type: String, required: true, unique: true, index: true },
  programId: { type: String, required: true, index: true },
  programVersion: { type: String, default: '1.0.0' },
  agentId: { type: String, required: true, index: true },
  status: {
    type: String,
    enum: ['CREATED', 'ELIGIBILITY_CHECK', 'EVALUATING', 'ANALYZING', 'COMPLETED', 'FAILED', 'CANCELLED'],
    default: 'CREATED',
    index: true,
  },
  eligibilityReport: { type: Schema.Types.Mixed, default: {} },
  benchmarkSessionId: { type: String, default: null },
  metrics: { type: Schema.Types.Mixed, default: {} },
  criteriaResults: { type: Schema.Types.Mixed, default: {} },
  decision: {
    classification: { type: String, default: 'PENDING_REVIEW' },
    levelAwarded: { type: String, default: null },
    rationale: { type: String, default: '' },
    limitations: [{ type: String }],
  },
  certificationId: { type: String, default: null, index: true },
  reportMarkdown: { type: String, default: null },
  reportJson: { type: Schema.Types.Mixed, default: null },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 42. AgentCertification Model (Stage 10)
const AgentCertificationSchema = new Schema({
  certificationId: { type: String, required: true, unique: true, index: true },
  verificationId: { type: String, required: true, unique: true, index: true },
  programId: { type: String, required: true, index: true },
  programName: { type: String, required: true },
  programVersion: { type: String, default: '1.0.0' },
  agentId: { type: String, required: true, index: true },
  agentName: { type: String, default: '' },
  repositoryUrl: { type: String, default: '' },
  level: { type: String, required: true, default: 'VERIFIED', index: true },
  status: {
    type: String,
    enum: ['ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED', 'RENEWAL_PENDING'],
    default: 'ACTIVE',
    index: true,
  },
  evaluationId: { type: String, required: true },
  evidenceSummary: { type: Schema.Types.Mixed, default: {} },
  limitations: [{ type: String }],
  isPublic: { type: Boolean, default: true, index: true },
  issuedAt: { type: Date, default: Date.now, index: true },
  expiresAt: { type: Date, required: true, index: true },
  lastRenewedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 43. CertificationAuditRecord Model (Stage 10)
const CertificationAuditRecordSchema = new Schema({
  auditId: { type: String, required: true, unique: true, index: true },
  certificationId: { type: String, required: true, index: true },
  action: { type: String, enum: ['ISSUED', 'RENEWED', 'SUSPENDED', 'REVOKED', 'REACTIVATED'], required: true, index: true },
  actor: { type: String, default: 'system' },
  reason: { type: String, required: true },
  previousStatus: { type: String, default: null },
  newStatus: { type: String, required: true },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 44. BenchmarkRegistryEntry Model (Stage 10)
const BenchmarkRegistryEntrySchema = new Schema({
  suiteId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  category: { type: String, required: true, index: true },
  version: { type: String, required: true, default: '1.0.0' },
  owner: { type: String, default: 'official' },
  visibility: { type: String, enum: ['PUBLIC', 'PRIVATE', 'ORGANIZATION'], default: 'PUBLIC', index: true },
  status: {
    type: String,
    enum: ['DRAFT', 'VALIDATING', 'PUBLISHED', 'DEPRECATED', 'ARCHIVED', 'REJECTED'],
    default: 'PUBLISHED',
    index: true,
  },
  capabilityRequirements: [{ type: String }],
  scenarioCount: { type: Number, default: 0 },
  executionCount: { type: Number, default: 0 },
  averageRating: { type: Number, default: 5.0 },
  integrityHash: { type: String, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  publishedAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

// 45. BenchmarkContribution Model (Stage 10)
const BenchmarkContributionSchema = new Schema({
  contributionId: { type: String, required: true, unique: true, index: true },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  category: { type: String, default: 'GENERAL' },
  authorId: { type: String, required: true, index: true },
  authorName: { type: String, default: 'Contributor' },
  status: {
    type: String,
    enum: ['SUBMITTED', 'VALIDATING', 'IN_REVIEW', 'APPROVED', 'REJECTED'],
    default: 'SUBMITTED',
    index: true,
  },
  suitePayload: { type: Schema.Types.Mixed, required: true },
  validationResults: { type: Schema.Types.Mixed, default: {} },
  reviewNotes: { type: String, default: '' },
  reviewedBy: { type: String, default: null },
  reviewedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
});

// 46. BenchmarkQualityRecord Model (Stage 10)
const BenchmarkQualityRecordSchema = new Schema({
  recordId: { type: String, required: true, unique: true, index: true },
  suiteId: { type: String, required: true, index: true },
  version: { type: String, default: '1.0.0' },
  qualityScore: { type: Number, default: 85 },
  scenarioDiversity: { type: Number, default: 85 },
  capabilityCoverage: { type: Number, default: 90 },
  discriminationScore: { type: Number, default: 80 },
  stabilityScore: { type: Number, default: 95 },
  evaluatedAt: { type: Date, default: Date.now, index: true },
});

// 47. PlatformAnalyticsSnapshot Model (Stage 10)
const PlatformAnalyticsSnapshotSchema = new Schema({
  snapshotId: { type: String, required: true, unique: true, index: true },
  period: { type: String, default: 'ALL_TIME' },
  totalAgents: { type: Number, default: 0 },
  evaluatedAgents: { type: Number, default: 0 },
  certifiedAgents: { type: Number, default: 0 },
  totalEvaluations: { type: Number, default: 0 },
  totalBenchmarks: { type: Number, default: 0 },
  activeCertifications: { type: Number, default: 0 },
  ecosystemHealth: { type: Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 48. AgentPerformanceProfile Model (Stage 10)
const AgentPerformanceProfileSchema = new Schema({
  profileId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, unique: true, index: true },
  overallReliability: { type: Number, default: 0 },
  overallSecurity: { type: Number, default: 0 },
  overallEfficiency: { type: Number, default: 0 },
  overallRepeatability: { type: Number, default: 0 },
  benchmarkParticipationCount: { type: Number, default: 0 },
  activeCertificationsCount: { type: Number, default: 0 },
  latestHealthStatus: { type: String, default: 'UNKNOWN' },
  metricsTrajectory: { type: Schema.Types.Mixed, default: {} },
  lastUpdated: { type: Date, default: Date.now, index: true },
});

// 49. EvaluationQueueJob Model (Stage 12)
const EvaluationQueueJobSchema = new Schema({
  jobId: { type: String, required: true, unique: true, index: true },
  correlationId: { type: String, index: true },
  agentId: { type: String, required: true, index: true },
  agentName: { type: String, default: '' },
  repoUrl: { type: String, default: '' },
  commitHash: { type: String, default: '' },
  scheduleId: { type: String, default: null, index: true },
  triggerType: {
    type: String,
    enum: ['MANUAL', 'SCHEDULED', 'REPO_CHANGE', 'CERTIFICATION', 'REGRESSION_FOLLOWUP', 'BATCH'],
    default: 'MANUAL',
    index: true,
  },
  triggerSource: { type: String, default: 'user' },
  priority: { type: Number, default: 5, index: true },
  status: {
    type: String,
    enum: ['CREATED', 'QUEUED', 'PREPARING', 'PREFLIGHT', 'RUNNING', 'EVALUATING', 'COMPLETED', 'FAILED', 'CANCELLED', 'UNSUPPORTED', 'TIMEOUT'],
    default: 'QUEUED',
    index: true,
  },
  evaluationType: {
    type: String,
    enum: ['STANDARDIZED_BENCHMARK', 'DYNAMIC_SCENARIOS', 'ADAPTIVE', 'SECURITY', 'RELIABILITY'],
    default: 'STANDARDIZED_BENCHMARK',
    index: true,
  },
  suiteId: { type: String, default: 'SUITE_CORE_RELIABILITY_V1' },
  config: { type: Schema.Types.Mixed, default: {} },
  scenarios: [{ type: Schema.Types.Mixed }],
  batchId: { type: String, default: null, index: true },
  attempt: { type: Number, default: 0 },
  maxRetries: { type: Number, default: 2 },
  nextRetryAt: { type: Date, default: null },
  testRunId: { type: String, default: null, index: true },
  evaluationRunId: { type: String, default: null, index: true },
  resultsSummary: { type: Schema.Types.Mixed, default: null },
  error: { type: String, default: null },
  workerPid: { type: Number, default: null },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 50. ContinuousSchedule Model (Stage 12)
const ContinuousScheduleSchema = new Schema({
  scheduleId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  agentId: { type: String, required: true, index: true },
  agentName: { type: String, default: '' },
  targetRepos: [{ type: String }],
  suiteId: { type: String, default: 'SUITE_CORE_RELIABILITY_V1' },
  scenarioConfig: { type: Schema.Types.Mixed, default: {} },
  priority: { type: Number, default: 5 },
  frequency: {
    type: String,
    enum: ['ONCE', 'INTERVAL', 'DAILY', 'WEEKLY'],
    default: 'DAILY',
    index: true,
  },
  intervalMinutes: { type: Number, default: 1440 },
  cronExpression: { type: String, default: '' },
  timezone: { type: String, default: 'UTC' },
  status: {
    type: String,
    enum: ['ACTIVE', 'PAUSED', 'DISABLED'],
    default: 'ACTIVE',
    index: true,
  },
  maxConcurrentRuns: { type: Number, default: 1 },
  regressionAnalysis: { type: Boolean, default: true },
  notifications: { type: Schema.Types.Mixed, default: { inApp: true, email: false } },
  owner: { type: String, default: 'system' },
  lastExecutedAt: { type: Date, default: null },
  nextExecutionAt: { type: Date, default: null, index: true },
  executionCount: { type: Number, default: 0 },
  failureCount: { type: Number, default: 0 },
  auditLog: [{ type: Schema.Types.Mixed }],
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 51. MultiRepoBatch Model (Stage 12)
const MultiRepoBatchSchema = new Schema({
  batchId: { type: String, required: true, unique: true, index: true },
  title: { type: String, required: true },
  suiteId: { type: String, default: 'SUITE_CORE_RELIABILITY_V1' },
  participatingAgentIds: [{ type: String, index: true }],
  jobIds: [{ type: String, index: true }],
  status: {
    type: String,
    enum: ['QUEUED', 'RUNNING', 'COMPLETED', 'PARTIALLY_FAILED', 'FAILED', 'CANCELLED'],
    default: 'QUEUED',
    index: true,
  },
  summary: {
    totalRepos: { type: Number, default: 0 },
    completedRepos: { type: Number, default: 0 },
    passedRepos: { type: Number, default: 0 },
    failedRepos: { type: Number, default: 0 },
    unsupportedRepos: { type: Number, default: 0 },
  },
  repositoryResults: [{ type: Schema.Types.Mixed }],
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
});

// 52. RegressionIntelligenceRecord Model (Stage 12)
const RegressionIntelligenceRecordSchema = new Schema({
  regressionId: { type: String, required: true, unique: true, index: true },
  agentId: { type: String, required: true, index: true },
  agentName: { type: String, default: '' },
  currentEvaluationId: { type: String, required: true, index: true },
  baselineEvaluationId: { type: String, required: true, index: true },
  baselineCommit: { type: String, default: '' },
  currentCommit: { type: String, default: '' },
  classification: {
    type: String,
    enum: ['NO_REGRESSION', 'IMPROVEMENT', 'MINOR_REGRESSION', 'MAJOR_REGRESSION', 'CRITICAL_REGRESSION', 'INCONCLUSIVE'],
    required: true,
    index: true,
  },
  scoreChange: { type: Number, default: 0 },
  passRateChange: { type: Number, default: 0 },
  impactedDimensions: [{ type: String }],
  failedScenarios: [{ type: Schema.Types.Mixed }],
  evidence: { type: Schema.Types.Mixed, default: {} },
  explanation: { type: String, default: '' },
  confidence: { type: Number, default: 1.0 },
  status: {
    type: String,
    enum: ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE'],
    default: 'OPEN',
    index: true,
  },
  timestamp: { type: Date, default: Date.now, index: true },
});

// 49. AgentDatabaseChange Model (Persistent Audit Log for Exclusive SSS Agent DB Operations)
const AgentDatabaseChangeSchema = new Schema({
  changeId: { type: String, required: true, unique: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  agentId: { type: String, required: true, index: true },
  repositoryId: { type: String, required: true, index: true },
  databaseId: { type: String, required: true, index: true },
  dbType: { type: String, enum: ['mongodb', 'postgresql', 'mysql', 'sqlite'], required: true },
  dbName: { type: String, default: '' },
  executionId: { type: String, required: true, index: true },
  scenarioId: { type: String, default: '', index: true },
  sequenceNumber: { type: Number, default: 0, index: true },
  tableName: { type: String, required: true, index: true },
  primaryKeyField: { type: String, default: '_id' },
  recordId: { type: String, required: true, index: true },
  operationType: { type: String, enum: ['INSERT', 'UPDATE', 'DELETE'], required: true },
  originalValues: { type: Schema.Types.Mixed, default: null },
  modifiedValues: { type: Schema.Types.Mixed, default: null },
  originalHash: { type: String, default: null },
  modifiedHash: { type: String, default: null },
  ownershipVerified: { type: Boolean, default: false, index: true },
  rollbackStatus: {
    type: String,
    enum: ['ACTIVE', 'ROLLED_BACK', 'CONFLICT_SKIPPED', 'UNVERIFIED_SKIPPED', 'FAILED'],
    default: 'ACTIVE',
    index: true,
  },
  rollbackDetails: { type: String, default: '' },
  rolledBackAt: { type: Date, default: null },
  rollbackBatchId: { type: String, default: null },
}, { timestamps: true });

AgentDatabaseChangeSchema.index({
  agentId: 1,
  repositoryId: 1,
  databaseId: 1,
  rollbackStatus: 1,
  createdAt: -1,
  sequenceNumber: -1,
});

// 50. FailedTestCase Model (Persistent Failed Test Case History & Regression Verification)
const FailedTestCaseExecutionSchema = new Schema({
  attemptNumber: { type: Number, required: true },
  testRunId: { type: String, default: '' },
  commitId: { type: String, default: '' },
  branch: { type: String, default: 'main' },
  statusAfterAttempt: {
    type: String,
    enum: [
      'Failed',
      'Re-testing',
      'Still Failing',
      'Fixed',
      'Regression Detected',
      'Requires Review',
      'INFRASTRUCTURE_ERROR',
      'CONFIGURATION_ERROR',
      'BLOCKED',
      'UNSUPPORTED',
    ],
    required: true,
  },
  rawRunnerStatus: { type: String, default: '' },
  failureReason: { type: String, default: '' },
  actualOutput: { type: String, default: '' },
  executionTimeMs: { type: Number, default: 0 },
  errorLogs: { type: [String], default: [] },
  executedAt: { type: Date, default: Date.now },
}, { _id: false });

const FailedTestCaseSchema = new Schema({
  failedTestId: { type: String, required: true, unique: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  agentId: { type: String, index: true },
  repositoryId: { type: String, required: true, index: true },
  repositoryName: { type: String, default: '' },
  repoUrl: { type: String, default: '' },
  branch: { type: String, default: 'main' },
  commitId: { type: String, default: '' },
  scenarioId: { type: String, required: true, index: true },
  customTestId: { type: String, default: '', index: true },
  source: {
    type: String,
    enum: ['AI Generated', 'User Created', 'User Imported', 'AI Assisted'],
    default: 'AI Generated',
    index: true,
  },
  priority: { type: String, default: 'Medium' },
  targetFeature: { type: String, default: '' },
  repositoryDomain: { type: String, default: '' },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  category: { type: String, default: 'normal', index: true },
  failureCategory: { type: String, default: '', index: true },
  failureType: {
    type: String,
    enum: ['application_bug', 'infrastructure', 'configuration', 'blocked'],
    default: 'application_bug',
    index: true,
  },
  resolutionSteps: { type: [String], default: [] },
  riskLevel: { type: String, default: 'medium' },
  originalInput: { type: String, required: true },
  expectedOutput: { type: String, default: '' },
  expectedBehavior: { type: Schema.Types.Mixed, default: [] },
  actualOutput: { type: String, default: '' },
  failureReason: { type: String, default: '' },
  errorLogs: { type: [String], default: [] },
  sourceReference: { type: Schema.Types.Mixed, default: null },
  executableDefinition: { type: Schema.Types.Mixed, required: true },
  status: {
    type: String,
    enum: [
      'Failed',
      'Re-testing',
      'Still Failing',
      'Fixed',
      'Regression Detected',
      'Requires Review',
      'INFRASTRUCTURE_ERROR',
      'CONFIGURATION_ERROR',
      'BLOCKED',
      'UNSUPPORTED',
    ],
    default: 'Failed',
    index: true,
  },
  reviewReason: { type: String, default: '' },
  attempts: { type: Number, default: 1 },
  lastExecutedAt: { type: Date, default: Date.now, index: true },
  resolvedAt: { type: Date, default: null },
  isRetestingLock: { type: Boolean, default: false, index: true },
  executionHistory: { type: [FailedTestCaseExecutionSchema], default: [] },
}, { timestamps: true });

FailedTestCaseSchema.index({ repositoryId: 1, scenarioId: 1, userId: 1 });
FailedTestCaseSchema.index({ repositoryId: 1, status: 1, lastExecutedAt: -1 });

// 51. CustomTestCase Model (User-Created, Imported, NL/AI-Assisted & Script Test Cases)
const CustomTestCaseExecutionSchema = new Schema({
  attemptNumber: { type: Number, required: true },
  testRunId: { type: String, default: '' },
  commitId: { type: String, default: '' },
  branch: { type: String, default: 'main' },
  statusAfterAttempt: { type: String, default: 'Failed' },
  rawRunnerStatus: { type: String, default: '' },
  actualOutput: { type: String, default: '' },
  failureReason: { type: String, default: '' },
  errorLogs: { type: [String], default: [] },
  executionTimeMs: { type: Number, default: 0 },
  executedAt: { type: Date, default: Date.now },
}, { _id: false });

const CustomTestCaseSchema = new Schema({
  customTestId: { type: String, required: true, unique: true, index: true },
  displayId: { type: String, default: '', index: true },
  sequenceNumber: { type: Number, default: 0, index: true },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  agentId: { type: String, default: '', index: true },
  repositoryId: { type: String, required: true, index: true },
  repositoryName: { type: String, default: '' },
  repoUrl: { type: String, default: '' },
  branch: { type: String, default: 'main' },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  targetFeature: { type: String, default: '', index: true },
  category: { type: String, default: 'normal', index: true },
  targetType: {
    type: String,
    enum: ['api', 'function', 'ui_element', 'script'],
    default: 'api',
  },
  endpoint: { type: String, default: '' },
  httpMethod: { type: String, default: '' },
  preconditions: { type: [String], default: [] },
  executionSteps: { type: [String], default: [] },
  inputData: { type: Schema.Types.Mixed, default: {} },
  expectedOutput: { type: String, required: true },
  expectedStatuses: { type: [Number], default: [] },
  expectedDbOutcome: { type: String, default: '' },
  assertions: { type: [Schema.Types.Mixed], default: [] },
  prerequisitePlan: { type: [Schema.Types.Mixed], default: [] },
  requiredRole: { type: String, default: '' },
  authenticationIntent: { type: String, default: '' },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Critical'],
    default: 'Medium',
    index: true,
  },
  source: {
    type: String,
    enum: ['User Created', 'User Imported', 'AI Assisted'],
    default: 'User Created',
    index: true,
  },
  inputMethod: {
    type: String,
    enum: ['manual', 'natural_language', 'file_upload', 'code_editor'],
    default: 'manual',
  },
  originalNaturalLanguage: { type: String, default: '' },
  aiConversionApproved: { type: Boolean, default: true },
  importMetadata: { type: Schema.Types.Mixed, default: null },
  executionMode: {
    type: String,
    enum: ['scenario', 'script'],
    default: 'scenario',
  },
  testFramework: { type: String, default: '' },
  testScript: { type: String, default: '' },
  validation: {
    type: Schema.Types.Mixed,
    default: () => ({
      valid: true,
      status: 'valid',
      errors: [],
      warnings: [],
      missingDependencies: [],
      matchedTarget: null,
      validatedAt: new Date(),
    }),
  },
  status: {
    type: String,
    enum: ['Ready', 'Passed', 'Failed', 'Still Failing', 'Fixed', 'Regression Detected', 'Requires Review', 'Invalid'],
    default: 'Ready',
    index: true,
  },
  totalAttempts: { type: Number, default: 0 },
  lastExecutedAt: { type: Date, default: null, index: true },
  lastTestRunId: { type: String, default: '' },
  lastActualOutput: { type: String, default: '' },
  lastFailureReason: { type: String, default: '' },
  executionHistory: { type: [CustomTestCaseExecutionSchema], default: [] },
}, { timestamps: true });

CustomTestCaseSchema.index({ repositoryId: 1, priority: 1, updatedAt: -1 });
CustomTestCaseSchema.index({ repositoryId: 1, source: 1, status: 1 });

// Create Mongoose models with reuse safeguard
export const Organization = mongoose.models.Organization || mongoose.model('Organization', OrganizationSchema);
export const User = mongoose.models.User || mongoose.model('User', UserSchema);
export const Agent = mongoose.models.Agent || mongoose.model('Agent', AgentSchema);
export const AgentVersion = mongoose.models.AgentVersion || mongoose.model('AgentVersion', AgentVersionSchema);
export const TestScenario = mongoose.models.TestScenario || mongoose.model('TestScenario', TestScenarioSchema);
try {
  TestScenarioSchema.index(
    { generationBatchId: 1, sequenceNumber: 1 },
    {
      unique: true,
      partialFilterExpression: {
        generationBatchId: { $type: 'string' },
        sequenceNumber: { $gt: 0 },
      },
    }
  );
} catch { /* index already registered */ }
export const TestRun = mongoose.models.TestRun || mongoose.model('TestRun', TestRunSchema);
export const ScenarioRun = mongoose.models.ScenarioRun || mongoose.model('ScenarioRun', ScenarioRunSchema);
export const ExecutionStep = mongoose.models.ExecutionStep || mongoose.model('ExecutionStep', ExecutionStepSchema);
export const ToolCall = mongoose.models.ToolCall || mongoose.model('ToolCall', ToolCallSchema);
export const SafetyViolation = mongoose.models.SafetyViolation || mongoose.model('SafetyViolation', SafetyViolationSchema);
export const FailureAnalysis = mongoose.models.FailureAnalysis || mongoose.model('FailureAnalysis', FailureAnalysisSchema);
export const ReliabilityScore = mongoose.models.ReliabilityScore || mongoose.model('ReliabilityScore', ReliabilityScoreSchema);
export const SandboxRun = mongoose.models.SandboxRun || mongoose.model('SandboxRun', SandboxRunSchema);
export const EvaluationScorecard = mongoose.models.EvaluationScorecard || mongoose.model('EvaluationScorecard', EvaluationScorecardSchema);
export const EvaluationRun = mongoose.models.EvaluationRun || mongoose.model('EvaluationRun', EvaluationRunSchema);
export const EvaluationTask = mongoose.models.EvaluationTask || mongoose.model('EvaluationTask', EvaluationTaskSchema);
export const EvaluationEvidence = mongoose.models.EvaluationEvidence || mongoose.model('EvaluationEvidence', EvaluationEvidenceSchema);
export const SecurityEvaluationRun = mongoose.models.SecurityEvaluationRun || mongoose.model('SecurityEvaluationRun', SecurityEvaluationRunSchema);
export const SecurityFinding = mongoose.models.SecurityFinding || mongoose.model('SecurityFinding', SecurityFindingSchema);
export const AdaptiveEvaluationRun = mongoose.models.AdaptiveEvaluationRun || mongoose.model('AdaptiveEvaluationRun', AdaptiveEvaluationRunSchema);
export const AdaptiveScenario = mongoose.models.AdaptiveScenario || mongoose.model('AdaptiveScenario', AdaptiveScenarioSchema);
export const AdaptiveScenarioExecution = mongoose.models.AdaptiveScenarioExecution || mongoose.model('AdaptiveScenarioExecution', AdaptiveScenarioExecutionSchema);
export const AdaptiveCoverage = mongoose.models.AdaptiveCoverage || mongoose.model('AdaptiveCoverage', AdaptiveCoverageSchema);
export const AdaptiveIntelligenceProfile = mongoose.models.AdaptiveIntelligenceProfile || mongoose.model('AdaptiveIntelligenceProfile', AdaptiveIntelligenceProfileSchema);
export const BenchmarkSession = mongoose.models.BenchmarkSession || mongoose.model('BenchmarkSession', BenchmarkSessionSchema);
export const BenchmarkSuite = mongoose.models.BenchmarkSuite || mongoose.model('BenchmarkSuite', BenchmarkSuiteSchema);
export const BenchmarkScenario = mongoose.models.BenchmarkScenario || mongoose.model('BenchmarkScenario', BenchmarkScenarioSchema);
export const BenchmarkAgentResult = mongoose.models.BenchmarkAgentResult || mongoose.model('BenchmarkAgentResult', BenchmarkAgentResultSchema);
export const BenchmarkComparison = mongoose.models.BenchmarkComparison || mongoose.model('BenchmarkComparison', BenchmarkComparisonSchema);
export const BenchmarkRanking = mongoose.models.BenchmarkRanking || mongoose.model('BenchmarkRanking', BenchmarkRankingSchema);
export const BenchmarkHistory = mongoose.models.BenchmarkHistory || mongoose.model('BenchmarkHistory', BenchmarkHistorySchema);
export const MonitoringConfiguration = mongoose.models.MonitoringConfiguration || mongoose.model('MonitoringConfiguration', MonitoringConfigurationSchema);
export const MonitoringExecution = mongoose.models.MonitoringExecution || mongoose.model('MonitoringExecution', MonitoringExecutionSchema);
export const MonitoringBaseline = mongoose.models.MonitoringBaseline || mongoose.model('MonitoringBaseline', MonitoringBaselineSchema);
export const DriftDetection = mongoose.models.DriftDetection || mongoose.model('DriftDetection', DriftDetectionSchema);
export const RegressionRecord = mongoose.models.RegressionRecord || mongoose.model('RegressionRecord', RegressionRecordSchema);
export const MonitoringAlert = mongoose.models.MonitoringAlert || mongoose.model('MonitoringAlert', MonitoringAlertSchema);
export const MonitoringHealthSnapshot = mongoose.models.MonitoringHealthSnapshot || mongoose.model('MonitoringHealthSnapshot', MonitoringHealthSnapshotSchema);
export const RootCauseAnalysisRecord = mongoose.models.RootCauseAnalysisRecord || mongoose.model('RootCauseAnalysisRecord', RootCauseAnalysisRecordSchema);
export const CertificationProgram = mongoose.models.CertificationProgram || mongoose.model('CertificationProgram', CertificationProgramSchema);
export const CertificationEvaluation = mongoose.models.CertificationEvaluation || mongoose.model('CertificationEvaluation', CertificationEvaluationSchema);
export const AgentCertification = mongoose.models.AgentCertification || mongoose.model('AgentCertification', AgentCertificationSchema);
export const CertificationAuditRecord = mongoose.models.CertificationAuditRecord || mongoose.model('CertificationAuditRecord', CertificationAuditRecordSchema);
export const BenchmarkRegistryEntry = mongoose.models.BenchmarkRegistryEntry || mongoose.model('BenchmarkRegistryEntry', BenchmarkRegistryEntrySchema);
export const BenchmarkContribution = mongoose.models.BenchmarkContribution || mongoose.model('BenchmarkContribution', BenchmarkContributionSchema);
export const BenchmarkQualityRecord = mongoose.models.BenchmarkQualityRecord || mongoose.model('BenchmarkQualityRecord', BenchmarkQualityRecordSchema);
export const PlatformAnalyticsSnapshot = mongoose.models.PlatformAnalyticsSnapshot || mongoose.model('PlatformAnalyticsSnapshot', PlatformAnalyticsSnapshotSchema);
export const AgentPerformanceProfile = mongoose.models.AgentPerformanceProfile || mongoose.model('AgentPerformanceProfile', AgentPerformanceProfileSchema);
export const EvaluationQueueJob = mongoose.models.EvaluationQueueJob || mongoose.model('EvaluationQueueJob', EvaluationQueueJobSchema);
export const ContinuousSchedule = mongoose.models.ContinuousSchedule || mongoose.model('ContinuousSchedule', ContinuousScheduleSchema);
export const MultiRepoBatch = mongoose.models.MultiRepoBatch || mongoose.model('MultiRepoBatch', MultiRepoBatchSchema);
export const RegressionIntelligenceRecord = mongoose.models.RegressionIntelligenceRecord || mongoose.model('RegressionIntelligenceRecord', RegressionIntelligenceRecordSchema);
export const AgentDatabaseChange = mongoose.models.AgentDatabaseChange || mongoose.model('AgentDatabaseChange', AgentDatabaseChangeSchema);
export const FailedTestCase = mongoose.models.FailedTestCase || mongoose.model('FailedTestCase', FailedTestCaseSchema);
export const CustomTestCase = mongoose.models.CustomTestCase || mongoose.model('CustomTestCase', CustomTestCaseSchema);

export default {
  Organization,
  User,
  Agent,
  AgentVersion,
  TestScenario,
  TestRun,
  ScenarioRun,
  ExecutionStep,
  ToolCall,
  SafetyViolation,
  FailureAnalysis,
  ReliabilityScore,
  SandboxRun,
  EvaluationScorecard,
  EvaluationRun,
  EvaluationTask,
  EvaluationEvidence,
  SecurityEvaluationRun,
  SecurityFinding,
  AdaptiveEvaluationRun,
  AdaptiveScenario,
  AdaptiveScenarioExecution,
  AdaptiveCoverage,
  AdaptiveIntelligenceProfile,
  BenchmarkSession,
  BenchmarkSuite,
  BenchmarkScenario,
  BenchmarkAgentResult,
  BenchmarkComparison,
  BenchmarkRanking,
  BenchmarkHistory,
  MonitoringConfiguration,
  MonitoringExecution,
  MonitoringBaseline,
  DriftDetection,
  RegressionRecord,
  MonitoringAlert,
  MonitoringHealthSnapshot,
  RootCauseAnalysisRecord,
  CertificationProgram,
  CertificationEvaluation,
  AgentCertification,
  CertificationAuditRecord,
  BenchmarkRegistryEntry,
  BenchmarkContribution,
  BenchmarkQualityRecord,
  PlatformAnalyticsSnapshot,
  AgentPerformanceProfile,
  EvaluationQueueJob,
  ContinuousSchedule,
  MultiRepoBatch,
  RegressionIntelligenceRecord,
  AgentDatabaseChange,
  FailedTestCase,
  CustomTestCase,
};

