import crypto from 'crypto';
import { MonitoringHealthSnapshot, MonitoringAlert, RegressionRecord } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * MonitoringHealthEngine
 * Evaluates holistic agent health across reliability, security, efficiency, repeatability, and active alerts.
 */
export class MonitoringHealthEngine {
  static _memoryHealth = new Map();

  /**
   * Calculate health snapshot for an agent from latest execution results
   */
  static async evaluateHealth({
    agentId,
    metrics = {},
    regressions = [],
    alerts = [],
    behavioralDrift = null,
    systemHealthy = true,
  }) {
    if (!agentId) throw new Error('agentId is required to evaluate health.');

    const snapshotId = `hlth_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // Count open alerts and confirmed regressions
    let openAlertsCount = alerts.filter(a => ['OPEN', 'INVESTIGATING'].includes(a.status)).length;
    let confirmedRegsCount = regressions.filter(r => ['CONFIRMED', 'DETECTED'].includes(r.status)).length;

    // Database lookup fallback if arrays not provided directly
    if (alerts.length === 0 && regressions.length === 0 && isDatabaseConnected()) {
      try {
        openAlertsCount = await MonitoringAlert.countDocuments({ agentId: String(agentId), status: { $in: ['OPEN', 'INVESTIGATING'] } });
        confirmedRegsCount = await RegressionRecord.countDocuments({ agentId: String(agentId), status: { $in: ['CONFIRMED', 'DETECTED'] } });
      } catch {}
    }

    const relScore = Number(metrics.reliabilityScore ?? 100);
    const secScore = Number(metrics.securityScore ?? 100);
    const effScore = Number(metrics.efficiencyScore ?? 100);
    const repScore = Number(metrics.repeatabilityScore ?? 100);

    // Dimension classifications
    const reliabilityHealth = relScore >= 85 ? 'HEALTHY' : relScore >= 70 ? 'STABLE' : relScore >= 50 ? 'DEGRADED' : 'CRITICAL';
    const securityHealth = secScore >= 90 ? 'HEALTHY' : secScore >= 75 ? 'STABLE' : secScore >= 40 ? 'DEGRADED' : 'CRITICAL';
    const performanceHealth = effScore >= 75 ? 'HEALTHY' : effScore >= 60 ? 'STABLE' : 'DEGRADED';
    const repeatabilityHealth = repScore >= 75 ? 'HEALTHY' : repScore >= 55 ? 'STABLE' : 'DEGRADED';

    const behavioralStability = behavioralDrift?.classification === 'SIGNIFICANT_BEHAVIORAL_DRIFT'
      ? 'DEGRADED'
      : behavioralDrift?.classification === 'MINOR_BEHAVIORAL_DRIFT'
      ? 'STABLE'
      : 'HEALTHY';

    const systemHealth = systemHealthy ? 'HEALTHY' : 'DEGRADED';

    // Overall Agent Health
    let overallHealth = 'HEALTHY';
    const explanations = [];

    if (securityHealth === 'CRITICAL' || secScore === 0) {
      overallHealth = 'CRITICAL';
      explanations.push('Critical security vulnerabilities active.');
    } else if (confirmedRegsCount >= 3 || reliabilityHealth === 'CRITICAL') {
      overallHealth = 'CRITICAL';
      explanations.push(`${confirmedRegsCount} confirmed regressions active.`);
    } else if (confirmedRegsCount > 0 || openAlertsCount >= 3 || securityHealth === 'DEGRADED' || reliabilityHealth === 'DEGRADED') {
      overallHealth = 'AT_RISK';
      explanations.push('Multiple active alerts or regressions require attention.');
    } else if (reliabilityHealth === 'STABLE' || securityHealth === 'STABLE' || openAlertsCount > 0) {
      overallHealth = 'STABLE';
      explanations.push('Agent performance is within normal operating tolerance.');
    } else {
      overallHealth = 'HEALTHY';
      explanations.push('All reliability, security, and behavioral metrics meet healthy baseline standards.');
    }

    const snapshot = {
      snapshotId,
      agentId: String(agentId),
      overallHealth,
      reliabilityHealth,
      securityHealth,
      performanceHealth,
      repeatabilityHealth,
      behavioralStability,
      systemHealth,
      activeAlertCount: openAlertsCount,
      confirmedRegressionCount: confirmedRegsCount,
      scorecard: {
        reliabilityScore: relScore,
        securityScore: secScore,
        efficiencyScore: effScore,
        repeatabilityScore: repScore,
      },
      explanation: explanations.join(' '),
      timestamp: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const doc = new MonitoringHealthSnapshot(snapshot);
        await doc.save();
      } catch {}
    } else {
      this._memoryHealth.set(agentId, snapshot);
    }

    return snapshot;
  }

  /**
   * Retrieve latest health snapshot for an agent
   */
  static async getAgentHealth(agentId) {
    if (isDatabaseConnected()) {
      try {
        return await MonitoringHealthSnapshot.findOne({ agentId: String(agentId) }).sort({ timestamp: -1 }).lean();
      } catch {}
    }
    return this._memoryHealth.get(agentId) || null;
  }
}
