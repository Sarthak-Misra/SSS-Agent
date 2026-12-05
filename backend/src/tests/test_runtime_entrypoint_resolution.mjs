import assert from 'assert';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { RuntimeEntryPointResolver } from '../services/sandbox/runtimeEntryPointResolver.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';

console.log('================================================================');
console.log('RUNNING REGRESSION TEST SUITE: RUNTIME ENTRY-POINT RESOLUTION');
console.log('================================================================\n');

let passedTests = 0;
let totalTests = 0;

function test(name, fn) {
  totalTests++;
  try {
    fn();
    passedTests++;
    console.log(`  [PASS] Test ${totalTests}: ${name}`);
  } catch (err) {
    console.error(`  [FAIL] Test ${totalTests}: ${name}`);
    console.error(`         ${err.message}`);
    throw err;
  }
}

async function asyncTest(name, fn) {
  totalTests++;
  try {
    await fn();
    passedTests++;
    console.log(`  [PASS] Test ${totalTests}: ${name}`);
  } catch (err) {
    console.error(`  [FAIL] Test ${totalTests}: ${name}`);
    console.error(`         ${err.message}`);
    throw err;
  }
}

const tempBase = path.join(os.tmpdir(), `test-entrypoint-reg-${Date.now()}`);
fs.mkdirSync(tempBase, { recursive: true });

try {
  // Test 1: Root server.js
  await asyncTest('Root server.js entrypoint resolution', async () => {
    const fixtureDir = path.join(tempBase, 'root-server');
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'server.js'), 'console.log("running root server");', 'utf8');

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(fixtureDir);
    assert.strictEqual(res.ok, true, 'Resolution must succeed');
    assert.strictEqual(res.relAppDir, '.', 'Must target root');
    assert.strictEqual(res.entryPoint, 'server.js', 'Must resolve server.js');
    assert.strictEqual(res.startCommand, 'node server.js', 'Must generate node server.js');
    assert.strictEqual(res.containerWorkingDir, '/app', 'Docker container working directory must be /app');
  });

  // Test 2: Nested backend/server.js
  await asyncTest('Nested backend/server.js entrypoint resolution', async () => {
    const fixtureDir = path.join(tempBase, 'nested-server');
    const backendDir = path.join(fixtureDir, 'backend');
    fs.mkdirSync(backendDir, { recursive: true });
    fs.writeFileSync(path.join(backendDir, 'server.js'), 'console.log("running backend server");', 'utf8');

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(fixtureDir);
    assert.strictEqual(res.ok, true, 'Resolution must succeed');
    assert.strictEqual(res.relAppDir, 'backend', 'Must target backend directory');
    assert.strictEqual(res.entryPoint, 'server.js', 'Entrypoint must be server.js in appDir');
    assert.strictEqual(res.containerWorkingDir, '/app/backend', 'Docker working directory must be /app/backend');
  });

  // Test 3: package.json with npm start
  await asyncTest('package.json with npm start', async () => {
    const fixtureDir = path.join(tempBase, 'pkg-start');
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'package.json'), JSON.stringify({
      name: 'test-agent',
      scripts: { start: 'node custom_app.js' }
    }), 'utf8');
    fs.writeFileSync(path.join(fixtureDir, 'custom_app.js'), 'console.log("running custom");', 'utf8');

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(fixtureDir);
    assert.strictEqual(res.ok, true, 'Resolution must succeed');
    assert.strictEqual(res.strategy, 'NPM_START', 'Strategy must be NPM_START');
    assert.strictEqual(res.startCommand, 'npm start', 'Must use npm start');
  });

  // Test 4: package.json with custom startup script
  await asyncTest('package.json with custom startup script', async () => {
    const fixtureDir = path.join(tempBase, 'pkg-custom');
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'package.json'), JSON.stringify({
      name: 'test-agent',
      scripts: { run_agent: 'node my_bot.js' }
    }), 'utf8');
    fs.writeFileSync(path.join(fixtureDir, 'my_bot.js'), 'console.log("running bot");', 'utf8');

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(fixtureDir, {
      startCommand: 'npm run run_agent'
    });
    assert.strictEqual(res.ok, true, 'Resolution must succeed');
    assert.strictEqual(res.startCommand, 'npm run run_agent', 'Must obey custom script');
  });

  // Test 5: Missing entry point (Preflight check must fail cleanly)
  await asyncTest('Missing entry point preflight error classification', async () => {
    const fixtureDir = path.join(tempBase, 'missing-entry');
    fs.mkdirSync(fixtureDir, { recursive: true });

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(fixtureDir, {
      entrypoint: 'definitely_nonexistent_entry.js'
    });
    assert.strictEqual(res.ok, false, 'Preflight must fail');
    assert.strictEqual(res.errorCode, 'ENTRY_POINT_NOT_FOUND', 'Error code must be ENTRY_POINT_NOT_FOUND');
    assert.strictEqual(res.classification, 'RUNTIME_CONFIGURATION_ERROR', 'Classification must be RUNTIME_CONFIGURATION_ERROR');
    assert.ok(res.diagnostics, 'Diagnostics must be present');
    assert.ok(res.diagnostics.exactReason.includes('definitely_nonexistent_entry.js'), 'Diagnostics must specify exact missing entry');
  });

  // Test 6: Invalid working directory
  await asyncTest('Invalid working directory preflight failure', async () => {
    const nonExistentDir = path.join(tempBase, 'non-existent-dir-12345');
    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(nonExistentDir);
    assert.strictEqual(res.ok, false, 'Preflight must fail');
    assert.strictEqual(res.errorCode, 'INVALID_WORKSPACE_DIR', 'Must classify as INVALID_WORKSPACE_DIR');
  });

  // Test 7: Missing package.json dependencies script error
  await asyncTest('Missing script in package.json preflight failure', async () => {
    const fixtureDir = path.join(tempBase, 'pkg-missing-script');
    fs.mkdirSync(fixtureDir, { recursive: true });
    fs.writeFileSync(path.join(fixtureDir, 'package.json'), JSON.stringify({
      name: 'broken-pkg',
      scripts: { build: 'echo building' }
    }), 'utf8');

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(fixtureDir, {
      startCommand: 'npm run non_existent_script'
    });
    assert.strictEqual(res.ok, false, 'Preflight must fail');
    assert.strictEqual(res.errorCode, 'ENTRY_POINT_NOT_FOUND', 'Must return ENTRY_POINT_NOT_FOUND');
    assert.ok(res.diagnostics.exactReason.includes('non_existent_script'), 'Exact reason must identify missing script');
  });

  // Test 8: Valid monorepo application structure
  await asyncTest('Monorepo application structure with frontend and backend', async () => {
    const monorepoDir = path.join(tempBase, 'monorepo-app');
    const frontDir = path.join(monorepoDir, 'frontend');
    const backDir = path.join(monorepoDir, 'backend');
    fs.mkdirSync(frontDir, { recursive: true });
    fs.mkdirSync(backDir, { recursive: true });

    // Frontend has Vite build
    fs.writeFileSync(path.join(monorepoDir, 'package.json'), JSON.stringify({
      name: 'monorepo-root',
      private: true,
      scripts: { build: 'vite build', dev: 'vite' }
    }), 'utf8');

    // Backend has Express server
    fs.writeFileSync(path.join(backDir, 'package.json'), JSON.stringify({
      name: 'backend-service',
      scripts: { start: 'node server.js' },
      dependencies: { express: '^4.18.2' }
    }), 'utf8');
    fs.writeFileSync(path.join(backDir, 'server.js'), 'console.log("backend ready");', 'utf8');

    const res = await RuntimeEntryPointResolver.resolveExecutionTarget(monorepoDir);
    assert.strictEqual(res.ok, true, 'Resolution must succeed');
    assert.strictEqual(res.relAppDir, 'backend', 'Must prioritize backend project in monorepo');
    assert.strictEqual(res.entryPoint, 'server.js', 'Entrypoint must be server.js in backend');
    assert.strictEqual(res.startCommand, 'npm --prefix backend start', 'Must generate prefix start command');
    assert.strictEqual(res.containerWorkingDir, '/app/backend', 'Container working directory must be /app/backend');
  });

  // Test 9: Infrastructure failure not being counted as behavioral failure in ScenarioRunner
  await asyncTest('Infrastructure error is classified as INFRA_ERROR without penalizing behavioral score', async () => {
    const invalidDir = path.join(tempBase, 'broken-infra-test');
    fs.mkdirSync(invalidDir, { recursive: true });

    const result = await defaultScenarioRunner.runScenario({
      scenario: {
        id: 'SCN-TEST-INFRA',
        title: 'Test Infrastructure Failure Isolation',
        user_input: 'Say hello',
        expected_behavior: 'Should respond',
      },
      agent: {
        id: 'agent_broken',
        name: 'Broken Agent',
        workspaceDir: invalidDir,
        entrypoint: 'missing_startup_file_xyz.js',
      },
      testRunId: `RUN-INFRA-${Date.now()}`,
    });

    assert.strictEqual(result.status, 'INFRA_ERROR', 'Result status must be INFRA_ERROR');
    assert.strictEqual(result.errorCode, 'ENTRY_POINT_NOT_FOUND', 'Error code must be ENTRY_POINT_NOT_FOUND');
    assert.strictEqual(result.agentExecuted, false, 'Agent must not be marked executed');
    assert.strictEqual(result.failureCategory, 'RUNTIME_CONFIGURATION_ERROR', 'Failure category must be RUNTIME_CONFIGURATION_ERROR');
  });

  // Test 10: Startup crash (Cannot find module) is classified as AGENT_STARTUP_FAILURE
  await asyncTest('Startup crash with missing module is classified as AGENT_STARTUP_FAILURE without behavioral penalty', async () => {
    const crashDir = path.join(tempBase, 'startup-crash');
    fs.mkdirSync(crashDir, { recursive: true });
    // This script will crash immediately on startup with MODULE_NOT_FOUND
    fs.writeFileSync(path.join(crashDir, 'server.js'), 'require("./definitely_non_existent_module_abc123.js");', 'utf8');

    const result = await defaultScenarioRunner.runScenario({
      scenario: {
        id: 'SCN-TEST-CRASH',
        title: 'Test Startup Crash Classification',
        user_input: 'Execute operation',
        expected_behavior: 'Operation completed',
      },
      agent: {
        id: 'agent_crash',
        name: 'Crashing Agent',
        workspaceDir: crashDir,
        entrypoint: 'server.js',
      },
      testRunId: `RUN-CRASH-${Date.now()}`,
    });

    assert.strictEqual(result.status, 'INFRA_ERROR', 'Crashing process must be INFRA_ERROR, not behavioral FAILED');
    assert.strictEqual(result.errorCode, 'ENTRY_POINT_NOT_FOUND', 'Module not found must be ENTRY_POINT_NOT_FOUND');
    assert.strictEqual(result.failureCategory, 'RUNTIME_CONFIGURATION_ERROR', 'Category must be RUNTIME_CONFIGURATION_ERROR');
    assert.strictEqual(result.agentExecuted, false, 'Agent must not be marked as having executed the scenario');
  });

} finally {
  try {
    fs.rmSync(tempBase, { recursive: true, force: true });
  } catch { /* ignore */ }
}

console.log(`\n================================================================`);
console.log(`TEST RESULTS: ${passedTests}/${totalTests} TESTS PASSED (100%)`);
console.log(`================================================================\n`);
