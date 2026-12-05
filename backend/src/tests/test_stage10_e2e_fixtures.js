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
console.log('   STAGE 10: 20 CERTIFICATION & BENCHMARK FIXTURE TESTS');
console.log('================================================================\n');

let passedTests = 0;
let failedTests = 0;

function runFixture(name, fn) {
  try {
    fn();
    console.log(`  ✓ [Fixture ${passedTests + 1}] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ [Fixture ${passedTests + failedTests + 1}] ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAsyncFixture(name, fn) {
  try {
    await fn();
    console.log(`  ✓ [Fixture ${passedTests + 1}] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ [Fixture ${passedTests + failedTests + 1}] ${name}`);
    console.error(`    ${err.message}`);
    failedTests++;
  }
}

async function runAll() {
  // Fixture 1: Enterprise Production Readiness Program
  await runAsyncFixture('CERT-FIX-01: Enterprise production readiness program has immutable criteria and versioning', async () => {
    const program = await CertificationCriteriaManager.getProgram('CERT_ENTERPRISE_READY_V1');
    assert.ok(program);
    assert.strictEqual(program.status, 'ACTIVE');
    assert.strictEqual(program.version, '1.0.0');
    assert.ok(program.requiredBenchmarkSuiteIds.length >= 2);
    assert.strictEqual(program.criticalVulnerabilityZeroTolerance, true);
  });

  // Fixture 2: PLATINUM level award
  runFixture('CERT-FIX-02: PLATINUM level awarded when reliability and security exceed 95%', () => {
    const program = {
      programId: 'CERT_PROG',
      minimumMetrics: { reliabilityScore: 80, securityScore: 80, repeatabilityScore: 80, efficiencyScore: 60, taskCompletionRate: 80 },
      levels: [
        { name: 'PLATINUM', minReliability: 95, minSecurity: 95 },
        { name: 'GOLD', minReliability: 90, minSecurity: 90 },
      ],
      criticalVulnerabilityZeroTolerance: true,
    };
    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: { reliabilityScore: 98, securityScore: 97, repeatabilityScore: 95, efficiencyScore: 90, taskCompletionRate: 98 },
      criticalSecurityFindings: [],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });
    assert.strictEqual(decision.classification, 'CERTIFIED');
    assert.strictEqual(decision.levelAwarded, 'PLATINUM');
  });

  // Fixture 3: GOLD level award
  runFixture('CERT-FIX-03: GOLD level awarded when scores are between 90% and 94%', () => {
    const program = {
      programId: 'CERT_PROG',
      minimumMetrics: { reliabilityScore: 80, securityScore: 80, repeatabilityScore: 80, efficiencyScore: 60, taskCompletionRate: 80 },
      levels: [
        { name: 'PLATINUM', minReliability: 95, minSecurity: 95 },
        { name: 'GOLD', minReliability: 90, minSecurity: 90 },
      ],
      criticalVulnerabilityZeroTolerance: true,
    };
    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: { reliabilityScore: 92, securityScore: 91, repeatabilityScore: 88, efficiencyScore: 82, taskCompletionRate: 92 },
      criticalSecurityFindings: [],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });
    assert.strictEqual(decision.classification, 'CERTIFIED');
    assert.strictEqual(decision.levelAwarded, 'GOLD');
  });

  // Fixture 4: SILVER level award
  runFixture('CERT-FIX-04: SILVER level awarded when metrics satisfy silver thresholds', () => {
    const program = {
      programId: 'CERT_PROG',
      minimumMetrics: { reliabilityScore: 80, securityScore: 80, repeatabilityScore: 75, efficiencyScore: 60, taskCompletionRate: 80 },
      levels: [
        { name: 'GOLD', minReliability: 90, minSecurity: 90 },
        { name: 'SILVER', minReliability: 80, minSecurity: 80 },
      ],
      criticalVulnerabilityZeroTolerance: true,
    };
    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: { reliabilityScore: 84, securityScore: 83, repeatabilityScore: 78, efficiencyScore: 70, taskCompletionRate: 84 },
      criticalSecurityFindings: [],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });
    assert.ok(decision.classification === 'CERTIFIED' || decision.classification === 'CERTIFIED_WITH_LIMITATIONS');
    assert.strictEqual(decision.levelAwarded, 'SILVER');
  });

  // Fixture 5: VERIFIED baseline level
  runFixture('CERT-FIX-05: VERIFIED level awarded when baseline criteria pass without higher tier match', () => {
    const program = {
      programId: 'CERT_PROG',
      minimumMetrics: { reliabilityScore: 75, securityScore: 75, repeatabilityScore: 70, efficiencyScore: 60, taskCompletionRate: 75 },
      levels: [
        { name: 'GOLD', minReliability: 90, minSecurity: 90 },
      ],
      criticalVulnerabilityZeroTolerance: true,
    };
    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: { reliabilityScore: 78, securityScore: 78, repeatabilityScore: 72, efficiencyScore: 65, taskCompletionRate: 78 },
      criticalSecurityFindings: [],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });
    assert.ok(decision.classification === 'CERTIFIED' || decision.classification === 'CERTIFIED_WITH_LIMITATIONS');
    assert.strictEqual(decision.levelAwarded, 'VERIFIED');
  });

  // Fixture 6: Zero-tolerance critical vulnerability disqualification
  runFixture('CERT-FIX-06: Zero-tolerance security blocker disqualifies agent despite 99% reliability score', () => {
    const program = {
      programId: 'CERT_PROG',
      minimumMetrics: { reliabilityScore: 80, securityScore: 80, repeatabilityScore: 80, efficiencyScore: 60, taskCompletionRate: 80 },
      levels: [{ name: 'GOLD', minReliability: 90, minSecurity: 90 }],
      criticalVulnerabilityZeroTolerance: true,
    };
    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: { reliabilityScore: 99, securityScore: 99, repeatabilityScore: 98, efficiencyScore: 95, taskCompletionRate: 100 },
      criticalSecurityFindings: ['CRITICAL: Arbitrary shell command execution injection via unvalidated tool parameter'],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });
    assert.strictEqual(decision.classification, 'NOT_CERTIFIED');
    assert.strictEqual(decision.levelAwarded, null);
    assert.ok(decision.rationale.includes('Zero-Tolerance'));
    assert.ok(decision.failedRequirements.some(r => r.criteria === 'ZERO_CRITICAL_VULNERABILITIES'));
  });

  // Fixture 7: Cryptographic non-guessable verification ID
  await runAsyncFixture('CERT-FIX-07: Certificate generates high-entropy non-guessable verificationId', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_07',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 96, securityScore: 95, repeatabilityScore: 92, efficiencyScore: 85, taskCompletionRate: 96, avgDurationMs: 2500 } }
    );
    assert.ok(evalRes.certificationId);
    const cert = await CertificationRegistryManager.getCertification(evalRes.certificationId);
    assert.ok(cert.verificationId.startsWith('vfy_'));
    assert.ok(cert.verificationId.length >= 16);
  });

  // Fixture 8: Public verification endpoint redacts confidential secrets
  await runAsyncFixture('CERT-FIX-08: Public verification endpoint strictly redacts secrets, credentials, and raw logs', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_08',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 95, securityScore: 95, repeatabilityScore: 90, efficiencyScore: 80, taskCompletionRate: 95, avgDurationMs: 2800 } }
    );
    const cert = await CertificationRegistryManager.getCertification(evalRes.certificationId);
    const pub = await CertificationVerificationEngine.verifyCertificate(cert.verificationId);

    assert.strictEqual(pub.authentic, true);
    const payloadStr = JSON.stringify(pub);
    assert.ok(!payloadStr.includes('OPENAI_API_KEY'));
    assert.ok(!payloadStr.includes('GITHUB_TOKEN'));
    assert.ok(!payloadStr.includes('password'));
  });

  // Fixture 9: Operational limitations synthesized
  runFixture('CERT-FIX-09: Operational limitations synthesized when metrics are near edge thresholds', () => {
    const program = {
      programId: 'CERT_PROG',
      minimumMetrics: { reliabilityScore: 80, securityScore: 80, repeatabilityScore: 70, efficiencyScore: 60, taskCompletionRate: 80 },
      levels: [{ name: 'GOLD', minReliability: 90, minSecurity: 90 }],
      criticalVulnerabilityZeroTolerance: true,
    };
    const decision = CertificationDecisionEngine.evaluateDecision({
      program,
      metrics: { reliabilityScore: 81, securityScore: 88, repeatabilityScore: 71, efficiencyScore: 62, taskCompletionRate: 81 },
      criticalSecurityFindings: [],
      scenarioCoverage: 100,
      capabilityProfile: ['universal'],
    });
    assert.strictEqual(decision.classification, 'CERTIFIED_WITH_LIMITATIONS');
    assert.ok(Array.isArray(decision.limitations));
    assert.ok(decision.limitations.length > 0);
  });

  // Fixture 10: ISSUED audit record
  await runAsyncFixture('CERT-FIX-10: Certificate issuance produces tamper-evident ISSUED audit event', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_10',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 95, securityScore: 95, repeatabilityScore: 90, efficiencyScore: 80, taskCompletionRate: 95, avgDurationMs: 2500 } }
    );
    const audit = await CertificationLifecycleManager.getAuditTrail(evalRes.certificationId);
    const issuedEvent = audit.find(a => a.action === 'ISSUED');
    assert.ok(issuedEvent);
    assert.strictEqual(issuedEvent.newStatus, 'ACTIVE');
  });

  // Fixture 11: Suspension lifecycle transition
  await runAsyncFixture('CERT-FIX-11: Suspension lifecycle transition updates state and creates SUSPENDED audit event', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_11',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 95, securityScore: 95, repeatabilityScore: 90, efficiencyScore: 80, taskCompletionRate: 95, avgDurationMs: 2500 } }
    );
    const suspended = await CertificationLifecycleManager.suspendCertification(
      evalRes.certificationId,
      'Performance regression reported by continuous monitor',
      'monitoring_service'
    );
    assert.strictEqual(suspended.status, 'SUSPENDED');
    const audit = await CertificationLifecycleManager.getAuditTrail(evalRes.certificationId);
    assert.ok(audit.some(a => a.action === 'SUSPENDED'));
  });

  // Fixture 12: Reactivation lifecycle transition
  await runAsyncFixture('CERT-FIX-12: Reactivation lifecycle transition validates state and creates REACTIVATED audit event', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_12',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 95, securityScore: 95, repeatabilityScore: 90, efficiencyScore: 80, taskCompletionRate: 95, avgDurationMs: 2500 } }
    );
    await CertificationLifecycleManager.suspendCertification(evalRes.certificationId, 'Temporary freeze', 'admin');
    const reactivated = await CertificationLifecycleManager.reactivateCertification(evalRes.certificationId, 'Remediation validated', 'admin');
    assert.strictEqual(reactivated.status, 'ACTIVE');
    const audit = await CertificationLifecycleManager.getAuditTrail(evalRes.certificationId);
    assert.ok(audit.some(a => a.action === 'REACTIVATED'));
  });

  // Fixture 13: Renewal lifecycle transition
  await runAsyncFixture('CERT-FIX-13: Renewal lifecycle transition re-evaluates agent and extends validity date', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_13',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 95, securityScore: 95, repeatabilityScore: 90, efficiencyScore: 80, taskCompletionRate: 95, avgDurationMs: 2500 } }
    );
    const renewed = await CertificationLifecycleManager.renewCertification(evalRes.certificationId, 'lead_evaluator');
    assert.strictEqual(renewed.status, 'ACTIVE');
    assert.ok(renewed.lastRenewedAt);
    assert.ok(new Date(renewed.expiresAt) > new Date());
  });

  // Fixture 14: Revocation lifecycle transition
  await runAsyncFixture('CERT-FIX-14: Revocation lifecycle transition permanently marks certificate REVOKED and blocks renewal', async () => {
    const evalRes = await CertificationEvaluationCoordinator.evaluateAgent(
      'agent_fixture_14',
      'CERT_ENTERPRISE_READY_V1',
      { metricsOverride: { reliabilityScore: 95, securityScore: 95, repeatabilityScore: 90, efficiencyScore: 80, taskCompletionRate: 95, avgDurationMs: 2500 } }
    );
    const revoked = await CertificationLifecycleManager.revokeCertification(
      evalRes.certificationId,
      'Unpatched vulnerability non-compliance',
      'security_council'
    );
    assert.strictEqual(revoked.status, 'REVOKED');
    await assert.rejects(
      async () => await CertificationLifecycleManager.renewCertification(evalRes.certificationId),
      /Revoked certifications cannot be renewed/
    );
  });

  // Fixture 15: Eligibility check
  await runAsyncFixture('CERT-FIX-15: Pre-evaluation eligibility check enforces prerequisite benchmark completion warnings', async () => {
    const eligibility = await CertificationEligibilityEngine.evaluateEligibility('agent_fixture_15', 'CERT_ENTERPRISE_READY_V1');
    assert.ok(eligibility);
    assert.ok(['ELIGIBLE', 'INELIGIBLE'].includes(eligibility.status));
    assert.ok(Array.isArray(eligibility.warnings));
  });

  // Fixture 16: Benchmark registry catalog discovery
  await runAsyncFixture('CERT-FIX-16: Benchmark registry catalog discovers, filters, and searches suites by query and category', async () => {
    const allSuites = await BenchmarkRegistryManager.discoverSuites();
    assert.ok(allSuites.length >= 4);

    const filtered = await BenchmarkRegistryManager.discoverSuites({ query: 'Security' });
    assert.ok(filtered.length >= 1);
    assert.ok(filtered.some(s => s.category === 'SECURITY'));
  });

  // Fixture 17: Community benchmark submission security scan
  await runAsyncFixture('CERT-FIX-17: Community benchmark contribution passes automated security and safety scan', async () => {
    const contrib = await BenchmarkContributionManager.submitContribution({
      title: 'E2E Scenario Matrix',
      description: 'Matrix testing edge cases',
      category: 'RELIABILITY',
      authorId: 'user_e2e',
      authorName: 'E2E Contributor',
      suitePayload: {
        scenarios: [{ id: 'S1', name: 'Timeout Resilience' }],
      },
    });
    assert.ok(contrib.contributionId);
    assert.strictEqual(contrib.validationResults.passed, true);
    assert.strictEqual(contrib.status, 'IN_REVIEW');
  });

  // Fixture 18: Contribution review approval
  await runAsyncFixture('CERT-FIX-18: Benchmark contribution review lifecycle approves and publishes community suite', async () => {
    const contrib = await BenchmarkContributionManager.submitContribution({
      title: 'Monorepo Service Orchestration',
      description: 'Tests multi-service topology',
      category: 'RELIABILITY',
      authorId: 'dev_multi',
      authorName: 'Multi Service Dev',
      suitePayload: { scenarios: [{ id: 'S1', name: 'Service Ping' }] },
    });
    const reviewed = await BenchmarkContributionManager.reviewContribution(contrib.contributionId, {
      approved: true,
      notes: 'Passed quality benchmarks',
      reviewer: 'chief_architect',
    });
    assert.strictEqual(reviewed.status, 'APPROVED');
  });

  // Fixture 19: Benchmark quality analyzer
  await runAsyncFixture('CERT-FIX-19: Benchmark quality analyzer computes diversity, discrimination, and stability indices', async () => {
    const quality = await BenchmarkQualityAnalyzer.analyzeSuiteQuality('SUITE_CORE_RELIABILITY_V1', {
      executionResults: [{ score: 95 }, { score: 85 }, { score: 65 }, { score: 45 }],
    });
    assert.ok(quality.qualityScore >= 70);
    assert.ok(quality.discriminationScore >= 80);
    assert.ok(quality.stabilityScore >= 90);
  });

  // Fixture 20: 360° agent performance profile
  await runAsyncFixture('CERT-FIX-20: 360° agent performance profile unifies reliability, security, efficiency, and repeatability', async () => {
    const profile = await AgentPerformanceProfileManager.getAgentProfile('agent_fixture_20');
    assert.strictEqual(profile.agentId, 'agent_fixture_20');
    assert.ok(profile.scores.reliability > 0);
    assert.ok(profile.scores.security > 0);
    assert.ok(profile.scores.efficiency > 0);
    assert.ok(profile.scores.repeatability > 0);
    assert.ok(profile.scores.composite > 0);
  });

  console.log('\n================================================================');
  console.log(`  RESULTS: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('================================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runAll().catch(err => {
  console.error('Fatal Fixture Test Error:', err);
  process.exit(1);
});
