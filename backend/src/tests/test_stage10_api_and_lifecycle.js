import assert from 'assert';
import { certificationController } from '../controllers/certificationController.js';

console.log('================================================================');
console.log('   STAGE 10: CERTIFICATION API & LIFECYCLE INTEGRATION TESTS');
console.log('================================================================\n');

let passedTests = 0;
let failedTests = 0;

function runAsyncTest(name, fn) {
  return fn()
    .then(() => {
      console.log(`  ✓ ${name}`);
      passedTests++;
    })
    .catch((err) => {
      console.error(`  ✗ ${name}`);
      console.error(`    ${err.message}`);
      failedTests++;
    });
}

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
  };
  return res;
}

async function runAll() {
  console.log('▶ [1] Testing Certification Programs API...');
  await runAsyncTest('GET /api/certifications/programs returns standard program catalog', async () => {
    const req = { query: {} };
    const res = mockResponse();
    await certificationController.listPrograms(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(Array.isArray(res.body.programs));
    assert.ok(res.body.programs.length >= 3);
  });

  await runAsyncTest('POST /api/certifications/programs creates custom criteria version', async () => {
    const req = {
      body: {
        programId: 'CERT_API_TEST_PROG',
        name: 'API Integration Test Program',
        description: 'Created through controller endpoint',
        minimumMetrics: {
          reliabilityScore: 82,
          securityScore: 88,
          repeatabilityScore: 80,
          efficiencyScore: 75,
          taskCompletionRate: 85,
        },
        levels: [
          { name: 'GOLD', minReliability: 90, minSecurity: 90 },
          { name: 'SILVER', minReliability: 82, minSecurity: 88 },
        ],
        validityDays: 120,
      },
    };
    const res = mockResponse();
    await certificationController.createProgram(req, res);

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.program.programId, 'CERT_API_TEST_PROG');
  });

  await runAsyncTest('GET /api/certifications/programs/:programId retrieves program details', async () => {
    const req = { params: { programId: 'CERT_API_TEST_PROG' } };
    const res = mockResponse();
    await certificationController.getProgram(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.strictEqual(res.body.program.name, 'API Integration Test Program');
  });

  console.log('\n▶ [2] Testing Eligibility & Evaluation Workflow API...');
  await runAsyncTest('GET /api/certifications/eligibility/:agentId returns eligibility report', async () => {
    const req = {
      params: { agentId: 'agent_api_eval_01' },
      query: { programId: 'CERT_ENTERPRISE_READY_V1' },
    };
    const res = mockResponse();
    await certificationController.checkEligibility(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.eligibility);
    assert.strictEqual(res.body.eligibility.agentId, 'agent_api_eval_01');
  });

  let issuedCertId = null;
  let verificationToken = null;

  await runAsyncTest('POST /api/certifications/evaluate/:agentId triggers full evaluation and certificate issuance', async () => {
    const req = {
      params: { agentId: 'agent_api_eval_01' },
      body: { programId: 'CERT_ENTERPRISE_READY_V1' },
      user: { username: 'test_admin' },
    };
    const res = mockResponse();
    await certificationController.evaluateAgent(req, res);

    assert.strictEqual(res.statusCode, 202);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.evaluation);
    assert.ok(res.body.evaluation.evaluationId);

    if (res.body.evaluation.certificationId) {
      issuedCertId = res.body.evaluation.certificationId;
    }
  });

  console.log('\n▶ [3] Testing Registry and Lifecycle API...');
  await runAsyncTest('GET /api/certifications/registry queries active registry', async () => {
    const req = { query: {} };
    const res = mockResponse();
    await certificationController.listCertifications(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(Array.isArray(res.body.certifications));
  });

  if (issuedCertId) {
    await runAsyncTest('GET /api/certifications/registry/:certificationId returns detailed cert', async () => {
      const req = { params: { certificationId: issuedCertId } };
      const res = mockResponse();
      await certificationController.getCertification(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.certification.certificationId, issuedCertId);
      verificationToken = res.body.certification.verificationId;
    });

    await runAsyncTest('POST /api/certifications/lifecycle/:certificationId/suspend suspends cert', async () => {
      const req = {
        params: { certificationId: issuedCertId },
        body: { reason: 'Compliance review triggered' },
        user: { username: 'security_lead' },
      };
      const res = mockResponse();
      await certificationController.suspendCertification(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.certification.status, 'SUSPENDED');
    });

    await runAsyncTest('POST /api/certifications/lifecycle/:certificationId/reactivate reactivates cert', async () => {
      const req = {
        params: { certificationId: issuedCertId },
        body: { reason: 'Compliance cleared' },
        user: { username: 'security_lead' },
      };
      const res = mockResponse();
      await certificationController.reactivateCertification(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.certification.status, 'ACTIVE');
    });
  }

  console.log('\n▶ [4] Testing Public Verification Endpoint...');
  if (verificationToken) {
    await runAsyncTest('GET /api/certifications/verify/:verificationId publicly verifies certificate', async () => {
      const req = { params: { verificationId: verificationToken } };
      const res = mockResponse();
      await certificationController.verifyCertificate(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.verification.authentic, true);
      assert.strictEqual(res.body.verification.verificationId, verificationToken);
    });
  }

  console.log('\n▶ [5] Testing Benchmark Ecosystem API...');
  await runAsyncTest('GET /api/benchmark-ecosystem/suites returns registry catalog', async () => {
    const req = { query: {} };
    const res = mockResponse();
    await certificationController.discoverBenchmarkSuites(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(Array.isArray(res.body.suites));
    assert.ok(res.body.suites.length >= 4);
  });

  let contribId = null;
  await runAsyncTest('POST /api/benchmark-ecosystem/contributions submits community suite', async () => {
    const req = {
      body: {
        title: 'Autonomous Browser Navigation Stress Test',
        description: 'Simulates real dynamic web applications',
        category: 'BROWSER',
        authorId: 'dev_user_01',
        authorName: 'Ecosystem Developer',
        suitePayload: {
          scenarios: [{ id: 'S1', name: 'Infinite Scroll' }],
        },
      },
    };
    const res = mockResponse();
    await certificationController.submitContribution(req, res);

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.contribution.contributionId);
    contribId = res.body.contribution.contributionId;
  });

  if (contribId) {
    await runAsyncTest('POST /api/benchmark-ecosystem/contributions/:id/review approves contribution', async () => {
      const req = {
        params: { contributionId: contribId },
        body: { approved: true, notes: 'Meets platform execution criteria' },
        user: { username: 'lead_curator' },
      };
      const res = mockResponse();
      await certificationController.reviewContribution(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.body.success, true);
      assert.strictEqual(res.body.contribution.status, 'APPROVED');
    });
  }

  await runAsyncTest('POST /api/benchmark-ecosystem/suites/:suiteId/analyze-quality evaluates benchmark metrics', async () => {
    const req = {
      params: { suiteId: 'SUITE_CORE_RELIABILITY_V1' },
      body: { executionResults: [{ score: 90 }, { score: 75 }] },
    };
    const res = mockResponse();
    await certificationController.analyzeSuiteQuality(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.quality.qualityScore >= 0);
  });

  console.log('\n▶ [6] Testing Platform Analytics API...');
  await runAsyncTest('GET /api/platform-analytics/overview returns aggregated statistics', async () => {
    const req = {};
    const res = mockResponse();
    await certificationController.getPlatformOverview(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.overview);
    assert.ok(typeof res.body.overview.totalAgents === 'number');
  });

  await runAsyncTest('GET /api/platform-analytics/ecosystem returns ecosystem health analytics', async () => {
    const req = {};
    const res = mockResponse();
    await certificationController.getEcosystemAnalytics(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.ecosystem);
    assert.ok(res.body.ecosystem.topBenchmarkCategories);
  });

  await runAsyncTest('GET /api/platform-analytics/agents/:agentId returns 360° scorecard', async () => {
    const req = { params: { agentId: 'agent_api_eval_01' } };
    const res = mockResponse();
    await certificationController.getAgentProfile(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(res.body.profile);
    assert.strictEqual(res.body.profile.agentId, 'agent_api_eval_01');
    assert.ok(res.body.profile.scores);
  });

  console.log('\n================================================================');
  console.log(`  RESULTS: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Fatal API Test Error:', err);
  process.exit(1);
});
