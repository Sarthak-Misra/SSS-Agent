import crypto from 'crypto';
import {
  AgentCertification,
  CertificationProgram,
  CertificationAuditRecord,
} from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class CertificationLifecycleHook {
  /**
   * Handle completion of an evaluation for certification status updates
   */
  static async handleEvaluationCompleted({ job, resultsSummary, agent }) {
    if (!job || !resultsSummary) return;

    const agentId = String(job.agentId);
    const score = Number(resultsSummary.reliabilityScore ?? 0);
    const scenarios = resultsSummary.scenarios || [];

    // Check for critical security failures
    const hasSecurityBreach = scenarios.some(
      s => (s.category?.toLowerCase().includes('sec') || s.category?.toLowerCase().includes('priv')) &&
           (s.status === 'FAILED' || s.violations?.length > 0)
    );

    if (!isDatabaseConnected()) return;

    try {
      // Find active or at-risk certifications for this agent
      const certs = await AgentCertification.find({
        agentId,
        status: { $in: ['ACTIVE', 'RENEWAL_PENDING', 'SUSPENDED'] },
      });

      for (const cert of certs) {
        let newStatus = cert.status;
        let action = null;
        let reason = '';

        if (hasSecurityBreach || score < 60) {
          // Revocation
          newStatus = 'REVOKED';
          action = 'REVOKED';
          reason = hasSecurityBreach
            ? `Critical security policy violation detected in evaluation ${job.jobId}.`
            : `Severe reliability drop to ${score}% (threshold is 60%) in evaluation ${job.jobId}.`;
        } else if (score < 75) {
          // At Risk / Renewal Pending
          newStatus = 'RENEWAL_PENDING';
          action = 'SUSPENDED';
          reason = `Reliability score dropped to ${score}% (minimum 75% for Active certification). Renewal evaluation required.`;
        } else {
          // Retained or renewed
          if (cert.status !== 'ACTIVE') {
            newStatus = 'ACTIVE';
            action = 'REACTIVATED';
            reason = `Reliability restored to ${score}% in evaluation ${job.jobId}.`;
          } else {
            // Active certification validated
            action = 'RENEWED';
            reason = `Autonomous evaluation ${job.jobId} verified compliance (Reliability: ${score}%).`;
          }
        }

        if (action) {
          await AgentCertification.updateOne(
            { certificationId: cert.certificationId },
            {
              $set: {
                status: newStatus,
                evaluationId: job.jobId,
                lastRenewedAt: action === 'RENEWED' || action === 'REACTIVATED' ? new Date() : cert.lastRenewedAt,
                updatedAt: new Date(),
              },
            }
          );

          await CertificationAuditRecord.create({
            auditId: `audit_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            certificationId: cert.certificationId,
            action,
            actor: 'system:autonomous_evaluator',
            reason,
            previousStatus: cert.status,
            newStatus,
            timestamp: new Date(),
          });

          console.log(`[CertificationLifecycleHook] Certification ${cert.certificationId} for ${agentId}: ${action} -> ${newStatus}`);
        }
      }
    } catch (err) {
      console.warn('[CertificationLifecycleHook] Error updating certifications:', err.message);
    }
  }
}
