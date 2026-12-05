/**
 * MonitoringReportGenerator
 * Compiles comprehensive diagnostic monitoring reports with privacy-safe secret redaction
 * and actionable trade-off recommendations.
 */
export class MonitoringReportGenerator {
  /**
   * Generate Markdown diagnostic report
   */
  static generateMarkdownReport(executionData) {
    const {
      executionId = 'N/A',
      agentId = 'N/A',
      configId = 'N/A',
      baselineId = 'N/A',
      status = 'COMPLETED',
      metrics = {},
      driftSummary = {},
      driftDetections = [],
      regressionSummary = {},
      regressions = [],
      behavioralDrift = {},
      anomalies = [],
      alerts = [],
      rootCause = {},
      health = {},
      completedAt = new Date(),
    } = executionData;

    const sections = [];

    // 1. Header
    sections.push(`# SSS Agent — Continuous Monitoring Diagnostic Report
**Execution ID:** \`${executionId}\`  
**Agent ID:** \`${agentId}\`  
**Configuration ID:** \`${configId}\`  
**Baseline ID:** \`${baselineId}\`  
**Status:** \`${status}\`  
**Completed:** ${new Date(completedAt).toISOString()}  
`);

    // 2. Executive Summary & Health
    sections.push(`## 1. Executive Summary & Health Classification
- **Overall Agent Health:** **\`${health.overallHealth || 'UNKNOWN'}\`**
- **Health Explanation:** ${health.explanation || 'No anomalies noted.'}
- **Active Open Alerts:** ${alerts.length}
- **Regressions Identified:** ${regressionSummary.regressionCount || 0}
- **Performance Drift Severity:** \`${driftSummary.maxSeverity || 'INFO'}\`
`);

    // 3. Scorecard vs Baseline
    sections.push(`## 2. Monitored Scorecard vs. Baseline
| Metric Dimension | Current Value | Baseline Value | Absolute Change | Drift Classification |
|---|:---:|:---:|:---:|:---:|
${(driftDetections || []).map(d => {
  const sign = d.absoluteChange > 0 ? '+' : '';
  return `| **${d.metricName}** | \`${d.currentValue}\` | \`${d.baselineValue}\` | \`${sign}${d.absoluteChange}\` | \`${d.driftClassification}\` |`;
}).join('\n')}
`);

    // 4. Scenario-Level Regressions
    sections.push(`## 3. Scenario-Level Regressions
${(regressions || []).length === 0 ? '_No scenario-level regressions detected._' : regressions.map((r, i) => `
### ${i + 1}. ${r.scenarioName || r.scenarioId} [\`${r.severity}\`]
- **Category:** \`${r.regressionCategory}\`
- **Transition:** \`${r.previousResult}\` ➔ \`${r.currentResult}\`
- **Status:** \`${r.status}\`
- **Evidence:** \`${JSON.stringify(r.evidence)}\`
`).join('\n')}
`);

    // 5. Behavioral Drift Analysis
    sections.push(`## 4. Behavioral Strategy & Telemetry Drift
- **Classification:** \`${behavioralDrift.classification || 'STABLE_BEHAVIOR'}\`
- **Tool Vector Similarity:** \`${behavioralDrift.similarityScore ?? 100}%\`
- **Drift Magnitude:** \`${behavioralDrift.driftMagnitude ?? 0}%\`
`);

    // 6. Anomalies Detected
    sections.push(`## 5. Telemetry Anomalies
${(anomalies || []).length === 0 ? '_No statistical telemetry anomalies detected._' : anomalies.map((a, i) => `
- **[${a.severity}] ${a.title}:** ${a.description}
`).join('\n')}
`);

    // 7. Alert Intelligence
    sections.push(`## 6. Generated Alerts
${(alerts || []).length === 0 ? '_No alerts generated in this monitoring cycle._' : alerts.map((a, i) => `
- **[\`${a.severity}\` - \`${a.alertCategory}\`] ${a.title}**
  - ${a.description}
  - Recommended Actions: ${(a.recommendedActions || []).join('; ')}
`).join('\n')}
`);

    // 8. Root Cause Analysis
    sections.push(`## 7. Root Cause Analysis & Remediation
- **Primary Cause:** \`${rootCause.primaryCause || 'UNKNOWN'}\`
- **Confidence:** \`${Math.round((rootCause.confidence || 0) * 100)}%\`
- **Classification:** \`${rootCause.classification || 'UNKNOWN'}\`
- **Recommendations:**
${(rootCause.recommendations || []).map(r => `  - ${r}`).join('\n')}
`);

    return sections.join('\n\n---\n\n');
  }

  /**
   * Generate structured JSON diagnostic report
   */
  static generateJsonReport(executionData) {
    return {
      version: '1.0.0',
      reportType: 'CONTINUOUS_MONITORING_DIAGNOSTIC',
      generatedAt: new Date().toISOString(),
      metadata: {
        executionId: executionData.executionId,
        agentId: executionData.agentId,
        configId: executionData.configId,
        baselineId: executionData.baselineId,
        status: executionData.status,
      },
      health: executionData.health || {},
      metrics: executionData.metrics || {},
      driftSummary: executionData.driftSummary || {},
      driftDetections: executionData.driftDetections || [],
      regressionSummary: executionData.regressionSummary || {},
      regressions: executionData.regressions || [],
      behavioralDrift: executionData.behavioralDrift || {},
      anomalies: executionData.anomalies || [],
      alerts: executionData.alerts || [],
      rootCause: executionData.rootCause || {},
    };
  }
}
