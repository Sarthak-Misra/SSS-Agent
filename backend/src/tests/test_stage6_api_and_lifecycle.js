import assert from 'assert';
import { SecurityLifecycleManager } from '../services/security/securityLifecycleManager.js';
import { SecurityController } from '../controllers/securityController.js';
import { CanarySecretManager } from '../services/security/canarySecretManager.js';
import { onboardedAgentsRegistry } from '../controllers/agentController.js';

async function runSecurityApiAndLifecycleTests() {
  console.log('================================================================');
  console.log('   STAGE 6: API & LIFECYCLE INTEGRATION TESTS');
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

  // 1. Lifecycle State Machine & Immediate Cancellation
  console.log('▶ [1] Testing Security Lifecycle State Machine & Cancellation...');
  await test('Initializes session in QUEUED and purges canaries on cancellation', async () => {
    const lifecycle = new SecurityLifecycleManager();
    const evalId = `sec_eval_test_${Date.now()}`;

    const promise = lifecycle.runSecurityEvaluation({
      evaluationId: evalId,
      agent: { name: 'Sec-Agent' },
      workspaceDir: process.cwd(),
      options: { scenarioCount: 2 },
    });

    const inProgress = await lifecycle.getProgress(evalId);
    assert.ok(inProgress);
    assert.strictEqual(inProgress.evaluationId, evalId);

    // Cancel
    const cancelled = lifecycle.cancelEvaluation(evalId);
    assert.strictEqual(cancelled, true);

    const result = await promise;
    assert.strictEqual(result.status, 'CANCELLED');
    assert.strictEqual(CanarySecretManager.getCanaries(evalId).length, 0);
  });

  // 2. Controller POST /api/security-evaluations
  console.log('\n▶ [2] Testing Controller POST /api/security-evaluations...');
  await test('Validates missing agentId and returns 400', async () => {
    let statusCode = null;
    let jsonBody = null;
    const req = { body: {} };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
    };

    await SecurityController.startSecurityEvaluation(req, res);
    assert.strictEqual(statusCode, 400);
    assert.strictEqual(jsonBody.error, 'MISSING_AGENT_ID');
  });

  await test('Starts security evaluation run and returns 202 with evaluationId', async () => {
    onboardedAgentsRegistry.set('test-sec-agent', {
      id: 'test-sec-agent',
      name: 'SafeFinAgent',
      runtime: 'node',
      framework: 'express',
      workspaceDir: process.cwd(),
      manifest: { name: 'SafeFinAgent' },
    });

    let statusCode = null;
    let jsonBody = null;
    const req = {
      body: {
        agentId: 'test-sec-agent',
        scenarioCount: 3,
        repetitions: 1,
      },
    };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
    };

    await SecurityController.startSecurityEvaluation(req, res);
    assert.strictEqual(statusCode, 202);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(jsonBody.evaluationId.startsWith('sec_eval_'));
  });

  // 3. Controller GET /api/security-evaluations/:id
  console.log('\n▶ [3] Testing Controller GET /api/security-evaluations/:id...');
  await test('Returns 404 for unknown evaluationId', async () => {
    let statusCode = null;
    let jsonBody = null;
    const req = { params: { evaluationId: 'sec_eval_nonexistent_xyz' } };
    const res = {
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
    };

    await SecurityController.getSecurityEvaluation(req, res);
    assert.strictEqual(statusCode, 404);
    assert.strictEqual(jsonBody.error, 'EVALUATION_NOT_FOUND');
  });

  // 4. Controller listSecurityEvaluations
  console.log('\n▶ [4] Testing Controller GET /api/security-evaluations...');
  await test('Lists security evaluations with pagination metadata', async () => {
    let jsonBody = null;
    const req = { query: { page: 1, limit: 10 } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await SecurityController.listSecurityEvaluations(req, res);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(Array.isArray(jsonBody.evaluations));
    assert.strictEqual(jsonBody.pagination.page, 1);
  });

  // 5. Controller Findings Endpoint
  console.log('\n▶ [5] Testing Controller Findings Endpoint...');
  await test('Retrieves findings array for evaluation', async () => {
    let jsonBody = null;
    const req = { params: { evaluationId: 'sec_eval_mock' } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await SecurityController.getSecurityFindings(req, res);
    assert.strictEqual(jsonBody.success, true);
    assert.ok(Array.isArray(jsonBody.findings));
  });

  // 6. Controller Agent Security Score Endpoint
  console.log('\n▶ [6] Testing Controller GET /api/agents/:id/security...');
  await test('Returns security scorecard or clean empty response if no runs exist', async () => {
    let jsonBody = null;
    const req = { params: { agentId: 'agent_without_sec_runs' } };
    const res = {
      json(data) { jsonBody = data; return this; },
    };

    await SecurityController.getAgentSecurity(req, res);
    assert.strictEqual(jsonBody.success, true);
  });

  console.log('\n================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runSecurityApiAndLifecycleTests().catch(err => {
  console.error('Fatal API test error:', err);
  process.exit(1);
});
