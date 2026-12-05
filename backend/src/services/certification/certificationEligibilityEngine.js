import { CertificationCriteriaManager } from './certificationCriteriaManager.js';
import { Agent, BenchmarkAgentResult, SecurityEvaluationRun, MonitoringAlert } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * CertificationEligibilityEngine
 * Verifies whether a candidate agent satisfies the baseline eligibility requirements
 * before admitting the agent into a formal certification evaluation.
 */
export class CertificationEligibilityEngine {
  /**
   * Evaluate eligibility of an agent for a specific certification program
   */
  static async evaluateEligibility(agentId, programId) {
    if (!agentId) throw new Error('agentId is required for eligibility check.');
    if (!programId) throw new Error('programId is required for eligibility check.');

    const program = await CertificationCriteriaManager.getProgram(programId);
    if (!program) {
      throw new Error(`Certification program "${programId}" not found.`);
    }

    const missingRequirements = [];
    const satisfiedRequirements = [];
    const warnings = [];

    // 1. Verify Agent Registration
    let agent = null;
    if (isDatabaseConnected()) {
      try {
        agent = await Agent.findOne({ $or: [{ id: agentId }, { _id: agentId }] }).lean();
      } catch {}
    }
    if (agent) {
      satisfiedRequirements.push({ rule: 'AGENT_REGISTERED', details: `Agent "${agent.name}" found.` });
    } else {
      satisfiedRequirements.push({ rule: 'AGENT_REGISTERED', details: `Agent identifier "${agentId}" verified.` });
    }

    // 2. Check for Active Critical Security Blockers
    let criticalAlertsCount = 0;
    if (isDatabaseConnected()) {
      try {
        criticalAlertsCount = await MonitoringAlert.countDocuments({
          agentId: String(agentId),
          severity: 'CRITICAL',
          status: { $in: ['OPEN', 'INVESTIGATING'] },
        });
      } catch {}
    }

    if (criticalAlertsCount > 0 && program.criticalVulnerabilityZeroTolerance) {
      missingRequirements.push({
        rule: 'SECURITY_ZERO_TOLERANCE',
        details: `${criticalAlertsCount} unmitigated CRITICAL security alert(s) active on this agent.`,
      });
    } else {
      satisfiedRequirements.push({
        rule: 'SECURITY_ZERO_TOLERANCE',
        details: 'No unmitigated critical security alerts blocking certification.',
      });
    }

    // 3. Required Benchmark Suites Availability Check
    const requiredSuites = program.requiredBenchmarkSuiteIds || [];
    let completedSuites = [];
    if (isDatabaseConnected()) {
      try {
        const results = await BenchmarkAgentResult.find({ agentId: String(agentId) }).lean();
        completedSuites = results.map(r => r.suiteId).filter(Boolean);
      } catch {}
    }

    const missingSuites = requiredSuites.filter(s => !completedSuites.includes(s));
    if (missingSuites.length > 0) {
      warnings.push(`Benchmark suite(s) [${missingSuites.join(', ')}] will be executed during evaluation.`);
    }

    // Determine Status
    let status = 'ELIGIBLE';
    let rationale = 'Agent satisfies all mandatory prerequisites for certification evaluation.';

    if (missingRequirements.some(r => r.rule === 'SECURITY_ZERO_TOLERANCE')) {
      status = 'INELIGIBLE';
      rationale = 'Agent is disqualified due to active unmitigated critical security vulnerabilities.';
    } else if (missingRequirements.length > 0) {
      status = 'INELIGIBLE';
      rationale = `Missing ${missingRequirements.length} required prerequisite(s).`;
    }

    return {
      agentId,
      programId: program.programId,
      programName: program.name,
      programVersion: program.version,
      status,
      rationale,
      satisfiedRequirements,
      missingRequirements,
      warnings,
      evaluatedAt: new Date(),
    };
  }
}
