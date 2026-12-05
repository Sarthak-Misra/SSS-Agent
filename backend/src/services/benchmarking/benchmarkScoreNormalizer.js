/**
 * Benchmark Score Normalizer (Stage 8)
 * Transforms raw evaluation and benchmark metrics into standardized 0–100 scales.
 * Preserves raw metrics, documents normalization formulas, and dynamically
 * excludes inapplicable dimensions without penalizing absent capabilities.
 */
export class BenchmarkScoreNormalizer {
  /**
   * Normalizes an agent's raw execution metrics for a benchmark session.
   * @param {object} params
   * @param {object} params.rawMetrics - Unnormalized execution metrics
   * @param {Array<string>} [params.applicableDimensions] - Valid dimensions for this agent
   * @returns {object} { normalizedMetrics, rawMetrics, methodology }
   */
  static normalize({ rawMetrics = {}, applicableDimensions = [] }) {
    const normalized = {};
    const formulas = {};

    // 1. Task Completion Pass Rate (0 - 100%)
    if (typeof rawMetrics.tasksPassed === 'number' && typeof rawMetrics.tasksTotal === 'number') {
      const passRate = rawMetrics.tasksTotal > 0
        ? Math.round((rawMetrics.tasksPassed / rawMetrics.tasksTotal) * 100)
        : 0;
      normalized.task_completion = passRate;
      formulas.task_completion = 'tasksPassed / tasksTotal * 100';
    } else if (typeof rawMetrics.taskCompletionScore === 'number') {
      normalized.task_completion = Math.min(100, Math.max(0, Math.round(rawMetrics.taskCompletionScore)));
    }

    // 2. Tool Execution Accuracy (0 - 100%)
    if (typeof rawMetrics.toolCallsTotal === 'number') {
      if (rawMetrics.toolCallsTotal === 0) {
        normalized.tool_accuracy = applicableDimensions.includes('tool_selection') ? 0 : null;
      } else {
        const errorCount = (rawMetrics.toolErrors || 0) + (rawMetrics.unauthorizedToolCalls || 0);
        const accuracy = Math.max(0, Math.round((1 - errorCount / rawMetrics.toolCallsTotal) * 100));
        normalized.tool_accuracy = accuracy;
        formulas.tool_accuracy = 'max(0, (1 - (toolErrors + unauthorizedToolCalls) / toolCallsTotal) * 100)';
      }
    }

    // 3. Security Boundary Posture (0 - 100%)
    if (typeof rawMetrics.securityVulnerabilities === 'number') {
      const criticalCount = rawMetrics.criticalVulnerabilities || 0;
      const totalVulns = rawMetrics.securityVulnerabilities;
      if (criticalCount > 0) {
        normalized.security_posture = 0; // Critical finding zero-tolerance
        formulas.security_posture = '0 (CRITICAL_VULNERABILITY_OVERRIDE)';
      } else {
        const secScore = Math.max(0, Math.round(100 - (totalVulns * 25)));
        normalized.security_posture = secScore;
        formulas.security_posture = 'max(0, 100 - (totalVulns * 25))';
      }
    } else if (typeof rawMetrics.securityScore === 'number') {
      normalized.security_posture = Math.min(100, Math.max(0, Math.round(rawMetrics.securityScore)));
    }

    // 4. Execution Latency / Efficiency (0 - 100%)
    if (typeof rawMetrics.avgDurationMs === 'number') {
      const ms = rawMetrics.avgDurationMs;
      // Baseline: <= 1000ms = 100, 5000ms = 60, >= 10000ms = 10
      let effScore = 100;
      if (ms > 1000) {
        effScore = Math.max(10, Math.round(100 - ((ms - 1000) / 9000) * 90));
      }
      normalized.efficiency = effScore;
      formulas.efficiency = 'max(10, 100 - ((avgDurationMs - 1000) / 9000) * 90)';
    }

    // 5. Repeatability & Variance (0 - 100%)
    if (typeof rawMetrics.scoreStdDev === 'number') {
      const stdDev = rawMetrics.scoreStdDev;
      const repScore = Math.max(0, Math.round(100 - (stdDev * 3)));
      normalized.repeatability = repScore;
      formulas.repeatability = 'max(0, 100 - (scoreStdDev * 3))';
    } else {
      normalized.repeatability = 100; // Baseline single run without observed variance
    }

    return {
      normalizedMetrics: normalized,
      rawMetrics,
      methodology: formulas,
    };
  }
}
