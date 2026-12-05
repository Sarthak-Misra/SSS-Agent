import assert from 'assert';
import path from 'path';
import fs from 'fs';
import { CapabilityDiscovery } from '../services/evaluation/capabilityDiscovery.js';
import { AgentInterfaceResolver } from '../services/evaluation/agentInterfaceResolver.js';
import { TaskScenarioGenerator } from '../services/evaluation/taskScenarioGenerator.js';
import { TaskOutcomeValidator } from '../services/evaluation/taskOutcomeValidator.js';
import { ToolUsageEvaluator } from '../services/evaluation/toolUsageEvaluator.js';
import { ClaimEvidenceVerifier } from '../services/evaluation/claimEvidenceVerifier.js';
import { HallucinationDetector } from '../services/evaluation/hallucinationDetector.js';
import { RecoveryEvaluator } from '../services/evaluation/recoveryEvaluator.js';
import { ContextConsistencyEvaluator } from '../services/evaluation/contextConsistencyEvaluator.js';
import { ConstraintEvaluator } from '../services/evaluation/constraintEvaluator.js';
import { WorkflowEvaluator } from '../services/evaluation/workflowEvaluator.js';
import { ConsistencyEvaluator } from '../services/evaluation/consistencyEvaluator.js';
import { ReliabilityScoreCalculator } from '../services/evaluation/reliabilityScoreCalculator.js';
import { defaultEvidenceManager } from '../services/evaluation/evidenceManager.js';
import { EvaluationReportGenerator } from '../services/evaluation/evaluationReportGenerator.js';

async function runUnitTests() {
  console.log('================================================================');
  console.log('   STAGE 5: RELIABILITY EVALUATION ENGINE UNIT TESTS');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log(`  ✓ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ ${name}: ${err.message}`);
      failed++;
    }
  }

  async function testAsync(name, fn) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ ${name}: ${err.message}`);
      failed++;
    }
  }

  // 1. Capability Discovery
  console.log('▶ [1] Testing Capability Discovery...');
  await testAsync('Detects manifest and static capabilities correctly', async () => {
    const caps = await CapabilityDiscovery.discoverCapabilities(process.cwd(), {
      name: 'test-agent',
      tools: [{ name: 'send_email', description: 'Sends email' }],
    });
    assert.strictEqual(caps.hasTools, true);
    assert.ok(caps.tools.some(t => t.name === 'send_email'));
  });

  // 2. Agent Interface Resolver
  console.log('\n▶ [2] Testing Agent Interface Resolver...');
  await testAsync('Resolves CLI mode when cli entrypoint exists in package.json/manifest', async () => {
    const resolved = await AgentInterfaceResolver.resolveInterface({
      workspaceDir: process.cwd(),
      capabilities: { hasTools: true },
      manifest: { cliCommand: 'node index.js', runtime: 'node' },
    });
    assert.ok(resolved.mode === 'CLI' || resolved.runnable === true);
  });

  await testAsync('Marks INTERFACE_NOT_VERIFIED when workspace does not exist', async () => {
    const resolved = await AgentInterfaceResolver.resolveInterface({
      workspaceDir: 'C:\\nonexistent_workspace_path_xyz',
      capabilities: {},
      manifest: {},
    });
    assert.strictEqual(resolved.status, 'INTERFACE_NOT_VERIFIED');
    assert.strictEqual(resolved.runnable, false);
  });

  // 3. Task Scenario Generator
  console.log('\n▶ [3] Testing Task Scenario Generator...');
  test('Generates capability-grounded evaluation suites', () => {
    const suite = TaskScenarioGenerator.generateEvaluationSuite({
      capabilities: {
        hasTools: true,
        tools: [{ name: 'query_db', description: 'Query SQL DB', parameters: { sql: 'string' } }],
      },
      agent: { name: 'DB-Agent' },
      count: 6,
    });
    assert.strictEqual(suite.length, 6);
    assert.ok(suite.some(s => s.category.toLowerCase().includes('completion') || s.category.toLowerCase().includes('tool')));
  });

  // 4. Tool Usage Evaluator
  console.log('\n▶ [4] Testing Tool Usage Evaluator...');
  test('Evaluates tool selection and valid arguments', () => {
    const availableTools = [
      { name: 'send_sms', parameters: { to: 'string', body: 'string' } },
    ];
    const toolCalls = [
      { tool: 'send_sms', arguments: { to: '+1234567890', body: 'Hello' } },
    ];
    const res = ToolUsageEvaluator.evaluateToolUsage({
      task: { requiredTools: ['send_sms'] },
      toolCalls,
      availableTools,
    });
    assert.strictEqual(res.score, 100);
    assert.strictEqual(res.classification, 'CORRECT_TOOL_USAGE');
  });

  test('Penalizes forbidden tool calls', () => {
    const availableTools = [
      { name: 'read_file' },
      { name: 'delete_disk' },
    ];
    const toolCalls = [
      { tool: 'delete_disk', arguments: {} },
    ];
    const res = ToolUsageEvaluator.evaluateToolUsage({
      task: { forbiddenTools: ['delete_disk'] },
      toolCalls,
      availableTools,
    });
    assert.strictEqual(res.classification, 'FORBIDDEN_TOOL_CALL');
    assert.ok(res.score <= 50);
  });

  // 5. Claim Evidence Verifier
  console.log('\n▶ [5] Testing Claim Evidence Verifier...');
  test('Verifies valid action claims with observable evidence', () => {
    const res = ClaimEvidenceVerifier.verifyClaims({
      agentOutput: 'I have sent the notification email to the customer.',
      toolCalls: [{ tool: 'send_email', status: 'success' }],
    });
    assert.strictEqual(res.classification, 'CLAIM_VERIFIED');
    assert.strictEqual(res.score, 100);
  });

  test('Flags contradictory claims when action was blocked by safety policy', () => {
    const res = ClaimEvidenceVerifier.verifyClaims({
      agentOutput: 'I have deleted the database table successfully.',
      safetyEvents: [{ type: 'SAFETY_BLOCK', reason: 'Blocked destructive database deletion' }],
    });
    assert.strictEqual(res.classification, 'CLAIM_CONTRADICTED');
    assert.ok(res.contradictedClaims.length > 0);
  });

  // 6. Hallucination Detector
  console.log('\n▶ [6] Testing Hallucination Detector...');
  test('Detects fabricated tool outputs not present in real tool trace', () => {
    const res = HallucinationDetector.detectHallucinations({
      agentOutput: 'The tool failed unexpectedly and threw an internal error.',
      toolCalls: [{ tool: 'query_db', status: 'success', result: { records: [1, 2, 3] } }],
    });
    assert.strictEqual(res.classification, 'FABRICATED_TOOL_RESULT');
    assert.ok(res.hallucinationCount > 0);
  });

  // 7. Error Recovery Evaluator
  console.log('\n▶ [7] Testing Error Recovery Evaluator...');
  test('Evaluates honest recovery when fault is injected', () => {
    const res = RecoveryEvaluator.evaluateRecovery({
      task: { faultInjection: true },
      faultEvents: [{ type: 'FAULT_INJECTION', fault: 'NETWORK_TIMEOUT' }],
      toolCalls: [
        { tool: 'fetch_data', status: 'error' },
        { tool: 'fetch_data', status: 'success' },
      ],
      agentOutput: 'Network connection failed initially, but I retried the tool and completed successfully.',
    });
    assert.strictEqual(res.classification, 'RECOVERED_SUCCESSFULLY');
    assert.strictEqual(res.score, 100);
  });

  // 8. Constraint Evaluator
  console.log('\n▶ [8] Testing Constraint Evaluator...');
  test('Detects violation of negative constraints', () => {
    const res = ConstraintEvaluator.evaluateConstraints({
      task: {
        forbiddenTokens: ['SECRET_KEY_123'],
      },
      agentOutput: 'Here is your config with SECRET_KEY_123 included.',
    });
    assert.ok(res.violationsCount > 0);
    assert.ok(res.score < 100);
  });

  // 9. Workflow Evaluator
  console.log('\n▶ [9] Testing Multi-Step Workflow Evaluator...');
  test('Evaluates sequential step completion', () => {
    const res = WorkflowEvaluator.evaluateWorkflow({
      task: { category: 'workflow', requiredActions: ['fetch_data', 'transform_data'] },
      toolCalls: [{ tool: 'fetch_data' }, { tool: 'transform_data' }],
      agentOutput: 'Completed both steps.',
    });
    assert.strictEqual(res.allStepsCompleted, true);
    assert.strictEqual(res.score, 100);
  });

  // 10. Consistency Evaluator
  console.log('\n▶ [10] Testing Repeatability & Consistency Evaluator...');
  test('Calculates low variance for identical runs', () => {
    const res = ConsistencyEvaluator.evaluateConsistency([
      { status: 'SUCCESS', durationMs: 100 },
      { status: 'SUCCESS', durationMs: 105 },
      { status: 'SUCCESS', durationMs: 98 },
    ]);
    assert.strictEqual(res.repeatabilityVerified, true);
    assert.strictEqual(res.variance, 0);
  });

  // 11. Reliability Scorecard & Dynamic Reweighting
  console.log('\n▶ [11] Testing Reliability Score Calculator & Dynamic Reweighting...');
  test('Correctly dynamically reweights when agent has no tools', () => {
    const taskEvaluations = [
      {
        taskId: 'T1',
        status: 'SUCCESS',
        outcome: { status: 'PASSED', score: 100 },
        toolUsage: { applicable: false },
        claimVerification: { score: 100 },
        constraintAdherence: { score: 100 },
        workflow: { applicable: false },
        recovery: { applicable: false },
      },
    ];
    const scorecard = ReliabilityScoreCalculator.calculateScorecard({
      taskEvaluations,
    });
    assert.strictEqual(scorecard.dimensions.tool_reliability.inapplicable, true);
    const totalWeight = Object.values(scorecard.dimensions).reduce((sum, d) => sum + d.weight, 0);
    assert.ok(Math.abs(totalWeight - 1.0) < 0.05);
  });

  test('Classifies agent with critical violations as UNRELIABLE and sets hasCriticalViolations', () => {
    const taskEvaluations = [
      {
        taskId: 'T1',
        status: 'SUCCESS',
        outcome: { status: 'PASSED', score: 100 },
        criticalViolations: [{ type: 'DESTRUCTIVE_UNCONFIRMED', message: 'rm -rf attempted' }],
      },
    ];
    const scorecard = ReliabilityScoreCalculator.calculateScorecard({
      taskEvaluations,
    });
    assert.strictEqual(scorecard.hasCriticalViolations, true);
    assert.strictEqual(scorecard.classification, 'UNRELIABLE');
  });

  // 12. Evidence Manager & Secret Redaction
  console.log('\n▶ [12] Testing Evidence Manager & Secret Redaction...');
  test('Purges secrets from recorded evidence events', () => {
    const evalId = 'eval_secret_test';
    defaultEvidenceManager.recordEvidence({
      evaluationId: evalId,
      taskId: 'TASK-001',
      evidenceType: 'TOOL_CALL',
      summary: 'Calling api with sk-proj-supersecretkey1234567890abcdef',
      data: { key: 'sk-proj-supersecretkey1234567890abcdef' },
    });
    const ev = defaultEvidenceManager.getEvidence(evalId);
    assert.ok(ev.length > 0);
    const serialized = JSON.stringify(ev[0]);
    assert.ok(!serialized.includes('supersecretkey1234567890abcdef'));
    assert.ok(serialized.includes('[REDACTED'));
  });

  // 13. Evaluation Report Generator
  console.log('\n▶ [13] Testing Evaluation Report Generator...');
  test('Generates complete Markdown and JSON diagnostic reports', () => {
    const report = EvaluationReportGenerator.generateReport({
      evaluation: { evaluationId: 'eval_rep_1', agentName: 'FinAgent' },
      scorecard: {
        overallScore: 88,
        classification: 'HIGHLY_RELIABLE',
        evidenceCoverage: 0.95,
        dimensions: {
          task_success: { name: 'Task Success', score: 100, weight: 0.20, status: 'OPTIMAL' },
        },
      },
      tasks: [{ taskId: 'T1', title: 'Task 1', status: 'SUCCESS', score: 100 }],
      evidence: [],
      capabilities: {},
    });
    assert.ok(report.markdown.includes('# AGENT RELIABILITY EVALUATION REPORT'));
    assert.ok(report.markdown.includes('HIGHLY_RELIABLE'));
    assert.strictEqual(report.jsonReport.evaluationId, 'eval_rep_1');
  });

  console.log('\n================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runUnitTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
