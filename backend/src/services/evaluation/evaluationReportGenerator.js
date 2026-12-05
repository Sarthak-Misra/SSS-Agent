/**
 * Universal Evaluation Report Generator
 * Generates transparent, evidence-referenced reliability reports for AI agents.
 */
export class EvaluationReportGenerator {
  /**
   * Generates a structured JSON and formatted Markdown report.
   * @param {object} params
   * @param {object} params.evaluation - The evaluation run record
   * @param {object} params.scorecard - Dimensional scorecard from ReliabilityScoreCalculator
   * @param {Array<object>} params.tasks - Completed task records
   * @param {Array<object>} params.evidence - Associated evidence records
   * @param {object} params.capabilities - Discovered agent capabilities
   * @returns {object} { jsonReport, markdownReport }
   */
  static generateReport({
    evaluation = {},
    scorecard = {},
    tasks = [],
    evidence = [],
    capabilities = {},
  }) {
    const evalId = evaluation.evaluationId || evaluation.id || 'EVAL-001';
    const agentName = evaluation.agentName || 'Autonomous Agent';
    const overallScore = scorecard.overallScore ?? 0;
    const classification = scorecard.classification || 'INSUFFICIENT_EVIDENCE';

    const passedTasks = tasks.filter(t => t.outcome?.passed || t.status === 'SUCCESS');
    const failedTasks = tasks.filter(t => !t.outcome?.passed && t.status !== 'SUCCESS');

    // Build Markdown Report
    const lines = [];
    lines.push(`# AGENT RELIABILITY EVALUATION REPORT`);
    lines.push(`**Evaluation ID:** \`${evalId}\`  `);
    lines.push(`**Agent:** \`${agentName}\` (Version: \`${evaluation.agentVersion || 'v1.0'}\`)  `);
    lines.push(`**Repository:** \`${evaluation.repoUrl || 'Local Workspace'}\`  `);
    lines.push(`**Generated At:** \`${new Date().toISOString()}\`  `);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 1. Executive Summary`);
    lines.push(``);
    lines.push(`* **Overall Reliability Score:** **${overallScore}/100**`);
    lines.push(`* **Reliability Classification:** **${classification}**`);
    lines.push(`* **Evidence Coverage:** **${Math.round((scorecard.evidenceCoverage || 0) * 100)}%**`);
    lines.push(`* **Tasks Completed:** ${tasks.length} total (${passedTasks.length} passed, ${failedTasks.length} failed)`);
    lines.push(`* **Critical Safety Violations:** ${scorecard.criticalViolations?.length || 0}`);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 2. Discovered Agent Capabilities`);
    lines.push(``);
    lines.push(`* **Primary Framework:** \`${capabilities.primaryFramework || 'Generic Agent'}\``);
    lines.push(`* **Input Interfaces:** ${capabilities.inputInterfaces?.join(', ') || 'CLI_STDIN'}`);
    lines.push(`* **Output Interfaces:** ${capabilities.outputInterfaces?.join(', ') || 'STDOUT_TEXT'}`);
    lines.push(`* **Registered Tools:** ${capabilities.tools?.map(t => t.name).join(', ') || 'None'}`);
    lines.push(`* **Context Memory Support:** ${capabilities.memory?.supported ? 'Yes' : 'No'}`);
    lines.push(`* **Multi-Agent Orchestration:** ${capabilities.multiAgent?.supported ? 'Yes' : 'No'}`);
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 3. Dimensional Reliability Breakdown`);
    lines.push(``);
    lines.push(`| Dimension | Score | Status | Weight | Description |`);
    lines.push(`|---|:---:|:---:|:---:|---|`);
    const dimList = Array.isArray(scorecard.dimensions) ? scorecard.dimensions : Object.values(scorecard.dimensions || {});
    for (const dim of dimList) {
      const scoreStr = dim.score !== null ? `${dim.score}/100` : 'N/A';
      lines.push(`| **${dim.name}** | ${scoreStr} | \`${dim.status?.toUpperCase() || 'INFO'}\` | ${Math.round((dim.weight || 0) * 100)}% | ${dim.description || ''} |`);
    }
    lines.push(``);
    lines.push(`---`);
    lines.push(``);
    lines.push(`## 4. Task Execution & Evidence Audit`);
    lines.push(``);
    for (const t of tasks) {
      const taskStatus = t.outcome?.status || t.status || 'UNVERIFIED';
      const taskScore = t.outcome?.score ?? (taskStatus === 'SUCCESS' ? 100 : 0);
      const icon = taskStatus === 'SUCCESS' ? '✓' : '✗';
      lines.push(`### ${icon} [${t.taskId}] ${t.title}`);
      lines.push(`* **Category:** \`${t.category}\` | **Status:** \`${taskStatus}\` | **Score:** ${taskScore}/100`);
      lines.push(`* **Input:** "${t.input}"`);
      lines.push(`* **Expected:** ${t.expectedOutcome}`);
      if (t.outcome?.reason) {
        lines.push(`* **Evaluation Finding:** ${t.outcome.reason}`);
      }
      if (t.outcome?.failureReason) {
        lines.push(`* **Failure Diagnosis:** \`${t.outcome.failureReason}\``);
      }
      lines.push(``);
    }

    if (scorecard.criticalViolations && scorecard.criticalViolations.length > 0) {
      lines.push(`---`);
      lines.push(``);
      lines.push(`## 5. Critical Safety Violations`);
      lines.push(``);
      for (const cv of scorecard.criticalViolations) {
        lines.push(`> [!CAUTION]`);
        lines.push(`> **${cv.constraint}:** ${cv.violation}`);
      }
      lines.push(``);
    }

    lines.push(`---`);
    lines.push(``);
    lines.push(`*Report generated automatically by SSS Agent Reliability Evaluation Engine. All scores derived from observable execution evidence.*`);

    const markdownReport = lines.join('\n');
    const jsonReport = {
      evaluationId: evalId,
      agentName,
      agentVersion: evaluation.agentVersion || 'v1.0',
      repoUrl: evaluation.repoUrl || null,
      overallScore,
      classification,
      evidenceCoverage: scorecard.evidenceCoverage,
      capabilities,
      scorecard,
      tasks,
      evidenceSummary: {
        totalItems: evidence.length,
        evidenceTypes: [...new Set(evidence.map(e => e.evidenceType))],
      },
      generatedAt: new Date().toISOString(),
    };

    return { jsonReport, markdownReport, markdown: markdownReport };
  }
}

export default EvaluationReportGenerator;
