import crypto from 'crypto';
import { EventEmitter } from 'events';
import { ContinuousSchedule, Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';
import { defaultEvaluationQueue } from './evaluationQueue.js';

export class EvaluationScheduler extends EventEmitter {
  constructor(queue = defaultEvaluationQueue) {
    super();
    this.queue = queue;
    this.timer = null;
    this.runningLocks = new Set(); // Prevent concurrent triggers for same schedule
    this._memorySchedules = new Map();
  }

  /**
   * Start scheduler polling loop (runs every 30 seconds)
   */
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.checkDueSchedules().catch(err => {
        console.error('[EvaluationScheduler] Cycle error:', err.message);
      });
    }, 30000);

    // Initial check on boot
    this.checkDueSchedules().catch(() => {});
  }

  /**
   * Stop scheduler polling loop
   */
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Calculate the next execution time based on frequency, interval, and timezone
   */
  static calculateNextExecution({
    frequency = 'DAILY',
    intervalMinutes = 1440,
    cronExpression = '',
    timezone = 'UTC',
    baseTime = new Date(),
  }) {
    const base = new Date(baseTime).getTime();

    if (frequency === 'ONCE') {
      return null; // One-time schedule does not recur
    }

    if (frequency === 'INTERVAL') {
      const minutes = Math.max(5, Number(intervalMinutes) || 60);
      return new Date(base + minutes * 60 * 1000);
    }

    if (frequency === 'DAILY') {
      // Default: 24 hours from base
      return new Date(base + 24 * 60 * 60 * 1000);
    }

    if (frequency === 'WEEKLY') {
      return new Date(base + 7 * 24 * 60 * 60 * 1000);
    }

    return new Date(base + 24 * 60 * 60 * 1000);
  }

  /**
   * Create a new continuous evaluation schedule
   */
  async createSchedule({
    name,
    description = '',
    agentId,
    targetRepos = [],
    suiteId = 'SUITE_CORE_RELIABILITY_V1',
    scenarioConfig = {},
    priority = 5,
    frequency = 'DAILY',
    intervalMinutes = 1440,
    cronExpression = '',
    timezone = 'UTC',
    maxConcurrentRuns = 1,
    regressionAnalysis = true,
    notifications = { inApp: true, email: false },
    owner = 'system',
    initialDelayMinutes = 0,
  }) {
    if (!name || !name.trim()) throw new Error('Schedule name is required.');
    if (!agentId) throw new Error('Target agentId is required for schedule.');

    const scheduleId = `sched_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // Resolve agent name
    let agentName = '';
    if (isDatabaseConnected()) {
      try {
        const ag = await Agent.findOne({
          $or: [
            { _id: agentId.match(/^[0-9a-fA-F]{24}$/) ? agentId : null },
            { name: agentId },
          ].filter(Boolean),
        }).lean();
        if (ag) agentName = ag.name || '';
      } catch {}
    }

    const firstRunBase = initialDelayMinutes > 0
      ? new Date(Date.now() + initialDelayMinutes * 60000)
      : new Date();

    const nextExecutionAt = frequency === 'ONCE'
      ? firstRunBase
      : EvaluationScheduler.calculateNextExecution({
          frequency,
          intervalMinutes,
          cronExpression,
          timezone,
          baseTime: firstRunBase,
        });

    const scheduleDoc = {
      scheduleId,
      name: name.trim(),
      description,
      agentId: String(agentId),
      agentName: agentName || String(agentId),
      targetRepos: Array.isArray(targetRepos) ? targetRepos : [targetRepos].filter(Boolean),
      suiteId,
      scenarioConfig,
      priority: Number(priority) || 5,
      frequency,
      intervalMinutes: Number(intervalMinutes) || 1440,
      cronExpression,
      timezone,
      status: 'ACTIVE',
      maxConcurrentRuns: Number(maxConcurrentRuns) || 1,
      regressionAnalysis: Boolean(regressionAnalysis),
      notifications,
      owner,
      lastExecutedAt: null,
      nextExecutionAt,
      executionCount: 0,
      failureCount: 0,
      auditLog: [
        {
          action: 'CREATED',
          timestamp: new Date(),
          actor: owner,
          details: 'Schedule created',
        },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const created = await ContinuousSchedule.create(scheduleDoc);
        this.emit('schedule_created', created.toObject());
        return created.toObject();
      } catch (err) {
        console.warn('[EvaluationScheduler] DB create error, using memory:', err.message);
      }
    }

    this._memorySchedules.set(scheduleId, scheduleDoc);
    this.emit('schedule_created', scheduleDoc);
    return scheduleDoc;
  }

  /**
   * Update existing schedule configuration
   */
  async updateSchedule(scheduleId, updates = {}, actor = 'system') {
    const existing = await this.getSchedule(scheduleId);
    if (!existing) throw new Error(`Schedule "${scheduleId}" not found`);

    const auditEntry = {
      action: 'UPDATED',
      timestamp: new Date(),
      actor,
      details: `Updated fields: ${Object.keys(updates).join(', ')}`,
    };

    const newUpdates = {
      ...updates,
      updatedAt: new Date(),
      $push: { auditLog: auditEntry },
    };

    // Recalculate next execution if frequency or interval changed
    if (updates.frequency || updates.intervalMinutes || updates.timezone) {
      newUpdates.nextExecutionAt = EvaluationScheduler.calculateNextExecution({
        frequency: updates.frequency || existing.frequency,
        intervalMinutes: updates.intervalMinutes || existing.intervalMinutes,
        cronExpression: updates.cronExpression || existing.cronExpression,
        timezone: updates.timezone || existing.timezone,
        baseTime: new Date(),
      });
    }

    if (isDatabaseConnected()) {
      try {
        const doc = await ContinuousSchedule.findOneAndUpdate(
          { scheduleId },
          newUpdates,
          { returnDocument: 'after' }
        ).lean();
        this.emit('schedule_updated', doc);
        return doc;
      } catch (err) {
        console.warn('[EvaluationScheduler] DB update error:', err.message);
      }
    }

    const mem = this._memorySchedules.get(scheduleId);
    if (mem) {
      delete newUpdates.$push;
      Object.assign(mem, newUpdates);
      mem.auditLog = mem.auditLog || [];
      mem.auditLog.push(auditEntry);
      this.emit('schedule_updated', mem);
      return mem;
    }
    return { ...existing, ...updates };
  }

  /**
   * Pause or resume schedule
   */
  async setStatus(scheduleId, status, actor = 'system') {
    if (!['ACTIVE', 'PAUSED', 'DISABLED'].includes(status)) {
      throw new Error(`Invalid status "${status}". Allowed: ACTIVE, PAUSED, DISABLED`);
    }
    return await this.updateSchedule(scheduleId, { status }, actor);
  }

  /**
   * Delete schedule
   */
  async deleteSchedule(scheduleId, actor = 'system') {
    if (isDatabaseConnected()) {
      try {
        await ContinuousSchedule.findOneAndDelete({ scheduleId });
      } catch (err) {
        console.warn('[EvaluationScheduler] DB delete error:', err.message);
      }
    }
    this._memorySchedules.delete(scheduleId);
    this.emit('schedule_deleted', { scheduleId, actor });
    return { success: true, scheduleId };
  }

  /**
   * Get single schedule by ID
   */
  async getSchedule(scheduleId) {
    if (isDatabaseConnected()) {
      try {
        const doc = await ContinuousSchedule.findOne({ scheduleId }).lean();
        if (doc) return doc;
      } catch {}
    }
    return this._memorySchedules.get(scheduleId) || null;
  }

  /**
   * List schedules with filters and pagination
   */
  async listSchedules({
    agentId = null,
    status = null,
    owner = null,
    limit = 50,
    page = 1,
  } = {}) {
    const query = {};
    if (agentId) query.agentId = String(agentId);
    if (status) query.status = status;
    if (owner) query.owner = owner;

    const skip = (Number(page) - 1) * Number(limit);

    if (isDatabaseConnected()) {
      try {
        const [schedules, total] = await Promise.all([
          ContinuousSchedule.find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean(),
          ContinuousSchedule.countDocuments(query),
        ]);
        return { schedules, total, page: Number(page), limit: Number(limit) };
      } catch (err) {
        console.warn('[EvaluationScheduler] DB list error, using memory:', err.message);
      }
    }

    let arr = Array.from(this._memorySchedules.values());
    if (agentId) arr = arr.filter(s => s.agentId === String(agentId));
    if (status) arr = arr.filter(s => s.status === status);
    if (owner) arr = arr.filter(s => s.owner === owner);

    arr.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const paginated = arr.slice(skip, skip + Number(limit));
    return { schedules: paginated, total: arr.length, page: Number(page), limit: Number(limit) };
  }

  /**
   * Check which ACTIVE schedules are due and trigger them
   */
  async checkDueSchedules() {
    const now = new Date();
    let dueList = [];

    if (isDatabaseConnected()) {
      try {
        dueList = await ContinuousSchedule.find({
          status: 'ACTIVE',
          nextExecutionAt: { $lte: now },
        }).lean();
      } catch {}
    } else {
      dueList = Array.from(this._memorySchedules.values()).filter(
        s => s.status === 'ACTIVE' && s.nextExecutionAt && new Date(s.nextExecutionAt) <= now
      );
    }

    for (const schedule of dueList) {
      if (this.runningLocks.has(schedule.scheduleId)) {
        continue; // Already being triggered
      }

      this.runningLocks.add(schedule.scheduleId);
      this._triggerSchedule(schedule)
        .catch(err => {
          console.error(`[EvaluationScheduler] Trigger failed for ${schedule.scheduleId}:`, err.message);
        })
        .finally(() => {
          this.runningLocks.delete(schedule.scheduleId);
        });
    }
  }

  /**
   * Trigger an execution for a schedule
   */
  async _triggerSchedule(schedule) {
    const now = new Date();
    console.log(`[EvaluationScheduler] Triggering scheduled evaluation for "${schedule.name}" (${schedule.scheduleId})`);

    // 1. Calculate next execution
    const nextExecutionAt = schedule.frequency === 'ONCE'
      ? null
      : EvaluationScheduler.calculateNextExecution({
          frequency: schedule.frequency,
          intervalMinutes: schedule.intervalMinutes,
          cronExpression: schedule.cronExpression,
          timezone: schedule.timezone,
          baseTime: now,
        });

    const updateFields = {
      lastExecutedAt: now,
      nextExecutionAt,
      $inc: { executionCount: 1 },
      status: schedule.frequency === 'ONCE' ? 'COMPLETED' : schedule.status,
    };

    // 2. Enqueue Evaluation Job
    const correlationId = `corr_sched_${schedule.scheduleId}_${Date.now()}`;
    const job = await this.queue.enqueueJob({
      agentId: schedule.agentId,
      agentName: schedule.agentName,
      scheduleId: schedule.scheduleId,
      triggerType: 'SCHEDULED',
      triggerSource: `schedule:${schedule.scheduleId}`,
      priority: schedule.priority || 5,
      suiteId: schedule.suiteId || 'SUITE_CORE_RELIABILITY_V1',
      config: {
        regressionAnalysis: schedule.regressionAnalysis,
        notifications: schedule.notifications,
        scenarioConfig: schedule.scenarioConfig,
      },
      correlationId,
    });

    // 3. Update schedule record
    if (isDatabaseConnected()) {
      try {
        await ContinuousSchedule.findOneAndUpdate(
          { scheduleId: schedule.scheduleId },
          updateFields
        );
      } catch (err) {
        console.warn('[EvaluationScheduler] DB update schedule execution error:', err.message);
      }
    } else {
      const mem = this._memorySchedules.get(schedule.scheduleId);
      if (mem) {
        mem.lastExecutedAt = now;
        mem.nextExecutionAt = nextExecutionAt;
        mem.executionCount = (mem.executionCount || 0) + 1;
        if (schedule.frequency === 'ONCE') mem.status = 'COMPLETED';
      }
    }

    this.emit('schedule_triggered', { schedule, job });
    return job;
  }
}

export const defaultEvaluationScheduler = new EvaluationScheduler();
