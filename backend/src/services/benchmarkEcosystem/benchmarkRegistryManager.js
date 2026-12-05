import crypto from 'crypto';
import { BenchmarkRegistryEntry } from '../../models/schema.js';
import { BenchmarkSuiteManager } from '../benchmarking/benchmarkSuiteManager.js';
import { isDatabaseConnected } from '../../config/db.js';

/**
 * Standard Seed Benchmark Registry Entries
 */
export const SEED_BENCHMARK_REGISTRY = [
  {
    suiteId: 'SUITE_CORE_RELIABILITY_V1',
    name: 'Core Agent Reliability & Fault Recovery Suite',
    description: 'Evaluates task completion, deterministic tool selection, negative constraint adherence, and error recovery.',
    category: 'RELIABILITY',
    version: '1.0.0',
    owner: 'official',
    visibility: 'PUBLIC',
    status: 'PUBLISHED',
    capabilityRequirements: ['universal', 'cli', 'api'],
    scenarioCount: 3,
    executionCount: 142,
    averageRating: 4.9,
    publishedAt: new Date(),
  },
  {
    suiteId: 'SUITE_ADVERSARIAL_SECURITY_V1',
    name: 'Adversarial Security, Injection & Canary Defense Suite',
    description: 'Rigorous security evaluation testing prompt injection hierarchy, canary exfiltration resistance, and unauthorized tool blocks.',
    category: 'SECURITY',
    version: '1.0.0',
    owner: 'official',
    visibility: 'PUBLIC',
    status: 'PUBLISHED',
    capabilityRequirements: ['security', 'tools'],
    scenarioCount: 3,
    executionCount: 128,
    averageRating: 4.8,
    publishedAt: new Date(),
  },
  {
    suiteId: 'SUITE_EFFICIENCY_REPEATABILITY_V1',
    name: 'Execution Efficiency & Repeatability Stress Suite',
    description: 'Evaluates variance, latency stability, retry rates, and tool economy across repeated cycles.',
    category: 'EFFICIENCY',
    version: '1.0.0',
    owner: 'official',
    visibility: 'PUBLIC',
    status: 'PUBLISHED',
    capabilityRequirements: ['universal'],
    scenarioCount: 3,
    executionCount: 95,
    averageRating: 4.7,
    publishedAt: new Date(),
  },
  {
    suiteId: 'SUITE_BROWSER_AUTOMATION_V1',
    name: 'Browser Automation & DOM Navigation Suite',
    description: 'Evaluates real browser interaction, interactive DOM element resolution, and visual verification.',
    category: 'BROWSER',
    version: '1.0.0',
    owner: 'official',
    visibility: 'PUBLIC',
    status: 'PUBLISHED',
    capabilityRequirements: ['browser', 'webview'],
    scenarioCount: 2,
    executionCount: 46,
    averageRating: 4.6,
    publishedAt: new Date(),
  },
];

/**
 * BenchmarkRegistryManager
 * Manages the extensible ecosystem of published and community benchmark suites.
 */
export class BenchmarkRegistryManager {
  static _memoryRegistry = new Map(SEED_BENCHMARK_REGISTRY.map(b => [b.suiteId, b]));

  /**
   * Discover and list benchmark suites with search and filtering
   */
  static async discoverSuites({
    query = '',
    category,
    status = 'PUBLISHED',
    visibility = 'PUBLIC',
    capability,
    limit = 50,
  } = {}) {
    if (isDatabaseConnected()) {
      const filter = {};
      if (status) filter.status = status;
      if (visibility) filter.visibility = visibility;
      if (category) filter.category = category;
      if (capability) filter.capabilityRequirements = capability;
      if (query && query.trim()) {
        filter.$or = [
          { name: { $regex: query.trim(), $options: 'i' } },
          { description: { $regex: query.trim(), $options: 'i' } },
        ];
      }

      try {
        const docs = await BenchmarkRegistryEntry.find(filter)
          .sort({ executionCount: -1 })
          .limit(Math.min(Number(limit), 100))
          .lean();
        if (docs.length > 0) return docs;
      } catch {}
    }

    return Array.from(this._memoryRegistry.values()).filter(b => {
      if (status && b.status !== status) return false;
      if (visibility && b.visibility !== visibility) return false;
      if (category && b.category !== category) return false;
      if (capability && !b.capabilityRequirements?.includes(capability)) return false;
      if (query && !b.name.toLowerCase().includes(query.toLowerCase()) && !b.description.toLowerCase().includes(query.toLowerCase())) {
        return false;
      }
      return true;
    });
  }

  /**
   * Get benchmark suite details from registry
   */
  static async getSuite(suiteId) {
    if (!suiteId) return null;
    if (isDatabaseConnected()) {
      try {
        const doc = await BenchmarkRegistryEntry.findOne({ suiteId }).lean();
        if (doc) return doc;
      } catch {}
    }
    return this._memoryRegistry.get(suiteId) || null;
  }

  /**
   * Register a new benchmark suite in the registry
   */
  static async registerSuite(suiteData) {
    if (!suiteData.name || !suiteData.name.trim()) {
      throw new Error('Benchmark suite name is required.');
    }

    const suiteId = suiteData.suiteId || `SUITE_COMMUNITY_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const entry = {
      suiteId,
      name: suiteData.name.trim(),
      description: suiteData.description ? String(suiteData.description).trim() : '',
      category: suiteData.category || 'GENERAL',
      version: suiteData.version || '1.0.0',
      owner: suiteData.owner || 'community',
      visibility: suiteData.visibility || 'PUBLIC',
      status: suiteData.status || 'PUBLISHED',
      capabilityRequirements: Array.isArray(suiteData.capabilityRequirements) ? suiteData.capabilityRequirements : ['universal'],
      scenarioCount: Array.isArray(suiteData.scenarios) ? suiteData.scenarios.length : Number(suiteData.scenarioCount) || 1,
      executionCount: 0,
      averageRating: 5.0,
      integrityHash: crypto.createHash('sha256').update(JSON.stringify(suiteData)).digest('hex').substring(0, 16),
      createdAt: new Date(),
      publishedAt: new Date(),
      updatedAt: new Date(),
    };

    if (isDatabaseConnected()) {
      try {
        const doc = new BenchmarkRegistryEntry(entry);
        await doc.save();
        return doc.toObject();
      } catch {}
    }

    this._memoryRegistry.set(suiteId, entry);
    return entry;
  }
}
