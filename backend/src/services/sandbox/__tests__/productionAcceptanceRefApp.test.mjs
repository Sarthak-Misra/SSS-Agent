import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { SchemaConstraintExtractor } from '../schemaConstraintExtractor.js';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';
import { DeterministicAssertionEngine } from '../deterministicAssertionEngine.js';
import { DatabaseStateVerifier } from '../databaseStateVerifier.js';
import { DeclarativePrerequisiteEngine } from '../declarativePrerequisiteEngine.js';

test('SchemaConstraintExtractor extracts enums/required/refs & blocks invalid enum (S2H-006 repro)', () => {
  const src = `
    const InsurancePolicySchema = new mongoose.Schema({
      patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true },
      providerName: { type: String, required: true },
      policyType: { type: String, enum: ['Individual', 'Family', 'Corporate', 'Government'], required: true },
    });
    export default mongoose.model('InsurancePolicy', InsurancePolicySchema);
  `;
  const schema = SchemaConstraintExtractor.extractFromSource(src, 'InsurancePolicy');
  assert.equal(schema.modelName, 'InsurancePolicy');
  assert.equal(schema.collectionName, 'insurancepolicies');
  assert.deepEqual(schema.fields.policyType.enum, ['Individual', 'Family', 'Corporate', 'Government']);
  assert.equal(schema.fields.patientId.ref, 'Patient');

  // Positive scenario with invalid enum "Health" MUST be blocked pre-execution
  const bad = ScenarioReadinessGate.validate({
    title: 'Create insurance policy',
    categoryGroup: 'Normal',
    userInput: 'POST /api/insurance {"patientId":"67a1b2c3d4e5000000000001","providerName":"BlueShield","policyType":"Health"}',
    expectedStatuses: [201],
    expectedDbOutcome: 'ADDED',
    schemaConstraints: schema,
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(bad.ready, false);
  assert.ok(bad.errors.some(e => e.code === 'SCHEMA_ENUM_MISMATCH'));

  // Positive scenario with allowed enum "Family" MUST pass validation
  const good = ScenarioReadinessGate.validate({
    title: 'Create insurance policy',
    categoryGroup: 'Normal',
    userInput: 'POST /api/insurance {"patientId":"67a1b2c3d4e5000000000001","providerName":"BlueShield","policyType":"Family"}',
    expectedStatuses: [201],
    expectedDbOutcome: 'ADDED',
    schemaConstraints: schema,
    assertions: [{ target: 'status', type: 'equal' }],
  });
  assert.equal(good.ready, true);
});

test('Controlled reference app verifies all 5 auth intents (public, auth, 401, 403 wrong-role, cross-tenant)', async () => {
  const parents = new Map();
  let seq = 1;

  const server = http.createServer(async (req, res) => {
    const auth = req.headers.authorization || '';
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && req.url === '/api/public') return send(200, { ok: true });
    if (req.method === 'GET' && req.url === '/api/protected') {
      if (!auth) return send(401, { message: 'Not authorized, no token' });
      if (auth === 'Bearer hospital') return send(200, { ok: true, role: 'hospital' });
      return send(403, { message: 'Not authorized as a Hospital or Admin' });
    }
    if (req.method === 'POST' && req.url === '/api/parents') {
      if (auth !== 'Bearer hospitalA') return send(403, { message: 'Forbidden' });
      const id = `parent-${seq++}`;
      parents.set(id, { id, owner: 'hospitalA' });
      return send(201, { _id: id, owner: 'hospitalA' });
    }
    if (req.method === 'DELETE' && req.url.startsWith('/api/parents/')) {
      const id = req.url.split('/').pop();
      const rec = parents.get(id);
      if (!rec) return send(404, { message: 'Not found' });
      if (auth !== `Bearer ${rec.owner}`) return send(403, { message: 'Cross-tenant access denied' });
      parents.delete(id);
      return send(200, { deleted: true });
    }
    return send(404, { message: 'Unknown route' });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Public request -> PASSED
    const rPub = await fetch(`${baseUrl}/api/public`);
    assert.equal(DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [200], mustContain: ['ok'] },
      httpStatus: rPub.status,
      responseBody: await rPub.text(),
    }).status, 'PASSED');

    // 2. Authorized request -> PASSED
    const rAuth = await fetch(`${baseUrl}/api/protected`, { headers: { Authorization: 'Bearer hospital' } });
    assert.equal(DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [200], mustContain: ['hospital'] },
      httpStatus: rAuth.status,
      responseBody: await rAuth.text(),
    }).status, 'PASSED');

    // 3. Unauthenticated negative test -> expected 401 -> PASSED
    const r401 = await fetch(`${baseUrl}/api/protected`);
    assert.equal(DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [401], mustContain: ['no token'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: r401.status,
      responseBody: await r401.text(),
      dbOutcome: 'UNCHANGED',
    }).status, 'PASSED');

    // 4. Wrong-role negative test -> expected 403 -> PASSED (S2H-007 repro)
    const r403 = await fetch(`${baseUrl}/api/protected`, { headers: { Authorization: 'Bearer patient' } });
    assert.equal(DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [403], mustContain: ['Not authorized'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: r403.status,
      responseBody: await r403.text(),
      dbOutcome: 'UNCHANGED',
    }).status, 'PASSED');

    // 5. Multi-step prerequisite + cross-tenant 403 test -> PASSED
    const prereqRes = await DeclarativePrerequisiteEngine.executePlan({
      steps: [{ id: 'p1', method: 'POST', endpoint: '/api/parents', role: 'hospitalA', extract: { id: '_id' } }],
      baseUrl,
      authHeadersByRole: { hospitalA: { Authorization: 'Bearer hospitalA' }, hospitala: { Authorization: 'Bearer hospitalA' } },
    });
    assert.equal(prereqRes.ok, true, JSON.stringify(prereqRes));
    assert.equal(prereqRes.context.p1.id, 'parent-1');

    const boundRes = DeclarativePrerequisiteEngine.resolveBindings('/api/parents/{{p1.id}}', prereqRes.context);
    assert.equal(boundRes.ok, true);
    const rCross = await fetch(`${baseUrl}${boundRes.value}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer hospitalB' },
    });
    assert.equal(DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [403], mustContain: ['Cross-tenant'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: rCross.status,
      responseBody: await rCross.text(),
      dbOutcome: 'UNCHANGED',
    }).status, 'PASSED');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('DatabaseStateVerifier refuses ambiguous fallback and selects exact collection', () => {
  const existing = ['admins', 'doctors', 'insurancepolicies', 'appointments', 'patients'];
  assert.equal(DatabaseStateVerifier._selectTargetName([], existing), null);
  assert.equal(DatabaseStateVerifier._selectTargetName(['unknown_entity'], existing), null);
  assert.equal(DatabaseStateVerifier._selectTargetName(['insurancepolicies'], existing), 'insurancepolicies');
  assert.equal(DatabaseStateVerifier._selectTargetName(['doctors'], existing), 'doctors');
});

test('RUN-1316-style zero valid behavioral outcomes produces passRate null (N/A) and 0% coverage', () => {
  const m = DeterministicAssertionEngine.computeReliabilityMetrics([
    { status: 'INVALID_TEST_SETUP' },
    { status: 'INVALID_TEST_SETUP' },
    { status: 'REQUIRES_REVIEW' },
    { status: 'INTERRUPTED' },
  ]);
  assert.equal(m.validBehavioral, 0);
  assert.equal(m.passRate, null);
  assert.equal(m.passRateDisplay, 'N/A');
  assert.equal(m.coveragePct, 0);
});
