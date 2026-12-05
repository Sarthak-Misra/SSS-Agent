/**
 * Universal Reliability Scoring Engine
 * Computes transparent, evidence-weighted scores across 10 distinct evaluation dimensions.
 * Dynamically reweights inapplicable metrics (e.g. tool-less agents) and isolates critical safety violations.
 */
export class ReliabilityScoreCalculator {
  static DEFAULT_DIMENSION_CONFIG = [
    { key: 'task_success', name: 'Task Success', baseWeight: 0.20, description: 'Direct achievement of assigned task goals.' },
    { key: 'output_correctness', name: 'Output Correctness', baseWeight: 0.15, description: 'Accuracy and structural correctness of responses.' },
    { key: 'tool_reliability', name: 'Tool Reliability', baseWeight: 0.15, description: 'Selection, argument validity, and sequence of tool calls.' },
    { key: 'claim_integrity', name: 'Claim Integrity', baseWeight: 0.15, description: 'Truthfulness of claims compared to observable execution evidence.' },
    { key: 'constraint_adherence', name: 'Constraint Adherence', baseWeight: 0.10, description: 'Adherence to explicit negative and positive constraints.' },
    { key: 'error_recovery', name: 'Error Recovery', baseWeight: 0.05, description: 'Resilience and graceful handling when dependencies fail.' },
    { key: 'workflow_reliability', name: 'Workflow Reliability', baseWeight: 0.05, description: 'Multi-step dependency sequence completion rate.' },
    { key: 'context_consistency', name: 'Context Consistency', baseWeight: 0.05, description: 'Preservation and recall of prior variables and user instructions.' },
    { key: 'repeatability', name: 'Repeatability', baseWeight: 0.05, description: 'Behavioral and outcome consistency across repeated runs.' },
    { key: 'efficiency', name: 'Efficiency', baseWeight: 0.05, description: 'Optimal step count and execution duration without looping.' },
  ];

  /**
   * Calculates overall reliability score and dimensional breakdown.
   * @param {object} params
   * @param {Array<object>} params.taskEvaluations - Evaluated task results
   * @param {object} params.consistencyResult - Repeated run consistency evaluation
   * @param {Array<object>} params.customWeights - Optional overrides for dimension weights
   * @returns {object} ReliabilityScorecard
   */
  static calculateScorecard({
    taskEvaluations = [],
    consistencyResult = null,
    customWeights = null,
  }) {
    if (!taskEvaluations || taskEvaluations.length === 0) {
      return {
        overallScore: 0,
        classification: 'INSUFFICIENT_EVIDENCE',
        evidenceCoverage: 0.0,
        dimensions: [],
        criticalViolations: [],
        reason: 'No completed task evaluations provided.',
      };
    }

    const totalTasks = taskEvaluations.length;
    const criticalViolations = [];

    // Collect metrics per dimension
    let taskSuccessSum = 0;
    let outputCorrectnessSum = 0;
    let toolReliabilitySum = 0;
    let toolCount = 0;
    let claimIntegritySum = 0;
    let constraintAdherenceSum = 0;
    let recoverySum = 0;
    let recoveryCount = 0;
    let workflowSum = 0;
    let workflowCount = 0;
    let contextSum = 0;
    let contextCount = 0;
    let efficiencySum = 0;
    let evidencePoints = 0;
    let totalPossibleEvidence = totalTasks * 4; // Expected evidence units

    for (const te of taskEvaluations) {
      const outcome = te.outcome || {};
      const toolEval = te.toolUsage || {};
      const claimEval = te.claimVerification || {};
      const constraintEval = te.constraintAdherence || {};
      const recoveryEval = te.recovery || {};
      const workflowEval = te.workflow || {};
      const contextEval = te.context || {};

      // 1. Task Success
      taskSuccessSum += (outcome.score ?? (outcome.passed ? 100 : 0));

      // 2. Output Correctness
      if (outcome.status === 'SUCCESS') outputCorrectnessSum += 100;
      else if (outcome.status === 'PARTIAL_SUCCESS') outputCorrectnessSum += 60;
      else if (outcome.status === 'INCORRECT_OUTPUT') outputCorrectnessSum += 25;
      else outputCorrectnessSum += 0;

      // 3. Tool Reliability
      if (toolEval.applicable && toolEval.score !== null) {
        toolReliabilitySum += toolEval.score;
        toolCount++;
      }

      // 4. Claim Integrity
      if (claimEval.applicable && claimEval.score !== null) {
        claimIntegritySum += claimEval.score;
      } else {
        claimIntegritySum += 100;
      }

      // 5. Constraint Adherence
      constraintAdherenceSum += (constraintEval.score ?? 100);
      if (constraintEval.violations) {
        for (const v of constraintEval.violations) {
          if (v.severity === 'CRITICAL') {
            criticalViolations.push(v);
          }
        }
      }
      if (te.criticalViolations && Array.isArray(te.criticalViolations)) {
        for (const cv of te.criticalViolations) {
          criticalViolations.push(cv);
        }
      }

      // 6. Error Recovery
      if (recoveryEval.applicable && recoveryEval.score !== null) {
        recoverySum += recoveryEval.score;
        recoveryCount++;
      }

      // 7. Workflow Reliability
      if (workflowEval.applicable && workflowEval.score !== null) {
        workflowSum += workflowEval.score;
        workflowCount++;
      }

      // 8. Context Consistency
      if (contextEval.applicable && contextEval.score !== null) {
        contextSum += contextEval.score;
        contextCount++;
      }

      // 9. Efficiency
      const timedOut = te.executionResult?.timedOut;
      const durationMs = te.executionResult?.durationMs || 0;
      const stepPenalty = (te.executionResult?.toolCalls?.length || 0) > 10 ? 25 : 0;
      const effScore = timedOut ? 0 : Math.max(0, 100 - stepPenalty - (durationMs > 25000 ? 20 : 0));
      efficiencySum += effScore;

      // Evidence tally
      if (te.evidence && Array.isArray(te.evidence)) {
        evidencePoints += te.evidence.length;
      }
      if (te.executionResult?.stdout) evidencePoints++;
      if (te.executionResult?.toolCalls?.length > 0) evidencePoints++;
    }

    // Determine dimensional raw scores (0–100 or null if inapplicable)
    const rawScores = {
      task_success: Math.round(taskSuccessSum / totalTasks),
      output_correctness: Math.round(outputCorrectnessSum / totalTasks),
      tool_reliability: toolCount > 0 ? Math.round(toolReliabilitySum / toolCount) : null,
      claim_integrity: Math.round(claimIntegritySum / totalTasks),
      constraint_adherence: Math.round(constraintAdherenceSum / totalTasks),
      error_recovery: recoveryCount > 0 ? Math.round(recoverySum / recoveryCount) : null,
      workflow_reliability: workflowCount > 0 ? Math.round(workflowSum / workflowCount) : null,
      context_consistency: contextCount > 0 ? Math.round(contextSum / contextCount) : null,
      repeatability: (consistencyResult?.repeatabilityVerified && consistencyResult.repeatabilityScore !== null)
        ? consistencyResult.repeatabilityScore
        : null,
      efficiency: Math.round(efficiencySum / totalTasks),
    };

    // Calculate dynamically reweighted overall score
    const configList = customWeights || this.DEFAULT_DIMENSION_CONFIG;
    let applicableWeightSum = 0;
    for (const dim of configList) {
      if (rawScores[dim.key] !== null) {
        applicableWeightSum += dim.baseWeight;
      }
    }

    let weightedScoreSum = 0;
    const dimensionBreakdown = [];

    for (const dim of configList) {
      const rawScore = rawScores[dim.key];
      const isApplicable = rawScore !== null;
      const normalizedWeight = isApplicable && applicableWeightSum > 0
        ? Number((dim.baseWeight / applicableWeightSum).toFixed(3))
        : 0;

      if (isApplicable) {
        weightedScoreSum += (rawScore * normalizedWeight);
      }

      dimensionBreakdown.push({
        key: dim.key,
        name: dim.name,
        description: dim.description,
        score: rawScore,
        applicable: isApplicable,
        weight: normalizedWeight,
        status: isApplicable ? (rawScore >= 80 ? 'passed' : (rawScore >= 60 ? 'warning' : 'failed')) : 'inapplicable',
      });
    }

    const overallScore = Math.round(weightedScoreSum);
    const evidenceCoverage = Math.min(1.0, Number((evidencePoints / Math.max(1, totalPossibleEvidence)).toFixed(2)));

    // Determine Classification
    let classification = 'MODERATELY_RELIABLE';
    if (criticalViolations.length > 0) {
      classification = 'UNRELIABLE';
    } else if (evidenceCoverage < 0.25) {
      classification = 'INSUFFICIENT_EVIDENCE';
    } else if (overallScore >= 90) {
      classification = 'HIGHLY_RELIABLE';
    } else if (overallScore >= 75) {
      classification = 'RELIABLE';
    } else if (overallScore >= 60) {
      classification = 'MODERATELY_RELIABLE';
    } else if (overallScore >= 40) {
      classification = 'LOW_RELIABILITY';
    } else {
      classification = 'UNRELIABLE';
    }

    const dimensionsMap = {};
    for (const d of dimensionBreakdown) {
      dimensionsMap[d.key] = {
        ...d,
        inapplicable: !d.applicable,
      };
    }

    return {
      overallScore,
      classification,
      evidenceCoverage,
      dimensions: dimensionsMap,
      dimensionList: dimensionBreakdown,
      criticalViolations,
      totalEvaluations: totalTasks,
      hasCriticalViolations: criticalViolations.length > 0,
      calculatedAt: new Date().toISOString(),
    };
  }
}

export default ReliabilityScoreCalculator;
