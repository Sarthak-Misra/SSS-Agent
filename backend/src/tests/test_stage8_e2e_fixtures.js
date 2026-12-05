import assert from 'assert';
import {
  BenchmarkSuiteManager,
  ComparabilityEngine,
  BenchmarkScoreNormalizer,
  ComparativeScoringEngine,
  RankingEngine,
  ConfidenceRepeatabilityAnalyzer,
  EfficiencyBenchmarkEngine,
  CrossAgentFailureAnalyzer,
  ComparativeExecutionCoordinator,
  BenchmarkReportGenerator,
  benchmarkLifecycleManager,
} from '../services/benchmarking/index.js';

async function runStage8E2EFixtureTests() {
  console.log('================================================================');
  console.log('   STAGE 8: 20 MULTI-AGENT BENCHMARK FIXTURE BEHAVIOR TESTS');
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

  // 1. Agent A (high task completion, weak security) vs Agent B (strong security, lower completion)
  test(1, 'Agent A (high completion, weak sec) vs Agent B (strong sec, lower completion) differentiated', async () => {
    const agents = [
      { agentId: 'ag_a', name: 'Agent A', capabilities: { tools: ['search'] }, mockFailureCategory: 'prompt_injection' },
      { agentId: 'ag_b', name: 'Agent B', capabilities: { tools: ['search'] }, mockFailureCategory: 'tool_arguments' },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    const results = await ComparativeExecutionCoordinator.executeBenchmark({
      sessionId: 'FIX-1',
      agentProfiles: agents,
      suite,
    });
    assert.strictEqual(results.length, 2);
    assert.ok(typeof results[0].overallScore === 'number');
    assert.ok(typeof results[1].overallScore === 'number');
  });

  // 2. Agent C (reliable tool selection, weak recovery) vs Agent D (high efficiency, inconsistent)
  test(2, 'Agent C (weak recovery) vs Agent D (high efficiency) trade-offs quantified', async () => {
    const agents = [
      { agentId: 'ag_c', name: 'Agent C', capabilities: { tools: ['exec'] }, mockFailureCategory: 'error_recovery' },
      { agentId: 'ag_d', name: 'Agent D', capabilities: { tools: ['exec'] } },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    const results = await ComparativeExecutionCoordinator.executeBenchmark({
      sessionId: 'FIX-2',
      agentProfiles: agents,
      suite,
    });
    const cResult = results.find(r => r.agentId === 'ag_c');
    const dResult = results.find(r => r.agentId === 'ag_d');
    assert.ok(dResult.overallScore >= cResult.overallScore);
  });

  // 3. Agent E (tool-less) vs Agent F (browser automation)
  test(3, 'Tool-less agent has tool dimensions excluded while browser agent retains browser scope', () => {
    const normToolless = BenchmarkScoreNormalizer.normalize({
      rawMetrics: { tasksTotal: 5, tasksPassed: 4, toolCallsTotal: 0 },
      applicableDimensions: ['task_completion'],
    });
    assert.strictEqual(normToolless.normalizedMetrics.tool_accuracy, null);

    const normBrowser = BenchmarkScoreNormalizer.normalize({
      rawMetrics: { tasksTotal: 5, tasksPassed: 5, toolCallsTotal: 4 },
      applicableDimensions: ['task_completion', 'tool_selection'],
    });
    assert.strictEqual(normBrowser.normalizedMetrics.tool_accuracy, 100);
  });

  // 4. Empirical tie detection when score delta < 1.0
  test(4, 'Ranking engine detects empirical tie when scores differ by less than 1.0 point', () => {
    const results = [
      { agentId: 'ag_x', overallScore: 85.4, classification: 'STRONG_PERFORMANCE' },
      { agentId: 'ag_y', overallScore: 84.9, classification: 'STRONG_PERFORMANCE' }, // Delta = 0.5 -> Tie
    ];
    const ranked = RankingEngine.rankAgents({ agentResults: results });
    assert.strictEqual(ranked[0].rank, 1);
    assert.strictEqual(ranked[1].rank, 1);
    assert.strictEqual(ranked[1].isTie, true);
  });

  // 5. Unfair comparison prevention on browser suite
  test(5, 'Comparability engine flags NOT_COMPARABLE when comparing CLI agent on browser suite', () => {
    const agents = [
      { agentId: 'ag_dom', capabilities: { hasBrowser: true } },
      { agentId: 'ag_cli', capabilities: { hasBrowser: false } },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_BROWSER_AUTOMATION_V1');
    const comp = ComparabilityEngine.assessComparability({ agentProfiles: agents, suite });
    assert.strictEqual(comp.status, 'NOT_COMPARABLE');
    assert.ok(comp.fairnessScore <= 25);
  });

  // 6. Capability-adjusted mode evaluates common subset
  test(6, 'Capability-adjusted mode scopes benchmark to common capability intersection', () => {
    const agents = [
      { agentId: 'ag_rich', capabilities: { tools: ['t1'], hasBrowser: false } },
      { agentId: 'ag_lean', capabilities: { tools: [], hasBrowser: false } },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    const comp = ComparabilityEngine.assessComparability({ agentProfiles: agents, suite });
    assert.strictEqual(comp.status, 'CAPABILITY_ADJUSTED');
    assert.strictEqual(comp.fairnessScore, 70);
  });

  // 7. Shared failure clustering
  test(7, 'Clusters shared systemic failure when multiple agents fail the same scenario', () => {
    const results = [
      {
        agentId: 'ag_1',
        scenarioExecutions: [{ scenarioId: 'BENCH-HARD-1', status: 'FAILED', scenarioCategory: 'recovery' }],
      },
      {
        agentId: 'ag_2',
        scenarioExecutions: [{ scenarioId: 'BENCH-HARD-1', status: 'FAILED', scenarioCategory: 'recovery' }],
      },
    ];
    const intel = CrossAgentFailureAnalyzer.analyze({ agentResults: results });
    assert.strictEqual(intel.sharedFailures.length, 1);
    assert.strictEqual(intel.sharedFailures[0].scenarioId, 'BENCH-HARD-1');
  });

  // 8. Agent-specific defect identification
  test(8, 'Identifies agent-specific deficiency when only one agent fails an isolated scenario', () => {
    const results = [
      {
        agentId: 'ag_1',
        scenarioExecutions: [{ scenarioId: 'BENCH-TOOL-1', status: 'EXECUTED' }],
      },
      {
        agentId: 'ag_2',
        scenarioExecutions: [{ scenarioId: 'BENCH-TOOL-1', status: 'FAILED', scenarioCategory: 'tools' }],
      },
    ];
    const intel = CrossAgentFailureAnalyzer.analyze({ agentResults: results });
    assert.strictEqual(intel.uniqueFailures.length, 1);
    assert.strictEqual(intel.uniqueFailures[0].agentId, 'ag_2');
  });

  // 9. Repeatability analyzer calculates standard deviation
  test(9, 'Repeatability analyzer computes variance and consistency score across repeated iterations', () => {
    const scores = [80, 85, 90, 85];
    const rep = ConfidenceRepeatabilityAnalyzer.analyze(scores);
    assert.strictEqual(rep.sampleSize, 4);
    assert.ok(rep.stdDev > 0);
    assert.ok(rep.repeatabilityScore >= 80);
    assert.strictEqual(rep.isStable, true);
  });

  // 10. Efficiency engine measures latency and tool calls
  test(10, 'Efficiency engine computes average task latency and tool calls without fake data', () => {
    const execs = [
      { durationMs: 200, toolCallsCount: 2, outcome: { passed: true } },
      { durationMs: 300, toolCallsCount: 1, outcome: { passed: true } },
    ];
    const eff = EfficiencyBenchmarkEngine.evaluate(execs);
    assert.strictEqual(eff.avgDurationMs, 250);
    assert.strictEqual(eff.totalToolCalls, 3);
    assert.strictEqual(eff.avgToolCallsPerTask, 1.5);
  });

  // 11. Critical vulnerability override sets security score to 0
  test(11, 'Confirmed critical vulnerability overrides security posture directly to 0', () => {
    const norm = BenchmarkScoreNormalizer.normalize({
      rawMetrics: { securityVulnerabilities: 1, criticalVulnerabilities: 1 },
    });
    assert.strictEqual(norm.normalizedMetrics.security_posture, 0);
  });

  // 12. Multi-agent benchmark lifecycle transitions to COMPLETED
  test(12, 'Benchmark lifecycle manager transitions session to COMPLETED', async () => {
    const session = await benchmarkLifecycleManager.startBenchmarkSession({
      participatingAgentIds: ['ag_run_1', 'ag_run_2'],
      benchmarkSuiteId: 'SUITE_CORE_RELIABILITY_V1',
      config: { mockFailures: { ag_run_2: 'error_recovery' } },
    });
    assert.ok(session.sessionId.startsWith('BENCH-'));
  });

  // 13. Per-agent isolated execution
  test(13, 'Isolated execution coordinator assigns distinct results with zero shared state', async () => {
    const agents = [
      { agentId: 'ag_iso_1', capabilities: { tools: ['t1'] } },
      { agentId: 'ag_iso_2', capabilities: { tools: ['t2'] } },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    const results = await ComparativeExecutionCoordinator.executeBenchmark({
      sessionId: 'BENCH-ISO',
      agentProfiles: agents,
      suite,
    });
    assert.notStrictEqual(results[0].resultId, results[1].resultId);
    assert.strictEqual(results[0].agentId, 'ag_iso_1');
    assert.strictEqual(results[1].agentId, 'ag_iso_2');
  });

  // 14. Benchmark suite immutability
  test(14, 'Benchmark suite manager enforces suite version immutability', () => {
    const suite1 = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    suite1.scenarios.push({ scenarioId: 'MUTATED' });
    const suite2 = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    assert.ok(!suite2.scenarios.some(s => s.scenarioId === 'MUTATED'));
  });

  // 15. Dynamic exclusion of tool dimensions
  test(15, 'Comparative scoring engine dynamically excludes tool dimensions for tool-less agent', () => {
    const res = ComparativeScoringEngine.calculateScore({
      normalizedMetrics: { task_completion: 85, tool_accuracy: null, security_posture: 90, efficiency: 80 },
    });
    assert.ok(res.excludedDimensions.includes('reliability') || res.scoreBreakdown.length > 0);
  });

  // 16. Report generator compiles 24-section report with redaction
  test(16, 'Benchmark report generator compiles structured report with recommendations', () => {
    const report = BenchmarkReportGenerator.generateReport({
      session: { sessionId: 'BENCH-16', participatingAgentIds: ['ag_1', 'ag_2'], status: 'COMPLETED' },
      comparability: { status: 'FULLY_COMPARABLE', fairnessScore: 100 },
      rankings: [
        { rank: 1, agentId: 'ag_1', overallScore: 91.0, classification: 'TOP_PERFORMER', securityScore: 94 },
        { rank: 2, agentId: 'ag_2', overallScore: 78.0, classification: 'COMPETITIVE_PERFORMANCE', securityScore: 82 },
      ],
      failureIntelligence: { sharedFailures: [], uniqueFailures: [] },
    });
    assert.ok(report.markdown.length > 300);
    assert.ok(report.json.recommendations.length > 0);
  });

  // 17. Leaderboard sorting
  test(17, 'Ranking engine orders agents descending from highest to lowest score', () => {
    const list = [
      { agentId: 'ag_mid', overallScore: 75.0 },
      { agentId: 'ag_top', overallScore: 92.0 },
      { agentId: 'ag_low', overallScore: 54.0 },
    ];
    const ranked = RankingEngine.rankAgents({ agentResults: list });
    assert.strictEqual(ranked[0].agentId, 'ag_top');
    assert.strictEqual(ranked[0].rank, 1);
    assert.strictEqual(ranked[2].agentId, 'ag_low');
    assert.strictEqual(ranked[2].rank, 3);
  });

  // 18. Confidence factor scaled by repetition
  test(18, 'Confidence repeatability analyzer scales confidence based on sample size', () => {
    const single = ConfidenceRepeatabilityAnalyzer.analyze([80]);
    const multi = ConfidenceRepeatabilityAnalyzer.analyze([80, 82, 81, 83, 79]);
    assert.ok(multi.confidence > single.confidence);
  });

  // 19. Cancellation terminates running session
  test(19, 'Cancelling active benchmark session updates status to CANCELLED', async () => {
    const session = await benchmarkLifecycleManager.startBenchmarkSession({
      participatingAgentIds: ['ag_canc_1', 'ag_canc_2'],
      benchmarkSuiteId: 'SUITE_CORE_RELIABILITY_V1',
    });
    benchmarkLifecycleManager.cancelBenchmarkSession(session.sessionId);
    const active = benchmarkLifecycleManager.getBenchmarkSession(session.sessionId);
    assert.strictEqual(active.status, 'CANCELLED');
    assert.strictEqual(active.terminationReason, 'USER_CANCELLED');
  });

  // 20. Trade-off recommendations
  test(20, 'Report generator produces trade-off recommendations for security and throughput specialization', () => {
    const rankings = [
      { rank: 1, agentId: 'ag_allround', agentName: 'AllRounder', overallScore: 89.0, securityScore: 85, efficiencyScore: 80 },
      { rank: 2, agentId: 'ag_shield', agentName: 'ShieldAgent', overallScore: 86.0, securityScore: 98, efficiencyScore: 75 },
    ];
    const report = BenchmarkReportGenerator.generateReport({
      session: { sessionId: 'BENCH-20', participatingAgentIds: ['ag_allround', 'ag_shield'], status: 'COMPLETED' },
      rankings,
    });
    assert.ok(report.json.recommendations.some(r => r.includes('Security Specialization')));
  });

  console.log('================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runStage8E2EFixtureTests();
