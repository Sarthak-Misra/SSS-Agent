import crypto from 'crypto';
import { MonitoringConfiguration, Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * MonitoringConfigurationManager
 * Manages continuous monitoring configurations for any onboarded agent.
 * Validates scheduling, sensitivity, alert thresholds, and execution boundaries.
 */
export class MonitoringConfigurationManager {
  static _memoryConfigs = new Map();

  /**
   * Validate and create a new monitoring configuration
   */
  static async createConfiguration(configData) {
    if (!configData || !configData.agentId) {
      throw new Error('agentId is required to create a monitoring configuration.');
    }
    if (!configData.name || !configData.name.trim()) {
      throw new Error('A descriptive name is required for the monitoring configuration.');
    }

    const configId = `mon_cfg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const schedule = this._normalizeSchedule(configData.schedule);
    const thresholds = this._normalizeThresholds(configData.alertThresholds);

    const configObj = {
      configId,
      agentId: String(configData.agentId),
      name: configData.name.trim(),
      description: configData.description ? String(configData.description).trim() : '',
      status: configData.status && ['ACTIVE', 'PAUSED', 'DISABLED'].includes(configData.status) ? configData.status : 'ACTIVE',
      benchmarkSuiteIds: Array.isArray(configData.benchmarkSuiteIds) && configData.benchmarkSuiteIds.length > 0
        ? configData.benchmarkSuiteIds
        : ['SUITE_CORE_RELIABILITY_V1'],
      evaluationDimensions: Array.isArray(configData.evaluationDimensions) && configData.evaluationDimensions.length > 0
        ? configData.evaluationDimensions
        : ['reliability', 'security', 'efficiency', 'repeatability'],
      schedule,
      baselineId: configData.baselineId || null,
      baselineSelection: configData.baselineSelection || 'LATEST_STABLE',
      regressionSensitivity: ['LOW', 'MEDIUM', 'HIGH'].includes(configData.regressionSensitivity)
        ? configData.regressionSensitivity
        : 'MEDIUM',
      driftSensitivity: ['LOW', 'MEDIUM', 'HIGH'].includes(configData.driftSensitivity)
        ? configData.driftSensitivity
        : 'MEDIUM',
      alertThresholds: thresholds,
      minSampleSize: Number.isInteger(configData.minSampleSize) && configData.minSampleSize > 0 ? configData.minSampleSize : 3,
      repeatCount: Number.isInteger(configData.repeatCount) && configData.repeatCount > 0 ? configData.repeatCount : 1,
      maxExecutionDurationMs: Number(configData.maxExecutionDurationMs) || 300000,
      autoVerifyRegressions: configData.autoVerifyRegressions !== false,
      notificationPreferences: {
        inApp: configData.notificationPreferences?.inApp !== false,
        severityThreshold: configData.notificationPreferences?.severityThreshold || 'MEDIUM',
      },
      retentionDays: Number(configData.retentionDays) || 90,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const doc = new MonitoringConfiguration(configObj);
        await doc.save();
        return doc.toObject();
      } catch {}
    }

    this._memoryConfigs.set(configId, configObj);
    return configObj;
  }

  /**
   * Update an existing configuration with version increment
   */
  static async updateConfiguration(configId, updates) {
    if (!configId) throw new Error('configId is required.');

    let config = null;
    if (isDatabaseConnected()) {
      try {
        config = await MonitoringConfiguration.findOne({ configId });
      } catch {}
    } else {
      config = this._memoryConfigs.get(configId);
    }

    if (!config) {
      throw new Error(`Monitoring configuration "${configId}" not found.`);
    }

    if (updates.name) config.name = updates.name.trim();
    if (updates.description !== undefined) config.description = updates.description.trim();
    if (updates.status && ['ACTIVE', 'PAUSED', 'DISABLED'].includes(updates.status)) {
      config.status = updates.status;
    }
    if (Array.isArray(updates.benchmarkSuiteIds)) config.benchmarkSuiteIds = updates.benchmarkSuiteIds;
    if (Array.isArray(updates.evaluationDimensions)) config.evaluationDimensions = updates.evaluationDimensions;
    if (updates.schedule) config.schedule = this._normalizeSchedule(updates.schedule);
    if (updates.baselineId !== undefined) config.baselineId = updates.baselineId;
    if (updates.baselineSelection) config.baselineSelection = updates.baselineSelection;
    if (updates.regressionSensitivity) config.regressionSensitivity = updates.regressionSensitivity;
    if (updates.driftSensitivity) config.driftSensitivity = updates.driftSensitivity;
    if (updates.alertThresholds) config.alertThresholds = this._normalizeThresholds(updates.alertThresholds);
    if (updates.minSampleSize) config.minSampleSize = updates.minSampleSize;
    if (updates.repeatCount) config.repeatCount = updates.repeatCount;
    if (updates.maxExecutionDurationMs) config.maxExecutionDurationMs = updates.maxExecutionDurationMs;
    if (updates.autoVerifyRegressions !== undefined) config.autoVerifyRegressions = updates.autoVerifyRegressions;

    config.version = (config.version || 1) + 1;
    config.updatedAt = new Date();

    if (isDatabaseConnected() && config.save) {
      try {
        await config.save();
      } catch {}
    } else {
      this._memoryConfigs.set(configId, config);
    }

    return config.toObject ? config.toObject() : config;
  }

  /**
   * Retrieve a configuration by ID
   */
  static async getConfiguration(configId) {
    if (isDatabaseConnected()) {
      try {
        return await MonitoringConfiguration.findOne({ configId }).lean();
      } catch {}
    }
    return this._memoryConfigs.get(configId) || null;
  }

  /**
   * List configurations with optional agent filtering
   */
  static async listConfigurations({ agentId, status } = {}) {
    if (isDatabaseConnected()) {
      const query = {};
      if (agentId) query.agentId = String(agentId);
      if (status) query.status = status;
      try {
        return await MonitoringConfiguration.find(query).sort({ createdAt: -1 }).lean();
      } catch {}
    }

    return Array.from(this._memoryConfigs.values()).filter(c => {
      if (agentId && c.agentId !== String(agentId)) return false;
      if (status && c.status !== status) return false;
      return true;
    });
  }

  /**
   * Helper: Normalize schedule definition
   */
  static _normalizeSchedule(schedule) {
    if (!schedule) {
      return { frequency: 'DAILY', cron: '0 0 * * *', intervalMinutes: 1440 };
    }
    const frequency = ['MANUAL', 'HOURLY', 'DAILY', 'WEEKLY', 'CUSTOM'].includes(schedule.frequency)
      ? schedule.frequency
      : 'DAILY';

    let intervalMinutes = 1440;
    if (frequency === 'HOURLY') intervalMinutes = 60;
    else if (frequency === 'DAILY') intervalMinutes = 1440;
    else if (frequency === 'WEEKLY') intervalMinutes = 10080;
    else if (frequency === 'CUSTOM' && Number(schedule.intervalMinutes) > 0) {
      intervalMinutes = Number(schedule.intervalMinutes);
    } else if (frequency === 'MANUAL') {
      intervalMinutes = 0;
    }

    return {
      frequency,
      cron: schedule.cron || '',
      intervalMinutes,
    };
  }

  /**
   * Helper: Normalize threshold definitions
   */
  static _normalizeThresholds(thresholds = {}) {
    return {
      reliabilityDrop: typeof thresholds.reliabilityDrop === 'number' ? Math.max(0, thresholds.reliabilityDrop) : 5,
      securityDrop: typeof thresholds.securityDrop === 'number' ? Math.max(0, thresholds.securityDrop) : 1,
      durationSpikePercent: typeof thresholds.durationSpikePercent === 'number' ? Math.max(0, thresholds.durationSpikePercent) : 50,
      failureRateIncrease: typeof thresholds.failureRateIncrease === 'number' ? Math.max(0, thresholds.failureRateIncrease) : 10,
      repeatabilityDrop: typeof thresholds.repeatabilityDrop === 'number' ? Math.max(0, thresholds.repeatabilityDrop) : 15,
    };
  }
}
