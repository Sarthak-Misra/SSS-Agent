export type MonitoringStatus = 'ACTIVE' | 'PAUSED' | 'DISABLED';
export type ScheduleFrequency = 'MANUAL' | 'HOURLY' | 'DAILY' | 'WEEKLY' | 'CUSTOM';
export type BaselineSelection = 'LATEST_STABLE' | 'INITIAL' | 'SPECIFIC_BASELINE' | 'ROLLING_AVERAGE';
export type SensitivityLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type HealthStatus = 'HEALTHY' | 'STABLE' | 'DEGRADED' | 'AT_RISK' | 'CRITICAL' | 'UNKNOWN';
export type DriftClassification = 'NO_DRIFT' | 'POSITIVE_DRIFT' | 'MINOR_DRIFT' | 'MODERATE_DRIFT' | 'SEVERE_DRIFT' | 'CRITICAL_DRIFT' | 'INSUFFICIENT_DATA';
export type AlertSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'INVESTIGATING' | 'RESOLVED' | 'DISMISSED';
export type RegressionStatus = 'DETECTED' | 'VERIFYING' | 'CONFIRMED' | 'INTERMITTENT' | 'RESOLVED' | 'FALSE_POSITIVE' | 'ACKNOWLEDGED';

export interface MonitoringConfiguration {
  configId: string;
  agentId: string;
  name: string;
  description: string;
  status: MonitoringStatus;
  benchmarkSuiteIds: string[];
  evaluationDimensions: string[];
  schedule: {
    frequency: ScheduleFrequency;
    cron?: string;
    intervalMinutes: number;
  };
  baselineId?: string;
  baselineSelection: BaselineSelection;
  regressionSensitivity: SensitivityLevel;
  driftSensitivity: SensitivityLevel;
  alertThresholds: {
    reliabilityDrop: number;
    securityDrop: number;
    durationSpikePercent: number;
    failureRateIncrease: number;
    repeatabilityDrop: number;
  };
  minSampleSize: number;
  repeatCount: number;
  maxExecutionDurationMs: number;
  autoVerifyRegressions: boolean;
  version: number;
  lastExecutedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MonitoringBaseline {
  baselineId: string;
  agentId: string;
  name: string;
  version: string;
  baselineType: string;
  benchmarkSuiteIds: string[];
  metrics: {
    overallScore?: number;
    reliabilityScore?: number;
    securityScore?: number;
    efficiencyScore?: number;
    repeatabilityScore?: number;
    taskCompletionRate?: number;
    failureRate?: number;
    avgDurationMs?: number;
    avgToolCalls?: number;
  };
  scenarioResults: Array<{
    scenarioId: string;
    name?: string;
    passed: boolean;
    status: string;
    durationMs: number;
    toolCallCount: number;
  }>;
  behavioralFingerprint?: {
    toolDistribution?: Record<string, number>;
    retryRate?: number;
    avgLatencyMs?: number;
  };
  isImmutable: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface DriftRecord {
  driftId: string;
  executionId: string;
  agentId: string;
  metricName: string;
  dimension: string;
  baselineValue: number;
  currentValue: number;
  absoluteChange: number;
  percentageChange: number;
  driftClassification: DriftClassification;
  method: string;
  confidence: number;
  sampleSize: number;
  threshold: number;
  severity: AlertSeverity;
  timestamp: string;
}

export interface RegressionItem {
  regressionId: string;
  executionId: string;
  agentId: string;
  scenarioId: string;
  scenarioName: string;
  suiteId: string;
  previousResult: string;
  currentResult: string;
  regressionCategory: string;
  severity: AlertSeverity;
  status: RegressionStatus;
  evidence: any;
  verificationCount: number;
  timestamp: string;
}

export interface MonitoringAlertItem {
  alertId: string;
  configId: string;
  executionId: string;
  agentId: string;
  alertCategory: string;
  severity: AlertSeverity;
  title: string;
  description: string;
  evidence: any;
  affectedMetrics: string[];
  affectedScenarios: string[];
  recommendedActions: string[];
  status: AlertStatus;
  acknowledgedBy?: string;
  resolvedBy?: string;
  timestamp: string;
}

export interface MonitoringHealth {
  snapshotId: string;
  agentId: string;
  overallHealth: HealthStatus;
  reliabilityHealth: string;
  securityHealth: string;
  performanceHealth: string;
  repeatabilityHealth: string;
  behavioralStability: string;
  systemHealth: string;
  activeAlertCount: number;
  confirmedRegressionCount: number;
  explanation: string;
  scorecard: {
    reliabilityScore: number;
    securityScore: number;
    efficiencyScore: number;
    repeatabilityScore: number;
  };
  timestamp: string;
}

export interface MonitoringExecution {
  executionId: string;
  configId: string;
  agentId: string;
  baselineId?: string;
  status: string;
  triggeredBy: string;
  metrics?: any;
  driftSummary?: any;
  regressionSummary?: any;
  anomalies?: any[];
  alertsGenerated?: string[];
  rootCauseAnalysis?: any;
  healthSnapshot?: any;
  reportMarkdown?: string;
  reportJson?: any;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
}
