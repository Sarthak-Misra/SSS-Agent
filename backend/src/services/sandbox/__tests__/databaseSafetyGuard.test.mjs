import assert from 'node:assert/strict';
import { DatabaseSafetyGuard } from '../databaseSafetyGuard.js';
import { IsolatedTestDatabaseService } from '../isolatedTestDatabaseService.js';

const CP_URI = 'mongodb+srv://admin:secret@sssagentcluster.fqcr1tw.mongodb.net/';
const REPO_URI = 'mongodb+srv://user:pass@repocluster.example.mongodb.net/appdb?retryWrites=true';
const ISO_URI = 'mongodb+srv://user:pass@repocluster.example.mongodb.net/sss_test_abc_app_123456?retryWrites=true';

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
};

test('1. Trailing-slash control-plane URI parses with hasExplicitDbName=false', () => {
  const id = DatabaseSafetyGuard.parseDatabaseIdentity(CP_URI);
  assert.equal(id.host, 'sssagentcluster.fqcr1tw.mongodb.net');
  assert.equal(id.hasExplicitDbName, false);
  assert.equal(id.dbName, 'test');
});

test('2. Blocks missing database name (trailing slash)', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite('mongodb+srv://u:p@repocluster.example.mongodb.net/', {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
  });
  assert.equal(res.safe, false);
  assert.equal(res.code, 'MISSING_DATABASE_NAME');
});

test('3. Blocks missing database name (query string only)', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite('mongodb+srv://u:p@repocluster.example.mongodb.net/?retryWrites=true', {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
  });
  assert.equal(res.safe, false);
  assert.equal(res.code, 'MISSING_DATABASE_NAME');
});

test('4. Blocks ANY database on SSS Agent control-plane cluster (even with sss_test_ prefix)', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite('mongodb+srv://u:p@sssagentcluster.fqcr1tw.mongodb.net/sss_test_sneaky', {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
  });
  assert.equal(res.safe, false);
  assert.equal(res.code, 'CONTROL_PLANE_DB_PROTECTED');
});

test('5. Blocks original connected repository database', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite(REPO_URI, {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
  });
  assert.equal(res.safe, false);
  assert.equal(res.code, 'ORIGINAL_REPO_DB_PROTECTED');
});

test('6. Blocks non-isolated database name lacking sss_test_ prefix', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite('mongodb+srv://u:p@repocluster.example.mongodb.net/staging', {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
  });
  assert.equal(res.safe, false);
  assert.equal(res.code, 'UNVERIFIED_TEST_DB_NAME');
});

test('7. Blocks missing/invalid isolation marker when required', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite(ISO_URI, {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
    requireIsolationMarker: true,
    isolationMarkerValid: false,
  });
  assert.equal(res.safe, false);
  assert.equal(res.code, 'INVALID_ISOLATION_MARKER');
});

test('8. Allows verified isolated test database on separate repo cluster', () => {
  const res = DatabaseSafetyGuard.assertSafeForSandboxWrite(ISO_URI, {
    controlPlaneUri: CP_URI,
    originalRepoUri: REPO_URI,
    requireIsolationMarker: true,
    isolationMarkerValid: true,
  });
  assert.equal(res.safe, true);
});

test('9. Prohibits dropDatabase, DROP DATABASE, TRUNCATE, dropCollection, and deleteMany({})', () => {
  for (const op of ['db.dropDatabase()', 'DROP DATABASE prod;', 'TRUNCATE TABLE patients;', 'col.drop()', 'col.deleteMany({})']) {
    const res = DatabaseSafetyGuard.assertSafeOperation(op);
    assert.equal(res.safe, false, `Expected ${op} to be blocked`);
  }
  assert.equal(DatabaseSafetyGuard.assertSafeOperation('col.deleteOne({ _id: id })').safe, true);
});

test('10. Scrubs control-plane MONGODB_URI and JWT_SECRET from sandbox env', () => {
  const prevMongo = process.env.MONGODB_URI;
  const prevJwt = process.env.JWT_SECRET;
  process.env.MONGODB_URI = CP_URI;
  process.env.JWT_SECRET = 'cp_jwt_secret_123';
  const scrubbed = DatabaseSafetyGuard.scrubControlPlaneEnv(
    { MONGODB_URI: CP_URI, JWT_SECRET: 'cp_jwt_secret_123', PORT: '5000' },
    {}
  );
  assert.equal('MONGODB_URI' in scrubbed, false);
  assert.equal('JWT_SECRET' in scrubbed, false);
  assert.equal(scrubbed.PORT, '5000');
  process.env.MONGODB_URI = prevMongo;
  process.env.JWT_SECRET = prevJwt;
});

test('11. IsolatedTestDatabaseService.buildIsolatedMongoUri handles trailing-slash URIs safely', () => {
  const derived = IsolatedTestDatabaseService.buildIsolatedMongoUri(CP_URI, 'sss_test_usr_app_999999');
  assert.equal(derived.originalDbName, 'test');
  assert.equal(derived.isolatedDbName, 'sss_test_usr_app_999999');
  assert.notEqual(derived.isolatedUri, CP_URI);
  assert.match(derived.isolatedUri, /\/sss_test_usr_app_999999$/);
});

console.log(`\nALL ${passed}/${passed} DATABASE SAFETY REGRESSION TESTS PASSED.`);
