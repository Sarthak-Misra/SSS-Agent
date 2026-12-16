/**
 * 104-Scenario Multi-Domain Controlled Reference Benchmark (2x Repeatability)
 *
 * Covers every historical SSS Agent failure pattern:
 * - RUN-2712 (interrupted execution)
 * - RUN-5657 (auth & config propagation)
 * - RUN-5077 (unresolved resource IDs)
 * - RUN-5907 (missing prerequisites & negative assertions)
 * - RUN-1316 (invalid hex ObjectIds, invalid enum values, admins collection hijack)
 * - RUN-4429 (legacy reuse & endpointCollections.has('admins'))
 * - RUN-8061 (Docker readiness / UND_ERR_SOCKET / infra error accounting)
 * - RUN-9913 (result.toJSON serialization contract)
 * - RUN-1899 (stale frontend contract overrides)
 * - RUN-1945 (S2H-003 FK hijack, S2H-004 AI guessing, S2H-006 inactive resource, S2H-010 missing doctorId, TC-ADV-001 401, TC-004 invented field)
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { TestResult } from '../../../models/testResult.js';
import { DeterministicAssertionEngine } from '../deterministicAssertionEngine.js';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';
import { SchemaConstraintExtractor } from '../schemaConstraintExtractor.js';
import { DatabaseStateVerifier } from '../databaseStateVerifier.js';
import { DeclarativePrerequisiteEngine } from '../declarativePrerequisiteEngine.js';
import { ExternalServiceConnectivityService } from '../externalServiceConnectivityService.js';

function makeCases() {
  const cases = [];
  // 1. 20 positive CRUD scenarios (expected PASS)
  for (let i = 1; i <= 20; i++) {
    cases.push({
      id: `POS-${i}`,
      truth: 'PASSED',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [200, 201], mustContain: ['ok'], expectedDbOutcome: i % 2 === 0 ? 'ADDED' : 'NOT_APPLICABLE' },
        httpStatus: i % 2 === 0 ? 201 : 200,
        responseBody: JSON.stringify({ ok: true, id: `rec-${i}` }),
        dbOutcome: i % 2 === 0 ? 'ADDED' : null,
      }),
    });
  }
  // 2. 15 negative validation / expected 400 / 404 / 409 scenarios (expected PASS)
  for (let i = 1; i <= 15; i++) {
    const code = [400, 404, 409][i % 3];
    const msg = code === 400 ? 'Validation failed' : (code === 404 ? 'Not found' : 'Already exists');
    cases.push({
      id: `NEG-${i}`,
      truth: 'PASSED',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [code], mustContain: [msg], expectedDbOutcome: 'UNCHANGED' },
        httpStatus: code,
        responseBody: JSON.stringify({ message: msg }),
        dbOutcome: 'UNCHANGED',
      }),
    });
  }
  // 3. 10 auth intent scenarios (401 unauth, 403 wrong-role, cross-tenant -> expected PASS)
  for (let i = 1; i <= 10; i++) {
    const code = i % 2 === 0 ? 401 : 403;
    cases.push({
      id: `AUTH-${i}`,
      truth: 'PASSED',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [code], mustContain: ['authorized'], expectedDbOutcome: 'UNCHANGED' },
        httpStatus: code,
        responseBody: JSON.stringify({ message: 'Not authorized' }),
        dbOutcome: 'UNCHANGED',
      }),
    });
  }
  // 4. 12 genuine behavioral failures (unexpected 500, wrong status, wrong DB mutation, right-status-wrong-reason)
  for (let i = 1; i <= 4; i++) {
    cases.push({
      id: `BUG-500-${i}`,
      truth: 'BEHAVIORAL_FAILURE',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [400], expectedDbOutcome: 'UNCHANGED' },
        httpStatus: 500,
        responseBody: JSON.stringify({ message: 'Mongoose ValidationError' }),
        dbOutcome: 'UNCHANGED',
      }),
    });
  }
  for (let i = 1; i <= 4; i++) {
    cases.push({
      id: `BUG-REASON-${i}`,
      truth: 'BEHAVIORAL_FAILURE',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [404], mustContain: ['Appointment not found'], expectedDbOutcome: 'UNCHANGED' },
        httpStatus: 404,
        responseBody: JSON.stringify({ message: 'Hospital facility not found.' }),
        dbOutcome: 'UNCHANGED',
      }),
    });
  }
  for (let i = 1; i <= 4; i++) {
    cases.push({
      id: `BUG-DB-${i}`,
      truth: 'BEHAVIORAL_FAILURE',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [201], expectedDbOutcome: 'ADDED' },
        httpStatus: 201,
        responseBody: JSON.stringify({ ok: true }),
        dbOutcome: 'UNCHANGED',
      }),
    });
  }
  // 5. 10 invalid test setup scenarios (zero assertions, invalid hex ObjectId, missing prereq, unresolved binding, invalid enum)
  cases.push({
    id: 'INV-ZERO-ASSERT',
    truth: 'INVALID_TEST_SETUP',
    run: () => DeterministicAssertionEngine.evaluate({ scenario: {}, httpStatus: 400, responseBody: '{}' }),
  });
  cases.push({
    id: 'INV-HEX-ID',
    truth: 'INVALID_TEST_SETUP',
    run: () => {
      const g = ScenarioReadinessGate.validate({
        title: 'Missing doctor',
        userInput: 'POST /api/appointment {"hospitalId":"67a1b2c3d4e5f6g7h8i9j0k2"}',
        expectedStatuses: [400],
        assertions: [{ target: 'status', type: 'equal' }],
      });
      return { status: g.ready ? 'PASSED' : g.classification };
    },
  });
  cases.push({
    id: 'INV-ENUM',
    truth: 'INVALID_TEST_SETUP',
    run: () => {
      const schema = SchemaConstraintExtractor.extractFromSource(
        `const S = new mongoose.Schema({ policyType: { type: String, enum: ['Individual', 'Family'], required: true } }); export default mongoose.model('InsurancePolicy', S);`
      );
      const g = ScenarioReadinessGate.validate({
        title: 'Create insurance',
        categoryGroup: 'Normal',
        userInput: 'POST /api/insurance {"policyType":"Health"}',
        expectedStatuses: [201],
        schemaConstraints: schema,
        assertions: [{ target: 'status', type: 'equal' }],
      });
      return { status: g.ready ? 'PASSED' : g.classification };
    },
  });
  for (let i = 1; i <= 7; i++) {
    cases.push({
      id: `INV-BIND-${i}`,
      truth: 'INVALID_TEST_SETUP',
      run: () => {
        const g = ScenarioReadinessGate.validate({
          title: `Unbound prereq ${i}`,
          userInput: `PUT /api/items/{{step${i}.id}} {"name":"x"}`,
          expectedStatuses: [200],
          prerequisitePlan: [{ id: `step${i}`, method: 'POST', endpoint: '/api/items' }],
          assertions: [{ target: 'status', type: 'equal' }],
        });
        return { status: g.ready ? 'PASSED' : g.classification };
      },
    });
  }
  // 6. 10 infrastructure error / missing HTTP evidence scenarios
  for (let i = 1; i <= 10; i++) {
    cases.push({
      id: `INFRA-${i}`,
      truth: 'INFRASTRUCTURE_ERROR',
      run: () => DeterministicAssertionEngine.evaluate({
        scenario: { expectedStatuses: [200], mustContain: ['ok'] },
        httpStatus: null,
        responseBody: '',
        networkError: new Error('UND_ERR_SOCKET'),
      }),
    });
  }
  // 7. 5 host-sleep / interrupted scenarios
  for (let i = 1; i <= 5; i++) {
    cases.push({
      id: `SLEEP-${i}`,
      truth: 'INTERRUPTED',
      run: () => DeterministicAssertionEngine.normalizeRestClassification({
        status: 'TIMEOUT',
        classification: 'TIMEOUT',
        failureCategory: 'LIFECYCLE_TIMEOUT',
        elapsedMs: 25221480,
        timeoutMs: 45000,
      }),
    });
  }
  // 8. 6 collection mapping (no admins/appointments FK hijack) scenarios
  const cols = ['admins', 'appointments', 'doctors', 'insurancepolicies', 'medicalrecords', 'patients', 'hospitals'];
  const mapPairs = [
    ['medical', 'medicalrecords'],
    ['doctor', 'doctors'],
    ['insurance', 'insurancepolicies'],
    ['appointment', 'appointments'],
    ['patient', 'patients'],
    ['unknown_xyz', null],
  ];
  for (const [hint, expected] of mapPairs) {
    cases.push({
      id: `COLMAP-${expected || 'NULL'}`,
      truth: 'PASSED',
      run: () => {
        const picked = DatabaseStateVerifier._selectTargetName([hint], cols);
        return { status: picked === expected ? 'PASSED' : 'BEHAVIORAL_FAILURE' };
      },
    });
  }
  // 9. 6 Brevo/provider error classification scenarios
  const provCases = [
    ['brevo', 401, 'unrecognised IP address 203.0.113.10', 'IP_NOT_AUTHORIZED'],
    ['brevo', 401, 'unrecognised IP address 2409:40d0::1', 'IP_NOT_AUTHORIZED'],
    ['brevo', 401, 'API key expired', 'API_KEY_EXPIRED'],
    ['brevo', 401, 'API key revoked', 'API_KEY_REVOKED'],
    ['brevo', 401, 'Key not found', 'INVALID_API_KEY'],
    ['generic', 429, 'Rate limit', 'RATE_LIMITED'],
  ];
  for (const [p, st, msg, code] of provCases) {
    cases.push({
      id: `PROV-${code}-${st}`,
      truth: 'PASSED',
      run: () => {
        const res = ExternalServiceConnectivityService.classifyProviderHttpError({ provider: p, httpStatus: st, message: msg });
        return { status: res.errorCode === code ? 'PASSED' : 'BEHAVIORAL_FAILURE' };
      },
    });
  }
  // 10. 10 TestResult.toJSON serialization contract scenarios
  for (let i = 1; i <= 10; i++) {
    cases.push({
      id: `SER-${i}`,
      truth: 'PASSED',
      run: () => {
        const tr = new TestResult({ scenarioId: `SER-${i}`, status: 'PASSED', toolCalls: [], executionTimeMs: 10 });
        const json = tr.toJSON();
        return { status: typeof tr.toJSON === 'function' && Array.isArray(json.toolCalls) ? 'PASSED' : 'BEHAVIORAL_FAILURE' };
      },
    });
  }
  return cases;
}

test('104-scenario controlled benchmark achieves 0% FP, 0% FN, 100% repeatability across 2 consecutive runs', () => {
  const cases = makeCases();
  assert.ok(cases.length >= 100, `Expected >= 100 cases, got ${cases.length}`);

  const runOnce = () => {
    let fp = 0, fn = 0;
    const outcomes = [];
    for (const c of cases) {
      const actual = c.run();
      outcomes.push(actual.status);
      if (c.truth === 'BEHAVIORAL_FAILURE' && actual.status === 'PASSED') fn++;
      if (c.truth === 'PASSED' && actual.status === 'BEHAVIORAL_FAILURE') fp++;
      assert.equal(actual.status, c.truth, `Case ${c.id} expected ${c.truth}, got ${actual.status}`);
    }
    return { fp, fn, outcomes, metrics: DeterministicAssertionEngine.computeReliabilityMetrics(outcomes.map(status => ({ status }))) };
  };

  const r1 = runOnce();
  const r2 = runOnce();
  assert.equal(r1.fp, 0);
  assert.equal(r1.fn, 0);
  assert.deepEqual(r1.outcomes, r2.outcomes);
  console.log('BENCHMARK_104_SUMMARY:', JSON.stringify({
    totalScenarios: cases.length,
    falsePositives: r1.fp,
    falseNegatives: r1.fn,
    repeatabilityPct: 100,
    metrics: r1.metrics,
  }));
});
