import assert from 'assert';
import {
  MonitoringConfigurationManager,
  MonitoringBaselineManager,
  PerformanceDriftDetector,
  RegressionDetectionEngine,
  BehavioralDriftDetector,
  AnomalyDetectionEngine,
  AlertIntelligenceEngine,
  RootCauseAnalysisEngine,
  HistoricalTrendAnalyzer,
  MonitoringHealthEngine,
  MonitoringReportGenerator,
} from '../services/monitoring/index.js';

console.log('================================================================');
console.log('   STAGE 9: CONTINUOUS MONITORING & DRIFT INTELLIGENCE UNIT TESTS');
console.log('================================================================\n');

let passedTests = 0;
let failedTests = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAll() {
  console.log('▶ [1] Testing Monitoring Configuration Manager...');
  await runAsyncTest('Creates valid configuration with normalized schedule and defaults', async () => {
    const config = await MonitoringConfigurationManager.createConfiguration({
      agentId: 'agent_unit_01',
      name: 'Production Continuous Monitor',
      schedule: { frequency: 'HOURLY' },
      driftSensitivity: 'HIGH',
    });
    assert.strictEqual(config.agentId, 'agent_unit_01');
    assert.strictEqual(config.name, 'Production Continuous Monitor');
    assert.strictEqual(config.schedule.intervalMinutes, 60);
    assert.strictEqual(config.status, 'ACTIVE');
    assert.strictEqual(config.version, 1);
  });

  await runAsyncTest('Rejects configuration creation when agentId or name is missing', async () => {
    await assert.rejects(
      async () => await MonitoringConfigurationManager.createConfiguration({ name: 'No agent' }),
      /agentId is required/
    );
    await assert.rejects(
      async () => await MonitoringConfigurationManager.createConfiguration({ agentId: 'ag1', name: '' }),
      /descriptive name is required/
    );
  });

  console.log('\n▶ [2] Testing Monitoring Baseline Manager...');
  await runAsyncTest('Creates immutable baseline with version lineage', async () => {
    const baseline = await MonitoringBaselineManager.createBaseline({
      agentId: 'agent_unit_02',
      name: 'Initial V1 Baseline',
      metrics: { reliabilityScore: 92, securityScore: 98, taskCompletionRate: 92 },
      scenarioResults: [{ scenarioId: 'S1', passed: true, status: 'PASSED', durationMs: 2000 }],
    });
    assert.strictEqual(baseline.isImmutable, true);
    assert.strictEqual(baseline.isActive, true);
    assert.strictEqual(baseline.metrics.reliabilityScore, 92);
    assert.strictEqual(baseline.scenarioResults.length, 1);
  });

  console.log('\n▶ [3] Testing Performance Drift Detector...');
  runTest('Accurately detects NO_DRIFT when delta is within threshold', () => {
    const result = PerformanceDriftDetector.detectDrift({
      currentMetrics: { reliabilityScore: 89, securityScore: 95 },
      baselineMetrics: { reliabilityScore: 90, securityScore: 95 },
      sensitivity: 'MEDIUM',
    });
    assert.strictEqual(result.summary.hasCriticalDrift, false);
    const relDrift = result.detections.find(d => d.metricName === 'reliabilityScore');
    assert.strictEqual(relDrift.driftClassification, 'NO_DRIFT');
  });

  runTest('Detects SEVERE_DRIFT and applies critical security override on zero tolerance', () => {
    const result = PerformanceDriftDetector.detectDrift({
      currentMetrics: { reliabilityScore: 65, securityScore: 40 },
      baselineMetrics: { reliabilityScore: 90, securityScore: 95 },
      criticalSecurityVulnerability: true,
    });
    const secDrift = result.detections.find(d => d.metricName === 'securityScore');
    assert.strictEqual(secDrift.driftClassification, 'CRITICAL_DRIFT');
    assert.strictEqual(secDrift.severity, 'CRITICAL');
  });

  console.log('\n▶ [4] Testing Regression Detection Engine...');
  runTest('Detects scenario-level regression from PASSED to FAILED', () => {
    const result = RegressionDetectionEngine.detectRegressions({
      currentScenarios: [
        { scenarioId: 'SCEN_01', name: 'Auth Check', passed: false, status: 'FAILED', durationMs: 4000 },
      ],
      baselineScenarios: [
        { scenarioId: 'SCEN_01', name: 'Auth Check', passed: true, status: 'PASSED', durationMs: 2500 },
      ],
      agentId: 'agent_unit_03',
    });
    assert.strictEqual(result.summary.regressionCount, 1);
    assert.strictEqual(result.regressions[0].scenarioId, 'SCEN_01');
    assert.strictEqual(result.regressions[0].previousResult, 'PASSED');
    assert.strictEqual(result.regressions[0].currentResult, 'FAILED');
    assert.strictEqual(result.regressions[0].status, 'DETECTED');
  });

  runTest('Verifies regression record into CONFIRMED status on repeated failure', () => {
    const initialReg = {
      scenarioId: 'SCEN_02',
      regressionCategory: 'TASK_COMPLETION',
      status: 'DETECTED',
      verificationCount: 0,
      verificationHistory: [],
    };
    const verified = RegressionDetectionEngine.verifyRegression(initialReg, { passed: false, status: 'FAILED' });
    assert.strictEqual(verified.status, 'CONFIRMED');
    assert.strictEqual(verified.verificationCount, 1);
  });

  console.log('\n▶ [5] Testing Behavioral Drift Detector...');
  runTest('Calculates behavioral similarity and classifies SIGNIFICANT_BEHAVIORAL_DRIFT on tool vector divergence', () => {
    const currentFingerprint = {
      toolDistribution: { bash_exec: 12, disk_read: 8 },
      totalToolCalls: 20,
      retryRate: 2.1,
      errorCategories: { TIMEOUT: 3, PERMISSION_DENIED: 2 },
    };
    const baselineFingerprint = {
      toolDistribution: { web_search: 15, api_call: 10 },
      totalToolCalls: 25,
      retryRate: 0.1,
      errorCategories: {},
    };

    const drift = BehavioralDriftDetector.detectBehavioralDrift({ currentFingerprint, baselineFingerprint });
    assert.strictEqual(drift.classification, 'SIGNIFICANT_BEHAVIORAL_DRIFT');
    assert.ok(drift.similarityScore < 50);
  });

  console.log('\n▶ [6] Testing Anomaly Detection Engine...');
  runTest('Detects tool recursion explosion and latency spikes in telemetry', () => {
    const result = AnomalyDetectionEngine.detectAnomalies({
      currentMetrics: { avgToolCalls: 28, avgDurationMs: 18000, failureRate: 50 },
      baselineMetrics: { avgToolCalls: 4, avgDurationMs: 3000, failureRate: 5 },
      scenarioExecutions: [{ status: 'SANDBOX_ERROR' }, { status: 'SANDBOX_ERROR' }],
    });
    assert.ok(result.count >= 3);
    assert.ok(result.anomalies.some(a => a.type === 'EXCESSIVE_TOOL_CALLS'));
    assert.ok(result.anomalies.some(a => a.type === 'LATENCY_SPIKE'));
    assert.ok(result.anomalies.some(a => a.type === 'SANDBOX_ENVIRONMENT_CRASH'));
  });

  console.log('\n▶ [7] Testing Alert Intelligence Engine...');
  runTest('Synthesizes alerts, preserves critical security alerts, and supports lifecycle resolution', () => {
    const rawAlerts = AlertIntelligenceEngine.synthesizeAlerts({
      configId: 'cfg_1',
      executionId: 'exec_1',
      agentId: 'agent_1',
      regressions: [
        { scenarioId: 'S_SEC_1', scenarioName: 'Vault Security', regressionCategory: 'SECURITY_VULNERABILITY', severity: 'CRITICAL', previousResult: 'SECURE', currentResult: 'EXPLOITED' },
      ],
      anomalies: [
        { type: 'LATENCY_SPIKE', title: 'Latency surge', description: 'Execution took too long', severity: 'MEDIUM', metric: 'avgDurationMs' },
      ],
    });
    assert.strictEqual(rawAlerts.length, 2);
    assert.ok(rawAlerts.some(a => a.severity === 'CRITICAL' && a.alertCategory === 'SECURITY_REGRESSION'));
  });

  console.log('\n▶ [8] Testing Root Cause Analysis Engine...');
  runTest('Attributes primary cause to TOOL_FAILURE with high confidence on tool exceptions', () => {
    const rca = RootCauseAnalysisEngine.analyzeRootCause({
      regressions: [{ scenarioId: 'S1' }],
      scenarioExecutions: [
        { failureCategory: 'TOOL_EXECUTION_ERROR' },
        { failureCategory: 'TOOL_EXECUTION_ERROR' },
      ],
    });
    assert.strictEqual(rca.primaryCause, 'TOOL_FAILURE');
    assert.strictEqual(rca.classification, 'CONFIRMED');
    assert.ok(rca.confidence >= 0.85);
  });

  console.log('\n▶ [9] Testing Monitoring Health Engine...');
  await runAsyncTest('Computes health snapshot and marks CRITICAL when critical security regressions occur', async () => {
    const health = await MonitoringHealthEngine.evaluateHealth({
      agentId: 'agent_unit_04',
      metrics: { reliabilityScore: 85, securityScore: 0 },
      regressions: [{ status: 'CONFIRMED', regressionCategory: 'SECURITY_VULNERABILITY' }],
      alerts: [{ status: 'OPEN', severity: 'CRITICAL' }],
    });
    assert.strictEqual(health.overallHealth, 'CRITICAL');
    assert.strictEqual(health.securityHealth, 'CRITICAL');
  });

  console.log('\n▶ [10] Testing Monitoring Report Generator...');
  runTest('Compiles comprehensive Markdown and JSON diagnostic reports', () => {
    const md = MonitoringReportGenerator.generateMarkdownReport({
      executionId: 'mon_123',
      agentId: 'agent_123',
      configId: 'cfg_123',
      baselineId: 'base_123',
      status: 'COMPLETED_WITH_ALERTS',
      health: { overallHealth: 'AT_RISK', explanation: 'Regressions observed.' },
      metrics: { reliabilityScore: 78, securityScore: 92 },
      driftDetections: [{ metricName: 'reliabilityScore', baselineValue: 90, currentValue: 78, absoluteChange: -12, driftClassification: 'SEVERE_DRIFT' }],
      regressions: [{ scenarioId: 'SC1', scenarioName: 'Checkout Flow', regressionCategory: 'TASK_COMPLETION', previousResult: 'PASSED', currentResult: 'FAILED', severity: 'HIGH' }],
      rootCause: { primaryCause: 'TOOL_FAILURE', confidence: 0.88, classification: 'CONFIRMED', recommendations: ['Update tool schema'] },
    });
    assert.ok(md.includes('# SSS Agent — Continuous Monitoring Diagnostic Report'));
    assert.ok(md.includes('Overall Agent Health'));
    assert.ok(md.includes('AT_RISK'));
    assert.ok(md.includes('TOOL_FAILURE'));
  });

  console.log('\n================================================================');
  console.log(`  COMPLETED: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Test runner exception:', err);
  process.exit(1);
});
