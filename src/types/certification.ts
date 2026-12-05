export type CertificationLevel = 'PLATINUM' | 'GOLD' | 'SILVER' | 'BRONZE' | 'VERIFIED';
export type CertificationStatus = 'ACTIVE' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED' | 'RENEWAL_PENDING';
export type EligibilityStatus = 'ELIGIBLE' | 'INELIGIBLE' | 'INSUFFICIENT_EVIDENCE' | 'EVALUATION_REQUIRED';

export interface CertificationProgram {
  programId: string;
  name: string;
  description: string;
  version: string;
  scope: string;
  requiredBenchmarkSuiteIds: string[];
  requiredCapabilities: string[];
  minimumMetrics: {
    reliabilityScore: number;
    securityScore: number;
    repeatabilityScore: number;
    efficiencyScore: number;
    taskCompletionRate: number;
  };
  levels: Array<{
    name: CertificationLevel;
    minReliability: number;
    minSecurity: number;
    minRepeatability?: number;
    minCoverage?: number;
  }>;
  validityDays: number;
  criticalVulnerabilityZeroTolerance: boolean;
  status: 'ACTIVE' | 'DEPRECATED' | 'DRAFT';
}

export interface AgentCertification {
  certificationId: string;
  verificationId: string;
  programId: string;
  programName: string;
  programVersion: string;
  agentId: string;
  agentName: string;
  repositoryUrl: string;
  level: CertificationLevel;
  status: CertificationStatus;
  evaluationId: string;
  evidenceSummary: any;
  limitations: string[];
  isPublic: boolean;
  issuedAt: string;
  expiresAt: string;
  lastRenewedAt?: string;
}

export interface CertificationVerificationResult {
  authentic: boolean;
  certificationId?: string;
  verificationId?: string;
  programId?: string;
  programName?: string;
  programVersion?: string;
  agentId?: string;
  agentName?: string;
  level?: CertificationLevel;
  status?: string;
  issuedAt?: string;
  expiresAt?: string;
  limitations?: string[];
  publicEvidenceSummary?: any;
  verifiedAt: string;
  error?: string;
  message?: string;
}

export interface BenchmarkRegistryEntry {
  suiteId: string;
  name: string;
  description: string;
  category: string;
  version: string;
  owner: string;
  visibility: string;
  status: string;
  capabilityRequirements: string[];
  scenarioCount: number;
  executionCount: number;
  averageRating: number;
  publishedAt: string;
}

export interface BenchmarkContribution {
  contributionId: string;
  title: string;
  description: string;
  category: string;
  authorName: string;
  status: 'SUBMITTED' | 'VALIDATING' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string;
  createdAt: string;
}

export interface PlatformOverview {
  totalAgents: number;
  totalEvaluations: number;
  totalBenchmarks: number;
  activeCertifications: number;
  activeMonitoring: number;
  confirmedRegressions: number;
  openCriticalAlerts: number;
  publishedSuites: number;
  ecosystemHealth: {
    overallStatus: string;
    healthyPercentage: number;
  };
}

export interface AgentProfile {
  agentId: string;
  name: string;
  repositoryUrl: string;
  runtime: string;
  capabilities: string[];
  scores: {
    reliability: number;
    security: number;
    efficiency: number;
    repeatability: number;
    composite: number;
  };
  monitoringHealth: {
    status: string;
    activeAlerts: number;
    confirmedRegressions: number;
  };
  certifications: Array<{
    certificationId: string;
    programName: string;
    level: string;
    status: string;
    issuedAt: string;
    expiresAt: string;
  }>;
  benchmarkParticipationCount: number;
  trajectory: {
    reliabilityDirection: string;
    securityDirection: string;
  };
  lastUpdated: string;
}
