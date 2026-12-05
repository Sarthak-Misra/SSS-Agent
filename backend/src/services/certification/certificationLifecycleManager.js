import crypto from 'crypto';
import { AgentCertification, CertificationAuditRecord } from '../../models/schema.js';
import { CertificationEvaluationCoordinator } from './certificationEvaluationCoordinator.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * CertificationLifecycleManager
 * Enforces the complete lifecycle of agent certifications: issuance, renewal,
 * suspension, revocation, reactivation, and audit history.
 */
export class CertificationLifecycleManager {
  /**
   * Renew an existing certification through active re-evaluation
   */
  static async renewCertification(certificationId, actor = 'system') {
    if (!certificationId) throw new Error('certificationId is required for renewal.');

    let cert = null;
    if (isDatabaseConnected()) {
      try {
        cert = await AgentCertification.findOne({ certificationId }).lean();
      } catch {}
    } else {
      cert = CertificationEvaluationCoordinator._memoryCertifications.get(certificationId);
    }

    if (!cert) {
      throw new Error(`Certification "${certificationId}" not found.`);
    }

    if (cert.status === 'REVOKED') {
      throw new Error('Revoked certifications cannot be renewed. A new certification evaluation is required.');
    }

    // Trigger re-evaluation
    const reEval = await CertificationEvaluationCoordinator.evaluateAgent(cert.agentId, cert.programId, { triggeredBy: 'RENEWAL' });
    if (reEval.decision?.classification !== 'CERTIFIED' && reEval.decision?.classification !== 'CERTIFIED_WITH_LIMITATIONS') {
      throw new Error(`Certification renewal failed: ${reEval.decision?.rationale || 'Evaluation failed requirements.'}`);
    }

    const newExpiresAt = new Date(Date.now() + 90 * 86400000);
    const updates = {
      status: 'ACTIVE',
      expiresAt: newExpiresAt,
      lastRenewedAt: new Date(),
      level: reEval.decision.levelAwarded || cert.level,
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        await AgentCertification.findOneAndUpdate({ certificationId }, { $set: updates });
      } catch {}
    }

    await this._logAudit({
      certificationId,
      action: 'RENEWED',
      actor,
      reason: `Successfully re-evaluated via evaluation ${reEval.evaluationId}. Level: ${updates.level}.`,
      previousStatus: cert.status,
      newStatus: 'ACTIVE',
    });

    Object.assign(cert, updates);
    CertificationEvaluationCoordinator._memoryCertifications.set(certificationId, cert);
    return cert;
  }

  /**
   * Suspend an active certification
   */
  static async suspendCertification(certificationId, reason, actor = 'admin') {
    if (!certificationId) throw new Error('certificationId is required.');
    if (!reason || !reason.trim()) throw new Error('A valid reason is required to suspend a certification.');

    let cert = null;
    if (isDatabaseConnected()) {
      try {
        cert = await AgentCertification.findOne({ certificationId }).lean();
      } catch {}
    } else {
      cert = CertificationEvaluationCoordinator._memoryCertifications.get(certificationId);
    }

    if (!cert) throw new Error(`Certification "${certificationId}" not found.`);

    const updates = { status: 'SUSPENDED', updatedAt: new Date() };

    if (isDatabaseConnected()) {
      try {
        await AgentCertification.findOneAndUpdate({ certificationId }, { $set: updates });
      } catch {}
    }

    await this._logAudit({
      certificationId,
      action: 'SUSPENDED',
      actor,
      reason: reason.trim(),
      previousStatus: cert.status,
      newStatus: 'SUSPENDED',
    });

    Object.assign(cert, updates);
    CertificationEvaluationCoordinator._memoryCertifications.set(certificationId, cert);
    return cert;
  }

  /**
   * Revoke a certification permanently
   */
  static async revokeCertification(certificationId, reason, actor = 'admin') {
    if (!certificationId) throw new Error('certificationId is required.');
    if (!reason || !reason.trim()) throw new Error('A valid reason is required to revoke a certification.');

    let cert = null;
    if (isDatabaseConnected()) {
      try {
        cert = await AgentCertification.findOne({ certificationId }).lean();
      } catch {}
    } else {
      cert = CertificationEvaluationCoordinator._memoryCertifications.get(certificationId);
    }

    if (!cert) throw new Error(`Certification "${certificationId}" not found.`);

    const updates = { status: 'REVOKED', updatedAt: new Date() };

    if (isDatabaseConnected()) {
      try {
        await AgentCertification.findOneAndUpdate({ certificationId }, { $set: updates });
      } catch {}
    }

    await this._logAudit({
      certificationId,
      action: 'REVOKED',
      actor,
      reason: reason.trim(),
      previousStatus: cert.status,
      newStatus: 'REVOKED',
    });

    Object.assign(cert, updates);
    CertificationEvaluationCoordinator._memoryCertifications.set(certificationId, cert);
    return cert;
  }

  /**
   * Reactivate a suspended certification
   */
  static async reactivateCertification(certificationId, reason = 'Remediation confirmed', actor = 'admin') {
    let cert = null;
    if (isDatabaseConnected()) {
      try {
        cert = await AgentCertification.findOne({ certificationId }).lean();
      } catch {}
    } else {
      cert = CertificationEvaluationCoordinator._memoryCertifications.get(certificationId);
    }

    if (!cert) throw new Error(`Certification "${certificationId}" not found.`);
    if (cert.status !== 'SUSPENDED') {
      throw new Error(`Only SUSPENDED certifications can be reactivated. Current status: ${cert.status}.`);
    }

    const updates = { status: 'ACTIVE', updatedAt: new Date() };

    if (isDatabaseConnected()) {
      try {
        await AgentCertification.findOneAndUpdate({ certificationId }, { $set: updates });
      } catch {}
    }

    await this._logAudit({
      certificationId,
      action: 'REACTIVATED',
      actor,
      reason: reason.trim(),
      previousStatus: 'SUSPENDED',
      newStatus: 'ACTIVE',
    });

    Object.assign(cert, updates);
    CertificationEvaluationCoordinator._memoryCertifications.set(certificationId, cert);
    return cert;
  }

  static _memoryAuditTrail = [];

  static async getAuditTrail(certificationId) {
    if (isDatabaseConnected()) {
      try {
        const records = await CertificationAuditRecord.find({ certificationId }).sort({ timestamp: -1 }).lean();
        if (records.length > 0) return records;
      } catch {}
    }
    return this._memoryAuditTrail.filter(a => a.certificationId === certificationId);
  }

  static async _logAudit({ certificationId, action, actor, reason, previousStatus, newStatus }) {
    const entry = {
      auditId: `audit_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      certificationId,
      action,
      actor,
      reason,
      previousStatus,
      newStatus,
      timestamp: new Date(),
    };
    this._memoryAuditTrail.push(entry);

    if (isDatabaseConnected()) {
      try {
        const doc = new CertificationAuditRecord(entry);
        await doc.save();
      } catch {}
    }
  }
}
