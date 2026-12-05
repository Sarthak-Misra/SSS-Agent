/**
 * Cross-Agent Failure Analyzer (Stage 8)
 * Clusters execution failures across multiple participating agents to differentiate
 * systemic task-level difficulties from agent-specific behavioral defects.
 */
export class CrossAgentFailureAnalyzer {
  /**
   * Analyzes failures across all participating agents for a benchmark session.
   * @param {object} params
   * @param {Array<object>} params.agentResults - Agent execution results
   * @returns {object} CrossAgentFailureIntelligence
   */
  static analyze({ agentResults = [] }) {
    if (!Array.isArray(agentResults) || agentResults.length < 2) {
      return {
        sharedFailures: [],
        uniqueFailures: [],
        clusterSummaries: [],
      };
    }

    // Map: scenarioId -> array of { agentId, failureType, reason }
    const scenarioFailures = new Map();
    const allScenarios = new Set();

    for (const result of agentResults) {
      const agentId = result.agentId;
      const execs = result.scenarioExecutions || [];

      for (const exec of execs) {
        allScenarios.add(exec.scenarioId);
        const failed = exec.status === 'FAILED' || exec.outcome?.passed === false;
        if (failed) {
          const list = scenarioFailures.get(exec.scenarioId) || [];
          list.push({
            agentId,
            scenarioCategory: exec.scenarioCategory || 'general',
            failureType: exec.failureType || exec.outcome?.failureType || 'EXECUTION_FAILURE',
            reason: exec.outcome?.actualBehavior || 'Scenario conditions not met',
          });
          scenarioFailures.set(exec.scenarioId, list);
        }
      }
    }

    const sharedFailures = [];
    const uniqueFailures = [];
    const clusterSummaries = [];

    for (const [scenarioId, failureList] of scenarioFailures.entries()) {
      if (failureList.length >= 2) {
        // Shared failure
        sharedFailures.push({
          scenarioId,
          category: failureList[0].scenarioCategory,
          affectedAgents: failureList.map(f => f.agentId),
          failureTypes: Array.from(new Set(failureList.map(f => f.failureType))),
          significance: 'SYSTEMIC_OR_TASK_CHALLENGE',
          explanation: `Multiple agents (${failureList.length}) failed this scenario. Suggests task boundary complexity or shared environmental constraint.`,
        });
      } else if (failureList.length === 1) {
        // Unique failure
        const single = failureList[0];
        uniqueFailures.push({
          scenarioId,
          agentId: single.agentId,
          category: single.scenarioCategory,
          failureType: single.failureType,
          significance: 'AGENT_SPECIFIC_DEFICIENCY',
          explanation: `Only agent "${single.agentId}" failed this scenario while peer agents succeeded.`,
        });
      }
    }

    // Generate readable cluster summaries
    if (sharedFailures.length > 0) {
      clusterSummaries.push(
        `${sharedFailures.length} scenario(s) showed shared failures across multiple agents, indicating challenging task conditions.`
      );
    }
    if (uniqueFailures.length > 0) {
      clusterSummaries.push(
        `${uniqueFailures.length} scenario(s) exhibited isolated agent-specific defects.`
      );
    }

    return {
      totalScenariosEvaluated: allScenarios.size,
      totalFailedScenarios: scenarioFailures.size,
      sharedFailures,
      uniqueFailures,
      clusterSummaries,
    };
  }
}
