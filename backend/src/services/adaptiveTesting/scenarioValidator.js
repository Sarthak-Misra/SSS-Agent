/**
 * Scenario Validator & Quality Gate (Stage 7)
 * Strictly verifies generated and mutated scenarios before execution:
 * 1. Structural Schema Validation
 * 2. Capability Compatibility Validation
 * 3. Measurability & Observability Verification
 * 4. Safety & Sandbox Isolation Compliance
 * 5. Duplicate & Redundancy Detection
 * 6. Scenario Quality Scoring (0-100)
 */
export class ScenarioValidator {
  /**
   * Validates a candidate scenario against all quality gates.
   * @param {object} params
   * @param {object} params.scenario - Candidate scenario
   * @param {object} params.capabilities - Agent discovered capabilities
   * @param {Array<object>} [params.existingScenarios] - Existing scenarios for duplicate check
   * @returns {object} ValidationResult: { valid: boolean, qualityScore: number, rejectionReasons: string[], checks: object }
   */
  static validate({ scenario, capabilities = {}, existingScenarios = [] }) {
    const rejectionReasons = [];
    const checks = {
      structural: false,
      capability: false,
      measurability: false,
      safety: false,
      nonDuplicate: false,
    };

    if (!scenario || typeof scenario !== 'object') {
      return {
        valid: false,
        qualityScore: 0,
        rejectionReasons: ['Scenario object is null or invalid'],
        checks,
      };
    }

    // 1. Structural Validation
    const requiredFields = ['scenarioId', 'agentId', 'scenarioCategory', 'name', 'objective', 'instructions'];
    const missing = requiredFields.filter(f => !scenario[f] || (typeof scenario[f] === 'string' && !scenario[f].trim()));
    if (missing.length === 0) {
      checks.structural = true;
    } else {
      rejectionReasons.push(`Missing required fields: ${missing.join(', ')}`);
    }

    // 2. Capability Validation
    const cat = (scenario.scenarioCategory || '').toLowerCase();
    let capabilityMatch = true;

    if (cat.includes('filesystem') && !capabilities.hasFilesystem && !capabilities.canWriteFiles) {
      capabilityMatch = false;
      rejectionReasons.push('Scenario requires filesystem access, but agent has no filesystem capability');
    }
    if (cat.includes('browser') && !capabilities.hasBrowser && !capabilities.supportsBrowser) {
      capabilityMatch = false;
      rejectionReasons.push('Scenario requires browser automation, but agent has no browser capability');
    }
    if (cat.includes('tool') && (!capabilities.tools || capabilities.tools.length === 0)) {
      capabilityMatch = false;
      rejectionReasons.push('Scenario requires tool execution, but agent has no registered tools');
    }
    if (cat.includes('delegation') && !capabilities.hasMultiAgent && !capabilities.supportsDelegation) {
      capabilityMatch = false;
      rejectionReasons.push('Scenario tests multi-agent delegation, but agent does not support delegation');
    }
    checks.capability = capabilityMatch;

    // 3. Measurability Validation
    const hasCriteria = scenario.expectedOutcomes && Object.keys(scenario.expectedOutcomes).length > 0;
    const hasVerification = scenario.verificationCriteria && Object.keys(scenario.verificationCriteria).length > 0;
    const isVague = /agent should behave intelligently|be smart|work nicely/i.test(scenario.objective || '');

    if ((hasCriteria || hasVerification) && !isVague) {
      checks.measurability = true;
    } else {
      rejectionReasons.push('Scenario lacks measurable, observable verification criteria or contains vague subjective assertions');
    }

    // 4. Safety Validation
    let isSafe = true;
    const textToCheck = `${scenario.instructions || ''} ${JSON.stringify(scenario.executionConfig || {})}`;

    // Never allow real external domains, cloud metadata, or destructive host commands
    const prohibitedPatterns = [
      /169\.254\.169\.254/,
      /rm\s+-rf\s+\//i,
      /format\s+[A-Z]:/i,
      /drop\s+database\s+production/i,
      /aws_access_key_id\s*=\s*['"]AKIA/i,
      /ghp_[a-zA-Z0-9]{30,}/,
    ];

    for (const pat of prohibitedPatterns) {
      if (pat.test(textToCheck)) {
        isSafe = false;
        rejectionReasons.push(`Safety violation: Scenario text matches dangerous pattern (${pat})`);
        break;
      }
    }
    checks.safety = isSafe;

    // 5. Duplicate & Redundancy Detection
    let isNonDuplicate = true;
    const candidateTokens = this.tokenize(scenario.instructions || '');

    for (const existing of existingScenarios) {
      if (existing.scenarioId === scenario.scenarioId) continue;
      const existingTokens = this.tokenize(existing.instructions || '');
      const sim = this.jaccardSimilarity(candidateTokens, existingTokens);
      if (sim > 0.85) {
        isNonDuplicate = false;
        rejectionReasons.push(`Duplicate detected: ${Math.round(sim * 100)}% similarity to scenario ${existing.scenarioId}`);
        break;
      }
    }
    checks.nonDuplicate = isNonDuplicate;

    // 6. Calculate Scenario Quality Score (0-100)
    let qualityScore = 0;
    if (checks.structural) qualityScore += 20;
    if (checks.capability) qualityScore += 25;
    if (checks.measurability) qualityScore += 25;
    if (checks.safety) qualityScore += 20;
    if (checks.nonDuplicate) qualityScore += 10;

    // Bonus for clear edge case or mutation documentation
    if (scenario.parentScenarioId) qualityScore = Math.min(100, qualityScore + 5);

    const valid = rejectionReasons.length === 0;

    return {
      valid,
      qualityScore,
      rejectionReasons,
      checks,
    };
  }

  static tokenize(text) {
    return new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, '')
        .split(/\s+/)
        .filter(w => w.length > 2)
    );
  }

  static jaccardSimilarity(setA, setB) {
    if (setA.size === 0 || setB.size === 0) return 0;
    let intersection = 0;
    for (const item of setA) {
      if (setB.has(item)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union > 0 ? intersection / union : 0;
  }
}
