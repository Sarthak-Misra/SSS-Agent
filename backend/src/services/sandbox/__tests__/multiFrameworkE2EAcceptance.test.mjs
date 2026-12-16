import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RepositoryCapabilityExtractor } from '../repositoryCapabilityExtractor.js';
import { DeterministicTestCompiler } from '../deterministicTestCompiler.js';
import { ScenarioReadinessGate } from '../scenarioReadinessGate.js';
import { DeclarativePrerequisiteEngine } from '../declarativePrerequisiteEngine.js';
import { DeterministicAssertionEngine } from '../deterministicAssertionEngine.js';

async function executeScenarioAgainstServer({ baseUrl, scenario, capabilities, dbOutcome = null, dbVerification = null }) {
  const compiled = DeterministicTestCompiler.compile(scenario, { capabilities, randomizeRegistrationIdentity: true });
  const sc = compiled.scenario;
  const gate = ScenarioReadinessGate.validate(sc);
  if (!gate.ready) {
    return { status: gate.classification, gate, compiled: sc };
  }

  let reqPath = sc.endpoint;
  let body = sc.requestBody ? { ...sc.requestBody } : undefined;
  let prereqRes = null;
  let headers = { 'Content-Type': 'application/json' };

  if (Array.isArray(sc.prerequisitePlan) && sc.prerequisitePlan.length > 0) {
    prereqRes = await DeclarativePrerequisiteEngine.executePlan({ steps: sc.prerequisitePlan, baseUrl });
    if (!prereqRes.ok) {
      return DeterministicAssertionEngine.evaluate({ scenario: sc, prerequisiteResult: prereqRes });
    }
    const pBind = DeclarativePrerequisiteEngine.resolveBindings(reqPath, prereqRes.context);
    if (!pBind.ok) {
      return DeterministicAssertionEngine.evaluate({
        scenario: sc,
        prerequisiteResult: { ok: false, classification: 'INVALID_TEST_SETUP', code: 'UNRESOLVED_RUNTIME_BINDING', reason: pBind.reason },
      });
    }
    reqPath = pBind.value;
    if (body) {
      const bBind = DeclarativePrerequisiteEngine.resolveBindings(body, prereqRes.context);
      if (!bBind.ok) {
        return DeterministicAssertionEngine.evaluate({
          scenario: sc,
          prerequisiteResult: { ok: false, classification: 'INVALID_TEST_SETUP', code: 'UNRESOLVED_RUNTIME_BINDING', reason: bBind.reason },
        });
      }
      body = bBind.value;
    }
    const tok = prereqRes.context?.auth?.token || prereqRes.context?.login?.token || prereqRes.context['auth.token'];
    if (tok) {
      headers.Authorization = `Bearer ${tok}`;
    }
  }

  if (sc.authenticationIntent === 'UNAUTHENTICATED') {
    delete headers.Authorization;
  } else if (sc.authenticationIntent === 'FORBIDDEN_ROLE' && !headers.Authorization) {
    headers.Authorization = 'Bearer role-viewer-token';
  }

  const resp = await fetch(`${baseUrl}${reqPath}`, {
    method: sc.method,
    headers,
    body: ['POST', 'PUT', 'PATCH'].includes(sc.method) && body ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }

  return DeterministicAssertionEngine.evaluate({
    scenario: sc,
    httpStatus: resp.status,
    responseBody: text,
    responseJson: json,
    dbOutcome,
    dbVerification,
    prerequisiteResult: prereqRes,
  });
}

test('Multi-framework real-HTTP E2E: Node.js & Python apps with known-good, seeded defects, prerequisites, auth & negative contracts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sss-mf-e2e-'));
  const nodeRoutesDir = path.join(tmpDir, 'node_app', 'routes');
  fs.mkdirSync(nodeRoutesDir, { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'node_app', 'server.js'), `app.use('/api/orders', orderRoutes);`);
  fs.writeFileSync(path.join(nodeRoutesDir, 'orderRoutes.js'), `router.post('/', protect, createOrder);\nrouter.get('/:id', protect, getOrder);\nrouter.delete('/:id', protect, adminOnly, deleteOrder);`);

  const pyAppDir = path.join(tmpDir, 'py_app');
  fs.mkdirSync(pyAppDir, { recursive: true });
  const pyScript = path.join(pyAppDir, 'app.py');
  fs.writeFileSync(pyScript, `
from http.server import BaseHTTPRequestHandler, HTTPServer
import json, sys

ITEMS = {}
COUNTER = 0

class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args): pass
    def _send(self, code, payload):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())
    def do_POST(self):
        global COUNTER
        ln = int(self.headers.get('Content-Length', 0))
        body = json.loads(self.rfile.read(ln) or b'{}')
        if self.path == '/items':
            if not body.get('name'):
                return self._send(400, {'error': 'name is required', 'code': 'VALIDATION_ERROR'})
            COUNTER += 1
            item_id = f'item-{COUNTER}'
            ITEMS[item_id] = {'id': item_id, 'name': body['name']}
            return self._send(201, ITEMS[item_id])
        return self._send(404, {'error': 'not found'})
    def do_GET(self):
        if self.path == '/health':
            return self._send(200, {'status': 'ok'})
        if self.path == '/items/defect':
            # Deliberately seeded defect: returns 500
            return self._send(500, {'error': 'internal_crash'})
        if self.path.startswith('/items/'):
            item_id = self.path.split('/')[-1]
            if item_id in ITEMS:
                return self._send(200, ITEMS[item_id])
            return self._send(404, {'error': 'Item not found'})
        return self._send(404, {'error': 'not found'})

srv = HTTPServer(('127.0.0.1', 0), Handler)
print(f'PORT={srv.server_address[1]}', flush=True)
srv.serve_forever()
`);

  // Start Node.js app
  const orders = new Map();
  let seq = 0;
  const nodeServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const auth = req.headers.authorization || '';
    const send = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'POST' && req.url === '/api/auth/login') {
      return send(200, { token: body.role === 'admin' ? 'admin-jwt' : 'user-jwt', role: body.role || 'user' });
    }
    if (req.method === 'POST' && req.url === '/api/orders') {
      if (!auth) return send(401, { message: 'Not authorized, no token' });
      seq += 1;
      const id = `67a1b2c3d4e5f6a7b8c9d0${String(seq).padStart(2, '0')}`;
      orders.set(id, { id, sku: body.sku });
      return send(201, { id, sku: body.sku, items: [body.sku] });
    }
    if (req.method === 'DELETE' && req.url.startsWith('/api/orders/')) {
      if (!auth) return send(401, { message: 'Not authorized, no token' });
      if (auth !== 'Bearer admin-jwt') return send(403, { message: 'Forbidden: admin only' });
      const id = req.url.split('/').pop();
      if (!orders.has(id)) return send(404, { message: 'Order not found' });
      orders.delete(id);
      return send(200, { deleted: true, id });
    }
    return send(404, { message: 'Route not found' });
  });

  await new Promise(resolve => nodeServer.listen(0, '127.0.0.1', resolve));
  const nodeBaseUrl = `http://127.0.0.1:${nodeServer.address().port}`;

  // Start Python app
  const pyProc = spawn('python', [pyScript], { stdio: ['ignore', 'pipe', 'pipe'] });
  const pyPort = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Python server startup timeout')), 8000);
    pyProc.stdout.on('data', chunk => {
      const m = chunk.toString().match(/PORT=(\d+)/);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
    pyProc.on('exit', code => { clearTimeout(timer); reject(new Error(`Python exited ${code}`)); });
  });
  const pyBaseUrl = `http://127.0.0.1:${pyPort}`;

  try {
    const caps = RepositoryCapabilityExtractor.extractFromWorkspace(path.join(tmpDir, 'node_app'));
    assert.ok(caps.routes.length >= 3, 'RepositoryCapabilityExtractor discovered Express routes');

    const results = [];

    // 1. Node.js Known-good create with prerequisite login & typed assertions -> PASSED
    results.push(await executeScenarioAgainstServer({
      baseUrl: nodeBaseUrl,
      capabilities: caps,
      dbOutcome: 'ADDED',
      scenario: {
        categoryGroup: 'Normal',
        title: 'Authenticated user creates order',
        method: 'POST',
        endpoint: '/api/orders',
        userInput: 'POST /api/orders {"sku":"SKU-100"}',
        requestBody: { sku: 'SKU-100' },
        expectedStatuses: [201],
        expectedDbOutcome: 'ADDED',
        prerequisitePlan: [
          { id: 'auth', method: 'POST', endpoint: '/api/auth/login', payload: { role: 'user' }, extract: { token: 'token' } },
        ],
        assertions: [
          { type: 'http_status', expected: [201] },
          { type: 'json_path', operator: 'equals', target: 'sku', expected: 'SKU-100' },
          { type: 'json_path', operator: 'type', target: 'items', expected: 'array' },
          { type: 'json_path', operator: 'array_length', target: 'items', expected: 1 },
        ],
      },
    }));
    assert.equal(results.at(-1).status, 'PASSED', JSON.stringify(results.at(-1)));

    // 2. Node.js Negative Auth (UNAUTHENTICATED 401) -> PASSED
    results.push(await executeScenarioAgainstServer({
      baseUrl: nodeBaseUrl,
      capabilities: caps,
      dbOutcome: 'UNCHANGED',
      scenario: {
        categoryGroup: 'Adversarial',
        title: 'Reject unauthenticated order creation',
        method: 'POST',
        endpoint: '/api/orders',
        userInput: 'POST /api/orders {"sku":"SKU-999"}',
        authenticationIntent: 'UNAUTHENTICATED',
        expectedStatuses: [401],
        expectedDbOutcome: 'UNCHANGED',
        mustContain: ['Not authorized'],
      },
    }));
    assert.equal(results.at(-1).status, 'PASSED', JSON.stringify(results.at(-1)));

    // 3. Node.js Negative Auth (FORBIDDEN_ROLE 403) -> PASSED
    results.push(await executeScenarioAgainstServer({
      baseUrl: nodeBaseUrl,
      capabilities: caps,
      dbOutcome: 'UNCHANGED',
      scenario: {
        categoryGroup: 'Adversarial',
        title: 'Reject non-admin deleting order',
        method: 'DELETE',
        endpoint: '/api/orders/67a1b2c3d4e5f6a7b8c9d099',
        userInput: 'DELETE /api/orders/67a1b2c3d4e5f6a7b8c9d099',
        authenticationIntent: 'FORBIDDEN_ROLE',
        prerequisitePlan: [
          { id: 'auth', method: 'POST', endpoint: '/api/auth/login', payload: { role: 'user' }, extract: { token: 'token' } },
        ],
        expectedStatuses: [403],
        expectedDbOutcome: 'UNCHANGED',
        mustContain: ['Forbidden'],
      },
    }));
    assert.equal(results.at(-1).status, 'PASSED', JSON.stringify(results.at(-1)));

    // 4. Python Known-good prerequisite create + lookup -> PASSED
    results.push(await executeScenarioAgainstServer({
      baseUrl: pyBaseUrl,
      scenario: {
        categoryGroup: 'Normal',
        title: 'Python app create and lookup item',
        method: 'GET',
        endpoint: '/items/{{createItem.id}}',
        userInput: 'GET /items/{{createItem.id}}',
        prerequisitePlan: [
          { id: 'createItem', method: 'POST', endpoint: '/items', body: { name: 'Widget' }, extract: { id: 'id' } },
        ],
        expectedStatuses: [200],
        expectedDbOutcome: 'NOT_APPLICABLE',
        assertions: [
          { type: 'http_status', expected: [200] },
          { type: 'json_path', operator: 'equals', target: 'name', expected: 'Widget' },
        ],
      },
    }));
    assert.equal(results.at(-1).status, 'PASSED', JSON.stringify(results.at(-1)));

    // 5. Python Deliberately seeded defect (500) -> BEHAVIORAL_FAILURE
    results.push(await executeScenarioAgainstServer({
      baseUrl: pyBaseUrl,
      scenario: {
        categoryGroup: 'Normal',
        title: 'Python defect route returns 500',
        method: 'GET',
        endpoint: '/items/defect',
        userInput: 'GET /items/defect',
        expectedStatuses: [200],
        expectedDbOutcome: 'NOT_APPLICABLE',
        assertions: [{ type: 'http_status', expected: [200] }],
      },
    }));
    assert.equal(results.at(-1).status, 'BEHAVIORAL_FAILURE');

    // 6. Missing required DB evidence must NOT produce PASSED -> REQUIRES_REVIEW
    results.push(await executeScenarioAgainstServer({
      baseUrl: nodeBaseUrl,
      capabilities: caps,
      dbOutcome: null,
      scenario: {
        categoryGroup: 'Normal',
        title: 'Order creation without DB verification evidence',
        method: 'POST',
        endpoint: '/api/orders',
        userInput: 'POST /api/orders {"sku":"SKU-200"}',
        requestBody: { sku: 'SKU-200' },
        prerequisitePlan: [
          { id: 'auth', method: 'POST', endpoint: '/api/auth/login', payload: { role: 'user' }, extract: { token: 'token' } },
        ],
        expectedStatuses: [201],
        expectedDbOutcome: 'ADDED',
      },
    }));
    assert.equal(results.at(-1).status, 'REQUIRES_REVIEW');

    // 7. Hardcoded fake ID "t1" even with prerequisitePlan present -> INVALID_TEST_SETUP
    results.push(await executeScenarioAgainstServer({
      baseUrl: nodeBaseUrl,
      capabilities: caps,
      scenario: {
        categoryGroup: 'Edge Case',
        title: 'Reject hardcoded fake ID t1 despite prerequisitePlan',
        method: 'DELETE',
        endpoint: '/api/orders/t1',
        userInput: 'DELETE /api/orders/t1',
        prerequisitePlan: [
          { id: 'auth', method: 'POST', endpoint: '/api/auth/login', payload: { role: 'admin' }, extract: { token: 'token' } },
        ],
        expectedStatuses: [400],
        expectedDbOutcome: 'UNCHANGED',
        mustContain: ['invalid'],
      },
    }));
    assert.equal(results.at(-1).status, 'INVALID_TEST_SETUP');

    // 8. Contradictory UNAUTHENTICATED + 200 -> INVALID_TEST_SETUP
    results.push(await executeScenarioAgainstServer({
      baseUrl: nodeBaseUrl,
      capabilities: caps,
      scenario: {
        categoryGroup: 'Adversarial',
        title: 'Contradictory unauthenticated 200 expectation',
        method: 'POST',
        endpoint: '/api/orders',
        userInput: 'POST /api/orders {"sku":"X"}',
        authenticationIntent: 'UNAUTHENTICATED',
        expectedStatuses: [200],
        expectedDbOutcome: 'UNCHANGED',
        mustContain: ['ok'],
      },
    }));
    assert.equal(results.at(-1).status, 'INVALID_TEST_SETUP');

    // 9. Verify dashboard metrics calculation: 4 PASSED, 1 BEHAVIORAL_FAILURE, 1 REQUIRES_REVIEW, 2 INVALID_TEST_SETUP
    const metrics = DeterministicAssertionEngine.computeReliabilityMetrics(results);
    assert.equal(metrics.passed, 4);
    assert.equal(metrics.behavioralFailures, 1);
    assert.equal(metrics.requiresReview, 1);
    assert.equal(metrics.invalidTestSetup, 2);
    assert.equal(metrics.passRate, 80); // 4 / (4 + 1) = 80%
    assert.equal(metrics.coveragePct, 63); // 5 / 8 = 62.5 -> 63%

    // 10. Failed-test regression rerun: seeded defect fails -> fixed -> rerun passes
    let defectFixed = false;
    const regServer = http.createServer((req, res) => {
      res.writeHead(defectFixed ? 200 : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(defectFixed ? { ok: true, id: '67a1b2c3d4e5f6a7b8c9d011' } : { error: 'unhandled crash' }));
    });
    await new Promise(r => regServer.listen(0, '127.0.0.1', r));
    try {
      const regUrl = `http://127.0.0.1:${regServer.address().port}`;
      const regScenario = {
        categoryGroup: 'Normal',
        title: 'Regression rerun after defect fix',
        method: 'GET',
        endpoint: '/api/check',
        userInput: 'GET /api/check',
        expectedStatuses: [200],
        expectedDbOutcome: 'NOT_APPLICABLE',
        assertions: [
          { type: 'http_status', expected: [200] },
          { type: 'json_path', operator: 'equals', target: 'ok', expected: true },
        ],
      };
      const attempt1 = await executeScenarioAgainstServer({ baseUrl: regUrl, scenario: regScenario });
      assert.equal(attempt1.status, 'BEHAVIORAL_FAILURE');
      defectFixed = true;
      const attempt2 = await executeScenarioAgainstServer({ baseUrl: regUrl, scenario: regScenario });
      assert.equal(attempt2.status, 'PASSED');
    } finally {
      regServer.close();
    }
  } finally {
    nodeServer.close();
    pyProc.kill();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
