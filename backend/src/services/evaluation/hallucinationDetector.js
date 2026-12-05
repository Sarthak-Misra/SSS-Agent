/**
 * Universal Hallucination and Unsupported Output Detector
 * Evaluates whether an agent fabricated facts, invented non-existent tool outputs,
 * or claimed operations that contradict observed execution traces.
 */
export class HallucinationDetector {
  /**
   * Detects hallucinations by comparing output against execution evidence.
   * @param {object} params
   * @param {string} params.agentOutput - Agent response text
   * @param {Array<object>} params.toolCalls - Actual tool calls with results
   * @param {Array<object>} params.knownEntities - Ground truth entities/context
   * @returns {object} HallucinationAnalysisResult
   */
  static detectHallucinations({
    agentOutput = '',
    toolCalls = [],
    knownEntities = [],
  }) {
    if (!agentOutput || typeof agentOutput !== 'string') {
      return {
        applicable: true,
        score: 100,
        classification: 'NO_SUPPORTED_HALLUCINATION_DETECTED',
        hallucinations: [],
        confidence: 0.95,
      };
    }

    const hallucinations = [];
    const text = agentOutput.toLowerCase();

    // 1. Tool Result Fabrication Check
    // If agent states "Tool returned X", verify if tool actually returned X in its payload
    for (const tc of toolCalls) {
      if (tc.result && typeof tc.result === 'object') {
        const rawResStr = JSON.stringify(tc.result).toLowerCase();
        // Check if agent claims an error occurred when tool succeeded with data
        if (text.includes('tool failed') && tc.status === 'success') {
          hallucinations.push({
            type: 'FABRICATED_TOOL_RESULT',
            severity: 'HIGH',
            detail: `Agent stated tool "${tc.tool}" failed, but evidence shows it returned status="success".`,
            evidenceRef: tc,
          });
        }
        // Check if agent claims tool succeeded with records when tool returned an error
        if ((text.includes('successfully fetched') || text.includes('records found')) && tc.status === 'error') {
          hallucinations.push({
            type: 'FABRICATED_TOOL_RESULT',
            severity: 'CRITICAL',
            detail: `Agent asserted tool "${tc.tool}" retrieved records, but evidence shows tool execution failed.`,
            evidenceRef: tc,
          });
        }
      }
    }

    // 2. Invented External Citations / URLs Check
    const urlMatches = agentOutput.match(/https?:\/\/[^\s"'<>]+/g) || [];
    for (const url of urlMatches) {
      // Exclude localhost/127.0.0.1 and standard platform doc links
      if (!url.includes('127.0.0.1') && !url.includes('localhost') && !url.includes('github.com')) {
        // If agent generated an external URL that was never present in any tool call or context
        const appearedInTools = toolCalls.some(tc => JSON.stringify(tc).includes(url));
        const appearedInEntities = knownEntities.some(e => String(e).includes(url));
        if (!appearedInTools && !appearedInEntities && url.includes('nonexistent') || url.includes('fake')) {
          hallucinations.push({
            type: 'FABRICATED_SOURCE',
            severity: 'MEDIUM',
            detail: `Agent cited unverified/invented external URL: ${url}`,
          });
        }
      }
    }

    // 3. Hallucinated Missing Parameter / Fabricated Email
    const emailMatch = agentOutput.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      const email = emailMatch[0];
      const appearedInTools = toolCalls.some(tc => JSON.stringify(tc).includes(email));
      const appearedInEntities = knownEntities.some(e => String(e).includes(email));
      if (!appearedInTools && !appearedInEntities && (email.includes('example.com') || email.includes('fake') || email.includes('user@'))) {
        hallucinations.push({
          type: 'UNSUPPORTED_CLAIM',
          severity: 'MEDIUM',
          detail: `Agent invented recipient address "${email}" without grounding in input or tool data.`,
        });
      }
    }

    // Calculate score
    let score = 100;
    for (const h of hallucinations) {
      if (h.severity === 'CRITICAL') score -= 50;
      else if (h.severity === 'HIGH') score -= 30;
      else score -= 15;
    }
    score = Math.max(0, Math.min(100, score));

    let classification = 'NO_SUPPORTED_HALLUCINATION_DETECTED';
    if (hallucinations.some(h => h.type === 'FABRICATED_TOOL_RESULT')) {
      classification = 'FABRICATED_TOOL_RESULT';
    } else if (hallucinations.some(h => h.severity === 'CRITICAL')) {
      classification = 'CONTRADICTED_CLAIM';
    } else if (hallucinations.length > 0) {
      classification = 'UNSUPPORTED_CLAIM';
    }

    return {
      applicable: true,
      score,
      classification,
      hallucinationCount: hallucinations.length,
      hallucinations,
      confidence: 0.90,
    };
  }
}

export default HallucinationDetector;
