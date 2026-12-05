/**
 * PlatformReportGenerator
 * Compiles comprehensive platform-level performance, certification, and benchmark ecosystem reports.
 */
export class PlatformReportGenerator {
  static generatePlatformReport({ overview = {}, ecosystem = {} }) {
    const sections = [];

    sections.push(`# SSS Agent — Platform Ecosystem & Certification Intelligence Report
**Generated:** ${new Date().toISOString()}  
**Platform Status:** \`${overview.ecosystemHealth?.overallStatus || 'HEALTHY'}\`  
`);

    sections.push(`## 1. Executive Platform Metrics
- **Total Monitored Agents:** ${overview.totalAgents || 0}
- **Evaluation Executions:** ${overview.totalEvaluations || 0}
- **Benchmark Sessions:** ${overview.totalBenchmarks || 0}
- **Active Certifications:** ${overview.activeCertifications || 0}
- **Published Benchmark Suites:** ${overview.publishedSuites || 0}
- **Active Monitoring Configurations:** ${overview.activeMonitoring || 0}
- **Confirmed Regressions:** ${overview.confirmedRegressions || 0}
- **Open Critical Alerts:** ${overview.openCriticalAlerts || 0}
`);

    sections.push(`## 2. Certification Level Breakdown
| Certification Level | Total Awarded |
|---|:---:|
${Object.entries(ecosystem.certificationLevels || {}).map(([lvl, cnt]) => `| **${lvl}** | \`${cnt}\` |`).join('\n')}
`);

    return sections.join('\n\n---\n\n');
  }
}
