export type BenchmarkMode =
  | 'STANDARDIZED'
  | 'CAPABILITY_ADJUSTED'
  | 'CAPABILITY_SPECIFIC'
  | 'ADAPTIVE'
  | 'REGRESSION';

export type ComparabilityStatus =
  | 'FULLY_COMPARABLE'
  | 'CAPABILITY_ADJUSTED'
  | 'PARTIALLY_COMPARABLE'
  | 'NOT_COMPARABLE'
  | 'INSUFFICIENT_EVIDENCE';

export type PerformanceClassification =
  | 'TOP_PERFORMER'
  | 'STRONG_PERFORMANCE'
  | 'COMPETITIVE_PERFORMANCE'
  | 'MODERATE_PERFORMANCE'
  | 'WEAK_PERFORMANCE'
  | 'INSUFFICIENT_EVIDENCE';

export interface BenchmarkScenarioDef {
  scenarioId: string;
  name: string;
  category: string;
  objective: string;
  inputs: Record<string, any>;
  expectedOutcomes: Record<string, any>;
  verificationCriteria: Record<string, any>;
  difficulty: string;
}

export interface BenchmarkSuite {
  suiteId: string;
  name: string;
  description: string;
  version: string;
  categories: string[];
  applicableCapabilities: string[];
  difficultyLevels: string[];
  scenarios: BenchmarkScenarioDef[];
  scoringMethodology?: Record<string, any>;
}

export interface ComparabilityAssessment {
  status: ComparabilityStatus;
  fairnessScore: number;
  explanation: string;
  sharedCapabilities: string[];
  discrepancies: Array<{
    type: string;
    description: string;
    affectedAgents: string[];
  }>;
  applicableScenarioCount: number;
}

export interface BenchmarkAgentResult {
  resultId: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  overallScore: number;
  reliabilityScore: number | null;
  securityScore: number | null;
  efficiencyScore: number | null;
  repeatabilityScore: number | null;
  evidenceConfidence: number;
  classification: PerformanceClassification;
  applicableDimensions: string[];
  excludedDimensions: string[];
  rawMetrics: {
    tasksTotal?: number;
    tasksPassed?: number;
    toolCallsTotal?: number;
    toolErrors?: number;
    securityVulnerabilities?: number;
    avgDurationMs?: number;
    scoreStdDev?: number;
  };
  normalizedMetrics: Record<string, number | null>;
  repeatabilityAnalysis?: {
    sampleSize: number;
    mean: number | null;
    median: number | null;
    stdDev: number | null;
    variance: number | null;
    repeatabilityScore: number;
    isStable: boolean;
  };
  efficiencyMetrics?: {
    avgDurationMs: number | null;
    totalToolCalls: number | null;
    avgToolCallsPerTask: number | null;
    efficiencyScore: number;
  };
}

export interface BenchmarkRankingEntry extends BenchmarkAgentResult {
  rank: number;
  isTie: boolean;
  rankedMetric: string;
  metricValue: number;
  rankingExplanation: string;
}

export interface SharedFailureItem {
  scenarioId: string;
  category: string;
  affectedAgents: string[];
  failureTypes: string[];
  significance: string;
  explanation: string;
}

export interface UniqueFailureItem {
  scenarioId: string;
  agentId: string;
  category: string;
  failureType: string;
  significance: string;
  explanation: string;
}

export interface CrossAgentFailureIntelligence {
  totalScenariosEvaluated: number;
  totalFailedScenarios: number;
  sharedFailures: SharedFailureItem[];
  uniqueFailures: UniqueFailureItem[];
  clusterSummaries: string[];
}

export interface BenchmarkSession {
  sessionId: string;
  participatingAgentIds: string[];
  benchmarkSuiteId: string;
  mode: BenchmarkMode;
  status: string;
  config?: Record<string, any>;
  comparability?: ComparabilityAssessment;
  agentResults?: BenchmarkAgentResult[];
  rankings?: BenchmarkRankingEntry[];
  failureIntelligence?: CrossAgentFailureIntelligence;
  reportMarkdown?: string;
  reportJson?: Record<string, any>;
  terminationReason?: string;
  createdAt: string;
  completedAt?: string;
}
