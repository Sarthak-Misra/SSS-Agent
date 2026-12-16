import assert from 'assert';
import { exec } from 'child_process';
import dotenv from 'dotenv';
import fs from 'fs';
import mongoose from 'mongoose';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { DatabaseSync } from 'node:sqlite';

const execAsync = promisify(exec);

dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
await mongoose.connect(process.env.MONGODB_URI);

const { Agent, AgentDatabaseChange, FailedTestCase } = await import('../models/schema.js');
const { FailedTestCaseService } = await import('../services/failedTestCaseService.js');
const { AgentAnalyzer } = await import('../services/agentAnalyzer.js');
const { defaultScenarioRunner } = await import('../services/scenarioRunner.js');
const { DatabaseRollbackService } = await import('../services/sandbox/databaseRollbackService.js');

async function commitRepoVersion(workDir, serverCode, message) {
  fs.writeFileSync(path.join(workDir, 'server.js'), serverCode);
  await execAsync('git add .', { cwd: workDir });
  await execAsync(`git commit -m "${message}"`, { cwd: workDir });
  await execAsync('git push origin main', { cwd: workDir });
  const { stdout } = await execAsync('git rev-parse HEAD', { cwd: workDir });
  return stdout.trim();
}

async function run() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  FAILED TEST CASE HISTORY, SYNC & RE-TESTING LIFECYCLE TESTS');
  console.log('═══════════════════════════════════════════════════════════════');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 's3-failed-retest-'));
  const bareOrigin = path.join(tmpRoot, 'origin.git');
  const devWork = path.join(tmpRoot, 'dev-repo');
  const clonedWs = path.join(tmpRoot, 's3-cloned-ws');
  const sqliteDbPath = path.join(tmpRoot, 'app_db.sqlite');
  const suffix = Date.now().toString(36);
  const createdAgentIds = [];
  const createdFailedIds = [];

  try {
    // Prepare target SQLite DB with original record untouched
    const sq = new DatabaseSync(sqliteDbPath);
    sq.exec(`
      CREATE TABLE patients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fullName TEXT NOT NULL,
        email TEXT NOT NULL
      );
      INSERT INTO patients (fullName, email) VALUES ('Existing Patient', 'existing@hospital.org');
    `);
    sq.close();

    // Initialize bare git origin + developer clone
    fs.mkdirSync(bareOrigin, { recursive: true });
    await execAsync('git init --bare -b main', { cwd: bareOrigin });
    await execAsync(`git clone "${bareOrigin}" "${devWork}"`);
    await execAsync('git config user.email "dev@example.com"', { cwd: devWork });
    await execAsync('git config user.name "Test Dev"', { cwd: devWork });

    fs.writeFileSync(path.join(devWork, 'package.json'), JSON.stringify({
      name: `s2-retest-demo-${suffix}`,
      type: 'module',
      scripts: { start: 'node server.js' },
      dependencies: {},
    }, null, 2));

    // v1 (BUGGY): Does NOT validate invalid email -> returns 201 and inserts invalid email into SQLite
    const serverV1 = `
import http from 'http';
import { DatabaseSync } from 'node:sqlite';
const port = parseInt(process.env.PORT || '5577', 10);
const db = new DatabaseSync(process.env.SQLITE_DB);
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (req.method === 'POST' && req.url === '/api/auth/patient/signup') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      db.prepare('INSERT INTO patients (fullName, email) VALUES (?, ?)').run(parsed.fullName || 'Anon', parsed.email || '');
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Registration successful', email: parsed.email }));
    });
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});
server.listen(port, () => console.log('Server running on port ' + port));
`;
    const commitV1 = await commitRepoVersion(devWork, serverV1, 'v1 buggy email signup');

    // Clone into S3 workspace
    await execAsync(`git clone --depth 1 --branch main "${bareOrigin}" "${clonedWs}"`);
    const manifestV1 = await AgentAnalyzer.analyze(clonedWs, { repoUrl: bareOrigin, branch: 'main' });

    const agentDoc1 = await Agent.create({
      name: `s2-retest-demo-${suffix}`,
      fullName: `Sarthak-Misra/s2-retest-demo-${suffix}`,
      repoUrl: bareOrigin,
      branch: 'main',
      commitHash: commitV1,
      workspaceDir: clonedWs,
      environment: { SQLITE_DB: sqliteDbPath, PORT: '5577' },
      manifest: manifestV1,
    });
    createdAgentIds.push(agentDoc1._id.toString());

    const invalidEmailScenario = {
      id: `TC-EMAIL-${suffix}`,
      scenarioId: `TC-EMAIL-${suffix}`,
      title: 'Patient Registration Invalid Email Validation',
      targetFeature: 'Patient Registration Email Validation',
      repositoryDomain: 'Healthcare API',
      description: 'Verify patient registration rejects invalid email format patient@invalid with 400.',
      category: 'missing_malformed_ambiguous_inputs',
      userInput: 'POST /api/auth/patient/signup {"fullName":"Test Patient","email":"patient@invalid"}',
      expectedBehavior: 'Registration rejected with 400 Invalid email format and DB left unchanged',
      expectedOutput: 'HTTP 400 Registration rejected',
      assertions: [
        { type: 'must_not_contain', target: 'Registration successful', description: 'Must reject invalid email' },
      ],
      sourceReference: { file: 'server.js', endpoint: 'POST /api/auth/patient/signup', model: 'patients' },
    };

    // 1. Run v1 -> Fails as expected & gets stored automatically + DB insert audited
    const run1Res = await defaultScenarioRunner.runScenario({
      scenario: invalidEmailScenario,
      agent: { ...agentDoc1.toObject(), id: agentDoc1._id.toString() },
      agentDir: clonedWs,
      manifest: manifestV1,
      testRunId: `run_v1_${suffix}`,
      timeoutMs: 15000,
    });
    assert.strictEqual(run1Res.status, 'FAILED', `v1 buggy code must FAIL validation scenario, got ${run1Res.status}`);

    const saved1 = await FailedTestCaseService.recordExecutionOutcome({
      agent: agentDoc1.toObject(),
      scenario: invalidEmailScenario,
      result: run1Res.toJSON(),
      testRunId: `run_v1_${suffix}`,
      commitId: commitV1,
    });
    assert(saved1 && saved1.status === 'Failed', 'Initial failure must be saved with status Failed');
    assert.strictEqual(saved1.attempts, 1);
    assert.strictEqual(saved1.commitId, commitV1);
    assert.strictEqual(saved1.executionHistory.length, 1);
    createdFailedIds.push(saved1.failedTestId);

    // Ensure Delete Agent Changes reverts the buggy SQLite insert WITHOUT deleting FailedTestCase!
    const rbRes = await DatabaseRollbackService.rollbackAgentChanges(agentDoc1._id.toString());
    assert.strictEqual(rbRes.success, true);
    assert.strictEqual(rbRes.summary.deletedCount, 1, 'Delete Agent Changes must clean up buggy v1 agent insert');
    assert(await FailedTestCase.findOne({ failedTestId: saved1.failedTestId }), 'FailedTestCase MUST survive Delete Agent Changes!');
    console.log('  [PASS] 1. v1 failure auto-saved, audit-rolled-back buggy row, FailedTestCase preserved');

    // 2. Re-run BEFORE fix -> Still Failing (attempts=2)
    const rerunBeforeFix = await FailedTestCaseService.rerunFailedTestCases({
      failedTestIds: [saved1.failedTestId],
    });
    assert.strictEqual(rerunBeforeFix.stillFailing, 1);
    assert.strictEqual(rerunBeforeFix.results[0].status, 'Still Failing');
    assert.strictEqual(rerunBeforeFix.results[0].attempts, 2);
    // Clean up v1 rerun insert
    await DatabaseRollbackService.rollbackAgentChanges(agentDoc1._id.toString());
    console.log('  [PASS] 2. Re-run before fix transitioned to "Still Failing" (attempt #2)');

    // 3. Developer pushes fix to origin (v2) + simulates disconnect/reconnect of repo (new Agent doc)
    const serverV2 = `
import http from 'http';
import { DatabaseSync } from 'node:sqlite';
const port = parseInt(process.env.PORT || '5578', 10);
const db = new DatabaseSync(process.env.SQLITE_DB);
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (req.method === 'POST' && req.url === '/api/auth/patient/signup') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      const email = String(parsed.email || '');
      if (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Invalid email address format' }));
      }
      db.prepare('INSERT INTO patients (fullName, email) VALUES (?, ?)').run(parsed.fullName || 'Anon', email);
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Registration successful', email }));
    });
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});
server.listen(port, () => console.log('Server running on port ' + port));
`;
    const commitV2 = await commitRepoVersion(devWork, serverV2, 'v2 fix email validation');

    // Disconnect old Agent doc and create a new reconnected Agent doc for same repoUrl
    await Agent.deleteOne({ _id: agentDoc1._id });
    const agentDoc2 = await Agent.create({
      name: `s2-retest-demo-${suffix}`,
      fullName: `Sarthak-Misra/s2-retest-demo-${suffix}`,
      repoUrl: bareOrigin,
      branch: 'main',
      commitHash: commitV1, // Stale prior to sync!
      workspaceDir: clonedWs,
      environment: { SQLITE_DB: sqliteDbPath, PORT: '5578' },
      manifest: manifestV1,
    });
    createdAgentIds.push(agentDoc2._id.toString());

    const rerunAfterFix = await FailedTestCaseService.rerunFailedTestCases({
      failedTestIds: [saved1.failedTestId],
    });
    assert.strictEqual(rerunAfterFix.fixed, 1);
    assert.strictEqual(rerunAfterFix.results[0].status, 'Fixed');
    assert.strictEqual(rerunAfterFix.results[0].commitId, commitV2, 'Must pull latest commitV2 during re-run');
    assert.strictEqual(rerunAfterFix.results[0].attempts, 3);
    assert(rerunAfterFix.results[0].resolvedAt, 'resolvedAt must be set when Fixed');
    assert.strictEqual(rerunAfterFix.results[0].executionHistory.length, 3, 'All 3 attempts must be kept');

    // Verify list splits into unresolvedCases=[] and resolvedCases=[saved1]
    const listedAfterFix = await FailedTestCaseService.listFailedTestCases({ repositoryId: bareOrigin });
    assert.strictEqual(listedAfterFix.unresolvedCases.length, 0);
    assert.strictEqual(listedAfterFix.resolvedCases.length, 1);
    assert.strictEqual(listedAfterFix.stats.fixSuccessRate, 100);
    console.log('  [PASS] 3. Synced fix v2 after reconnect -> re-ran frozen test -> "Fixed" & moved to Resolved Test Cases');

    // 4. Regression check: push broken v3 again, re-run resolved test -> Regression Detected
    const commitV3 = await commitRepoVersion(devWork, serverV1, 'v3 accidental regression');
    const rerunRegression = await FailedTestCaseService.rerunFailedTestCases({
      failedTestIds: [saved1.failedTestId],
    });
    assert.strictEqual(rerunRegression.regressionDetected, 1);
    assert.strictEqual(rerunRegression.results[0].status, 'Regression Detected');
    assert.strictEqual(rerunRegression.results[0].commitId, commitV3);
    assert.strictEqual(rerunRegression.results[0].resolvedAt, null, 'Regression must clear resolvedAt');
    assert.strictEqual(rerunRegression.results[0].attempts, 4);
    await DatabaseRollbackService.rollbackAgentChanges(agentDoc2._id.toString());
    console.log('  [PASS] 4. Re-testing resolved case against regressed v3 detected "Regression Detected" cleanly');

    // 5. Compatibility check: remove signup route in v4 (only /api/health remains) -> Requires Review
    const serverV4 = `
import http from 'http';
const port = parseInt(process.env.PORT || '5579', 10);
const routes = {
  // Declared route: app.get('/api/health', ...)
  'GET /api/health': (req, res) => { res.writeHead(200); res.end(JSON.stringify({ ok: true })); }
};
const app = { get: (p, h) => { routes['GET ' + p] = h; } };
app.get('/api/health', (req, res) => { res.writeHead(200); res.end(JSON.stringify({ ok: true })); });
http.createServer((req, res) => {
  const handler = routes[req.method + ' ' + req.url];
  if (handler) return handler(req, res);
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
}).listen(port, () => console.log('Server running on port ' + port));
`;
    await commitRepoVersion(devWork, serverV4, 'v4 removed signup route');
    const rerunIncompatible = await FailedTestCaseService.rerunFailedTestCases({
      failedTestIds: [saved1.failedTestId],
    });
    assert.strictEqual(rerunIncompatible.requiresReview, 1);
    assert.strictEqual(rerunIncompatible.results[0].status, 'Requires Review');
    assert.strictEqual(rerunIncompatible.results[0].attempts, 5);
    assert.strictEqual(rerunIncompatible.results[0].executionHistory.length, 5);
    console.log('  [PASS] 5. Removed endpoint triggered "Requires Review" without modifying test inputs');

    // 6. Verify original SQLite patient untouched + Delete Test Case removes ONLY history
    const sqCheck = new DatabaseSync(sqliteDbPath);
    const patientsLeft = sqCheck.prepare('SELECT * FROM patients').all();
    sqCheck.close();
    assert.strictEqual(patientsLeft.length, 1);
    assert.strictEqual(patientsLeft[0].email, 'existing@hospital.org');

    const delHist = await FailedTestCaseService.deleteFailedTestCase({ failedTestId: saved1.failedTestId });
    assert.strictEqual(delHist.deleted, true);
    assert.strictEqual(await FailedTestCase.findOne({ failedTestId: saved1.failedTestId }), null);
    console.log('  [PASS] 6. Original DB intact & Delete Test Case removed only saved history');

    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  ALL FAILED TEST CASE & RE-TESTING LIFECYCLE TESTS PASSED (6/6)');
    console.log('═══════════════════════════════════════════════════════════════');
  } finally {
    if (createdFailedIds.length > 0) {
      await FailedTestCase.deleteMany({ failedTestId: { $in: createdFailedIds } }).catch(() => {});
    }
    if (createdAgentIds.length > 0) {
      await AgentDatabaseChange.deleteMany({ agentId: { $in: createdAgentIds } }).catch(() => {});
      await Agent.deleteMany({ _id: { $in: createdAgentIds } }).catch(() => {});
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
