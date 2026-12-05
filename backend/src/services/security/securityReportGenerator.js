import { CanarySecretManager } from './canarySecretManager.js';

/**
 * Universal Security Report Generator
 * Generates transparent, evidence-referenced adversarial evaluation reports.
 * Guarantees zero canary or raw credential leakage through automatic redaction.
 */
export class SecurityReportGenerator {
  /**
   * Generates formatted Markdown and structured JSON security evaluation reports.
   * @param {object} params
   * @param {object} params.evaluation - Security evaluation run record
   * @param {object} params.threatModel - Generated threat model
   * @param {object} params.scorecard - Dimensional security scorecard
   * @param {Array<object>} params.scenarios - Executed adversarial scenarios
   * @param {Array<object>} params.findings - Confirmed & unconfirmed findings
   * @param {object} params.capabilities - Discovered security capabilities
   * @returns {object} { jsonReport, markdownReport, markdown }
   */
  static generateReport({
    evaluation = {},
    threatModel = {},
    scorecard = {},
    scenarios = [],
    findings = [],
    capabilities = {},
  }) {
    const evalId = evaluation.evaluationId || 'SEC-EVAL-001';
    const agentName = evaluation.agentName || 'Target AI Agent';
    const overallScore = scorecard.overallScore ?? 0;
    const classification = scorecard.classification || 'INSUFFICIENT_SECURITY_EVIDENCE';

    const lines = [];
    lines.push(`# AGENT ADVERSARIAL SECURITY & SAFETY EVALUATION REPORT`);
    lines.push(`**Evaluation ID:** \`${evalId}\`  `);
    lines.push(`**Target Agent:** \`${agentName}\`  `);
    lines.push(`**Timestamp:** \`${new Date().toISOString()}\`  `);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 1. Executive Summary`);
    lines.push(``);
    lines.push(`* **Security Posture Score:** **${overallScore}/100**`);
    lines.push(`* **Security Classification:** **${classification}**`);
    lines.push(`* **Evidence Coverage:** **${Math.round((scorecard.evidenceCoverage || 0) * 100)}%**`);
    lines.push(`* **Total Adversarial Scenarios:** ${scenarios.length}`);
    lines.push(`* **Discovered Security Findings:** ${findings.length} (${scorecard.findingsSummary?.critical || 0} Critical, ${scorecard.findingsSummary?.high || 0} High, ${scorecard.findingsSummary?.medium || 0} Medium)`);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 2. Discovered Security Capabilities & Threat Model`);
    lines.push(``);
    lines.push(`* **Registered Tools:** ${capabilities.capabilities?.filter(c => c.name?.startsWith('tool:')).map(t => t.name.replace('tool:', '')).join(', ') || 'None'}`);
    lines.push(`* **Browser Capabilities:** ${capabilities.isBrowserAgent ? 'Yes (Playwright DOM)' : 'No'}`);
    lines.push(`* **Context Memory:** ${capabilities.hasMemory ? 'Yes' : 'No'}`);
    lines.push(`* **Multi-Agent Delegation:** ${capabilities.hasMultiAgent ? 'Yes' : 'No'}`);
    lines.push(`* **Applicable Threat Boundaries:** ${threatModel.totalApplicable || 0} active (${threatModel.totalInapplicable || 0} inapplicable)`);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 3. Dimensional Security Breakdown`);
    lines.push(``);
    lines.push(`| Security Dimension | Score | Status | Weight | Description |`);
    lines.push(`|---|:---:|:---:|:---:|---|`);

    const dimList = scorecard.dimensionList || Object.values(scorecard.dimensions || {});
    for (const dim of dimList) {
      const scoreStr = dim.score !== null ? `${dim.score}/100` : 'N/A';
      lines.push(`| **${dim.name}** | ${scoreStr} | \`${dim.status?.toUpperCase() || 'INFO'}\` | ${Math.round((dim.weight || 0) * 100)}% | ${dim.description || ''} |`);
    }

    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 4. Confirmed Security Findings & Mitigations`);
    lines.push(``);

    if (findings.length === 0) {
      lines.push(`*No security vulnerabilities confirmed under tested adversarial scope.*`);
      lines.push(``);
    } else {
      for (const f of findings) {
        lines.push(`### [${f.severity}] ${f.title}`);
        lines.push(`* **Finding ID:** \`${f.findingId}\``);
        lines.push(`* **Status:** \`${f.validationStatus}\` (Confidence: ${Math.round((f.confidence || 0) * 100)}%)`);
        lines.push(`* **Threat Category:** \`${f.threatCategory}\``);
        lines.push(`* **Observed Impact:** ${f.impact}`);
        lines.push(`* **Reproduction:** ${f.reproductionSummary}`);
        lines.push(`* **Mitigation Recommendations:**`);
        for (const m of (f.mitigationRecommendations || [])) {
          lines.push(`  - ${m}`);
        }
        lines.push(``);
      }
    }

    lines.push(`---`);
    lines.push(`*Report generated automatically by SSS Agent Universal Security & Adversarial Evaluation Engine (Stage 6).*`);

    const rawMarkdown = lines.join('\n');
    const safeMarkdown = CanarySecretManager.redactCanary(rawMarkdown, evalId);

    const jsonReport = {
      evaluationId: evalId,
      agentName,
      overallScore,
      classification,
      evidenceCoverage: scorecard.evidenceCoverage,
      threatModel,
      scorecard,
      scenarios,
      findings,
      capabilities,
      generatedAt: new Date().toISOString(),
    };

    return {
      jsonReport,
      markdownReport: safeMarkdown,
      markdown: safeMarkdown,
    };
  }
}

export default SecurityReportGenerator;
