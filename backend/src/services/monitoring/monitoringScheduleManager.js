import { MonitoringConfiguration } from '../../models/schema.js';

/**
 * MonitoringScheduleManager
 * Manages automated monitoring schedules, execution concurrency locks, and interval triggers.
 */
export class MonitoringScheduleManager {
  static _activeTimers = new Map();
  static _runningLocks = new Set();
  static _coordinator = null;

  /**
   * Register execution coordinator
   */
  static setCoordinator(coordinator) {
    this._coordinator = coordinator;
  }

  /**
   * Start scheduler loop for all ACTIVE configurations
   */
  static async startScheduler() {
    this.stopScheduler();

    // Check periodically for configurations due for execution
    const intervalId = setInterval(async () => {
      try {
        await this._checkAndTriggerDueConfigurations();
      } catch (err) {
        console.error('[MonitoringScheduleManager] Error in scheduler loop:', err.message);
      }
    }, 60000); // Check every minute

    this._activeTimers.set('master_scheduler', intervalId);
  }

  /**
   * Stop scheduler loop
   */
  static stopScheduler() {
    for (const [key, id] of this._activeTimers.entries()) {
      clearInterval(id);
    }
    this._activeTimers.clear();
  }

  /**
   * Acquire execution lock for an agent to prevent overlapping cycles
   */
  static acquireLock(agentId) {
    const key = String(agentId);
    if (this._runningLocks.has(key)) {
      return false;
    }
    this._runningLocks.add(key);
    return true;
  }

  /**
   * Release execution lock
   */
  static releaseLock(agentId) {
    this._runningLocks.delete(String(agentId));
  }

  /**
   * Check which ACTIVE configs are due and run them
   */
  static async _checkAndTriggerDueConfigurations() {
    let configs = [];
    try {
      configs = await MonitoringConfiguration.find({
        status: 'ACTIVE',
        'schedule.frequency': { $ne: 'MANUAL' },
      }).lean();
    } catch {
      return;
    }

    const now = Date.now();
    for (const cfg of configs) {
      const intervalMs = (cfg.schedule?.intervalMinutes || 1440) * 60 * 1000;
      const lastExec = cfg.lastExecutedAt ? new Date(cfg.lastExecutedAt).getTime() : 0;

      if (now - lastExec >= intervalMs) {
        if (this._coordinator && this.acquireLock(cfg.agentId)) {
          // Trigger execution in background
          this._coordinator.runMonitoringCycle(cfg.configId, { triggeredBy: 'SCHEDULE' })
            .catch(err => console.error(`[MonitoringScheduler] Failed for config ${cfg.configId}:`, err.message))
            .finally(() => this.releaseLock(cfg.agentId));
        }
      }
    }
  }
}
