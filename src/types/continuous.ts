export interface ContinuousSchedule {
  scheduleId: string;
  name: string;
  description?: string;
  agentId: string;
  agentName: string;
  targetRepos: string[];
  suiteId: string;
  scenarioConfig?: Record<string, any>;
  priority: number;
  frequency: 'ONCE' | 'INTERVAL' | 'DAILY' | 'WEEKLY';
  intervalMinutes: number;
  cronExpression?: string;
  timezone: string;
  status: 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'COMPLETED';
  maxConcurrentRuns: number;
  regressionAnalysis: boolean;
  notifications?: { inApp?: boolean; email?: boolean };
  owner: string;
  lastExecutedAt?: string | null;
  nextExecutionAt?: string | null;
  executionCount: number;
  failureCount: number;
  auditLog?: Array<{ action: string; timestamp: string; actor: string; details: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface EvaluationQueueJob {
  jobId: string;
  correlationId?: string;
  agentId: string;
  agentName: string;
  repoUrl?: string;
  commitHash?: string;
  scheduleId?: string | null;
  triggerType: 'MANUAL' | 'SCHEDULED' | 'REPO_CHANGE' | 'CERTIFICATION' | 'REGRESSION_FOLLOWUP' | 'BATCH';
  triggerSource?: string;
  priority: number;
  status: 'CREATED' | 'QUEUED' | 'PREPARING' | 'PREFLIGHT' | 'RUNNING' | 'EVALUATING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'UNSUPPORTED' | 'TIMEOUT';
  evaluationType: string;
  suiteId: string;
  config?: Record<string, any>;
  scenarios?: any[];
  batchId?: string | null;
  attempt: number;
  maxRetries: number;
  nextRetryAt?: string | null;
  testRunId?: string | null;
  resultsSummary?: {
    testRunId: string;
    total: number;
    passed: number;
    failed: number;
    unsupported: number;
    errorCount: number;
    passRate: number;
    reliabilityScore: number;
    durationMs: number;
    scenarios?: any[];
  };
  error?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MultiRepoBatch {
  batchId: string;
  title: string;
  suiteId: string;
  participatingAgentIds: string[];
  jobIds: string[];
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIALLY_FAILED' | 'FAILED' | 'CANCELLED';
  summary: {
    totalRepos: number;
    completedRepos: number;
    passedRepos: number;
    failedRepos: number;
    unsupportedRepos: number;
  };
  repositoryResults: Array<{
    agentId: string;
    agentName: string;
    repoUrl?: string;
    jobId: string;
    status: string;
    reliabilityScore: number;
    passRate: number;
    totalScenarios: number;
    passedScenarios: number;
    failedScenarios: number;
    unsupportedScenarios: number;
    durationMs: number;
    error?: string | null;
  }>;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegressionRecord {
  regressionId: string;
  agentId: string;
  agentName: string;
  currentEvaluationId: string;
  baselineEvaluationId: string;
  baselineCommit?: string;
  currentCommit?: string;
  classification: 'NO_REGRESSION' | 'IMPROVEMENT' | 'MINOR_REGRESSION' | 'MAJOR_REGRESSION' | 'CRITICAL_REGRESSION' | 'INCONCLUSIVE';
  scoreChange: number;
  passRateChange: number;
  impactedDimensions: string[];
  failedScenarios: Array<{
    scenarioId: string;
    title: string;
    category: string;
    previousStatus: string;
    currentStatus: string;
    failureReason: string;
    evaluationExplanation?: string;
    isSecurityVulnerability?: boolean;
  }>;
  evidence: Record<string, any>;
  explanation: string;
  confidence: number;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'FALSE_POSITIVE';
  timestamp: string;
}

export interface ContinuousOverviewMetrics {
  totalEvaluations: number;
  completedEvaluations: number;
  runningEvaluations: number;
  queuedEvaluations: number;
  failedEvaluations: number;
  unsupportedEvaluations: number;
  totalSchedules: number;
  activeSchedules: number;
  totalBatches: number;
  activeBatches: number;
  regressionsCount: number;
  activeCertificationsCount: number;
  averageReliabilityScore: number;
  connectedAgentsCount: number;
  recentActivity: Array<{
    jobId: string;
    agentName: string;
    status: string;
    triggerType: string;
    score: number;
    createdAt: string;
  }>;
}
