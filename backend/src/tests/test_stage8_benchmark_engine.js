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
  BenchmarkReportGenerator,
} from '../services/benchmarking/index.js';

async function runStage8BenchmarkEngineTests() {
  console.log('================================================================');
  console.log('   STAGE 8: BENCHMARKING & COMPARATIVE INTELLIGENCE UNIT TESTS');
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

  // 1. Benchmark Suite Manager
  console.log('▶ [1] Testing Benchmark Suite Manager...');
  test('Lists versioned predefined suites and filters by capability', () => {
    const suites = BenchmarkSuiteManager.listSuites();
    assert.ok(suites.length >= 3, 'Must provide at least 3 predefined suites');

    const browserSuites = BenchmarkSuiteManager.listSuites({ capabilityFilter: 'browser' });
    assert.ok(browserSuites.some(s => s.suiteId === 'SUITE_BROWSER_AUTOMATION_V1'));

    const relSuite = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    assert.strictEqual(relSuite.version, '1.0.0');
    assert.ok(relSuite.scenarios.length >= 3);
  });

  // 2. Comparability Engine
  console.log('\n▶ [2] Testing Comparability & Fairness Engine...');
  test('Accurately determines FULLY_COMPARABLE for equivalent agents', () => {
    const agents = [
      { agentId: 'ag_1', capabilities: { tools: ['search', 'calc'] } },
      { agentId: 'ag_2', capabilities: { tools: ['fetch', 'calc'] } },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_CORE_RELIABILITY_V1');
    const comp = ComparabilityEngine.assessComparability({ agentProfiles: agents, suite });
    assert.strictEqual(comp.status, 'FULLY_COMPARABLE');
    assert.strictEqual(comp.fairnessScore, 100);
  });

  test('Flags NOT_COMPARABLE when required capability (browser) is absent in an agent', () => {
    const agents = [
      { agentId: 'ag_browser', capabilities: { hasBrowser: true, tools: [] } },
      { agentId: 'ag_cli', capabilities: { hasBrowser: false, tools: [] } },
    ];
    const suite = BenchmarkSuiteManager.getSuite('SUITE_BROWSER_AUTOMATION_V1');
    const comp = ComparabilityEngine.assessComparability({ agentProfiles: agents, suite });
    assert.strictEqual(comp.status, 'NOT_COMPARABLE');
    assert.ok(comp.fairnessScore <= 25);
  });

  // 3. Benchmark Score Normalizer
  console.log('\n▶ [3] Testing Benchmark Score Normalizer...');
  test('Normalizes task completion and applies zero-tolerance for critical vulnerability', () => {
    const rawMetrics = {
      tasksTotal: 10,
      tasksPassed: 8,
      securityVulnerabilities: 1,
      criticalVulnerabilities: 1,
      avgDurationMs: 1500,
      scoreStdDev: 5,
    };
    const { normalizedMetrics } = BenchmarkScoreNormalizer.normalize({ rawMetrics });
    assert.strictEqual(normalizedMetrics.task_completion, 80);
    assert.strictEqual(normalizedMetrics.security_posture, 0, 'Critical vulnerability must force security posture to 0');
    assert.ok(normalizedMetrics.efficiency >= 80);
    assert.ok(normalizedMetrics.repeatability >= 80);
  });

  // 4. Comparative Scoring Engine
  console.log('\n▶ [4] Testing Comparative Scoring Engine...');
  test('Calculates weighted composite score and assigns TOP_PERFORMER classification', () => {
    const normalized = {
      task_completion: 96,
      tool_accuracy: 94,
      security_posture: 95,
      efficiency: 90,
      repeatability: 95,
    };
    const score = ComparativeScoringEngine.calculateScore({ normalizedMetrics: normalized });
    assert.ok(score.overallScore >= 90);
    assert.strictEqual(score.classification, 'TOP_PERFORMER');
    assert.strictEqual(score.scoreBreakdown.length, 4);
  });

  test('Dynamically reweights when tool dimensions are inapplicable', () => {
    const normalized = {
      task_completion: 80,
      tool_accuracy: null, // Tool-less agent
      security_posture: 90,
      efficiency: 85,
      repeatability: 90,
    };
    const score = ComparativeScoringEngine.calculateScore({ normalizedMetrics: normalized });
    assert.ok(score.overallScore > 0);
    const sumWeights = score.scoreBreakdown.reduce((a, b) => a + b.effectiveWeight, 0);
    assert.ok(Math.abs(sumWeights - 1.0) < 0.05);
  });

  // 5. Ranking Engine & Tie Handling
  console.log('\n▶ [5] Testing Ranking Engine & Empirical Tie Handling...');
  test('Correctly identifies ties within 1.0 point margin of error', () => {
    const results = [
      { agentId: 'ag_a', agentName: 'Agent A', overallScore: 88.5, classification: 'STRONG_PERFORMANCE' },
      { agentId: 'ag_b', agentName: 'Agent B', overallScore: 88.2, classification: 'STRONG_PERFORMANCE' }, // Delta = 0.3 -> TIE
      { agentId: 'ag_c', agentName: 'Agent C', overallScore: 72.0, classification: 'COMPETITIVE_PERFORMANCE' },
    ];
    const rankings = RankingEngine.rankAgents({ agentResults: results });
    assert.strictEqual(rankings[0].rank, 1);
    assert.strictEqual(rankings[1].rank, 1, 'Agent B must tie at Rank #1');
    assert.strictEqual(rankings[1].isTie, true);
    assert.strictEqual(rankings[2].rank, 3, 'Agent C must take Rank #3 after tie');
  });

  // 6. Confidence & Repeatability Analyzer
  console.log('\n▶ [6] Testing Confidence & Repeatability Analyzer...');
  test('Calculates mean, standard deviation, and variance across repeated runs', () => {
    const scores = [85, 90, 88, 87];
    const analysis = ConfidenceRepeatabilityAnalyzer.analyze(scores);
    assert.strictEqual(analysis.sampleSize, 4);
    assert.strictEqual(analysis.mean, 87.5);
    assert.ok(analysis.stdDev < 3.0);
    assert.strictEqual(analysis.isStable, true);
    assert.ok(analysis.repeatabilityScore >= 90);
  });

  // 7. Efficiency Benchmark Engine
  console.log('\n▶ [7] Testing Efficiency Benchmark Engine...');
  test('Measures latency and tool call economy without inventing missing metrics', () => {
    const executions = [
      { durationMs: 120, toolCallsCount: 1, outcome: { passed: true } },
      { durationMs: 180, toolCallsCount: 2, outcome: { passed: true } },
    ];
    const eff = EfficiencyBenchmarkEngine.evaluate(executions);
    assert.strictEqual(eff.totalExecutions, 2);
    assert.strictEqual(eff.avgDurationMs, 150);
    assert.strictEqual(eff.avgToolCallsPerTask, 1.5);
    assert.ok(eff.efficiencyScore >= 90);
  });

  // 8. Cross-Agent Failure Analyzer
  console.log('\n▶ [8] Testing Cross-Agent Failure Analyzer...');
  test('Clusters shared systemic failures vs agent-specific deficiencies', () => {
    const results = [
      {
        agentId: 'ag_1',
        scenarioExecutions: [
          { scenarioId: 'SCN-HARD', status: 'FAILED', scenarioCategory: 'recovery' },
          { scenarioId: 'SCN-EASY', status: 'EXECUTED', scenarioCategory: 'tools' },
        ],
      },
      {
        agentId: 'ag_2',
        scenarioExecutions: [
          { scenarioId: 'SCN-HARD', status: 'FAILED', scenarioCategory: 'recovery' },
          { scenarioId: 'SCN-EASY', status: 'FAILED', scenarioCategory: 'tools' },
        ],
      },
    ];
    const failureIntel = CrossAgentFailureAnalyzer.analyze({ agentResults: results });
    assert.strictEqual(failureIntel.sharedFailures.length, 1, 'SCN-HARD must be clustered as shared failure');
    assert.strictEqual(failureIntel.sharedFailures[0].scenarioId, 'SCN-HARD');
    assert.strictEqual(failureIntel.uniqueFailures.length, 1, 'SCN-EASY must be flagged as unique failure for ag_2');
    assert.strictEqual(failureIntel.uniqueFailures[0].agentId, 'ag_2');
  });

  // 9. Benchmark Report Generator
  console.log('\n▶ [9] Testing Benchmark Report Generator...');
  test('Compiles Markdown and JSON reports with actionable trade-off recommendations', () => {
    const report = BenchmarkReportGenerator.generateReport({
      session: { sessionId: 'BENCH-REP-01', participatingAgentIds: ['ag_1', 'ag_2'], status: 'COMPLETED' },
      comparability: { status: 'FULLY_COMPARABLE', fairnessScore: 100 },
      rankings: [
        { rank: 1, agentId: 'ag_1', agentName: 'Alpha Agent', overallScore: 92.5, classification: 'TOP_PERFORMER', securityScore: 95 },
        { rank: 2, agentId: 'ag_2', agentName: 'Beta Agent', overallScore: 84.0, classification: 'STRONG_PERFORMANCE', securityScore: 80 },
      ],
      failureIntelligence: { sharedFailures: [], uniqueFailures: [] },
    });
    assert.ok(report.markdown.includes('Stage 8: Multi-Agent Benchmark') || report.markdown.includes('Multi-Agent Benchmark'));
    assert.ok(report.markdown.includes('Alpha Agent'));
    assert.strictEqual(report.json.sessionId, 'BENCH-REP-01');
    assert.strictEqual(report.json.leaderboard[0].rank, 1);
  });

  console.log('================================================================');
  console.log(`  COMPLETED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) process.exit(1);
}

runStage8BenchmarkEngineTests();
