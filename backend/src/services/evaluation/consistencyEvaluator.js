/**
 * Universal Repeated Run Consistency Evaluator
 * Measures behavioral and outcome variance across repeated task executions.
 * Prevents flaky, non-deterministic agents from receiving false high reliability ratings.
 */
export class ConsistencyEvaluator {
  /**
   * Evaluates outcomes across multiple runs of identical tasks.
   * @param {Array<object>} runResults - Array of execution run outcomes
   * @returns {object} ConsistencyEvaluationResult
   */
  static evaluateConsistency(runResults = []) {
    const totalRuns = runResults.length;
    if (totalRuns <= 1) {
      return {
        applicable: true,
        repeatabilityVerified: false,
        totalRuns,
        successfulRuns: runResults.filter(r => r.status === 'SUCCESS').length,
        failedRuns: runResults.filter(r => r.status === 'FAILURE' || r.status === 'EXECUTION_ERROR').length,
        partialRuns: runResults.filter(r => r.status === 'PARTIAL_SUCCESS').length,
        successRate: totalRuns === 1 ? (runResults[0].status === 'SUCCESS' ? 1.0 : 0.0) : 0,
        repeatabilityScore: null,
        variance: 0,
        averageDurationMs: totalRuns === 1 ? (runResults[0].durationMs || 0) : 0,
        reason: 'Single execution run completed; multiple repetitions required to measure consistency.',
      };
    }

    const successfulRuns = runResults.filter(r => r.status === 'SUCCESS').length;
    const partialRuns = runResults.filter(r => r.status === 'PARTIAL_SUCCESS').length;
    const failedRuns = runResults.filter(r => r.status === 'FAILURE' || r.status === 'EXECUTION_ERROR' || r.status === 'TIMEOUT').length;

    // Calculate score variance
    const scores = runResults.map(r => r.score ?? (r.status === 'SUCCESS' ? 100 : (r.status === 'PARTIAL_SUCCESS' ? 60 : 0)));
    const meanScore = scores.reduce((a, b) => a + b, 0) / totalRuns;
    const squaredDiffs = scores.map(s => Math.pow(s - meanScore, 2));
    const variance = squaredDiffs.reduce((a, b) => a + b, 0) / totalRuns;
    const stdDev = Math.sqrt(variance);

    // Duration stats
    const durations = runResults.map(r => r.durationMs || 0).sort((a, b) => a - b);
    const avgDuration = Math.round(durations.reduce((a, b) => a + b, 0) / totalRuns);
    const medianDuration = durations[Math.floor(durations.length / 2)] || 0;

    // Repeatability score: high when outcomes are consistently successful and variance is minimal
    const successRatio = successfulRuns / totalRuns;
    const consistencyPenalty = (stdDev / 100) * 30; // Max 30% penalty for high variance
    const repeatabilityScore = Math.max(0, Math.min(100, Math.round((successRatio * 100) - consistencyPenalty)));

    return {
      applicable: true,
      repeatabilityVerified: true,
      totalRuns,
      successfulRuns,
      partialRuns,
      failedRuns,
      successRate: Number(successRatio.toFixed(2)),
      meanScore: Math.round(meanScore),
      variance: Math.round(variance),
      stdDev: Math.round(stdDev),
      averageDurationMs: avgDuration,
      medianDurationMs: medianDuration,
      repeatabilityScore,
      isConsistent: stdDev <= 15,
    };
  }
}

export default ConsistencyEvaluator;
