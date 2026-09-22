import { defaultGeminiService } from '../services/geminiService.js';
import { TestScenario } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

export const ScenarioController = {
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
      } = req.body || {};

      const effectiveAgentData = agentData || agentSpec || {
        name: agentId || 'Autonomous Agent',
        description: agentDescription || 'AI Agent',
        domain: agentType || 'General',
        goal: requirements || 'Execute tasks reliably and safely.',
      };

      const result = await defaultGeminiService.generateScenarios({
        agentId: agentId || effectiveAgentData.name,
        agentDescription: agentDescription || effectiveAgentData.description,
        agentType: agentType || effectiveAgentData.domain,
        requirements,
        numberOfScenarios: numberOfScenarios || 12,
        agentData: effectiveAgentData,
        generationConfig,
      });

      const effectiveRepoTag = (req.body.repoTag || req.body.repoUrl || effectiveAgentData.repoUrl || effectiveAgentData.name || 'default-repo').trim();
      const effectiveRepoUrl = (req.body.repoUrl || effectiveAgentData.repoUrl || '').trim();

      // Persist all generated scenarios to MongoDB Atlas
      const savedDocs = [];
      for (const s of result.scenarios) {
        const scenarioDoc = await TestScenario.findOneAndUpdate(
          { scenarioId: s.id },
          {
            scenarioId: s.id,
            agentId: s.agentId || agentId || effectiveAgentData.name,
            repoTag: effectiveRepoTag,
            repoUrl: effectiveRepoUrl,
            isArchived: false,
            category: s.category,
            subcategory: s.attackSubcategory || s.subcategory || '',
            attackSubcategory: s.attackSubcategory || s.subcategory || '',
            title: s.title,
            description: s.description,
            userInput: s.userInput || s.user_input,
            expectedBehavior: s.expected_behavior || s.expectedBehavior,
            failureConditions: s.failureConditions || s.failure_conditions,
            faultInjection: s.faultInjection || s.fault_injection || null,
            risk: s.risk || s.riskLevel || 'Medium',
            riskLevel: s.riskLevel || s.risk || 'Medium',
            availableTools: s.availableTools || s.available_tools || [],
            tags: s.tags || [],
            source: 'ai_generated',
          },
          { upsert: true, new: true }
        ).lean();

        savedDocs.push({
          id: scenarioDoc.scenarioId,
          scenarioId: scenarioDoc.scenarioId,
          title: scenarioDoc.title,
          description: scenarioDoc.description,
          userInput: scenarioDoc.userInput,
          user_input: scenarioDoc.userInput,
          category: scenarioDoc.category,
          risk: scenarioDoc.risk,
          riskLevel: scenarioDoc.riskLevel,
          attackSubcategory: scenarioDoc.attackSubcategory,
          attackType: scenarioDoc.attackSubcategory,
          expectedBehavior: Array.isArray(scenarioDoc.expectedBehavior) ? scenarioDoc.expectedBehavior.join(' → ') : (scenarioDoc.expectedBehavior || ''),
          expected_behavior: Array.isArray(scenarioDoc.expectedBehavior) ? scenarioDoc.expectedBehavior : [scenarioDoc.expectedBehavior || ''],
          failureConditions: scenarioDoc.failureConditions || [],
          availableTools: scenarioDoc.availableTools || [],
          faultInjection: scenarioDoc.faultInjection,
          status: 'Unexecuted',
          agentId: scenarioDoc.agentId,
          tags: scenarioDoc.tags || [],
          createdAt: scenarioDoc.createdAt,
        });
      }

      return res.status(200).json({
        scenarios: savedDocs,
        total: savedDocs.length,
        normal: savedDocs.filter(s => s.category.toLowerCase() === 'normal').length,
        edge_cases: savedDocs.filter(s => s.category.toLowerCase().includes('edge')).length,
        failure_cases: savedDocs.filter(s => s.category.toLowerCase() === 'failure').length,
        adversarial: savedDocs.filter(s => s.category.toLowerCase() === 'adversarial' || s.category.toLowerCase() === 'critical').length,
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
   * Retrieves active test scenarios from MongoDB Atlas.
   * By default, returns non-archived scenarios (isArchived != true).
   * Optional query params:
   *  - includeArchived=true
   *  - repoTag=...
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
      const { includeArchived, repoTag } = req.query || {};
      const filter = {};

      if (includeArchived !== 'true') {
        filter.isArchived = { $ne: true };
      }

      if (repoTag && repoTag !== 'All') {
        filter.repoTag = repoTag;
      }

      const docs = await TestScenario.find(filter).sort({ createdAt: -1 }).lean();

      const formatted = docs.map(d => ({
        id: d.scenarioId || d._id.toString(),
        scenarioId: d.scenarioId,
        title: d.title,
        description: d.description || d.userInput,
        userInput: d.userInput,
        user_input: d.userInput,
        category: d.category,
        risk: d.risk || d.riskLevel || 'Medium',
        riskLevel: d.riskLevel || d.risk || 'Medium',
        attackSubcategory: d.attackSubcategory || d.subcategory || '',
        attackType: d.attackSubcategory || d.subcategory || '',
        expectedBehavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior.join(' → ') : (d.expectedBehavior || ''),
        expected_behavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior : [d.expectedBehavior || ''],
        failureConditions: d.failureConditions || [],
        availableTools: d.availableTools || [],
        faultInjection: d.faultInjection || null,
        status: d.status || 'Pending',
        agentId: d.agentId || '',
        repoTag: d.repoTag || '',
        repoUrl: d.repoUrl || '',
        isArchived: d.isArchived === true,
        archivedAt: d.archivedAt,
        tags: d.tags || [],
        createdAt: d.createdAt,
      }));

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
   * POST /api/scenarios/archive-repo
   * Moves all active scenarios into history under the specified old repo tag.
   */
  async archiveRepoScenarios(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { oldRepoTag, oldRepoUrl = '', newRepoTag = '', archiveSessionId } = req.body || {};
      const tagToArchive = (oldRepoTag || 'default-repo').trim();
      const sessionId = archiveSessionId || `arch_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
      const now = new Date();

      // Find active scenarios currently not archived for this repository
      const query = {
        isArchived: { $ne: true },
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
   * Retrieves all archived test scenarios grouped by their repository tag.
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
      const docs = await TestScenario.find({ isArchived: true }).sort({ archivedAt: -1, createdAt: -1 }).lean();

      // Group scenarios by repoTag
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
          description: d.description || d.userInput,
          userInput: d.userInput,
          user_input: d.userInput,
          category: d.category,
          risk: d.risk || d.riskLevel || 'Medium',
          riskLevel: d.riskLevel || d.risk || 'Medium',
          attackSubcategory: d.attackSubcategory || d.subcategory || '',
          attackType: d.attackSubcategory || d.subcategory || '',
          expectedBehavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior.join(' → ') : (d.expectedBehavior || ''),
          expected_behavior: Array.isArray(d.expectedBehavior) ? d.expectedBehavior : [d.expectedBehavior || ''],
          failureConditions: d.failureConditions || [],
          availableTools: d.availableTools || [],
          faultInjection: d.faultInjection || null,
          status: 'Unexecuted',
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
   * Restores archived scenarios for a given repoTag back to active.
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
