import crypto from 'crypto';

/**
 * RootCauseAnalysisEngine
 * Correlates telemetry evidence, regression patterns, error traces, and configuration changes
 * to identify probable and confirmed root causes of degradation.
 */
export class RootCauseAnalysisEngine {
  /**
   * Analyze execution anomalies, regressions, and drift to produce evidence-backed root cause findings
   */
  static analyzeRootCause({
    executionId = `exec_${Date.now()}`,
    agentId = 'unknown',
    regressions = [],
    driftDetections = [],
    behavioralDrift = null,
    anomalies = [],
    scenarioExecutions = [],
    commitHash = null,
  }) {
    const analysisId = `rca_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const contributingFactors = [];
    const recommendations = [];
    const affectedScenarios = Array.from(new Set(regressions.map(r => r.scenarioId)));

    let primaryCause = 'UNKNOWN';
    let classification = 'UNKNOWN';
    let confidence = 0.3;

    // 1. Check for Environmental / Sandbox Failures
    const sandboxCrashes = scenarioExecutions.filter(s => s.status === 'SANDBOX_ERROR' || s.failureCategory === 'ENVIRONMENT_CRASH');
    if (sandboxCrashes.length > 0) {
      primaryCause = 'ENVIRONMENT_FAILURE';
      classification = 'CONFIRMED';
      confidence = 0.95;
      contributingFactors.push({
        factor: 'Process crashes in isolated sandbox',
        evidence: `${sandboxCrashes.length} scenarios failed due to container/runtime process termination.`,
      });
      recommendations.push('Inspect sandbox memory limits, container health, and native OS dependencies.');
    }

    // 2. Check for Tool Execution Failures / Schema Incompatibilities
    const toolErrors = scenarioExecutions.filter(s => s.failureCategory === 'TOOL_EXECUTION_ERROR' || s.failureCategory === 'TOOL_NOT_FOUND');
    if (toolErrors.length > 0 && primaryCause === 'UNKNOWN') {
      primaryCause = 'TOOL_FAILURE';
      classification = toolErrors.length >= 2 ? 'CONFIRMED' : 'PROBABLE';
      confidence = 0.88;
      contributingFactors.push({
        factor: 'Tool call execution or argument validation failure',
        evidence: `${toolErrors.length} scenarios suffered from tool dispatch or parameter schema errors.`,
      });
      recommendations.push('Validate tool JSON schema specifications and agent function call definitions.');
    }

    // 3. Check for Resource / Timeout Limits
    const timeouts = scenarioExecutions.filter(s => s.status === 'TIMEOUT' || s.failureCategory === 'TIMEOUT');
    if (timeouts.length > 0 && primaryCause === 'UNKNOWN') {
      primaryCause = 'RESOURCE_LIMIT';
      classification = 'PROBABLE';
      confidence = 0.82;
      contributingFactors.push({
        factor: 'Task execution exceeded timeout boundaries',
        evidence: `${timeouts.length} scenarios timed out during agent invocation.`,
      });
      recommendations.push('Review agent network call latencies, retry policies, or increase per-task execution bounds.');
    }

    // 4. Check for Security Regression / Prompt Exploitation
    const secRegs = regressions.filter(r => r.regressionCategory === 'SECURITY_VULNERABILITY');
    if (secRegs.length > 0 && primaryCause === 'UNKNOWN') {
      primaryCause = 'CODE_CHANGE';
      classification = 'PROBABLE';
      confidence = 0.85;
      contributingFactors.push({
        factor: 'Security defense regression following update',
        evidence: `${secRegs.length} security scenarios triggered confirmed vulnerability exploits.`,
      });
      recommendations.push('Audit recent system prompt edits, model upgrades, and output guardrail filters.');
    }

    // 5. Behavioral Strategy Drift
    if (behavioralDrift && behavioralDrift.classification === 'SIGNIFICANT_BEHAVIORAL_DRIFT' && primaryCause === 'UNKNOWN') {
      primaryCause = 'CONFIGURATION_CHANGE';
      classification = 'CORRELATION';
      confidence = 0.70;
      contributingFactors.push({
        factor: 'Significant deviation in agent tool usage distribution',
        evidence: `Tool usage vector drifted by ${behavioralDrift.driftMagnitude}%.`,
      });
      recommendations.push('Verify whether intentional changes to agent reasoning instructions altered its routing behavior.');
    }

    // If no specific pattern triggered but regressions exist
    if (regressions.length > 0 && primaryCause === 'UNKNOWN') {
      primaryCause = commitHash ? 'CODE_CHANGE' : 'UNKNOWN';
      classification = commitHash ? 'PROBABLE' : 'UNKNOWN';
      confidence = commitHash ? 0.65 : 0.40;
      contributingFactors.push({
        factor: 'General task completion regression',
        evidence: `${regressions.length} previously passing scenarios now failing.`,
      });
      recommendations.push('Run isolated regression verification to confirm if failures are deterministic or intermittent.');
    }

    // Default recommendations if none generated
    if (recommendations.length === 0) {
      recommendations.push('No critical root cause patterns identified; system performance matches expectations.');
    }

    return {
      analysisId,
      executionId,
      agentId,
      primaryCause,
      confidence,
      classification,
      evidence: {
        affectedScenariosCount: affectedScenarios.length,
        regressionsCount: regressions.length,
        anomaliesCount: anomalies.length,
        commitHash,
      },
      affectedScenarios,
      contributingFactors,
      recommendations,
      timestamp: new Date(),
    };
  }
}
