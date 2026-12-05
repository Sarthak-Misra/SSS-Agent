import { redactSecrets } from '../sandbox/secureSecretVault.js';

/**
 * Universal Evaluation Evidence Manager
 * Indexes, stores, and associates evidence artifacts (tool call traces, screenshots,
 * DOM audits, process logs, and claim verifications) with evaluation tasks.
 */
export class EvidenceManager {
  constructor() {
    this.evaluationEvidence = new Map(); // evaluationId -> Array<EvidenceRecord>
  }

  /**
   * Records a piece of verifiable evidence.
   * @param {object} evidence - Evidence item
   */
  recordEvidence({
    evaluationId,
    taskId,
    evidenceType,
    source,
    reference = null,
    summary,
    data = null,
    verificationStatus = 'VERIFIED',
    associatedMetric = null,
  }) {
    if (!evaluationId) return null;

    if (!this.evaluationEvidence.has(evaluationId)) {
      this.evaluationEvidence.set(evaluationId, []);
    }

    const evidenceId = `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const sanitizedData = data ? JSON.parse(redactSecrets(JSON.stringify(data))) : null;

    const record = {
      evidenceId,
      evaluationId,
      taskId: taskId || 'global',
      evidenceType,
      source: source || 'SANDBOX_OBSERVER',
      reference,
      summary: redactSecrets(summary || ''),
      data: sanitizedData,
      verificationStatus,
      associatedMetric,
      timestamp: new Date().toISOString(),
    };

    this.evaluationEvidence.get(evaluationId).push(record);
    return record;
  }

  /**
   * Retrieves all evidence associated with an evaluation ID.
   * @param {string} evaluationId
   * @param {string} taskId - Optional task filter
   * @returns {Array<object>}
   */
  getEvidence(evaluationId, taskId = null) {
    const list = this.evaluationEvidence.get(evaluationId) || [];
    if (!taskId) return list;
    return list.filter(e => e.taskId === taskId);
  }

  /**
   * Cleans up stored in-memory evidence for an evaluation session.
   * @param {string} evaluationId
   */
  cleanup(evaluationId) {
    this.evaluationEvidence.delete(evaluationId);
  }
}

export const defaultEvidenceManager = new EvidenceManager();
export default EvidenceManager;
