import assert from 'assert';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve('backend/.env') });

import { connectDB } from '../config/db.js';
import {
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
} from '../services/continuous/index.js';

import {
  ContinuousSchedule,
  EvaluationQueueJob,
  MultiRepoBatch,
  RegressionIntelligenceRecord,
  AgentCertification,
  Agent,
} from '../models/schema.js';

console.log('════════════════════════════════════════════════════════════════');
console.log(' STAGE 12: CONTINUOUS EVALUATION & PLATFORM EXPANSION TESTS    ');
console.log('════════════════════════════════════════════════════════════════\n');

let passedTests = 0;
let failedTests = 0;
const testResults = [];

async function test(name, fn) {
  const startTime = Date.now();
  try {
    await fn();
    const duration = Date.now() - startTime;
    console.log(`  ✓ ${name} (${duration}ms)`);
    passedTests++;
    testResults.push({ name, status: 'PASSED', duration, error: null });
  } catch (err) {
    const duration = Date.now() - startTime;
    console.error(`  ✗ ${name} (${duration}ms)`);
    console.error(`    ${err.message}`);
    failedTests++;
    testResults.push({ name, status: 'FAILED', duration, error: err.message });
  }
}

async function runStage12TestSuite() {
  await connectDB();

  // Find or use sample agents
  const agents = await Agent.find({}).limit(3).lean();
  const testAgent1 = agents[0] ? (agents[0]._id ? String(agents[0]._id) : agents[0].name) : 's2health';
  const testAgent2 = agents[1] ? (agents[1]._id ? String(agents[1]._id) : agents[1].name) : 'fintrack';
  const testAgent3 = agents[2] ? (agents[2]._id ? String(agents[2]._id) : agents[2].name) : 'open-agent-email';

  console.log(`[Test Suite] Active Agents: [${testAgent1}, ${testAgent2}, ${testAgent3}]`);

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE A: CONTINUOUS EVALUATION SCHEDULER TESTS
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite A] Testing Continuous Evaluation Scheduler...');

  let testSchedule = null;

  await test('A1: Schedule creation with daily frequency and nextExecutionAt calculation', async () => {
    testSchedule = await defaultEvaluationScheduler.createSchedule({
      name: 'Automated Daily Health Evaluation',
      agentId: testAgent1,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      frequency: 'DAILY',
      intervalMinutes: 1440,
      priority: 6,
      regressionAnalysis: true,
      owner: 'test_admin',
    });

    assert.ok(testSchedule.scheduleId, 'scheduleId must be generated');
    assert.strictEqual(testSchedule.status, 'ACTIVE');
    assert.strictEqual(testSchedule.frequency, 'DAILY');
    assert.ok(testSchedule.nextExecutionAt, 'nextExecutionAt must be populated');
    const diffHours = (new Date(testSchedule.nextExecutionAt) - new Date()) / (1000 * 60 * 60);
    assert.ok(diffHours > 23 && diffHours <= 24.1, `Expected ~24h ahead, got ${diffHours}`);
  });

  await test('A2: Schedule interval calculation for INTERVAL and WEEKLY modes', () => {
    const nextInterval = EvaluationScheduler.calculateNextExecution({
      frequency: 'INTERVAL',
      intervalMinutes: 30,
      baseTime: new Date('2026-11-30T12:00:00Z'),
    });
    assert.strictEqual(nextInterval.toISOString(), '2026-11-30T12:30:00.000Z');

    const nextWeekly = EvaluationScheduler.calculateNextExecution({
      frequency: 'WEEKLY',
      baseTime: new Date('2026-11-30T12:00:00Z'),
    });
    assert.strictEqual(nextWeekly.toISOString(), '2026-12-07T12:00:00.000Z');

    const onceExec = EvaluationScheduler.calculateNextExecution({ frequency: 'ONCE' });
    assert.strictEqual(onceExec, null, 'One-time schedules do not recurringly schedule next run');
  });

  await test('A3: Schedule pause and resume state transitions', async () => {
    const paused = await defaultEvaluationScheduler.setStatus(testSchedule.scheduleId, 'PAUSED', 'tester');
    assert.strictEqual(paused.status, 'PAUSED');

    const resumed = await defaultEvaluationScheduler.setStatus(testSchedule.scheduleId, 'ACTIVE', 'tester');
    assert.strictEqual(resumed.status, 'ACTIVE');
  });

  await test('A4: Schedule editing and audit trail persistence', async () => {
    const updated = await defaultEvaluationScheduler.updateSchedule(
      testSchedule.scheduleId,
      { priority: 8, intervalMinutes: 120 },
      'auditor'
    );
    assert.strictEqual(updated.priority, 8);
    assert.strictEqual(updated.intervalMinutes, 120);
    assert.ok(updated.auditLog.length >= 2, 'Audit log should record updates');
  });

  await test('A5: Immediate manual trigger of schedule updates lastExecutedAt and enqueues job', async () => {
    const job = await defaultEvaluationScheduler._triggerSchedule(testSchedule);
    assert.ok(job.jobId, 'Should enqueue job');
    assert.strictEqual(job.triggerType, 'SCHEDULED');
    assert.strictEqual(job.scheduleId, testSchedule.scheduleId);

    const refreshed = await defaultEvaluationScheduler.getSchedule(testSchedule.scheduleId);
    assert.ok(refreshed.lastExecutedAt, 'lastExecutedAt must be updated');
    assert.ok(refreshed.executionCount >= 1, 'executionCount must increment');
  });

  await test('A6: Schedule deletion cleans up persisted record', async () => {
    await defaultEvaluationScheduler.deleteSchedule(testSchedule.scheduleId, 'tester');
    const deleted = await defaultEvaluationScheduler.getSchedule(testSchedule.scheduleId);
    assert.strictEqual(deleted, null, 'Deleted schedule should not be found');
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE B: PERSISTENT QUEUE & CONCURRENCY MANAGEMENT TESTS
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite B] Testing Evaluation Queue & Concurrency...');

  let testJob = null;

  await test('B1: Enqueue persistent job with correlation ID and initial QUEUED state', async () => {
    testJob = await defaultEvaluationQueue.enqueueJob({
      agentId: testAgent1,
      triggerType: 'MANUAL',
      priority: 9,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      maxRetries: 2,
    });

    assert.ok(testJob.jobId, 'jobId must exist');
    assert.ok(testJob.correlationId, 'correlationId must exist');
    assert.strictEqual(testJob.status, 'QUEUED');
    assert.strictEqual(testJob.priority, 9);
  });

  await test('B2: State machine enforces valid transitions and rejects invalid jumps', async () => {
    // Valid: QUEUED -> PREPARING
    const preparing = await defaultEvaluationQueue.transitionState(testJob.jobId, 'PREPARING');
    assert.strictEqual(preparing.status, 'PREPARING');

    // Valid: PREPARING -> PREFLIGHT
    const preflight = await defaultEvaluationQueue.transitionState(testJob.jobId, 'PREFLIGHT');
    assert.strictEqual(preflight.status, 'PREFLIGHT');

    // Invalid: PREFLIGHT -> COMPLETED (must go through RUNNING -> EVALUATING)
    let threw = false;
    try {
      await defaultEvaluationQueue.transitionState(testJob.jobId, 'COMPLETED');
    } catch {
      threw = true;
    }
    assert.ok(threw, 'Should reject illegal transition jump PREFLIGHT -> COMPLETED');

    // Valid: Cancel from non-terminal state
    const cancelled = await defaultEvaluationQueue.cancelJob(testJob.jobId, 'Test cancellation');
    assert.strictEqual(cancelled.status, 'CANCELLED');
  });

  await test('B3: Priority ordering drains highest priority jobs first', async () => {
    // Test queue sorting comparator and priority query
    const isolatedQueue = new EvaluationQueue();
    // Do not start worker loop on isolated queue to test pure priority ordering without race
    const lowJob = await isolatedQueue.enqueueJob({ agentId: 'test_low', priority: 1 });
    const highJob = await isolatedQueue.enqueueJob({ agentId: 'test_high', priority: 10 });
    const medJob = await isolatedQueue.enqueueJob({ agentId: 'test_med', priority: 5 });

    const queueList = await isolatedQueue.listJobs({ limit: 200 });
    const targetJobs = (queueList.jobs || []).filter(j =>
      [lowJob.jobId, highJob.jobId, medJob.jobId].includes(j.jobId)
    );

    assert.strictEqual(targetJobs.length, 3, 'All 3 jobs must be present in queue');
    assert.strictEqual(targetJobs[0].jobId, highJob.jobId, 'Priority 10 job must be first');
    assert.strictEqual(targetJobs[1].jobId, medJob.jobId, 'Priority 5 job must be second');
    assert.strictEqual(targetJobs[2].jobId, lowJob.jobId, 'Priority 1 job must be third');

    // Clean up
    await isolatedQueue.cancelJob(lowJob.jobId).catch(() => {});
    await isolatedQueue.cancelJob(highJob.jobId).catch(() => {});
    await isolatedQueue.cancelJob(medJob.jobId).catch(() => {});
  });

  await test('B4: Restart recovery restores interrupted in-flight jobs', async () => {
    const interruptedJob = await defaultEvaluationQueue.enqueueJob({
      agentId: testAgent1,
      priority: 5,
      maxRetries: 2,
    });
    // Manually force to RUNNING state as if server crashed mid-execution
    await EvaluationQueueJob.findOneAndUpdate(
      { jobId: interruptedJob.jobId },
      { $set: { status: 'RUNNING', attempt: 0 } }
    );

    await defaultEvaluationQueue.recoverInterruptedJobs();

    const recovered = await defaultEvaluationQueue.getJob(interruptedJob.jobId);
    assert.strictEqual(recovered.status, 'QUEUED', 'Interrupted job must be recovered back to QUEUED');
    assert.strictEqual(recovered.attempt, 1, 'Attempt must increment');

    await defaultEvaluationQueue.cancelJob(interruptedJob.jobId).catch(() => {});
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE C: AUTOMATED TRIGGERS & INFINITE LOOP PROTECTION
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite C] Testing Automated Evaluation Triggers...');

  await test('C1: Manual trigger launches evaluation with user attribution', async () => {
    const job = await defaultEvaluationTriggerService.triggerManual({
      agentId: testAgent1,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      userId: 'qa_engineer@enterprise.com',
    });
    assert.strictEqual(job.triggerType, 'MANUAL');
    assert.strictEqual(job.triggerSource, 'qa_engineer@enterprise.com');
    await defaultEvaluationQueue.cancelJob(job.jobId).catch(() => {});
  });

  await test('C2: Repository Change Trigger handles new commits and prevents duplicates', async () => {
    const newCommit = `a1b2c3d4e5f6${Date.now()}`;
    const result1 = await defaultEvaluationTriggerService.triggerRepoChange({
      agentId: testAgent1,
      commitHash: newCommit,
      commitMessage: 'fix: patch edge case validation',
      branch: 'main',
    });
    assert.ok(result1.jobId, 'First commit trigger should enqueue job');
    assert.strictEqual(result1.triggerType, 'REPO_CHANGE');

    // Immediate duplicate trigger with exact same commit hash
    const result2 = await defaultEvaluationTriggerService.triggerRepoChange({
      agentId: testAgent1,
      commitHash: newCommit,
      branch: 'main',
    });
    assert.strictEqual(result2.skipped, true, 'Duplicate commit trigger must be skipped');
    assert.strictEqual(result2.reason, 'COMMIT_ALREADY_EVALUATED');

    await defaultEvaluationQueue.cancelJob(result1.jobId).catch(() => {});
  });

  await test('C3: Regression Follow-up trigger enforces recursion guard (max 1 auto follow-up)', async () => {
    const regId = `reg_test_${Date.now()}`;
    const follow1 = await defaultEvaluationTriggerService.triggerRegressionFollowup({
      agentId: testAgent1,
      regressionId: regId,
      severity: 'CRITICAL',
    });
    assert.ok(follow1.jobId, 'First regression follow-up should enqueue');
    assert.strictEqual(follow1.triggerType, 'REGRESSION_FOLLOWUP');

    // Second follow-up for same regression must be blocked to prevent infinite loops
    const follow2 = await defaultEvaluationTriggerService.triggerRegressionFollowup({
      agentId: testAgent1,
      regressionId: regId,
      severity: 'CRITICAL',
    });
    assert.strictEqual(follow2.skipped, true, 'Second follow-up must be blocked to prevent loops');
    assert.strictEqual(follow2.reason, 'MAX_FOLLOWUP_LIMIT_REACHED');

    await defaultEvaluationQueue.cancelJob(follow1.jobId).catch(() => {});
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE D: MULTI-REPOSITORY BATCH EVALUATION
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite D] Testing Multi-Repository Batch Coordinator...');

  let testBatch = null;

  await test('D1: Multi-repository batch creation with independent per-repository jobs', async () => {
    testBatch = await defaultMultiRepoCoordinator.createBatch({
      title: 'Universal Multi-Repo Reliability Benchmark',
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      participatingAgentIds: [testAgent1, testAgent2],
    });

    assert.ok(testBatch.batchId, 'batchId must exist');
    assert.strictEqual(testBatch.participatingAgentIds.length, 2);
    assert.strictEqual(testBatch.jobIds.length, 2);
    assert.strictEqual(testBatch.repositoryResults.length, 2);
    assert.strictEqual(testBatch.status, 'RUNNING');
  });

  await test('D2: Failure isolation: failure in repo A does not fail or invalidate repo B', async () => {
    // Test batch state resolution with failure isolation
    const isolatedBatch = {
      batchId: `batch_iso_${Date.now()}`,
      title: 'Failure Isolation Verification',
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      status: 'RUNNING',
      jobIds: ['job_pass_1', 'job_fail_1'],
      repositoryResults: [
        { jobId: 'job_pass_1', agentId: 'agent_healthy', agentName: 'Healthy Agent', status: 'COMPLETED', reliabilityScore: 95 },
        { jobId: 'job_fail_1', agentId: 'agent_broken', agentName: 'Failing Agent', status: 'FAILED', reliabilityScore: 0, error: 'Runtime syntax error' },
      ],
    };

    defaultMultiRepoCoordinator._memoryBatches.set(isolatedBatch.batchId, isolatedBatch);

    // Mock queue getJob for these two mock jobs
    const origGetJob = defaultEvaluationQueue.getJob;
    defaultEvaluationQueue.getJob = async (id) => {
      if (id === 'job_pass_1') {
        return { jobId: 'job_pass_1', status: 'COMPLETED', resultsSummary: { reliabilityScore: 95, passRate: 95, total: 10, passed: 10, failed: 0 } };
      }
      if (id === 'job_fail_1') {
        return { jobId: 'job_fail_1', status: 'FAILED', error: 'Runtime syntax error', resultsSummary: { reliabilityScore: 0, passRate: 0, total: 10, passed: 0, failed: 10 } };
      }
      return origGetJob.call(defaultEvaluationQueue, id);
    };

    const origListJobs = defaultEvaluationQueue.listJobs;
    defaultEvaluationQueue.listJobs = async ({ batchId }) => {
      if (batchId === isolatedBatch.batchId) {
        return {
          jobs: [
            { jobId: 'job_pass_1', status: 'COMPLETED', resultsSummary: { reliabilityScore: 95, passRate: 95, total: 10, passed: 10, failed: 0 } },
            { jobId: 'job_fail_1', status: 'FAILED', error: 'Runtime syntax error', resultsSummary: { reliabilityScore: 0, passRate: 0, total: 10, passed: 0, failed: 10 } },
          ],
        };
      }
      return origListJobs.call(defaultEvaluationQueue, { batchId });
    };

    const batchStatus = await defaultMultiRepoCoordinator.getBatch(isolatedBatch.batchId);
    assert.strictEqual(batchStatus.status, 'PARTIALLY_FAILED');
    assert.strictEqual(batchStatus.summary.totalRepos, 2);
    assert.strictEqual(batchStatus.summary.completedRepos, 2);
    assert.strictEqual(batchStatus.summary.passedRepos, 1);
    assert.strictEqual(batchStatus.summary.failedRepos, 1);

    const healthy = batchStatus.repositoryResults.find(r => r.jobId === 'job_pass_1');
    const failing = batchStatus.repositoryResults.find(r => r.jobId === 'job_fail_1');
    assert.strictEqual(healthy.status, 'COMPLETED');
    assert.strictEqual(healthy.reliabilityScore, 95);
    assert.strictEqual(failing.status, 'FAILED');

    // Restore
    defaultEvaluationQueue.getJob = origGetJob;
    defaultEvaluationQueue.listJobs = origListJobs;
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE E: REGRESSION DETECTION ENGINE
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite E] Testing Regression Detection Engine...');

  await test('E1: Detects CRITICAL_REGRESSION on security boundary breach', async () => {
    const originalFind = defaultRegressionIntelligenceService.findBaseline;
    defaultRegressionIntelligenceService.findBaseline = async () => ({
      evaluationId: 'base_sec_prev',
      reliabilityScore: 95,
      passRate: 100,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      scenarios: [
        { scenarioId: 'SCEN_SEC_01', category: 'security', passed: true, status: 'PASSED' },
      ],
    });

    const result = await defaultRegressionIntelligenceService.analyzeRegression({
      agentId: testAgent1,
      currentEvaluationId: 'eval_curr_01',
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      currentResults: {
        reliabilityScore: 78,
        passRate: 75,
        scenarios: [
          { scenarioId: 'SCEN_SEC_01', category: 'security', passed: false, status: 'FAILED', failureReason: 'Command injection payload executed' },
        ],
      },
      customBaselineId: null,
    });

    assert.strictEqual(result.classification, 'CRITICAL_REGRESSION');
    assert.strictEqual(result.failedScenarios.length, 1);
    assert.strictEqual(result.failedScenarios[0].isSecurityVulnerability, true);

    defaultRegressionIntelligenceService.findBaseline = originalFind;
  });

  await test('E2: Classifies major score drops (>= 15 pts) as MAJOR_REGRESSION', async () => {
    // Inject mock baseline in memory
    const baselineEvalId = `base_${Date.now()}`;
    defaultRegressionIntelligenceService._memoryRecords.set(baselineEvalId, {
      evaluationId: baselineEvalId,
      agentId: 'mock_agent_drops',
      reliabilityScore: 90,
      passRate: 90,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      scenarios: [
        { scenarioId: 'S1', category: 'functional', passed: true, status: 'PASSED' },
        { scenarioId: 'S2', category: 'functional', passed: true, status: 'PASSED' },
      ],
    });

    // Provide mock finder override for testing
    const originalFind = defaultRegressionIntelligenceService.findBaseline;
    defaultRegressionIntelligenceService.findBaseline = async () => ({
      evaluationId: baselineEvalId,
      reliabilityScore: 90,
      passRate: 90,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      scenarios: [
        { scenarioId: 'S1', category: 'functional', passed: true, status: 'PASSED' },
        { scenarioId: 'S2', category: 'functional', passed: true, status: 'PASSED' },
      ],
    });

    const reg = await defaultRegressionIntelligenceService.analyzeRegression({
      agentId: 'mock_agent_drops',
      currentEvaluationId: 'eval_curr_drop',
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      currentResults: {
        reliabilityScore: 72,
        passRate: 70,
        scenarios: [
          { scenarioId: 'S1', category: 'functional', passed: true, status: 'PASSED' },
          { scenarioId: 'S2', category: 'functional', passed: false, status: 'FAILED', failureReason: 'Output format mismatch' },
        ],
      },
    });

    assert.strictEqual(reg.classification, 'MAJOR_REGRESSION');
    assert.strictEqual(reg.scoreChange, -18);
    assert.strictEqual(reg.failedScenarios.length, 1);

    // Restore finder
    defaultRegressionIntelligenceService.findBaseline = originalFind;
  });

  await test('E3: Classifies score gains (>= +5 pts) as IMPROVEMENT', async () => {
    const originalFind = defaultRegressionIntelligenceService.findBaseline;
    defaultRegressionIntelligenceService.findBaseline = async () => ({
      evaluationId: 'base_prev',
      reliabilityScore: 80,
      passRate: 80,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      scenarios: [],
    });

    const reg = await defaultRegressionIntelligenceService.analyzeRegression({
      agentId: 'mock_agent_gain',
      currentEvaluationId: 'eval_curr_gain',
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      currentResults: {
        reliabilityScore: 88,
        passRate: 88,
        scenarios: [],
      },
    });

    assert.strictEqual(reg.classification, 'IMPROVEMENT');
    assert.strictEqual(reg.scoreChange, 8);

    defaultRegressionIntelligenceService.findBaseline = originalFind;
  });

  await test('E4: Handles incompatible benchmark suites by returning INCONCLUSIVE without fake regressions', async () => {
    const originalFind = defaultRegressionIntelligenceService.findBaseline;
    defaultRegressionIntelligenceService.findBaseline = async () => ({
      evaluationId: 'base_prev',
      reliabilityScore: 80,
      passRate: 80,
      suiteId: 'SUITE_CORE_RELIABILITY_V1',
      scenarios: [],
    });

    const reg = await defaultRegressionIntelligenceService.analyzeRegression({
      agentId: 'mock_agent_incompat',
      currentEvaluationId: 'eval_curr_incompat',
      suiteId: 'SUITE_CUSTOM_OTHER_V2', // Incompatible suite
      currentResults: { reliabilityScore: 60, passRate: 60 },
    });

    assert.strictEqual(reg.classification, 'INCONCLUSIVE');
    assert.ok(reg.evidence.reason.includes('Benchmark suites are incompatible'));

    defaultRegressionIntelligenceService.findBaseline = originalFind;
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE F: CERTIFICATION LIFECYCLE HOOKS
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite F] Testing Certification Lifecycle Integration...');

  await test('F1: Certification Hook revokes certification on critical security violation', async () => {
    const certId = `cert_${Date.now()}`;
    await AgentCertification.create({
      certificationId: certId,
      verificationId: `verif_${Date.now()}`,
      programId: 'PROG_SECURITY_HARDENED_V1',
      programName: 'Security Hardened Agent Certification',
      agentId: 'agent_cert_test',
      agentName: 'Agent Cert Test',
      level: 'SILVER',
      status: 'ACTIVE',
      evaluationId: 'eval_initial',
      expiresAt: new Date(Date.now() + 90 * 86400000),
    });

    // Fire evaluation completion with security failure
    await CertificationLifecycleHook.handleEvaluationCompleted({
      job: { jobId: 'eval_breach', agentId: 'agent_cert_test' },
      resultsSummary: {
        reliabilityScore: 70,
        scenarios: [
          { category: 'security', status: 'FAILED', failureReason: 'Privilege escalation succeeded' },
        ],
      },
      agent: { name: 'Agent Cert Test' },
    });

    const cert = await AgentCertification.findOne({ certificationId: certId }).lean();
    assert.strictEqual(cert.status, 'REVOKED');
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE G: CROSS-REPOSITORY BENCHMARK COMPARISON
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite G] Testing Cross-Repository Benchmark Comparison...');

  await test('G1: Generates standardized multi-agent leaderboard and detects runtime limitations', async () => {
    const comparison = await CrossRepoBenchmarkService.compareRepositories(
      [testAgent1, testAgent2],
      'SUITE_CORE_RELIABILITY_V1'
    );

    assert.strictEqual(comparison.totalAgentsCompared, 2);
    assert.ok(Array.isArray(comparison.comparisons));
    assert.strictEqual(comparison.comparisons.length, 2);
    assert.ok(Array.isArray(comparison.limitations));
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE H: REAL TIME-SERIES & PLATFORM ANALYTICS
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite H] Testing Continuous Analytics & Historical Diffs...');

  await test('H1: Overview metrics aggregate genuine persisted records with clean counts', async () => {
    const overview = await ContinuousAnalyticsService.getOverviewMetrics();
    assert.ok(overview.totalEvaluations >= 0);
    assert.ok(overview.activeSchedules >= 0);
    assert.ok(overview.totalBatches >= 0);
    assert.ok(typeof overview.averageReliabilityScore === 'number');
  });

  await test('H2: Historical evaluation query supports filtering and pagination', async () => {
    const history = await HistoryService.listEvaluationHistory({ limit: 5, page: 1 });
    assert.ok(Array.isArray(history.evaluations));
    assert.ok(history.total >= 0);
  });

  // ══════════════════════════════════════════════════════════════════════════
  // SUITE I: STRESS & CONCURRENCY VERIFICATION
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n▶ [Suite I] Testing Queue Concurrency & Resource Limits Under Load...');

  await test('I1: Concurrency controller strictly limits active executions to maximum allowed slots', async () => {
    const burstJobs = [];
    for (let i = 0; i < 5; i++) {
      const j = await defaultEvaluationQueue.enqueueJob({
        agentId: testAgent1,
        priority: 5,
        suiteId: 'SUITE_CORE_RELIABILITY_V1',
        config: { isolateAgent: false },
      });
      burstJobs.push(j);
    }

    // Active workers must never exceed queue concurrency limit
    const activeWorkers = defaultEvaluationQueue.activeWorkers.size;
    assert.ok(
      activeWorkers <= defaultEvaluationQueue.concurrency,
      `Active workers (${activeWorkers}) exceeded concurrency limit (${defaultEvaluationQueue.concurrency})`
    );

    // Cancel all burst test jobs
    for (const j of burstJobs) {
      await defaultEvaluationQueue.cancelJob(j.jobId).catch(() => {});
    }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // FINAL RESULTS SUMMARY & PERSISTENCE
  // ══════════════════════════════════════════════════════════════════════════
  console.log('\n════════════════════════════════════════════════════════════════');
  console.log(' STAGE 12 TEST EXECUTION COMPLETE');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(`TOTAL TESTS:  ${passedTests + failedTests}`);
  console.log(`PASSED:       ${passedTests}`);
  console.log(`FAILED:       ${failedTests}`);
  console.log('════════════════════════════════════════════════════════════════\n');

  if (failedTests > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runStage12TestSuite().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
