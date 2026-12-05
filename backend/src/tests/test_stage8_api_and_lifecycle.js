import assert from 'assert';
import { benchmarkLifecycleManager, BenchmarkSuiteManager } from '../services/benchmarking/index.js';
import { BenchmarkController } from '../controllers/benchmarkController.js';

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

async function runStage8ApiAndLifecycleTests() {
  console.log('================================================================');
  console.log('   STAGE 8: BENCHMARK API & LIFECYCLE INTEGRATION TESTS');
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
  console.log('▶ [1] Testing Benchmark Lifecycle State Machine & Cancellation...');
  await test('Initializes session in QUEUED and allows graceful cancellation', async () => {
    const session = await benchmarkLifecycleManager.startBenchmarkSession({
      participatingAgentIds: ['ag_bench_1', 'ag_bench_2'],
      benchmarkSuiteId: 'SUITE_CORE_RELIABILITY_V1',
    });

    assert.ok(session.sessionId.startsWith('BENCH-'));
    assert.strictEqual(session.status, 'QUEUED');

    const cancelled = benchmarkLifecycleManager.cancelBenchmarkSession(session.sessionId);
    assert.strictEqual(cancelled, true);

    const active = benchmarkLifecycleManager.getBenchmarkSession(session.sessionId);
    assert.strictEqual(active.status, 'CANCELLED');
    assert.strictEqual(active.isCancelled, true);
  });

  // 2. Controller POST /api/benchmarks
  console.log('\n▶ [2] Testing Controller POST /api/benchmarks...');
  await test('Rejects sessions with fewer than 2 agents with 400 Bad Request', async () => {
    const req = { body: { participatingAgentIds: ['solo_agent'] } };
    const res = mockRes();
    await BenchmarkController.startBenchmark(req, res);
    assert.strictEqual(res.statusCode, 400);
    assert.ok(res.data.error.includes('At least two participating agents are required'));
  });

  await test('Accepts valid multi-agent payload and returns 202 Accepted', async () => {
    const req = {
      body: {
        participatingAgentIds: ['agent_alpha', 'agent_beta'],
        benchmarkSuiteId: 'SUITE_CORE_RELIABILITY_V1',
      },
    };
    const res = mockRes();
    await BenchmarkController.startBenchmark(req, res);
    assert.strictEqual(res.statusCode, 202);
    assert.ok(res.data.sessionId.startsWith('BENCH-'));
    assert.strictEqual(res.data.success, true);
  });

  // 3. Controller GET /api/benchmarks/:id
  console.log('\n▶ [3] Testing Controller GET /api/benchmarks/:id...');
  await test('Returns 404 for unknown session ID', async () => {
    const req = { params: { id: 'BENCH-UNKNOWN-999' } };
    const res = mockRes();
    await BenchmarkController.getBenchmark(req, res);
    assert.strictEqual(res.statusCode, 404);
  });

  // 4. Controller GET /api/benchmark-suites
  console.log('\n▶ [4] Testing Controller Suite Endpoints...');
  await test('Lists available benchmark suites', async () => {
    const req = { query: {} };
    const res = mockRes();
    await BenchmarkController.listSuites(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(Array.isArray(res.data.suites));
    assert.ok(res.data.suites.length >= 3);
  });

  await test('Retrieves single suite by ID', async () => {
    const req = { params: { id: 'SUITE_CORE_RELIABILITY_V1' } };
    const res = mockRes();
    await BenchmarkController.getSuite(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.data.suiteId, 'SUITE_CORE_RELIABILITY_V1');
  });

  // 5. Controller GET /api/benchmarks/:id/report
  console.log('\n▶ [5] Testing Controller Report Endpoint...');
  await test('Returns report for active session in JSON format', async () => {
    const session = await benchmarkLifecycleManager.startBenchmarkSession({
      participatingAgentIds: ['ag_rep_1', 'ag_rep_2'],
      benchmarkSuiteId: 'SUITE_CORE_RELIABILITY_V1',
    });

    const req = { params: { id: session.sessionId }, query: { format: 'json' } };
    const res = mockRes();
    await BenchmarkController.getReport(req, res);
    assert.strictEqual(res.statusCode, 200);
  });

  console.log('================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runStage8ApiAndLifecycleTests();
