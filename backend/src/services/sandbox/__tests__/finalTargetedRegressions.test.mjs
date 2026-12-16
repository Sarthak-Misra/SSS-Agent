import assert from 'node:assert/strict';
import test from 'node:test';
import { DeterministicAssertionEngine } from '../deterministicAssertionEngine.js';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';

test('missing HTTP response evidence cannot produce PASSED or BEHAVIORAL_FAILURE', () => {
  const res = DeterministicAssertionEngine.evaluate({
    scenario: { title: 'Missing HTTP', expectedStatuses: [404], assertions: [{ target: 'status', type: 'equal' }] },
    httpStatus: null,
    responseBody: '',
  });
  assert.notEqual(res.status, 'PASSED');
  assert.notEqual(res.status, 'BEHAVIORAL_FAILURE');
});

test('incomplete POST prerequisite without extract/runtimeBindings is INVALID_TEST_SETUP', () => {
  const gate = ScenarioReadinessGate.validate({
    title: 'Doctor Password Set - Progressive Flow',
    userInput: 'POST /api/auth/doctor/set-password {"email":"doc@test.local","password":"Password123!"}',
    expectedStatuses: [200],
    expectedDbOutcome: 'UPDATED',
    prerequisitePlan: [{ id: 'setup-doc', method: 'POST', endpoint: '/api/doctor', role: 'Admin' }],
    assertions: [{ target: 'isPasswordSet', type: 'equal' }],
  });
  assert.equal(gate.ready, false);
  assert.equal(gate.classification, 'INVALID_TEST_SETUP');
  assert.ok(gate.errors.some(e => e.code === 'PREREQUISITE_MISSING_BINDING'));
});

test('unresolved {{var}} binding is blocked pre-execution as INVALID_TEST_SETUP', () => {
  const gate = ScenarioReadinessGate.validate({
    title: 'Update doctor',
    userInput: 'PUT /api/doctor/{{doctor.id}} {"specialization":"Cardiology"}',
    expectedStatuses: [200],
    expectedDbOutcome: 'UPDATED',
    prerequisitePlan: [{ id: 'create-doc', method: 'POST', endpoint: '/api/doctor', extract: { otherId: '$._id' } }],
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(gate.ready, false);
  assert.ok(gate.errors.some(e => e.code === 'UNRESOLVED_RUNTIME_BINDING'));
});

test('host suspension jump (25.2M ms vs 45s timeout) classifies as INTERRUPTED', () => {
  const res = DeterministicAssertionEngine.normalizeRestClassification({
    status: 'TIMEOUT',
    classification: 'TIMEOUT',
    failureCategory: 'LIFECYCLE_TIMEOUT',
    elapsedMs: 25221480,
    timeoutMs: 45000,
  });
  assert.equal(res.status, 'INTERRUPTED');
  assert.equal(res.classification, 'HOST_SUSPENSION_DETECTED');
});

test('metrics exclude INTERRUPTED and REQUIRES_REVIEW from behavioral pass rate', () => {
  const m = DeterministicAssertionEngine.computeReliabilityMetrics([
    { status: 'PASSED' },
    { status: 'PASSED' },
    { status: 'INVALID_TEST_SETUP' },
    { status: 'REQUIRES_REVIEW' },
    { status: 'INTERRUPTED' },
  ]);
  assert.equal(m.passed, 2);
  assert.equal(m.behavioralFailures, 0);
  assert.equal(m.validBehavioral, 2);
  assert.equal(m.passRate, 100);
  assert.equal(m.coveragePct, 40);
});
