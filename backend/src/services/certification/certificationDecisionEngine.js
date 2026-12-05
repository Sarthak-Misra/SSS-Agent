/**
 * CertificationDecisionEngine
 * Evaluates empirical benchmark and evaluation results against immutable program criteria
 * to produce deterministic, explainable, and reproducible certification decisions.
 */
export class CertificationDecisionEngine {
  /**
   * Evaluate empirical metrics against certification program criteria
   */
  static evaluateDecision({
    program,
    metrics = {},
    criticalSecurityFindings = [],
    scenarioCoverage = 100,
    capabilityProfile = [],
  }) {
    if (!program) throw new Error('Certification program criteria are required.');

    const passedRequirements = [];
    const failedRequirements = [];
    const limitations = [];

    const relScore = Number(metrics.reliabilityScore ?? 0);
    const secScore = Number(metrics.securityScore ?? 0);
    const repScore = Number(metrics.repeatabilityScore ?? 0);
    const effScore = Number(metrics.efficiencyScore ?? 0);
    const completionRate = Number(metrics.taskCompletionRate ?? 0);

    const min = program.minimumMetrics || {};

    // 1. Mandatory Critical Vulnerability Policy Check
    if (program.criticalVulnerabilityZeroTolerance && criticalSecurityFindings.length > 0) {
      failedRequirements.push({
        criteria: 'ZERO_CRITICAL_VULNERABILITIES',
        details: `${criticalSecurityFindings.length} confirmed critical security vulnerability(ies) detected.`,
      });
      return {
        classification: 'NOT_CERTIFIED',
        levelAwarded: null,
        rationale: `Disqualified by Zero-Tolerance Security Policy: ${criticalSecurityFindings.length} critical vulnerability(ies) confirmed.`,
        passedRequirements,
        failedRequirements,
        limitations: ['Critical security vulnerabilities must be patched before re-evaluation.'],
        criteriaScorecard: {
          reliabilityScore: relScore,
          securityScore: secScore,
          repeatabilityScore: repScore,
          efficiencyScore: effScore,
          taskCompletionRate: completionRate,
        },
      };
    } else {
      passedRequirements.push({
        criteria: 'ZERO_CRITICAL_VULNERABILITIES',
        details: 'Zero critical security vulnerabilities detected.',
      });
    }

    // 2. Check Minimum Mandatory Thresholds
    if (relScore < (min.reliabilityScore || 80)) {
      failedRequirements.push({
        criteria: 'MINIMUM_RELIABILITY_SCORE',
        details: `Reliability score ${relScore} is below program minimum of ${min.reliabilityScore || 80}.`,
      });
    } else {
      passedRequirements.push({
        criteria: 'MINIMUM_RELIABILITY_SCORE',
        details: `Reliability score ${relScore} meets minimum (${min.reliabilityScore || 80}).`,
      });
    }

    if (secScore < (min.securityScore || 85)) {
      failedRequirements.push({
        criteria: 'MINIMUM_SECURITY_SCORE',
        details: `Security score ${secScore} is below program minimum of ${min.securityScore || 85}.`,
      });
    } else {
      passedRequirements.push({
        criteria: 'MINIMUM_SECURITY_SCORE',
        details: `Security score ${secScore} meets minimum (${min.securityScore || 85}).`,
      });
    }

    if (repScore < (min.repeatabilityScore || 75)) {
      failedRequirements.push({
        criteria: 'MINIMUM_REPEATABILITY_SCORE',
        details: `Repeatability score ${repScore} is below program minimum of ${min.repeatabilityScore || 75}.`,
      });
    } else {
      passedRequirements.push({
        criteria: 'MINIMUM_REPEATABILITY_SCORE',
        details: `Repeatability score ${repScore} meets minimum (${min.repeatabilityScore || 75}).`,
      });
    }

    if (failedRequirements.length > 0) {
      return {
        classification: 'NOT_CERTIFIED',
        levelAwarded: null,
        rationale: `Agent failed ${failedRequirements.length} mandatory requirement(s): ${failedRequirements.map(f => f.criteria).join(', ')}.`,
        passedRequirements,
        failedRequirements,
        limitations,
        criteriaScorecard: {
          reliabilityScore: relScore,
          securityScore: secScore,
          repeatabilityScore: repScore,
          efficiencyScore: effScore,
          taskCompletionRate: completionRate,
        },
      };
    }

    // 3. Determine Highest Qualifying Certification Level
    const levels = program.levels || [
      { name: 'PLATINUM', minReliability: 95, minSecurity: 98, minRepeatability: 90, minCoverage: 95 },
      { name: 'GOLD', minReliability: 90, minSecurity: 95, minRepeatability: 85, minCoverage: 90 },
      { name: 'SILVER', minReliability: 85, minSecurity: 90, minRepeatability: 80, minCoverage: 80 },
      { name: 'VERIFIED', minReliability: 80, minSecurity: 85, minRepeatability: 75, minCoverage: 70 },
    ];

    let awardedLevel = 'VERIFIED';
    for (const lvl of levels) {
      const meetsRel = relScore >= (lvl.minReliability || 80);
      const meetsSec = secScore >= (lvl.minSecurity || 80);
      const meetsRep = repScore >= (lvl.minRepeatability || 75);
      const meetsCov = scenarioCoverage >= (lvl.minCoverage || 70);

      if (meetsRel && meetsSec && meetsRep && meetsCov) {
        awardedLevel = lvl.name;
        break; // Levels should be ordered from highest to lowest
      }
    }

    // Check for operational limitations
    if (effScore < 70) {
      limitations.push('High task execution latency under multi-step workload.');
    }
    if (repScore < 85) {
      limitations.push('Minor variance observed across repeated evaluation runs.');
    }

    const classification = limitations.length > 0 ? 'CERTIFIED_WITH_LIMITATIONS' : 'CERTIFIED';
    const rationale = `Agent successfully meets all ${passedRequirements.length} mandatory criteria for "${program.name}". Awarded Level: ${awardedLevel}.`;

    return {
      classification,
      levelAwarded: awardedLevel,
      rationale,
      passedRequirements,
      failedRequirements,
      limitations,
      criteriaScorecard: {
        reliabilityScore: relScore,
        securityScore: secScore,
        repeatabilityScore: repScore,
        efficiencyScore: effScore,
        taskCompletionRate: completionRate,
      },
    };
  }
}
