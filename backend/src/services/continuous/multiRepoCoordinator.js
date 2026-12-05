import crypto from 'crypto';
import { EventEmitter } from 'events';
import { MultiRepoBatch, EvaluationQueueJob, Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';
import { defaultEvaluationQueue } from './evaluationQueue.js';

export class MultiRepoCoordinator extends EventEmitter {
  constructor(queue = defaultEvaluationQueue) {
    super();
    this.queue = queue;
    this._memoryBatches = new Map();

    // Listen to queue job events to update batch summaries reactively
    this.queue.on('job_completed', ({ job }) => {
      if (job.batchId) this._handleJobFinished(job.batchId, job);
    });

    this.queue.on('job_failed', ({ jobId }) => {
      this._findAndHandleJobFailed(jobId);
    });
  }

  /**
   * Create and launch a multi-repository evaluation batch
   */
  async createBatch({
    title,
    suiteId = 'SUITE_CORE_RELIABILITY_V1',
    participatingAgentIds = [],
    config = {},
  }) {
    if (!title || !title.trim()) throw new Error('Batch title is required.');
    if (!Array.isArray(participatingAgentIds) || participatingAgentIds.length === 0) {
      throw new Error('At least one repository/agent must be selected for multi-repo evaluation.');
    }

    const batchId = `batch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const jobIds = [];
    const repositoryInitialResults = [];

    // Enqueue an independent job for each repository
    for (const agentId of participatingAgentIds) {
      // Resolve agent metadata
      let agentName = String(agentId);
      let repoUrl = '';
      if (isDatabaseConnected()) {
        try {
          const ag = await Agent.findOne({
            $or: [
              { _id: agentId.match(/^[0-9a-fA-F]{24}$/) ? agentId : null },
              { name: agentId },
            ].filter(Boolean),
          }).lean();
          if (ag) {
            agentName = ag.name || agentName;
            repoUrl = ag.repoUrl || repoUrl;
          }
        } catch {}
      }

      const job = await this.queue.enqueueJob({
        agentId: String(agentId),
        agentName,
        repoUrl,
        suiteId,
        batchId,
        triggerType: 'BATCH',
        triggerSource: `batch:${batchId}`,
        priority: config.priority || 6,
        config: { ...config, isolateAgent: true },
      });

      jobIds.push(job.jobId);
      repositoryInitialResults.push({
        agentId: String(agentId),
        agentName,
        repoUrl,
        jobId: job.jobId,
        status: 'QUEUED',
        reliabilityScore: 0,
        passRate: 0,
        totalScenarios: 0,
        passedScenarios: 0,
        failedScenarios: 0,
        unsupportedScenarios: 0,
        durationMs: 0,
        error: null,
      });
    }

    const batchDoc = {
      batchId,
      title: title.trim(),
      suiteId,
      participatingAgentIds: participatingAgentIds.map(String),
      jobIds,
      status: 'RUNNING',
      summary: {
        totalRepos: participatingAgentIds.length,
        completedRepos: 0,
        passedRepos: 0,
        failedRepos: 0,
        unsupportedRepos: 0,
      },
      repositoryResults: repositoryInitialResults,
      startedAt: new Date(),
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const created = await MultiRepoBatch.create(batchDoc);
        this.emit('batch_created', created.toObject());
        return created.toObject();
      } catch (err) {
        console.warn('[MultiRepoCoordinator] DB create error:', err.message);
      }
    }

    this._memoryBatches.set(batchId, batchDoc);
    this.emit('batch_created', batchDoc);
    return batchDoc;
  }

  /**
   * Get batch details with latest repository-level execution states
   */
  async getBatch(batchId) {
    let batch = null;
    if (isDatabaseConnected()) {
      try {
        batch = await MultiRepoBatch.findOne({ batchId }).lean();
      } catch {}
    }
    if (!batch) {
      batch = this._memoryBatches.get(batchId) || null;
    }
    if (!batch) return null;

    // Refresh live status of individual jobs
    const jobs = await this.queue.listJobs({ batchId, limit: 100 });
    const jobMap = new Map((jobs.jobs || []).map(j => [j.jobId, j]));

    const updatedRepoResults = (batch.repositoryResults || []).map(r => {
      const liveJob = jobMap.get(r.jobId);
      if (!liveJob) return r;

      const summary = liveJob.resultsSummary || {};
      return {
        ...r,
        status: liveJob.status,
        reliabilityScore: summary.reliabilityScore ?? r.reliabilityScore,
        passRate: summary.passRate ?? r.passRate,
        totalScenarios: summary.total ?? r.totalScenarios,
        passedScenarios: summary.passed ?? r.passedScenarios,
        failedScenarios: summary.failed ?? r.failedScenarios,
        unsupportedScenarios: summary.unsupported ?? r.unsupportedScenarios,
        durationMs: summary.durationMs ?? r.durationMs,
        error: liveJob.error || r.error,
      };
    });

    const completed = updatedRepoResults.filter(r => ['COMPLETED', 'FAILED', 'UNSUPPORTED', 'CANCELLED'].includes(r.status));
    const passed = updatedRepoResults.filter(r => r.status === 'COMPLETED' && (r.reliabilityScore >= 70));
    const failed = updatedRepoResults.filter(r => r.status === 'FAILED');
    const unsupported = updatedRepoResults.filter(r => r.status === 'UNSUPPORTED');

    const total = updatedRepoResults.length;
    let batchStatus = batch.status;
    if (completed.length === total && total > 0) {
      if (failed.length === 0) {
        batchStatus = 'COMPLETED';
      } else if (failed.length === total) {
        batchStatus = 'FAILED';
      } else {
        batchStatus = 'PARTIALLY_FAILED';
      }
    }

    return {
      ...batch,
      status: batchStatus,
      summary: {
        totalRepos: total,
        completedRepos: completed.length,
        passedRepos: passed.length,
        failedRepos: failed.length,
        unsupportedRepos: unsupported.length,
      },
      repositoryResults: updatedRepoResults,
    };
  }

  /**
   * Cancel entire batch
   */
  async cancelBatch(batchId, reason = 'Batch cancelled by user') {
    const batch = await this.getBatch(batchId);
    if (!batch) throw new Error(`Batch "${batchId}" not found`);

    // Cancel all underlying jobs
    for (const jId of batch.jobIds || []) {
      await this.queue.cancelJob(jId, reason).catch(() => {});
    }

    const updates = {
      status: 'CANCELLED',
      completedAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        await MultiRepoBatch.findOneAndUpdate({ batchId }, { $set: updates });
      } catch {}
    }

    const mem = this._memoryBatches.get(batchId);
    if (mem) Object.assign(mem, updates);

    this.emit('batch_cancelled', { batchId, reason });
    return await this.getBatch(batchId);
  }

  /**
   * List batches with pagination
   */
  async listBatches({ limit = 20, page = 1 } = {}) {
    const skip = (Number(page) - 1) * Number(limit);

    if (isDatabaseConnected()) {
      try {
        const [batches, total] = await Promise.all([
          MultiRepoBatch.find({})
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean(),
          MultiRepoBatch.countDocuments({}),
        ]);
        return { batches, total, page: Number(page), limit: Number(limit) };
      } catch (err) {
        console.warn('[MultiRepoCoordinator] DB list error, using memory:', err.message);
      }
    }

    const arr = Array.from(this._memoryBatches.values());
    arr.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return {
      batches: arr.slice(skip, skip + Number(limit)),
      total: arr.length,
      page: Number(page),
      limit: Number(limit),
    };
  }

  /**
   * Update batch when an individual job completes
   */
  async _handleJobFinished(batchId, job) {
    try {
      const refreshed = await this.getBatch(batchId);
      if (!refreshed) return;

      const updates = {
        summary: refreshed.summary,
        repositoryResults: refreshed.repositoryResults,
        status: refreshed.status,
        updatedAt: new Date(),
      };
      if (refreshed.status === 'COMPLETED' || refreshed.status === 'PARTIALLY_FAILED' || refreshed.status === 'FAILED') {
        updates.completedAt = new Date();
      }

      if (isDatabaseConnected()) {
        await MultiRepoBatch.findOneAndUpdate({ batchId }, { $set: updates });
      }
      this.emit('batch_updated', { batchId, summary: refreshed.summary, status: refreshed.status });
    } catch (e) {
      console.warn(`[MultiRepoCoordinator] Error handling job finish for batch ${batchId}:`, e.message);
    }
  }

  async _findAndHandleJobFailed(jobId) {
    const job = await this.queue.getJob(jobId);
    if (job?.batchId) {
      await this._handleJobFinished(job.batchId, job);
    }
  }
}

export const defaultMultiRepoCoordinator = new MultiRepoCoordinator();
