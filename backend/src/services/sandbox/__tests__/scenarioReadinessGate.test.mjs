import assert from 'node:assert/strict';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';
import { DeterministicAssertionEngine, RESULT_STATUSES } from '../deterministicAssertionEngine.js';

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
};

test('1. Prohibits zero-assertion PASSED (ACC-MXP5VK5M-1 regression)', () => {
  const ev = DeterministicAssertionEngine.evaluate({
    scenario: { expectedStatuses: [] },
    httpStatus: 400,
    responseBody: '{"message":"Please provide all required hospital registration fields"}',
  });
  assert.equal(ev.status, RESULT_STATUSES.INVALID_TEST_SETUP);
  assert.equal(ev.classification, 'MISSING_ASSERTIONS');
});

test('2. ScenarioReadinessGate blocks missing expectedStatuses', () => {
  const res = ScenarioReadinessGate.validate({
    title: 'Register hospital',
    userInput: 'POST /api/auth/hospital/signup {}',
    expectedDbOutcome: 'ADDED',
  });
  assert.equal(res.ready, false);
  assert.ok(res.errors.some(e => e.code === 'MISSING_EXPECTED_STATUSES'));
});

test('3. ScenarioReadinessGate blocks missing assertions', () => {
  const res = ScenarioReadinessGate.validate({
    title: 'Check doctor list',
    userInput: 'GET /api/doctor',
    expectedStatuses: [200],
  });
  assert.equal(res.ready, false);
  assert.ok(res.errors.some(e => e.code === 'MISSING_ASSERTIONS'));
});

test('4. ScenarioReadinessGate blocks duplicate test with empty prerequisitePlan (ACC-MXP5VKCI-5)', () => {
  const res = ScenarioReadinessGate.validate({
    title: 'Validate duplicate walk-in appointment collision',
    userInput: 'POST /api/appointment/walkin {}',
    expectedStatuses: [400],
    mustContain: ['duplicate'],
    prerequisitePlan: [],
  });
  assert.equal(res.ready, false);
  assert.ok(res.errors.some(e => e.code === 'MISSING_PREREQUISITE_PLAN'));
});

test('5. ScenarioReadinessGate blocks hardcoded placeholder /123 without prerequisitePlan (ACC-MXP5VKE4-6)', () => {
  const res = ScenarioReadinessGate.validate({
    title: 'Validate rejection of unsupported template variables',
    userInput: 'PUT /api/email-templates/123 {}',
    expectedStatuses: [400],
    mustContain: ['unsupported'],
    prerequisitePlan: [],
  });
  assert.equal(res.ready, false);
  assert.ok(res.errors.some(e => e.code === 'PLACEHOLDER_IDENTIFIER_FORBIDDEN'));
});

test('6. ScenarioReadinessGate blocks positive scenario expecting 4xx', () => {
  const res = ScenarioReadinessGate.validate({
    categoryGroup: 'Normal',
    title: 'Create doctor profile',
    userInput: 'POST /api/hospital/doctor {}',
    expectedStatuses: [400],
    expectedDbOutcome: 'UNCHANGED',
  });
  assert.equal(res.ready, false);
  assert.ok(res.errors.some(e => e.code === 'POSITIVE_EXPECTS_ERROR'));
});

test('7. ScenarioReadinessGate warns on weak negative 4xx test lacking reason assertion', () => {
  const res = ScenarioReadinessGate.validate({
    title: 'Bad input test',
    userInput: 'POST /api/items {}',
    expectedStatuses: [400],
    expectedDbOutcome: 'UNCHANGED',
    strictNegativeAssertions: true,
  });
  assert.equal(res.ready, false);
  assert.equal(res.classification, 'INVALID_TEST_SETUP');
  assert.ok(res.errors.some(e => e.code === 'WEAK_NEGATIVE_ASSERTION'));
});

test('8. ScenarioReadinessGate accepts complete scenario with prerequisitePlan & assertions', () => {
  const res = ScenarioReadinessGate.validate({
    categoryGroup: 'Edge Case',
    title: 'Validate duplicate walk-in appointment collision',
    userInput: 'POST /api/appointment/walkin {"hospitalId":"{{hospital.id}}"}',
    expectedStatuses: [400],
    mustContain: ['duplicate'],
    expectedDbOutcome: 'UNCHANGED',
    prerequisitePlan: [
      { id: 'hospital', method: 'POST', endpoint: '/api/auth/hospital/signup', body: {}, extract: { id: '_id' } },
    ],
  });
  assert.equal(res.ready, true);
  assert.equal(res.classification, 'READY');
});

test('9. ScenarioReadinessGate.validateBatch flags unmet category distribution', () => {
  const batch = ScenarioReadinessGate.validateBatch([
    {
      categoryGroup: 'Normal',
      title: 'List doctors',
      userInput: 'GET /api/doctor',
      expectedStatuses: [200],
      expectedDbOutcome: 'UNCHANGED',
    },
  ], { normal: 3, edge_case: 3, failure: 2, adversarial: 2 });
  assert.equal(batch.ready.length, 1);
  assert.equal(batch.distributionOk, false);
});

console.log(`\nALL ${passed}/${passed} SCENARIO READINESS GATE REGRESSION TESTS PASSED.`);
