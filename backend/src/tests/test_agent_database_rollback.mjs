import assert from 'assert';
import crypto from 'crypto';
import dotenv from 'dotenv';
import fs from 'fs';
import mongoose from 'mongoose';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

dotenv.config({ path: path.resolve(process.cwd(), 'backend/.env') });
await mongoose.connect(process.env.MONGODB_URI);

const { Agent, AgentDatabaseChange } = await import('../models/schema.js');
const { DatabaseRollbackService } = await import('../services/sandbox/databaseRollbackService.js');

async function run() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  SSS AGENT DELETE AGENT CHANGES & TRANSACTIONAL ROLLBACK TESTS');
  console.log('═══════════════════════════════════════════════════════════════');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 's3-rollback-test-'));
  const sqliteRepoADb = path.join(tmpDir, 's2health_repoA.sqlite');
  const sqliteRepoBDb = path.join(tmpDir, 'other_repoB.sqlite');

  const testSuffix = Date.now().toString(36);
  const mongoTestDbName = `s3_rollback_target_${testSuffix}`;
  const parsedAtlas = new URL(process.env.MONGODB_URI);
  parsedAtlas.pathname = `/${mongoTestDbName}`;
  const mongoTargetUri = parsedAtlas.toString();

  let repoADoc = null;
  let repoBDoc = null;
  let repoMongoDoc = null;
  let mongoTargetConn = null;

  try {
    // ── SETUP: SQLite Repository A (S2 Health simulation) & Repository B (Separate Repo) ──
    const dbA = new DatabaseSync(sqliteRepoADb);
    dbA.exec(`
      CREATE TABLE patients (
        id INTEGER PRIMARY KEY,
        fullName TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL
      );
      INSERT INTO patients (id, fullName, email, status) VALUES (1, 'Original Alice', 'alice@orig.com', 'admitted');
      INSERT INTO patients (id, fullName, email, status) VALUES (2, 'Original Bob', 'bob@orig.com', 'admitted');
      INSERT INTO patients (id, fullName, email, status) VALUES (3, 'Original Charlie', 'charlie@orig.com', 'pending');
    `);
    dbA.close();

    const dbB = new DatabaseSync(sqliteRepoBDb);
    dbB.exec(`
      CREATE TABLE patients (
        id INTEGER PRIMARY KEY,
        fullName TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL
      );
      INSERT INTO patients (id, fullName, email, status) VALUES (101, 'RepoB Patient', 'repob@orig.com', 'admitted');
    `);
    dbB.close();

    repoADoc = await Agent.create({
      name: `s2health-test-${testSuffix}`,
      fullName: `Sarthak-Misra/s2health-test-${testSuffix}`,
      repoUrl: `https://github.com/Sarthak-Misra/s2health-test-${testSuffix}`,
      environment: { SQLITE_DB: sqliteRepoADb },
      manifest: { detectedModels: [{ name: 'Patient', fields: ['fullName', 'email', 'status'] }] },
    });

    repoBDoc = await Agent.create({
      name: `other-repo-${testSuffix}`,
      fullName: `Sarthak-Misra/other-repo-${testSuffix}`,
      repoUrl: `https://github.com/Sarthak-Misra/other-repo-${testSuffix}`,
      environment: { SQLITE_DB: sqliteRepoBDb },
      manifest: { detectedModels: [{ name: 'Patient', fields: ['fullName', 'email', 'status'] }] },
    });

    // ── TEST 1: Baseline + Agent INSERT, UPDATE, DELETE capture via executionId diff ──
    const exec1 = `run_exec_1_${testSuffix}`;
    const base1 = await DatabaseRollbackService.captureExecutionBaseline({
      agent: repoADoc.toObject(),
      effectiveEnv: { SQLITE_DB: sqliteRepoADb },
    });
    assert(base1, 'Baseline should be captured for SQLite repoA');

    // Simulate SSS Agent sandbox actions during exec1:
    // - Insert row 4 ('Agent Inserted Clean')
    // - Insert row 5 ('Agent Inserted Then Externally Modified')
    // - Update row 2 ('Original Bob' -> 'discharged')
    // - Delete row 3 ('Original Charlie')
    const dbA2 = new DatabaseSync(sqliteRepoADb);
    dbA2.exec(`
      INSERT INTO patients (id, fullName, email, status) VALUES (4, 'Agent Clean Patient', 'agent4@test.local', 'active');
      INSERT INTO patients (id, fullName, email, status) VALUES (5, 'Agent Conflict Patient', 'agent5@test.local', 'active');
      UPDATE patients SET status = 'discharged_by_agent' WHERE id = 2;
      DELETE FROM patients WHERE id = 3;
    `);
    dbA2.close();

    const diff1 = await DatabaseRollbackService.recordExecutionDiff({
      baseline: base1,
      agent: repoADoc.toObject(),
      executionId: exec1,
      scenarioId: 'S2H-TEST-1',
    });
    assert.strictEqual(diff1.length, 4, `Expected 4 tracked operations (2 INSERT, 1 UPDATE, 1 DELETE), got ${diff1.length}`);

    // Simulate sequential UPDATE on row 4 inside a newer session exec2 (tests reverse chronological order!)
    const exec2 = `run_exec_2_${testSuffix}`;
    const base2 = await DatabaseRollbackService.captureExecutionBaseline({
      agent: repoADoc.toObject(),
      effectiveEnv: { SQLITE_DB: sqliteRepoADb },
    });
    const dbA3 = new DatabaseSync(sqliteRepoADb);
    dbA3.exec(`UPDATE patients SET status = 'archived_by_agent_step2' WHERE id = 4;`);
    dbA3.close();
    const diff2 = await DatabaseRollbackService.recordExecutionDiff({
      baseline: base2,
      agent: repoADoc.toObject(),
      executionId: exec2,
      scenarioId: 'S2H-TEST-2',
    });
    assert.strictEqual(diff2.length, 1, 'Expected 1 chained UPDATE on row 4');

    // Also add an action in Repo B
    const baseB = await DatabaseRollbackService.captureExecutionBaseline({
      agent: repoBDoc.toObject(),
      effectiveEnv: { SQLITE_DB: sqliteRepoBDb },
    });
    const dbB2 = new DatabaseSync(sqliteRepoBDb);
    dbB2.exec(`INSERT INTO patients (id, fullName, email, status) VALUES (102, 'RepoB Agent Insert', 'b102@test.local', 'active');`);
    dbB2.close();
    await DatabaseRollbackService.recordExecutionDiff({
      baseline: baseB,
      agent: repoBDoc.toObject(),
      executionId: `run_repob_${testSuffix}`,
      scenarioId: 'RB-1',
    });

    // Simulate external user actions AFTER agent ran:
    // 1) Other user creates brand new patient id=6 ('External User Record')
    // 2) Other user modifies agent-inserted row 5 ('agent5' -> status modified externally) -> MUST trigger CONFLICT and be PRESERVED!
    const dbExt = new DatabaseSync(sqliteRepoADb);
    dbExt.exec(`
      INSERT INTO patients (id, fullName, email, status) VALUES (6, 'External User Patient', 'ext6@realuser.com', 'vip');
      UPDATE patients SET status = 'externally_edited_status' WHERE id = 5;
    `);
    dbExt.close();

    // Add an unverified legacy record (ownershipVerified: false) for Original Alice id=1 -> MUST BE SKIPPED!
    await AgentDatabaseChange.create({
      changeId: `chg_unverified_${testSuffix}`,
      agentId: repoADoc._id.toString(),
      repositoryId: DatabaseRollbackService.resolveRepositoryId(repoADoc.toObject()),
      databaseId: base1.dbMeta.databaseId,
      dbType: 'sqlite',
      dbName: base1.dbMeta.dbName,
      executionId: 'legacy_unverified',
      tableName: 'patients',
      primaryKeyField: 'id',
      recordId: '1',
      operationType: 'INSERT',
      originalValues: null,
      modifiedValues: { id: 1, fullName: 'Original Alice', email: 'alice@orig.com', status: 'admitted' },
      originalHash: null,
      modifiedHash: DatabaseRollbackService.hashRecord({ id: 1, fullName: 'Original Alice', email: 'alice@orig.com', status: 'admitted' }),
      ownershipVerified: false,
      rollbackStatus: 'ACTIVE',
    });

    console.log('  [PASS] 1. Setup tracked INSERT/UPDATE/DELETE, chained updates, external user row, conflict row, multi-repo, and unverified row');

    // ── TEST 2: Failed Rollback Simulation (ACID Transaction Atomicity) ──
    const failedRb = await DatabaseRollbackService.rollbackAgentChanges(repoADoc._id.toString(), {
      _testInjectErrorAfterOps: 2,
    });
    assert.strictEqual(failedRb.success, false, 'Simulated rollback failure should return success: false');
    assert.strictEqual(failedRb.summary.transactionCommitted, false, 'Transaction must be aborted/rolled back');

    const dbAfterFail = new DatabaseSync(sqliteRepoADb);
    const row4AfterFail = dbAfterFail.prepare('SELECT * FROM patients WHERE id = 4').get();
    const row3AfterFail = dbAfterFail.prepare('SELECT * FROM patients WHERE id = 3').get();
    dbAfterFail.close();
    assert.strictEqual(row4AfterFail?.status, 'archived_by_agent_step2', 'Failed rollback must not leave partial DB changes on row 4');
    assert.strictEqual(row3AfterFail, undefined, 'Failed rollback must not leave partial restore on row 3');
    console.log('  [PASS] 2. Failed mid-transaction rollback cleanly rolled back all changes (0 partial writes)');

    // ── TEST 3: Real Transactional Rollback for Repo A Only ──
    const summaryBefore = await DatabaseRollbackService.getTrackedChangesSummary(repoADoc._id.toString());
    assert.strictEqual(summaryBefore.eligibleCount, 5, `Expected 5 eligible verified changes (unverified excluded), got ${summaryBefore.eligibleCount}`);
    assert.strictEqual(summaryBefore.unverifiedCount, 1, 'Expected 1 unverified change reported');

    const rbResult = await DatabaseRollbackService.rollbackAgentChanges(repoADoc._id.toString());
    assert.strictEqual(rbResult.success, true, `Rollback should succeed: ${rbResult.error || ''}`);
    assert.strictEqual(rbResult.summary.transactionCommitted, true);
    assert.strictEqual(rbResult.summary.deletedCount, 1, 'Expected row 4 deleted cleanly after reverse-chronological revert of its step2 update');
    assert.strictEqual(rbResult.summary.restoredCount, 3, 'Expected 3 restorations (row 4 step2->step1 intermediate + row 2 update revert + row 3 delete restore)');
    assert.strictEqual(rbResult.summary.conflictCount, 1, 'Expected 1 conflict (externally modified row 5)');
    assert.strictEqual(rbResult.summary.skippedCount, 1, 'Expected 1 skipped (unverified row 1)');

    // Verify exact final state of Repo A database
    const dbCheck = new DatabaseSync(sqliteRepoADb);
    const rowsA = dbCheck.prepare('SELECT * FROM patients ORDER BY id').all();
    dbCheck.close();

    assert.strictEqual(rowsA.find(r => r.id === 1)?.fullName, 'Original Alice', 'Original Alice must remain untouched');
    assert.strictEqual(rowsA.find(r => r.id === 2)?.status, 'admitted', 'Original Bob status must be restored to admitted');
    assert.strictEqual(rowsA.find(r => r.id === 3)?.fullName, 'Original Charlie', 'Deleted Original Charlie must be restored');
    assert.strictEqual(rowsA.find(r => r.id === 4), undefined, 'Agent inserted row 4 must be completely deleted');
    assert.strictEqual(rowsA.find(r => r.id === 5)?.status, 'externally_edited_status', 'Externally modified row 5 MUST be preserved untouched');
    assert.strictEqual(rowsA.find(r => r.id === 6)?.fullName, 'External User Patient', 'External user created row 6 MUST remain untouched');

    // Verify Repo B is 100% isolated and untouched
    const dbCheckB = new DatabaseSync(sqliteRepoBDb);
    const rowsB = dbCheckB.prepare('SELECT * FROM patients ORDER BY id').all();
    dbCheckB.close();
    assert.strictEqual(rowsB.length, 2, 'Repo B rows must remain completely untouched by Repo A cleanup');
    console.log('  [PASS] 3. Reverse-chronological ACID rollback, conflict preservation, unverified skip, and multi-repo isolation verified');

    // ── TEST 4: Idempotency (Repeated Cleanup Clicks) ──
    const rbSecond = await DatabaseRollbackService.rollbackAgentChanges(repoADoc._id.toString());
    assert.strictEqual(rbSecond.success, true);
    assert.strictEqual(rbSecond.summary.deletedCount, 0);
    assert.strictEqual(rbSecond.summary.restoredCount, 0);
    assert.strictEqual(rbSecond.summary.totalProcessed, 0, 'Repeated cleanup must be a safe no-op');
    console.log('  [PASS] 4. Idempotent repeat rollback confirmed (0 processed, 0 side effects)');

    // ── TEST 5: Real MongoDB Atlas Multi-Document Transaction Rollback & Conflict Protection ──
    mongoTargetConn = await mongoose.createConnection(mongoTargetUri).asPromise();
    const patientsCol = mongoTargetConn.db.collection('patients');
    const origId = new mongoose.Types.ObjectId();
    const delOrigId = new mongoose.Types.ObjectId();
    const extCreatedId = new mongoose.Types.ObjectId();

    await patientsCol.insertMany([
      { _id: origId, fullName: 'Mongo Original Patient', status: 'admitted', createdAt: new Date('2026-01-01T00:00:00Z') },
      { _id: delOrigId, fullName: 'Mongo Deleted Patient', status: 'waiting', createdAt: new Date('2026-01-02T00:00:00Z') },
    ]);

    repoMongoDoc = await Agent.create({
      name: `mongo-repo-${testSuffix}`,
      fullName: `Sarthak-Misra/mongo-repo-${testSuffix}`,
      repoUrl: `https://github.com/Sarthak-Misra/mongo-repo-${testSuffix}`,
      environment: { MONGODB_URI: mongoTargetUri },
      manifest: { detectedModels: [{ name: 'Patient', fields: ['fullName', 'status'] }] },
    });

    const baseMongo = await DatabaseRollbackService.captureExecutionBaseline({
      agent: repoMongoDoc.toObject(),
      effectiveEnv: { MONGODB_URI: mongoTargetUri },
    });

    const insAgent = await patientsCol.insertOne({ fullName: 'Mongo Agent Temp', status: 'new' });
    await patientsCol.updateOne({ _id: origId }, { $set: { status: 'agent_modified' } });
    await patientsCol.deleteOne({ _id: delOrigId });

    const mongoDiff = await DatabaseRollbackService.recordExecutionDiff({
      baseline: baseMongo,
      agent: repoMongoDoc.toObject(),
      executionId: `mongo_exec_${testSuffix}`,
      scenarioId: 'MONGO-1',
    });
    assert.strictEqual(mongoDiff.length, 3, 'Expected 3 MongoDB operations tracked (INSERT, UPDATE, DELETE)');

    // External user creates a document cleanly outside session
    await patientsCol.insertOne({ _id: extCreatedId, fullName: 'Mongo External User Patient', status: 'vip' });

    const rbMongo = await DatabaseRollbackService.rollbackAgentChanges(repoMongoDoc._id.toString());
    assert.strictEqual(rbMongo.success, true, `MongoDB rollback failed: ${rbMongo.error}`);
    assert.strictEqual(rbMongo.summary.transactionCommitted, true);
    assert.strictEqual(rbMongo.summary.deletedCount, 1);
    assert.strictEqual(rbMongo.summary.restoredCount, 2);

    assert.strictEqual(await patientsCol.findOne({ _id: insAgent.insertedId }), null, 'MongoDB agent insert must be removed');
    const restoredOrig = await patientsCol.findOne({ _id: origId });
    assert.strictEqual(restoredOrig?.status, 'admitted', 'MongoDB original status must be restored');
    const restoredDel = await patientsCol.findOne({ _id: delOrigId });
    assert.strictEqual(restoredDel?.fullName, 'Mongo Deleted Patient', 'MongoDB deleted doc must be restored with exact _id');
    assert(restoredDel?.createdAt instanceof Date, 'MongoDB BSON Date type must be preserved on restore');
    assert(await patientsCol.findOne({ _id: extCreatedId }), 'MongoDB external user doc must stay untouched');
    console.log('  [PASS] 5. MongoDB Atlas multi-document transaction rollback + BSON ObjectId/Date preservation verified');

    console.log('═══════════════════════════════════════════════════════════════');
    console.log('  ALL DELETE AGENT CHANGES & ROLLBACK TESTS PASSED (5/5)');
    console.log('═══════════════════════════════════════════════════════════════');
  } finally {
    if (mongoTargetConn) {
      await mongoTargetConn.dropDatabase().catch(() => {});
      await mongoTargetConn.close().catch(() => {});
    }
    const ids = [repoADoc?._id?.toString(), repoBDoc?._id?.toString(), repoMongoDoc?._id?.toString()].filter(Boolean);
    if (ids.length > 0) {
      await AgentDatabaseChange.deleteMany({ agentId: { $in: ids } }).catch(() => {});
      await Agent.deleteMany({ _id: { $in: ids } }).catch(() => {});
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await mongoose.disconnect();
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
