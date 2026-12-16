import assert from 'node:assert/strict';
import { DeclarativePrerequisiteEngine } from '../declarativePrerequisiteEngine.js';

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log(`PASS: ${name}`);
};

await test('1. Topological sort orders multi-step dependency chain correctly', () => {
  const res = DeclarativePrerequisiteEngine.resolveExecutionOrder([
    { id: 'appointment', dependsOn: ['hospital', 'doctor'] },
    { id: 'doctor', dependsOn: ['hospital'] },
    { id: 'hospital', dependsOn: [] },
  ]);
  assert.equal(res.ok, true);
  assert.deepEqual(res.ordered.map(s => s.id), ['hospital', 'doctor', 'appointment']);
});

await test('2. Detects circular dependencies and fails closed', () => {
  const res = DeclarativePrerequisiteEngine.resolveExecutionOrder([
    { id: 'a', dependsOn: ['b'] },
    { id: 'b', dependsOn: ['a'] },
  ]);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'CIRCULAR_DEPENDENCY');
});

await test('3. Detects missing step dependency reference', () => {
  const res = DeclarativePrerequisiteEngine.resolveExecutionOrder([
    { id: 'appointment', dependsOn: ['nonexistent'] },
  ]);
  assert.equal(res.ok, false);
  assert.equal(res.code, 'MISSING_DEPENDENCY');
});

await test('4. Binds multiple named identifiers in a single URL path', () => {
  const res = DeclarativePrerequisiteEngine.resolveBindings(
    '/api/hospitals/{{hospitalA.id}}/doctors/{{doctor.id}}/appointments/{{appointment.id}}',
    { hospitalA: { id: 'H1' }, doctor: { id: 'D2' }, appointment: { id: 'A3' } }
  );
  assert.equal(res.ok, true);
  assert.equal(res.value, '/api/hospitals/H1/doctors/D2/appointments/A3');
});

await test('5. Binds dynamic request body and query parameters', () => {
  const body = DeclarativePrerequisiteEngine.resolveBindings(
    { doctorId: '{{doctor.id}}', qrToken: '{{appointment.qrToken}}', notes: 'check-in' },
    { doctor: { id: 'D9' }, appointment: { qrToken: 'QR-XYZ' } }
  );
  assert.equal(body.ok, true);
  assert.deepEqual(body.value, { doctorId: 'D9', qrToken: 'QR-XYZ', notes: 'check-in' });
});

await test('6. Rejects unresolved bindings (fail-closed)', () => {
  const res = DeclarativePrerequisiteEngine.resolveBindings('/api/items/{{missing.id}}', {});
  assert.equal(res.ok, false);
  assert.equal(res.code, 'UNRESOLVED_BINDING');
  assert.deepEqual(res.unresolved, ['missing.id']);
});

await test('7. Preserves literal intentionally nonexistent identifiers', () => {
  const res = DeclarativePrerequisiteEngine.resolveBindings('/api/insurance/000000000000000000000000', {});
  assert.equal(res.ok, true);
  assert.equal(res.value, '/api/insurance/000000000000000000000000');
});

await test('8. Executes multi-step chain with cross-tenant roles & tracks prerequisite mutations', async () => {
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.Authorization, body: init.body });
    if (url.endsWith('/api/hospitals')) {
      return new Response(JSON.stringify({ _id: 'H_OWNER_1' }), { status: 201 });
    }
    if (url.endsWith('/api/doctors')) {
      return new Response(JSON.stringify({ _id: 'DOC_1', hospitalId: 'H_OWNER_1' }), { status: 201 });
    }
    if (url.includes('/api/appointments')) {
      return new Response(JSON.stringify({ _id: 'APP_1', qrToken: 'QR_REAL_99' }), { status: 201 });
    }
    return new Response('{}', { status: 404 });
  };

  const planRes = await DeclarativePrerequisiteEngine.executePlan({
    baseUrl: 'http://127.0.0.1:9999',
    authHeadersByRole: {
      hospitalA: { Authorization: 'Bearer TOKEN_A' },
      patient: { Authorization: 'Bearer TOKEN_P' },
    },
    fetchFn: mockFetch,
    steps: [
      {
        id: 'hospitalA',
        role: 'hospitalA',
        method: 'POST',
        endpoint: '/api/hospitals',
        body: { name: 'Synth A' },
        extract: { id: '_id' },
      },
      {
        id: 'doctor',
        dependsOn: ['hospitalA'],
        role: 'hospitalA',
        method: 'POST',
        endpoint: '/api/doctors',
        body: { hospitalId: '{{hospitalA.id}}' },
        extract: { id: '_id' },
      },
      {
        id: 'appointment',
        dependsOn: ['hospitalA', 'doctor'],
        role: 'patient',
        method: 'POST',
        endpoint: '/api/appointments',
        body: { hospitalId: '{{hospitalA.id}}', doctorId: '{{doctor.id}}' },
        extract: { id: '_id', qrToken: 'qrToken' },
      },
    ],
  });

  assert.equal(planRes.ok, true);
  assert.equal(planRes.context.hospitalA.id, 'H_OWNER_1');
  assert.equal(planRes.context.doctor.id, 'DOC_1');
  assert.equal(planRes.context.appointment.qrToken, 'QR_REAL_99');
  assert.equal(planRes.mutations.length, 3);
  assert.equal(calls[2].auth, 'Bearer TOKEN_P');
});

await test('9. Blocks cleanly when a prerequisite step fails', async () => {
  const mockFetch = async () => new Response('{"message":"Conflict"}', { status: 409 });
  const planRes = await DeclarativePrerequisiteEngine.executePlan({
    baseUrl: 'http://127.0.0.1:9999',
    fetchFn: mockFetch,
    steps: [{ id: 'template', method: 'POST', endpoint: '/api/templates', body: {}, extract: { id: '_id' } }],
  });
  assert.equal(planRes.ok, false);
  assert.equal(planRes.classification, 'BLOCKED');
  assert.equal(planRes.code, 'PREREQUISITE_FAILED');
});

await test('10. Flags missing extracted output as INVALID_TEST_SETUP', async () => {
  const mockFetch = async () => new Response('{"ok":true}', { status: 201 });
  const planRes = await DeclarativePrerequisiteEngine.executePlan({
    baseUrl: 'http://127.0.0.1:9999',
    fetchFn: mockFetch,
    steps: [{ id: 'appt', method: 'POST', endpoint: '/api/appointments', body: {}, extract: { qrToken: 'qrToken' } }],
  });
  assert.equal(planRes.ok, false);
  assert.equal(planRes.classification, 'INVALID_TEST_SETUP');
  assert.equal(planRes.code, 'MISSING_EXTRACTED_OUTPUT');
});

console.log(`\nALL ${passed}/${passed} DECLARATIVE PREREQUISITE ENGINE TESTS PASSED.`);
