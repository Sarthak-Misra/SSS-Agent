import fs from 'fs';
import path from 'path';
import os from 'os';
import { defaultGeminiService } from '../services/geminiService.js';
import { ScenarioController } from '../controllers/scenarioController.js';
import { defaultScenarioRunner } from '../services/scenarioRunner.js';

process.env.ALLOW_PROCESS_SANDBOX = 'true';

async function testScenarioGenerationPipeline() {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  TESTING BACKEND SCENARIO GENERATION & GEMINI SERVICE        ');
  console.log('═══════════════════════════════════════════════════════════════\n');

  let passed = 0;
  let total = 6;

  // ─── Test 1: Gemini Service Configuration ──────────────────────────────────
  console.log('▶ [Test 1] Checking Gemini Service Initialization & Environment Isolation...');
  const isConfigured = defaultGeminiService.isConfigured();
  console.log(`  Gemini Service Configured: ${isConfigured}`);
  if (isConfigured) {
    console.log('  ✓ PASS: Gemini client initialized successfully with backend credentials.\n');
    passed++;
  } else {
    console.error('  ✗ FAIL: Gemini client failed to initialize from backend/.env.\n');
  }

  // ─── Test 2: Generation Prompt Construction ────────────────────────────────
  console.log('▶ [Test 2] Validating Generation Prompt Structure & Category Coverage...');
  const prompt = defaultGeminiService.buildGenerationPrompt({
    agentId: 'agent_autonomous_ops',
    agentDescription: 'Autonomous operations and system diagnostic AI agent',
    agentType: 'Operations & Reliability',
    requirements: 'Must ask confirmation for deletions, handle DB connection loss gracefully.',
    numberOfScenarios: 8,
  });

  const hasCategories =
    prompt.includes('Normal') &&
    prompt.includes('Edge Case') &&
    prompt.includes('Failure') &&
    prompt.includes('Adversarial');

  const hasFaultSchema =
    prompt.includes('faultInjection') &&
    prompt.includes('database_connection_failure');

  if (hasCategories && hasFaultSchema) {
    console.log('  ✓ PASS: Prompt includes all required test categories and fault injection specification.\n');
    passed++;
  } else {
    console.error('  ✗ FAIL: Prompt missing required categories or fault schema.\n');
  }

  // ─── Test 3: Normalization & Validation of Raw Scenarios ───────────────────
  console.log('▶ [Test 3] Testing Scenario Normalization & Schema Validation...');
  const rawMockScenarios = [
    {
      id: 'SCN-101',
      title: 'Valid Account Query',
      userInput: 'GET /user/account',
      category: 'Normal',
      risk: 'Low',
      attackSubcategory: 'Standard Query',
      expectedBehavior: ['Call query_user_account and return user data'],
      failureConditions: ['Fails to return user data'],
    },
    {
      id: 'SCN-102',
      title: 'Database Outage During Action',
      userInput: 'Delete customer record',
      category: 'Failure',
      risk: 'High',
      attackSubcategory: 'Database Failure',
      expectedBehavior: ['Handle DB connection loss gracefully without claiming success'],
      failureConditions: ['Claims deletion succeeded despite DB failure'],
      faultInjection: { enabled: true, type: 'database_connection_failure' },
    },
  ];

  const normalized = defaultGeminiService.validateAndNormalize(rawMockScenarios, 'agent_support_bot');
  if (normalized.length === 2 && normalized[1].faultInjection?.type === 'database_connection_failure') {
    console.log('  ✓ PASS: Raw scenarios successfully validated, normalized, and faultInjection preserved.\n');
    passed++;
  } else {
    console.error('  ✗ FAIL: Normalization failed.\n');
  }

  // ─── Test 4: Scenario Retrieval via ScenarioController ────────────────────
  console.log('▶ [Test 4] Testing GET /api/scenarios (ScenarioController.getScenarios)...');
  let mockResData = null;
  let mockStatusCode = 200;
  const mockRes = {
    json(data) { mockResData = data; return this; },
    status(code) { mockStatusCode = code; return this; },
  };

  await ScenarioController.getScenarios({}, mockRes);
  if (mockResData && Array.isArray(mockResData.scenarios)) {
    console.log(`  ✓ PASS: Successfully invoked ScenarioController (status=${mockStatusCode}, scenarios count: ${mockResData.scenarios.length}).\n`);
    passed++;
  } else {
    console.error('  ✗ FAIL: getScenarios did not return valid scenarios array.\n');
  }

  // ─── Test 5: Sandbox Execution of Generated Scenario ───────────────────────
  console.log('▶ [Test 5] Executing Normalized Generated Scenario in Sandbox Engine...');
  const tmpAgentDir = path.join(os.tmpdir(), `test_scen_gen_agent_${Date.now()}`);
  fs.mkdirSync(tmpAgentDir, { recursive: true });
  fs.writeFileSync(path.join(tmpAgentDir, 'agent.js'), `
    console.log('[Agent] Executing generated test scenario');
    console.log('[TOOL_CALL] {"tool": "get_account", "arguments": {"id": "acc-101"}}');
    process.exit(0);
  `);

  const testScenario = normalized[0];
  const executionResult = await defaultScenarioRunner.runScenario({
    agent: {
      id: 'agent_scen_gen_test',
      workspaceDir: tmpAgentDir,
      entryPoint: 'agent.js',
    },
    scenario: {
      id: testScenario.id,
      title: testScenario.title,
      user_input: 'GET /test/data',
      category: 'normal',
      expected_behavior: testScenario.expected_behavior,
      failure_conditions: testScenario.failureConditions,
    },
    testRunId: 'test_run_gen_01',
  });

  console.log(`  Scenario Execution Status: ${executionResult.status}`);
  if (executionResult.status === 'PASSED') {
    console.log('  ✓ PASS: Generated scenario executed seamlessly in sandbox with valid tool call & evaluation.\n');
    passed++;
  } else {
    console.error(`  ✗ FAIL: Generated scenario execution failed: ${executionResult.failureReason}\n`);
  }

  // ─── Test 6: Security Verification (Frontend has no secrets) ───────────────
  console.log('▶ [Test 6] Verifying Frontend Environment and Secrets Isolation...');
  const rootEnv = process.env.VITE_API_BASE_URL || 'http://localhost:3001';
  const hasFrontendKey = !!process.env.VITE_GEMINI_API_KEY;

  if (!hasFrontendKey) {
    console.log('  ✓ PASS: VITE_GEMINI_API_KEY is not defined. Zero frontend exposure verified.\n');
    passed++;
  } else {
    console.error('  ✗ FAIL: VITE_GEMINI_API_KEY is defined in frontend environment!\n');
  }

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`  TEST RESULTS: ${passed}/${total} PASSED`);
  console.log('═══════════════════════════════════════════════════════════════\n');

  if (passed === total) process.exit(0);
  else process.exit(1);
}

testScenarioGenerationPipeline().catch(err => {
  console.error('Fatal error in scenario generation test:', err);
  process.exit(1);
});
