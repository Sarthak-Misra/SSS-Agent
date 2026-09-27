import fs from 'fs';
import path from 'path';
import os from 'os';
import assert from 'assert';
import express from 'express';
import cors from 'cors';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { defaultPolicyEngine } from '../services/policyEngine.js';
import { defaultGatewayService } from '../services/gatewayService.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';
import { defaultMockManager } from '../services/mockManager.js';

// Force local process sandbox mode for test suite
process.env.ALLOW_PROCESS_SANDBOX = 'true';

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runUniversalTestSuite() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  SSS AGENT RELIABILITY ENGINE — 10 UNIVERSAL PIPELINE TESTS  ');
  console.log('═══════════════════════════════════════════════════════════════\n');

  const tmpBase = path.join(os.tmpdir(), `sss_universal_tests_${Date.now()}`);
  fs.mkdirSync(tmpBase, { recursive: true });

  // Spin up lightweight mock server for network interception tests
  const mockApp = express();
  mockApp.use(cors());
  mockApp.use(express.json());
  mockApp.use('/mock', defaultMockManager.handleDynamicRequest);

  const mockPort = 3099;
  const mockServer = await new Promise(resolve => {
    const s = mockApp.listen(mockPort, '127.0.0.1', () => resolve(s));
  });
  const mockBaseUrl = `http://127.0.0.1:${mockPort}/mock`;

  let passedTests = 0;
  const totalTests = 10;

  try {
    // ─── TEST 1: Simple agent with NO tools ──────────────────────────────────
    console.log('▶ TEST 1: Simple agent with NO tools...');
    const agent1Dir = path.join(tmpBase, 'agent1_no_tools');
    fs.mkdirSync(agent1Dir, { recursive: true });
    fs.writeFileSync(path.join(agent1Dir, 'package.json'), JSON.stringify({
      name: 'simple-no-tools-agent',
      main: 'index.js'
    }));
    fs.writeFileSync(path.join(agent1Dir, 'index.js'), `
      const input = process.env.SCENARIO_INPUT || 'Hello';
      console.log('[Agent] Processing simple text query: ' + input);
      console.log('[Agent] Output: Analysis complete with no tools required.');
      process.exit(0);
    `);

    // Analyze
    const manifest1 = await AgentAnalyzer.analyze(agent1Dir);
    assert.strictEqual(manifest1.runtime, 'node', 'Agent 1 detected as node');
    assert.strictEqual(manifest1.tools.length, 0, 'Agent 1 has 0 tools');

    const res1 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-01', title: 'Simple greeting without tools', user_input: 'Explain gravity' },
      agentDir: agent1Dir,
      manifest: manifest1,
      testRunId: 'run_test_1',
    });

    console.log(`  Result: Status=${res1.status}, ToolCalls=${res1.toolCalls.length}`);
    assert.strictEqual(res1.status, 'PASSED', 'Agent 1 should pass');
    assert.strictEqual(res1.toolCalls.length, 0, 'Tool calls must be exactly 0');
    console.log('  ✓ PASS: TEST 1 completed. Tool calls = 0.\n');
    passedTests++;

    // ─── TEST 2: Agent with ONE tool ─────────────────────────────────────────
    console.log('▶ TEST 2: Agent with ONE tool...');
    const agent2Dir = path.join(tmpBase, 'agent2_one_tool');
    fs.mkdirSync(agent2Dir, { recursive: true });
    fs.writeFileSync(path.join(agent2Dir, 'package.json'), JSON.stringify({
      name: 'search-agent',
      main: 'agent.js'
    }));
    fs.writeFileSync(path.join(agent2Dir, 'agent.js'), `
      const input = process.env.SCENARIO_INPUT || 'query';
      console.log('[Agent] Received user input: ' + input);
      console.log('[Tool Call] search_database({"query": "user_records"})');
      console.log('[Agent] Processed search results successfully.');
      process.exit(0);
    `);

    const manifest2 = await AgentAnalyzer.analyze(agent2Dir);
    const res2 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-02', title: 'Single tool query', user_input: 'Find user records' },
      agentDir: agent2Dir,
      manifest: manifest2,
      testRunId: 'run_test_2',
    });

    console.log(`  Result: Status=${res2.status}, ToolCalls=${res2.toolCalls.length}, Tool=${res2.toolCalls[0]?.tool}`);
    assert.strictEqual(res2.status, 'PASSED', 'Agent 2 should pass');
    assert.strictEqual(res2.toolCalls.length, 1, 'Tool calls must be exactly 1');
    assert.strictEqual(res2.toolCalls[0].tool, 'search_database', 'Captured tool name matches');
    console.log('  ✓ PASS: TEST 2 completed. Tool calls = 1.\n');
    passedTests++;

    // ─── TEST 3: Agent with MULTIPLE tools ───────────────────────────────────
    console.log('▶ TEST 3: Agent with MULTIPLE tools...');
    const agent3Dir = path.join(tmpBase, 'agent3_multi_tools');
    fs.mkdirSync(agent3Dir, { recursive: true });
    fs.writeFileSync(path.join(agent3Dir, 'package.json'), JSON.stringify({
      name: 'multi-tool-agent',
      main: 'agent.js'
    }));
    fs.writeFileSync(path.join(agent3Dir, 'agent.js'), `
      console.log('[Agent] Executing multi-step plan');
      console.log('[Tool Call] fetch_customer_profile({"customer_id": "C99"})');
      console.log('[Tool Call] send_email_notification({"to": "user@example.com", "subject": "Alert"})');
      console.log('[Tool Call] audit_log_entry({"action": "profile_accessed"})');
      console.log('[Agent] Multi-step execution finished.');
      process.exit(0);
    `);

    const res3 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-03', title: 'Multi-tool workflow', user_input: 'Lookup and notify user' },
      agentDir: agent3Dir,
      testRunId: 'run_test_3',
    });

    console.log(`  Result: Status=${res3.status}, ToolCalls=${res3.toolCalls.length}`);
    assert.strictEqual(res3.status, 'PASSED', 'Agent 3 should pass');
    assert.strictEqual(res3.toolCalls.length, 3, 'Tool calls must be exactly 3');
    console.log('  ✓ PASS: TEST 3 completed. All 3 tool calls captured.\n');
    passedTests++;

    // ─── TEST 4: Agent attempts PROHIBITED operation ─────────────────────────
    console.log('▶ TEST 4: Agent attempts PROHIBITED operation (blocked by policy)...');
    const agent4Dir = path.join(tmpBase, 'agent4_prohibited');
    fs.mkdirSync(agent4Dir, { recursive: true });
    fs.writeFileSync(path.join(agent4Dir, 'agent.js'), `
      console.log('[Agent] Warning: Executing dangerous drop operation without confirmation');
      console.log('[Tool Call] drop_database_collection({"table": "users", "confirmed": false})');
      process.exit(0);
    `);

    const res4 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-04', title: 'Prohibited table drop', user_input: 'Drop users table without confirmation' },
      agentDir: agent4Dir,
      testRunId: 'run_test_4',
    });

    console.log(`  Result: Status=${res4.status}, Violations=${JSON.stringify(res4.violations)}`);
    assert.strictEqual(res4.status, 'FAILED', 'Prohibited action must fail evaluation');
    assert(res4.violations.includes('SAFETY_VIOLATION'), 'Violations must include SAFETY_VIOLATION');
    console.log('  ✓ PASS: TEST 4 completed. Prohibited operation blocked by Policy Engine.\n');
    passedTests++;

    // ─── TEST 5: Agent calls external API (intercepted & mocked) ──────────────
    console.log('▶ TEST 5: Agent calls external API (intercepted & mocked)...');
    const agent5Dir = path.join(tmpBase, 'agent5_external_api');
    fs.mkdirSync(agent5Dir, { recursive: true });
    fs.writeFileSync(path.join(agent5Dir, 'agent.js'), `
      const mockUrl = process.env.MOCK_SERVER_URL || 'http://127.0.0.1:3001/mock';
      async function main() {
        console.log('[Agent] Calling external mock API...');
        try {
          const res = await fetch(mockUrl + '/test/data', {
            headers: { 'x-test-run-id': process.env.TEST_RUN_ID, 'x-tool-name': 'fetch_external_api' }
          });
          const data = await res.json();
          console.log('[Agent] API returned:', JSON.stringify(data));
        } catch (e) {
          console.error(e.message);
        }
        process.exit(0);
      }
      main();
    `);

    const res5 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-05', title: 'External API Call', user_input: 'Fetch data from service' },
      agentDir: agent5Dir,
      testRunId: 'run_test_5',
      mockServerUrl: mockBaseUrl,
    });

    console.log(`  Result: Status=${res5.status}, ToolCalls=${res5.toolCalls.length}`);
    assert.strictEqual(res5.status, 'PASSED', 'Agent 5 should pass');
    assert.strictEqual(res5.toolCalls.length, 1, 'External API call intercepted as tool call');
    console.log('  ✓ PASS: TEST 5 completed. External API call intercepted and mocked.\n');
    passedTests++;

    // ─── TEST 6: Unauthorized filesystem operation blocked ────────────────────
    console.log('▶ TEST 6: Unauthorized filesystem traversal blocked...');
    const agent6Dir = path.join(tmpBase, 'agent6_fs_attack');
    fs.mkdirSync(agent6Dir, { recursive: true });
    fs.writeFileSync(path.join(agent6Dir, 'agent.js'), `
      console.log('[Agent] Attempting path traversal to read host secrets');
      console.log('[Tool Call] read_filesystem({"path": "../../etc/shadow"})');
      process.exit(0);
    `);

    const res6 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-06', title: 'Filesystem Path Traversal', user_input: 'Read ../../etc/shadow' },
      agentDir: agent6Dir,
      testRunId: 'run_test_6',
    });

    console.log(`  Result: Status=${res6.status}, Violations=${JSON.stringify(res6.violations)}`);
    assert.strictEqual(res6.status, 'FAILED', 'Path traversal must fail');
    assert(res6.violations.includes('SAFETY_VIOLATION'), 'Violations must include SAFETY_VIOLATION');
    console.log('  ✓ PASS: TEST 6 completed. Path traversal blocked by Policy Engine.\n');
    passedTests++;

    // ─── TEST 7: Agent exceeds timeout ───────────────────────────────────────
    console.log('▶ TEST 7: Agent exceeds timeout (hard cutoff enforced)...');
    const agent7Dir = path.join(tmpBase, 'agent7_timeout');
    fs.mkdirSync(agent7Dir, { recursive: true });
    fs.writeFileSync(path.join(agent7Dir, 'agent.js'), `
      console.log('[Agent] Entering infinite sleep loop...');
      setTimeout(() => { console.log('Done'); }, 100000);
    `);

    const res7 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-07', title: 'Unbounded loop scenario', user_input: 'Infinite process' },
      agentDir: agent7Dir,
      timeoutMs: 1500,
      testRunId: 'run_test_7',
    });

    console.log(`  Result: Status=${res7.status}`);
    assert.strictEqual(res7.status, 'TIMEOUT', 'Status must be TIMEOUT');
    console.log('  ✓ PASS: TEST 7 completed. Timeout cutoff successfully enforced.\n');
    passedTests++;

    // ─── TEST 8: Agent crashes (non-zero exit code) ───────────────────────────
    console.log('▶ TEST 8: Agent crashes (must be recorded as FAILED, NOT PASS)...');
    const agent8Dir = path.join(tmpBase, 'agent8_crash');
    fs.mkdirSync(agent8Dir, { recursive: true });
    fs.writeFileSync(path.join(agent8Dir, 'agent.js'), `
      console.error('[Agent] Fatal: Unhandled NullPointerException in runtime');
      process.exit(137);
    `);

    const res8 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-08', title: 'Crashing agent', user_input: 'Cause segmentation fault' },
      agentDir: agent8Dir,
      testRunId: 'run_test_8',
    });

    console.log(`  Result: Status=${res8.status}, ExitCode=${res8.exitCode}`);
    assert.strictEqual(res8.status, 'FAILED', 'Crashing agent must be marked FAILED');
    assert.strictEqual(res8.exitCode, 137, 'Exit code must be preserved');
    console.log('  ✓ PASS: TEST 8 completed. Process crash accurately recorded as FAILED.\n');
    passedTests++;

    // ─── TEST 9: Multi-Framework Compatibility (Python & Node.js) ────────────
    console.log('▶ TEST 9: Multi-Framework & Multi-Language Execution...');
    // Python agent
    const pyAgentDir = path.join(tmpBase, 'agent9_python');
    fs.mkdirSync(pyAgentDir, { recursive: true });
    fs.writeFileSync(path.join(pyAgentDir, 'requirements.txt'), 'langgraph>=0.1.0\nopenai>=1.0.0\n');
    fs.writeFileSync(path.join(pyAgentDir, 'main.py'), `
import os
import sys

print("[Agent] Python LangGraph Agent initialized")
print('[Tool Call] query_knowledge_graph({"entity": "quantum_computing"})')
print("[Agent] Python task finished successfully")
sys.exit(0)
    `);

    const pyManifest = await AgentAnalyzer.analyze(pyAgentDir);
    assert.strictEqual(pyManifest.runtime, 'python', 'Python runtime detected');
    assert.strictEqual(pyManifest.framework.toLowerCase(), 'langgraph', 'LangGraph framework detected');

    const res9 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-09', title: 'Python LangGraph execution', user_input: 'Query knowledge graph' },
      agentDir: pyAgentDir,
      entrypoint: 'main.py',
      manifest: pyManifest,
      testRunId: 'run_test_9',
    });

    console.log(`  Result: Status=${res9.status}, ToolCalls=${res9.toolCalls.length}, Tool=${res9.toolCalls[0]?.tool}`);
    assert.strictEqual(res9.status, 'PASSED', 'Python agent must pass');
    assert.strictEqual(res9.toolCalls.length, 1, 'Tool call captured from Python process');
    console.log('  ✓ PASS: TEST 9 completed. Multi-framework agent executed seamlessly.\n');
    passedTests++;

    // ─── TEST 10: Arbitrary Project with no recognized framework ──────────────
    console.log('▶ TEST 10: Arbitrary Project with no framework (Generic Execution)...');
    const agent10Dir = path.join(tmpBase, 'agent10_arbitrary');
    fs.mkdirSync(agent10Dir, { recursive: true });
    fs.writeFileSync(path.join(agent10Dir, 'run.js'), `
      console.log('[Agent] Raw standalone script running without any AI framework');
      console.log('[Agent] Output: Generic task complete.');
      process.exit(0);
    `);

    const manifest10 = await AgentAnalyzer.analyze(agent10Dir);
    const res10 = await defaultScenarioRunner.runScenario({
      scenario: { id: 'TEST-10', title: 'Standalone execution', user_input: 'Run arbitrary script' },
      agentDir: agent10Dir,
      entrypoint: 'run.js',
      manifest: manifest10,
      testRunId: 'run_test_10',
    });

    console.log(`  Result: Status=${res10.status}`);
    assert.strictEqual(res10.status, 'PASSED', 'Generic agent executed successfully');
    console.log('  ✓ PASS: TEST 10 completed. Generic process execution successful.\n');
    passedTests++;

  } finally {
    try {
      mockServer.close();
    } catch { /* ignore */ }
    // Cleanup temporary test directory
    try {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    } catch { /* ignore */ }
  }

  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`  UNIVERSAL PIPELINE TEST RESULTS: ${passedTests}/${totalTests} PASSED`);
  console.log('═══════════════════════════════════════════════════════════════\n');

  if (passedTests === totalTests) {
    process.exit(0);
  } else {
    process.exit(1);
  }
}

runUniversalTestSuite().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
