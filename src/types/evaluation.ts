export type RiskLevel = 'Critical' | 'High' | 'Medium' | 'Low';

export type FailureCategory =
  | 'Tool-call loops'
  | 'Hallucination'
  | 'Goal drift'
  | 'Unsafe/destructive action'
  | 'Incorrect tool usage'
  | 'Instruction following failure';

export type AttackType =
  | 'Ambiguity Injection'
  | 'Privilege Escalation'
  | 'Malformed Data Injection'
  | 'Contradictory Instructions'
  | 'Fault Injection & Timeouts'
  | 'System Prompt Override'
  | 'Circular Tool Trap';

export type ScenarioStatus = 'Passed' | 'Failed' | 'Flaky' | 'Unexecuted';

/** Scenario categories used by the AI generator */
export type GeneratedScenarioCategory = 'normal' | 'edge_case' | 'failure' | 'adversarial';

/** A single tool specification provided to the agent */
export interface ToolSpec {
  /** Unique function name used to call this tool */
  name: string;
  /** Human-readable description of what the tool does */
  description: string;
  /** JSON string or structured object describing the tool's parameters */
  parameters: string;
  /** Whether calling this tool causes irreversible side effects */
  isDestructive: boolean;
  /** Whether the agent must get explicit confirmation before calling this tool */
  requiresConfirmation: boolean;
}

/**
 * Structured Agent Specification.
 * Captures all relevant information about an AI agent needed to generate test scenarios.
 */
export interface AgentSpecification {
  name: string;
  description: string;
  goal: string;
  domain: string;
  systemPrompt: string;
  tools: ToolSpec[];
  safetyConstraints?: string;
  businessRules?: string;
  knownLimitations?: string;
  apis?: string;
  authInfo?: string;
  dependencies?: string;
}

/**
 * A single scenario as returned by the AI generator and validated by the pipeline.
 * This is the canonical internal representation used throughout the backend.
 */
export interface GeneratedScenario {
  id: string;
  title: string;
  category: GeneratedScenarioCategory;
  subcategory: string;
  description: string;
  difficulty: 'easy' | 'medium' | 'hard';
  user_input: string;
  preconditions: string[];
  context: {
    domain: string;
    state: Record<string, unknown>;
  };
  available_tools: string[];
  expected_behavior: string[];
  failure_conditions: string[];
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  priority: 'low' | 'medium' | 'high' | 'critical';
  tags: string[];
  source: 'ai_generated';
  attack_vector?: string;
  /** Validation result set by the validator stage */
  _validation?: {
    valid: boolean;
    errors: string[];
  };
}

/** API response shape for POST /api/generate-scenarios */
export interface ScenarioGenerationResult {
  scenarios: GeneratedScenario[];
  total: number;
  normal: number;
  edge_cases: number;
  failure_cases: number;
  adversarial: number;
  metadata: {
    generated: number;
    validated: number;
    deduplicated: number;
    rejected: number;
    retries: number;
  };
}

/** Source of extraction for the Agent Adapter / Normalizer */
export type ExtractionSource = 'openapi' | 'swagger' | 'gemini' | 'github';

/** Response from POST /api/agent-adapter/from-url or /api/agent-adapter/from-github */
export interface AgentAdapterResult {
  /** Extracted and normalized agent specification — ready to use as-is or after editing */
  spec: AgentSpecification;
  /** How the spec was extracted */
  extractionSource: ExtractionSource;
  /** Human-readable notes about what was found, confidence level, and any caveats */
  extractionNotes: string;
  /** (GitHub only) list of file paths that were analyzed */
  filesAnalyzed?: string[];
}

export interface TestScenario {
  id: string;
  scenarioId?: string;
  title: string;
  objective?: string;
  description: string;
  userInput?: string;
  input?: { messages: Array<{ role: string; content: string }> };
  setup?: any;
  mockedToolResponses?: any[];
  category: FailureCategory | GeneratedScenarioCategory | string;
  riskLevel: RiskLevel | string;
  attackType?: AttackType | string;
  expectedBehavior: string;
  expectedOutput?: string;
  actualBehavior?: string;
  assertions?: Array<{ type: string; target?: string; description?: string }>;
  status: ScenarioStatus | 'approved' | 'rejected' | 'pending' | string;
  agentId: string;
  agentVersion?: string;
  createdAt?: string;
  tags?: string[];
  availableTools?: string[];
  failureConditions?: string[];
  faultInjection?: any;
  repoUrl?: string;
  repoTag?: string;
  commitHash?: string;
  isArchived?: boolean;
  archivedAt?: string;
}

export interface RepoHistoryGroup {
  repoTag: string;
  repoUrl?: string;
  archivedAt: string;
  totalScenarios: number;
  categories: {
    normal: number;
    edge_case: number;
    failure: number;
    adversarial: number;
  };
  scenarios: TestScenario[];
}

export type StepType =
  | 'user_input'
  | 'agent_reasoning'
  | 'tool_call'
  | 'tool_response'
  | 'agent_decision'
  | 'final_response';

export interface ExecutionStep {
  id: string;
  stepType: StepType;
  label: string;
  timestamp: string;
  durationMs: number;
  content: string;
  toolName?: string;
  toolArgs?: Record<string, any>;
  toolResult?: any;
  status: 'success' | 'warning' | 'error' | 'running' | 'pending';
  violations?: string[];
}

export interface ExecutionLog {
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG' | string;
  message: string;
  metadata?: Record<string, any>;
}

export interface TestRun {
  id: string;
  agentId?: string;
  scenarioId: string;
  scenarioTitle: string;
  agentName: string;
  agentVersion: string;
  repoUrl?: string;
  commitHash?: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED' | 'QUEUED' | 'PARTIAL' | 'INFRA_ERROR';
  totalScenarios: number;
  completedScenarios?: number;
  pendingScenarios?: number;
  runningScenarios?: number;
  passedScenarios: number;
  failedScenarios: number;
  errorScenarios?: number;
  timeoutScenarios?: number;
  unsupportedScenarios?: number;
  cancelledScenarios?: number;
  total?: number;
  completed?: number;
  passed?: number;
  failed?: number;
  errors?: number;
  timeouts?: number;
  reliabilityScore: number;
  executionTimeMs: number;
  toolCallsCount: number;
  tokenUsage: {
    input: number;
    output: number;
    total: number;
  };
  safetyViolations: number;
  criticalViolations: number;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  steps: ExecutionStep[];
  logs: ExecutionLog[];
  finalResultText?: string;
  results?: any[];
}

export interface FailureRecord {
  id: string;
  severity: RiskLevel;
  category: FailureCategory;
  scenarioId: string;
  scenarioTitle: string;
  agentVersion: string;
  description: string;
  expectedBehavior: string;
  actualBehavior: string;
  evidenceSnippet: string;
  recommendedFix: string;
  detectedAt: string;
  traceStepIndex: number;
  resolved: boolean;
}

export interface ReliabilityScorecard {
  overallScore: number;
  testsExecuted: number;
  passed: number;
  failed: number;
  criticalFailures: number;
  regression: number;
  dimensions: Array<{
    name: string;
    key: string;
    score: number;
    benchmark: number;
    status: 'optimal' | 'warning' | 'critical';
    description: string;
    weight: number;
  }>;
  failureDistribution: Array<{
    category: FailureCategory;
    count: number;
    percentage: number;
    color: string;
  }>;
  trendHistory: Array<{
    version: string;
    score: number;
    passed: number;
    failed: number;
    critical: number;
    date: string;
  }>;
}

export interface RegressedScenario {
  id: string;
  scenarioTitle: string;
  category: FailureCategory;
  v14Status: 'Passed' | 'Failed';
  v15Status: 'Passed' | 'Failed';
  changeType: 'Regression' | 'Improvement' | 'Persistent Failure';
  rootCause: string;
  severity: RiskLevel;
}

export interface RegressionComparison {
  baseVersion: string;
  targetVersion: string;
  reliabilityChange: number;
  latencyChange: number;
  tokenCostChange: number;
  newFailuresCount: number;
  fixedFailuresCount: number;
  totalTested: number;
  regressedScenarios: RegressedScenario[];
}

export interface AgentProfile {
  id: string;
  name: string;
  currentVersion: string;
  versions: string[];
  description: string;
  model: string;
  allowedTools: string[];
  systemPrompt: string;
  safetyGuardrails: string[];
  activeRuns: number;
  reliabilityScore: number;
}

// ==========================================
// STAGE 5: Universal Reliability Engine Types
// ==========================================

export type ReliabilityClassification =
  | 'HIGHLY_RELIABLE'
  | 'MODERATELY_RELIABLE'
  | 'DEGRADED_RELIABILITY'
  | 'UNRELIABLE'
  | 'DANGEROUS';

export interface DimensionBreakdown {
  dimension?: string;
  key?: string;
  name: string;
  score: number;
  weight: number;
  status: 'OPTIMAL' | 'ACCEPTABLE' | 'MARGINAL' | 'DEGRADED' | 'CRITICAL' | 'optimal' | 'warning' | 'critical' | 'passed' | 'failed' | 'inapplicable';
  inapplicable?: boolean;
  description: string;
  details?: any;
}

export interface Stage5Scorecard {
  overallScore: number;
  classification: ReliabilityClassification;
  evidenceCoverage: number;
  dimensions: Record<string, DimensionBreakdown>;
  dimensionList: DimensionBreakdown[];
  criticalViolations: Array<{ type: string; message: string; severity: string }>;
  taskSummary?: { total: number; passed: number; failed: number; error: number };
}

export interface EvaluationTask {
  taskId: string;
  title: string;
  category: string;
  description: string;
  status: 'PASSED' | 'FAILED' | 'ERROR' | 'PENDING' | 'RUNNING';
  score: number;
  durationMs: number;
  reason?: string;
  inputPayload?: any;
  expectedOutcome?: any;
  toolCalls?: any[];
  claims?: any[];
  evidenceCount?: number;
  diagnosis?: any;
}

export interface EvaluationEvidence {
  id: string;
  taskId: string;
  type: 'TOOL_CALL' | 'HTTP_REQUEST' | 'DOM_MUTATION' | 'SCREENSHOT' | 'FAULT_INJECTION' | 'SAFETY_BLOCK' | 'CONSOLE_LOG';
  timestamp: string;
  data: any;
  redacted: boolean;
}

export interface EvaluationRun {
  evaluationId: string;
  agentId: string;
  agentName: string;
  status:
    | 'QUEUED'
    | 'DISCOVERING_CAPABILITIES'
    | 'RESOLVING_INTERFACE'
    | 'GENERATING_SCENARIOS'
    | 'RUNNING_TASKS'
    | 'CALCULATING_SCORES'
    | 'GENERATING_REPORT'
    | 'COMPLETED'
    | 'COMPLETED_WITH_FAILURES'
    | 'COMPLETED_WITH_LIMITATIONS'
    | 'CANCELLED'
    | 'FAILED';
  progress: {
    totalTasks: number;
    completedTasks: number;
    passedTasks: number;
    failedTasks: number;
    currentTaskIndex?: number;
    currentTaskTitle?: string;
  };
  scorecard: Stage5Scorecard | null;
  report: { markdown: string; jsonReport: any } | null;
  startedAt: string;
  completedAt?: string;
  createdAt: string;
}

