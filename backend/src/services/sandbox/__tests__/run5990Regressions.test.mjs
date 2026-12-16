import assert from 'node:assert/strict';
import test from 'node:test';
import { DeterministicTestCompiler } from '../deterministicTestCompiler.js';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';

test('TC-01: positive signup randomizes reused email to prevent duplicate collision', () => {
  const res = DeterministicTestCompiler.compile({
    title: 'Patient Registration with Valid Data',
    categoryGroup: 'Normal',
    userInput: 'POST /api/auth/patient/signup {"fullName":"John Doe","email":"john.doe@test.local","mobileNumber":"9876543210","password":"SecurePass123!"}',
  });
  assert.doesNotMatch(res.scenario.userInput, /"john\.doe@test\.local"/);
  assert.match(res.scenario.userInput, /john\.doe\+[a-f0-9]{8}@test\.local/);
});

test('TC-03: rejects hardcoded short patientId "p1" without prerequisitePlan', () => {
  const g = ScenarioReadinessGate.validate({
    title: 'Add New Insurance Policy',
    categoryGroup: 'Normal',
    userInput: 'POST /api/insurance {"patientId":"p1","insurerName":"Global Health"}',
    expectedStatuses: [201],
    expectedDbOutcome: 'ADDED',
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(g.ready, false);
  assert.ok(g.errors.some(e => e.code === 'PLACEHOLDER_IDENTIFIER_FORBIDDEN'));
});

test('TC-04: rejects hardcoded short template ID "t1" without prerequisitePlan', () => {
  const g = ScenarioReadinessGate.validate({
    title: 'Invalid email format in template update',
    userInput: 'POST /api/email-templates/t1/test {"email":"not_an_email"}',
    expectedStatuses: [400],
    expectedDbOutcome: 'UNCHANGED',
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(g.ready, false);
  assert.ok(g.errors.some(e => e.code === 'PLACEHOLDER_IDENTIFIER_FORBIDDEN'));
});

test('TC-05: rejects and normalizes contradictory login expectedDbOutcome ADDED -> UNCHANGED', () => {
  const g = ScenarioReadinessGate.validate({
    title: 'Doctor login with non-existent account',
    userInput: 'POST /api/auth/doctor/login {"email":"none@test.com","password":"any"}',
    expectedStatuses: [404],
    expectedDbOutcome: 'ADDED',
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(g.ready, false);
  assert.ok(g.errors.some(e => e.code === 'CONTRADICTORY_DB_EXPECTATION'));

  const compiled = DeterministicTestCompiler.compile({
    userInput: 'POST /api/auth/doctor/login {"email":"none@test.com","password":"any"}',
    expectedDbOutcome: 'ADDED',
  });
  assert.equal(compiled.scenario.expectedDbOutcome, 'UNCHANGED');
});

test('TC-07: strips literal assertion metadata token "response_body" from mustContain', () => {
  const compiled = DeterministicTestCompiler.compile({
    userInput: 'POST /api/auth/hospital/signup {"hospitalName":"Incomplete"}',
    mustContain: ['response_body', 'required'],
  });
  assert.deepEqual(compiled.scenario.mustContain, ['required']);
});

test('TC-09: rejects hardcoded short doctor ID "doc123" without prerequisitePlan', () => {
  const g = ScenarioReadinessGate.validate({
    title: 'Unauthorized deletion attempt of doctor record',
    userInput: 'DELETE /api/doctor/doc123',
    expectedStatuses: [403],
    expectedDbOutcome: 'UNCHANGED',
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(g.ready, false);
  assert.ok(g.errors.some(e => e.code === 'PLACEHOLDER_IDENTIFIER_FORBIDDEN'));
});
