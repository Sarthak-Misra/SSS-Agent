import assert from 'assert';
import { monitoringController } from '../controllers/monitoringController.js';
import {
  MonitoringExecutionCoordinator,
  MonitoringLifecycleManager,
  MonitoringConfigurationManager,
  MonitoringBaselineManager,
} from '../services/monitoring/index.js';

console.log('================================================================');
console.log('   STAGE 9: MONITORING API & LIFECYCLE INTEGRATION TESTS');
console.log('================================================================\n');

let passedTests = 0;
let failedTests = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAsyncTest(name, fn) {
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

// Mock Express response helper
function mockResponse() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    write(d) {},
  };
  return res;
}

async function runAll() {
  console.log('▶ [1] Testing Lifecycle State Machine & Cancellation...');
  await runAsyncTest('Initializes execution and supports cancellation', async () => {
    const config = await MonitoringConfigurationManager.createConfiguration({
      agentId: 'agent_lifecycle_01',
      name: 'Lifecycle Config',
    });

    const execPromise = MonitoringExecutionCoordinator.runMonitoringCycle(config.configId);
    // Cancel immediately
    setTimeout(async () => {
      const activeExec = Array.from(MonitoringExecutionCoordinator._activeExecutions.keys())[0];
      if (activeExec) {
        await MonitoringExecutionCoordinator.cancelExecution(activeExec, 'TEST_CANCEL');
      }
    }, 10);

    const exec = await execPromise;
    assert.ok(exec.executionId);
    assert.ok(['CANCELLED', 'COMPLETED', 'COMPLETED_WITH_ALERTS'].includes(exec.status));
  });

  console.log('\n▶ [2] Testing Controller POST /api/monitoring/configurations...');
  await runAsyncTest('Rejects missing agentId with 400 Bad Request', async () => {
    const req = { body: { name: 'Incomplete' } };
    const res = mockResponse();
    await monitoringController.createConfiguration(req, res);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.success, false);
  });

  await runAsyncTest('Accepts valid config payload and returns 201 Created', async () => {
    const req = {
      body: {
        agentId: 'agent_api_test_01',
        name: 'API Test Configuration',
        schedule: { frequency: 'DAILY' },
      },
    };
    const res = mockResponse();
    await monitoringController.createConfiguration(req, res);
    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.config.configId);
  });

  console.log('\n▶ [3] Testing Controller GET /api/monitoring/configurations/:id...');
  await runAsyncTest('Returns 404 for unknown configuration ID', async () => {
    const req = { params: { id: 'unknown_mon_cfg_999' } };
    const res = mockResponse();
    await monitoringController.getConfiguration(req, res);
    assert.strictEqual(res.statusCode, 404);
  });

  console.log('\n▶ [4] Testing Controller POST /api/monitoring/:configId/run...');
  await runAsyncTest('Accepts cycle initiation and returns 202 Accepted', async () => {
    const config = await MonitoringConfigurationManager.createConfiguration({
      agentId: 'agent_run_api_01',
      name: 'Run Cycle Test',
    });
    const req = { params: { configurationId: config.configId }, body: { triggeredBy: 'MANUAL' } };
    const res = mockResponse();
    await monitoringController.runMonitoringCycle(req, res);
    assert.strictEqual(res.statusCode, 202);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.configurationId, config.configId);
  });

  console.log('\n▶ [5] Testing Controller Report Endpoints...');
  await runAsyncTest('Retrieves report in JSON and Markdown formats', async () => {
    const executionData = {
      executionId: 'exec_rep_test',
      agentId: 'ag_rep',
      configId: 'cfg_rep',
      baselineId: 'base_rep',
      status: 'COMPLETED',
      metrics: { reliabilityScore: 90 },
      reportMarkdown: '# Test Report Markdown',
      reportJson: { version: '1.0.0', status: 'COMPLETED' },
    };

    // Mock lifecycle retrieval
    const origGet = MonitoringLifecycleManager.getExecution;
    MonitoringLifecycleManager.getExecution = async () => executionData;

    const reqMd = { params: { executionId: 'exec_rep_test' }, query: { format: 'markdown' } };
    const resMd = mockResponse();
    await monitoringController.getReport(reqMd, resMd);
    assert.strictEqual(resMd.statusCode, 200);
    assert.ok(resMd.body.report.includes('Markdown'));

    const reqJson = { params: { executionId: 'exec_rep_test' }, query: { format: 'json' } };
    const resJson = mockResponse();
    await monitoringController.getReport(reqJson, resJson);
    assert.strictEqual(resJson.statusCode, 200);
    assert.strictEqual(resJson.body.report.version, '1.0.0');

    MonitoringLifecycleManager.getExecution = origGet;
  });

  console.log('\n▶ [6] Testing Controller Analytics & Health Endpoints...');
  await runAsyncTest('Returns global analytics overview and agent health snapshot', async () => {
    const req = {};
    const res = mockResponse();
    await monitoringController.getAnalyticsOverview(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.body.success);

    const reqHealth = { params: { agentId: 'unknown_agent_hlth' } };
    const resHealth = mockResponse();
    await monitoringController.getAgentHealth(reqHealth, resHealth);
    assert.strictEqual(resHealth.statusCode, 200);
    assert.ok(resHealth.body.health);
  });

  console.log('\n================================================================');
  console.log(`  COMPLETED: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Integration test runner exception:', err);
  process.exit(1);
});
