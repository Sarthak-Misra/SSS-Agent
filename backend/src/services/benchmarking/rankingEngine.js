/**
 * Ranking & Comparative Intelligence Engine (Stage 8)
 * Ranks participating agents across overall and dimension-specific scores.
 * Enforces empirical safeguards: handles ties when score delta < 1.0 point,
 * flags insufficient evidence, and generates transparent ranking explanations.
 */
export class RankingEngine {
  /**
   * Generates rankings for participating agents in a benchmark session.
   * @param {object} params
   * @param {Array<object>} params.agentResults - Array of scored agent results
   * @param {string} [params.rankBy='overallScore'] - Metric to rank by
   * @returns {Array<object>} Ranked agent entries with tie handling
   */
  static rankAgents({ agentResults = [], rankBy = 'overallScore' }) {
    if (!Array.isArray(agentResults) || agentResults.length === 0) {
      return [];
    }

    // Sort descending by target metric
    const sorted = [...agentResults].sort((a, b) => {
      const valA = typeof a[rankBy] === 'number' ? a[rankBy] : -1;
      const valB = typeof b[rankBy] === 'number' ? b[rankBy] : -1;
      return valB - valA;
    });

    const ranked = [];
    let currentRank = 1;

    for (let i = 0; i < sorted.length; i++) {
      const current = sorted[i];
      const prev = i > 0 ? sorted[i - 1] : null;

      const currentVal = typeof current[rankBy] === 'number' ? current[rankBy] : 0;
      const prevVal = prev && typeof prev[rankBy] === 'number' ? prev[rankBy] : null;

      // Tie check: within 1.0 point difference is considered an empirical tie
      const isTie = prevVal !== null && Math.abs(currentVal - prevVal) < 1.0;

      if (!isTie && i > 0) {
        currentRank = i + 1;
      }

      let explanation = `Ranked #${currentRank} on ${rankBy} (${currentVal}/100)`;
      if (isTie) {
        explanation = `Ranked #${currentRank} (Tied with previous agent within statistical margin of error)`;
      }
      if (current.classification === 'INSUFFICIENT_EVIDENCE') {
        explanation += ' [Warning: Low evidence volume reduces ranking certainty]';
      }

      ranked.push({
        ...current,
        rank: currentRank,
        isTie,
        rankedMetric: rankBy,
        metricValue: currentVal,
        rankingExplanation: explanation,
      });
    }

    return ranked;
  }
}
