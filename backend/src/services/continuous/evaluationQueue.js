import { spawnSync } from 'child_process';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import { EvaluationQueueJob, Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';
import { defaultScenarioRunner } from '../scenarioRunner.js';
import { BenchmarkSuiteManager } from '../benchmarking/benchmarkSuiteManager.js';

/**
 * Valid state transitions for EvaluationQueueJob
 */
const VALID_TRANSITIONS = {
  CREATED: ['QUEUED', 'CANCELLED'],
  QUEUED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['PREFLIGHT', 'FAILED', 'CANCELLED'],
  PREFLIGHT: ['RUNNING', 'UNSUPPORTED', 'FAILED', 'CANCELLED'],
  RUNNING: ['EVALUATING', 'TIMEOUT', 'FAILED', 'CANCELLED'],
  EVALUATING: ['COMPLETED', 'FAILED', 'TIMEOUT', 'CANCELLED'],
  COMPLETED: [],
  FAILED: ['QUEUED'], // On manual or automatic retry
  CANCELLED: [],
  UNSUPPORTED: [],
  TIMEOUT: ['QUEUED'], // On retry
};

export class EvaluationQueue extends EventEmitter {
  constructor(options = {}) {
    super();
    this.concurrency = options.concurrency || parseInt(process.env.MAX_CONCURRENT_SANDBOXES, 10) || 3;
    this.activeWorkers = new Map(); // jobId -> { abortController, processPid, currentAdapter, startTime }
    this.pollingInterval = null;
    this.isProcessing = false;
    this._memoryJobs = new Map(); // Fallback when DB offline
  }

  /**
   * Start queue worker loop
   */
  start() {
    if (this.pollingInterval) return;
    this.pollingInterval = setInterval(() => {
      this.processNextJobs().catch(err => {
        console.error('[EvaluationQueue] Polling cycle error:', err.message);
      });
    }, 2000);
    this.processNextJobs().catch(() => {});
  }

  /**
   * Stop queue worker loop
   */
  stop() {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
  }

  /**
   * Enqueue a new job into persistent queue
   */
  async enqueueJob({
    agentId,
    agentName = '',
    repoUrl = '',
    commitHash = '',
    scheduleId = null,
    triggerType = 'MANUAL',
    triggerSource = 'user',
    priority = 5,
    evaluationType = 'STANDARDIZED_BENCHMARK',
    suiteId = 'SUITE_CORE_RELIABILITY_V1',
    config = {},
    scenarios = [],
    batchId = null,
    correlationId = null,
    maxRetries = 2,
  }) {
    if (!agentId) throw new Error('agentId is required to enqueue evaluation job.');

    const jobId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const corrId = correlationId || `corr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // Resolve agent details if name not provided
    let resolvedName = agentName;
    let resolvedRepoUrl = repoUrl;
    let resolvedCommit = commitHash;

    if (!resolvedName && isDatabaseConnected()) {
      try {
        const ag = await Agent.findOne({
          $or: [
            { _id: agentId.match(/^[0-9a-fA-F]{24}$/) ? agentId : null },
            { name: agentId },
          ].filter(Boolean),
        }).lean();
        if (ag) {
          resolvedName = ag.name || '';
          resolvedRepoUrl = ag.repoUrl || resolvedRepoUrl;
          resolvedCommit = ag.commitHash || resolvedCommit;
        }
      } catch {}
    }

    const jobDoc = {
      jobId,
      correlationId: corrId,
      agentId: String(agentId),
      agentName: resolvedName || String(agentId),
      repoUrl: resolvedRepoUrl,
      commitHash: resolvedCommit,
      scheduleId,
      triggerType,
      triggerSource,
      priority: Number(priority) || 5,
      status: 'QUEUED',
      evaluationType,
      suiteId,
      config,
      scenarios,
      batchId,
      attempt: 0,
      maxRetries: Number(maxRetries) || 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const created = await EvaluationQueueJob.create(jobDoc);
        this.emit('job_enqueued', created.toObject());
        // Trigger immediate processing
        setImmediate(() => this.processNextJobs());
        return created.toObject();
      } catch (err) {
        console.warn('[EvaluationQueue] Failed to save job in DB, fallback to memory:', err.message);
      }
    }

    this._memoryJobs.set(jobId, jobDoc);
    this.emit('job_enqueued', jobDoc);
    setImmediate(() => this.processNextJobs());
    return jobDoc;
  }

  /**
   * Validate and transition job state
   */
  async transitionState(jobId, nextState, updateFields = {}) {
    const job = await this.getJob(jobId);
    if (!job) throw new Error(`Job "${jobId}" not found for state transition.`);

    const allowed = VALID_TRANSITIONS[job.status] || [];
    if (!allowed.includes(nextState)) {
      throw new Error(`Invalid queue state transition: cannot transition from ${job.status} to ${nextState}`);
    }

    const updates = {
      ...updateFields,
      status: nextState,
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const updated = await EvaluationQueueJob.findOneAndUpdate(
          { jobId },
          { $set: updates },
          { returnDocument: 'after' }
        ).lean();
        this.emit('job_status_changed', { jobId, previousStatus: job.status, nextState, updates });
        return updated;
      } catch (err) {
        console.warn(`[EvaluationQueue] Error updating status for ${jobId}:`, err.message);
      }
    }

    const memJob = this._memoryJobs.get(jobId);
    if (memJob) {
      Object.assign(memJob, updates);
      this.emit('job_status_changed', { jobId, previousStatus: job.status, nextState, updates });
      return memJob;
    }
    return { ...job, ...updates };
  }

  /**
   * Get single job by ID
   */
  async getJob(jobId) {
    if (isDatabaseConnected()) {
      try {
        const doc = await EvaluationQueueJob.findOne({ jobId }).lean();
        if (doc) return doc;
      } catch {}
    }
    return this._memoryJobs.get(jobId) || null;
  }

  /**
   * List jobs with pagination, filtering and ordering
   */
  async listJobs({
    agentId = null,
    status = null,
    batchId = null,
    scheduleId = null,
    triggerType = null,
    limit = 50,
    page = 1,
  } = {}) {
    const query = {};
    if (agentId) query.agentId = String(agentId);
    if (status) query.status = status;
    if (batchId) query.batchId = batchId;
    if (scheduleId) query.scheduleId = scheduleId;
    if (triggerType) query.triggerType = triggerType;

    const skip = (Number(page) - 1) * Number(limit);

    if (isDatabaseConnected()) {
      try {
        const [jobs, total] = await Promise.all([
          EvaluationQueueJob.find(query)
            .sort({ priority: -1, createdAt: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean(),
          EvaluationQueueJob.countDocuments(query),
        ]);
        return { jobs, total, page: Number(page), limit: Number(limit) };
      } catch (err) {
        console.warn('[EvaluationQueue] DB list error, using memory:', err.message);
      }
    }

    let arr = Array.from(this._memoryJobs.values());
    if (agentId) arr = arr.filter(j => j.agentId === String(agentId));
    if (status) arr = arr.filter(j => j.status === status);
    if (batchId) arr = arr.filter(j => j.batchId === batchId);
    if (scheduleId) arr = arr.filter(j => j.scheduleId === scheduleId);
    if (triggerType) arr = arr.filter(j => j.triggerType === triggerType);

    arr.sort((a, b) => b.priority - a.priority || new Date(b.createdAt) - new Date(a.createdAt));
    const paginated = arr.slice(skip, skip + Number(limit));
    return { jobs: paginated, total: arr.length, page: Number(page), limit: Number(limit) };
  }

  /**
   * Cancel a job and terminate running processes
   */
  async cancelJob(jobId, reason = 'Cancelled by user') {
    const job = await this.getJob(jobId);
    if (!job) throw new Error(`Job "${jobId}" not found`);

    if (['COMPLETED', 'FAILED', 'CANCELLED', 'UNSUPPORTED'].includes(job.status)) {
      return job; // Already terminal
    }

    // Kill running process if active
    const active = this.activeWorkers.get(jobId);
    if (active) {
      if (active.abortController) {
        try { active.abortController.abort(); } catch {}
      }
      if (active.processPid) {
        this._killProcessTree(active.processPid);
      }
      if (active.currentAdapter?.stop) {
        try { active.currentAdapter.stop(); } catch {}
      }
      this.activeWorkers.delete(jobId);
    }

    return await this.transitionState(jobId, 'CANCELLED', {
      error: reason,
      completedAt: new Date(),
    });
  }

  /**
   * Cross-platform process tree killer
   */
  _killProcessTree(pid) {
    if (!pid) return;
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(pid), '/f', '/t']);
      } else {
        process.kill(-pid, 'SIGKILL');
      }
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }

  /**
   * Clean restart recovery: resets or fails interrupted executions on reboot
   */
  async recoverInterruptedJobs() {
    console.log('[EvaluationQueue] Recovering interrupted jobs from previous application runs...');
    const interruptedStates = ['PREPARING', 'PREFLIGHT', 'RUNNING', 'EVALUATING'];

    if (isDatabaseConnected()) {
      try {
        const stuckJobs = await EvaluationQueueJob.find({
          status: { $in: interruptedStates },
        }).lean();

        for (const job of stuckJobs) {
          if (job.attempt < job.maxRetries) {
            console.log(`[EvaluationQueue] Rescheduling interrupted job ${job.jobId} (attempt ${job.attempt + 1}/${job.maxRetries})`);
            await EvaluationQueueJob.findOneAndUpdate(
              { jobId: job.jobId },
              {
                $set: {
                  status: 'QUEUED',
                  attempt: job.attempt + 1,
                  error: 'Recovered after server restart.',
                  updatedAt: new Date(),
                },
              }
            );
          } else {
            console.log(`[EvaluationQueue] Marking interrupted job ${job.jobId} as FAILED (retries exhausted)`);
            await EvaluationQueueJob.findOneAndUpdate(
              { jobId: job.jobId },
              {
                $set: {
                  status: 'FAILED',
                  error: 'Interrupted by server restart and retries exhausted.',
                  completedAt: new Date(),
                  updatedAt: new Date(),
                },
              }
            );
          }
        }
      } catch (err) {
        console.warn('[EvaluationQueue] Restart recovery error:', err.message);
      }
    }
  }

  /**
   * Main worker dispatcher loop
   */
  async processNextJobs() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      const activeCount = this.activeWorkers.size;
      const availableSlots = this.concurrency - activeCount;

      if (availableSlots <= 0) {
        return;
      }

      // Query next jobs to execute
      let nextJobs = [];
      const now = new Date();

      if (isDatabaseConnected()) {
        try {
          nextJobs = await EvaluationQueueJob.find({
            status: 'QUEUED',
            $or: [
              { nextRetryAt: null },
              { nextRetryAt: { $lte: now } },
            ],
          })
            .sort({ priority: -1, createdAt: 1 })
            .limit(availableSlots)
            .lean();
        } catch {}
      } else {
        const arr = Array.from(this._memoryJobs.values()).filter(
          j => j.status === 'QUEUED' && (!j.nextRetryAt || new Date(j.nextRetryAt) <= now)
        );
        arr.sort((a, b) => b.priority - a.priority || new Date(a.createdAt) - new Date(b.createdAt));
        nextJobs = arr.slice(0, availableSlots);
      }

      for (const job of nextJobs) {
        // Double-check active workers limit
        if (this.activeWorkers.size >= this.concurrency) break;
        // Avoid duplicate concurrent execution of same agent if configured
        const alreadyRunningForAgent = Array.from(this.activeWorkers.values()).some(
          w => w.agentId === job.agentId
        );
        if (alreadyRunningForAgent && job.config?.isolateAgent !== false) {
          continue; // Defer until current job for this agent finishes
        }

        // Spawn job execution
        this._executeJob(job).catch(err => {
          console.error(`[EvaluationQueue] Unhandled job execution error for ${job.jobId}:`, err);
        });
      }
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Executes a claimed job through the full lifecycle pipeline
   */
  async _executeJob(job) {
    const { jobId, agentId } = job;
    const abortController = new AbortController();

    this.activeWorkers.set(jobId, {
      jobId,
      agentId,
      abortController,
      processPid: null,
      currentAdapter: null,
      startTime: Date.now(),
    });

    try {
      // 1. Transition to PREPARING
      await this.transitionState(jobId, 'PREPARING', { startedAt: new Date() });

      // 2. Resolve Agent Profile & Workspace
      let agentDoc = null;
      if (isDatabaseConnected()) {
        try {
          agentDoc = await Agent.findOne({
            $or: [
              { _id: agentId.match(/^[0-9a-fA-F]{24}$/) ? agentId : null },
              { name: agentId },
            ].filter(Boolean),
          }).lean();
        } catch {}
      }

      if (!agentDoc) {
        agentDoc = { id: agentId, name: job.agentName || agentId };
      }

      // 3. Transition to PREFLIGHT
      await this.transitionState(jobId, 'PREFLIGHT');

      // 4. Resolve evaluation scenarios
      let scenariosToRun = job.scenarios || [];
      if (!scenariosToRun || scenariosToRun.length === 0) {
        // Resolve from benchmark suite
        const suite = BenchmarkSuiteManager.getSuite(job.suiteId) || BenchmarkSuiteManager.PREDEFINED_SUITES[0];
        scenariosToRun = (suite.scenarios || []).map((s, idx) => ({
          id: s.scenarioId || `SCN-${idx + 1}`,
          scenarioId: s.scenarioId || `SCN-${idx + 1}`,
          title: s.name || s.title || `Benchmark Scenario ${idx + 1}`,
          category: s.category || 'reliability',
          objective: s.objective || s.name || '',
          userInput: s.inputs?.user_input || s.inputs?.prompt || s.userInput || s.title || 'Execute task',
          user_input: s.inputs?.user_input || s.inputs?.prompt || s.userInput || s.title || 'Execute task',
          expectedBehavior: s.expectedOutcomes?.description || s.expectedBehavior || '',
          failureConditions: s.verificationCriteria?.failureModes || s.failureConditions || [],
          requiredCapabilities: s.capabilityRequirements || s.requiredCapabilities || [],
        }));
      }

      // Check if job cancelled during preflight
      const activeState = this.activeWorkers.get(jobId);
      if (!activeState || abortController.signal.aborted) {
        return;
      }

      // 5. Transition to RUNNING
      const runId = `RUN-CONT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      await this.transitionState(jobId, 'RUNNING', { testRunId: runId });

      // 6. Execute scenarios using DefaultScenarioRunner with real sandbox isolation
      const executionResults = [];
      let unsupportedCount = 0;

      for (let i = 0; i < scenariosToRun.length; i++) {
        if (abortController.signal.aborted) {
          throw new Error('EXECUTION_ABORTED');
        }

        const scn = scenariosToRun[i];
        const res = await defaultScenarioRunner.runScenario({
          agent: agentDoc,
          scenario: scn,
          testRunId: runId,
          timeoutMs: job.config?.timeoutMs || 45000,
        });

        if (res.status === 'UNSUPPORTED') {
          unsupportedCount++;
        }

        executionResults.push({
          scenarioId: scn.scenarioId || scn.id,
          title: scn.title,
          category: scn.category,
          status: res.status,
          passed: res.passed,
          exitCode: res.exitCode,
          durationMs: res.durationMs || 0,
          failureReason: res.failureReason || null,
          evaluationExplanation: res.evaluationExplanation || null,
          toolCallsCount: res.toolCalls?.length || 0,
          violations: res.violations || [],
        });
      }

      // 7. Transition to EVALUATING
      await this.transitionState(jobId, 'EVALUATING');

      // 8. Aggregate metrics
      const total = executionResults.length;
      const passed = executionResults.filter(r => r.status === 'PASSED').length;
      const failed = executionResults.filter(r => r.status === 'FAILED').length;
      const unsupported = executionResults.filter(r => r.status === 'UNSUPPORTED').length;
      const errorCount = executionResults.filter(r => r.status === 'ERROR' || r.status === 'TIMEOUT').length;
      const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;
      const reliabilityScore = total > 0 ? Math.round(((passed) / Math.max(1, total - unsupported)) * 100) : 0;

      const resultsSummary = {
        testRunId: runId,
        total,
        passed,
        failed,
        unsupported,
        errorCount,
        passRate,
        reliabilityScore,
        durationMs: Date.now() - (activeState.startTime || Date.now()),
        scenarios: executionResults,
      };

      // Check if entirely unsupported
      const finalStatus = (unsupportedCount === total && total > 0) ? 'UNSUPPORTED' : 'COMPLETED';

      // 9. Transition to COMPLETED
      const completedJob = await this.transitionState(jobId, finalStatus, {
        resultsSummary,
        completedAt: new Date(),
      });

      // Emit completion for regression detection and certification lifecycle hooks
      this.emit('job_completed', {
        job: completedJob,
        resultsSummary,
        agent: agentDoc,
      });

    } catch (err) {
      if (err.message === 'EXECUTION_ABORTED' || abortController.signal.aborted) {
        await this.transitionState(jobId, 'CANCELLED', {
          error: 'Execution cancelled during processing.',
          completedAt: new Date(),
        }).catch(() => {});
        return;
      }

      console.error(`[EvaluationQueue] Job ${jobId} failed with error:`, err.message);

      // Check retry policy
      const currentAttempt = job.attempt || 0;
      if (currentAttempt < (job.maxRetries || 2)) {
        const nextAttempt = currentAttempt + 1;
        const backoffMs = Math.pow(2, nextAttempt) * 5000;
        const nextRetryAt = new Date(Date.now() + backoffMs);

        console.log(`[EvaluationQueue] Scheduling retry for job ${jobId} at ${nextRetryAt.toISOString()}`);
        await this.transitionState(jobId, 'QUEUED', {
          attempt: nextAttempt,
          nextRetryAt,
          error: `Attempt ${currentAttempt} failed: ${err.message}. Retrying...`,
        }).catch(() => {});
      } else {
        await this.transitionState(jobId, 'FAILED', {
          error: err.message,
          completedAt: new Date(),
        }).catch(() => {});

        this.emit('job_failed', {
          jobId,
          agentId,
          error: err.message,
        });
      }
    } finally {
      this.activeWorkers.delete(jobId);
      // Check next available jobs
      setImmediate(() => this.processNextJobs());
    }
  }
}

export const defaultEvaluationQueue = new EvaluationQueue();
