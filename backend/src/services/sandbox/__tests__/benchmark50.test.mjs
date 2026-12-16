import assert from 'node:assert/strict';
import http from 'node:http';
import { DeclarativePrerequisiteEngine } from '../declarativePrerequisiteEngine.js';
import { DeterministicAssertionEngine, RESULT_STATUSES } from '../deterministicAssertionEngine.js';

// Controlled multi-domain reference HTTP server (zero external DBs, zero mocks)
function createRefServer() {
  const db = { users: new Set(), orgs: new Map(), items: new Map(), bookings: new Map(), seq: 1 };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try { const raw = Buffer.concat(chunks).toString('utf8'); body = raw ? JSON.parse(raw) : {}; } catch {}
    const auth = req.headers.authorization || '';
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

    if (req.method === 'POST' && req.url === '/api/auth/register') {
      if (!body.email || !body.password) return send(400, { message: 'Missing required email or password' });
      if (db.users.has(body.email)) return send(409, { message: 'Duplicate email' });
      db.users.add(body.email);
      return send(201, { id: `usr_${db.seq++}`, email: body.email });
    }
    if (req.method === 'POST' && req.url === '/api/orgs') {
      const id = `org_${db.seq++}`;
      db.orgs.set(id, { id, owner: auth || 'public', name: body.name || 'Org' });
      return send(201, { id });
    }
    if (req.method === 'POST' && req.url === '/api/items') {
      if (!auth) return send(401, { message: 'Not authorized' });
      if (!body.orgId || !db.orgs.has(body.orgId)) return send(404, { message: 'Org not found' });
      if (body.triggerCrash) return send(500, { message: 'Unhandled null dereference' });
      if (!body.title) return send(400, { message: 'Missing title' });
      const id = `item_${db.seq++}`;
      db.items.set(id, { id, orgId: body.orgId, owner: auth, title: body.title });
      return send(201, { id, orgId: body.orgId, title: body.title });
    }
    if (req.method === 'DELETE' && req.url.startsWith('/api/items/')) {
      if (!auth) return send(401, { message: 'Not authorized' });
      const id = req.url.split('/').pop();
      const item = db.items.get(id);
      if (!item) return send(404, { message: 'Item not found' });
      if (item.owner !== auth) return send(403, { message: 'Forbidden cross-tenant delete' });
      db.items.delete(id);
      return send(200, { deleted: true, id });
    }
    if (req.method === 'POST' && req.url === '/api/bookings') {
      if (!auth) return send(401, { message: 'Not authorized' });
      const key = `${body.itemId}:${body.slot}`;
      if (db.bookings.has(key)) return send(400, { message: 'Duplicate booking slot' });
      const id = `bk_${db.seq++}`;
      db.bookings.set(key, { id, itemId: body.itemId, slot: body.slot, token: `qr_${id}`, status: 'pending' });
      return send(201, { id, token: `qr_${id}`, status: 'pending' });
    }
    if (req.method === 'POST' && req.url === '/api/bookings/check-in') {
      const entry = Array.from(db.bookings.values()).find(b => b.token === body.token);
      if (!entry) return send(404, { message: 'Invalid token' });
      entry.status = 'checked_in';
      return send(200, { id: entry.id, status: entry.status });
    }
    if (req.method === 'GET' && req.url.startsWith('/api/orgs/')) {
      const parts = req.url.split('/').filter(Boolean); // api, orgs, orgId, items, itemId
      const item = db.items.get(parts[4]);
      if (!item || item.orgId !== parts[2]) return send(404, { message: 'Nested resource not found' });
      return send(200, item);
    }
    if (req.method === 'POST' && req.url === '/api/buggy-wrong-reason') {
      return send(400, { message: 'Wrong unrelated validation error' });
    }
    return send(404, { message: `Cannot ${req.method} ${req.url}` });
  });
  return server;
}

async function runSuiteOnce() {
  const server = createRefServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const records = []; // { id, expectedStatus, actualStatus }

  const add = (id, expectedStatus, ev) => records.push({ id, expectedStatus, actualStatus: ev.status });

  // 1. 10 Successful CRUD + Multi-step org->item creations
  for (let i = 0; i < 10; i++) {
    const p = await DeclarativePrerequisiteEngine.executePlan({
      baseUrl,
      authHeadersByRole: { owner: { Authorization: `Bearer TOK_${i}` } },
      steps: [{ id: 'org', role: 'owner', method: 'POST', endpoint: '/api/orgs', body: { name: `Org${i}` }, extract: { id: 'id' } }],
    });
    const r = await fetch(`${baseUrl}/api/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer TOK_${i}` },
      body: JSON.stringify({ orgId: p.context.org.id, title: `Item${i}` }),
    });
    add(`CRUD_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [201], requiredResponseFields: ['id', 'title'], expectedDbOutcome: 'ADDED' },
      httpStatus: r.status, responseBody: await r.text(), dbOutcome: 'ADDED',
    }));
  }

  // 2. 6 Missing mandatory fields (expected 400 + UNCHANGED)
  for (let i = 0; i < 6; i++) {
    const r = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `miss${i}@example.invalid` }),
    });
    add(`MISSING_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [400], mustContain: ['Missing required'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: r.status, responseBody: await r.text(), dbOutcome: 'UNCHANGED',
    }));
  }

  // 3. 5 Duplicate registration chains (first 201 prereq -> second 409 UNCHANGED)
  for (let i = 0; i < 5; i++) {
    const email = `dup${i}@example.invalid`;
    const p = await DeclarativePrerequisiteEngine.executePlan({
      baseUrl,
      steps: [{ id: 'u1', method: 'POST', endpoint: '/api/auth/register', body: { email, password: 'Password!1' }, extract: { id: 'id' } }],
    });
    const r = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Password!1' }),
    });
    add(`DUP_REG_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      prerequisiteResult: p,
      scenario: { expectedStatuses: [409], mustContain: ['Duplicate'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: r.status, responseBody: await r.text(), dbOutcome: 'UNCHANGED',
    }));
  }

  // 4. 5 Duplicate bookings + QR check-ins
  for (let i = 0; i < 5; i++) {
    const p = await DeclarativePrerequisiteEngine.executePlan({
      baseUrl,
      authHeadersByRole: { u: { Authorization: 'Bearer BTOK' } },
      steps: [{ id: 'bk', role: 'u', method: 'POST', endpoint: '/api/bookings', body: { itemId: `I_${i}`, slot: '10:00' }, extract: { id: 'id', token: 'token' } }],
    });
    const rDup = await fetch(`${baseUrl}/api/bookings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer BTOK' },
      body: JSON.stringify({ itemId: `I_${i}`, slot: '10:00' }),
    });
    add(`DUP_BK_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      prerequisiteResult: p,
      scenario: { expectedStatuses: [400], mustContain: ['Duplicate booking'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: rDup.status, responseBody: await rDup.text(), dbOutcome: 'UNCHANGED',
    }));
    const rQr = await fetch(`${baseUrl}/api/bookings/check-in`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: p.context.bk.token }),
    });
    add(`QR_CI_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      prerequisiteResult: p,
      scenario: { expectedStatuses: [200], mustContain: ['checked_in'], expectedDbOutcome: 'UPDATED' },
      httpStatus: rQr.status, responseBody: await rQr.text(), dbOutcome: 'MODIFIED',
    }));
  }

  // 5. 4 Cross-tenant authorization 403 checks
  for (let i = 0; i < 4; i++) {
    const p = await DeclarativePrerequisiteEngine.executePlan({
      baseUrl,
      authHeadersByRole: { a: { Authorization: 'Bearer TENANT_A' } },
      steps: [
        { id: 'org', role: 'a', method: 'POST', endpoint: '/api/orgs', body: { name: 'A' }, extract: { id: 'id' } },
        { id: 'item', dependsOn: ['org'], role: 'a', method: 'POST', endpoint: '/api/items', body: { orgId: '{{org.id}}', title: 'OwnedA' }, extract: { id: 'id' } },
      ],
    });
    const r = await fetch(`${baseUrl}/api/items/${p.context.item.id}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer TENANT_B' },
    });
    add(`XTENANT_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      prerequisiteResult: p,
      scenario: { expectedStatuses: [403], mustContain: ['Forbidden'], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: r.status, responseBody: await r.text(), dbOutcome: 'UNCHANGED',
    }));
  }

  // 6. 4 Multiple named IDs in one URL + expected 404
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${baseUrl}/api/orgs/org_missing_${i}/items/item_missing_${i}`);
    add(`EXP_404_${i}`, RESULT_STATUSES.PASSED, DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [404], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: r.status, responseBody: await r.text(), dbOutcome: 'UNCHANGED',
    }));
  }

  // 7. 3 Right status code for wrong reason -> MUST BE BEHAVIORAL_FAILURE
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${baseUrl}/api/buggy-wrong-reason`, { method: 'POST' });
    add(`WRONG_REASON_${i}`, RESULT_STATUSES.BEHAVIORAL_FAILURE, DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [400], mustContain: ['Invalid email format'] },
      httpStatus: r.status, responseBody: await r.text(),
    }));
  }

  // 8. 3 Unexpected 500 crashes -> MUST BE BEHAVIORAL_FAILURE
  for (let i = 0; i < 3; i++) {
    const p = await DeclarativePrerequisiteEngine.executePlan({
      baseUrl,
      authHeadersByRole: { o: { Authorization: 'Bearer OK' } },
      steps: [{ id: 'org', role: 'o', method: 'POST', endpoint: '/api/orgs', body: { name: 'CrashOrg' }, extract: { id: 'id' } }],
    });
    const r = await fetch(`${baseUrl}/api/items`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer OK' },
      body: JSON.stringify({ orgId: p.context.org.id, title: 'X', triggerCrash: true }),
    });
    add(`CRASH_500_${i}`, RESULT_STATUSES.BEHAVIORAL_FAILURE, DeterministicAssertionEngine.evaluate({
      prerequisiteResult: p,
      scenario: { expectedStatuses: [201] },
      httpStatus: r.status, responseBody: await r.text(),
    }));
  }

  // 9. 2 Missing authentication -> MUST BE BLOCKED
  for (let i = 0; i < 2; i++) {
    add(`NO_AUTH_${i}`, RESULT_STATUSES.BLOCKED, DeterministicAssertionEngine.evaluate({
      authResult: { ok: false, code: 'AUTH_NOT_CONFIGURED', reason: 'No synthetic account configured' },
    }));
  }

  // 10. 3 Failed prerequisites -> MUST BE BLOCKED
  for (let i = 0; i < 3; i++) {
    const p = await DeclarativePrerequisiteEngine.executePlan({
      baseUrl,
      authHeadersByRole: { o: { Authorization: 'Bearer OK' } },
      steps: [{ id: 'bad', role: 'o', method: 'POST', endpoint: '/api/items', body: { orgId: 'missing_org', title: 'X' }, extract: { id: 'id' } }],
    });
    add(`BAD_PREREQ_${i}`, RESULT_STATUSES.BLOCKED, DeterministicAssertionEngine.evaluate({ prerequisiteResult: p }));
  }

  // 11. 2 Unexpected DB mutation -> MUST BE BEHAVIORAL_FAILURE
  for (let i = 0; i < 2; i++) {
    add(`UNEXP_DB_${i}`, RESULT_STATUSES.BEHAVIORAL_FAILURE, DeterministicAssertionEngine.evaluate({
      scenario: { expectedStatuses: [400], expectedDbOutcome: 'UNCHANGED' },
      httpStatus: 400, responseBody: '{"message":"Rejected"}', dbOutcome: 'ADDED',
    }));
  }

  server.close();
  return records;
}

const run1 = await runSuiteOnce();
const run2 = await runSuiteOnce();

assert.equal(run1.length, run2.length);
assert.ok(run1.length >= 50, `Expected >=50 scenarios, got ${run1.length}`);

let fp = 0, fn = 0, matches = 0;
for (let i = 0; i < run1.length; i++) {
  if (run1[i].actualStatus === run2[i].actualStatus) matches++;
  if (run1[i].expectedStatus === RESULT_STATUSES.PASSED && run1[i].actualStatus !== RESULT_STATUSES.PASSED) fp++;
  if (run1[i].expectedStatus === RESULT_STATUSES.BEHAVIORAL_FAILURE && run1[i].actualStatus !== RESULT_STATUSES.BEHAVIORAL_FAILURE) fn++;
}

const metrics = DeterministicAssertionEngine.computeReliabilityMetrics(run1.map(r => ({ status: r.actualStatus })));
console.log(JSON.stringify({
  totalScenarios: run1.length,
  metrics,
  falsePositives: fp,
  falseNegatives: fn,
  repeatabilityPct: Math.round((matches / run1.length) * 100),
}));
assert.equal(fp, 0, `Unexpected false positives: ${fp}`);
assert.equal(fn, 0, `Unexpected false negatives: ${fn}`);
assert.equal(matches, run1.length, 'Non-deterministic results detected across runs');
console.log(`ALL ${run1.length} MULTI-DOMAIN REFERENCE SCENARIOS PASSED WITH 0% FP, 0% FN, 100% REPEATABILITY.`);
