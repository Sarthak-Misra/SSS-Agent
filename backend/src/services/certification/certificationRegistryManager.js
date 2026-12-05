import { AgentCertification, CertificationAuditRecord } from '../../models/schema.js';
import { CertificationEvaluationCoordinator } from './certificationEvaluationCoordinator.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * CertificationRegistryManager
 * Manages certification directory lookup, filtering, search, and pagination.
 */
export class CertificationRegistryManager {
  /**
   * List certifications with optional filtering
   */
  static async listCertifications({
    agentId,
    programId,
    level,
    status,
    isPublic,
    limit = 50,
  } = {}) {
    if (isDatabaseConnected()) {
      const query = {};
      if (agentId) query.agentId = String(agentId);
      if (programId) query.programId = programId;
      if (level) query.level = level;
      if (status) query.status = status;
      if (isPublic !== undefined) query.isPublic = isPublic;

      try {
        const certs = await AgentCertification.find(query)
          .sort({ issuedAt: -1 })
          .limit(Math.min(Number(limit), 100))
          .lean();
        if (certs.length > 0) return certs;
      } catch {}
    }

    // In-memory fallback
    return Array.from(CertificationEvaluationCoordinator._memoryCertifications.values()).filter(c => {
      if (agentId && c.agentId !== String(agentId)) return false;
      if (programId && c.programId !== programId) return false;
      if (level && c.level !== level) return false;
      if (status && c.status !== status) return false;
      return true;
    });
  }

  /**
   * Get single certification by ID
   */
  static async getCertification(certificationId) {
    if (!certificationId) return null;
    if (isDatabaseConnected()) {
      try {
        const doc = await AgentCertification.findOne({ certificationId }).lean();
        if (doc) return doc;
      } catch {}
    }
    return CertificationEvaluationCoordinator._memoryCertifications.get(certificationId) || null;
  }
}

/**
 * CertificationVerificationEngine
 * Validates cryptographic/token authenticity of certifications and returns privacy-safe verification payloads.
 */
export class CertificationVerificationEngine {
  /**
   * Public authenticity verification
   */
  static async verifyCertificate(identifier) {
    if (!identifier) {
      return { authentic: false, status: 'INVALID', error: 'Verification identifier is required.' };
    }

    let cert = null;
    if (isDatabaseConnected()) {
      try {
        cert = await AgentCertification.findOne({
          $or: [{ verificationId: identifier }, { certificationId: identifier }],
        }).lean();
      } catch {}
    }

    if (!cert) {
      cert = Array.from(CertificationEvaluationCoordinator._memoryCertifications.values()).find(
        c => c.verificationId === identifier || c.certificationId === identifier
      );
    }

    if (!cert) {
      return {
        authentic: false,
        status: 'NOT_FOUND',
        message: 'No active or historical certification matches the provided verification token.',
        verifiedAt: new Date(),
      };
    }

    const now = new Date();
    const isExpired = new Date(cert.expiresAt) < now;
    const computedStatus = isExpired && cert.status === 'ACTIVE' ? 'EXPIRED' : cert.status;

    return {
      authentic: true,
      certificationId: cert.certificationId,
      verificationId: cert.verificationId,
      programId: cert.programId,
      programName: cert.programName,
      programVersion: cert.programVersion,
      agentId: cert.agentId,
      agentName: cert.agentName,
      level: cert.level,
      status: computedStatus,
      issuedAt: cert.issuedAt,
      expiresAt: cert.expiresAt,
      limitations: cert.limitations || [],
      publicEvidenceSummary: {
        taskCompletionRate: cert.evidenceSummary?.metrics?.taskCompletionRate ?? 0,
        reliabilityScore: cert.evidenceSummary?.metrics?.reliabilityScore ?? 0,
        securityScore: cert.evidenceSummary?.metrics?.securityScore ?? 0,
        repeatabilityScore: cert.evidenceSummary?.metrics?.repeatabilityScore ?? 0,
      },
      verifiedAt: now,
    };
  }
}
