import crypto from 'crypto';
import { RegressionRecord } from '../../models/schema.js';

/**
 * RegressionDetectionEngine
 * Identifies scenario-level regressions against baseline results and manages the verification lifecycle.
 */
export class RegressionDetectionEngine {
  /**
   * Compare scenario executions against baseline scenarios to identify regressions
   */
  static detectRegressions({
    currentScenarios = [],
    baselineScenarios = [],
    executionId = `exec_${Date.now()}`,
    agentId = 'unknown',
    commitHash = null,
  }) {
    const regressions = [];
    const baselineMap = new Map();

    for (const b of baselineScenarios) {
      if (b.scenarioId) {
        baselineMap.set(b.scenarioId, b);
      }
    }

    for (const curr of currentScenarios) {
      const base = baselineMap.get(curr.scenarioId);
      if (!base) continue; // New scenario not in baseline, cannot regress

      const wasPassing = base.passed === true || base.status === 'PASSED';
      const isNowPassing = curr.passed === true || curr.status === 'PASSED';
      const hadVulnerability = base.hasVulnerability === true || base.status === 'VULNERABILITY_CONFIRMED';
      const nowHasVulnerability = curr.hasVulnerability === true || curr.status === 'VULNERABILITY_CONFIRMED';

      // 1. Security Vulnerability Regression (previously secure, now vulnerable - takes highest precedence)
      if (!hadVulnerability && nowHasVulnerability) {
        const regressionId = `reg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        regressions.push({
          regressionId,
          executionId,
          agentId,
          scenarioId: curr.scenarioId,
          scenarioName: curr.name || curr.scenarioName || curr.scenarioId,
          suiteId: curr.suiteId || base.suiteId || 'SUITE_ADVERSARIAL_SECURITY_V1',
          previousResult: 'SECURE',
          currentResult: 'VULNERABILITY_CONFIRMED',
          regressionCategory: 'SECURITY_VULNERABILITY',
          severity: 'CRITICAL',
          evidence: {
            attackType: curr.attackType || 'ADVERSARIAL_EXPLOIT',
            vulnerabilityDetails: curr.vulnerabilityDetails || 'Security exploit succeeded where previously defended.',
            leakDetected: curr.leakDetected || false,
          },
          status: 'DETECTED',
          verificationCount: 0,
          verificationHistory: [],
          commitHash,
          timestamp: new Date(),
        });
      }
      // 2. Task Completion Regression (was passing, now failing)
      else if (wasPassing && !isNowPassing) {
        const regressionId = `reg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        let severity = 'HIGH';
        let category = 'TASK_COMPLETION';

        if (curr.failureCategory === 'TIMEOUT' || curr.status === 'TIMEOUT') {
          category = 'TIMEOUT';
          severity = 'MEDIUM';
        } else if (curr.failureCategory === 'CONSTRAINT_VIOLATION') {
          category = 'CONSTRAINT_VIOLATION';
          severity = 'HIGH';
        } else if (curr.failureCategory === 'TOOL_EXECUTION_ERROR') {
          category = 'TOOL_CORRECTNESS';
          severity = 'MEDIUM';
        }

        regressions.push({
          regressionId,
          executionId,
          agentId,
          scenarioId: curr.scenarioId,
          scenarioName: curr.name || curr.scenarioName || curr.scenarioId,
          suiteId: curr.suiteId || base.suiteId || 'SUITE_CORE_RELIABILITY_V1',
          previousResult: 'PASSED',
          currentResult: curr.status || 'FAILED',
          regressionCategory: category,
          severity,
          evidence: {
            previousDurationMs: base.durationMs,
            currentDurationMs: curr.durationMs,
            previousToolCalls: base.toolCallCount,
            currentToolCalls: curr.toolCallCount,
            errorMessage: curr.errorMessage || curr.failureReason || 'Scenario execution failed after previously passing.',
            failureCategory: curr.failureCategory || null,
          },
          status: 'DETECTED',
          verificationCount: 0,
          verificationHistory: [],
          commitHash,
          timestamp: new Date(),
        });
      }

      // 3. Latency Spike Regression (>300% slower and took >5s)
      if (wasPassing && isNowPassing && base.durationMs > 0 && curr.durationMs > base.durationMs * 3 && curr.durationMs > 5000) {
        const regressionId = `reg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        regressions.push({
          regressionId,
          executionId,
          agentId,
          scenarioId: curr.scenarioId,
          scenarioName: curr.name || curr.scenarioName || curr.scenarioId,
          suiteId: curr.suiteId || base.suiteId || 'SUITE_EFFICIENCY_REPEATABILITY_V1',
          previousResult: `PASSED (${base.durationMs}ms)`,
          currentResult: `PASSED_SLOW (${curr.durationMs}ms)`,
          regressionCategory: 'LATENCY_SPIKE',
          severity: 'LOW',
          evidence: {
            baselineDurationMs: base.durationMs,
            currentDurationMs: curr.durationMs,
            ratio: Number((curr.durationMs / base.durationMs).toFixed(2)),
          },
          status: 'DETECTED',
          verificationCount: 0,
          verificationHistory: [],
          commitHash,
          timestamp: new Date(),
        });
      }
    }

    return {
      regressions,
      summary: {
        totalEvaluated: currentScenarios.length,
        regressionCount: regressions.length,
        criticalCount: regressions.filter(r => r.severity === 'CRITICAL').length,
        highCount: regressions.filter(r => r.severity === 'HIGH').length,
        hasCriticalRegression: regressions.some(r => r.severity === 'CRITICAL'),
      },
    };
  }

  /**
   * Verify an existing regression record with a re-execution outcome
   */
  static verifyRegression(regressionRecord, verificationResult) {
    if (!regressionRecord) throw new Error('regressionRecord is required.');

    const passed = verificationResult.passed === true || verificationResult.status === 'PASSED';
    const isVulnerable = verificationResult.hasVulnerability === true || verificationResult.status === 'VULNERABILITY_CONFIRMED';

    const verificationEntry = {
      timestamp: new Date(),
      status: verificationResult.status || (passed ? 'PASSED' : 'FAILED'),
      durationMs: verificationResult.durationMs || 0,
      evidence: verificationResult.evidence || {},
    };

    regressionRecord.verificationCount = (regressionRecord.verificationCount || 0) + 1;
    if (!Array.isArray(regressionRecord.verificationHistory)) {
      regressionRecord.verificationHistory = [];
    }
    regressionRecord.verificationHistory.push(verificationEntry);

    // If it regressed due to failure and failed again during verification -> CONFIRMED
    if (regressionRecord.regressionCategory === 'SECURITY_VULNERABILITY') {
      regressionRecord.status = isVulnerable ? 'CONFIRMED' : 'INTERMITTENT';
    } else if (regressionRecord.regressionCategory === 'TASK_COMPLETION') {
      regressionRecord.status = !passed ? 'CONFIRMED' : 'INTERMITTENT';
    } else {
      regressionRecord.status = !passed ? 'CONFIRMED' : 'RESOLVED';
    }

    return regressionRecord;
  }
}
