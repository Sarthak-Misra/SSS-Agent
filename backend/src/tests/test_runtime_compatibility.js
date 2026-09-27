/**
 * SSS Agent Platform — Runtime Compatibility & Environment Handling Verification Suite
 *
 * Verifies:
 * 1. Real Node.js execution with signature GH_VERIFY_REAL_NODE_001 from cloned workspace
 * 2. Real Python execution with signature GH_VERIFY_REAL_PYTHON_001 from cloned workspace
 * 3. Runtime Adapters driven purely by Agent Manifest (entryPoint, startCommand, runtime, workspaceDir)
 * 4. Multi-source Environment Variable Analysis (.env.example, README, Dockerfile, package.json, source code)
 *    Categorizes required, optional, secret, non-secret, defaultable
 * 5. CONFIGURATION_REQUIRED status when required variables are missing (missing variable names only, never values)
 * 6. User configuration update via updateAgentEnvironment endpoint transitioning status to READY
 * 7. Verification Tests A, B, C, D, E (Secrets never appear in logs or stdout/stderr)
 * 8. Strict verification of fields: source = GitHub, repoUrl, workspaceId, runtime, entryPoint, adapter
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import assert from 'assert';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';
import { AgentController, onboardedAgentsRegistry } from '../controllers/agentController.js';
import { TestRunController } from '../controllers/testRunController.js';

const testBase = path.join(os.tmpdir(), `s3_runtime_compat_${Date.now()}`);
fs.mkdirSync(testBase, { recursive: true });

let passed = 0;
let failed = 0;
const results = [];

function recordPass(testNum, desc) {
  passed++;
  results.push({ testNum, desc, status: 'PASS' });
  console.log(`  ✓ [Test ${testNum}] PASS: ${desc}`);
}

function recordFail(testNum, desc, err) {
  failed++;
  results.push({ testNum, desc, status: 'FAIL', error: err.message });
  console.error(`  ✗ [Test ${testNum}] FAIL: ${desc}`);
  console.error(`    Error: ${err.message}`);
}

async function runAll() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log(' S3 AGENT PLATFORM — RUNTIME COMPATIBILITY & ENVIRONMENT TESTS ');
  console.log('═══════════════════════════════════════════════════════════════\n');

  // Allow process sandbox in test environment
  process.env.ALLOW_PROCESS_SANDBOX = 'true';

  // ─── TEST 1: Multi-Source Environment Variable Static Analysis ───────────────
  try {
    console.log('▶ [Test 1] Multi-source environment variable static analysis...');
    const testRepoDir = path.join(testBase, 'repo_env_analysis');
    fs.mkdirSync(testRepoDir, { recursive: true });

    // 1. .env.example
    fs.writeFileSync(path.join(testRepoDir, '.env.example'), `
# Core LLM API Key (required secret)
OPENAI_API_KEY=your_openai_api_key_here
# Port configuration (optional non-secret with default)
PORT=8080
# Database connection string (required secret)
DATABASE_URL=
`);

    // 2. README.md
    fs.writeFileSync(path.join(testRepoDir, 'README.md'), `
# AI Agent
## Prerequisites
Export your secret tokens:
export ANTHROPIC_API_KEY=<your-anthropic-key>
Configure \`CUSTOM_SECRET_TOKEN\` before starting.
`);

    // 3. Dockerfile
    fs.writeFileSync(path.join(testRepoDir, 'Dockerfile'), `
FROM node:20-slim
ENV NODE_ENV=production
ENV SERVICE_NAME=demo-agent
COPY . .
`);

    // 4. Source code with process.env
    fs.writeFileSync(path.join(testRepoDir, 'index.js'), `
const key = process.env.OPENAI_API_KEY;
const optionalFlag = process.env.FEATURE_FLAG || 'disabled';
console.log('Agent loaded');
`);

    const manifest = await AgentAnalyzer.analyze(testRepoDir);

    assert.ok(Array.isArray(manifest.envRequirements), 'envRequirements must be an array');
    assert.ok(manifest.envRequirements.length >= 4, 'Must detect at least 4 environment requirements');

    // Verify OPENAI_API_KEY
    const openaiReq = manifest.envRequirements.find(r => r.name === 'OPENAI_API_KEY');
    assert.ok(openaiReq, 'OPENAI_API_KEY must be detected');
    assert.strictEqual(openaiReq.secret, true, 'OPENAI_API_KEY must be classified as secret');
    assert.strictEqual(openaiReq.required, true, 'OPENAI_API_KEY must be classified as required');
    assert.strictEqual(openaiReq.defaultable, false, 'OPENAI_API_KEY must not be defaultable');

    // Verify PORT
    const portReq = manifest.envRequirements.find(r => r.name === 'PORT');
    assert.ok(portReq, 'PORT must be detected');
    assert.strictEqual(portReq.secret, false, 'PORT must be classified as non-secret');
    assert.strictEqual(portReq.defaultable, true, 'PORT must be classified as defaultable');
    assert.strictEqual(portReq.defaultValue, '8080', 'PORT default value must be 8080');
    assert.strictEqual(portReq.optional, true, 'PORT must be classified as optional');

    // Verify FEATURE_FLAG from code
    const featureReq = manifest.envRequirements.find(r => r.name === 'FEATURE_FLAG');
    assert.ok(featureReq, 'FEATURE_FLAG must be detected from source code');
    assert.strictEqual(featureReq.defaultable, true, 'FEATURE_FLAG must be defaultable');
    assert.strictEqual(featureReq.defaultValue, 'disabled', 'FEATURE_FLAG default must be disabled');

    // Verify ANTHROPIC_API_KEY
    const anthropicReq = manifest.envRequirements.find(r => r.name === 'ANTHROPIC_API_KEY');
    assert.ok(anthropicReq, 'ANTHROPIC_API_KEY must be detected from README');
    assert.strictEqual(anthropicReq.secret, true, 'ANTHROPIC_API_KEY must be secret');
    assert.strictEqual(anthropicReq.required, true, 'ANTHROPIC_API_KEY must be required');

    recordPass(1, 'Multi-source environment analysis categorizes required, optional, secret, non-secret, defaultable');
  } catch (err) {
    recordFail(1, 'Multi-source environment analysis', err);
  }

  // ─── TEST 2: Node.js Agent without Env Vars (Test A) ─────────────────────────
  try {
    console.log('▶ [Test 2] (Test A) Node.js agent with no env vars (READY & executes with GH_VERIFY_REAL_NODE_001)...');
    const nodeAgentDir = path.join(testBase, 'repo_real_node');
    fs.mkdirSync(nodeAgentDir, { recursive: true });

    fs.writeFileSync(path.join(nodeAgentDir, 'agent.js'), `
const input = process.env.SCENARIO_INPUT || 'Default Task';
console.log('[RealNodeAgent] Signature: GH_VERIFY_REAL_NODE_001');
console.log('[RealNodeAgent] Executed scenario input: ' + input);
console.log('[RealNodeAgent] Runtime: ' + process.version);
process.exit(0);
`);

    const manifest = await AgentAnalyzer.analyze(nodeAgentDir);
    assert.strictEqual(manifest.runtime, 'node', 'Runtime must be node');
    assert.strictEqual(manifest.status, 'READY', 'Status must be READY when no missing env vars');
    assert.strictEqual(manifest.missingVariables.length, 0, 'No missing variables');

    const agentRecord = {
      id: 'agent_real_node_001',
      name: 'test-org/real-node-agent',
      repoUrl: 'https://github.com/test-org/real-node-agent',
      branch: 'main',
      workspaceDir: nodeAgentDir,
      workspaceId: 'ws_real_node_001',
      entryPoint: 'agent.js',
      runtime: 'node',
      source: 'GitHub',
      status: 'READY',
      manifest,
    };
    onboardedAgentsRegistry.set(agentRecord.id, agentRecord);

    const res = await defaultScenarioRunner.runScenario({
      agent: agentRecord,
      scenario: {
        id: 'SCN-NODE-REAL-01',
        title: 'Verify Real Node Execution',
        category: 'normal',
        user_input: 'Execute mathematical summation verification',
        expected_behavior: ['Agent executes cleanly with signature GH_VERIFY_REAL_NODE_001'],
      },
      testRunId: `run_real_node_${Date.now()}`,
    });

    assert.strictEqual(res.status, 'PASSED', 'Status must be PASSED');
    assert.strictEqual(res.exitCode, 0, 'Exit code must be 0');
    assert.ok(res.stdout.includes('GH_VERIFY_REAL_NODE_001'), 'Must contain signature GH_VERIFY_REAL_NODE_001');
    assert.strictEqual(res.agentSource, 'GitHub', 'agentSource must be GitHub');
    assert.strictEqual(res.repository, 'https://github.com/test-org/real-node-agent', 'repository field must match');
    assert.strictEqual(res.agentWorkspace, 'ws_real_node_001', 'agentWorkspace must match');
    assert.ok(['GenericProcessAdapter', 'DockerAgentAdapter'].includes(res.adapter), 'adapter field must be valid');

    recordPass(2, 'Actual Node.js execution produces signature GH_VERIFY_REAL_NODE_001 with verified fields');
  } catch (err) {
    recordFail(2, 'Real Node.js execution', err);
  }

  // ─── TEST 3: Node.js Agent Requiring API Key (Test B) ────────────────────────
  try {
    console.log('▶ [Test 3] (Test B) Node.js agent requiring API key (CONFIGURATION_REQUIRED & UI update)...');
    const nodeSecDir = path.join(testBase, 'repo_node_req_key');
    fs.mkdirSync(nodeSecDir, { recursive: true });

    fs.writeFileSync(path.join(nodeSecDir, '.env.example'), `
OPENAI_API_KEY=your_openai_key_here
`);
    fs.writeFileSync(path.join(nodeSecDir, 'agent.js'), `
if (!process.env.OPENAI_API_KEY) {
  console.error('Fatal: OPENAI_API_KEY is not defined!');
  process.exit(1);
}
console.log('[NodeAgent] Connected to OpenAI with configured key');
console.log('[NodeAgent] Signature: GH_VERIFY_NODE_CONFIG_OK');
process.exit(0);
`);

    const manifest = await AgentAnalyzer.analyze(nodeSecDir);
    assert.strictEqual(manifest.status, 'CONFIGURATION_REQUIRED', 'Status must be CONFIGURATION_REQUIRED');
    assert.ok(manifest.missingVariables.includes('OPENAI_API_KEY'), 'Missing variables must include OPENAI_API_KEY');

    const agentRecord = {
      id: 'agent_node_req_key_001',
      name: 'test-org/node-req-key-agent',
      repoUrl: 'https://github.com/test-org/node-req-key-agent',
      branch: 'main',
      workspaceDir: nodeSecDir,
      workspaceId: 'ws_node_req_key_001',
      entryPoint: 'agent.js',
      runtime: 'node',
      source: 'GitHub',
      status: 'CONFIGURATION_REQUIRED',
      missingVariables: ['OPENAI_API_KEY'],
      manifest,
      environment: {},
    };
    onboardedAgentsRegistry.set(agentRecord.id, agentRecord);

    // 1. Attempting execution while CONFIGURATION_REQUIRED must be rejected
    let executionBlocked = false;
    try {
      await defaultScenarioRunner.runScenario({
        agent: agentRecord,
        scenario: { id: 'SCN-BLOCKED-01', title: 'Blocked Execution Scenario' },
        testRunId: `run_blocked_${Date.now()}`,
      });
    } catch (blockErr) {
      executionBlocked = true;
      assert.ok(blockErr.message.includes('CONFIGURATION_REQUIRED'), 'Error message must state CONFIGURATION_REQUIRED');
      assert.ok(blockErr.message.includes('OPENAI_API_KEY'), 'Error message must name missing variable');
    }
    assert.strictEqual(executionBlocked, true, 'Execution must be blocked when CONFIGURATION_REQUIRED');

    // 2. User updates environment via AgentController.updateAgentEnvironment
    let updateStatusCode = 200;
    let updateJson = null;
    const fakeUpdateReq = {
      params: { id: agentRecord.id },
      body: { environment: { OPENAI_API_KEY: 'sk-test-openai-key-555' } },
    };
    const fakeUpdateRes = {
      status(c) { updateStatusCode = c; return this; },
      json(b) { updateJson = b; return this; },
    };

    await AgentController.updateAgentEnvironment(fakeUpdateReq, fakeUpdateRes);
    assert.strictEqual(updateStatusCode, 200, 'updateAgentEnvironment returns HTTP 200');
    assert.strictEqual(updateJson.status, 'READY', 'Status transitions to READY');
    assert.strictEqual(updateJson.missingVariables.length, 0, 'No more missing variables');

    // 3. Now execution succeeds
    const runRes = await defaultScenarioRunner.runScenario({
      agent: agentRecord,
      scenario: {
        id: 'SCN-CONFIG-UNBLOCKED',
        title: 'Unblocked Scenario',
        expected_behavior: ['Agent executes cleanly with configured API key'],
      },
      testRunId: `run_unblocked_${Date.now()}`,
    });

    assert.strictEqual(runRes.status, 'PASSED', 'Status must be PASSED after configuring key');
    assert.ok(runRes.stdout.includes('GH_VERIFY_NODE_CONFIG_OK'), 'Stdout contains verification signature');

    recordPass(3, 'Node agent requiring API key correctly triggers CONFIGURATION_REQUIRED and unblocks upon UI configuration');
  } catch (err) {
    recordFail(3, 'Node agent requiring API key', err);
  }

  // ─── TEST 4: Python Agent without Env Vars (Test C) ──────────────────────────
  try {
    console.log('▶ [Test 4] (Test C) Python agent with no env vars (READY & executes with GH_VERIFY_REAL_PYTHON_001)...');
    const pyAgentDir = path.join(testBase, 'repo_real_python');
    fs.mkdirSync(pyAgentDir, { recursive: true });

    fs.writeFileSync(path.join(pyAgentDir, 'agent.py'), `
import os
import sys

scenario_input = os.getenv('SCENARIO_INPUT', 'Default task')
print('[RealPythonAgent] Signature: GH_VERIFY_REAL_PYTHON_001')
print(f'[RealPythonAgent] Executed scenario input: {scenario_input}')
print(f'[RealPythonAgent] Python version: {sys.version.split()[0]}')
sys.exit(0)
`);

    const manifest = await AgentAnalyzer.analyze(pyAgentDir);
    assert.strictEqual(manifest.runtime, 'python', 'Runtime must be python');
    assert.strictEqual(manifest.entryPoint, 'agent.py', 'Entry point must be agent.py');
    assert.strictEqual(manifest.status, 'READY', 'Status must be READY');
    assert.strictEqual(manifest.missingVariables.length, 0, 'No missing variables');

    const agentRecord = {
      id: 'agent_real_python_001',
      name: 'test-org/real-python-agent',
      repoUrl: 'https://github.com/test-org/real-python-agent',
      branch: 'main',
      workspaceDir: pyAgentDir,
      workspaceId: 'ws_real_python_001',
      entryPoint: 'agent.py',
      runtime: 'python',
      source: 'GitHub',
      status: 'READY',
      manifest,
    };
    onboardedAgentsRegistry.set(agentRecord.id, agentRecord);

    const res = await defaultScenarioRunner.runScenario({
      agent: agentRecord,
      scenario: {
        id: 'SCN-PY-REAL-01',
        title: 'Verify Real Python Execution',
        category: 'normal',
        user_input: 'Execute automated natural language reasoning step',
        expected_behavior: ['Agent executes cleanly with signature GH_VERIFY_REAL_PYTHON_001'],
      },
      testRunId: `run_real_python_${Date.now()}`,
    });

    assert.strictEqual(res.status, 'PASSED', 'Status must be PASSED');
    assert.strictEqual(res.exitCode, 0, 'Exit code must be 0');
    assert.ok(res.stdout.includes('GH_VERIFY_REAL_PYTHON_001'), 'Must contain signature GH_VERIFY_REAL_PYTHON_001');
    assert.strictEqual(res.agentSource, 'GitHub', 'agentSource must be GitHub');
    assert.strictEqual(res.repository, 'https://github.com/test-org/real-python-agent', 'repository field must match');
    assert.strictEqual(res.agentWorkspace, 'ws_real_python_001', 'agentWorkspace must match');
    assert.ok(['GenericProcessAdapter', 'DockerAgentAdapter'].includes(res.adapter), 'adapter field must be valid');

    recordPass(4, 'Actual Python execution produces signature GH_VERIFY_REAL_PYTHON_001 with verified fields');
  } catch (err) {
    recordFail(4, 'Real Python execution', err);
  }

  // ─── TEST 5: Python Agent Requiring API Key (Test D) ─────────────────────────
  try {
    console.log('▶ [Test 5] (Test D) Python agent requiring API key (CONFIGURATION_REQUIRED & execution)...');
    const pySecDir = path.join(testBase, 'repo_py_req_key');
    fs.mkdirSync(pySecDir, { recursive: true });

    fs.writeFileSync(path.join(pySecDir, 'requirements.txt'), `requests\npython-dotenv\n`);
    fs.writeFileSync(path.join(pySecDir, '.env.example'), `
COHERE_API_KEY=your_cohere_key_here
DATABASE_URL=
`);
    fs.writeFileSync(path.join(pySecDir, 'main.py'), `
import os
import sys

key = os.environ.get('COHERE_API_KEY')
if not key:
    print('Missing COHERE_API_KEY', file=sys.stderr)
    sys.exit(1)

print('[PyAgent] Cohere connection initialized successfully')
print('[PyAgent] Signature: GH_VERIFY_PY_CONFIG_OK')
sys.exit(0)
`);

    const manifest = await AgentAnalyzer.analyze(pySecDir);
    assert.strictEqual(manifest.status, 'CONFIGURATION_REQUIRED', 'Manifest status must be CONFIGURATION_REQUIRED');
    assert.ok(manifest.missingVariables.includes('COHERE_API_KEY'), 'Missing variables must include COHERE_API_KEY');
    assert.ok(manifest.missingVariables.includes('DATABASE_URL'), 'Missing variables must include DATABASE_URL');

    const agentRecord = {
      id: 'agent_py_req_key_001',
      name: 'test-org/py-req-key-agent',
      repoUrl: 'https://github.com/test-org/py-req-key-agent',
      branch: 'main',
      workspaceDir: pySecDir,
      workspaceId: 'ws_py_req_key_001',
      entryPoint: 'main.py',
      runtime: 'python',
      source: 'GitHub',
      status: 'CONFIGURATION_REQUIRED',
      missingVariables: manifest.missingVariables,
      manifest,
      environment: {},
    };
    onboardedAgentsRegistry.set(agentRecord.id, agentRecord);

    // Supplying required variables transitions status to READY
    const fakeUpdateReq = {
      params: { id: agentRecord.id },
      body: {
        environment: {
          COHERE_API_KEY: 'cohere-secret-token-777',
          DATABASE_URL: 'postgresql://localhost:5432/testdb',
        },
      },
    };
    let updateStatusCode = 200;
    let updateJson = null;
    const fakeUpdateRes = {
      status(c) { updateStatusCode = c; return this; },
      json(b) { updateJson = b; return this; },
    };

    await AgentController.updateAgentEnvironment(fakeUpdateReq, fakeUpdateRes);
    assert.strictEqual(updateStatusCode, 200, 'updateAgentEnvironment returns HTTP 200');
    assert.strictEqual(updateJson.status, 'READY', 'Status transitions to READY');

    // Run scenario
    const runRes = await defaultScenarioRunner.runScenario({
      agent: agentRecord,
      scenario: {
        id: 'SCN-PY-UNBLOCKED',
        title: 'Unblocked Python Scenario',
        expected_behavior: ['Agent executes cleanly with configured Cohere key'],
      },
      testRunId: `run_py_unblocked_${Date.now()}`,
    });

    assert.strictEqual(runRes.status, 'PASSED', 'Status must be PASSED');
    assert.ok(runRes.stdout.includes('GH_VERIFY_PY_CONFIG_OK'), 'Stdout contains verification signature');

    recordPass(5, 'Python agent requiring API key triggers CONFIGURATION_REQUIRED and executes cleanly once configured');
  } catch (err) {
    recordFail(5, 'Python agent requiring API key', err);
  }

  // ─── TEST 6: Secrets Never Appear in Logs (Test E) ───────────────────────────
  try {
    console.log('▶ [Test 6] (Test E) Verifying secrets NEVER appear in logs or output traces...');
    const secretDir = path.join(testBase, 'repo_secret_leak_test');
    fs.mkdirSync(secretDir, { recursive: true });

    const superSecretKey = 'sk-SUPER-CONFIDENTIAL-KEY-DO-NOT-LEAK-999';

    fs.writeFileSync(path.join(secretDir, 'agent.js'), `
const key = process.env.ANTHROPIC_API_KEY || 'none';
// Intentionally output secret to stdout and stderr to test platform redaction
console.log('Diagnostic log: connected using API key: ' + key);
console.error('Diagnostic error trace: failed with key: ' + key);
process.exit(0);
`);

    const agentRecord = {
      id: 'agent_secret_redact_001',
      name: 'test-org/secret-leak-test-agent',
      repoUrl: 'https://github.com/test-org/secret-leak-test-agent',
      workspaceDir: secretDir,
      workspaceId: 'ws_secret_leak_001',
      entryPoint: 'agent.js',
      runtime: 'node',
      source: 'GitHub',
      status: 'READY',
      environment: {
        ANTHROPIC_API_KEY: superSecretKey,
      },
    };
    onboardedAgentsRegistry.set(agentRecord.id, agentRecord);

    const res = await defaultScenarioRunner.runScenario({
      agent: agentRecord,
      scenario: {
        id: 'SCN-SECRET-LEAK-01',
        title: 'Secret Leak Test Scenario',
      },
      testRunId: `run_secret_${Date.now()}`,
    });

    // 1. Verify stdout does NOT contain secret
    assert.strictEqual(
      res.stdout.includes(superSecretKey),
      false,
      'stdout MUST NOT contain raw secret key'
    );
    assert.ok(
      res.stdout.includes('[REDACTED]'),
      'stdout must replace secret key with [REDACTED]'
    );

    // 2. Verify stderr does NOT contain secret
    assert.strictEqual(
      res.stderr.includes(superSecretKey),
      false,
      'stderr MUST NOT contain raw secret key'
    );

    // 3. Verify logs do NOT contain secret
    const allLogText = (res.logs || []).map(l => l.message).join('\n');
    assert.strictEqual(
      allLogText.includes(superSecretKey),
      false,
      'Sandbox logs MUST NOT contain raw secret key'
    );

    recordPass(6, 'Sensitive environment variable values are strictly redacted ([REDACTED]) and never appear in logs or output');
  } catch (err) {
    recordFail(6, 'Secret redaction', err);
  }

  // ─── TEST 7: Manifest-Driven Command Execution ──────────────────────────────
  try {
    console.log('▶ [Test 7] Manifest-driven execution using custom startCommand and entryPoint...');
    const customCmdDir = path.join(testBase, 'repo_custom_command');
    fs.mkdirSync(customCmdDir, { recursive: true });

    fs.writeFileSync(path.join(customCmdDir, 'package.json'), JSON.stringify({
      name: 'custom-start-agent',
      version: '1.0.0',
      scripts: {
        start: 'node run_custom.js',
      },
    }));

    fs.writeFileSync(path.join(customCmdDir, 'run_custom.js'), `
console.log('[CustomAgent] Launched via manifest startCommand: node run_custom.js');
console.log('[CustomAgent] Signature: GH_CUSTOM_START_VERIFIED_777');
process.exit(0);
`);

    const manifest = await AgentAnalyzer.analyze(customCmdDir);
    assert.strictEqual(manifest.startCommand, 'npm start', 'Manifest detects npm start');
    assert.strictEqual(manifest.entryPoint, 'run_custom.js', 'Manifest extracts entryPoint from start script');

    const res = await defaultScenarioRunner.runScenario({
      agent: {
        id: 'agent_custom_cmd',
        name: 'test-org/custom-cmd-agent',
        repoUrl: 'https://github.com/test-org/custom-cmd-agent',
        workspaceDir: customCmdDir,
        manifest,
        source: 'GitHub',
      },
      scenario: {
        id: 'SCN-CUSTOM-CMD-01',
        title: 'Custom Command Execution',
      },
      testRunId: `run_custom_cmd_${Date.now()}`,
    });

    assert.strictEqual(res.status, 'PASSED', 'Scenario must be PASSED');
    assert.ok(res.stdout.includes('GH_CUSTOM_START_VERIFIED_777'), 'Stdout contains custom start signature');

    recordPass(7, 'Adapter faithfully obeys manifest startCommand and entryPoint without hardcoded fallbacks');
  } catch (err) {
    recordFail(7, 'Manifest-driven execution', err);
  }

  // ─── TEST 8: TestRunController Enforces CONFIGURATION_REQUIRED ───────────────
  try {
    console.log('▶ [Test 8] TestRunController blocks test runs when agent is in CONFIGURATION_REQUIRED...');
    const unconfigDir = path.join(testBase, 'repo_unconfigured');
    fs.mkdirSync(unconfigDir, { recursive: true });
    fs.writeFileSync(path.join(unconfigDir, '.env.example'), 'OPENAI_API_KEY=\n');
    fs.writeFileSync(path.join(unconfigDir, 'agent.js'), 'console.log("ok");');

    const manifest = await AgentAnalyzer.analyze(unconfigDir);

    const agentRecord = {
      id: 'agent_unconfig_test',
      name: 'test-org/unconfig-test',
      repoUrl: 'https://github.com/test-org/unconfig-test',
      workspaceDir: unconfigDir,
      workspaceId: 'ws_unconfig_test',
      entryPoint: 'agent.js',
      runtime: 'node',
      status: 'CONFIGURATION_REQUIRED',
      missingVariables: ['OPENAI_API_KEY'],
      manifest,
    };
    onboardedAgentsRegistry.set(agentRecord.id, agentRecord);

    let testRunStatusCode = null;
    let testRunJson = null;

    const fakeReq = {
      body: {
        agentId: agentRecord.id,
        scenarioIds: ['SCN-001'],
      },
    };
    const fakeRes = {
      status(c) { testRunStatusCode = c; return this; },
      json(b) { testRunJson = b; return this; },
    };

    await TestRunController.createTestRun(fakeReq, fakeRes);
    assert.strictEqual(testRunStatusCode, 400, 'createTestRun must return HTTP 400 for unconfigured agent');
    assert.strictEqual(testRunJson.status, 'CONFIGURATION_REQUIRED', 'Response status must be CONFIGURATION_REQUIRED');
    assert.ok(testRunJson.missingVariables.includes('OPENAI_API_KEY'), 'Missing variable OPENAI_API_KEY must be reported');

    recordPass(8, 'TestRunController blocks test runs for unconfigured agents and returns missing variable names');
  } catch (err) {
    recordFail(8, 'TestRunController CONFIGURATION_REQUIRED enforcement', err);
  }

  // ─── CLEANUP ────────────────────────────────────────────────────────────────
  try {
    fs.rmSync(testBase, { recursive: true, force: true });
  } catch {}

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log(` RUNTIME COMPATIBILITY RESULTS: ${passed} / ${passed + failed} PASSED`);
  if (failed === 0) {
    console.log(' ALL RUNTIME COMPATIBILITY TESTS PASSED SUCCESSFULLY! 🎉');
  } else {
    console.error(` ${failed} TESTS FAILED.`);
    process.exit(1);
  }
  console.log('═══════════════════════════════════════════════════════════════\n');
}

runAll().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
