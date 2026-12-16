import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { initDatabase } from '../config/initDatabase.js';
import {
  Organization,
  User,
  Agent,
  AgentVersion,
  TestScenario,
  TestRun,
  ScenarioRun,
  ExecutionStep,
  ToolCall,
  SafetyViolation,
  FailureAnalysis,
  ReliabilityScore,
  SandboxRun,
} from '../models/schema.js';
import { TestRunRepository } from '../models/testRun.js';
import { isDatabaseConnected } from '../config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '../../../');

async function runMigrationTests() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  MONGODB MIGRATION & REPOSITORY VALIDATION SUITE');
  console.log('═══════════════════════════════════════════════════════════════\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✓ ${message}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${message}`);
      failed++;
    }
  }

  // 1. DISCONNECTED FAIL-FAST CONTRACT
  console.log('[Test 1] Disconnected Fail-Fast Contract');
  assert(!isDatabaseConnected(), 'isDatabaseConnected() correctly reports false when disconnected');

  let dbUnavailableCaught = false;
  try {
    await TestRunRepository.findAll();
  } catch (err) {
    if (err.code === 'DATABASE_UNAVAILABLE') dbUnavailableCaught = true;
  }
  assert(dbUnavailableCaught, 'findAll throws DATABASE_UNAVAILABLE when disconnected');

  let createUnavailableCaught = false;
  try {
    await TestRunRepository.create({ agentId: 'test_agent' });
  } catch (err) {
    if (err.code === 'DATABASE_UNAVAILABLE') createUnavailableCaught = true;
  }
  assert(createUnavailableCaught, 'create throws DATABASE_UNAVAILABLE when disconnected');

  // Verify backend/data/test_runs.json and static mock files do NOT exist at runtime
  const jsonPath = path.join(projectRoot, 'backend', 'data', 'test_runs.json');
  assert(!fs.existsSync(jsonPath), 'backend/data/test_runs.json does NOT exist at runtime');

  // 2. STATIC ARCHIVE REMOVAL VERIFICATION
  console.log('\n[Test 2] Static Mock / Archive Removal Check');
  const archivePath = path.join(projectRoot, 'backend', 'data', 'archive', 'test_runs.json');
  assert(!fs.existsSync(archivePath), 'Static archive test_runs.json cleanly removed');

  // 3. SCHEMA & MODEL VERIFICATION
  console.log('\n[Test 3] Canonical Mongoose 13 Models Verification');
  const canonicalModels = [
    { name: 'Organization', model: Organization },
    { name: 'User', model: User },
    { name: 'Agent', model: Agent },
    { name: 'AgentVersion', model: AgentVersion },
    { name: 'TestScenario', model: TestScenario },
    { name: 'TestRun', model: TestRun },
    { name: 'ScenarioRun', model: ScenarioRun },
    { name: 'ExecutionStep', model: ExecutionStep },
    { name: 'ToolCall', model: ToolCall },
    { name: 'SafetyViolation', model: SafetyViolation },
    { name: 'FailureAnalysis', model: FailureAnalysis },
    { name: 'ReliabilityScore', model: ReliabilityScore },
    { name: 'SandboxRun', model: SandboxRun },
  ];

  assert(canonicalModels.length === 13, 'Exactly 13 canonical Mongoose models defined');
  for (const item of canonicalModels) {
    assert(typeof item.model === 'function' && item.model.modelName === item.name, `Model ${item.name} correctly registered with Mongoose`);
  }

  // 4. VERIFY NO FAKE SEED RECORDS INSERTED BY initDatabase
  console.log('\n[Test 4] initDatabase Safe Non-destructive Execution');
  const initResult = await initDatabase();
  assert(initResult.success === false && initResult.reason === 'DATABASE_UNAVAILABLE', 'initDatabase gracefully aborts when disconnected without inserting fake data');

  console.log(`\n═══════════════════════════════════════════════════════════════`);
  console.log(`  RESULTS: ${passed} passed, ${failed} failed`);
  console.log(`═══════════════════════════════════════════════════════════════\n`);

  if (failed > 0) process.exit(1);
}

runMigrationTests().catch(err => {
  console.error('Migration test fatal exception:', err);
  process.exit(1);
});
