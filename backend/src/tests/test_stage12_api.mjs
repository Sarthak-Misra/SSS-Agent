import assert from 'assert';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve('backend/.env') });

import { connectDB } from '../config/db.js';
import { ContinuousEvaluationController } from '../controllers/continuousEvaluationController.js';

console.log('════════════════════════════════════════════════════════════════');
console.log(' STAGE 12: CONTINUOUS EVALUATION REST API ENDPOINT TESTS       ');
console.log('════════════════════════════════════════════════════════════════\n');

let passedTests = 0;
let failedTests = 0;

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runApiTests() {
  await connectDB();

  console.log('▶ [1] Schedule Management Endpoints...');

  let createdScheduleId = null;

  await test('POST /api/continuous/schedules creates new persistent schedule', async () => {
    const req = {
      body: {
        name: 'API Test Daily Schedule',
        agentId: 's2health',
        suiteId: 'SUITE_CORE_RELIABILITY_V1',
        frequency: 'DAILY',
        intervalMinutes: 1440,
        priority: 7,
      },
      user: { email: 'api_test@sss.ai' },
    };
    const res = mockRes();
    await ContinuousEvaluationController.createSchedule(req, res);

    assert.strictEqual(res.statusCode, 201);
    assert.ok(res.body.success);
    assert.ok(res.body.schedule.scheduleId);
    createdScheduleId = res.body.schedule.scheduleId;
  });

  await test('GET /api/continuous/schedules returns list of schedules', async () => {
    const req = { query: {} };
    const res = mockRes();
    await ContinuousEvaluationController.listSchedules(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.schedules));
    assert.ok(res.body.schedules.length >= 1);
  });

  await test('GET /api/continuous/schedules/:id returns single schedule', async () => {
    const req = { params: { id: createdScheduleId } };
    const res = mockRes();
    await ContinuousEvaluationController.getSchedule(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.schedule.scheduleId, createdScheduleId);
  });

  await test('PATCH /api/continuous/schedules/:id/status toggles schedule state', async () => {
    const req = { params: { id: createdScheduleId }, body: { status: 'PAUSED' }, user: { email: 'admin' } };
    const res = mockRes();
    await ContinuousEvaluationController.updateScheduleStatus(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.schedule.status, 'PAUSED');
  });

  await test('POST /api/continuous/schedules/:id/trigger fires immediate execution', async () => {
    const req = { params: { id: createdScheduleId } };
    const res = mockRes();
    await ContinuousEvaluationController.triggerSchedule(req, res);

    assert.strictEqual(res.statusCode, 202);
    assert.ok(res.body.job.jobId);
  });

  await test('DELETE /api/continuous/schedules/:id removes schedule', async () => {
    const req = { params: { id: createdScheduleId }, user: { email: 'admin' } };
    const res = mockRes();
    await ContinuousEvaluationController.deleteSchedule(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.success);
  });

  console.log('\n▶ [2] Queue & Triggers Endpoints...');

  await test('POST /api/continuous/triggers/manual launches manual evaluation', async () => {
    const req = {
      body: {
        agentId: 's2health',
        priority: 8,
        suiteId: 'SUITE_CORE_RELIABILITY_V1',
      },
      user: { email: 'lead_dev@agency.io' },
    };
    const res = mockRes();
    await ContinuousEvaluationController.triggerManual(req, res);

    assert.strictEqual(res.statusCode, 202);
    assert.ok(res.body.job.jobId);
    assert.strictEqual(res.body.job.triggerType, 'MANUAL');
  });

  await test('GET /api/continuous/queue lists queued and active jobs', async () => {
    const req = { query: { limit: 10 } };
    const res = mockRes();
    await ContinuousEvaluationController.listQueue(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.jobs));
  });

  console.log('\n▶ [3] Multi-Repository Batch Endpoints...');

  await test('POST /api/continuous/batches creates multi-repo evaluation batch', async () => {
    const req = {
      body: {
        title: 'Security & Reliability Multi-Repo API Benchmark',
        suiteId: 'SUITE_CORE_RELIABILITY_V1',
        participatingAgentIds: ['s2health', 'fintrack'],
      },
    };
    const res = mockRes();
    await ContinuousEvaluationController.createBatch(req, res);

    assert.strictEqual(res.statusCode, 202);
    assert.ok(res.body.batch.batchId);
    assert.strictEqual(res.body.batch.participatingAgentIds.length, 2);
  });

  await test('GET /api/continuous/batches returns list of multi-repo batches', async () => {
    const req = { query: { limit: 10 } };
    const res = mockRes();
    await ContinuousEvaluationController.listBatches(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.batches));
    assert.ok(res.body.batches.length >= 1);
  });

  console.log('\n▶ [4] History, Comparison & Analytics Endpoints...');

  await test('GET /api/continuous/history returns unified paginated run history', async () => {
    const req = { query: { limit: 10, page: 1 } };
    const res = mockRes();
    await ContinuousEvaluationController.listHistory(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.evaluations));
  });

  await test('GET /api/continuous/benchmark-comparison returns cross-repo matrix', async () => {
    const req = { query: { agentIds: 's2health,fintrack', suiteId: 'SUITE_CORE_RELIABILITY_V1' } };
    const res = mockRes();
    await ContinuousEvaluationController.compareRepositories(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.totalAgentsCompared, 2);
    assert.ok(Array.isArray(res.body.comparisons));
  });

  await test('GET /api/continuous/analytics/overview returns real platform KPI aggregates', async () => {
    const req = {};
    const res = mockRes();
    await ContinuousEvaluationController.getOverviewMetrics(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.ok(typeof res.body.totalEvaluations === 'number');
    assert.ok(typeof res.body.activeSchedules === 'number');
    assert.ok(typeof res.body.totalBatches === 'number');
  });

  console.log('\n════════════════════════════════════════════════════════════════');
  console.log(' STAGE 12 API ENDPOINT TESTS COMPLETE');
  console.log('════════════════════════════════════════════════════════════════');
  console.log(`TOTAL API TESTS:  ${passedTests + failedTests}`);
  console.log(`PASSED:           ${passedTests}`);
  console.log(`FAILED:           ${failedTests}`);
  console.log('════════════════════════════════════════════════════════════════\n');

  if (failedTests > 0) process.exit(1);
  process.exit(0);
}

runApiTests().catch(err => {
  console.error('Fatal API test error:', err);
  process.exit(1);
});
