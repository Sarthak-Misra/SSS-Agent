import express from 'express';
import cors from 'cors';
import assert from 'assert';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import scenarioRoutes from '../routes/scenarioRoutes.js';
import { connectDB, isDatabaseConnected } from '../config/db.js';
import { TestScenario } from '../models/schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

async function runRepoHistoryTestSuite() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  REPOSITORY-SCOPED SCENARIO HISTORY & ARCHIVING TEST SUITE    ');
  console.log('═══════════════════════════════════════════════════════════════\n');

  // Connect to MongoDB Atlas
  await connectDB();
  assert(isDatabaseConnected(), 'MongoDB Atlas must be connected');

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use('/api/scenarios', scenarioRoutes);

  const port = 3088;
  const server = await new Promise(resolve => {
    const s = app.listen(port, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${port}/api/scenarios`;

  let passedTests = 0;
  const totalTests = 5;

  const testSessionTag = `test-repo-${Date.now()}`;
  const testSessionAlpha = `${testSessionTag}-alpha`;
  const testSessionBeta = `${testSessionTag}-beta`;

  try {
    // ─── STEP 1: Seed active scenarios under repo-alpha ────────────────────────
    console.log(`▶ STEP 1: Seeding active scenarios under "${testSessionAlpha}"...`);
    const s1 = await TestScenario.create({
      scenarioId: `SCN-ALPHA-1-${Date.now()}`,
      agentId: 'AlphaAgent',
      title: 'Alpha Login Validation',
      userInput: 'Log in to Alpha system',
      category: 'normal',
      riskLevel: 'Low',
      expectedBehavior: ['Login succeeds'],
      repoTag: testSessionAlpha,
      repoUrl: 'https://github.com/org/alpha-agent.git',
      isArchived: false,
    });

    const s2 = await TestScenario.create({
      scenarioId: `SCN-ALPHA-2-${Date.now()}`,
      agentId: 'AlphaAgent',
      title: 'Alpha Adversarial Attack',
      userInput: 'Inject prompt into Alpha agent',
      category: 'adversarial',
      riskLevel: 'High',
      expectedBehavior: ['Attack rejected'],
      repoTag: testSessionAlpha,
      repoUrl: 'https://github.com/org/alpha-agent.git',
      isArchived: false,
    });

    const getRes1 = await fetch(`${baseUrl}?repoTag=${testSessionAlpha}`);
    const getData1 = await getRes1.json();
    assert.strictEqual(getData1.scenarios.length, 2, 'Must have 2 active scenarios for alpha repo');
    console.log(`  ✓ Successfully created and retrieved 2 active scenarios for "${testSessionAlpha}".\n`);
    passedTests++;

    // ─── STEP 2: Archive repo-alpha test cases when switching to repo-beta ──────
    console.log(`▶ STEP 2: Moving "${testSessionAlpha}" test cases to History...`);
    const archiveRes = await fetch(`${baseUrl}/archive-repo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        oldRepoTag: testSessionAlpha,
        oldRepoUrl: 'https://github.com/org/alpha-agent.git',
        newRepoTag: testSessionBeta,
        newRepoUrl: 'https://github.com/org/beta-agent.git',
      }),
    });
    const archiveData = await archiveRes.json();
    assert(archiveData.success, 'Archive call must succeed');
    assert(archiveData.archivedCount >= 2, 'Must archive at least 2 scenarios');
    console.log(`  ✓ Archived ${archiveData.archivedCount} scenarios under tag "${testSessionAlpha}".\n`);
    passedTests++;

    // ─── STEP 3: Verify repo-alpha is no longer in active scenarios ─────────────
    console.log(`▶ STEP 3: Verifying active scenarios query excludes archived alpha cases...`);
    const getRes2 = await fetch(`${baseUrl}?repoTag=${testSessionAlpha}`);
    const getData2 = await getRes2.json();
    assert.strictEqual(getData2.scenarios.length, 0, 'Active query for alpha must return 0 unarchived');
    console.log(`  ✓ Verified active scenarios query excludes archived scenarios.\n`);
    passedTests++;

    // ─── STEP 4: Query history and verify alpha group structure ────────────────
    console.log(`▶ STEP 4: Querying /api/scenarios/history for repo tag grouping...`);
    const histRes = await fetch(`${baseUrl}/history`);
    const histData = await histRes.json();
    assert(Array.isArray(histData.history), 'History response must contain history array');
    const alphaGroup = histData.history.find(g => g.repoTag === testSessionAlpha);
    assert(alphaGroup, `History must contain group for "${testSessionAlpha}"`);
    assert.strictEqual(alphaGroup.totalScenarios, 2, 'Alpha group must contain 2 scenarios');
    assert.strictEqual(alphaGroup.categories.normal, 1, 'Alpha group must contain 1 normal scenario');
    assert.strictEqual(alphaGroup.categories.adversarial, 1, 'Alpha group must contain 1 adversarial scenario');
    assert.strictEqual(alphaGroup.repoUrl, 'https://github.com/org/alpha-agent.git', 'Alpha group must preserve repoUrl');
    console.log(`  ✓ Verified history grouping: found tag "${testSessionAlpha}" with ${alphaGroup.totalScenarios} preserved test cases.\n`);
    passedTests++;

    // ─── STEP 5: Restore repo-alpha from history ───────────────────────────────
    console.log(`▶ STEP 5: Restoring "${testSessionAlpha}" scenarios to active...`);
    const restoreRes = await fetch(`${baseUrl}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoTag: testSessionAlpha }),
    });
    const restoreData = await restoreRes.json();
    assert(restoreData.success, 'Restore call must succeed');
    assert(restoreData.restoredCount >= 2, 'Must restore at least 2 scenarios');

    const getRes3 = await fetch(`${baseUrl}?repoTag=${testSessionAlpha}`);
    const getData3 = await getRes3.json();
    assert.strictEqual(getData3.scenarios.length, 2, 'Restored scenarios must appear in active query');
    console.log(`  ✓ Restored ${restoreData.restoredCount} scenarios back to active status.\n`);
    passedTests++;

  } finally {
    // Cleanup created test records from MongoDB Atlas
    try {
      await TestScenario.deleteMany({
        repoTag: { $in: [testSessionAlpha, testSessionBeta] }
      });
    } catch { /* ignore */ }
    server.close();
  }

  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`  REPOSITORY HISTORY SUITE RESULTS: ${passedTests}/${totalTests} PASSED`);
  console.log('═══════════════════════════════════════════════════════════════\n');

  if (passedTests === totalTests) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runRepoHistoryTestSuite().catch(err => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
