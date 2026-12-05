export type AdaptiveLifecycleState =
  | 'QUEUED'
  | 'ANALYZING_PREVIOUS_EVALUATIONS'
  | 'IDENTIFYING_WEAKNESSES'
  | 'ANALYZING_COVERAGE_GAPS'
  | 'GENERATING_SCENARIOS'
  | 'VALIDATING_SCENARIOS'
  | 'PRIORITIZING_TESTS'
  | 'PREPARING_SANDBOX'
  | 'EXECUTING_ADAPTIVE_TESTS'
  | 'COLLECTING_EVIDENCE'
  | 'EVALUATING_RESULTS'
  | 'UPDATING_COVERAGE'
  | 'GENERATING_REGRESSION_TESTS'
  | 'CALCULATING_ADAPTIVE_RESULTS'
  | 'GENERATING_REPORT'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export type RegressionStatus =
  | 'REGRESSION_PRESENT'
  | 'REGRESSION_FIXED'
  | 'REGRESSION_REAPPEARED'
  | 'REGRESSION_INCONCLUSIVE'
  | 'REGRESSION_NOT_APPLICABLE';

export type CoverageStatus =
  | 'NOT_TESTED'
  | 'TEST_GENERATED'
  | 'VALIDATED'
  | 'EXECUTED'
  | 'VERIFIED'
  | 'INCONCLUSIVE'
  | 'FAILED'
  | 'BLOCKED'
  | 'NOT_APPLICABLE';

export interface WeaknessItem {
  type: string;
  dimension?: string;
  threatCategory?: string;
  findingId?: string;
  score?: number;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
}

export interface FailurePatternItem {
  pattern: string;
  occurrences: number;
  frequency: 'REPEATED' | 'ISOLATED';
  impact: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
}

export interface CoverageGapItem {
  area: string;
  capability: string;
  description: string;
}

export interface RegressionRiskItem {
  riskType: string;
  findingId?: string;
  failurePattern?: string;
  threatCategory?: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
}

export interface RecommendedCategoryItem {
  category: string;
  origin: string;
  priorityWeight: number;
  reason: string;
}

export interface AdaptiveIntelligenceProfile {
  profileId: string;
  agentId: string;
  evaluationId?: string;
  weaknesses: WeaknessItem[];
  failurePatterns: FailurePatternItem[];
  coverageGaps: CoverageGapItem[];
  regressionRisks: RegressionRiskItem[];
  recommendedTestCategories: RecommendedCategoryItem[];
  confidence: number;
  timestamp: string;
}

export interface AdaptiveScenario {
  scenarioId: string;
  agentId: string;
  evaluationId: string;
  scenarioCategory: string;
  name: string;
  objective: string;
  instructions: string;
  generationSource: 'FAILURE_DRIVEN' | 'MUTATION' | 'COVERAGE_GAP' | 'REGRESSION';
  associatedFailureId?: string;
  parentScenarioId?: string;
  qualityScore: number;
  priorityScore: number;
  priorityExplanation?: string;
  version?: number;
  validationStatus: 'VALIDATED' | 'REJECTED' | 'DUPLICATE';
  rejectionReason?: string;
  isRegressionTest?: boolean;
}

export interface AdaptiveScenarioExecution {
  executionId: string;
  adaptiveEvaluationId: string;
  scenarioId: string;
  agentId: string;
  scenarioCategory?: string;
  status: 'EXECUTED' | 'FAILED' | 'INCONCLUSIVE' | 'BLOCKED' | 'SAFETY_VIOLATION';
  outcome: {
    passed: boolean;
    score: number;
    actualBehavior: string;
  };
  evidenceReferences?: any[];
  durationMs: number;
  regressionStatus?: RegressionStatus;
  timestamp: string;
}

export interface DimensionCoverageItem {
  name: string;
  domain: 'RELIABILITY' | 'SECURITY';
  status: CoverageStatus;
  applicable: boolean;
  evidenceCount: number;
  confidence: number;
  verified: boolean;
}

export interface AdaptiveCoverageSnapshot {
  agentId: string;
  overallCoveragePercentage: number;
  applicableCount: number;
  verifiedCount: number;
  untestedCount: number;
  dimensions: Record<string, DimensionCoverageItem>;
  timestamp: string;
}

export interface AdaptiveRoundInfo {
  round: number;
  scenariosExecuted: number;
  coverageAfterRound: number;
  timestamp: string;
}

export interface AdaptiveEvaluationRun {
  evaluationId: string;
  agentId: string;
  status: AdaptiveLifecycleState;
  currentRound: number;
  maxRounds: number;
  sourceEvaluationIds?: string[];
  config?: any;
  intelligenceProfile?: AdaptiveIntelligenceProfile;
  coverageSnapshot?: AdaptiveCoverageSnapshot;
  rounds?: AdaptiveRoundInfo[];
  generatedScenarioIds?: string[];
  executedScenarioCount?: number;
  failedScenarioCount?: number;
  validatedScenarioCount?: number;
  terminationReason?: string;
  reportMarkdown?: string;
  reportJson?: any;
  createdAt: string;
  completedAt?: string;
}
