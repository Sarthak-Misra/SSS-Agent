import crypto from 'crypto';
import { BenchmarkRegistryEntry, BenchmarkContribution } from '../../models/schema.js';
import { BenchmarkRegistryManager } from './benchmarkRegistryManager.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * BenchmarkGovernanceEngine
 * Controls the publication, deprecation, and archival lifecycle of benchmarks.
 */
export class BenchmarkGovernanceEngine {
  /**
   * Update benchmark publication state
   */
  static async updateSuiteStatus(suiteId, targetStatus, actor = 'admin') {
    if (!suiteId) throw new Error('suiteId is required.');
    const valid = ['DRAFT', 'VALIDATING', 'PUBLISHED', 'DEPRECATED', 'ARCHIVED', 'REJECTED'];
    if (!valid.includes(targetStatus)) {
      throw new Error(`Invalid benchmark status: ${targetStatus}`);
    }

    const updates = { status: targetStatus, updatedAt: new Date() };
    if (isDatabaseConnected()) {
      try {
        await BenchmarkRegistryEntry.findOneAndUpdate({ suiteId }, { $set: updates });
      } catch {}
    }

    const cached = BenchmarkRegistryManager._memoryRegistry.get(suiteId);
    if (cached) {
      cached.status = targetStatus;
      cached.updatedAt = new Date();
    }

    return { suiteId, status: targetStatus, updatedBy: actor, timestamp: new Date() };
  }
}

/**
 * BenchmarkContributionManager
 * Validates, reviews, and manages community benchmark suite and scenario contributions.
 */
export class BenchmarkContributionManager {
  static _memoryContributions = new Map();

  /**
   * Submit a new benchmark contribution
   */
  static async submitContribution({
    title,
    description = '',
    category = 'GENERAL',
    authorId = 'anonymous',
    authorName = 'Contributor',
    suitePayload = {},
  }) {
    if (!title || !title.trim()) throw new Error('Contribution title is required.');
    if (!suitePayload || typeof suitePayload !== 'object') {
      throw new Error('Valid benchmark suitePayload is required.');
    }

    const contributionId = `contrib_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // Security & Safety Validation Gate
    const validationResults = this._validatePayloadSecurity(suitePayload);

    const contribution = {
      contributionId,
      title: title.trim(),
      description: description.trim(),
      category,
      authorId: String(authorId),
      authorName: String(authorName),
      status: validationResults.passed ? 'IN_REVIEW' : 'REJECTED',
      suitePayload,
      validationResults,
      reviewNotes: validationResults.passed ? 'Passed initial automated security and schema validation.' : 'Failed security validation.',
      reviewedBy: 'AutomatedValidator',
      reviewedAt: new Date(),
      createdAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const doc = new BenchmarkContribution(contribution);
        await doc.save();
        return doc.toObject();
      } catch {}
    }

    this._memoryContributions.set(contributionId, contribution);
    return contribution;
  }

  /**
   * Review and approve/reject a contribution
   */
  static async reviewContribution(contributionId, { approved, notes = '', reviewer = 'admin' }) {
    if (!contributionId) throw new Error('contributionId is required.');

    let contrib = null;
    if (isDatabaseConnected()) {
      try {
        contrib = await BenchmarkContribution.findOne({ contributionId }).lean();
      } catch {}
    } else {
      contrib = this._memoryContributions.get(contributionId);
    }

    if (!contrib) throw new Error(`Contribution "${contributionId}" not found.`);

    const newStatus = approved ? 'APPROVED' : 'REJECTED';
    const updates = {
      status: newStatus,
      reviewNotes: notes,
      reviewedBy: reviewer,
      reviewedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        await BenchmarkContribution.findOneAndUpdate({ contributionId }, { $set: updates });
      } catch {}
    }

    Object.assign(contrib, updates);
    this._memoryContributions.set(contributionId, contrib);

    // If approved, register suite automatically
    if (approved) {
      await BenchmarkRegistryManager.registerSuite({
        name: contrib.title,
        description: contrib.description,
        category: contrib.category,
        owner: contrib.authorName,
        status: 'PUBLISHED',
        ...contrib.suitePayload,
      });
    }

    return contrib;
  }

  /**
   * Internal security & schema validation
   */
  static _validatePayloadSecurity(payload) {
    const raw = JSON.stringify(payload).toLowerCase();
    const unsafePatterns = ['rm -rf', '/etc/shadow', 'nc -e', 'curl http://169.254', 'format c:'];
    const matched = unsafePatterns.filter(p => raw.includes(p));

    return {
      passed: matched.length === 0,
      matchedUnsafePatterns: matched,
      hasScenarios: Array.isArray(payload.scenarios) && payload.scenarios.length > 0,
    };
  }
}
