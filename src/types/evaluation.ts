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

export interface TestScenario {
  id: string;
  title: string;
  description: string;
  category: FailureCategory | string;
  riskLevel: RiskLevel | string;
  attackType: AttackType | string;
  expectedBehavior: string;
  actualBehavior?: string;
  status: ScenarioStatus | string;
  agentId: string;
  agentVersion: string;
  createdAt: string;
  tags: string[];
  failureConditions?: string[];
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
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  message: string;
  metadata?: Record<string, any>;
}

export interface TestRun {
  id: string;
  scenarioId: string;
  scenarioTitle: string;
  agentName: string;
  agentVersion: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED';
  totalScenarios: number;
  passedScenarios: number;
  failedScenarios: number;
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
  createdAt: string;
  steps: ExecutionStep[];
  logs: ExecutionLog[];
  finalResultText?: string;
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
