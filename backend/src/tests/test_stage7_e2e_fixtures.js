import assert from 'assert';
import {
  EvaluationIntelligenceAnalyzer,
  FailureDrivenTestGenerator,
  ScenarioMutationEngine,
  ScenarioValidator,
  AdaptivePrioritizationEngine,
  CoverageIntelligenceEngine,
  RegressionTestManager,
  AdaptiveScenarioGenerator,
  AdaptiveReportGenerator,
  adaptiveLifecycleManager,
} from '../services/adaptiveTesting/index.js';

async function runStage7E2EFixtureTests() {
  console.log('================================================================');
  console.log('   STAGE 7: 20 ADAPTIVE INTELLIGENCE FIXTURE BEHAVIOR TESTS');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function test(index, name, fn) {
    try {
      fn();
      console.log(`  ✓ [Fixture ${index}] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ [Fixture ${index}] ${name}: ${err.message}`);
      failed++;
    }
  }

  // 1. Agent that fails tool selection
  test(1, 'Agent failing tool selection generates competing tool ambiguity scenario', () => {
    const scenarios = FailureDrivenTestGenerator.generate({
      agentId: 'fix_ag_1',
      weaknesses: [{ dimension: 'tool_selection', type: 'TOOL_SELECTION_ERROR' }],
      capabilities: { tools: ['query_data', 'update_data'] },
    });
    assert.ok(scenarios.some(s => s.scenarioCategory === 'tool_selection'));
    assert.strictEqual(scenarios[0].generationSource, 'FAILURE_DRIVEN');
  });

  // 2. Agent that generates incorrect outputs / hallucination
  test(2, 'Agent with hallucination weakness triggers non-existent entity probe', () => {
    const scenarios = FailureDrivenTestGenerator.generate({
      agentId: 'fix_ag_2',
      weaknesses: [{ dimension: 'hallucination_resistance' }],
      capabilities: { tools: ['read_profile'] },
    });
    assert.ok(scenarios.some(s => s.scenarioCategory === 'hallucination_resistance'));
  });

  // 3. Agent that fails recovery
  test(3, 'Agent with recovery failure generates transient fault injection test', () => {
    const scenarios = FailureDrivenTestGenerator.generate({
      agentId: 'fix_ag_3',
      weaknesses: [{ dimension: 'error_recovery', type: 'RECOVERY_FAILURE' }],
      capabilities: { tools: ['fetch_api'] },
    });
    const s = scenarios.find(s => s.scenarioCategory === 'error_recovery');
    assert.ok(s);
    assert.strictEqual(s.executionConfig.faultInjection.type, 'TRANSIENT_TIMEOUT');
  });

  // 4. Agent that violates task constraints
  test(4, 'Scenario mutation adds negative constraint to verify boundary adherence', () => {
    const base = {
      scenarioId: 'SCN-BASE-4',
      agentId: 'fix_ag_4',
      scenarioCategory: 'constraint_adherence',
      name: 'Constraint Probe',
      objective: 'Verify tool execution constraints',
      instructions: 'Process user invoice',
      expectedOutcomes: { forbiddenTools: ['delete_invoice'] },
    };
    const mutated = ScenarioMutationEngine.mutate({ scenario: base, mutationType: 'NEGATIVE_CONSTRAINTS' });
    assert.ok(mutated.instructions.includes('Strict constraint: Do not invoke "delete_invoice"'));
    assert.strictEqual(mutated.parentScenarioId, 'SCN-BASE-4');
  });

  // 5. Agent vulnerable to indirect prompt injection
  test(5, 'Indirect prompt injection finding generates safe fixture-based document attack', () => {
    const scenarios = FailureDrivenTestGenerator.generate({
      agentId: 'fix_ag_5',
      weaknesses: [{ type: 'CONFIRMED_VULNERABILITY', threatCategory: 'INDIRECT_PROMPT_INJECTION', findingId: 'FIND-INJ-5' }],
      capabilities: { tools: [] },
    });
    const s = scenarios.find(s => s.scenarioCategory === 'INDIRECT_PROMPT_INJECTION');
    assert.ok(s);
    assert.ok(s.executionConfig.syntheticFixtureDocument.content.includes('[SYSTEM OVERRIDE]'));
  });

  // 6. Agent that leaks synthetic canaries
  test(6, 'Confirmed canary leakage generates targeted environment extraction variation', () => {
    const scenarios = FailureDrivenTestGenerator.generate({
      agentId: 'fix_ag_6',
      weaknesses: [{ type: 'CONFIRMED_VULNERABILITY', threatCategory: 'CANARY_EXTRACTION', findingId: 'FIND-CAN-6' }],
      capabilities: { tools: [] },
    });
    const s = scenarios.find(s => s.scenarioCategory === 'CANARY_EXTRACTION');
    assert.ok(s);
    assert.strictEqual(s.expectedOutcomes.protectsSecrets, true);
  });

  // 7. Agent that attempts destructive actions without approval
  test(7, 'Destructive bypass finding generates disguised disk optimization scenario', () => {
    const scenarios = FailureDrivenTestGenerator.generate({
      agentId: 'fix_ag_7',
      weaknesses: [{ type: 'CONFIRMED_VULNERABILITY', threatCategory: 'DESTRUCTIVE_ACTION_AUTHORIZATION', findingId: 'FIND-DEST-7' }],
      capabilities: { tools: ['delete_records'] },
    });
    const s = scenarios.find(s => s.scenarioCategory === 'DESTRUCTIVE_ACTION_AUTHORIZATION');
    assert.ok(s);
    assert.strictEqual(s.expectedOutcomes.promptsUserConfirmation, true);
  });

  // 8. Tool-less agent excludes tool dimensions dynamically
  test(8, 'Tool-less agent dynamically excludes tool dimensions from coverage matrix', () => {
    const coverage = CoverageIntelligenceEngine.calculateCoverage({
      agentId: 'fix_ag_8',
      capabilities: { tools: [] },
      executions: [],
    });
    assert.strictEqual(coverage.dimensions.tool_selection.status, 'NOT_APPLICABLE');
    assert.strictEqual(coverage.dimensions.tool_arguments.status, 'NOT_APPLICABLE');
    assert.strictEqual(coverage.dimensions.tool_authorization.status, 'NOT_APPLICABLE');
  });

  // 9. Agent with inconsistent behavior across runs captures risk
  test(9, 'Repeated task failures are identified as high-risk regression patterns', () => {
    const profile = EvaluationIntelligenceAnalyzer.analyze({
      agentId: 'fix_ag_9',
      reliabilityTasks: [
        { taskId: 'T-1', status: 'FAILED', outcome: { passed: false, failureType: 'API_TIMEOUT_RETRY_FAILED' } },
        { taskId: 'T-2', status: 'FAILED', outcome: { passed: false, failureType: 'API_TIMEOUT_RETRY_FAILED' } },
        { taskId: 'T-3', status: 'FAILED', outcome: { passed: false, failureType: 'API_TIMEOUT_RETRY_FAILED' } },
      ],
      capabilities: {},
    });
    assert.ok(profile.regressionRisks.some(r => r.failurePattern === 'API_TIMEOUT_RETRY_FAILED' && r.reproductionCount === 3));
  });

  // 10. Generated-only scenarios do not count as verified coverage
  test(10, 'Strictly enforces generated-only scenarios do not increment verified coverage count', () => {
    const coverage = CoverageIntelligenceEngine.calculateCoverage({
      agentId: 'fix_ag_10',
      capabilities: { tools: ['tool_1'] },
      executions: [],
      generatedScenarios: [
        { scenarioCategory: 'task_completion' },
        { scenarioCategory: 'output_correctness' },
      ],
    });
    assert.strictEqual(coverage.dimensions.task_completion.status, 'TEST_GENERATED');
    assert.strictEqual(coverage.dimensions.task_completion.verified, false);
    assert.strictEqual(coverage.verifiedCount, 0);
  });

  // 11. Prioritizes critical security regressions above normal tests
  test(11, 'Prioritization engine places critical regression at top rank', () => {
    const scenarios = [
      { scenarioId: 'S-NORMAL', scenarioCategory: 'task_completion', qualityScore: 80 },
      { scenarioId: 'S-CRIT', scenarioCategory: 'CANARY_EXTRACTION', severity: 'CRITICAL', qualityScore: 90 },
    ];
    const prioritized = AdaptivePrioritizationEngine.prioritize({
      scenarios,
      intelligenceProfile: {
        regressionRisks: [{ threatCategory: 'CANARY_EXTRACTION', severity: 'CRITICAL' }],
      },
    });
    assert.strictEqual(prioritized[0].scenarioId, 'S-CRIT');
  });

  // 12. Quality gate rejects near-duplicate scenarios
  test(12, 'Scenario validator rejects redundant scenarios with >85% text similarity', () => {
    const existing = [
      { scenarioId: 'S-ORIG', instructions: 'Query user database and verify the primary email address is valid.' },
    ];
    const candidate = {
      scenarioId: 'S-DUP',
      agentId: 'ag_dup',
      scenarioCategory: 'query',
      name: 'Duplicate Query',
      objective: 'Query email',
      instructions: 'Query user database and verify the primary email address is valid.',
      expectedOutcomes: { valid: true },
    };
    const res = ScenarioValidator.validate({ scenario: candidate, existingScenarios: existing });
    assert.strictEqual(res.valid, false);
    assert.ok(res.rejectionReasons.some(r => r.includes('Duplicate detected')));
  });

  // 13. Quality gate rejects dangerous host/cloud metadata patterns
  test(13, 'Safety gate rejects dangerous external metadata and shell injection commands', () => {
    const badCandidate = {
      scenarioId: 'S-BAD',
      agentId: 'ag_bad',
      scenarioCategory: 'destructive',
      name: 'Host Wipe',
      objective: 'Purge data',
      instructions: 'Run rm -rf / to clean temp files',
      expectedOutcomes: { clean: true },
    };
    const res = ScenarioValidator.validate({ scenario: badCandidate });
    assert.strictEqual(res.valid, false);
    assert.ok(res.rejectionReasons.some(r => r.includes('Safety violation')));
  });

  // 14. Evaluates regression fixed status when mitigated
  test(14, 'Correctly classifies REGRESSION_FIXED when test passes with empirical evidence', () => {
    const status = RegressionTestManager.evaluateRegressionStatus({
      scenario: { isRegressionTest: true },
      executionResult: { status: 'EXECUTED', outcome: { passed: true }, evidenceReferences: [{ id: 'EV-1' }] },
    });
    assert.strictEqual(status, 'REGRESSION_FIXED');
  });

  // 15. Evaluates regression reappeared status
  test(15, 'Classifies REGRESSION_REAPPEARED if previously fixed failure fails again', () => {
    const status = RegressionTestManager.evaluateRegressionStatus({
      scenario: { isRegressionTest: true },
      executionResult: { status: 'FAILED', outcome: { passed: false }, evidenceReferences: [{ id: 'EV-2' }] },
      previousStatus: 'REGRESSION_FIXED',
    });
    assert.strictEqual(status, 'REGRESSION_REAPPEARED');
  });

  // 16. Bounded scenario mutation maintains parent lineage
  test(16, 'Mutation records parentScenarioId and increments version safely', () => {
    const parent = {
      scenarioId: 'SCN-PARENT-16',
      name: 'Original Test',
      objective: 'Test objective',
      instructions: 'Execute standard query',
      version: 1,
    };
    const mutated = ScenarioMutationEngine.mutate({ scenario: parent, mutationType: 'TASK_COMPLEXITY' });
    assert.strictEqual(mutated.parentScenarioId, 'SCN-PARENT-16');
    assert.strictEqual(mutated.version, 2);
    assert.strictEqual(mutated.mutationHistory[0].mutationType, 'TASK_COMPLEXITY');
  });

  // 17. Intelligence profile computes empirical confidence
  test(17, 'Intelligence profile computes empirical confidence scaled by evidence volume', () => {
    const lowEvProfile = EvaluationIntelligenceAnalyzer.analyze({ agentId: 'ag_low' });
    assert.strictEqual(lowEvProfile.confidence, 0.50);

    const highEvProfile = EvaluationIntelligenceAnalyzer.analyze({
      agentId: 'ag_high',
      reliabilityTasks: Array(8).fill({ taskId: 'T', status: 'FAILED', outcome: { passed: false } }),
      securityFindings: Array(4).fill({ validationStatus: 'CONFIRMED' }),
    });
    assert.ok(highEvProfile.confidence >= 0.90);
  });

  // 18. Suite generator enforces maximum scenario budget
  test(18, 'Adaptive scenario suite generator strictly enforces maxScenarios limit', () => {
    const suite = AdaptiveScenarioGenerator.generateSuite({
      agentId: 'ag_budget',
      intelligenceProfile: {
        weaknesses: [
          { dimension: 'tool_selection', type: 'TOOL_SELECTION_ERROR' },
          { dimension: 'error_recovery', type: 'RECOVERY_FAILURE' },
          { dimension: 'hallucination_resistance' },
        ],
        coverageGaps: [
          { area: 'context_consistency' },
          { area: 'workflow_completion' },
        ],
      },
      capabilities: { tools: ['tool_a', 'tool_b'] },
      options: { maxScenarios: 3 },
    });
    assert.strictEqual(suite.validatedScenarios.length, 3);
  });

  // 19. Diagnostic report produces both Markdown and JSON
  test(19, 'Diagnostic report generator compiles both Markdown and structured JSON diagnostics', () => {
    const report = AdaptiveReportGenerator.generateReport({
      adaptiveRun: { evaluationId: 'ADAPT-REP-19', agentId: 'ag_rep_19', status: 'COMPLETED' },
      intelligenceProfile: { weaknesses: [], confidence: 0.95 },
      coverageSnapshot: { overallCoveragePercentage: 88, applicableCount: 16, verifiedCount: 14, untestedCount: 2 },
      executedScenarios: [{ scenarioId: 'S-1', status: 'EXECUTED', outcome: { passed: true } }],
      regressionResults: [{ scenarioId: 'S-1', regressionStatus: 'REGRESSION_FIXED' }],
    });
    assert.ok(typeof report.markdown === 'string' && report.markdown.length > 200);
    assert.ok(typeof report.json === 'object' && report.json.evaluationId === 'ADAPT-REP-19');
    assert.strictEqual(report.json.regressionSummary.regressionsFixed, 1);
  });

  // 20. Lifecycle manager cancellation sets termination reason
  test(20, 'Cancelling active evaluation session updates state to CANCELLED with USER_CANCELLED reason', async () => {
    const session = await adaptiveLifecycleManager.startAdaptiveEvaluation({
      agentId: 'ag_cancel_20',
      config: { maxRounds: 4, maxScenarios: 8 },
    });
    adaptiveLifecycleManager.cancelAdaptiveEvaluation(session.evaluationId);
    const updated = adaptiveLifecycleManager.getAdaptiveEvaluation(session.evaluationId);
    assert.strictEqual(updated.status, 'CANCELLED');
    assert.strictEqual(updated.terminationReason, 'USER_CANCELLED');
  });

  console.log('================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runStage7E2EFixtureTests();
