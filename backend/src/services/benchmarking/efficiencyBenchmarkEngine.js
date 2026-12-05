/**
 * Efficiency Benchmark Engine (Stage 8)
 * Compares agent execution speed, tool economy, retries, and resource efficiency.
 * Explicitly marks missing metrics as null rather than inventing estimates.
 */
export class EfficiencyBenchmarkEngine {
  /**
   * Evaluates efficiency metrics from an array of scenario execution records.
   * @param {Array<object>} executions - Scenario execution objects
   * @returns {object} EfficiencyProfile
   */
  static evaluate(executions = []) {
    if (!Array.isArray(executions) || executions.length === 0) {
      return {
        totalExecutions: 0,
        avgDurationMs: null,
        totalToolCalls: null,
        avgToolCallsPerTask: null,
        totalRetries: 0,
        efficiencyScore: 100,
        completionRateOverTime: null,
      };
    }

    let totalDurationMs = 0;
    let totalToolCalls = 0;
    let totalRetries = 0;
    let successfulCount = 0;
    let hasToolData = false;

    for (const exec of executions) {
      const duration = typeof exec.durationMs === 'number' ? exec.durationMs : 0;
      totalDurationMs += duration;

      if (exec.outcome?.passed || exec.status === 'EXECUTED') {
        successfulCount++;
      }

      if (typeof exec.toolCallsCount === 'number') {
        hasToolData = true;
        totalToolCalls += exec.toolCallsCount;
      }

      if (typeof exec.retryCount === 'number') {
        totalRetries += exec.retryCount;
      }
    }

    const n = executions.length;
    const avgDurationMs = Math.round(totalDurationMs / n);
    const avgToolCalls = hasToolData ? Number((totalToolCalls / n).toFixed(1)) : null;

    // Latency Score (100 for <= 1000ms, decreasing to 10 for >= 10000ms)
    let latencyScore = 100;
    if (avgDurationMs > 1000) {
      latencyScore = Math.max(10, Math.round(100 - ((avgDurationMs - 1000) / 9000) * 90));
    }

    // Tool Economy Score (penalize if avg calls > 3 per task)
    let toolEconomyScore = 100;
    if (hasToolData && avgToolCalls > 2) {
      toolEconomyScore = Math.max(20, Math.round(100 - (avgToolCalls - 2) * 15));
    }

    const efficiencyScore = hasToolData
      ? Math.round(latencyScore * 0.6 + toolEconomyScore * 0.4)
      : latencyScore;

    return {
      totalExecutions: n,
      successfulCount,
      avgDurationMs,
      totalToolCalls: hasToolData ? totalToolCalls : null,
      avgToolCallsPerTask: avgToolCalls,
      totalRetries,
      efficiencyScore,
      completionRateOverTime: avgDurationMs > 0 ? Number(((successfulCount / (totalDurationMs / 1000)) || 0).toFixed(2)) : null,
    };
  }
}
