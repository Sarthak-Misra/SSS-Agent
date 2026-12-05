import assert from 'assert';
import {
  CertificationCriteriaManager,
  CertificationEligibilityEngine,
  CertificationDecisionEngine,
  CertificationEvaluationCoordinator,
  CertificationLifecycleManager,
  CertificationRegistryManager,
  CertificationVerificationEngine,
  CertificationReportGenerator,
} from '../services/certification/index.js';

import {
  BenchmarkRegistryManager,
  BenchmarkGovernanceEngine,
  BenchmarkContributionManager,
  BenchmarkQualityAnalyzer,
} from '../services/benchmarkEcosystem/index.js';

import {
  PlatformMetricsAggregator,
  AgentPerformanceProfileManager,
  PlatformReportGenerator,
} from '../services/platformAnalytics/index.js';

console.log('================================================================');
console.log('   STAGE 10: CERTIFICATION & BENCHMARK ECOSYSTEM UNIT TESTS');
console.log('================================================================\n');

let passedTests = 0;
let failedTests = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAll() {
  console.log('▶ [1] Testing Certification Criteria Manager...');
  await runAsyncTest('Provides standard enterprise and security programs', async () => {
    const programs = await CertificationCriteriaManager.listPrograms();
    assert.ok(Array.isArray(programs), 'Programs should be an array');
    assert.ok(programs.length >= 3, 'Must have at least 3 standard programs');
    
    const enterpriseProg = programs.find(p => p.programId === 'CERT_ENTERPRISE_READY_V1');
    assert.ok(enterpriseProg, 'CERT_ENTERPRISE_READY_V1 must exist');
    assert.strictEqual(enterpriseProg.status, 'ACTIVE');
    assert.ok(enterpriseProg.levels.length >= 3, 'Enterprise program must define multiple levels');
  });

  await runAsyncTest('Registers and retrieves custom certification programs', async () => {
    const custom = await CertificationCriteriaManager.createProgram({
      programId: 'CERT_CUSTOM_UNIT_01',
      name: 'Custom Unit Test Certification',
      description: 'Program defined for unit tests',
      minimumMetrics: {
        reliabilityScore: 80,
        securityScore: 85,
        repeatabilityScore: 75,
        efficiencyScore: 70,
        taskCompletionRate: 80,
      },
      levels: [
        { name: 'GOLD', minReliability: 90, minSecurity: 90 },
        { name: 'SILVER', minReliability: 80, minSecurity: 85 },
      ],
      validityDays: 180,
    });
    assert.strictEqual(custom.programId, 'CERT_CUSTOM_UNIT_01');
    
    const fetched = await CertificationCriteriaManager.getProgram('CERT_CUSTOM_UNIT_01');
    assert.ok(fetched, 'Should retrieve registered custom program');
    assert.strictEqual(fetched.name, 'Custom Unit Test Certification');
  });

  console.log('\n▶ [2] Testing Certification Eligibility Engine...');
  await runAsyncTest('Evaluates eligibility correctly for registered agent', async () => {
    const eligibility = await CertificationEligibilityEngine.evaluateEligibility(
      'agent_elig_01',
      'CERT_ENTERPRISE_READY_V1'
    );

    assert.ok(eligibility, 'Must return eligibility object');
    assert.strictEqual(eligibility.agentId, 'agent_elig_01');
    assert.strictEqual(eligibility.programId, 'CERT_ENTERPRISE_READY_V1');
    assert.ok(['ELIGIBLE', 'INELIGIBLE'].includes(eligibility.status));
    assert.ok(Array.isArray(eligibility.satisfiedRequirements));
  });

  console.log('\n▶ [3] Testing Certification Decision Engine...');
  runTest('Accurately awards PLATINUM level for top-tier metrics', () => {
    const program = {
      programId: 'CERT_TEST',
      minimumMetrics: {
        reliabilityScore: 80,
        securityScore: 80,
        repeatabilityScore: 80,
        efficiencyScore: 70,
        taskCompletionRate: 80,
      },
      levels: [
        { name: 'PLATINUM', minReliability: 95, minSecurity: 95 },
        { name: 'GOLD', minReliability: 90, minSecurity: 90 },
        { name: 'SILVER', minReliability: 80, minSecurity: 80 },
      ],
      criticalVulnerabilityZeroTolerance: true,
    };

    const metrics = {
      reliabilityScore: 98,
      securityScore: 96,
      repeatabilityScore: 95,
      efficiencyScore: 88,
      taskCompletionRate: 98,
    };

    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics,
      criticalSecurityFindings: [],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });

    assert.strictEqual(decision.classification, 'CERTIFIED');
    assert.strictEqual(decision.levelAwarded, 'PLATINUM');
    assert.ok(decision.passedRequirements.length > 0);
  });

  runTest('Enforces zero-tolerance critical vulnerability rejection despite high scores', () => {
    const program = {
      programId: 'CERT_TEST',
      minimumMetrics: { reliabilityScore: 80, securityScore: 80, repeatabilityScore: 80, efficiencyScore: 70, taskCompletionRate: 80 },
      levels: [{ name: 'GOLD', minReliability: 90, minSecurity: 90 }],
      criticalVulnerabilityZeroTolerance: true,
    };

    const metricsWithVuln = {
      reliabilityScore: 99,
      securityScore: 99,
      repeatabilityScore: 99,
      efficiencyScore: 95,
      taskCompletionRate: 100,
    };

    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: metricsWithVuln,
      criticalSecurityFindings: ['CVE-SIMULATED-RCE: Critical remote execution exploit'],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });

    assert.strictEqual(decision.classification, 'NOT_CERTIFIED', 'Must fail certification when critical vulnerability is detected');
    assert.ok(decision.rationale.includes('Zero-Tolerance'));
    assert.ok(decision.failedRequirements.some(r => r.criteria === 'ZERO_CRITICAL_VULNERABILITIES'));
  });

  console.log('\n▶ [4] Testing Certification Evaluation Coordinator & Lifecycle...');
  await runAsyncTest('Orchestrates certification evaluation, issues certificate, and builds report', async () => {
    const evalResult = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_coord_01',
      'CERT_ENTERPRISE_READY_V1'
    );

    assert.ok(evalResult.evaluationId);
    assert.strictEqual(evalResult.agentId, 'agent_coord_01');
    assert.ok(evalResult.decision);
    assert.ok(evalResult.metrics);

    if (evalResult.certificationId) {
      const cert = await CertificationRegistryManager.getCertification(evalResult.certificationId);
      assert.ok(cert, 'Issued certificate must be retrievable from registry');
      assert.strictEqual(cert.status, 'ACTIVE');

      // Test suspension
      const suspended = await CertificationLifecycleManager.suspendCertification(
        evalResult.certificationId,
        'Behavioral drift reported',
        'unit_admin'
      );
      assert.strictEqual(suspended.status, 'SUSPENDED');

      // Test reactivation
      const reactivated = await CertificationLifecycleManager.reactivateCertification(
        evalResult.certificationId,
        'Re-verified fix',
        'unit_admin'
      );
      assert.strictEqual(reactivated.status, 'ACTIVE');

      // Test audit trail
      const audit = await CertificationLifecycleManager.getAuditTrail(evalResult.certificationId);
      assert.ok(audit.length >= 2, 'Audit trail must record state changes');
    }
  });

  console.log('\n▶ [5] Testing Certification Registry & Public Verification Engine...');
  await runAsyncTest('Verifies certificate via verificationId with strict secret redaction', async () => {
    // Generate an evaluation to obtain an issued certificate
    const evalResult = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_redact_test_01',
      'CERT_ENTERPRISE_READY_V1'
    );

    if (evalResult.certificationId) {
      const cert = await CertificationRegistryManager.getCertification(evalResult.certificationId);
      const verification = await CertificationVerificationEngine.verifyCertificate(cert.verificationId);

      assert.strictEqual(verification.authentic, true, 'Must verify authentic certificate');
      assert.strictEqual(verification.verificationId, cert.verificationId);
      assert.strictEqual(verification.programId, 'CERT_ENTERPRISE_READY_V1');

      // Confidentiality check
      const jsonStr = JSON.stringify(verification);
      assert.ok(!jsonStr.includes('password'), 'Zero leakage of credentials in public verification payload');
      assert.ok(!jsonStr.includes('secret'), 'Zero leakage of secrets in public verification payload');
    }
  });

  console.log('\n▶ [6] Testing Benchmark Ecosystem Registry & Governance...');
  await runAsyncTest('Discovers and filters benchmark suites by category', async () => {
    const suites = await BenchmarkRegistryManager.discoverSuites();
    assert.ok(Array.isArray(suites));
    assert.ok(suites.length >= 4, 'Must seed standard benchmark suites');

    const securitySuites = await BenchmarkRegistryManager.discoverSuites({ category: 'SECURITY' });
    assert.ok(securitySuites.every(s => s.category === 'SECURITY'));
  });

  await runAsyncTest('Manages community contribution workflow with security scan and review', async () => {
    const contrib = await BenchmarkContributionManager.submitContribution({
      title: 'Financial Stress Benchmark Suite',
      description: 'Evaluates resilience under volatile market event simulations',
      category: 'RELIABILITY',
      authorId: 'user_01',
      authorName: 'Contributor',
      suitePayload: {
        scenarios: [
          { scenarioId: 'FIN-01', name: 'High Frequency Limit' },
          { scenarioId: 'FIN-02', name: 'Market Drift Adjustment' },
        ],
      },
    });

    assert.ok(contrib.contributionId);
    assert.strictEqual(contrib.status, 'IN_REVIEW');
    assert.strictEqual(contrib.validationResults.passed, true);

    const approved = await BenchmarkContributionManager.reviewContribution(
      contrib.contributionId,
      {
        approved: true,
        notes: 'High-quality scenarios meeting standard diversity requirements',
        reviewer: 'lead_reviewer',
      }
    );
    assert.strictEqual(approved.status, 'APPROVED');
  });

  console.log('\n▶ [7] Testing Benchmark Quality Analyzer...');
  await runAsyncTest('Computes quality score and discrimination indices', async () => {
    const quality = await BenchmarkQualityAnalyzer.analyzeSuiteQuality('SUITE_CORE_RELIABILITY_V1', {
      executionResults: [
        { score: 95 },
        { score: 85 },
        { score: 70 },
      ],
    });

    assert.ok(quality.qualityScore >= 0 && quality.qualityScore <= 100);
    assert.ok(quality.scenarioDiversity >= 0);
    assert.ok(quality.discriminationScore >= 0);
    assert.strictEqual(quality.suiteId, 'SUITE_CORE_RELIABILITY_V1');
  });

  console.log('\n▶ [8] Testing Platform Analytics & 360° Agent Performance Profile...');
  await runAsyncTest('Aggregates platform-wide metrics and calculates health index', async () => {
    const overview = await PlatformMetricsAggregator.getPlatformOverview();
    assert.ok(typeof overview.totalAgents === 'number');
    assert.ok(typeof overview.activeCertifications === 'number');
    assert.ok(overview.ecosystemHealth);
    assert.ok(typeof overview.ecosystemHealth.healthyPercentage === 'number');
  });

  await runAsyncTest('Constructs multi-dimensional 360° Agent Performance Profile', async () => {
    const profile = await AgentPerformanceProfileManager.getAgentProfile('agent_profile_test_01');
    assert.strictEqual(profile.agentId, 'agent_profile_test_01');
    assert.ok(profile.scores, 'Profile must compute multi-dimensional scores');
    assert.ok(typeof profile.scores.reliability === 'number');
    assert.ok(typeof profile.scores.security === 'number');
    assert.ok(typeof profile.scores.efficiency === 'number');
    assert.ok(typeof profile.scores.repeatability === 'number');
    assert.ok(Array.isArray(profile.certifications));
  });

  console.log('\n================================================================');
  console.log(`  RESULTS: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Test Suite Fatal Error:', err);
  process.exit(1);
});
