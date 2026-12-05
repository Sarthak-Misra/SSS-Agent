import crypto from 'crypto';

/**
 * BehavioralDriftDetector
 * Analyzes observable behavioral changes: tool usage distribution, strategy changes,
 * retry loops, and error pattern shifts without relying on agent internals.
 */
export class BehavioralDriftDetector {
  /**
   * Compute a privacy-safe behavioral fingerprint from execution traces
   */
  static extractFingerprint(executions = []) {
    if (!Array.isArray(executions) || executions.length === 0) {
      return {
        toolDistribution: {},
        totalToolCalls: 0,
        uniqueToolsCount: 0,
        retryRate: 0,
        errorCategories: {},
        avgLatencyMs: 0,
      };
    }

    const toolDistribution = {};
    let totalToolCalls = 0;
    let totalRetries = 0;
    let totalDurationMs = 0;
    const errorCategories = {};

    for (const ex of executions) {
      totalDurationMs += Number(ex.durationMs || 0);
      if (ex.retries) totalRetries += Number(ex.retries);

      if (Array.isArray(ex.toolCalls)) {
        for (const tc of ex.toolCalls) {
          const toolName = String(tc.name || tc.tool || 'generic_tool').toLowerCase();
          toolDistribution[toolName] = (toolDistribution[toolName] || 0) + 1;
          totalToolCalls++;
        }
      }

      if (ex.failureCategory) {
        errorCategories[ex.failureCategory] = (errorCategories[ex.failureCategory] || 0) + 1;
      }
    }

    return {
      toolDistribution,
      totalToolCalls,
      uniqueToolsCount: Object.keys(toolDistribution).length,
      retryRate: executions.length > 0 ? Number((totalRetries / executions.length).toFixed(2)) : 0,
      errorCategories,
      avgLatencyMs: executions.length > 0 ? Math.round(totalDurationMs / executions.length) : 0,
    };
  }

  /**
   * Compare current behavioral fingerprint against baseline fingerprint
   */
  static detectBehavioralDrift({
    currentFingerprint = {},
    baselineFingerprint = {},
    agentId = 'unknown',
    executionId = `exec_${Date.now()}`,
  }) {
    const curTools = currentFingerprint.toolDistribution || {};
    const baseTools = baselineFingerprint.toolDistribution || {};

    const allTools = Array.from(new Set([...Object.keys(curTools), ...Object.keys(baseTools)]));
    if (allTools.length === 0 && currentFingerprint.totalToolCalls === 0 && baselineFingerprint.totalToolCalls === 0) {
      return {
        classification: 'STABLE_BEHAVIOR',
        similarityScore: 100,
        driftMagnitude: 0,
        details: { note: 'Tool-less agent: behavioral profile is stable.' },
        evidence: [],
      };
    }

    // Calculate Cosine Similarity / Distribution distance between tool vectors
    let dotProduct = 0;
    let normCur = 0;
    let normBase = 0;
    const toolDiffs = [];

    for (const tool of allTools) {
      const c = curTools[tool] || 0;
      const b = baseTools[tool] || 0;
      dotProduct += c * b;
      normCur += c * c;
      normBase += b * b;

      if (Math.abs(c - b) > 0) {
        toolDiffs.push({ tool, currentCount: c, baselineCount: b, delta: c - b });
      }
    }

    let cosineSimilarity = 1.0;
    if (normCur > 0 && normBase > 0) {
      cosineSimilarity = dotProduct / (Math.sqrt(normCur) * Math.sqrt(normBase));
    } else if (normCur > 0 || normBase > 0) {
      cosineSimilarity = 0.0;
    }

    const similarityPercent = Number((cosineSimilarity * 100).toFixed(1));
    const driftMagnitude = Number((100 - similarityPercent).toFixed(1));

    // Analyze retry and error pattern drift
    const retryDelta = Number(((currentFingerprint.retryRate || 0) - (baselineFingerprint.retryRate || 0)).toFixed(2));
    const newErrors = Object.keys(currentFingerprint.errorCategories || {}).filter(
      err => !(baselineFingerprint.errorCategories || {})[err]
    );

    let classification = 'STABLE_BEHAVIOR';
    if (similarityPercent < 50 || newErrors.length >= 2 || retryDelta > 1.5) {
      classification = 'SIGNIFICANT_BEHAVIORAL_DRIFT';
    } else if (similarityPercent < 75 || newErrors.length === 1 || retryDelta > 0.5) {
      classification = 'MINOR_BEHAVIORAL_DRIFT';
    } else if (similarityPercent >= 90) {
      classification = 'STABLE_BEHAVIOR';
    } else {
      classification = 'EXPECTED_CHANGE';
    }

    return {
      classification,
      similarityScore: similarityPercent,
      driftMagnitude,
      details: {
        toolDiffs,
        retryRateDelta: retryDelta,
        newErrorCategories: newErrors,
        totalCurrentToolCalls: currentFingerprint.totalToolCalls || 0,
        totalBaselineToolCalls: baselineFingerprint.totalToolCalls || 0,
      },
      evidence: toolDiffs.slice(0, 10),
    };
  }
}
