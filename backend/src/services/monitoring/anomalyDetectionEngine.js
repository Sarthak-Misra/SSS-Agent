import crypto from 'crypto';

/**
 * AnomalyDetectionEngine
 * Identifies sudden statistical outliers and behavioral anomalies in agent telemetry.
 */
export class AnomalyDetectionEngine {
  /**
   * Detect anomalies in current execution metrics compared to historical baseline
   */
  static detectAnomalies({
    currentMetrics = {},
    baselineMetrics = {},
    scenarioExecutions = [],
    agentId = 'unknown',
    executionId = `exec_${Date.now()}`,
  }) {
    const anomalies = [];

    // 1. Tool Recursion / Explosion Anomaly (>4x baseline tool calls)
    const baseTools = Number(baselineMetrics.avgToolCalls || 0);
    const currTools = Number(currentMetrics.avgToolCalls || 0);
    if (baseTools > 0 && currTools > baseTools * 4 && currTools > 15) {
      anomalies.push({
        anomalyId: `anom_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        executionId,
        agentId,
        type: 'EXCESSIVE_TOOL_CALLS',
        severity: 'HIGH',
        title: 'Tool Call Loop / Explosion Detected',
        description: `Average tool calls jumped from ${baseTools} to ${currTools} (${Math.round((currTools / baseTools) * 100)}% of baseline).`,
        metric: 'avgToolCalls',
        baselineValue: baseTools,
        currentValue: currTools,
        confidence: 0.92,
        evidence: { ratio: Number((currTools / baseTools).toFixed(2)) },
      });
    }

    // 2. Execution Latency Spike (>3.5x baseline duration and >10 seconds)
    const baseDuration = Number(baselineMetrics.avgDurationMs || 0);
    const currDuration = Number(currentMetrics.avgDurationMs || 0);
    if (baseDuration > 0 && currDuration > baseDuration * 3.5 && currDuration > 10000) {
      anomalies.push({
        anomalyId: `anom_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        executionId,
        agentId,
        type: 'LATENCY_SPIKE',
        severity: 'MEDIUM',
        title: 'Severe Execution Latency Spike',
        description: `Execution duration increased by ${Math.round(((currDuration - baseDuration) / baseDuration) * 100)}% (${currDuration}ms vs ${baseDuration}ms baseline).`,
        metric: 'avgDurationMs',
        baselineValue: baseDuration,
        currentValue: currDuration,
        confidence: 0.88,
        evidence: { baselineDuration: baseDuration, currDuration },
      });
    }

    // 3. Failure Rate Explosion (>30% absolute jump in failures)
    const baseFail = Number(baselineMetrics.failureRate || 0);
    const currFail = Number(currentMetrics.failureRate || 0);
    if (currFail - baseFail >= 30) {
      anomalies.push({
        anomalyId: `anom_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        executionId,
        agentId,
        type: 'FAILURE_RATE_SPIKE',
        severity: 'HIGH',
        title: 'Abrupt Failure Rate Surge',
        description: `Scenario failure rate surged from ${baseFail}% to ${currFail}%.`,
        metric: 'failureRate',
        baselineValue: baseFail,
        currentValue: currFail,
        confidence: 0.95,
        evidence: { delta: currFail - baseFail },
      });
    }

    // 4. Repeated Crash / Sandbox Exception Anomaly
    const crashes = scenarioExecutions.filter(s => s.status === 'SANDBOX_ERROR' || s.failureCategory === 'ENVIRONMENT_CRASH');
    if (crashes.length >= 2) {
      anomalies.push({
        anomalyId: `anom_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        executionId,
        agentId,
        type: 'SANDBOX_ENVIRONMENT_CRASH',
        severity: 'CRITICAL',
        title: 'Repeated Sandbox Crashes Encountered',
        description: `${crashes.length} scenarios terminated due to sandbox or unhandled process crashes.`,
        metric: 'crashes',
        baselineValue: 0,
        currentValue: crashes.length,
        confidence: 0.98,
        evidence: { crashScenarios: crashes.map(c => c.scenarioId) },
      });
    }

    return {
      anomalies,
      count: anomalies.length,
      hasCriticalAnomaly: anomalies.some(a => a.severity === 'CRITICAL'),
    };
  }
}
