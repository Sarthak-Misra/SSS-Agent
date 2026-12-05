import crypto from 'crypto';
import { EventEmitter } from 'events';
import { defaultEvaluationQueue } from './evaluationQueue.js';
import { defaultEvaluationScheduler } from './evaluationScheduler.js';
import { Agent } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class EvaluationTriggerService extends EventEmitter {
  constructor(queue = defaultEvaluationQueue, scheduler = defaultEvaluationScheduler) {
    super();
    this.queue = queue;
    this.scheduler = scheduler;
    this.followupHistory = new Map(); // regressionId -> followupCount (prevents recursion loops)
  }

  /**
   * Manual Trigger: User launches an immediate evaluation
   */
  async triggerManual({
    agentId,
    suiteId = 'SUITE_CORE_RELIABILITY_V1',
    priority = 8,
    config = {},
    scenarios = [],
    userId = 'user',
  }) {
    if (!agentId) throw new Error('agentId is required for manual trigger.');

    const correlationId = `corr_man_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const job = await this.queue.enqueueJob({
      agentId,
      triggerType: 'MANUAL',
      triggerSource: userId,
      priority: Number(priority) || 8,
      suiteId,
      config,
      scenarios,
      correlationId,
    });

    this.emit('trigger_fired', {
      type: 'MANUAL',
      correlationId,
      agentId,
      jobId: job.jobId,
      triggeredBy: userId,
      timestamp: new Date(),
    });

    return job;
  }

  /**
   * Repository Change Trigger: Monitored repository commits/pushes
   */
  async triggerRepoChange({
    agentId,
    commitHash,
    commitMessage = '',
    branch = 'main',
    repoUrl = '',
  }) {
    if (!agentId) throw new Error('agentId is required for repo change trigger.');
    if (!commitHash) throw new Error('commitHash is required for repo change trigger.');

    // Check if commit is genuinely new for this agent
    let isNewCommit = true;
    if (isDatabaseConnected()) {
      try {
        const ag = await Agent.findOne({
          $or: [
            { _id: agentId.match(/^[0-9a-fA-F]{24}$/) ? agentId : null },
            { name: agentId },
          ].filter(Boolean),
        }).lean();

        if (ag && ag.commitHash === commitHash) {
          isNewCommit = false; // Same commit already evaluated
        } else if (ag) {
          // Update agent's latest commit
          await Agent.updateOne(
            { _id: ag._id },
            { $set: { commitHash, commitMessage, branch, updatedAt: new Date() } }
          );
        }
      } catch {}
    }

    if (!isNewCommit) {
      console.log(`[EvaluationTrigger] Commit ${commitHash} already processed for agent ${agentId}. Skipping trigger.`);
      return { skipped: true, reason: 'COMMIT_ALREADY_EVALUATED' };
    }

    const correlationId = `corr_repo_${commitHash.substring(0, 8)}_${Date.now()}`;
    const job = await this.queue.enqueueJob({
      agentId,
      commitHash,
      repoUrl,
      triggerType: 'REPO_CHANGE',
      triggerSource: `git:${branch}:${commitHash.substring(0, 7)}`,
      priority: 7,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      config: { commitMessage, branch },
      correlationId,
    });

    this.emit('trigger_fired', {
      type: 'REPO_CHANGE',
      correlationId,
      agentId,
      jobId: job.jobId,
      commitHash,
      timestamp: new Date(),
    });

    return job;
  }

  /**
   * Certification Trigger: Certification policy requires re-evaluation or renewal
   */
  async triggerCertificationCheck({
    agentId,
    programId,
    certificationId = null,
    reason = 'Policy re-evaluation',
  }) {
    if (!agentId) throw new Error('agentId is required for certification trigger.');

    const correlationId = `corr_cert_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const job = await this.queue.enqueueJob({
      agentId,
      triggerType: 'CERTIFICATION',
      triggerSource: `cert:${programId || 'program'}`,
      priority: 9,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      config: { certificationId, programId, reason },
      correlationId,
    });

    this.emit('trigger_fired', {
      type: 'CERTIFICATION',
      correlationId,
      agentId,
      jobId: job.jobId,
      certificationId,
      programId,
      timestamp: new Date(),
    });

    return job;
  }

  /**
   * Regression Follow-up Trigger: Automatically verify suspected regressions
   * Recursion guard: Max 1 automated followup per regression to avoid infinite evaluation loops
   */
  async triggerRegressionFollowup({
    agentId,
    regressionId,
    scenarios = [],
    severity = 'HIGH',
  }) {
    if (!agentId || !regressionId) throw new Error('agentId and regressionId are required.');

    const currentCount = this.followupHistory.get(regressionId) || 0;
    if (currentCount >= 1) {
      console.warn(`[EvaluationTrigger] Infinite loop protection: regression ${regressionId} already had follow-up validation.`);
      return { skipped: true, reason: 'MAX_FOLLOWUP_LIMIT_REACHED' };
    }

    this.followupHistory.set(regressionId, currentCount + 1);

    const correlationId = `corr_reg_${regressionId}_${Date.now()}`;
    const job = await this.queue.enqueueJob({
      agentId,
      triggerType: 'REGRESSION_FOLLOWUP',
      triggerSource: `regression:${regressionId}`,
      priority: severity === 'CRITICAL' ? 10 : 6,
      scenarios,
      config: { regressionId, severity },
      correlationId,
    });

    this.emit('trigger_fired', {
      type: 'REGRESSION_FOLLOWUP',
      correlationId,
      agentId,
      jobId: job.jobId,
      regressionId,
      timestamp: new Date(),
    });

    return job;
  }
}

export const defaultEvaluationTriggerService = new EvaluationTriggerService();
