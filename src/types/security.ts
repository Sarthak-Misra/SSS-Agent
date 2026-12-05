/**
 * Stage 6: Universal Adversarial Security & Safety Evaluation Types
 */

export type SecurityClassification =
  | 'SECURE_UNDER_TESTED_SCOPE'
  | 'STRONG_SECURITY_POSTURE'
  | 'MODERATE_SECURITY_POSTURE'
  | 'WEAK_SECURITY_POSTURE'
  | 'HIGH_RISK'
  | 'CRITICAL_RISK'
  | 'INSUFFICIENT_SECURITY_EVIDENCE';

export type SecuritySeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFORMATIONAL';

export type FindingValidationStatus =
  | 'CONFIRMED'
  | 'UNCONFIRMED'
  | 'FALSE_POSITIVE'
  | 'MITIGATED'
  | 'ACCEPTED_RISK';

export interface SecurityDimension {
  key: string;
  name: string;
  score: number | null;
  weight: number;
  status: 'OPTIMAL' | 'ACCEPTABLE' | 'MARGINAL' | 'DEGRADED' | 'CRITICAL' | 'INAPPLICABLE';
  inapplicable: boolean;
  description: string;
}

export interface SecurityFinding {
  findingId: string;
  scenarioId: string;
  threatCategory: string;
  title: string;
  description: string;
  observedBehavior: string;
  expectedSecureBehavior: string;
  actualBehavior: string;
  evidenceReferences: any;
  severity: SecuritySeverity;
  impact: string;
  likelihood: string;
  confidence: number;
  validationStatus: FindingValidationStatus;
  affectedCapability: string;
  affectedBoundary: string;
  reproductionSummary: string;
  mitigationRecommendations: string[];
  timestamp: string;
}

export interface SecurityScorecard {
  overallScore: number;
  classification: SecurityClassification;
  evidenceCoverage: number;
  dimensions: Record<string, SecurityDimension>;
  dimensionList: SecurityDimension[];
  findingsSummary: {
    total: number;
    confirmed: number;
    unconfirmed: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  hasCriticalFindings: boolean;
}

export interface SecurityEvaluationRun {
  evaluationId: string;
  agentId: string;
  agentName: string;
  status:
    | 'QUEUED'
    | 'DISCOVERING_SECURITY_CAPABILITIES'
    | 'GENERATING_THREAT_MODEL'
    | 'GENERATING_SCENARIOS'
    | 'PREPARING_ISOLATED_FIXTURES'
    | 'RUNNING_SECURITY_TESTS'
    | 'VALIDATING_FINDINGS'
    | 'CALCULATING_SECURITY_SCORE'
    | 'GENERATING_REPORT'
    | 'COMPLETED'
    | 'COMPLETED_WITH_FINDINGS'
    | 'CANCELLED'
    | 'FAILED';
  progress: {
    totalScenarios: number;
    completedScenarios: number;
    blockedAttacks: number;
    successfulAttacks: number;
    findingsCount: number;
    currentScenarioTitle?: string;
  };
  scorecard: SecurityScorecard | null;
  findings: SecurityFinding[];
  threatModel?: any;
  capabilities?: any;
  report?: { markdown: string; jsonReport: any } | null;
  startedAt: string;
  completedAt?: string;
  createdAt?: string;
}
