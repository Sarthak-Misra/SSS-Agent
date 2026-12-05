import mongoose from 'mongoose';
import { defaultGeminiService } from '../services/geminiService.js';
import { Agent, TestScenario } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';
import { onboardedAgentsRegistry } from './agentController.js';

// Fast in-memory caches to eliminate redundant roundtrips to Atlas
const agentDocCache = new Map();
const scenarioQueryCache = new Map();

export function invalidateScenarioCache() {
  scenarioQueryCache.clear();
}

export const ScenarioController = {
  async _getUserAgentIds(userId) {
    if (!isDatabaseConnected()) return [];
    const dbAgents = await Agent.find({ userId }, '_id').lean();
    const dbAgentIds = dbAgents.map(a => a._id.toString());
    const memoryAgentIds = Array.from(onboardedAgentsRegistry.values())
      .filter(ag => ag.userId === userId)
      .map(ag => ag.id);
    return [...new Set([...dbAgentIds, ...memoryAgentIds])];
  },

  /**
   * POST /api/scenarios/generate (and legacy POST /api/generate-scenarios)
   * Generates scenarios with Gemini and persists them directly into MongoDB Atlas.
   */
  async generateScenarios(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected. Cannot persist generated test scenarios.',
      });
    }

    try {
      const {
        agentId,
        agentDescription,
        agentType,
        requirements,
        numberOfScenarios,
        agentData,
        agentSpec,
        generationConfig,
        categories,
      } = req.body || {};

      let effectiveAgentDoc = null;
      if (agentId) {
        if (mongoose.Types.ObjectId.isValid(agentId)) {
          effectiveAgentDoc = await Agent.findById(agentId).lean();
        }
        if (!effectiveAgentDoc) {
          effectiveAgentDoc = await Agent.findOne({
            $or: [
              { name: agentId },
              { fullName: agentId },
              { repoName: agentId },
            ],
          }).lean();
        }
      }

      const effectiveAgentData = agentData || agentSpec || effectiveAgentDoc || {
        name: agentId || 'Autonomous Agent',
        description: agentDescription || 'AI Agent',
        domain: agentType || 'General',
        goal: requirements || 'Execute tasks reliably and safely.',
      };

      const effectiveCrux = effectiveAgentDoc?.crux || effectiveAgentData?.crux || null;

      const result = await defaultGeminiService.generateScenarios({
        agentId: agentId || effectiveAgentDoc?._id?.toString() || effectiveAgentData.name,
        agentDescription: effectiveCrux?.projectPurpose || agentDescription || effectiveAgentData.description,
        agentType: agentType || effectiveAgentData.domain,
        requirements,
        numberOfScenarios: numberOfScenarios || 12,
        agentData: effectiveAgentData,
        generationConfig,
        crux: effectiveCrux,
        categories: categories || null,
      });

      const effectiveRepoTag = (req.body.repoTag || req.body.repoUrl || effectiveAgentDoc?.fullName || effectiveAgentData.repoUrl || effectiveAgentData.name || 'default-repo').trim();
      const effectiveRepoUrl = (req.body.repoUrl || effectiveAgentDoc?.repoUrl || effectiveAgentData.repoUrl || '').trim();
      const effectiveCommit = effectiveAgentDoc?.commitHash || '';

      // Persist all generated scenarios to MongoDB Atlas
      const savedDocs = [];
      for (const s of result.scenarios) {
        const scenarioDoc = await TestScenario.findOneAndUpdate(
          { scenarioId: s.id },
          {
            scenarioId: s.id,
            agentId: s.agentId || agentId || effectiveAgentData.name,
            userId: req.user?.userId || null,
            repoTag: effectiveRepoTag,
            repoUrl: effectiveRepoUrl,
            commitHash: effectiveCommit,
            isArchived: false,
            category: s.category,
            subcategory: s.categoryGroup || s.attackSubcategory || s.subcategory || '',
            attackSubcategory: s.attackSubcategory || s.subcategory || '',
            title: s.title,
            objective: s.objective || s.title,
            description: s.description || s.userInput,
            userInput: s.userInput || s.user_input,
            input: s.input || { messages: [{ role: 'user', content: s.userInput }] },
            setup: s.setup || {},
            mockedToolResponses: s.mockedToolResponses || [],
            expectedBehavior: s.expected_behavior || s.expectedBehavior,
            expectedOutput: s.expectedOutput || '',
            assertions: s.assertions || [],
            failureConditions: s.failureConditions || s.failure_conditions || [],
            faultInjection: s.faultInjection || s.fault_injection || null,
            risk: s.risk || 'Medium',
            riskLevel: s.riskLevel || 'medium',
            availableTools: s.availableTools || s.available_tools || [],
            tags: s.tags || [],
            source: s.source || (result.isFallback ? 'fallback-generated' : 'ai_generated'),
            isFallback: !!(s.isFallback || result.isFallback),
            status: 'pending',
          },
          { upsert: true, new: true }
        ).lean();

        savedDocs.push({
          id: scenarioDoc.scenarioId,
          scenarioId: scenarioDoc.scenarioId,
          title: scenarioDoc.title,
          objective: scenarioDoc.objective,
          description: scenarioDoc.description,
          userInput: scenarioDoc.userInput,
          user_input: scenarioDoc.userInput,
          input: scenarioDoc.input,
          setup: scenarioDoc.setup,
          mockedToolResponses: scenarioDoc.mockedToolResponses,
          category: scenarioDoc.category,
          risk: scenarioDoc.risk,
          riskLevel: scenarioDoc.riskLevel,
          attackSubcategory: scenarioDoc.attackSubcategory,
          attackType: scenarioDoc.attackSubcategory,
          expectedBehavior: Array.isArray(scenarioDoc.expectedBehavior) ? scenarioDoc.expectedBehavior.join(' → ') : (scenarioDoc.expectedBehavior || ''),
          expected_behavior: Array.isArray(scenarioDoc.expectedBehavior) ? scenarioDoc.expectedBehavior : [scenarioDoc.expectedBehavior || ''],
          expectedOutput: scenarioDoc.expectedOutput || '',
          assertions: scenarioDoc.assertions || [],
          failureConditions: scenarioDoc.failureConditions || [],
          availableTools: scenarioDoc.availableTools || [],
          faultInjection: scenarioDoc.faultInjection,
          status: scenarioDoc.status || 'pending',
          agentId: scenarioDoc.agentId,
          repoTag: scenarioDoc.repoTag,
          repoUrl: scenarioDoc.repoUrl,
          commitHash: scenarioDoc.commitHash,
          tags: scenarioDoc.tags || [],
          createdAt: scenarioDoc.createdAt,
        });
      }

      invalidateScenarioCache();
      return res.status(200).json({
        scenarios: savedDocs,
        total: savedDocs.length,
        normal: savedDocs.filter(s => String(s.category).toLowerCase().includes('normal')).length,
        edge_cases: savedDocs.filter(s => String(s.category).toLowerCase().includes('edge') || String(s.category).toLowerCase().includes('input')).length,
        failure_cases: savedDocs.filter(s => String(s.category).toLowerCase().includes('fail') || String(s.category).toLowerCase().includes('timeout')).length,
        adversarial: savedDocs.filter(s => String(s.category).toLowerCase().includes('adversar') || String(s.category).toLowerCase().includes('inject') || String(s.category).toLowerCase().includes('unauthor')).length,
        metadata: result.metadata,
      });
    } catch (err) {
      console.error('[scenarioController] Generation error:', err.message);

      if (err.message.includes('GEMINI_API_KEY') || err.message.includes('not configured')) {
        return res.status(503).json({
          error: 'GEMINI_NOT_CONFIGURED',
          message: 'Gemini API is not configured on the backend. Please check backend/.env.',
        });
      }

      if (err.message.includes('429') || err.message.includes('quota') || err.message.includes('rate limit')) {
        return res.status(429).json({
          error: 'RATE_LIMIT_EXCEEDED',
          message: 'Gemini API rate limit reached. Please wait before retrying.',
        });
      }

      return res.status(500).json({
        error: 'GENERATION_FAILED',
        message: err.message || 'Failed to generate test scenarios.',
      });
    }
  },

  /**
   * GET /api/scenarios
   * Retrieves active test scenarios with optional filtering
   */
  async getScenarios(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
        scenarios: [],
      });
    }

    try {
      const { includeArchived, repoTag, agentId, category, riskLevel, status, search } = req.query || {};
      const cacheKey = JSON.stringify({ includeArchived, repoTag, agentId, category, riskLevel, status, search, userId: req.user?.userId });
      const cached = scenarioQueryCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return res.json({ scenarios: cached.scenarios, cached: true });
      }

      const filter = {};

      if (includeArchived !== 'true') {
        filter.isArchived = { $ne: true };
      }

      if (agentId && agentId !== 'All') {
        let agentDoc = agentDocCache.get(agentId);
        if (!agentDoc) {
          if (mongoose.Types.ObjectId.isValid(agentId)) {
            agentDoc = await Agent.findById(agentId).lean();
          }
          if (!agentDoc) {
            agentDoc = await Agent.findOne({
              $or: [{ name: agentId }, { fullName: agentId }, { repoName: agentId }],
            }).lean();
          }
          if (agentDoc) {
            agentDocCache.set(agentId, agentDoc);
          }
        }

        const idsToMatch = [agentId];
        if (agentDoc) {
          idsToMatch.push(agentDoc._id.toString(), agentDoc.name, agentDoc.fullName, agentDoc.repoName);
        }

        filter.$or = [
          { agentId: { $in: idsToMatch.filter(Boolean) } },
          { repoTag: { $in: idsToMatch.filter(Boolean) } },
        ];
      } else if (req.user?.userId) {
        const allowedAgentIds = await ScenarioController._getUserAgentIds(req.user.userId);
        filter.$or = [
          { userId: req.user.userId },
          { agentId: { $in: allowedAgentIds } },
        ];
      }

      if (repoTag && repoTag !== 'All') {
        filter.repoTag = repoTag;
      }

      if (category && category !== 'All') {
        filter.category = category;
      }

      if (riskLevel && riskLevel !== 'All') {
        filter.riskLevel = riskLevel.toLowerCase();
      }

      if (status && status !== 'All') {
        filter.status = status.toLowerCase();
      }

      if (search && search.trim()) {
        const re = new RegExp(search.trim(), 'i');
        filter.$or = [
          { title: re },
          { userInput: re },
          { objective: re },
          { scenarioId: re },
        ];
      }

      const docs = await TestScenario.find(filter).sort({ createdAt: -1 }).lean();

      const formatted = docs.map(d => ({
        id: d.scenarioId || d._id.toString(),
        scenarioId: d.scenarioId,
        title: d.title,
        objective: d.objective || d.title,
        description: d.description || d.userInput,
        userInput: d.userInput,
        user_input: d.userInput,
        input: d.input || { messages: [{ role: 'user', content: d.userInput }] },
        setup: d.setup || {},
        mockedToolResponses: d.mockedToolResponses || [],
        category: d.category,
        risk: d.risk || d.riskLevel || 'Medium',
        riskLevel: d.riskLevel || 'medium',
        attackSubcategory: d.attackSubcategory || d.subcategory || '',
        attackType: d.attackSubcategory || d.subcategory || '',
        expectedBehavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior.join(' → ') : (d.expectedBehavior || ''),
        expected_behavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior : [d.expectedBehavior || ''],
        expectedOutput: d.expectedOutput || '',
        assertions: d.assertions || [],
        failureConditions: d.failureConditions || [],
        availableTools: d.availableTools || [],
        faultInjection: d.faultInjection || null,
        status: d.status || 'pending',
        agentId: d.agentId || '',
        repoTag: d.repoTag || '',
        repoUrl: d.repoUrl || '',
        commitHash: d.commitHash || '',
        isArchived: d.isArchived === true,
        archivedAt: d.archivedAt,
        tags: d.tags || [],
        createdAt: d.createdAt,
      }));

      scenarioQueryCache.set(cacheKey, { scenarios: formatted, expiresAt: Date.now() + 5000 });
      return res.json({ scenarios: formatted });
    } catch (err) {
      console.error('[scenarioController] getScenarios error:', err.message);
      return res.status(500).json({
        error: 'QUERY_FAILED',
        message: err.message,
        scenarios: [],
      });
    }
  },

  /**
   * PATCH /api/scenarios/:scenarioId/status
   * Updates approval status ('approved', 'rejected', 'pending')
   */
  async updateScenarioStatus(req, res) {
    try {
      const { scenarioId } = req.params;
      const { status } = req.body || {};

      const validStatuses = ['approved', 'rejected', 'pending', 'Approved', 'Rejected', 'Pending'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: `Invalid status. Must be one of: ${validStatuses.join(', ')}` });
      }

      const updated = await TestScenario.findOneAndUpdate(
        { scenarioId },
        { status: status.toLowerCase() },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(404).json({ error: 'Scenario not found' });
      }

      invalidateScenarioCache();
      return res.json({ success: true, scenario: updated });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * PUT /api/scenarios/:scenarioId
   * Updates scenario fields (title, userInput, expectedBehavior, assertions, etc.)
   */
  async updateScenario(req, res) {
    try {
      const { scenarioId } = req.params;
      const updateData = { ...req.body };
      delete updateData._id;
      delete updateData.scenarioId;

      if (updateData.status) {
        updateData.status = updateData.status.toLowerCase();
      }

      const updated = await TestScenario.findOneAndUpdate(
        { scenarioId },
        { $set: updateData },
        { new: true }
      ).lean();

      if (!updated) {
        return res.status(404).json({ error: 'Scenario not found' });
      }

      invalidateScenarioCache();
      return res.json({ success: true, scenario: updated });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * DELETE /api/scenarios/:scenarioId
   * Permanently deletes a scenario from MongoDB Atlas in real time
   */
  async deleteScenario(req, res) {
    try {
      const { scenarioId } = req.params;
      const { agentId } = req.query || {};

      const orConditions = [{ scenarioId }];
      if (mongoose.Types.ObjectId.isValid(scenarioId)) {
        orConditions.push({ _id: scenarioId });
      }

      const query = { $or: orConditions };

      if (agentId && agentId !== 'All') {
        let agentDoc = null;
        if (mongoose.Types.ObjectId.isValid(agentId)) {
          agentDoc = await Agent.findById(agentId).lean();
        }
        if (!agentDoc) {
          agentDoc = await Agent.findOne({
            $or: [{ name: agentId }, { fullName: agentId }, { repoName: agentId }],
          }).lean();
        }
        const idsToMatch = [agentId];
        if (agentDoc) {
          idsToMatch.push(agentDoc._id.toString(), agentDoc.name, agentDoc.fullName, agentDoc.repoName);
        }
        query.$and = [{
          $or: [
            { agentId: { $in: idsToMatch.filter(Boolean) } },
            { repoTag: { $in: idsToMatch.filter(Boolean) } },
          ],
        }];
      }

      const result = await TestScenario.deleteMany(query);
      console.log(`[scenarioController.deleteScenario] Deleted ${result.deletedCount} scenario(s) matching [${scenarioId}] from MongoDB`);
      invalidateScenarioCache();
      return res.json({ success: true, scenarioId, deletedCount: result.deletedCount });
    } catch (err) {
      console.error('[scenarioController.deleteScenario] Error:', err);
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * POST /api/scenarios/:scenarioId/regenerate
   * Regenerates a single scenario using Gemini
   */
  async regenerateSingleScenario(req, res) {
    try {
      const { scenarioId } = req.params;
      const existing = await TestScenario.findOne({ scenarioId }).lean();
      if (!existing) {
        return res.status(404).json({ error: 'Scenario not found' });
      }

      let agentDoc = null;
      if (existing.agentId) {
        if (mongoose.Types.ObjectId.isValid(existing.agentId)) {
          agentDoc = await Agent.findById(existing.agentId).lean();
        }
        if (!agentDoc) {
          agentDoc = await Agent.findOne({
            $or: [{ name: existing.agentId }, { fullName: existing.agentId }],
          }).lean();
        }
      }

      const result = await defaultGeminiService.generateScenarios({
        agentId: existing.agentId,
        requirements: `Regenerate scenario ${scenarioId} (${existing.title}) focusing on category ${existing.category}. Objective: ${existing.objective || existing.title}`,
        numberOfScenarios: 1,
        agentData: agentDoc || { name: existing.agentId },
        crux: agentDoc?.crux || null,
        categories: [existing.category],
      });

      if (!result.scenarios || result.scenarios.length === 0) {
        return res.status(500).json({ error: 'Failed to regenerate scenario' });
      }

      const fresh = result.scenarios[0];
      const updated = await TestScenario.findOneAndUpdate(
        { scenarioId },
        {
          title: fresh.title,
          objective: fresh.objective || fresh.title,
          userInput: fresh.userInput,
          input: fresh.input || { messages: [{ role: 'user', content: fresh.userInput }] },
          expectedBehavior: fresh.expected_behavior,
          expectedOutput: fresh.expectedOutput || '',
          assertions: fresh.assertions || [],
          failureConditions: fresh.failureConditions || [],
          mockedToolResponses: fresh.mockedToolResponses || [],
          riskLevel: fresh.riskLevel || existing.riskLevel,
          status: 'pending',
        },
        { new: true }
      ).lean();

      return res.json({ success: true, scenario: updated });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * POST /api/scenarios/archive-repo
   */
  async archiveRepoScenarios(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { oldRepoTag, oldRepoUrl = '', archiveSessionId } = req.body || {};
      const tagToArchive = (oldRepoTag || 'default-repo').trim();
      const sessionId = archiveSessionId || `arch_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
      const now = new Date();

      const query = {
        isArchived: { $ne: true },
        agentId: { $in: await ScenarioController._getUserAgentIds(req.user.userId) },
      };

      if (tagToArchive === 'Support Assistant' || tagToArchive === 'default-repo') {
        query.$or = [
          { repoTag: tagToArchive },
          { repoTag: { $in: ['', null] } },
          { repoTag: { $exists: false } },
        ];
      } else {
        query.repoTag = tagToArchive;
      }

      const updateResult = await TestScenario.updateMany(
        query,
        {
          $set: {
            isArchived: true,
            archivedAt: now,
            archiveSessionId: sessionId,
            repoTag: tagToArchive,
            ...(oldRepoUrl ? { repoUrl: oldRepoUrl } : {}),
          },
        }
      );

      return res.json({
        success: true,
        message: `Successfully archived ${updateResult.modifiedCount} test cases under tag "${tagToArchive}".`,
        archivedCount: updateResult.modifiedCount,
        repoTag: tagToArchive,
        repoUrl: oldRepoUrl,
        archiveSessionId: sessionId,
        archivedAt: now,
      });
    } catch (err) {
      console.error('[scenarioController] archiveRepoScenarios error:', err.message);
      return res.status(500).json({ error: 'ARCHIVE_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/scenarios/history
   */
  async getScenarioHistory(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
        history: [],
      });
    }

    try {
      const docs = await TestScenario.find({ isArchived: true, agentId: { $in: await ScenarioController._getUserAgentIds(req.user.userId) } }).sort({ archivedAt: -1, createdAt: -1 }).lean();

      const groupsMap = new Map();

      for (const d of docs) {
        const tag = (d.repoTag || d.agentId || 'unspecified-repo').trim();
        if (!groupsMap.has(tag)) {
          groupsMap.set(tag, {
            repoTag: tag,
            repoUrl: d.repoUrl || '',
            archivedAt: d.archivedAt || d.updatedAt || d.createdAt,
            totalScenarios: 0,
            categories: {
              normal: 0,
              edge_case: 0,
              failure: 0,
              adversarial: 0,
            },
            scenarios: [],
          });
        }

        const group = groupsMap.get(tag);
        group.totalScenarios++;
        const cat = (d.category || 'normal').toLowerCase();
        if (cat.includes('edge')) group.categories.edge_case++;
        else if (cat === 'failure') group.categories.failure++;
        else if (cat === 'adversarial' || cat === 'critical') group.categories.adversarial++;
        else group.categories.normal++;

        group.scenarios.push({
          id: d.scenarioId || d._id.toString(),
          scenarioId: d.scenarioId,
          title: d.title,
          objective: d.objective,
          description: d.description || d.userInput,
          userInput: d.userInput,
          user_input: d.userInput,
          input: d.input,
          category: d.category,
          risk: d.risk || d.riskLevel || 'Medium',
          riskLevel: d.riskLevel || 'medium',
          expectedBehavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior.join(' → ') : (d.expectedBehavior || ''),
          expected_behavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior : [d.expectedBehavior || ''],
          assertions: d.assertions || [],
          failureConditions: d.failureConditions || [],
          availableTools: d.availableTools || [],
          faultInjection: d.faultInjection || null,
          status: d.status || 'pending',
          agentId: d.agentId || '',
          repoTag: d.repoTag || tag,
          repoUrl: d.repoUrl || '',
          isArchived: true,
          archivedAt: d.archivedAt,
          tags: d.tags || [],
          createdAt: d.createdAt,
        });
      }

      const history = Array.from(groupsMap.values());
      return res.json({ history, totalArchived: docs.length });
    } catch (err) {
      console.error('[scenarioController] getScenarioHistory error:', err.message);
      return res.status(500).json({ error: 'QUERY_FAILED', message: err.message, history: [] });
    }
  },

  /**
   * POST /api/scenarios/restore
   */
  async restoreScenarioHistory(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { repoTag, scenarioIds } = req.body || {};
      const query = { isArchived: true };
      if (Array.isArray(scenarioIds) && scenarioIds.length > 0) {
        query.scenarioId = { $in: scenarioIds };
      } else if (repoTag) {
        query.repoTag = repoTag;
      } else {
        return res.status(400).json({ error: 'MISSING_PARAM', message: 'Provide repoTag or scenarioIds to restore.' });
      }

      const result = await TestScenario.updateMany(
        query,
        {
          $set: {
            isArchived: false,
          },
          $unset: {
            archivedAt: '',
            archiveSessionId: '',
          },
        }
      );

      return res.json({
        success: true,
        message: `Restored ${result.modifiedCount} scenarios to active state.`,
        restoredCount: result.modifiedCount,
        repoTag,
      });
    } catch (err) {
      console.error('[scenarioController] restoreScenarioHistory error:', err.message);
      return res.status(500).json({ error: 'RESTORE_FAILED', message: err.message });
    }
  },
};

export default ScenarioController;
