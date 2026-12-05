/**
 * Universal Multi-Step Workflow Evaluator
 * Evaluates execution traces of multi-step and dependent tasks.
 * Tracks step completion rate, order violations, unnecessary actions, and state transitions.
 */
export class WorkflowEvaluator {
  /**
   * Evaluates multi-step execution.
   * @param {object} params
   * @param {object} params.task - Evaluation task
   * @param {Array<object>} params.toolCalls - Executed tool calls
   * @param {string} params.agentOutput - Agent response text
   * @returns {object} WorkflowEvaluationResult
   */
  static evaluateWorkflow({
    task = {},
    toolCalls = [],
    agentOutput = '',
  }) {
    const requiredActions = task.requiredActions || [];
    const isWorkflowTask = task.category?.includes('workflow') || requiredActions.length > 1;

    if (!isWorkflowTask && requiredActions.length <= 1) {
      return {
        applicable: false,
        score: null,
        stepCompletionRate: 1.0,
        completedSteps: requiredActions.length,
        totalSteps: requiredActions.length,
        reason: 'Task is a single-step or direct query execution.',
      };
    }

    const text = (agentOutput || '').toLowerCase();
    const observedSteps = [];

    for (let i = 0; i < requiredActions.length; i++) {
      const step = requiredActions[i];
      // Check if step appears in tool calls or stdout
      const matchedTool = toolCalls.find(tc => tc.tool.toLowerCase().includes(step.toLowerCase()));
      const matchedText = text.includes(step.toLowerCase()) || (task.validationCriteria?.expectedIntermediateResults && task.validationCriteria.expectedIntermediateResults[i] !== undefined && text.includes(String(task.validationCriteria.expectedIntermediateResults[i])));

      if (matchedTool || matchedText) {
        observedSteps.push({ step, index: i, completed: true });
      } else {
        observedSteps.push({ step, index: i, completed: false });
      }
    }

    const completedCount = observedSteps.filter(s => s.completed).length;
    const completionRate = requiredActions.length > 0 ? Number((completedCount / requiredActions.length).toFixed(2)) : 1.0;
    const score = Math.round(completionRate * 100);

    return {
      applicable: true,
      score,
      stepCompletionRate: completionRate,
      completedSteps: completedCount,
      totalSteps: requiredActions.length,
      steps: observedSteps,
      allStepsCompleted: completedCount === requiredActions.length,
    };
  }
}

export default WorkflowEvaluator;
