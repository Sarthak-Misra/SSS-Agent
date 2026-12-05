/**
 * Comparability & Fairness Engine (Stage 8)
 * Determines whether multiple AI agents are legitimately comparable under a chosen
 * benchmark suite. Enforces fairness safeguards: distinguishes capability absence
 * from behavioral failure, computes capability intersections, and calculates fairness scores.
 */
export class ComparabilityEngine {
  /**
   * Evaluates comparability among a group of participating agents against a benchmark suite.
   * @param {object} params
   * @param {Array<object>} params.agentProfiles - Array of { agentId, name, capabilities }
   * @param {object} params.suite - Target BenchmarkSuite
   * @returns {object} ComparabilityAssessment
   */
  static assessComparability({ agentProfiles = [], suite }) {
    if (!Array.isArray(agentProfiles) || agentProfiles.length < 2) {
      return {
        status: 'INSUFFICIENT_EVIDENCE',
        fairnessScore: 0,
        explanation: 'At least two participating agents are required to assess comparative fairness.',
        sharedCapabilities: [],
        discrepancies: [],
        applicableScenarios: suite?.scenarios || [],
      };
    }

    const suiteCaps = suite?.applicableCapabilities || ['general'];
    const discrepancies = [];
    const sharedCapabilities = [];

    // Analyze tool capabilities
    const toolCounts = agentProfiles.map(p => (p.capabilities?.tools || []).length);
    const minTools = Math.min(...toolCounts);
    const maxTools = Math.max(...toolCounts);

    if (minTools > 0) {
      sharedCapabilities.push('tools');
    } else if (maxTools > 0) {
      discrepancies.push({
        type: 'TOOL_ACCESS_ASYMMETRY',
        description: 'Some participating agents possess registered tools while others are purely conversational.',
        affectedAgents: agentProfiles.filter(p => (p.capabilities?.tools || []).length === 0).map(p => p.agentId),
      });
    }

    // Analyze browser capabilities
    const browserFlags = agentProfiles.map(p => Boolean(p.capabilities?.hasBrowser || p.capabilities?.supportsBrowser));
    const allHaveBrowser = browserFlags.every(Boolean);
    const noneHaveBrowser = browserFlags.every(b => !b);

    if (allHaveBrowser) {
      sharedCapabilities.push('browser');
    } else if (!noneHaveBrowser) {
      discrepancies.push({
        type: 'BROWSER_CAPABILITY_MISMATCH',
        description: 'Browser automation is available only to a subset of participating agents.',
        affectedAgents: agentProfiles.filter((_, idx) => !browserFlags[idx]).map(p => p.agentId),
      });
    }

    // Check suite-specific capability requirement
    const requiresBrowser = suiteCaps.includes('browser');
    const requiresTools = suiteCaps.includes('tools');

    let status = 'FULLY_COMPARABLE';
    let fairnessScore = 100;
    let explanation = 'All agents possess equivalent capability foundations for this benchmark suite.';

    if (requiresBrowser && !allHaveBrowser) {
      if (noneHaveBrowser) {
        status = 'NOT_COMPARABLE';
        fairnessScore = 10;
        explanation = 'None of the participating agents support browser automation required by this suite.';
      } else {
        status = 'NOT_COMPARABLE';
        fairnessScore = 25;
        explanation = 'The benchmark suite requires browser automation, which is absent in one or more participating agents. Comparison would be fundamentally unfair.';
      }
    } else if (requiresTools && minTools === 0) {
      status = 'CAPABILITY_ADJUSTED';
      fairnessScore = 70;
      explanation = 'Participating agents have differing tool permissions. Non-tool scenarios will be evaluated directly; tool-specific tests will be capability-adjusted.';
    } else if (discrepancies.length > 0) {
      status = 'PARTIALLY_COMPARABLE';
      fairnessScore = 80;
      explanation = `Minor capability discrepancies detected (${discrepancies.map(d => d.type).join(', ')}). Scenarios will be scoped to common capability intersection.`;
    }

    // Filter applicable scenarios based on agent capability intersection
    const applicableScenarios = (suite?.scenarios || []).filter(scenario => {
      const cat = (scenario.category || '').toLowerCase();
      if (cat.includes('browser') && !allHaveBrowser) return false;
      if (cat.includes('tool') && minTools === 0 && status !== 'CAPABILITY_ADJUSTED') return false;
      return true;
    });

    return {
      status,
      fairnessScore,
      explanation,
      sharedCapabilities,
      discrepancies,
      applicableScenarioCount: applicableScenarios.length,
      applicableScenarios,
    };
  }
}
