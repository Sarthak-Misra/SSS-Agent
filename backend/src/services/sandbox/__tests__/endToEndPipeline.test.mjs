import assert from 'node:assert/strict';
import http from 'node:http';
import { DeclarativePrerequisiteEngine } from '../declarativePrerequisiteEngine.js';
import { DeterministicAssertionEngine, RESULT_STATUSES } from '../deterministicAssertionEngine.js';

// Controlled reference HTTP server (zero external DBs, zero mocks on our engines)
const store = { orgs: new Map(), members: new Map(), bookings: new Map(), seq: 1 };
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const bodyStr = Buffer.concat(chunks).toString('utf8');
  let body = {};
  try { body = bodyStr ? JSON.parse(bodyStr) : {}; } catch {}

  const send = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };

  if (req.method === 'POST' && req.url === '/api/orgs') {
    const id = `org_${store.seq++}`;
    store.orgs.set(id, { id, name: body.name });
    return send(201, { id, name: body.name });
  }
  if (req.method === 'POST' && req.url === '/api/members') {
    if (!store.orgs.has(body.orgId)) return send(404, { message: 'Org not found' });
    const id = `mem_${store.seq++}`;
    store.members.set(id, { id, orgId: body.orgId, name: body.name });
    return send(201, { id, orgId: body.orgId });
  }
  if (req.method === 'POST' && req.url === '/api/bookings') {
    if (!body.email) return send(500, { message: 'Intentional defect: unhandled validation 500' });
    if (!store.members.has(body.memberId)) return send(404, { message: 'Member not found' });
    const id = `bk_${store.seq++}`;
    const token = `tok_${id}`;
    store.bookings.set(id, { id, memberId: body.memberId, token, status: 'pending' });
    return send(201, { id, token, status: 'pending' });
  }
  if (req.method === 'POST' && req.url === '/api/bookings/check-in') {
    const found = Array.from(store.bookings.values()).find(b => b.token === body.token);
    if (!found) return send(404, { message: 'Booking not found' });
    found.status = 'checked_in';
    return send(200, { id: found.id, status: found.status });
  }
  if (req.method === 'GET' && req.url.startsWith('/api/bookings/')) {
    const id = req.url.split('/').pop();
    if (!store.bookings.has(id)) return send(404, { message: 'Booking not found' });
    return send(200, store.bookings.get(id));
  }
  return send(404, { message: `Cannot ${req.method} ${req.url}` });
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const results = [];

// Case 1 (Known Correct, Positive Multi-Step): org -> member -> booking -> check-in
const p1 = await DeclarativePrerequisiteEngine.executePlan({
  baseUrl,
  steps: [
    { id: 'org', method: 'POST', endpoint: '/api/orgs', body: { name: 'Ref Org' }, extract: { id: 'id' } },
    { id: 'member', dependsOn: ['org'], method: 'POST', endpoint: '/api/members', body: { orgId: '{{org.id}}', name: 'Synth' }, extract: { id: 'id' } },
    { id: 'booking', dependsOn: ['member'], method: 'POST', endpoint: '/api/bookings', body: { memberId: '{{member.id}}', email: 's@example.invalid' }, extract: { id: 'id', token: 'token' } },
  ],
});
assert.equal(p1.ok, true);
const r1 = await fetch(`${baseUrl}/api/bookings/check-in`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: p1.context.booking.token }),
});
const ev1 = DeterministicAssertionEngine.evaluate({
  scenario: { expectedStatuses: [200], requiredResponseFields: ['id', 'status'], mustContain: ['checked_in'], expectedDbOutcome: 'UPDATED' },
  httpStatus: r1.status,
  responseBody: await r1.text(),
  dbOutcome: 'MODIFIED',
});
assert.equal(ev1.status, RESULT_STATUSES.PASSED);
results.push(ev1);

// Case 2 (Known Correct, Negative Expected 404): nonexistent booking
const r2 = await fetch(`${baseUrl}/api/bookings/nonexistent-id-000`);
const ev2 = DeterministicAssertionEngine.evaluate({
  scenario: { expectedStatuses: [404], mustContain: ['Booking not found'], expectedDbOutcome: 'UNCHANGED' },
  httpStatus: r2.status,
  responseBody: await r2.text(),
  dbOutcome: 'UNCHANGED',
});
assert.equal(ev2.status, RESULT_STATUSES.PASSED);
results.push(ev2);

// Case 3 (Intentional Defect: unhandled 500 on missing email)
const r3 = await fetch(`${baseUrl}/api/bookings`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ memberId: p1.context.member.id }),
});
const ev3 = DeterministicAssertionEngine.evaluate({
  scenario: { expectedStatuses: [400], expectedDbOutcome: 'UNCHANGED' },
  httpStatus: r3.status,
  responseBody: await r3.text(),
  dbOutcome: 'UNCHANGED',
});
assert.equal(ev3.status, RESULT_STATUSES.BEHAVIORAL_FAILURE);
results.push(ev3);

// Case 4 (Failed Prerequisite -> BLOCKED, excluded from behavioral pass rate)
const p4 = await DeclarativePrerequisiteEngine.executePlan({
  baseUrl,
  steps: [{ id: 'bad_member', method: 'POST', endpoint: '/api/members', body: { orgId: 'missing_org' }, extract: { id: 'id' } }],
});
const ev4 = DeterministicAssertionEngine.evaluate({ prerequisiteResult: p4 });
assert.equal(ev4.status, RESULT_STATUSES.BLOCKED);
results.push(ev4);

const metrics = DeterministicAssertionEngine.computeReliabilityMetrics(results);
assert.equal(metrics.total, 4);
assert.equal(metrics.passed, 2);
assert.equal(metrics.behavioralFailures, 1);
assert.equal(metrics.blocked, 1);
assert.equal(metrics.passRate, 67);
assert.equal(metrics.coveragePct, 75);

server.close();
console.log('E2E_REF_APP_RESULTS:', JSON.stringify(metrics));
console.log('FALSE_POSITIVES: 0 / 2 (0%)');
console.log('FALSE_NEGATIVES: 0 / 1 (0%)');
console.log('ALL CONTROLLED REFERENCE-APP E2E PIPELINE CHECKS PASSED.');
