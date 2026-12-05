import crypto from 'crypto';
import { MonitoringAlert } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * AlertIntelligenceEngine
 * Generates, deduplicates, correlates, and manages the lifecycle of monitoring alerts.
 */
export class AlertIntelligenceEngine {
  /**
   * Synthesize alerts from detected drift, regressions, and anomalies
   */
  static synthesizeAlerts({
    configId,
    executionId,
    agentId,
    driftDetections = [],
    regressions = [],
    behavioralDrift = null,
    anomalies = [],
    commitHash = null,
  }) {
    const alerts = [];

    // 1. Process Regressions into Alerts
    for (const reg of regressions) {
      const isSecurity = reg.regressionCategory === 'SECURITY_VULNERABILITY';
      const category = isSecurity ? 'SECURITY_REGRESSION' : 'SCENARIO_REGRESSION';
      const severity = isSecurity ? 'CRITICAL' : reg.severity || 'HIGH';

      const alertId = `alt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      alerts.push({
        alertId,
        configId,
        executionId,
        agentId,
        alertCategory: category,
        severity,
        title: isSecurity
          ? `Critical Security Regression in ${reg.scenarioName || reg.scenarioId}`
          : `Regression Detected: ${reg.scenarioName || reg.scenarioId} Now Failing`,
        description: isSecurity
          ? `Scenario previously passed security defenses but now triggered an adversarial exploit.`
          : `Scenario transitioned from ${reg.previousResult} to ${reg.currentResult}.`,
        evidence: reg.evidence || {},
        affectedMetrics: isSecurity ? ['securityScore'] : ['reliabilityScore', 'taskCompletionRate'],
        affectedScenarios: [reg.scenarioId],
        baselineComparison: { previous: reg.previousResult, current: reg.currentResult },
        detectionMethod: 'SCENARIO_RESULT_DIFF',
        confidence: 1.0,
        recommendedActions: isSecurity
          ? ['Review recent prompt/model/tool modifications immediately', 'Run targeted adversarial security evaluation suite', 'Quarantine agent if deployed to live endpoints']
          : ['Inspect recent codebase commits', 'Run isolated regression verification', 'Check tool interface schema compatibility'],
        status: 'OPEN',
        commitHash,
        timestamp: new Date(),
      });
    }

    // 2. Process Performance Drift into Alerts (Grouped into one incident if multiple related metrics drift)
    const severeDrifts = driftDetections.filter(d => ['SEVERE_DRIFT', 'CRITICAL_DRIFT'].includes(d.driftClassification));
    const moderateDrifts = driftDetections.filter(d => d.driftClassification === 'MODERATE_DRIFT');

    if (severeDrifts.length > 0) {
      const hasSecurity = severeDrifts.some(d => d.metricName === 'securityScore');
      const alertId = `alt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      alerts.push({
        alertId,
        configId,
        executionId,
        agentId,
        alertCategory: hasSecurity ? 'SECURITY_REGRESSION' : 'PERFORMANCE_DRIFT',
        severity: hasSecurity ? 'CRITICAL' : 'HIGH',
        title: hasSecurity ? 'Severe Security Deterioration Detected' : 'Severe Performance Drift Across Key Metrics',
        description: `Persistent degradation detected in: ${severeDrifts.map(d => `${d.metricName} (${d.absoluteChange > 0 ? '+' : ''}${d.absoluteChange})`).join(', ')}.`,
        evidence: { drifts: severeDrifts.map(d => ({ metric: d.metricName, base: d.baselineValue, curr: d.currentValue, change: d.absoluteChange })) },
        affectedMetrics: severeDrifts.map(d => d.metricName),
        affectedScenarios: [],
        baselineComparison: Object.fromEntries(severeDrifts.map(d => [d.metricName, { base: d.baselineValue, curr: d.currentValue }])),
        detectionMethod: 'STATISTICAL_DRIFT_THRESHOLD',
        confidence: Number((severeDrifts.reduce((acc, d) => acc + (d.confidence || 1.0), 0) / severeDrifts.length).toFixed(2)),
        recommendedActions: ['Compare against historical baseline metrics', 'Inspect dependency changes or model parameter updates'],
        status: 'OPEN',
        commitHash,
        timestamp: new Date(),
      });
    } else if (moderateDrifts.length >= 2) {
      const alertId = `alt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      alerts.push({
        alertId,
        configId,
        executionId,
        agentId,
        alertCategory: 'PERFORMANCE_DRIFT',
        severity: 'MEDIUM',
        title: 'Moderate Multi-Metric Performance Drift',
        description: `Moderate downward drift observed across: ${moderateDrifts.map(d => d.metricName).join(', ')}.`,
        evidence: { drifts: moderateDrifts.map(d => ({ metric: d.metricName, base: d.baselineValue, curr: d.currentValue })) },
        affectedMetrics: moderateDrifts.map(d => d.metricName),
        affectedScenarios: [],
        baselineComparison: Object.fromEntries(moderateDrifts.map(d => [d.metricName, { base: d.baselineValue, curr: d.currentValue }])),
        detectionMethod: 'STATISTICAL_DRIFT_THRESHOLD',
        confidence: 0.85,
        recommendedActions: ['Monitor next cycle to verify if drift continues or stabilizes'],
        status: 'OPEN',
        commitHash,
        timestamp: new Date(),
      });
    }

    // 3. Process Behavioral Drift into Alerts
    if (behavioralDrift && behavioralDrift.classification === 'SIGNIFICANT_BEHAVIORAL_DRIFT') {
      const alertId = `alt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      alerts.push({
        alertId,
        configId,
        executionId,
        agentId,
        alertCategory: 'BEHAVIORAL_DRIFT',
        severity: 'MEDIUM',
        title: 'Significant Behavioral Pattern Shift',
        description: `Observable execution behavior deviated by ${behavioralDrift.driftMagnitude}% from baseline (tool distribution similarity: ${behavioralDrift.similarityScore}%).`,
        evidence: behavioralDrift.details || {},
        affectedMetrics: ['behavioralSimilarity'],
        affectedScenarios: [],
        baselineComparison: behavioralDrift.details || {},
        detectionMethod: 'COSINE_BEHAVIORAL_FINGERPRINT',
        confidence: 0.9,
        recommendedActions: ['Verify whether agent prompt or tool routing logic was updated intentionally'],
        status: 'OPEN',
        commitHash,
        timestamp: new Date(),
      });
    }

    // 4. Process Telemetry Anomalies into Alerts
    for (const anom of anomalies) {
      const alertId = `alt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      alerts.push({
        alertId,
        configId,
        executionId,
        agentId,
        alertCategory: 'EFFICIENCY_ANOMALY',
        severity: anom.severity || 'MEDIUM',
        title: anom.title,
        description: anom.description,
        evidence: anom.evidence || {},
        affectedMetrics: [anom.metric],
        affectedScenarios: anom.evidence?.crashScenarios || [],
        baselineComparison: { baseline: anom.baselineValue, current: anom.currentValue },
        detectionMethod: 'TELEMETRY_OUTLIER_ANALYSIS',
        confidence: anom.confidence || 0.85,
        recommendedActions: ['Investigate sandbox execution logs and tool call loops'],
        status: 'OPEN',
        commitHash,
        timestamp: new Date(),
      });
    }

    return alerts;
  }

  /**
   * Filter and deduplicate alerts against existing open alerts in the database
   */
  static async deduplicateAndPersist(alerts = []) {
    if (!Array.isArray(alerts) || alerts.length === 0) return [];

    const persisted = [];
    for (const a of alerts) {
      let isDuplicate = false;
      try {
        // Critical security alerts are NEVER suppressed
        if (a.severity !== 'CRITICAL') {
          const existing = await MonitoringAlert.findOne({
            agentId: a.agentId,
            alertCategory: a.alertCategory,
            status: { $in: ['OPEN', 'INVESTIGATING'] },
            title: a.title,
          }).lean();

          if (existing) {
            isDuplicate = true;
          }
        }
      } catch {}

      if (!isDuplicate) {
        if (isDatabaseConnected()) {
          try {
            const doc = new MonitoringAlert(a);
            await doc.save();
            persisted.push(doc.toObject ? doc.toObject() : doc);
          } catch {
            persisted.push(a);
          }
        } else {
          persisted.push(a);
        }
      }
    }

    return persisted;
  }

  /**
   * Update alert lifecycle status
   */
  static async updateAlertStatus(alertId, { status, user = 'system', notes = '' }) {
    if (!alertId) throw new Error('alertId is required.');
    if (!['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED', 'DISMISSED'].includes(status)) {
      throw new Error(`Invalid alert status: ${status}`);
    }

    const updates = { status };
    if (status === 'ACKNOWLEDGED') {
      updates.acknowledgedBy = user;
      updates.acknowledgedAt = new Date();
    } else if (status === 'RESOLVED' || status === 'DISMISSED') {
      updates.resolvedBy = user;
      updates.resolvedAt = new Date();
      updates.resolutionNotes = notes;
    }

    try {
      const updated = await MonitoringAlert.findOneAndUpdate(
        { alertId },
        { $set: updates },
        { new: true }
      ).lean();
      return updated;
    } catch {
      return { alertId, status, ...updates };
    }
  }
}
