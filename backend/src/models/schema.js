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
  githubAvatar: { type: String, default: null },
  githubConnectedAt: { type: Date, default: null },
}, { timestamps: true });

// 3. Agent Model (Projects & Connected Repositories)
const AgentSchema = new Schema({
  organizationId: { type: Schema.Types.ObjectId, ref: 'Organization' },
  userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  name: { type: String, required: true, index: true },
  owner: { type: String },
  repoName: { type: String },
  fullName: { type: String },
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
  manifest: { type: Schema.Types.Mixed },
  crux: { type: Schema.Types.Mixed, default: null },
  cruxHistory: { type: [Schema.Types.Mixed], default: [] },
}, { timestamps: true });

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
  scenarioId: { type: String, required: true, unique: true, index: true },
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
  scenarioId: { type: String, index: true },
  scenarioTitle: { type: String },
  status: { type: String, default: 'QUEUED', index: true }, // QUEUED, RUNNING, COMPLETED, FAILED, STOPPED
  totalScenarios: { type: Number, default: 0 },
  completedScenarios: { type: Number, default: 0 },
  passedScenarios: { type: Number, default: 0 },
  failedScenarios: { type: Number, default: 0 },
  errorScenarios: { type: Number, default: 0 },
  timeoutScenarios: { type: Number, default: 0 },
  reliabilityScore: { type: Number, default: 0 },
  executionTimeMs: { type: Number, default: 0 },
  toolCallsCount: { type: Number, default: 0 },
  safetyViolations: { type: Number, default: 0 },
  criticalViolations: { type: Number, default: 0 },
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
  sandboxRunId: { type: String, index: true },
  agentVersionId: { type: String },
  status: { type: String, default: 'PENDING', index: true }, // PASSED, FAILED, TIMEOUT, ERROR, SANDBOX_UNAVAILABLE
  executionTimeMs: { type: Number, default: 0 },
  exitCode: { type: Number },
  stdout: { type: String },
  stderr: { type: String },
  failureReason: { type: String },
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

// Create Mongoose models with reuse safeguard
export const Organization = mongoose.models.Organization || mongoose.model('Organization', OrganizationSchema);
export const User = mongoose.models.User || mongoose.model('User', UserSchema);
export const Agent = mongoose.models.Agent || mongoose.model('Agent', AgentSchema);
export const AgentVersion = mongoose.models.AgentVersion || mongoose.model('AgentVersion', AgentVersionSchema);
export const TestScenario = mongoose.models.TestScenario || mongoose.model('TestScenario', TestScenarioSchema);
export const TestRun = mongoose.models.TestRun || mongoose.model('TestRun', TestRunSchema);
export const ScenarioRun = mongoose.models.ScenarioRun || mongoose.model('ScenarioRun', ScenarioRunSchema);
export const ExecutionStep = mongoose.models.ExecutionStep || mongoose.model('ExecutionStep', ExecutionStepSchema);
export const ToolCall = mongoose.models.ToolCall || mongoose.model('ToolCall', ToolCallSchema);
export const SafetyViolation = mongoose.models.SafetyViolation || mongoose.model('SafetyViolation', SafetyViolationSchema);
export const FailureAnalysis = mongoose.models.FailureAnalysis || mongoose.model('FailureAnalysis', FailureAnalysisSchema);
export const ReliabilityScore = mongoose.models.ReliabilityScore || mongoose.model('ReliabilityScore', ReliabilityScoreSchema);
export const SandboxRun = mongoose.models.SandboxRun || mongoose.model('SandboxRun', SandboxRunSchema);
export const EvaluationScorecard = mongoose.models.EvaluationScorecard || mongoose.model('EvaluationScorecard', EvaluationScorecardSchema);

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
};

