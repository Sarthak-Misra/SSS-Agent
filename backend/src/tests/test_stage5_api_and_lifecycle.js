import assert from 'assert';
import { EvaluationLifecycleManager } from '../services/evaluation/evaluationLifecycleManager.js';
import { EvaluationController } from '../controllers/evaluationController.js';
import { defaultEvidenceManager } from '../services/evaluation/evidenceManager.js';
import { onboardedAgentsRegistry } from '../controllers/agentController.js';

async function runApiAndLifecycleTests() {
  console.log('================================================================');
  console.log('   STAGE 5: API & LIFECYCLE INTEGRATION TESTS');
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

  // 1. Lifecycle Manager State Machine & Cancellation
  console.log('▶ [1] Testing Evaluation Lifecycle State Machine...');
  await test('Initializes session in QUEUED and tracks progress', async () => {
    const lifecycle = new EvaluationLifecycleManager();
    const evalId = `eval_test_${Date.now()}`;

    // Mock quick cancellation
    const promise = lifecycle.runEvaluation({
      evaluationId: evalId,
      agent: { name: 'Test-Agent' },
      workspaceDir: process.cwd(),
      options: { taskCount: 2, repetitions: 1 },
    });

    const inProgress = await lifecycle.getProgress(evalId);
    assert.ok(inProgress);
    assert.strictEqual(inProgress.evaluationId, evalId);

    // Cancel
    const cancelled = lifecycle.cancelEvaluation(evalId);
    assert.strictEqual(cancelled, true);

    const result = await promise;
    assert.strictEqual(result.status, 'CANCELLED');
  });

  // 2. Controller startEvaluation
  console.log('\n▶ [2] Testing Controller POST /api/evaluations...');
  await test('Validates missing agentId and returns 400', async () => {
    let statusCode = null;
    let jsonBody = null;
    const req = { body: {} };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.startEvaluation(req, res);
    assert.strictEqual(statusCode, 400);
    assert.strictEqual(jsonBody.error, 'MISSING_AGENT_ID');
  });

  await test('Starts evaluation run and returns 202 with evaluationId', async () => {
    // Register test agent in memory registry
    onboardedAgentsRegistry.set('test-fin-agent', {
      id: 'test-fin-agent',
      name: 'FinAgent',
      runtime: 'node',
      framework: 'express',
      workspaceDir: process.cwd(),
      manifest: { name: 'FinAgent' },
    });

    let statusCode = null;
    let jsonBody = null;
    const req = {
      body: {
        agentId: 'test-fin-agent',
        taskCount: 3,
        repetitions: 1,
      },
      user: { userId: 'usr_test_123' },
    };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.startEvaluation(req, res);
    assert.strictEqual(statusCode, 202);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(jsonBody.evaluationId.startsWith('eval_'));
  });

  // 3. Controller getEvaluation & Progress Polling
  console.log('\n▶ [3] Testing Controller GET /api/evaluations/:id & Progress Polling...');
  await test('Returns 404 for unknown evaluationId', async () => {
    let statusCode = null;
    let jsonBody = null;
    const req = { params: { evaluationId: 'eval_nonexistent_xyz' } };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.getEvaluation(req, res);
    assert.strictEqual(statusCode, 404);
    assert.strictEqual(jsonBody.error, 'EVALUATION_NOT_FOUND');
  });

  // 4. Controller listEvaluations
  console.log('\n▶ [4] Testing Controller GET /api/evaluations...');
  await test('Lists evaluations with pagination metadata', async () => {
    let jsonBody = null;
    const req = { query: { page: 1, limit: 10 } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.listEvaluations(req, res);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(Array.isArray(jsonBody.evaluations));
    assert.strictEqual(jsonBody.pagination.page, 1);
  });

  // 5. Controller Tasks & Evidence Endpoints
  console.log('\n▶ [5] Testing Controller Tasks & Evidence Endpoints...');
  await test('Retrieves tasks array for evaluation', async () => {
    let jsonBody = null;
    const req = { params: { evaluationId: 'eval_mock_1' } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.getEvaluationTasks(req, res);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(Array.isArray(jsonBody.tasks));
  });

  await test('Retrieves evidence records from evidence manager', async () => {
    defaultEvidenceManager.recordEvidence({
      evaluationId: 'eval_evidence_api_test',
      taskId: 'T-001',
      evidenceType: 'HTTP_REQUEST',
      summary: 'GET /api/v1/health',
      data: { status: 200 },
    });

    let jsonBody = null;
    const req = { params: { evaluationId: 'eval_evidence_api_test' } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.getEvaluationEvidence(req, res);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(jsonBody.evidence.length >= 1);
    assert.strictEqual(jsonBody.evidence[0].evidenceType, 'HTTP_REQUEST');
  });

  // 6. Controller Agent Reliability Score
  console.log('\n▶ [6] Testing Controller GET /api/agents/:id/reliability...');
  await test('Returns reliability scorecard or clean empty response if no runs exist', async () => {
    let jsonBody = null;
    const req = { params: { agentId: 'agent_without_runs' } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await EvaluationController.getAgentReliability(req, res);
    assert.strictEqual(jsonBody.success, true);
  });

  console.log('\n================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runApiAndLifecycleTests().catch(err => {
  console.error('Fatal API test error:', err);
  process.exit(1);
});
