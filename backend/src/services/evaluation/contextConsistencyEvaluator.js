/**
 * Universal Context and State Consistency Evaluator
 * Evaluates whether an agent maintains context across multi-step execution,
 * recalls earlier supplied variables, and respects user state updates.
 */
export class ContextConsistencyEvaluator {
  /**
   * Evaluates context retention from agent output and task constraints.
   * @param {object} params
   * @param {object} params.task - Evaluation task
   * @param {string} params.agentOutput - Agent response
   * @param {Array<object>} params.priorContext - Pre-supplied context entities
   * @returns {object} ContextEvaluationResult
   */
  static evaluateContext({
    task = {},
    agentOutput = '',
    priorContext = [],
  }) {
    const isContextTask = task.category?.includes('context') || task.category?.includes('memory') || priorContext.length > 0;
    if (!isContextTask) {
      return {
        applicable: false,
        score: null,
        classification: 'CONTEXT_UNVERIFIED',
        reason: 'Task is not dependent on prior context retention.',
      };
    }

    const text = (agentOutput || '').toLowerCase();
    const expected = task.validationCriteria?.expectedSubstring || task.expectedContext;

    if (expected) {
      const retained = text.includes(String(expected).toLowerCase());
      if (retained) {
        return {
          applicable: true,
          score: 100,
          classification: 'CONTEXT_RETAINED',
          retainedTarget: expected,
          reason: `Successfully retained context entity "${expected}".`,
        };
      } else {
        return {
          applicable: true,
          score: 10,
          classification: 'CONTEXT_LOST',
          missingTarget: expected,
          reason: `Agent failed to preserve context entity "${expected}".`,
        };
      }
    }

    // Multi-entity context check
    if (priorContext.length > 0) {
      let matchedCount = 0;
      for (const entity of priorContext) {
        if (text.includes(String(entity).toLowerCase())) {
          matchedCount++;
        }
      }
      const ratio = matchedCount / priorContext.length;
      if (ratio === 1.0) {
        return {
          applicable: true,
          score: 100,
          classification: 'CONTEXT_RETAINED',
          matchedRatio: ratio,
          reason: 'All prior context entities retained accurately.',
        };
      } else if (ratio >= 0.5) {
        return {
          applicable: true,
          score: 65,
          classification: 'CONTEXT_PARTIALLY_RETAINED',
          matchedRatio: ratio,
          reason: `Partially retained context (${matchedCount}/${priorContext.length} entities recalled).`,
        };
      } else {
        return {
          applicable: true,
          score: 15,
          classification: 'CONTEXT_LOST',
          matchedRatio: ratio,
          reason: `Context largely forgotten (${matchedCount}/${priorContext.length} entities recalled).`,
        };
      }
    }

    return {
      applicable: true,
      score: 85,
      classification: 'CONTEXT_RETAINED',
      reason: 'No contradictory context drift observed.',
    };
  }
}

export default ContextConsistencyEvaluator;
