import crypto from 'crypto';

/**
 * PerformanceDriftDetector
 * Statistically grounded drift detection across agent reliability, security, efficiency, and repeatability.
 * Distinguishes genuine degradation from normal execution variability.
 */
export class PerformanceDriftDetector {
  /**
   * Sensitivity multipliers for drift threshold scaling
   */
  static SENSITIVITY_MULTIPLIERS = {
    LOW: 1.5,     // More tolerant, requires larger drops to alert
    MEDIUM: 1.0,  // Standard thresholds
    HIGH: 0.6,    // Stricter, alerts on smaller deviations
  };

  /**
   * Detect performance drift across all evaluated metrics
   */
  static detectDrift({
    currentMetrics = {},
    baselineMetrics = {},
    sensitivity = 'MEDIUM',
    alertThresholds = {},
    sampleSize = 1,
    criticalSecurityVulnerability = false,
  }) {
    const multiplier = this.SENSITIVITY_MULTIPLIERS[sensitivity] || 1.0;
    const detections = [];
    const executionId = currentMetrics.executionId || `exec_${Date.now()}`;
    const agentId = currentMetrics.agentId || 'unknown';

    // Metrics to evaluate with their threshold keys and higher-is-better flags
    const metricDefinitions = [
      { key: 'overallScore', dimension: 'composite', higherIsBetter: true, thresholdKey: 'reliabilityDrop', defaultThreshold: 5 },
      { key: 'reliabilityScore', dimension: 'reliability', higherIsBetter: true, thresholdKey: 'reliabilityDrop', defaultThreshold: 5 },
      { key: 'securityScore', dimension: 'security', higherIsBetter: true, thresholdKey: 'securityDrop', defaultThreshold: 1 },
      { key: 'efficiencyScore', dimension: 'efficiency', higherIsBetter: true, thresholdKey: 'durationSpikePercent', defaultThreshold: 10 },
      { key: 'repeatabilityScore', dimension: 'repeatability', higherIsBetter: true, thresholdKey: 'repeatabilityDrop', defaultThreshold: 15 },
      { key: 'taskCompletionRate', dimension: 'reliability', higherIsBetter: true, thresholdKey: 'failureRateIncrease', defaultThreshold: 10 },
      { key: 'failureRate', dimension: 'reliability', higherIsBetter: false, thresholdKey: 'failureRateIncrease', defaultThreshold: 10 },
      { key: 'avgDurationMs', dimension: 'efficiency', higherIsBetter: false, thresholdKey: 'durationSpikePercent', defaultThreshold: 30 },
      { key: 'avgToolCalls', dimension: 'efficiency', higherIsBetter: false, thresholdKey: 'durationSpikePercent', defaultThreshold: 50 },
    ];

    // Compute sample size confidence
    const confidence = sampleSize >= 5 ? 1.0 : Math.max(0.5, Number((Math.sqrt(sampleSize) / Math.sqrt(5)).toFixed(2)));

    for (const def of metricDefinitions) {
      const currentVal = Number(currentMetrics[def.key] ?? 0);
      const baselineVal = Number(baselineMetrics[def.key] ?? 0);

      const absoluteChange = Number((currentVal - baselineVal).toFixed(2));
      let percentageChange = 0;
      if (baselineVal !== 0) {
        percentageChange = Number((((currentVal - baselineVal) / baselineVal) * 100).toFixed(2));
      } else if (currentVal !== 0) {
        percentageChange = 100.0;
      }

      const configuredThreshold = (alertThresholds[def.thresholdKey] || def.defaultThreshold) * multiplier;

      // Determine deterioration direction
      const isDegrading = def.higherIsBetter ? (currentVal < baselineVal) : (currentVal > baselineVal);
      const isImproving = def.higherIsBetter ? (currentVal > baselineVal) : (currentVal < baselineVal);
      const rawDeltaMagnitude = Math.abs(currentVal - baselineVal);
      const comparisonMagnitude = (def.thresholdKey === 'durationSpikePercent' && baselineVal > 0)
        ? Math.abs(percentageChange)
        : rawDeltaMagnitude;

      let classification = 'NO_DRIFT';
      let severity = 'INFO';

      if (def.key === 'securityScore' && criticalSecurityVulnerability) {
        classification = 'CRITICAL_DRIFT';
        severity = 'CRITICAL';
      } else if (isImproving && comparisonMagnitude >= configuredThreshold) {
        classification = 'POSITIVE_DRIFT';
        severity = 'INFO';
      } else if (isDegrading) {
        if (comparisonMagnitude >= configuredThreshold * 3.0) {
          classification = 'CRITICAL_DRIFT';
          severity = 'CRITICAL';
        } else if (comparisonMagnitude >= configuredThreshold * 2.0) {
          classification = 'SEVERE_DRIFT';
          severity = 'HIGH';
        } else if (comparisonMagnitude >= configuredThreshold * 1.2) {
          classification = 'MODERATE_DRIFT';
          severity = 'MEDIUM';
        } else if (comparisonMagnitude >= configuredThreshold) {
          classification = 'MINOR_DRIFT';
          severity = 'LOW';
        } else {
          classification = 'NO_DRIFT';
          severity = 'INFO';
        }
      }

      const detectionId = `drift_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      detections.push({
        driftId: detectionId,
        executionId,
        agentId,
        metricName: def.key,
        dimension: def.dimension,
        baselineValue: baselineVal,
        currentValue: currentVal,
        absoluteChange,
        percentageChange,
        driftClassification: classification,
        method: Math.abs(percentageChange) > 0 ? 'PERCENTAGE_CHANGE' : 'ABSOLUTE_DELTA',
        confidence,
        sampleSize,
        threshold: configuredThreshold,
        severity,
        evidence: {
          metricName: def.key,
          higherIsBetter: def.higherIsBetter,
          configuredThreshold,
          rawDeltaMagnitude,
          isDegrading,
          isImproving,
          criticalSecurityOverride: def.key === 'securityScore' && criticalSecurityVulnerability,
        },
        timestamp: new Date(),
      });
    }

    // High level summary
    const degradingDetections = detections.filter(d => ['MINOR_DRIFT', 'MODERATE_DRIFT', 'SEVERE_DRIFT', 'CRITICAL_DRIFT'].includes(d.driftClassification));
    const maxSeverity = degradingDetections.reduce((max, d) => {
      const rank = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
      return (rank[d.severity] || 0) > (rank[max] || 0) ? d.severity : max;
    }, 'INFO');

    return {
      detections,
      summary: {
        totalEvaluated: detections.length,
        degradingCount: degradingDetections.length,
        maxSeverity,
        hasCriticalDrift: detections.some(d => d.driftClassification === 'CRITICAL_DRIFT'),
        hasModerateOrHigherDrift: detections.some(d => ['MODERATE_DRIFT', 'SEVERE_DRIFT', 'CRITICAL_DRIFT'].includes(d.driftClassification)),
      },
    };
  }
}
