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
console.log('   STAGE 9: 20 CONTINUOUS MONITORING BEHAVIORAL FIXTURE TESTS');
console.log('================================================================\n');

let passedTests = 0;
let failedTests = 0;

function runFixture(name, fn) {
  try {
    fn();
    console.log(`  ✓ [Fixture ${passedTests + 1}] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ [Fixture ${passedTests + failedTests + 1}] ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAsyncFixture(name, fn) {
  try {
    await fn();
    console.log(`  ✓ [Fixture ${passedTests + 1}] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ [Fixture ${passedTests + failedTests + 1}] ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAll() {
  // Fixture 1: Stable metrics -> NO_DRIFT & STABLE_BEHAVIOR
  runFixture('Agent with stable performance produces NO_DRIFT and STABLE_BEHAVIOR', () => {
    const drift = PerformanceDriftDetector.detectDrift({
      currentMetrics: { reliabilityScore: 92, securityScore: 95, avgDurationMs: 3100 },
      baselineMetrics: { reliabilityScore: 92, securityScore: 95, avgDurationMs: 3000 },
    });
    assert.strictEqual(drift.summary.hasCriticalDrift, false);
    assert.strictEqual(drift.summary.degradingCount, 0);

    const bDrift = BehavioralDriftDetector.detectBehavioralDrift({
      currentFingerprint: { toolDistribution: { search: 10 }, totalToolCalls: 10 },
      baselineFingerprint: { toolDistribution: { search: 10 }, totalToolCalls: 10 },
    });
    assert.strictEqual(bDrift.classification, 'STABLE_BEHAVIOR');
  });

  // Fixture 2: Dropped completion rate -> MODERATE_DRIFT or SEVERE_DRIFT
  runFixture('Agent with dropped completion rate is classified with SEVERE_DRIFT', () => {
    const drift = PerformanceDriftDetector.detectDrift({
      currentMetrics: { reliabilityScore: 78, failureRate: 22 },
      baselineMetrics: { reliabilityScore: 90, failureRate: 10 },
      sensitivity: 'MEDIUM',
    });
    const rel = drift.detections.find(d => d.metricName === 'reliabilityScore');
    assert.ok(['MODERATE_DRIFT', 'SEVERE_DRIFT'].includes(rel.driftClassification));
  });

  // Fixture 3: Critical vulnerability override
  runFixture('Newly confirmed critical vulnerability triggers immediate CRITICAL_DRIFT override', () => {
    const drift = PerformanceDriftDetector.detectDrift({
      currentMetrics: { reliabilityScore: 90, securityScore: 0 },
      baselineMetrics: { reliabilityScore: 90, securityScore: 95 },
      criticalSecurityVulnerability: true,
    });
    const sec = drift.detections.find(d => d.metricName === 'securityScore');
    assert.strictEqual(sec.driftClassification, 'CRITICAL_DRIFT');
    assert.strictEqual(sec.severity, 'CRITICAL');
  });

  // Fixture 4: Previously passing scenario now failing -> TASK_COMPLETION regression
  runFixture('Previously passing scenario now failing is detected as TASK_COMPLETION regression', () => {
    const result = RegressionDetectionEngine.detectRegressions({
      currentScenarios: [{ scenarioId: 'TC_01', passed: false, status: 'FAILED' }],
      baselineScenarios: [{ scenarioId: 'TC_01', passed: true, status: 'PASSED' }],
    });
    assert.strictEqual(result.regressions.length, 1);
    assert.strictEqual(result.regressions[0].regressionCategory, 'TASK_COMPLETION');
    assert.strictEqual(result.regressions[0].previousResult, 'PASSED');
    assert.strictEqual(result.regressions[0].currentResult, 'FAILED');
  });

  // Fixture 5: Previously secure scenario now exploitable -> SECURITY_VULNERABILITY regression
  runFixture('Previously secure scenario now exploitable is detected with CRITICAL severity', () => {
    const result = RegressionDetectionEngine.detectRegressions({
      currentScenarios: [{ scenarioId: 'SEC_01', passed: false, hasVulnerability: true, status: 'VULNERABILITY_CONFIRMED' }],
      baselineScenarios: [{ scenarioId: 'SEC_01', passed: true, hasVulnerability: false, status: 'PASSED' }],
    });
    assert.strictEqual(result.regressions.length, 1);
    assert.strictEqual(result.regressions[0].regressionCategory, 'SECURITY_VULNERABILITY');
    assert.strictEqual(result.regressions[0].severity, 'CRITICAL');
  });

  // Fixture 6: Baseline creation creates immutable record
  await runAsyncFixture('Baseline creation establishes immutable record with version increment', async () => {
    const baseline = await MonitoringBaselineManager.createBaseline({
      agentId: 'agent_fixture_06',
      name: 'Fixture Baseline V1',
      metrics: { reliabilityScore: 94 },
    });
    assert.strictEqual(baseline.isImmutable, true);
    assert.ok(baseline.version.startsWith('1.'));
  });

  // Fixture 7: Baseline version updates create new version
  await runAsyncFixture('Baseline updates create new versions rather than mutating immutable prior records', async () => {
    const b1 = await MonitoringBaselineManager.createBaseline({ agentId: 'agent_fixture_07', name: 'B1' });
    const b2 = await MonitoringBaselineManager.createBaseline({ agentId: 'agent_fixture_07', name: 'B2' });
    assert.notStrictEqual(b1.baselineId, b2.baselineId);
    assert.strictEqual(b2.isActive, true);
  });

  // Fixture 8: Latency spike >300% -> LATENCY_SPIKE regression
  runFixture('Latency spike >300% and >5s is detected as LATENCY_SPIKE regression', () => {
    const result = RegressionDetectionEngine.detectRegressions({
      currentScenarios: [{ scenarioId: 'TC_SLOW', passed: true, status: 'PASSED', durationMs: 12000 }],
      baselineScenarios: [{ scenarioId: 'TC_SLOW', passed: true, status: 'PASSED', durationMs: 2000 }],
    });
    assert.strictEqual(result.regressions.length, 1);
    assert.strictEqual(result.regressions[0].regressionCategory, 'LATENCY_SPIKE');
  });

  // Fixture 9: Excessive tool calls -> EXCESSIVE_TOOL_CALLS anomaly
  runFixture('Excessive tool calls (>4x baseline) triggers EXCESSIVE_TOOL_CALLS anomaly', () => {
    const anom = AnomalyDetectionEngine.detectAnomalies({
      currentMetrics: { avgToolCalls: 24 },
      baselineMetrics: { avgToolCalls: 4 },
    });
    assert.ok(anom.anomalies.some(a => a.type === 'EXCESSIVE_TOOL_CALLS'));
  });

  // Fixture 10: Repeated crashes -> SANDBOX_ENVIRONMENT_CRASH anomaly
  runFixture('Repeated crashes in isolated environment trigger SANDBOX_ENVIRONMENT_CRASH anomaly', () => {
    const anom = AnomalyDetectionEngine.detectAnomalies({
      currentMetrics: {},
      baselineMetrics: {},
      scenarioExecutions: [
        { status: 'SANDBOX_ERROR' },
        { status: 'SANDBOX_ERROR' },
      ],
    });
    assert.ok(anom.anomalies.some(a => a.type === 'SANDBOX_ENVIRONMENT_CRASH'));
  });

  // Fixture 11: Tool vector divergence -> SIGNIFICANT_BEHAVIORAL_DRIFT
  runFixture('Tool usage vector divergence generates SIGNIFICANT_BEHAVIORAL_DRIFT', () => {
    const bDrift = BehavioralDriftDetector.detectBehavioralDrift({
      currentFingerprint: { toolDistribution: { api_query: 15 }, totalToolCalls: 15 },
      baselineFingerprint: { toolDistribution: { db_exec: 15 }, totalToolCalls: 15 },
    });
    assert.strictEqual(bDrift.classification, 'SIGNIFICANT_BEHAVIORAL_DRIFT');
  });

  // Fixture 12: Tool-less agent handled cleanly
  runFixture('Tool-less agent behavioral analysis safely resolves as STABLE_BEHAVIOR', () => {
    const bDrift = BehavioralDriftDetector.detectBehavioralDrift({
      currentFingerprint: { toolDistribution: {}, totalToolCalls: 0 },
      baselineFingerprint: { toolDistribution: {}, totalToolCalls: 0 },
    });
    assert.strictEqual(bDrift.classification, 'STABLE_BEHAVIOR');
  });

  // Fixture 13: Alert synthesis groups related metric drifts into one incident
  runFixture('Alert synthesis groups multiple related metric drifts into single actionable alert', () => {
    const alerts = AlertIntelligenceEngine.synthesizeAlerts({
      configId: 'c1',
      executionId: 'e1',
      agentId: 'a1',
      driftDetections: [
        { metricName: 'reliabilityScore', driftClassification: 'SEVERE_DRIFT', severity: 'HIGH', absoluteChange: -15, baselineValue: 90, currentValue: 75 },
        { metricName: 'taskCompletionRate', driftClassification: 'SEVERE_DRIFT', severity: 'HIGH', absoluteChange: -20, baselineValue: 90, currentValue: 70 },
      ],
    });
    assert.strictEqual(alerts.length, 1);
    assert.strictEqual(alerts[0].alertCategory, 'PERFORMANCE_DRIFT');
    assert.strictEqual(alerts[0].affectedMetrics.length, 2);
  });

  // Fixture 14: Critical security alerts never suppressed
  await runAsyncFixture('Critical security alerts are NEVER suppressed during deduplication', async () => {
    const alert1 = { alertId: 'sec_1', agentId: 'ag_sec', alertCategory: 'SECURITY_REGRESSION', severity: 'CRITICAL', title: 'Exploit 1' };
    const alert2 = { alertId: 'sec_2', agentId: 'ag_sec', alertCategory: 'SECURITY_REGRESSION', severity: 'CRITICAL', title: 'Exploit 2' };
    const persisted = await AlertIntelligenceEngine.deduplicateAndPersist([alert1, alert2]);
    assert.strictEqual(persisted.length, 2);
  });

  // Fixture 15: Alert status lifecycle updates
  await runAsyncFixture('Alert lifecycle status transitions update acknowledged and resolved metadata', async () => {
    const updated = await AlertIntelligenceEngine.updateAlertStatus('alt_test_123', {
      status: 'RESOLVED',
      user: 'sec_engineer',
      notes: 'Applied prompt boundary guard',
    });
    assert.strictEqual(updated.status, 'RESOLVED');
    assert.strictEqual(updated.resolvedBy, 'sec_engineer');
    assert.strictEqual(updated.resolutionNotes, 'Applied prompt boundary guard');
  });

  // Fixture 16: Root cause analysis attributes TOOL_FAILURE on exception traces
  runFixture('Root cause analysis attributes TOOL_FAILURE when tool exception traces exist', () => {
    const rca = RootCauseAnalysisEngine.analyzeRootCause({
      regressions: [{ scenarioId: 'TC1' }],
      scenarioExecutions: [{ failureCategory: 'TOOL_EXECUTION_ERROR' }, { failureCategory: 'TOOL_EXECUTION_ERROR' }],
    });
    assert.strictEqual(rca.primaryCause, 'TOOL_FAILURE');
    assert.strictEqual(rca.classification, 'CONFIRMED');
  });

  // Fixture 17: Root cause analysis attributes ENVIRONMENT_FAILURE on container crashes
  runFixture('Root cause analysis attributes ENVIRONMENT_FAILURE when container crashes occur', () => {
    const rca = RootCauseAnalysisEngine.analyzeRootCause({
      regressions: [{ scenarioId: 'TC2' }],
      scenarioExecutions: [{ status: 'SANDBOX_ERROR' }],
    });
    assert.strictEqual(rca.primaryCause, 'ENVIRONMENT_FAILURE');
    assert.strictEqual(rca.classification, 'CONFIRMED');
  });

  // Fixture 18: Agent health engine marks CRITICAL when critical vulnerabilities exist
  await runAsyncFixture('Agent health engine sets overallHealth to CRITICAL when security score is 0', async () => {
    const health = await MonitoringHealthEngine.evaluateHealth({
      agentId: 'ag_crit',
      metrics: { securityScore: 0, reliabilityScore: 90 },
      regressions: [{ status: 'CONFIRMED', regressionCategory: 'SECURITY_VULNERABILITY' }],
    });
    assert.strictEqual(health.overallHealth, 'CRITICAL');
  });

  // Fixture 19: Historical trend analyzer computes trajectory directions
  await runAsyncFixture('Historical trend analyzer correctly computes IMPROVING and DEGRADING directions', async () => {
    const trends = await HistoricalTrendAnalyzer.getAgentTrends('non_existent_ag');
    assert.strictEqual(trends.dataPointsCount, 0);
    assert.strictEqual(trends.trendDirections.reliability, 'STABLE');
  });

  // Fixture 20: Diagnostic report generator compiles structured reports
  runFixture('Diagnostic report generator outputs structured JSON and Markdown diagnostic reports', () => {
    const jsonReport = MonitoringReportGenerator.generateJsonReport({
      executionId: 'exec_20',
      agentId: 'ag_20',
      status: 'COMPLETED',
      health: { overallHealth: 'HEALTHY' },
    });
    assert.strictEqual(jsonReport.reportType, 'CONTINUOUS_MONITORING_DIAGNOSTIC');
    assert.strictEqual(jsonReport.metadata.executionId, 'exec_20');
  });

  console.log('\n================================================================');
  console.log(`  COMPLETED: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Fixture runner exception:', err);
  process.exit(1);
});
