import { defaultEvaluationQueue, EvaluationQueue } from './evaluationQueue.js';
import { defaultEvaluationScheduler, EvaluationScheduler } from './evaluationScheduler.js';
import { defaultEvaluationTriggerService, EvaluationTriggerService } from './evaluationTriggerService.js';
import { defaultMultiRepoCoordinator, MultiRepoCoordinator } from './multiRepoCoordinator.js';
import { defaultRegressionIntelligenceService, RegressionIntelligenceService } from './regressionIntelligenceService.js';
import { HistoryService } from './historyService.js';
import { CrossRepoBenchmarkService } from './crossRepoBenchmarkService.js';
import { CertificationLifecycleHook } from './certificationLifecycleHook.js';
import { ContinuousAnalyticsService } from './continuousAnalyticsService.js';

// Wire automatic post-evaluation lifecycle hooks
defaultEvaluationQueue.on('job_completed', async ({ job, resultsSummary, agent }) => {
  console.log(`[ContinuousEngine] Job ${job.jobId} completed for ${job.agentName || job.agentId}. Triggering post-eval analysis...`);

  // 1. Regression Intelligence Analysis
  try {
    const regResult = await defaultRegressionIntelligenceService.analyzeRegression({
      agentId: job.agentId,
      agentName: job.agentName,
      currentEvaluationId: job.jobId,
      currentResults: resultsSummary,
      suiteId: job.suiteId,
      currentCommit: job.commitHash,
    });
    console.log(`[ContinuousEngine] Regression classification for ${job.jobId}: ${regResult.classification}`);

    // If critical regression and followup enabled, trigger one follow-up verification
    if (regResult.classification === 'CRITICAL_REGRESSION' && job.config?.autoVerifyRegression !== false) {
      defaultEvaluationTriggerService.triggerRegressionFollowup({
        agentId: job.agentId,
        regressionId: regResult.regressionId,
        scenarios: regResult.failedScenarios,
        severity: 'CRITICAL',
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[ContinuousEngine] Error in post-eval regression analysis:', err.message);
  }

  // 2. Certification Policy Re-evaluation Hook
  try {
    await CertificationLifecycleHook.handleEvaluationCompleted({
      job,
      resultsSummary,
      agent,
    });
  } catch (err) {
    console.warn('[ContinuousEngine] Error in post-eval certification check:', err.message);
  }
});

// Initialize continuous background processing
export function initContinuousEvaluationSystem() {
  console.log('[ContinuousEngine] Initializing Stage 12 Continuous Evaluation Engine...');
  defaultEvaluationQueue.recoverInterruptedJobs().catch(() => {});
  defaultEvaluationQueue.start();
  defaultEvaluationScheduler.start();
}

export {
  defaultEvaluationQueue,
  EvaluationQueue,
  defaultEvaluationScheduler,
  EvaluationScheduler,
  defaultEvaluationTriggerService,
  EvaluationTriggerService,
  defaultMultiRepoCoordinator,
  MultiRepoCoordinator,
  defaultRegressionIntelligenceService,
  RegressionIntelligenceService,
  HistoryService,
  CrossRepoBenchmarkService,
  CertificationLifecycleHook,
  ContinuousAnalyticsService,
};
