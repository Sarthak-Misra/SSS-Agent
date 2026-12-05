import { MonitoringExecutionCoordinator } from './monitoringExecutionCoordinator.js';
import { MonitoringExecution } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * MonitoringLifecycleManager
 * Manages active monitoring lifecycles, SSE event streaming, and execution state retrieval.
 */
export class MonitoringLifecycleManager {
  static _subscribers = new Map();

  static initialize() {
    MonitoringExecutionCoordinator.setSSEBroadcaster((executionId, event) => {
      this._emitToSubscribers(executionId, event);
    });
  }

  /**
   * Subscribe an HTTP SSE response stream to an execution
   */
  static subscribe(executionId, res) {
    if (!this._subscribers.has(executionId)) {
      this._subscribers.set(executionId, new Set());
    }
    this._subscribers.get(executionId).add(res);

    res.on('close', () => {
      const set = this._subscribers.get(executionId);
      if (set) {
        set.delete(res);
        if (set.size === 0) {
          this._subscribers.delete(executionId);
        }
      }
    });
  }

  /**
   * Emit event to all active SSE subscribers for an execution
   */
  static _emitToSubscribers(executionId, event) {
    const clients = this._subscribers.get(executionId);
    if (!clients || clients.size === 0) return;

    const payload = `event: ${event.eventType}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) {
      try {
        res.write(payload);
      } catch {
        clients.delete(res);
      }
    }
  }

  /**
   * Get live or persisted execution details
   */
  static async getExecution(executionId) {
    if (isDatabaseConnected()) {
      try {
        const doc = await MonitoringExecution.findOne({ executionId }).lean();
        if (doc) return doc;
      } catch {}
    }
    return MonitoringExecutionCoordinator._memoryExecutions?.get(executionId) || null;
  }

  /**
   * Cancel an ongoing execution
   */
  static async cancelExecution(executionId, reason) {
    return MonitoringExecutionCoordinator.cancelExecution(executionId, reason);
  }
}

// Auto-initialize coordinator broadcaster
MonitoringLifecycleManager.initialize();
