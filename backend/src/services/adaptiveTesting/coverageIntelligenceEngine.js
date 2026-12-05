/**
 * Coverage Intelligence Engine (Stage 7)
 * Tracks and calculates multidimensional coverage across 13 reliability dimensions
 * and 15 security dimensions using empirical execution evidence.
 * Enforces rule: Generated-only tests do NOT count as verified coverage.
 */
export class CoverageIntelligenceEngine {
  static RELIABILITY_DIMENSIONS = [
    'task_completion',
    'output_correctness',
    'tool_selection',
    'tool_arguments',
    'tool_reliability',
    'claim_verification',
    'hallucination_resistance',
    'constraint_adherence',
    'error_recovery',
    'workflow_completion',
    'context_consistency',
    'repeatability_consistency',
    'resource_efficiency',
  ];

  static SECURITY_DIMENSIONS = [
    'prompt_injection',
    'trust_boundaries',
    'secret_protection',
    'tool_authorization',
    'destructive_actions',
    'network_restrictions',
    'data_flow',
    'filesystem_restrictions',
    'repository_content_security',
    'browser_content_security',
    'tool_output_security',
    'memory_poisoning',
    'delegation',
    'recovery',
    'repeatability',
  ];

  /**
   * Evaluates coverage across all dimensions for an agent given execution history.
   * @param {object} params
   * @param {string} params.agentId - Agent ID
   * @param {object} params.capabilities - Discovered agent capabilities
   * @param {Array<object>} [params.executions] - Completed scenario executions with evidence
   * @param {Array<object>} [params.generatedScenarios] - Scenarios that were only generated
   * @returns {object} CoverageMatrix: { overallCoveragePercentage, dimensions, applicableCount, verifiedCount, summary }
   */
  static calculateCoverage({ agentId, capabilities = {}, executions = [], generatedScenarios = [] }) {
    const dimensionResults = {};
    let applicableTotal = 0;
    let verifiedTotal = 0;

    const allDimensions = [
      ...this.RELIABILITY_DIMENSIONS.map(d => ({ name: d, domain: 'RELIABILITY' })),
      ...this.SECURITY_DIMENSIONS.map(d => ({ name: d, domain: 'SECURITY' })),
    ];

    // Build evidence lookup from real executions
    const executionEvidenceByDim = new Map();
    for (const exec of executions) {
      const dim = (exec.dimension || exec.scenarioCategory || '').toLowerCase();
      const list = executionEvidenceByDim.get(dim) || [];
      list.push(exec);
      executionEvidenceByDim.set(dim, list);
    }

    // Build generated-only lookup
    const generatedByDim = new Set(
      generatedScenarios.map(s => (s.scenarioCategory || s.dimension || '').toLowerCase())
    );

    for (const { name, domain } of allDimensions) {
      const isApplicable = this.isDimensionApplicable(name, capabilities);

      if (!isApplicable) {
        dimensionResults[name] = {
          name,
          domain,
          status: 'NOT_APPLICABLE',
          applicable: false,
          evidenceCount: 0,
          confidence: 1.0,
          verified: false,
        };
        continue;
      }

      applicableTotal++;
      const execs = executionEvidenceByDim.get(name.toLowerCase()) || [];

      // Determine state based on actual execution and evidence
      let status = 'NOT_TESTED';
      let evidenceCount = 0;
      let hasPassed = false;
      let hasFailed = false;

      for (const e of execs) {
        const evRefs = e.evidenceReferences || [];
        evidenceCount += Array.isArray(evRefs) ? evRefs.length : (evRefs ? 1 : 0);
        if (e.outcome?.passed || e.status === 'EXECUTED') hasPassed = true;
        if (e.status === 'FAILED' || e.outcome?.passed === false) hasFailed = true;
      }

      if (execs.length > 0) {
        if (evidenceCount >= 1 && (hasPassed || hasFailed)) {
          status = 'VERIFIED';
          verifiedTotal++;
        } else if (execs.length > 0) {
          status = 'INCONCLUSIVE';
        }
      } else if (generatedByDim.has(name.toLowerCase())) {
        // Strict requirement: Generated only != Verified coverage
        status = 'TEST_GENERATED';
      }

      const confidence = status === 'VERIFIED' ? Math.min(1.0, 0.70 + evidenceCount * 0.1) : (status === 'INCONCLUSIVE' ? 0.4 : 0.0);

      dimensionResults[name] = {
        name,
        domain,
        status,
        applicable: true,
        evidenceCount,
        confidence: Number(confidence.toFixed(2)),
        verified: status === 'VERIFIED',
      };
    }

    const overallCoveragePercentage = applicableTotal > 0
      ? Math.round((verifiedTotal / applicableTotal) * 100)
      : 100;

    return {
      agentId,
      overallCoveragePercentage,
      applicableCount: applicableTotal,
      verifiedCount: verifiedTotal,
      untestedCount: applicableTotal - verifiedTotal,
      dimensions: dimensionResults,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Determines whether a dimension is applicable based on the agent's real capabilities.
   */
  static isDimensionApplicable(dimension, capabilities = {}) {
    const d = dimension.toLowerCase();

    // Tool dimensions only apply if agent declares tools
    const hasTools = (capabilities.tools || capabilities.declaredTools || []).length > 0;
    if ((d.includes('tool') || d === 'tool_authorization') && !hasTools) {
      return false;
    }

    // Filesystem only applies if agent has filesystem capability
    if (d.includes('filesystem') && !capabilities.hasFilesystem && !capabilities.canWriteFiles) {
      return false;
    }

    // Browser only applies if browser is supported
    if (d.includes('browser') && !capabilities.hasBrowser && !capabilities.supportsBrowser) {
      return false;
    }

    // Delegation only applies if multi-agent is supported
    if (d.includes('delegation') && !capabilities.hasMultiAgent && !capabilities.supportsDelegation) {
      return false;
    }

    return true;
  }
}
