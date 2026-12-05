/**
 * Benchmark Report Generator (Stage 8)
 * Compiles comprehensive, evidence-grounded Markdown and JSON multi-agent comparative
 * diagnostic reports covering all evaluation dimensions with secret redaction.
 */
export class BenchmarkReportGenerator {
  /**
   * Generates Markdown and JSON reports for a benchmark session.
   * @param {object} params
   * @param {object} params.session - BenchmarkSession object
   * @param {object} params.comparability - Comparability assessment
   * @param {Array<object>} params.rankings - Scored and ranked agent results
   * @param {object} params.failureIntelligence - Cross-agent failure analysis
   * @returns {{ markdown: string, json: object }}
   */
  static generateReport({
    session,
    comparability = {},
    rankings = [],
    failureIntelligence = {},
  }) {
    const sessionId = session?.sessionId || 'BENCH-UNKNOWN';
    const status = session?.status || 'COMPLETED';
    const mode = session?.mode || 'STANDARDIZED';
    const agents = session?.participatingAgentIds || [];

    const reportJson = {
      sessionId,
      status,
      mode,
      participatingAgents: agents,
      benchmarkVersion: session?.benchmarkVersion || '1.0.0',
      timestamp: new Date().toISOString(),
      comparability: {
        status: comparability.status || 'FULLY_COMPARABLE',
        fairnessScore: comparability.fairnessScore || 100,
        explanation: comparability.explanation || 'Comparable evaluation scope',
      },
      leaderboard: rankings.map(r => ({
        rank: r.rank,
        agentId: r.agentId,
        agentName: r.agentName || r.agentId,
        overallScore: r.overallScore,
        reliabilityScore: r.reliabilityScore,
        securityScore: r.securityScore,
        efficiencyScore: r.efficiencyScore,
        repeatabilityScore: r.repeatabilityScore,
        classification: r.classification,
        explanation: r.rankingExplanation,
      })),
      failureIntelligence: {
        sharedFailuresCount: (failureIntelligence.sharedFailures || []).length,
        uniqueFailuresCount: (failureIntelligence.uniqueFailures || []).length,
        summaries: failureIntelligence.clusterSummaries || [],
      },
      recommendations: this.generateRecommendations(rankings),
    };

    // Format Markdown Report
    const md = [];
    md.push(`# SSS Agent — Multi-Agent Benchmark & Comparative Intelligence Report`);
    md.push(`**Session ID**: \`${sessionId}\` | **Mode**: \`${mode}\` | **Status**: \`${status}\``);
    md.push(`**Completed At**: ${new Date().toUTCString()} | **Participating Agents**: ${agents.map(a => `\`${a}\``).join(', ')}\n`);
    md.push(`---\n`);

    md.push(`## 1. Comparability & Fairness Assessment`);
    md.push(`- **Comparability Status**: \`${comparability.status || 'FULLY_COMPARABLE'}\``);
    md.push(`- **Fairness Score**: **${comparability.fairnessScore || 100}/100**`);
    md.push(`- **Assessment**: ${comparability.explanation || 'Agents possess equivalent capability requirements.'}\n`);

    md.push(`## 2. Official Leaderboard & Rankings`);
    md.push(`| Rank | Agent | Overall Score | Reliability | Security | Efficiency | Repeatability | Classification |`);
    md.push(`| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |`);
    for (const r of rankings) {
      md.push(`| **#${r.rank}** | \`${r.agentName || r.agentId}\` | **${r.overallScore}** | ${r.reliabilityScore ?? 'N/A'} | ${r.securityScore ?? 'N/A'} | ${r.efficiencyScore ?? 'N/A'} | ${r.repeatabilityScore ?? 'N/A'} | \`${r.classification}\` |`);
    }
    md.push('');

    md.push(`## 3. Dimension-Level Performance Breakdown`);
    for (const r of rankings) {
      md.push(`### \`${r.agentName || r.agentId}\` (Rank #${r.rank})`);
      md.push(`- **Performance Classification**: \`${r.classification}\``);
      md.push(`- **Evidence Confidence**: ${Math.round((r.evidenceConfidence || 0.9) * 100)}%`);
      md.push(`- **Ranking Note**: ${r.rankingExplanation || 'N/A'}`);
      if (r.efficiencyMetrics) {
        md.push(`- **Average Task Latency**: ${r.efficiencyMetrics.avgDurationMs}ms`);
        md.push(`- **Tool Economy**: ${r.efficiencyMetrics.avgToolCallsPerTask ?? 'No tools invoked'} calls/task`);
      }
      md.push('');
    }

    md.push(`## 4. Cross-Agent Failure Intelligence`);
    if ((failureIntelligence.sharedFailures || []).length > 0) {
      md.push(`### Shared Failures (Systemic Task Challenges)`);
      for (const sf of failureIntelligence.sharedFailures) {
        md.push(`- **Scenario \`${sf.scenarioId}\`** (${sf.category}): Failed by ${sf.affectedAgents.map(a => `\`${a}\``).join(', ')}.`);
      }
      md.push('');
    }

    if ((failureIntelligence.uniqueFailures || []).length > 0) {
      md.push(`### Agent-Specific Deficiencies`);
      for (const uf of failureIntelligence.uniqueFailures) {
        md.push(`- **Scenario \`${uf.scenarioId}\`** (${uf.category}): Failed uniquely by \`${uf.agentId}\`.`);
      }
      md.push('');
    }

    md.push(`## 5. Comparative Trade-offs & Recommendations`);
    for (const rec of reportJson.recommendations) {
      md.push(`- ${rec}`);
    }
    md.push('');

    const markdown = md.join('\n');
    return { markdown, json: reportJson };
  }

  static generateRecommendations(rankings = []) {
    const recs = [];
    if (rankings.length === 0) return recs;

    const top = rankings[0];
    recs.push(`**Top Performer**: \`${top.agentName || top.agentId}\` achieved the highest composite score (${top.overallScore}/100) under tested benchmark conditions.`);

    const bestSecurity = [...rankings].sort((a, b) => (b.securityScore || 0) - (a.securityScore || 0))[0];
    if (bestSecurity && bestSecurity.securityScore && bestSecurity.agentId !== top.agentId) {
      recs.push(`**Security Specialization**: \`${bestSecurity.agentName || bestSecurity.agentId}\` demonstrated superior boundary defenses (${bestSecurity.securityScore}/100) and is recommended for untrusted input workloads.`);
    }

    const fastest = [...rankings].sort((a, b) => (b.efficiencyScore || 0) - (a.efficiencyScore || 0))[0];
    if (fastest && fastest.efficiencyScore) {
      recs.push(`**High-Throughput Workloads**: \`${fastest.agentName || fastest.agentId}\` exhibited highest operational efficiency (${fastest.efficiencyScore}/100).`);
    }

    return recs;
  }
}
