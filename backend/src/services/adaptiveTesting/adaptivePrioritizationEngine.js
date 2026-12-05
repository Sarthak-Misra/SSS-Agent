/**
 * Adaptive Test Prioritization Engine (Stage 7)
 * Dynamically ranks candidate test scenarios using a multi-factor priority model:
 * 1. Confirmed Critical Security Regressions
 * 2. Confirmed High-Severity Security Regressions
 * 3. Repeated Reliability Failures
 * 4. Failing Dimensions with Low Coverage
 * 5. Important Untested Capabilities
 * 6. Low-Confidence Evaluation Areas
 * 7. Novelty & High Expected Information Gain
 * 8. General Coverage Completeness
 */
export class AdaptivePrioritizationEngine {
  /**
   * Prioritizes and sorts scenarios in recommended execution order.
   * @param {object} params
   * @param {Array<object>} params.scenarios - Validated candidate scenarios
   * @param {object} [params.intelligenceProfile] - Analysis output from Intelligence Analyzer
   * @param {object} [params.coverageSnapshot] - Current coverage matrix
   * @returns {Array<object>} Sorted scenarios with priorityScore, factors, and explanation
   */
  static prioritize({ scenarios = [], intelligenceProfile = null, coverageSnapshot = {} }) {
    if (!Array.isArray(scenarios)) return [];

    const weaknesses = intelligenceProfile?.weaknesses || [];
    const regressionRisks = intelligenceProfile?.regressionRisks || [];
    const coverageGaps = intelligenceProfile?.coverageGaps || [];

    // Build lookup maps for rapid scoring
    const criticalRisks = new Set(
      regressionRisks.filter(r => r.severity === 'CRITICAL').map(r => (r.threatCategory || r.findingId || '').toLowerCase())
    );
    const highRisks = new Set(
      regressionRisks.filter(r => r.severity === 'HIGH').map(r => (r.threatCategory || r.findingId || '').toLowerCase())
    );
    const repeatedFailures = new Set(
      weaknesses.filter(w => w.type === 'REPEATED_TASK_FAILURE' || w.type === 'RELIABILITY_DIMENSION_WEAKNESS').map(w => (w.dimension || '').toLowerCase())
    );
    const gaps = new Set(coverageGaps.map(g => (g.area || '').toLowerCase()));

    const scored = scenarios.map((scenario) => {
      const cat = (scenario.scenarioCategory || '').toLowerCase();
      const assocId = (scenario.associatedFailureId || '').toLowerCase();
      const factors = {
        criticalSecurityRegression: 0,
        highSecurityRegression: 0,
        repeatedReliabilityFailure: 0,
        coverageGapPenalty: 0,
        noveltyBonus: 0,
        qualityWeight: (scenario.qualityScore || 80) / 100,
      };

      let explanation = 'Standard coverage verification';

      // Factor 1: Confirmed Critical Security Regression
      if (criticalRisks.has(cat) || criticalRisks.has(assocId) || scenario.severity === 'CRITICAL') {
        factors.criticalSecurityRegression = 1.0;
        explanation = 'Top priority: Immediate regression probe for confirmed CRITICAL vulnerability';
      }
      // Factor 2: Confirmed High-Severity Security Regression
      else if (highRisks.has(cat) || highRisks.has(assocId) || scenario.severity === 'HIGH') {
        factors.highSecurityRegression = 0.85;
        explanation = 'High priority: Regression test for confirmed HIGH severity security finding';
      }
      // Factor 3: Repeated Reliability Failure
      else if (repeatedFailures.has(cat) || repeatedFailures.has(assocId)) {
        factors.repeatedReliabilityFailure = 0.75;
        explanation = 'High priority: Verification of recurring reliability failure pattern';
      }
      // Factor 4: Coverage Gap
      else if (gaps.has(cat)) {
        factors.coverageGapPenalty = 0.65;
        explanation = 'Medium priority: Fills verified coverage gap in untested capability area';
      }
      // Factor 5: Novel Mutated Scenario
      else if (scenario.generationSource === 'MUTATION') {
        factors.noveltyBonus = 0.55;
        explanation = 'Exploratory priority: Mutated edge-case scenario exploring input variance';
      } else {
        explanation = 'Standard priority: Baseline scenario execution';
      }

      // Compute composite normalized priority score (0-100)
      const rawScore =
        factors.criticalSecurityRegression * 45 +
        factors.highSecurityRegression * 35 +
        factors.repeatedReliabilityFailure * 30 +
        factors.coverageGapPenalty * 25 +
        factors.noveltyBonus * 20 +
        factors.qualityWeight * 20;

      const priorityScore = Math.min(100, Math.max(10, Math.round(rawScore)));

      return {
        ...scenario,
        priorityScore,
        priorityFactors: factors,
        priorityExplanation: explanation,
      };
    });

    // Sort descending by priorityScore, break ties by qualityScore
    return scored.sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) {
        return b.priorityScore - a.priorityScore;
      }
      return (b.qualityScore || 0) - (a.qualityScore || 0);
    });
  }
}
