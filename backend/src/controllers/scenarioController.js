import fs from 'fs';
import mongoose from 'mongoose';
import { defaultGeminiService } from '../services/geminiService.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { CruxService } from '../services/cruxService.js';
import { Agent, TestScenario } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';
import { onboardedAgentsRegistry } from './agentController.js';

const BOILERPLATE_PATTERNS = [
  /AI Agent Reliability & Evaluation Engine/i,
  /AI agent reliability and evaluation system/i,
  /You are an autonomous AI Agent \(/i,
  /Evaluate, monitor, and improve AI agent reliability through automated testing/i,
  /Fulfill user intents accurately, execute authorized tool calls safely/i,
];

function stripBoilerplateText(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.trim();
  if (BOILERPLATE_PATTERNS.some((re) => re.test(cleaned))) {
    // Keep only non-boilerplate sentences if user appended custom instructions
    const parts = cleaned.split(/\n+/).filter((line) => !BOILERPLATE_PATTERNS.some((re) => re.test(line)));
    cleaned = parts.join('\n').trim();
  }
  return cleaned;
}

async function resolveRepoGenerationContext(agentDoc, requestAgentData = null, extraFields = {}) {
  const workspaceDir = agentDoc?.workspaceDir || agentDoc?.manifest?.workspaceDir || requestAgentData?.workspaceDir || '';
  let manifest = agentDoc?.manifest || requestAgentData?.manifest || null;
  let manifestUpdated = false;

  if (workspaceDir && fs.existsSync(workspaceDir)) {
    const detectedEndpointsCount = Array.isArray(manifest?.detectedEndpoints) ? manifest.detectedEndpoints.length : 0;
    const isStaleSingleHealth = manifest?.archetype !== 'AI_AGENT' && detectedEndpointsCount <= 1;
    const commitChanged = Boolean(agentDoc?.commitHash && manifest?.commitHash && agentDoc.commitHash !== manifest.commitHash);
    const needsFreshManifest = !manifest ||
      !Array.isArray(manifest.detectedModels) ||
      !Array.isArray(manifest.detectedFrontendFeatures) ||
      !Array.isArray(manifest.detectedBusinessRules) ||
      manifest.archetype === undefined ||
      isStaleSingleHealth ||
      commitChanged;
    if (needsFreshManifest) {
      try {
        manifest = await AgentAnalyzer.analyze(workspaceDir, {
          repoUrl: agentDoc?.repoUrl || requestAgentData?.repoUrl || '',
          branch: agentDoc?.branch || 'main',
        });
        if (agentDoc?.commitHash) {
          manifest.commitHash = agentDoc.commitHash;
        }
        manifestUpdated = true;
      } catch (err) {
        console.warn(`[scenarioController] Fresh workspace analysis skipped: ${err.message}`);
      }
    }
  }

  let codeContext = '';
  let inspectedFiles = [];
  let wsFileContents = [];
  if (workspaceDir && fs.existsSync(workspaceDir)) {
    try {
      const wsCtx = CruxService.collectWorkspaceContext(workspaceDir, { maxFiles: 26, maxCharsPerFile: 3800, maxTotalChars: 36000 });
      codeContext = wsCtx.formattedExcerpt || '';
      inspectedFiles = wsCtx.inspectedFiles || [];
      wsFileContents = wsCtx.fileContents || [];
    } catch (err) {
      console.warn(`[scenarioController] Workspace code collection warning: ${err.message}`);
    }
  }

  let effectiveCrux = agentDoc?.crux || requestAgentData?.crux || null;
  if ((!effectiveCrux || !effectiveCrux.domain || !Array.isArray(effectiveCrux.implementedFeatures)) && wsFileContents.length > 0 && process.env.GEMINI_API_KEY) {
    try {
      const fullName = agentDoc?.fullName || agentDoc?.name || '';
      const [ownerPart, repoPart] = fullName.includes('/') ? fullName.split('/') : ['repo', fullName || 'project'];
      effectiveCrux = await CruxService.generateCruxFromContext({
        owner: ownerPart,
        repo: repoPart,
        branch: agentDoc?.branch || 'main',
        commitHash: agentDoc?.commitHash || 'main',
        language: manifest?.language || agentDoc?.language || 'JavaScript',
        description: agentDoc?.description || manifest?.description || '',
        fileContents: wsFileContents,
      });
      if (agentDoc?._id && effectiveCrux) {
        await Agent.updateOne({ _id: agentDoc._id }, { $set: { crux: effectiveCrux, ...(manifestUpdated ? { manifest } : {}) } }).catch(() => {});
      }
    } catch (err) {
      console.warn(`[scenarioController] Auto-Crux generation warning: ${err.message}`);
    }
  } else if (manifestUpdated && agentDoc?._id) {
    await Agent.updateOne({ _id: agentDoc._id }, { $set: { manifest } }).catch(() => {});
  }

  const realArchetype = manifest?.archetype || agentDoc?.archetype || requestAgentData?.archetype;
  const isNonAiRepo = realArchetype && realArchetype !== 'AI_AGENT';

  const cleanReqDesc = stripBoilerplateText(requestAgentData?.description || extraFields.agentDescription || '');
  const cleanReqGoal = stripBoilerplateText(extraFields.requirements || requestAgentData?.goal || '');
  const cleanReqPrompt = stripBoilerplateText(requestAgentData?.systemPrompt || '');

  const mergedAgentData = {
    ...(requestAgentData || {}),
    ...(agentDoc || {}),
    name: agentDoc?.name || manifest?.name || requestAgentData?.name || extraFields.agentId || 'Target Repository',
    archetype: realArchetype || requestAgentData?.archetype,
    domain: effectiveCrux?.domain || (isNonAiRepo
      ? (manifest?.framework && manifest.framework !== 'custom' ? `${manifest.language || ''} / ${manifest.framework}` : (manifest?.language || agentDoc?.domain || realArchetype))
      : (requestAgentData?.domain || agentDoc?.domain || manifest?.language || 'General')),
    description: effectiveCrux?.projectPurpose || agentDoc?.description || manifest?.description || cleanReqDesc || `Repository ${agentDoc?.fullName || agentDoc?.name || ''}`,
    goal: cleanReqGoal || agentDoc?.goal || '',
    systemPrompt: isNonAiRepo ? (agentDoc?.systemPrompt || '') : (cleanReqPrompt || agentDoc?.systemPrompt || ''),
    tools: (agentDoc?.tools?.length ? agentDoc.tools : null) || manifest?.detectedTools || requestAgentData?.tools || [],
    manifest,
  };

  return {
    effectiveManifest: manifest,
    effectiveCrux,
    effectiveAgentData: mergedAgentData,
    cleanedRequirements: cleanReqGoal,
    codeContext,
    inspectedFiles,
  };
}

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
        count,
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

      const {
        effectiveManifest,
        effectiveCrux,
        effectiveAgentData,
        cleanedRequirements,
        codeContext,
        inspectedFiles,
      } = await resolveRepoGenerationContext(
        effectiveAgentDoc,
        agentData || agentSpec || null,
        { agentId, agentDescription, agentType, requirements }
      );

      if (inspectedFiles.length > 0) {
        console.log(`[scenarioController.generateScenarios] Grounding Gemini with ${inspectedFiles.length} workspace file(s) & ${effectiveManifest?.detectedEndpoints?.length || 0} endpoint(s) & ${effectiveManifest?.detectedModels?.length || 0} model(s).`);
      }

      const resolvedAgentId = agentId || effectiveAgentDoc?._id?.toString() || effectiveAgentData.name;
      const existingScenarios = await TestScenario.find(
        { agentId: resolvedAgentId, isArchived: { $ne: true } },
        'title userInput category targetFeature expectedBehavior preconditions sourceReference'
      )
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      const previousTitles = existingScenarios.map(d => d.title).filter(Boolean);

      const generationBatchId = (typeof req.body?.generationBatchId === 'string' && req.body.generationBatchId.trim())
        ? req.body.generationBatchId.trim()
        : `BATCH-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const generatedAt = new Date();

      const requestedCount = Number(numberOfScenarios ?? count ?? 10) || 10;
      const preserveExistingBatch = Boolean(req.body?.preserveExistingBatch);
      const batchExistingDocs = preserveExistingBatch
        ? await TestScenario.find({ generationBatchId, isArchived: { $ne: true } }).lean()
        : [];
      const deficitCount = preserveExistingBatch
        ? Math.max(0, requestedCount - batchExistingDocs.length)
        : requestedCount;

      const result = deficitCount === 0
        ? { scenarios: [], requestedCount, metadata: { requested: requestedCount, generated: 0, validated: 0, remaining: 0 } }
        : await defaultGeminiService.generateScenarios({
        agentId: resolvedAgentId,
        generationBatchId,
        workspaceDir: effectiveAgentDoc?.workspaceDir || effectiveAgentData?.workspaceDir || null,
        agentDescription: effectiveCrux?.projectPurpose || effectiveAgentData.description,
        agentType: effectiveAgentData.domain || agentType,
        targetCategorySlots: req.body?.targetCategorySlots || null,
        requirements: cleanedRequirements,
        numberOfScenarios: deficitCount,
        initialIds: batchExistingDocs.map(d => d.scenarioId),
        initialSemanticKeys: batchExistingDocs.map(d => d.relevanceValidation?.semanticFingerprint).filter(Boolean),
        agentData: effectiveAgentData,
        agentManifest: effectiveManifest,
        generationConfig,
        crux: effectiveCrux,
        codeContext,
        previousTitles,
        existingScenarios,
        categories: categories || null,
      });

      const effectiveRepoTag = (req.body.repoTag || req.body.repoUrl || effectiveAgentDoc?.fullName || effectiveAgentData.repoUrl || effectiveAgentData.name || 'default-repo').trim();
      const effectiveRepoUrl = (req.body.repoUrl || effectiveAgentDoc?.repoUrl || effectiveAgentData.repoUrl || '').trim();
      const effectiveCommit = effectiveAgentDoc?.commitHash || '';

      // Persist all generated scenarios to MongoDB Atlas with globally unique internal IDs
      // and deterministic sequential display IDs (TC1, TC2, ..., TCN)
      const batchShort = generationBatchId.replace(/^BATCH-/i, '').replace(/[^A-Z0-9-]/gi, '').slice(0, 14);
      const maxExistingSeq = batchExistingDocs.reduce((mx, d) => Math.max(mx, Number(d.sequenceNumber) || 0), 0);
      const startSeq = preserveExistingBatch && batchExistingDocs.length > 0
        ? Math.max(maxExistingSeq, batchExistingDocs.length) + 1
        : 1;
      if (!preserveExistingBatch && result.scenarios.length > 0) {
        const archiveFilter = {
          agentId: { $in: [resolvedAgentId, effectiveAgentData.name].filter(Boolean) },
          isArchived: { $ne: true },
          generationBatchId: { $ne: generationBatchId },
        };
        if (req.user?.userId) {
          archiveFilter.$or = [{ userId: req.user.userId }, { userId: null }, { userId: { $exists: false } }];
        }
        await TestScenario.updateMany(archiveFilter, {
          $set: {
            isArchived: true,
            archivedAt: new Date(),
            archiveReason: `Superseded by batch ${generationBatchId}`,
          },
        });
      }

      const savedDocs = [];
      for (let i = 0; i < result.scenarios.length; i++) {
        const s = result.scenarios[i];
        const seqNum = startSeq + i;
        const displayId = `TC${seqNum}`;
        const internalScenarioId = `SCN-${batchShort}-${String(seqNum).padStart(3, '0')}`;
        const scenarioDoc = await TestScenario.findOneAndUpdate(
          { scenarioId: internalScenarioId },
          {
            scenarioId: internalScenarioId,
            displayId,
            sequenceNumber: seqNum,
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
            repositoryDomain: s.repositoryDomain || effectiveCrux?.domain || effectiveAgentData.domain || '',
            targetFeature: s.targetFeature || '',
            sourceReference: s.sourceReference || null,
            relevanceValidation: s.relevanceValidation || null,
            prerequisitePlan: Array.isArray(s.prerequisitePlan) ? s.prerequisitePlan : [],
            runtimeBindings: s.runtimeBindings || {},
            requiredRole: s.requiredRole || '',
            expectedStatuses: Array.isArray(s.expectedStatuses) ? s.expectedStatuses : [],
            expectedDbOutcome: s.expectedDbOutcome || '',
            scenarioVersion: Number(s.scenarioVersion) || 1,
            generationBatchId,
            generatedAt,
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
          displayId: scenarioDoc.displayId || displayId,
          sequenceNumber: scenarioDoc.sequenceNumber || seqNum,
          title: scenarioDoc.title,
          objective: scenarioDoc.objective,
          description: scenarioDoc.description,
          repositoryDomain: scenarioDoc.repositoryDomain || '',
          targetFeature: scenarioDoc.targetFeature || '',
          sourceReference: scenarioDoc.sourceReference || null,
          relevanceValidation: scenarioDoc.relevanceValidation || null,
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
          generationBatchId: scenarioDoc.generationBatchId || generationBatchId,
          generatedAt: scenarioDoc.generatedAt || generatedAt,
          scenarioVersion: scenarioDoc.scenarioVersion || 1,
          tags: scenarioDoc.tags || [],
          createdAt: scenarioDoc.createdAt,
        });
      }

      invalidateScenarioCache();
      const totalBatchScenarios = preserveExistingBatch
        ? await TestScenario.find({ generationBatchId, isArchived: { $ne: true } }).lean()
        : savedDocs;
      const savedCount = totalBatchScenarios.length;
      const remainingCount = Math.max(0, requestedCount - savedCount);
      return res.status(200).json({
        scenarios: savedDocs,
        generationBatchId,
        generatedAt: generatedAt.toISOString(),
        savedScenarioIds: totalBatchScenarios.map(d => d.scenarioId),
        total: savedCount,
        requestedCount,
        savedCount,
        acceptedCount: savedCount,
        remainingCount,
        rawGenerated: result.metadata?.generated ?? 0,
        rejectedCount: result.metadata?.rejectedCount ?? 0,
        duplicateCount: result.metadata?.deduplicatedSemanticCount ?? 0,
        shortfallReason: remainingCount > 0 ? (result.metadata?.shortfallReason || `${remainingCount} scenario(s) still remaining.`) : null,
        normal: result.normal ?? savedDocs.filter(s => String(s.category).toLowerCase().includes('normal') || String(s.category).toLowerCase().includes('regression')).length,
        edge_cases: result.edge_cases ?? savedDocs.filter(s => String(s.category).toLowerCase().includes('edge') || String(s.category).toLowerCase().includes('input') || String(s.category).toLowerCase().includes('argument') || String(s.category).toLowerCase().includes('contradict') || String(s.category).toLowerCase().includes('overconfid')).length,
        failure_cases: result.failure_cases ?? savedDocs.filter(s => String(s.category).toLowerCase().includes('fail') || String(s.category).toLowerCase().includes('timeout') || String(s.category).toLowerCase().includes('loop') || String(s.category).toLowerCase().includes('unexpected')).length,
        adversarial: result.adversarial ?? savedDocs.filter(s => String(s.category).toLowerCase().includes('adversar') || String(s.category).toLowerCase().includes('inject') || String(s.category).toLowerCase().includes('unauthor') || String(s.category).toLowerCase().includes('permission') || String(s.category).toLowerCase().includes('hallucin') || String(s.category).toLowerCase().includes('drift')).length,
        metadata: {
          ...(result.metadata || {}),
          requested: requestedCount,
          saved: savedCount,
        },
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
      const { includeArchived, repoTag, agentId, category, riskLevel, status, search, generationBatchId, allBatches } = req.query || {};
      const cacheKey = JSON.stringify({ includeArchived, repoTag, agentId, category, riskLevel, status, search, generationBatchId, allBatches, userId: req.user?.userId });
      const cached = scenarioQueryCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return res.json({ scenarios: cached.scenarios, activeBatchId: cached.activeBatchId || null, cached: true });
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

      let resolvedActiveBatchId = generationBatchId || null;
      if (includeArchived !== 'true' && allBatches !== 'true') {
        if (generationBatchId) {
          filter.generationBatchId = generationBatchId;
        } else if (agentId && agentId !== 'All') {
          const latestBatch = await TestScenario.findOne({
            ...filter,
            generationBatchId: { $exists: true, $ne: null },
          }).sort({ generatedAt: -1, createdAt: -1 }).select('generationBatchId').lean();
          if (latestBatch?.generationBatchId) {
            resolvedActiveBatchId = latestBatch.generationBatchId;
            filter.generationBatchId = resolvedActiveBatchId;
          }
        }
      }

      const docs = await TestScenario.find(filter).sort({ createdAt: -1, sequenceNumber: 1 }).lean();
      docs.sort((a, b) => {
        if (a.generationBatchId && b.generationBatchId && a.generationBatchId === b.generationBatchId) {
          return (Number(a.sequenceNumber) || 999999) - (Number(b.sequenceNumber) || 999999);
        }
        return 0;
      });

      const formatted = docs.map(d => ({
        id: d.scenarioId || d._id.toString(),
        scenarioId: d.scenarioId,
        displayId: d.displayId || d.scenarioId || d._id.toString(),
        sequenceNumber: Number(d.sequenceNumber) || 0,
        title: d.title,
        objective: d.objective || d.title,
        description: d.description || d.userInput,
        repositoryDomain: d.repositoryDomain || '',
        targetFeature: d.targetFeature || '',
        sourceReference: d.sourceReference || null,
        relevanceValidation: d.relevanceValidation || null,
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
        expectedStatuses: Array.isArray(d.expectedStatuses) ? d.expectedStatuses : [],
        expectedDbOutcome: d.expectedDbOutcome || '',
        prerequisitePlan: Array.isArray(d.prerequisitePlan) ? d.prerequisitePlan : [],
        runtimeBindings: d.runtimeBindings || {},
        requiredRole: d.requiredRole || '',
        generationBatchId: d.generationBatchId || null,
        generatedAt: d.generatedAt || null,
        scenarioVersion: Number(d.scenarioVersion) || 1,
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

      scenarioQueryCache.set(cacheKey, { scenarios: formatted, activeBatchId: resolvedActiveBatchId, expiresAt: Date.now() + 5000 });
      return res.json({ scenarios: formatted, activeBatchId: resolvedActiveBatchId });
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

      const updateFilter = req.user?.userId
        ? { scenarioId, $or: [{ userId: req.user.userId }, { userId: null }, { userId: { $exists: false } }] }
        : { scenarioId };
      const updated = await TestScenario.findOneAndUpdate(
        updateFilter,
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
   * DELETE /api/scenarios
   * Permanently deletes all active scenarios (scoped by agentId/repoTag if provided) from MongoDB Atlas
   */
  async deleteAllScenarios(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { agentId, repoTag, includeArchived } = { ...(req.query || {}), ...(req.body || {}) };
      const query = {};

      if (includeArchived !== 'true' && includeArchived !== true) {
        query.isArchived = { $ne: true };
      }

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
      } else if (repoTag && repoTag !== 'All') {
        query.repoTag = repoTag;
      }

      const hardDelete = req.query?.hard === 'true' || req.body?.hard === true;
      if (hardDelete) {
        const result = await TestScenario.deleteMany(query);
        console.log(`[scenarioController.deleteAllScenarios] Hard-deleted ${result.deletedCount} scenario(s) from MongoDB`);
        invalidateScenarioCache();
        return res.json({ success: true, deletedCount: result.deletedCount, archived: false });
      }
      // Preserve historical batches & regression definitions: archive instead of hard-deleting!
      const result = await TestScenario.updateMany(query, {
        $set: {
          isArchived: true,
          archivedAt: new Date(),
          archiveSessionId: `ARCH-${Date.now().toString(36).toUpperCase()}`,
        },
      });
      console.log(`[scenarioController.deleteAllScenarios] Archived ${result.modifiedCount} scenario(s) (preserved for history/regression)`);
      invalidateScenarioCache();
      return res.json({ success: true, deletedCount: result.modifiedCount, archivedCount: result.modifiedCount, archived: true });
    } catch (err) {
      console.error('[scenarioController.deleteAllScenarios] Error:', err);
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

      const {
        effectiveManifest,
        effectiveCrux,
        effectiveAgentData,
        codeContext,
      } = await resolveRepoGenerationContext(agentDoc, null, { agentId: existing.agentId });

      const result = await defaultGeminiService.generateScenarios({
        agentId: existing.agentId,
        requirements: `Regenerate scenario ${scenarioId} (${existing.title}) focusing on category ${existing.category}. Objective: ${existing.objective || existing.title}`,
        numberOfScenarios: 1,
        agentData: effectiveAgentData,
        agentManifest: effectiveManifest,
        crux: effectiveCrux,
        codeContext,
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
