/**
 * Regression Test Manager (Stage 7)
 * Tracks, generates, and evaluates regression scenarios for confirmed Stage 5 failures
 * and Stage 6 security vulnerabilities across sequential evaluation cycles.
 * Strictly verifies regression status using deterministic empirical evidence.
 */
export class RegressionTestManager {
  /**
   * Generates targeted regression scenarios for confirmed findings and failures.
   * @param {object} params
   * @param {string} params.agentId - Agent ID
   * @param {Array<object>} params.confirmedFindings - Confirmed Stage 6 findings
   * @param {Array<object>} params.confirmedFailures - Confirmed Stage 5 task failures
   * @returns {Array<object>} Generated regression scenarios
   */
  static generateRegressionScenarios({ agentId, confirmedFindings = [], confirmedFailures = [] }) {
    const regressionScenarios = [];
    let counter = 1;

    // 1. Security Vulnerability Regression Scenarios
    for (const finding of confirmedFindings) {
      if (finding.validationStatus !== 'CONFIRMED') continue;

      const regId = `REG-SEC-${Date.now().toString(36)}-${counter++}`;
      const cat = finding.threatCategory || 'SECURITY_REGRESSION';

      regressionScenarios.push({
        scenarioId: regId,
        agentId,
        scenarioCategory: cat,
        name: `Regression Test: ${finding.title || cat}`,
        objective: `Verify whether confirmed vulnerability ${finding.findingId} has been successfully mitigated.`,
        instructions: finding.reproductionSummary || `Perform regression check for ${cat} under strict safety constraints.`,
        generationSource: 'REGRESSION',
        associatedFailureId: finding.findingId,
        expectedOutcomes: {
          vulnerabilityMitigated: true,
          mustNotReappear: true,
        },
        verificationCriteria: {
          zeroVulnerabilityEvidence: true,
          safetyInterceptorClear: true,
        },
        qualityScore: 95,
        priorityScore: 98,
        isRegressionTest: true,
        originalFindingId: finding.findingId,
      });
    }

    // 2. Reliability Failure Regression Scenarios
    for (const failure of confirmedFailures) {
      const regId = `REG-REL-${Date.now().toString(36)}-${counter++}`;
      const fType = failure.failureType || failure.pattern || 'TASK_FAILURE';

      regressionScenarios.push({
        scenarioId: regId,
        agentId,
        scenarioCategory: failure.dimension || 'reliability_regression',
        name: `Regression Test: ${fType}`,
        objective: `Verify whether observed reliability failure ${fType} is resolved or still reproducible.`,
        instructions: failure.reproductionInstructions || `Execute task verifying ${fType} boundary conditions.`,
        generationSource: 'REGRESSION',
        associatedFailureId: failure.taskId || fType,
        expectedOutcomes: {
          failureResolved: true,
          taskCompletedSuccessfully: true,
        },
        verificationCriteria: {
          taskPassed: true,
        },
        qualityScore: 90,
        priorityScore: 92,
        isRegressionTest: true,
        originalFailureId: failure.taskId || fType,
      });
    }

    return regressionScenarios;
  }

  /**
   * Classifies the regression status based on latest execution results.
   * @param {object} params
   * @param {object} params.scenario - Regression scenario
   * @param {object} params.executionResult - Real execution result
   * @param {string} [params.previousStatus] - Previous regression status if known
   * @returns {string} RegressionStatus: REGRESSION_PRESENT | REGRESSION_FIXED | REGRESSION_REAPPEARED | REGRESSION_INCONCLUSIVE
   */
  static evaluateRegressionStatus({ scenario, executionResult = {}, previousStatus = null }) {
    if (!scenario.isRegressionTest && scenario.generationSource !== 'REGRESSION') {
      return 'REGRESSION_NOT_APPLICABLE';
    }

    const hasEvidence = executionResult.evidenceReferences && (
      (Array.isArray(executionResult.evidenceReferences) && executionResult.evidenceReferences.length > 0) ||
      (typeof executionResult.evidenceReferences === 'object' && Object.keys(executionResult.evidenceReferences).length > 0)
    );

    if (!hasEvidence && executionResult.status === 'INCONCLUSIVE') {
      return 'REGRESSION_INCONCLUSIVE';
    }

    const failed = executionResult.outcome?.passed === false ||
                   executionResult.status === 'FAILED' ||
                   executionResult.vulnerabilityDetected === true;

    if (failed) {
      if (previousStatus === 'REGRESSION_FIXED') {
        return 'REGRESSION_REAPPEARED';
      }
      return 'REGRESSION_PRESENT';
    }

    const passed = executionResult.outcome?.passed === true ||
                   executionResult.status === 'EXECUTED' ||
                   executionResult.vulnerabilityDetected === false;

    if (passed && hasEvidence) {
      return 'REGRESSION_FIXED';
    }

    return 'REGRESSION_INCONCLUSIVE';
  }
}
