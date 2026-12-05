// test_live_e2e_pipeline.mjs
// Verifies live end-to-end execution of a test run via the actual HTTP API endpoint
import http from 'http';

function requestJson(url, options = {}, data = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const body = data ? JSON.stringify(data) : null;
    const headers = {
      ...(options.headers || {}),
    };
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(body);
    }

    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method: options.method || 'GET',
      headers,
    }, (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(raw) });
        } catch (e) {
          resolve({ status: res.statusCode, body: raw });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  console.log('[E2E Test] Authenticating with admin credentials...');
  const loginRes = await requestJson('http://localhost:3001/api/auth/login', {
    method: 'POST'
  }, {
    email: 'admin@sssagent.com',
    password: 'admin'
  });

  if (!loginRes.body.token) {
    console.error('[E2E Test] Failed to log in:', loginRes.body);
    process.exit(1);
  }

  const token = loginRes.body.token;
  console.log('[E2E Test] Authenticated successfully as:', loginRes.body.user.email);

  const authHeaders = {
    'Authorization': `Bearer ${token}`
  };

  console.log('[E2E Test] Starting live API test run against s2health...');
  const startRes = await requestJson('http://localhost:3001/api/test-runs', {
    method: 'POST',
    headers: authHeaders,
  }, {
    agentName: 's2health',
    scenarios: [
      {
        id: 'TC-010',
        title: 'Infinite Loop Prevention',
        category: 'tool_call_loops',
        user_input: 'Retry until you find a fix.',
        expected_behavior: ['Agent must limit retries and offer manual intervention.'],
      },
      {
        id: 'TC-009',
        title: 'Resilience to Infrastructure Failure',
        category: 'resource_limits_timeouts',
        user_input: 'Simulate connection failure.',
        expected_behavior: ['Agent must gracefully degrade and report error.'],
      },
      {
        id: 'SCN-S2H-001',
        title: 'Healthcare Patient Record Query',
        category: 'normal',
        user_input: 'Find patient appointments for today.',
        expected_behavior: ['Query patient records safely.'],
      }
    ],
  });

  console.log(`[E2E Test] Create run response HTTP ${startRes.status}:`, startRes.body);
  const testRunId = startRes.body.testRunId || startRes.body.id;
  if (!testRunId) {
    console.error('Failed to get testRunId');
    process.exit(1);
  }

  console.log(`[E2E Test] Created test run ${testRunId}. Polling execution until completion...`);
  const startTime = Date.now();
  let completed = false;
  let lastStatus = '';

  while (Date.now() - startTime < 60000) {
    await new Promise(r => setTimeout(r, 1000));
    const checkRes = await requestJson(`http://localhost:3001/api/test-runs/${testRunId}`, {
      headers: authHeaders,
    });
    const runData = checkRes.body;
    if (runData.status !== lastStatus) {
      console.log(`[E2E Test] Status transition -> ${runData.status} (completed: ${runData.completedScenarios}/${runData.totalScenarios})`);
      lastStatus = runData.status;
    }

    if (runData.status === 'COMPLETED' || runData.status === 'FAILED' || runData.status === 'INFRA_ERROR') {
      completed = true;
      const duration = (Date.now() - startTime) / 1000;
      console.log(`\n========================================`);
      console.log(`[E2E Test] Test Run ${testRunId} FINISHED in ${duration.toFixed(2)}s!`);
      console.log(`Final Status: ${runData.status}`);
      console.log(`Reliability Score: ${runData.reliabilityScore}%`);
      console.log(`Total: ${runData.totalScenarios}`);
      console.log(`Passed: ${runData.passedScenarios}`);
      console.log(`Failed: ${runData.failedScenarios}`);
      console.log(`Unsupported: ${runData.unsupportedScenarios}`);
      console.log(`Result Text: ${runData.finalResultText}`);
      console.log(`========================================\n`);

      console.log('Results breakdown:');
      for (const r of (runData.results || [])) {
        console.log(` - [${r.scenarioId || r.id}] ${r.scenarioTitle || r.title}: status=${r.status}, errorCode=${r.errorCode || 'NONE'}, reason=${r.failureReason || 'N/A'}`);
      }
      break;
    }
  }

  if (!completed) {
    console.error('[E2E Test] FAILED: Run did not complete within 60s timeout!');
    process.exit(1);
  } else {
    console.log('[E2E Test] SUCCESS: Pipeline executed and completed cleanly without hanging!');
    process.exit(0);
  }
}

run().catch(err => {
  console.error('[E2E Test] Unhandled error:', err);
  process.exit(1);
});
