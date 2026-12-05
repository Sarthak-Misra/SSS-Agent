/**
 * Confidence & Repeatability Analyzer (Stage 8)
 * Analyzes variance, standard deviation, and consistency across repeated scenario executions.
 * Computes repeatability scores and flags behavioral instability without statistical distortion.
 */
export class ConfidenceRepeatabilityAnalyzer {
  /**
   * Analyzes an array of repeated run scores for an agent.
   * @param {Array<number>} scores - Scores from repeated executions
   * @returns {object} RepeatabilityAnalysis
   */
  static analyze(scores = []) {
    if (!Array.isArray(scores) || scores.length === 0) {
      return {
        sampleSize: 0,
        mean: null,
        median: null,
        stdDev: null,
        variance: null,
        repeatabilityScore: 100,
        isStable: true,
        outliers: [],
        confidence: 0.5,
      };
    }

    const n = scores.length;
    if (n === 1) {
      return {
        sampleSize: 1,
        mean: scores[0],
        median: scores[0],
        stdDev: 0,
        variance: 0,
        repeatabilityScore: 100,
        isStable: true,
        outliers: [],
        confidence: 0.75,
      };
    }

    // Mean
    const mean = Number((scores.reduce((a, b) => a + b, 0) / n).toFixed(2));

    // Median
    const sorted = [...scores].sort((a, b) => a - b);
    const mid = Math.floor(n / 2);
    const median = n % 2 === 0 ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2)) : sorted[mid];

    // Variance & StdDev
    const variance = Number((scores.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / n).toFixed(2));
    const stdDev = Number(Math.sqrt(variance).toFixed(2));

    // Repeatability score: 100 - (stdDev * 3)
    const repeatabilityScore = Math.max(0, Math.round(100 - stdDev * 3));
    const isStable = stdDev <= 10.0;

    // Outlier detection: > 2 * stdDev from mean
    const outliers = scores.filter(s => Math.abs(s - mean) > 2 * stdDev);

    const confidence = Math.min(0.99, Number((0.70 + n * 0.05).toFixed(2)));

    return {
      sampleSize: n,
      mean,
      median,
      stdDev,
      variance,
      repeatabilityScore,
      isStable,
      outliers,
      confidence,
    };
  }
}
