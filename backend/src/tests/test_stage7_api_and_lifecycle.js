import assert from 'assert';
import { adaptiveLifecycleManager } from '../services/adaptiveTesting/index.js';
import { AdaptiveController } from '../controllers/adaptiveController.js';

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    data: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.data = payload;
      return res;
    },
    send(text) {
      res.data = text;
      return res;
    },
    setHeader(k, v) {
      res.headers[k] = v;
    },
    flushHeaders() {},
  };
  return res;
}

async function runStage7ApiAndLifecycleTests() {
  console.log('================================================================');
  console.log('   STAGE 7: API & LIFECYCLE INTEGRATION TESTS');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ ${name}: ${err.message}`);
      failed++;
    }
  }

  // 1. Lifecycle State Machine & Cancellation
  console.log('▶ [1] Testing Adaptive Lifecycle State Machine & Cancellation...');
  await test('Initializes session in QUEUED and allows graceful cancellation', async () => {
    const session = await adaptiveLifecycleManager.startAdaptiveEvaluation({
      agentId: 'ag_life_test',
      config: { maxRounds: 3, maxScenarios: 6 },
    });

    assert.ok(session.evaluationId.startsWith('ADAPT-'));
    assert.strictEqual(session.status, 'QUEUED');

    // Test cancellation
    const cancelled = adaptiveLifecycleManager.cancelAdaptiveEvaluation(session.evaluationId);
    assert.strictEqual(cancelled, true);

    const active = adaptiveLifecycleManager.getAdaptiveEvaluation(session.evaluationId);
    assert.strictEqual(active.status, 'CANCELLED');
    assert.strictEqual(active.isCancelled, true);
  });

  // 2. Controller POST /api/adaptive-evaluations
  console.log('\n▶ [2] Testing Controller POST /api/adaptive-evaluations...');
  await test('Validates missing agentId and returns 400', async () => {
    const req = { body: {} };
    const res = mockRes();
    await AdaptiveController.startEvaluation(req, res);
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.data.error.includes('agentId is required'));
  });

  await test('Starts adaptive evaluation run and returns 202 with evaluationId', async () => {
    const req = {
      body: {
        agentId: 'ag_ctrl_test',
        config: { maxRounds: 2, maxScenarios: 4 },
      },
    };
    const res = mockRes();
    await AdaptiveController.startEvaluation(req, res);
    assert.strictEqual(res.statusCode, 202);
    assert.ok(res.data.evaluationId.startsWith('ADAPT-'));
    assert.strictEqual(res.data.success, true);
  });

  // 3. Controller GET /api/adaptive-evaluations/:id
  console.log('\n▶ [3] Testing Controller GET /api/adaptive-evaluations/:id...');
  await test('Returns 404 for unknown evaluationId', async () => {
    const req = { params: { id: 'ADAPT-UNKNOWN-ID' } };
    const res = mockRes();
    await AdaptiveController.getEvaluation(req, res);
    assert.strictEqual(res.statusCode, 404);
  });

  // 4. Controller GET /api/adaptive-evaluations
  console.log('\n▶ [4] Testing Controller GET /api/adaptive-evaluations...');
  await test('Lists adaptive evaluations with metadata', async () => {
    const req = { query: { limit: 10, page: 1 } };
    const res = mockRes();
    await AdaptiveController.listEvaluations(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.data.evaluations));
  });

  // 5. Controller GET /api/agents/:agentId/adaptive-intelligence
  console.log('\n▶ [5] Testing Controller Intelligence Endpoint...');
  await test('Retrieves agent adaptive intelligence profile', async () => {
    const req = { params: { agentId: 'ag_ctrl_test' } };
    const res = mockRes();
    await AdaptiveController.getAgentIntelligence(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.data.agentId === 'ag_ctrl_test');
  });

  // 6. Controller GET /api/adaptive-evaluations/:id/report
  console.log('\n▶ [6] Testing Controller Report Endpoint...');
  await test('Retrieves markdown or json report for evaluation', async () => {
    // Start an evaluation
    const session = await adaptiveLifecycleManager.startAdaptiveEvaluation({
      agentId: 'ag_report_test',
      config: { maxRounds: 1, maxScenarios: 2 },
    });

    const req = { params: { id: session.evaluationId }, query: { format: 'json' } };
    const res = mockRes();
    await AdaptiveController.getReport(req, res);
    assert.strictEqual(res.statusCode, 200);
  });

  console.log('================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runStage7ApiAndLifecycleTests();
