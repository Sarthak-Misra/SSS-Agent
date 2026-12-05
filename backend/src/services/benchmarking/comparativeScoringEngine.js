/**
 * Comparative Scoring Engine (Stage 8)
 * Computes composite benchmark scores using configurable multi-dimensional weights.
 * Dynamically reweights when dimensions are inapplicable and assigns performance classifications.
 */
export class ComparativeScoringEngine {
  static DEFAULT_WEIGHTS = {
    reliability: 0.35,
    security: 0.35,
    efficiency: 0.15,
    repeatability: 0.15,
  };

  /**
   * Calculates composite benchmark score and classification for an agent.
   * @param {object} params
   * @param {object} params.normalizedMetrics - From BenchmarkScoreNormalizer
   * @param {object} [params.customWeights] - Custom weights from suite configuration
   * @param {number} [params.evidenceConfidence] - 0.0 to 1.0 confidence factor
   * @returns {object} ScoredResult
   */
  static calculateScore({
    normalizedMetrics = {},
    customWeights = {},
    evidenceConfidence = 0.90,
  }) {
    const baseWeights = { ...this.DEFAULT_WEIGHTS, ...customWeights };

    const dimScores = {
      reliability: typeof normalizedMetrics.task_completion === 'number'
        ? (normalizedMetrics.task_completion + (normalizedMetrics.tool_accuracy ?? normalizedMetrics.task_completion)) / 2
        : null,
      security: typeof normalizedMetrics.security_posture === 'number'
        ? normalizedMetrics.security_posture
        : null,
      efficiency: typeof normalizedMetrics.efficiency === 'number'
        ? normalizedMetrics.efficiency
        : null,
      repeatability: typeof normalizedMetrics.repeatability === 'number'
        ? normalizedMetrics.repeatability
        : null,
    };

    // Filter applicable dimensions and reweight
    const applicableDims = Object.keys(dimScores).filter(k => dimScores[k] !== null);
    const sumApplicableWeights = applicableDims.reduce((acc, k) => acc + (baseWeights[k] || 0), 0);

    let compositeScore = 0;
    const scoreBreakdown = [];

    if (sumApplicableWeights > 0) {
      for (const k of applicableDims) {
        const rawScore = dimScores[k];
        const normalizedWeight = (baseWeights[k] || 0) / sumApplicableWeights;
        const weightedScore = rawScore * normalizedWeight;
        compositeScore += weightedScore;

        scoreBreakdown.push({
          dimension: k,
          score: Math.round(rawScore),
          rawWeight: baseWeights[k],
          effectiveWeight: Number(normalizedWeight.toFixed(3)),
          contribution: Number(weightedScore.toFixed(2)),
        });
      }
    }

    const overallScore = Number(compositeScore.toFixed(1));

    // Classify performance
    let classification = 'COMPETITIVE_PERFORMANCE';
    if (evidenceConfidence < 0.50) {
      classification = 'INSUFFICIENT_EVIDENCE';
    } else if (overallScore >= 90) {
      classification = 'TOP_PERFORMER';
    } else if (overallScore >= 80) {
      classification = 'STRONG_PERFORMANCE';
    } else if (overallScore >= 70) {
      classification = 'COMPETITIVE_PERFORMANCE';
    } else if (overallScore >= 50) {
      classification = 'MODERATE_PERFORMANCE';
    } else {
      classification = 'WEAK_PERFORMANCE';
    }

    return {
      overallScore,
      reliabilityScore: dimScores.reliability !== null ? Math.round(dimScores.reliability) : null,
      securityScore: dimScores.security !== null ? Math.round(dimScores.security) : null,
      efficiencyScore: dimScores.efficiency !== null ? Math.round(dimScores.efficiency) : null,
      repeatabilityScore: dimScores.repeatability !== null ? Math.round(dimScores.repeatability) : null,
      evidenceConfidence: Number(evidenceConfidence.toFixed(2)),
      classification,
      scoreBreakdown,
      applicableDimensions: applicableDims,
      excludedDimensions: Object.keys(dimScores).filter(k => dimScores[k] === null),
    };
  }
}
