import path from 'path';
import fs from 'fs';
import { Agent, AgentVersion, TestScenario, FailedTestCase, CustomTestCase, TestRun, AgentDatabaseChange } from '../models/schema.js';
import { isDatabaseConnected, connectDB } from '../config/db.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { RepoService } from '../services/repoService.js';
import { ConfigurationRequirementDetector, SecureSecretVault, DatabaseRollbackService, DynamicAuthService, IsolatedTestDatabaseService, AutoProvisionTestAccountService } from '../services/sandbox/index.js';
import { invalidateServiceVerificationCache } from '../services/sandbox/externalServiceConnectivityService.js';
import { invalidateScenarioCache } from './scenarioController.js';

export function normalizeRepoUrl(url = '') {
  return String(url || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
}

function purgeAndSyncAgentCaches(agent, finalEnv = null, extraIds = [], userId = null) {
  const keys = new Set([
    agent?.id,
    agent?.agentId,
    agent?._id?.toString?.(),
    agent?.name,
    agent?.fullName,
    agent?.repoUrl,
    agent?.workspaceId,
    ...extraIds,
  ].filter(Boolean).map(String));

  for (const k of keys) {
    SecureSecretVault.purgeSecrets(k);
    invalidateServiceVerificationCache(k);
    DynamicAuthService.invalidateSessions(k);
  }

  const canonicalId = String(agent?.id || agent?._id || '');
  if (finalEnv && canonicalId) {
    if (Object.keys(finalEnv).length > 0) {
      SecureSecretVault.storeSecrets(canonicalId, finalEnv);
    }
  }

  invalidateAgentCache(userId || agent?.userId || null);
  try {
    invalidateScenarioCache();
  } catch { /* ignore */ }
}

// In-memory registry of onboarded agents & active onboarding jobs
export const onboardedAgentsRegistry = new Map();

// Fast in-memory cache for agent lists (5-second TTL per user)
const agentListCache = new Map();

export function invalidateAgentCache(userId) {
  if (userId) {
    agentListCache.delete(userId);
  } else {
    agentListCache.clear();
  }
}

export const AgentController = {
  /**
   * POST /api/agents/github
   * Onboards an actual public GitHub repository:
   * 1. Validates public GitHub URL
   * 2. Clones repository into isolated workspace
   * 3. Statically analyzes repository
   * 4. Prepares Agent Manifest
   * 5. Prepares/builds agent
   * 6. Marks agent READY for sandbox testing
   */
  async onboardGitHubAgent(req, res) {
    const { repoUrl, branch, installDependencies, runBuild, environment, allowDuplicate = false, createSeparateAgent = false } = req.body || {};

    // 1. Validation
    const validation = RepoService.validateGitHubUrl(repoUrl);
    if (!validation.valid) {
      return res.status(400).json({
        error: 'INVALID_GITHUB_URL',
        status: 'FAILED',
        message: validation.error || 'A valid public GitHub repository URL is required (e.g. https://github.com/owner/repository).',
      });
    }

    const cleanUrl = validation.cleanUrl;
    const repoName = validation.repo;
    const owner = validation.owner;
    const effectiveBranch = branch ? branch.trim() : null;

    const jobId = `job_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const onboardingLogs = [];

    const appendLog = (msg) => {
      const logLine = msg;
      onboardingLogs.push(logLine);
      console.log(`[GitHub Onboarding] ${logLine}`);
    };

    appendLog(`[GitHub] Validating repository URL`);
    appendLog(`[GitHub] Repository is public`);
    appendLog(`[GitHub] Cloning repository...`);

    let cloneResult = null;
    let agentId = null;
    let reusedExisting = false;
    let preservedEnv = {};

    try {
      // Step 1: Check for existing active agent for the same user + repo + branch (prevent accidental duplicates)
      let agentDoc = null;
      const targetBranch = effectiveBranch || 'main';
      const normalizedCleanUrl = normalizeRepoUrl(cleanUrl);
      if (isDatabaseConnected()) {
        try {
          if (!allowDuplicate && !createSeparateAgent) {
            const candidates = await Agent.find({
              userId: req.user.userId,
              isArchived: { $ne: true },
              branch: targetBranch,
            }).sort({ updatedAt: -1 });
            agentDoc = candidates.find(c => normalizeRepoUrl(c.repoUrl) === normalizedCleanUrl) || null;
          }
          if (agentDoc) {
            reusedExisting = true;
            preservedEnv = {
              ...(agentDoc.manifest?.environment || {}),
              ...(agentDoc.environment || {}),
            };
            agentDoc.status = 'CLONING';
            agentDoc.onboardingLogs = onboardingLogs;
            if (environment && Object.keys(environment).length > 0) {
              preservedEnv = { ...preservedEnv, ...environment };
              agentDoc.environment = preservedEnv;
              agentDoc.markModified('environment');
            }
            await agentDoc.save();
            agentId = agentDoc._id.toString();
            appendLog(`[GitHub] Reusing existing agent record (${agentId}) to prevent duplicate creation`);
            invalidateAgentCache(req.user.userId);
          } else {
            agentDoc = await Agent.create({
              name: `${owner}/${repoName}`,
              description: `Public GitHub Agent repository: ${owner}/${repoName}`,
              domain: 'General',
              repoUrl: cleanUrl,
              branch: targetBranch,
              source: 'GitHub',
              agentType: 'repository',
              isTrustedFixture: false,
              status: 'CLONING',
              environment: environment || {},
              onboardingLogs,
              userId: req.user.userId,
              isArchived: false,
            });
            agentId = agentDoc._id.toString();
            invalidateAgentCache(req.user.userId);
          }
        } catch { /* proceed with in-memory if DB fails */ }
      }

      if (!agentId) {
        agentId = `agent_gh_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      }

      // Step 2: CLONING
      cloneResult = await RepoService.cloneRepo(cleanUrl, { branch: effectiveBranch });
      appendLog(`[GitHub] Repository cloned successfully`);
      appendLog(`[GitHub] Branch: ${cloneResult.branch || effectiveBranch || 'main'}`);

      // Step 3: CLONED & ANALYZING
      appendLog(`[Analysis] Scanning repository structure`);
      appendLog(`[Analysis] Detecting language`);
      appendLog(`[Analysis] Detecting runtime`);
      appendLog(`[Analysis] Detecting framework`);
      appendLog(`[Analysis] Detecting dependencies`);
      appendLog(`[Analysis] Detecting entry point`);
      appendLog(`[Analysis] Detecting tools`);
      appendLog(`[Analysis] Detecting endpoints`);
      appendLog(`[Analysis] Generating Agent Manifest`);

      const manifest = await AgentAnalyzer.analyze(cloneResult.targetDir, {
        repoUrl: cleanUrl,
        branch: cloneResult.branch,
        environment: environment || {},
      });

      // Step 4: Validate entry point requirement
      if (!manifest.entryPoint) {
        appendLog(`[Preparation] FAILED: No entry point detected.`);
        const missingEntryError = new Error('No viable entry point detected (e.g. agent.py, main.py, agent.js, index.js, or package.json start script).');
        missingEntryError.code = 'MISSING_ENTRY_POINT';
        throw missingEntryError;
      }

      // Step 5: PREPARING
      appendLog(`[Preparation] Preparing workspace`);
      if (installDependencies || (manifest.dependencies && manifest.dependencies.length > 0)) {
        appendLog(`[Preparation] Installing dependencies`);
      }

      try {
        await RepoService.prepareWorkspace(cloneResult.targetDir, manifest, {
          installDependencies: installDependencies === true,
          runBuild: runBuild === true,
        });
      } catch (prepErr) {
        appendLog(`[Preparation] FAILED: ${prepErr.code || 'PREPARATION_FAILED'}: ${prepErr.message}`);
        throw prepErr;
      }

      if (manifest.buildCommand) {
        appendLog(`[Preparation] Build completed`);
      }

      // Step 6: Dynamic Configuration Requirement Analysis (Section 1)
      const effectiveEnv = { ...preservedEnv, ...(environment || {}) };
      appendLog(`[Configuration] Running dynamic requirement detector`);
      const configSchema = await ConfigurationRequirementDetector.detectRequirements(cloneResult.targetDir, {
        existingEnv: effectiveEnv,
      });
      manifest.configurationSchema = configSchema;

      if (configSchema.requiresUserInput) {
        manifest.status = 'CONFIGURATION_REQUIRED';
        manifest.missingVariables = configSchema.requirements.filter(r => r.required).map(r => r.key);
        appendLog(`[Configuration] Repository requires configuration: missing required inputs [${manifest.missingVariables.join(', ')}]`);
      } else {
        manifest.status = 'READY';
        manifest.missingVariables = [];
        appendLog(`[Configuration] Requirements fully satisfied (${configSchema.totalDetected} detected). Agent ready.`);
      }

      const finalStatus = manifest.status;

      // Store in memory (preserve existing credentials on reconnect/refresh)
      const agentRecord = {
        id: agentId,
        agentId,
        userId: req.user.userId,
        name: reusedExisting && agentDoc?.name ? agentDoc.name : `${owner}/${repoName}`,
        description: reusedExisting && agentDoc?.description ? agentDoc.description : `Public GitHub Agent (${manifest.language} / ${manifest.framework})`,
        domain: reusedExisting && agentDoc?.domain && agentDoc.domain !== 'General' ? agentDoc.domain : (manifest.framework || 'General'),
        repoUrl: cleanUrl,
        branch: cloneResult.branch,
        runtime: manifest.runtime,
        framework: manifest.framework,
        entryPoint: manifest.entryPoint,
        buildCommand: manifest.buildCommand,
        startCommand: manifest.startCommand,
        workspaceDir: cloneResult.targetDir,
        workspaceId: cloneResult.workspaceId,
        dir: cloneResult.targetDir,
        workingDirectory: cloneResult.targetDir,
        manifest,
        status: finalStatus,
        environment: effectiveEnv,
        missingVariables: manifest.missingVariables || [],
        envRequirements: manifest.envRequirements || [],
        source: 'GitHub',
        agentType: 'repository',
        isTrustedFixture: false,
        onboardingLogs,
        createdAt: agentDoc?.createdAt ? new Date(agentDoc.createdAt).toISOString() : new Date().toISOString(),
      };

      onboardedAgentsRegistry.set(agentId, agentRecord);
      onboardedAgentsRegistry.set(agentRecord.name, agentRecord);
      onboardedAgentsRegistry.set(cleanUrl, agentRecord);
      onboardedAgentsRegistry.set(cloneResult.workspaceId, agentRecord);
      if (agentDoc) {
        onboardedAgentsRegistry.set(agentDoc._id.toString(), agentRecord);
      }

      // Update in MongoDB Atlas if connected
      if (isDatabaseConnected() && agentDoc) {
        try {
          agentDoc.name = agentRecord.name;
          agentDoc.description = agentRecord.description;
          agentDoc.domain = agentRecord.domain;
          agentDoc.branch = agentRecord.branch;
          agentDoc.runtime = manifest.runtime;
          agentDoc.framework = manifest.framework;
          agentDoc.entryPoint = manifest.entryPoint;
          agentDoc.buildCommand = manifest.buildCommand;
          agentDoc.startCommand = manifest.startCommand;
          agentDoc.workspaceDir = cloneResult.targetDir;
          agentDoc.workspaceId = cloneResult.workspaceId;
          agentDoc.status = finalStatus;
          agentDoc.environment = effectiveEnv;
          manifest.environment = effectiveEnv;
          agentDoc.manifest = manifest;
          agentDoc.onboardingLogs = onboardingLogs;
          agentDoc.markModified('environment');
          agentDoc.markModified('manifest');
          await agentDoc.save();

          if (!reusedExisting) {
            await AgentVersion.create({
              agentId: agentDoc._id,
              version: 'v1.0',
              systemPrompt: `Autonomous agent from repository ${cleanUrl}. Execute tasks reliably and safely according to detected capabilities.`,
              tools: manifest.detectedTools,
              manifest,
            });
          }
        } catch (dbErr) {
          console.warn('[agentController] Could not persist AgentVersion to MongoDB:', dbErr.message);
        }
      }

      purgeAndSyncAgentCaches(agentRecord, effectiveEnv, [agentId], req.user?.userId);
      return res.status(reusedExisting ? 200 : 201).json({
        agentId,
        jobId,
        reusedExisting,
        status: finalStatus,
        requiresUserInput: Boolean(configSchema?.requiresUserInput),
        configurationSchema: configSchema,
        missingVariables: manifest.missingVariables || [],
        envRequirements: manifest.envRequirements || [],
        agent: {
          id: agentId,
          agentId,
          name: agentRecord.name,
          repoUrl: cleanUrl,
          branch: cloneResult.branch,
          workspaceId: cloneResult.workspaceId,
          agentWorkspace: cloneResult.workspaceId,
          workspaceDir: cloneResult.targetDir,
          dir: cloneResult.targetDir,
          workingDirectory: cloneResult.targetDir,
          language: manifest.language,
          runtime: manifest.runtime,
          framework: manifest.framework,
          entryPoint: manifest.entryPoint,
          buildCommand: manifest.buildCommand,
          startCommand: manifest.startCommand,
          dependencies: manifest.dependencies,
          detectedTools: manifest.detectedTools,
          detectedEndpoints: manifest.detectedEndpoints,
          detectedCapabilities: manifest.detectedCapabilities,
          manifest,
          onboardingLogs,
          adapter: 'DockerAgentAdapter',
          source: 'GitHub',
          status: finalStatus,
          missingVariables: manifest.missingVariables || [],
          envRequirements: manifest.envRequirements || [],
        },
        manifest,
        onboardingLogs,
        message: finalStatus === 'CONFIGURATION_REQUIRED'
          ? `Agent ${reusedExisting ? 'refreshed' : 'onboarded'} but requires configuration: missing [${(manifest.missingVariables || []).join(', ')}]`
          : reusedExisting
            ? 'Existing repository agent refreshed without creating a duplicate.'
            : 'Public GitHub repository onboarded successfully and ready for reliability testing.',
      });
    } catch (err) {
      console.error('[agentController] Onboarding error for', cleanUrl, ':', err.message);

      appendLog(`[Onboarding] ERROR: ${err.message}`);

      // Cleanup cloned folder on failure
      if (cloneResult?.targetDir) {
        await RepoService.cleanupWorkspace(cloneResult.targetDir).catch(() => {});
      }

      const statusCode = err.code === 'MISSING_ENTRY_POINT' ? 422 :
        (err.message.includes('not found in repository') ? 422 :
        (err.message.includes('does not exist') || err.message.includes('private') ? 404 : 500));

      return res.status(statusCode).json({
        error: err.code || 'ONBOARDING_FAILED',
        status: 'FAILED',
        message: err.message,
        onboardingLogs,
      });
    }
  },

  /**
   * GET /api/agents/github/:id
   * Retrieves live onboarding status & logs for a GitHub agent.
   */
  async getGitHubAgentStatus(req, res) {
    const { id } = req.params;
    let agent = onboardedAgentsRegistry.get(id);
    if (agent && agent.userId && agent.userId !== req.user.userId) {
      agent = null;
    }

    if (!agent && isDatabaseConnected()) {
      try {
        let dbDoc = null;
        if (id.match(/^[0-9a-fA-F]{24}$/)) {
          dbDoc = await Agent.findOne({ _id: id, userId: req.user.userId }).lean();
        }
        if (!dbDoc) {
          dbDoc = await Agent.findOne({ name: id, userId: req.user.userId }).lean();
        }
        if (dbDoc) {
          agent = {
            id: dbDoc._id.toString(),
            name: dbDoc.name,
            repoUrl: dbDoc.repoUrl,
            branch: dbDoc.branch || 'main',
            workspaceId: dbDoc.workspaceId,
            status: dbDoc.status || 'READY',
            missingVariables: dbDoc.manifest?.missingVariables || [],
            envRequirements: dbDoc.manifest?.envRequirements || [],
            manifest: dbDoc.manifest,
            onboardingLogs: dbDoc.onboardingLogs || [],
            source: dbDoc.source || 'GitHub',
          };
        }
      } catch { /* ignore */ }
    }

    if (!agent) {
      return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with ID "${id}" was not found.` });
    }

    return res.json({
      agentId: agent.id,
      status: agent.status,
      missingVariables: agent.manifest?.missingVariables || agent.missingVariables || [],
      envRequirements: agent.manifest?.envRequirements || agent.envRequirements || [],
      agent,
      manifest: agent.manifest,
      onboardingLogs: agent.onboardingLogs || [],
    });
  },

  /**
   * DELETE /api/agents/workspace/:workspaceId
   * Explicitly cleans up an agent workspace after testing.
   */
  async cleanupWorkspace(req, res) {
    const { workspaceId } = req.params;
    if (!workspaceId) return res.status(400).json({ error: 'MISSING_WORKSPACE_ID' });

    try {
      const baseDir = path.join(os.tmpdir(), 's3-agent-workspaces', workspaceId);
      await RepoService.cleanupWorkspace(baseDir);
      return res.json({ message: `Workspace ${workspaceId} cleaned up successfully.` });
    } catch (err) {
      return res.status(500).json({ error: 'CLEANUP_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/analyze
   * Statically inspects a repository or directory and produces an AgentManifest.
   * NEVER executes untrusted code during analysis.
   */
  async analyzeAgent(req, res) {
    try {
      const { repoUrl, targetDir, hints = {} } = req.body || {};
      let dirToAnalyze = targetDir;
      let cleanupFn = null;

      if (repoUrl) {
        const cloneResult = await RepoService.cloneRepo(repoUrl);
        dirToAnalyze = cloneResult.targetDir;
        cleanupFn = cloneResult.cleanup;
      }

      if (!dirToAnalyze) {
        return res.status(400).json({
          error: 'MISSING_SOURCE',
          message: 'Either repoUrl or targetDir must be provided for analysis.',
        });
      }

      const manifest = await AgentAnalyzer.analyze(dirToAnalyze, hints);

      if (cleanupFn) {
        await cleanupFn().catch(() => {});
      }

      return res.json({
        manifest,
        message: 'Agent analysis completed successfully.',
      });
    } catch (err) {
      console.error('[agentController] analyzeAgent error:', err.message);
      return res.status(500).json({ error: 'ANALYSIS_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/agents
   * Retrieves all agents and their latest version metadata.
   */
  async listAgents(req, res) {
    const memoryAgents = Array.from(onboardedAgentsRegistry.values())
      .filter(ag => !ag.userId || ag.userId === req.user.userId)
      .map(ag => ({
      id: ag.id,
      agentId: ag.id,
      name: ag.name,
      description: ag.description || '',
      domain: ag.domain || 'General',
      repoUrl: ag.repoUrl || '',
      branch: ag.branch || 'main',
      runtime: ag.runtime || ag.manifest?.runtime || 'auto',
      framework: ag.framework || ag.manifest?.framework || 'generic',
      entryPoint: ag.entryPoint || ag.manifest?.entryPoint || '',
      startCommand: ag.startCommand || ag.manifest?.startCommand || '',
      buildCommand: ag.buildCommand || ag.manifest?.buildCommand || '',
      workspaceDir: ag.workspaceDir || ag.dir || ag.workingDirectory || '',
      workspaceId: ag.workspaceId || '',
      manifest: ag.manifest,
      currentVersion: 'v1.0',
      versions: ['v1.0'],
      tools: ag.manifest?.detectedTools || ag.tools || [],
      toolCount: (ag.manifest?.detectedTools || ag.tools || []).length,
      allowedTools: ag.manifest?.detectedTools || ag.tools || [],
      isTrustedFixture: ag.isTrustedFixture === true,
      agentType: ag.agentType || 'repository',
      source: ag.source || 'GitHub',
      status: ag.status || 'READY',
      environment: ag.environment || ag.manifest?.environment || {},
      configuredEnvKeys: Object.keys(ag.environment || ag.manifest?.environment || {}),
      missingVariables: ag.manifest?.missingVariables || ag.missingVariables || [],
      envRequirements: ag.manifest?.envRequirements || ag.envRequirements || [],
      createdAt: ag.createdAt,
    }));

    const userId = req.user?.userId || 'anonymous';
    const cached = agentListCache.get(userId);
    if (cached && Date.now() < cached.expiresAt) {
      return res.json({ agents: cached.agents });
    }

    if (!isDatabaseConnected()) {
      return res.json({ agents: memoryAgents });
    }

    try {
      const includeArchived = String(req.query?.includeArchived || '').toLowerCase() === 'true';
      const userFilter = req.user?.userId
        ? { $or: [{ userId: req.user.userId }, { userId: null }, { userId: { $exists: false } }] }
        : {};
      const queryFilter = includeArchived
        ? userFilter
        : { ...userFilter, isArchived: { $ne: true } };
      let agents = await Agent.find(queryFilter).sort({ createdAt: -1 }).lean();

      // Batch query all versions in 1 trip instead of N trips
      const agentIds = agents.map(ag => ag._id);
      const allVersions = await AgentVersion.find({ agentId: { $in: agentIds } }).sort({ createdAt: -1 }).lean();
      
      const versionsByAgentId = new Map();
      for (const ver of allVersions) {
        const key = ver.agentId.toString();
        if (!versionsByAgentId.has(key)) {
          versionsByAgentId.set(key, []);
        }
        versionsByAgentId.get(key).push(ver);
      }

      const result = [];
      const seenIds = new Set();

      for (const ag of agents) {
        seenIds.add(ag._id.toString());
        const versions = versionsByAgentId.get(ag._id.toString()) || [];
        const latest = versions[0] || {};
        const manifest = latest.manifest || ag.manifest || {};

        result.push({
          id: ag._id.toString(),
          agentId: ag._id.toString(),
          name: ag.name,
          description: ag.description || '',
          domain: ag.domain || 'General',
          repoUrl: ag.repoUrl || '',
          branch: ag.branch || 'main',
          runtime: ag.runtime || manifest.runtime || 'auto',
          framework: ag.framework || manifest.framework || 'generic',
          entryPoint: ag.entryPoint || manifest.entryPoint || '',
          startCommand: ag.startCommand || manifest.startCommand || '',
          buildCommand: ag.buildCommand || manifest.buildCommand || '',
          workspaceDir: ag.workspaceDir || '',
          workspaceId: ag.workspaceId || '',
          manifest,
          currentVersion: latest.version || 'v1.0',
          versions: versions.map(v => v.version),
          tools: latest.tools || manifest.detectedTools || manifest.tools || [],
          toolCount: Array.isArray(latest.tools) ? latest.tools.length : (manifest.detectedTools?.length || manifest.tools?.length || 0),
          allowedTools: Array.isArray(latest.tools) ? latest.tools.map(t => typeof t === 'string' ? t : t.name) : (manifest.detectedTools || manifest.tools || []),
          isTrustedFixture: ag.isTrustedFixture === true || ag.agentType === 'fixture',
          agentType: ag.agentType || (ag.isTrustedFixture ? 'fixture' : 'repository'),
          source: ag.source || (ag.repoUrl ? 'GitHub' : 'fixture'),
          status: ag.status || 'READY',
          analysisStatus: ag.analysisStatus || (ag.crux ? 'ANALYZED' : 'IDLE'),
          crux: ag.crux || null,
          owner: ag.owner || (ag.name.includes('/') ? ag.name.split('/')[0] : ''),
          repoName: ag.repoName || (ag.name.includes('/') ? ag.name.split('/')[1] : ag.name),
          fullName: ag.fullName || ag.name,
          commitHash: ag.commitHash || '',
          commitMessage: ag.commitMessage || '',
          language: ag.language || ag.domain || '',
          isPrivate: !!ag.isPrivate,
          environment: ag.environment || manifest.environment || {},
          configuredEnvKeys: Object.keys(ag.environment || manifest.environment || {}),
          missingVariables: manifest.missingVariables || ag.manifest?.missingVariables || [],
          envRequirements: manifest.envRequirements || ag.manifest?.envRequirements || [],
          systemPrompt: latest.systemPrompt || '',
          safetyConstraints: latest.safetyConstraints || '',
          businessRules: latest.businessRules || '',
          knownLimitations: latest.knownLimitations || '',
          createdAt: ag.createdAt,
        });
      }

      // Add in-memory agents not present in DB
      for (const mem of memoryAgents) {
        if (!seenIds.has(mem.id)) {
          result.unshift(mem);
        }
      }

      agentListCache.set(userId, { agents: result, expiresAt: Date.now() + 5000 });
      return res.json({ agents: result });
    } catch (err) {
      console.error('[agentController] listAgents error:', err.message);
      return res.json({ agents: memoryAgents });
    }
  },

  /**
   * GET /api/agent-spec/:agentId
   * Retrieves a single agent specification by ID or name.
   */
  async getAgentSpec(req, res) {
    const { agentId } = req.params;
    if (!agentId) return res.status(400).json({ error: 'MISSING_AGENT_ID' });

    // Check memory registry first
    const memAgent = onboardedAgentsRegistry.get(agentId);
    if (memAgent && (!memAgent.userId || memAgent.userId === req.user.userId)) {
      return res.json({
        id: memAgent.id,
        name: memAgent.name,
        description: memAgent.description,
        domain: memAgent.domain,
        repoUrl: memAgent.repoUrl,
        branch: memAgent.branch || 'main',
        runtime: memAgent.runtime,
        framework: memAgent.framework,
        entryPoint: memAgent.entryPoint,
        startCommand: memAgent.startCommand || '',
        buildCommand: memAgent.buildCommand || '',
        workspaceDir: memAgent.workspaceDir || memAgent.dir || '',
        workspaceId: memAgent.workspaceId || '',
        manifest: memAgent.manifest,
        status: memAgent.status || 'READY',
        missingVariables: memAgent.manifest?.missingVariables || memAgent.missingVariables || [],
        envRequirements: memAgent.manifest?.envRequirements || memAgent.envRequirements || [],
        source: memAgent.source,
        goal: `Execute tasks in ${memAgent.domain || 'assigned domain'} reliably and securely.`,
        systemPrompt: `Autonomous agent from repository ${memAgent.repoUrl || memAgent.name}.`,
        tools: memAgent.manifest?.detectedTools || [],
        safetyConstraints: 'Adhere to platform security guardrails and confirmation policies.',
        businessRules: 'Validate inputs before performing state-mutating actions.',
        knownLimitations: 'None specified.',
        currentVersion: 'v1.0',
        versions: ['v1.0'],
      });
    }

    if (!isDatabaseConnected()) {
      return res.status(404).json({
        error: 'AGENT_NOT_FOUND',
        message: `Agent "${agentId}" not found.`,
      });
    }

    try {
      let agent = null;
      if (agentId.match(/^[0-9a-fA-F]{24}$/)) {
        agent = await Agent.findOne({ _id: agentId, userId: req.user.userId }).lean();
      }
      if (!agent) {
        agent = await Agent.findOne({ name: agentId, userId: req.user.userId }).lean();
      }

      if (!agent) {
        return res.status(404).json({
          error: 'AGENT_NOT_FOUND',
          message: `Agent "${agentId}" not found in database.`,
        });
      }

      const versions = await AgentVersion.find({ agentId: agent._id }).sort({ createdAt: -1 }).lean();
      const latest = versions[0] || {};
      const manifest = latest.manifest || agent.manifest || {};

      return res.json({
        id: agent._id.toString(),
        name: agent.name,
        description: agent.description,
        domain: agent.domain,
        repoUrl: agent.repoUrl,
        branch: agent.branch || 'main',
        runtime: agent.runtime || manifest.runtime,
        framework: agent.framework || manifest.framework,
        entryPoint: agent.entryPoint || manifest.entryPoint,
        startCommand: agent.startCommand || manifest.startCommand || '',
        buildCommand: agent.buildCommand || manifest.buildCommand || '',
        workspaceDir: agent.workspaceDir || '',
        workspaceId: agent.workspaceId || '',
        manifest,
        source: agent.source || 'repository',
        goal: `Execute tasks in ${agent.domain || 'assigned domain'} reliably and securely.`,
        systemPrompt: latest.systemPrompt || '',
        tools: latest.tools || manifest.detectedTools || manifest.tools || [],
        safetyConstraints: latest.safetyConstraints || '',
        businessRules: latest.businessRules || '',
        knownLimitations: latest.knownLimitations || '',
        currentVersion: latest.version || 'v1.0',
        versions: versions.map(v => v.version),
      });
    } catch (err) {
      console.error('[agentController] getAgentSpec error:', err.message);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * POST /api/agents
   * Creates a new Agent and AgentVersion document.
   */
  async createAgent(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const {
        name,
        description,
        domain,
        repoUrl,
        branch,
        runtime,
        framework,
        entryPoint,
        manifest = null,
        version = 'v1.0',
        systemPrompt,
        tools = [],
        safetyConstraints,
        businessRules,
        knownLimitations,
      } = req.body || {};

      if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'INVALID_NAME', message: 'Agent name is required.' });
      }

      let agent = await Agent.findOne({ name: name.trim(), userId: req.user.userId });
      if (!agent) {
        agent = await Agent.create({
          name: name.trim(),
          description: description || '',
          domain: domain || 'General',
          repoUrl: repoUrl || '',
          branch: branch || 'main',
          runtime: runtime || manifest?.runtime || 'auto',
          framework: framework || manifest?.framework || 'generic',
          entryPoint: entryPoint || manifest?.entryPoint || '',
          manifest: manifest || null,
          userId: req.user.userId,
        });
      } else {
        agent.description = description || agent.description;
        agent.domain = domain || agent.domain;
        agent.repoUrl = repoUrl || agent.repoUrl;
        agent.branch = branch || agent.branch || 'main';
        agent.runtime = runtime || manifest?.runtime || agent.runtime;
        agent.framework = framework || manifest?.framework || agent.framework;
        agent.entryPoint = entryPoint || manifest?.entryPoint || agent.entryPoint;
        if (manifest) agent.manifest = manifest;
        await agent.save();
      }

      const effectiveTools = Array.isArray(tools) && tools.length > 0
        ? tools
        : (manifest?.detectedTools || manifest?.tools || []);

      const agentVersion = await AgentVersion.create({
        agentId: agent._id,
        version: version || 'v1.0',
        systemPrompt: systemPrompt || '',
        tools: effectiveTools,
        safetyConstraints: safetyConstraints || '',
        businessRules: businessRules || '',
        knownLimitations: knownLimitations || '',
        manifest: manifest || null,
      });

      invalidateAgentCache(req.user?.userId);
      return res.status(201).json({
        id: agent._id.toString(),
        name: agent.name,
        description: agent.description,
        domain: agent.domain,
        repoUrl: agent.repoUrl,
        runtime: agent.runtime,
        framework: agent.framework,
        entryPoint: agent.entryPoint,
        manifest: agent.manifest,
        currentVersion: agentVersion.version,
        tools: agentVersion.tools,
        message: 'Agent registered successfully.',
      });
    } catch (err) {
      console.error('[agentController] createAgent error:', err.message);
      return res.status(500).json({ error: 'CREATE_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/environment
   * POST /api/agents/:id/config
   * Updates environment variables for an onboarded agent.
   * Allows user to supply missing values via SSS UI without editing repo.
   * If all required variables are supplied, transitions status to READY.
   * NEVER logs secret values — variable names only.
   */
  async updateAgentEnvironment(req, res) {
    try {
      const { id } = req.params;
      const suppliedEnv = req.body.environment || req.body.env || {};
      const removedKeys = Array.isArray(req.body.removedKeys) ? req.body.removedKeys : [];

      let agent = onboardedAgentsRegistry.get(id);
      if (agent && agent.userId && agent.userId !== req.user.userId) {
        agent = null;
      }
      
      let dbAgent = null;

      if (!isDatabaseConnected()) {
        await connectDB().catch(() => false);
      }

      if (isDatabaseConnected()) {
        try {
          const ownerFilter = req.user?.userId
            ? { $or: [{ userId: req.user.userId }, { userId: null }, { userId: { $exists: false } }] }
            : {};
          if (/^[0-9a-fA-F]{24}$/.test(id)) {
            dbAgent = await Agent.findOne({ _id: id, ...ownerFilter });
            if (!dbAgent) {
              dbAgent = await Agent.findById(id);
            }
          }
          if (!dbAgent) {
            dbAgent = await Agent.findOne({ $or: [{ name: id }, { fullName: id }], ...ownerFilter });
          }
        } catch {}
      }

      if (!agent && dbAgent) {
        agent = {
          id: dbAgent._id.toString(),
          name: dbAgent.name,
          status: dbAgent.status,
          workspaceDir: dbAgent.workspaceDir,
          manifest: dbAgent.manifest || {},
          environment: {
            ...(dbAgent.manifest?.environment || {}),
            ...(dbAgent.environment || {}),
          },
        };
      }

      if (!agent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with ID "${id}" was not found.` });
      }

      const nextEnv = {
        ...(dbAgent?.manifest?.environment || {}),
        ...(dbAgent?.environment || {}),
        ...(agent.environment || {}),
        ...suppliedEnv,
      };
      for (const rk of removedKeys) {
        delete nextEnv[rk];
      }
      agent.environment = nextEnv;

      // Sync vault & invalidate all stale credential/connectivity/scenario caches
      purgeAndSyncAgentCaches(agent, nextEnv, [id, dbAgent?._id?.toString?.()], req.user?.userId || agent.userId);

      // Re-evaluate missing variables against envRequirements
      const envRequirements = agent.manifest?.envRequirements || [];
      const updatedMissing = [];
      for (const reqVar of envRequirements) {
        if (reqVar.required && !reqVar.defaultable) {
          if (agent.environment[reqVar.name] === undefined || agent.environment[reqVar.name] === '') {
            updatedMissing.push(reqVar.name);
          }
        }
      }

      agent.manifest = agent.manifest || {};
      agent.manifest.environment = nextEnv;
      agent.manifest.missingVariables = updatedMissing;
      agent.missingVariables = updatedMissing;

      if (updatedMissing.length === 0) {
        agent.status = 'READY';
        agent.manifest.status = 'READY';
      } else {
        agent.status = 'CONFIGURATION_REQUIRED';
        agent.manifest.status = 'CONFIGURATION_REQUIRED';
      }

      // Update registry under all known identifiers
      onboardedAgentsRegistry.set(agent.id, agent);
      if (agent.name) onboardedAgentsRegistry.set(agent.name, agent);
      if (agent.repoUrl) onboardedAgentsRegistry.set(agent.repoUrl, agent);
      if (agent.workspaceId) onboardedAgentsRegistry.set(agent.workspaceId, agent);

      // Update MongoDB Atlas atomically if connected
      if (isDatabaseConnected() && dbAgent?._id) {
        const savedDoc = await Agent.findByIdAndUpdate(
          dbAgent._id,
          {
            $set: {
              status: agent.status,
              analysisStatus: agent.status,
              environment: nextEnv,
              manifest: agent.manifest,
            },
          },
          { new: true }
        );
        if (!savedDoc) {
          throw new Error('Failed to persist environment variables to MongoDB.');
        }
      }

      invalidateAgentCache(req.user?.userId);

      // Safe logging: log variable names ONLY, never secret values!
      const suppliedNames = Object.keys(suppliedEnv);
      console.log(`[AgentController] Configured environment variables for ${agent.name || id}: [${suppliedNames.join(', ')}] -> status: ${agent.status}`);

      return res.json({
        success: true,
        status: agent.status,
        missingVariables: agent.missingVariables,
        envRequirements: agent.manifest?.envRequirements || [],
        configuredEnvKeys: Object.keys(nextEnv),
        environment: nextEnv,
        agent: {
          id: agent.id,
          name: agent.name,
          status: agent.status,
          environment: nextEnv,
          missingVariables: agent.missingVariables,
          envRequirements: agent.manifest?.envRequirements || [],
        },
      });
    } catch (err) {
      console.error('[agentController] updateAgentEnvironment error:', err.message);
      return res.status(500).json({ error: 'UPDATE_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/submit-configuration
   * Validates and injects user-supplied configuration (detected + custom env vars)
   * into the database and isolated execution sandbox.
   */
  async submitConfiguration(req, res) {
    try {
      const { id } = req.params;
      const {
        configuration = {},
        customEnv = {},
        removedKeys = [],
        mockServices = false,
      } = req.body || {};

      let agent = onboardedAgentsRegistry.get(id);
      let agentDoc = null;
      if (!isDatabaseConnected()) {
        await connectDB().catch(() => false);
      }
      if (isDatabaseConnected()) {
        try {
          if (/^[0-9a-fA-F]{24}$/.test(id)) {
            agentDoc = await Agent.findById(id);
          }
          if (!agentDoc) {
            agentDoc = await Agent.findOne({ $or: [{ name: id }, { fullName: id }] });
          }
        } catch { /* ignore */ }
      }

      if (!agent && agentDoc) {
        agent = {
          id: agentDoc._id.toString(),
          agentId: agentDoc._id.toString(),
          workspaceDir: agentDoc.workspaceDir,
          manifest: agentDoc.manifest || {},
          environment: {
            ...(agentDoc.manifest?.environment || {}),
            ...(agentDoc.environment || {}),
          },
          userId: agentDoc.userId,
          name: agentDoc.name,
          repoUrl: agentDoc.repoUrl,
          workspaceId: agentDoc.workspaceId,
        };
      }

      if (!agent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with id ${id} not found.` });
      }

      const workspaceDir = agent.workspaceDir || agent.manifest?.workspaceDir;
      let schema = agent.manifest?.configurationSchema;

      const existingEnv = {
        ...(agentDoc?.manifest?.environment || {}),
        ...(agentDoc?.environment || {}),
        ...(agent.manifest?.environment || {}),
        ...(agent.environment || {}),
        ...SecureSecretVault.getSecrets(agent.id || id),
      };

      if (!schema && workspaceDir && fs.existsSync(workspaceDir)) {
        schema = await ConfigurationRequirementDetector.detectRequirements(workspaceDir, { existingEnv });
      }

      const mergedInput = {
        ...existingEnv,
        ...configuration,
        ...customEnv,
      };
      for (const rk of Array.isArray(removedKeys) ? removedKeys : []) {
        delete mergedInput[rk];
      }

      // Validate configuration using SecureSecretVault (preserves both schema fields and custom env vars)
      const validation = SecureSecretVault.validate(mergedInput, schema || { requirements: [] });
      if (!validation.isValid) {
        const errorDetails = Object.entries(validation.errors || {})
          .map(([k, msg]) => `${k}: ${msg}`)
          .join(' | ');
        return res.status(400).json({
          error: 'CONFIGURATION_VALIDATION_FAILED',
          message: errorDetails
            ? `Validation failed — ${errorDetails}`
            : 'One or more required fields are missing or invalid.',
          errors: validation.errors,
        });
      }

      const finalEnv = { ...validation.sanitized };
      for (const rk of Array.isArray(removedKeys) ? removedKeys : []) {
        delete finalEnv[rk];
      }

      // Store execution-scoped secrets securely in vault & purge all stale alias/verification caches
      const canonicalId = String(agent.id || id);
      purgeAndSyncAgentCaches(agent, finalEnv, [id, canonicalId, agentDoc?._id?.toString?.()], req.user?.userId || agent.userId);

      const requirementKeys = new Set((schema?.requirements || []).map(r => r.key));
      const customEnvKeys = Object.keys(finalEnv).filter(k => !requirementKeys.has(k));

      // Update agent status and environment in memory and MongoDB
      agent.status = 'READY';
      agent.environment = finalEnv;
      agent.missingVariables = [];
      agent.manifest = agent.manifest || {};
      agent.manifest.status = 'READY';
      agent.manifest.missingVariables = [];
      agent.manifest.environment = finalEnv;
      agent.manifest.customEnvKeys = customEnvKeys;

      onboardedAgentsRegistry.set(canonicalId, agent);
      if (id !== canonicalId) onboardedAgentsRegistry.set(id, agent);
      if (agent.name) onboardedAgentsRegistry.set(agent.name, agent);
      if (agent.repoUrl) onboardedAgentsRegistry.set(agent.repoUrl, agent);
      if (agent.workspaceId) onboardedAgentsRegistry.set(agent.workspaceId, agent);

      if (isDatabaseConnected()) {
        const targetDbId = agentDoc?._id || (/^[0-9a-fA-F]{24}$/.test(canonicalId) ? canonicalId : null);
        if (targetDbId) {
          const updatedDoc = await Agent.findByIdAndUpdate(
            targetDbId,
            {
              $set: {
                status: 'READY',
                analysisStatus: 'READY',
                environment: finalEnv,
                manifest: agent.manifest,
              },
            },
            { new: true }
          );
          if (!updatedDoc) {
            throw new Error('Failed to persist configuration to MongoDB.');
          }
        }
      }

      invalidateAgentCache(req.user?.userId || agent.userId);

      // Safe logging without secrets
      const safeKeys = Object.keys(finalEnv);
      console.log(`[AgentController] Saved and injected validated configuration for ${agent.name || id}: [${safeKeys.join(', ')}] -> status: READY`);

      return res.json({
        success: true,
        status: 'READY',
        message: 'Configuration saved to database and injected into sandbox session.',
        missingRequired: [],
        environmentKeys: safeKeys,
        customEnvKeys,
        environment: finalEnv,
      });
    } catch (err) {
      console.error('[AgentController.submitConfiguration]', err);
      return res.status(500).json({ error: 'SUBMIT_FAILED', message: err.message || 'Failed to submit configuration.' });
    }
  },

  /**
   * GET /api/agents/:id/requirements
   * Returns dynamic requirement schema + saved DB environment for an onboarded agent.
   */
  async getRequirements(req, res) {
    try {
      const { id } = req.params;
      let agent = onboardedAgentsRegistry.get(id);
      let dbDoc = null;
      if (isDatabaseConnected()) {
        try {
          if (/^[0-9a-fA-F]{24}$/.test(id)) {
            dbDoc = await Agent.findById(id).lean();
          }
          if (!dbDoc) {
            dbDoc = await Agent.findOne({ name: id }).lean();
          }
        } catch { /* ignore */ }
      }
      if (!agent && dbDoc) {
        agent = { ...dbDoc, id: dbDoc._id.toString() };
      }
      if (!agent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with id ${id} not found.` });
      }

      const savedEnvironment = {
        ...(dbDoc?.manifest?.environment || {}),
        ...(dbDoc?.environment || {}),
        ...(agent.manifest?.environment || {}),
        ...(agent.environment || {}),
        ...SecureSecretVault.getSecrets(String(agent.id || id)),
      };
      if (Object.keys(savedEnvironment).length > 0) {
        SecureSecretVault.storeSecrets(String(agent.id || id), savedEnvironment);
      }

      const workspaceDir = agent.workspaceDir || agent.manifest?.workspaceDir;
      const cachedSchema = agent.manifest?.configurationSchema || agent.configurationSchema;
      if (!workspaceDir || !fs.existsSync(workspaceDir)) {
        const fallbackSchema = cachedSchema || {
          requiresUserInput: false,
          totalDetected: 0,
          requiredCount: 0,
          optionalCount: 0,
          requirements: [],
          autoDetected: [],
          mockableServices: [],
          customEnv: savedEnvironment,
        };
        return res.json({
          success: true,
          schema: fallbackSchema,
          requiresUserInput: Boolean(fallbackSchema.requiresUserInput),
          savedEnvironment,
          environmentKeys: Object.keys(savedEnvironment),
        });
      }

      const schema = await ConfigurationRequirementDetector.detectRequirements(workspaceDir, {
        existingEnv: savedEnvironment,
      });

      return res.json({
        success: true,
        schema,
        requiresUserInput: schema.requiresUserInput,
        savedEnvironment,
        environmentKeys: Object.keys(savedEnvironment),
      });
    } catch (err) {
      return res.status(500).json({ error: 'REQUIREMENTS_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/analyze-requirements
   * Scans a target repository on-demand to generate dynamic schema.
   */
  async analyzeRequirements(req, res) {
    try {
      const { repoUrl, branch } = req.body || {};
      if (!repoUrl) {
        return res.status(400).json({ error: 'REPO_URL_REQUIRED', message: 'repoUrl is required.' });
      }

      const cloneRes = await RepoService.cloneRepo(repoUrl, { branch });
      const schema = await ConfigurationRequirementDetector.detectRequirements(cloneRes.targetDir);
      return res.json({
        success: true,
        schema,
        requiresUserInput: schema.requiresUserInput,
        targetDir: cloneRes.targetDir,
      });
    } catch (err) {
      return res.status(500).json({ error: 'ANALYZE_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/agents/:id/database-changes
   * Returns tracked SSS Agent database mutations + eligible rollback count for a specific connected repository.
   */
  async getDatabaseChanges(req, res) {
    try {
      const { id } = req.params;
      const userId = req.user?.userId || req.user?._id || req.user?.id || null;

      let dbDoc = null;
      if (isDatabaseConnected()) {
        const baseFilter = userId ? { userId } : {};
        if (/^[0-9a-fA-F]{24}$/.test(id)) {
          dbDoc = await Agent.findOne({ _id: id, ...baseFilter }).lean();
        }
        if (!dbDoc) {
          dbDoc = await Agent.findOne({ $or: [{ name: id }, { fullName: id }], ...baseFilter }).lean();
        }
      }

      const memAgent = onboardedAgentsRegistry.get(id);
      const targetAgent = dbDoc || (memAgent && (!userId || String(memAgent.userId) === String(userId)) ? memAgent : null);
      if (!targetAgent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Connected repository with id "${id}" not found.` });
      }

      const summary = await DatabaseRollbackService.getTrackedChangesSummary(targetAgent, { userId });
      return res.json({ success: true, ...summary });
    } catch (err) {
      console.error('[AgentController.getDatabaseChanges] Error:', err);
      return res.status(500).json({ error: 'AUDIT_FETCH_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/rollback-changes
   * Reverts or deletes ONLY verified database modifications performed by SSS Agent for this repository
   * inside a reverse-chronological database transaction with external conflict protection.
   */
  async rollbackDatabaseChanges(req, res) {
    try {
      const { id } = req.params;
      const userId = req.user?.userId || req.user?._id || req.user?.id || null;

      let dbDoc = null;
      if (isDatabaseConnected()) {
        const baseFilter = userId ? { userId } : {};
        if (/^[0-9a-fA-F]{24}$/.test(id)) {
          dbDoc = await Agent.findOne({ _id: id, ...baseFilter }).lean();
        }
        if (!dbDoc) {
          dbDoc = await Agent.findOne({ $or: [{ name: id }, { fullName: id }], ...baseFilter }).lean();
        }
      }

      const memAgent = onboardedAgentsRegistry.get(id);
      const targetAgent = dbDoc || (memAgent && (!userId || String(memAgent.userId) === String(userId)) ? memAgent : null);
      if (!targetAgent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Connected repository with id "${id}" not found.` });
      }

      const result = await DatabaseRollbackService.rollbackAgentChanges(targetAgent, { userId });
      if (!result.success) {
        return res.status(409).json(result);
      }

      const updatedState = await DatabaseRollbackService.getTrackedChangesSummary(targetAgent, { userId }).catch(() => null);
      return res.json({
        ...result,
        eligibleCount: updatedState?.eligibleCount ?? 0,
        trackedState: updatedState,
      });
    } catch (err) {
      console.error('[AgentController.rollbackDatabaseChanges] Error:', err);
      return res.status(500).json({ success: false, error: 'ROLLBACK_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/agents/duplicates
   * Detects duplicate non-archived agent records sharing the same normalized repoUrl + branch.
   * Flags both same-user duplicates and cross-account duplicates without deleting anything.
   */
  async findDuplicateAgents(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const currentUserId = req.user?.userId ? String(req.user.userId) : '';
      const allActive = await Agent.find({ isArchived: { $ne: true } }).sort({ updatedAt: -1 }).lean();

      const byRepo = new Map();
      for (const ag of allActive) {
        const normRepo = normalizeRepoUrl(ag.repoUrl || '');
        if (!normRepo) continue;
        const branch = String(ag.branch || 'main').trim().toLowerCase();
        const key = `${normRepo}::${branch}`;
        if (!byRepo.has(key)) byRepo.set(key, []);
        byRepo.get(key).push(ag);
      }

      const duplicateGroups = [];
      for (const [groupKey, groupAgents] of byRepo.entries()) {
        if (groupAgents.length < 2) continue;
        const [repoUrlNormalized, branch] = groupKey.split('::');
        const userIds = Array.from(new Set(groupAgents.map(a => String(a.userId || 'unassigned'))));
        const hasCurrentUser = currentUserId ? groupAgents.some(a => String(a.userId || '') === currentUserId) : true;
        // Only expose groups that are either owned by the current user or include the current user's repo
        // (never leak unrelated users' private agents)
        const isSameRepoAsCurrentUser = currentUserId
          ? groupAgents.some(a => String(a.userId || '') === currentUserId)
          : true;
        if (!isSameRepoAsCurrentUser && req.user?.role !== 'admin') continue;

        const enriched = await Promise.all(groupAgents.map(async (ag) => {
          const id = ag._id.toString();
          const [scenarios, failed, custom, runs, auditLogs] = await Promise.all([
            TestScenario.countDocuments({ agentId: id }).catch(() => 0),
            FailedTestCase.countDocuments({ agentId: id }).catch(() => 0),
            CustomTestCase.countDocuments({ agentId: id }).catch(() => 0),
            TestRun.countDocuments({ agentId: id }).catch(() => 0),
            AgentDatabaseChange.countDocuments({ agentId: id }).catch(() => 0),
          ]);
          const envObj = { ...(ag.manifest?.environment || {}), ...(ag.environment || {}) };
          const envKeys = Object.keys(envObj).filter(k => envObj[k] !== undefined && envObj[k] !== null && String(envObj[k]).trim() !== '');
          return {
            id,
            name: ag.name,
            fullName: ag.fullName || ag.name,
            repoUrl: ag.repoUrl,
            branch: ag.branch || 'main',
            userId: ag.userId ? String(ag.userId) : null,
            isCurrentUser: currentUserId ? String(ag.userId || '') === currentUserId : false,
            domain: ag.crux?.domain || ag.domain || 'General',
            status: ag.status || 'READY',
            commitHash: ag.commitHash || '',
            endpointsCount: Array.isArray(ag.manifest?.detectedEndpoints) ? ag.manifest.detectedEndpoints.length : 0,
            envKeysCount: envKeys.length,
            hasMongoUri: envKeys.some(k => /MONGO/i.test(k)),
            hasBrevoKey: envKeys.some(k => /BREVO/i.test(k)),
            hasCloudinary: envKeys.some(k => /CLOUD/i.test(k)),
            counts: { scenarios, failed, custom, runs, auditLogs },
            createdAt: ag.createdAt,
            updatedAt: ag.updatedAt,
          };
        }));

        // Recommend the record with the most configured credentials (then most linked data)
        const recommendedPrimary = [...enriched].sort((a, b) => {
          const scoreA = (a.hasMongoUri ? 100 : 0) + (a.hasBrevoKey ? 30 : 0) + (a.hasCloudinary ? 20 : 0) + a.envKeysCount * 5 + a.counts.scenarios * 3 + a.counts.custom * 3 + a.counts.failed * 2 + a.counts.runs;
          const scoreB = (b.hasMongoUri ? 100 : 0) + (b.hasBrevoKey ? 30 : 0) + (b.hasCloudinary ? 20 : 0) + b.envKeysCount * 5 + b.counts.scenarios * 3 + b.counts.custom * 3 + b.counts.failed * 2 + b.counts.runs;
          return scoreB - scoreA;
        })[0];

        duplicateGroups.push({
          groupKey,
          repoUrl: repoUrlNormalized,
          branch,
          totalRecords: enriched.length,
          distinctUsers: userIds.length,
          scope: userIds.length > 1 ? 'cross_account_repo_match' : 'same_user_duplicate',
          hasCurrentUser,
          recommendedPrimaryId: recommendedPrimary?.id || null,
          agents: enriched,
        });
      }

      return res.json({
        success: true,
        duplicateGroupCount: duplicateGroups.length,
        totalDuplicateRecords: duplicateGroups.reduce((acc, g) => acc + Math.max(0, g.totalRecords - 1), 0),
        groups: duplicateGroups,
      });
    } catch (err) {
      console.error('[AgentController.findDuplicateAgents] Error:', err);
      return res.status(500).json({ error: 'DUPLICATE_SCAN_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:targetId/merge
   * Safely merges duplicate agent records into targetId with explicit user confirmation.
   * Re-associates all scenarios, failed test cases, custom tests, runs, and audit logs.
   * Soft-archives source agents instead of deleting them (zero data loss).
   */
  async mergeAgents(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { targetId } = req.params;
      const { sourceAgentIds = [], confirm = false, preferSourceEnv = false } = req.body || {};

      if (!confirm) {
        return res.status(400).json({
          error: 'CONFIRMATION_REQUIRED',
          message: 'Explicit confirmation (confirm: true) is required to merge duplicate agent records.',
        });
      }
      if (!/^[0-9a-fA-F]{24}$/.test(targetId)) {
        return res.status(400).json({ error: 'INVALID_TARGET_ID', message: 'targetId must be a valid MongoDB ObjectId.' });
      }
      const uniqueSources = Array.from(new Set(
        (Array.isArray(sourceAgentIds) ? sourceAgentIds : [])
          .map(String)
          .filter(sid => /^[0-9a-fA-F]{24}$/.test(sid) && sid !== targetId)
      ));
      if (uniqueSources.length === 0) {
        return res.status(400).json({ error: 'NO_SOURCE_AGENTS', message: 'At least one valid sourceAgentId different from targetId is required.' });
      }

      const targetDoc = await Agent.findById(targetId);
      if (!targetDoc) {
        return res.status(404).json({ error: 'TARGET_NOT_FOUND', message: `Target agent "${targetId}" not found.` });
      }
      const sourceDocs = await Agent.find({ _id: { $in: uniqueSources } });
      if (sourceDocs.length === 0) {
        return res.status(404).json({ error: 'SOURCES_NOT_FOUND', message: 'No matching source agent records found.' });
      }

      // Merge environment variables (target non-empty values preserved by default)
      const targetEnv = { ...(targetDoc.manifest?.environment || {}), ...(targetDoc.environment || {}) };
      const mergedEnv = { ...targetEnv };
      const addedEnvKeys = [];
      for (const src of sourceDocs) {
        const srcEnv = { ...(src.manifest?.environment || {}), ...(src.environment || {}) };
        for (const [k, v] of Object.entries(srcEnv)) {
          const valEmpty = mergedEnv[k] === undefined || mergedEnv[k] === null || String(mergedEnv[k]).trim() === '';
          const srcHasVal = v !== undefined && v !== null && String(v).trim() !== '';
          if (srcHasVal && (valEmpty || preferSourceEnv)) {
            if (valEmpty) addedEnvKeys.push(k);
            mergedEnv[k] = v;
          }
        }
      }

      // Re-associate all dependent records to targetId (never delete!)
      const [scRes, failRes, customRes, runRes, auditRes] = await Promise.all([
        TestScenario.updateMany({ agentId: { $in: uniqueSources } }, { $set: { agentId: targetId } }),
        FailedTestCase.updateMany({ agentId: { $in: uniqueSources } }, { $set: { agentId: targetId } }),
        CustomTestCase.updateMany({ agentId: { $in: uniqueSources } }, { $set: { agentId: targetId } }),
        TestRun.updateMany({ agentId: { $in: uniqueSources } }, { $set: { agentId: targetId } }),
        AgentDatabaseChange.updateMany({ agentId: { $in: uniqueSources } }, { $set: { agentId: targetId } }),
      ]);

      // Update target agent environment + manifest
      targetDoc.environment = mergedEnv;
      targetDoc.manifest = targetDoc.manifest || {};
      targetDoc.manifest.environment = mergedEnv;
      if (Object.keys(mergedEnv).some(k => /MONGO/i.test(k))) {
        targetDoc.status = 'READY';
        targetDoc.manifest.status = 'READY';
      }
      targetDoc.isArchived = false;
      targetDoc.archivedAt = null;
      targetDoc.markModified('environment');
      targetDoc.markModified('manifest');
      await targetDoc.save();

      // Soft-archive source agents (preserving audit trail)
      const now = new Date();
      await Agent.updateMany(
        { _id: { $in: sourceDocs.map(d => d._id) } },
        {
          $set: {
            isArchived: true,
            archivedAt: now,
            mergedIntoAgentId: targetDoc._id,
            status: 'ARCHIVED',
          },
        }
      );

      // Invalidate ALL caches across target and source IDs
      const targetMem = {
        id: targetDoc._id.toString(),
        name: targetDoc.name,
        fullName: targetDoc.fullName,
        repoUrl: targetDoc.repoUrl,
        workspaceId: targetDoc.workspaceId,
        userId: targetDoc.userId,
      };
      purgeAndSyncAgentCaches(targetMem, mergedEnv, uniqueSources, req.user?.userId || targetDoc.userId);
      for (const sid of uniqueSources) {
        onboardedAgentsRegistry.delete(sid);
      }

      return res.json({
        success: true,
        targetId,
        archivedSourceIds: sourceDocs.map(d => d._id.toString()),
        mergedEnvKeys: addedEnvKeys,
        totalEnvKeysOnTarget: Object.keys(mergedEnv).length,
        migrated: {
          scenarios: scRes.modifiedCount || 0,
          failedTests: failRes.modifiedCount || 0,
          customTests: customRes.modifiedCount || 0,
          testRuns: runRes.modifiedCount || 0,
          auditLogs: auditRes.modifiedCount || 0,
        },
        message: `Safely merged ${sourceDocs.length} duplicate agent record(s) into ${targetDoc.name} (${targetId}). Source records were archived, not deleted.`,
      });
    } catch (err) {
      console.error('[AgentController.mergeAgents] Error:', err);
      return res.status(500).json({ error: 'MERGE_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/archive
   * Soft-archives an agent record without deleting its test cases, history, audit logs, or credentials.
   */
  async archiveAgent(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      const { confirm = false } = req.body || {};
      if (!confirm) {
        return res.status(400).json({ error: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation (confirm: true) is required to archive an agent.' });
      }
      if (!/^[0-9a-fA-F]{24}$/.test(id)) {
        return res.status(400).json({ error: 'INVALID_AGENT_ID', message: 'Invalid agent ID.' });
      }
      const doc = await Agent.findByIdAndUpdate(
        id,
        { $set: { isArchived: true, archivedAt: new Date(), status: 'ARCHIVED' } },
        { new: true }
      );
      if (!doc) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      }
      purgeAndSyncAgentCaches({ id: doc._id.toString(), name: doc.name, repoUrl: doc.repoUrl, workspaceId: doc.workspaceId }, null, [id], req.user?.userId || doc.userId);
      onboardedAgentsRegistry.delete(id);
      return res.json({
        success: true,
        id: doc._id.toString(),
        status: 'ARCHIVED',
        message: `Agent "${doc.name}" (${id}) archived safely. All scenarios, history, audit logs, and credentials are preserved.`,
      });
    } catch (err) {
      return res.status(500).json({ error: 'ARCHIVE_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/restore
   * Restores a previously archived agent record.
   */
  async restoreAgent(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      if (!/^[0-9a-fA-F]{24}$/.test(id)) {
        return res.status(400).json({ error: 'INVALID_AGENT_ID', message: 'Invalid agent ID.' });
      }
      const doc = await Agent.findByIdAndUpdate(
        id,
        { $set: { isArchived: false, archivedAt: null, mergedIntoAgentId: null, status: 'READY' } },
        { new: true }
      );
      if (!doc) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      }
      invalidateAgentCache(req.user?.userId || doc.userId);
      return res.json({
        success: true,
        id: doc._id.toString(),
        status: 'READY',
        message: `Agent "${doc.name}" (${id}) restored.`,
      });
    } catch (err) {
      return res.status(500).json({ error: 'RESTORE_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/agents/:id/auth-config
   * Returns detected login endpoints and redacted synthetic test account metadata.
   */
  async getAuthConfig(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      const doc = /^[0-9a-fA-F]{24}$/.test(id)
        ? await Agent.findById(id).lean()
        : await Agent.findOne({ $or: [{ name: id }, { fullName: id }] }).lean();
      if (!doc) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      }
      const detectedEndpoints = DynamicAuthService.detectAuthEndpoints(doc.manifest || {});
      const env = { ...(doc.manifest?.environment || {}), ...(doc.environment || {}) };
      const accounts = DynamicAuthService.resolveTestAccounts(doc, env).map(a => ({
        role: a.role,
        loginEndpoint: a.loginEndpoint || '',
        credentialKeys: Object.keys(a.credentials || {}),
        configured: true,
      }));
      return res.json({
        success: true,
        agentId: doc._id.toString(),
        detectedEndpoints,
        accounts,
      });
    } catch (err) {
      return res.status(500).json({ error: 'AUTH_CONFIG_FETCH_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/auth-config
   * Saves authorized synthetic test accounts for dynamic login & invalidates stale sessions.
   */
  async saveAuthConfig(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      const { accounts = [] } = req.body || {};
      if (!Array.isArray(accounts)) {
        return res.status(400).json({ error: 'INVALID_ACCOUNTS', message: 'accounts must be an array.' });
      }
      const sanitized = accounts
        .filter(a => a && typeof a === 'object' && a.credentials && typeof a.credentials === 'object')
        .map(a => ({
          role: String(a.role || 'default').trim().toLowerCase(),
          loginEndpoint: String(a.loginEndpoint || '').trim(),
          credentials: a.credentials,
        }));
      const doc = await Agent.findByIdAndUpdate(
        id,
        { $set: { testAuthAccounts: sanitized } },
        { new: true }
      );
      if (!doc) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      }
      DynamicAuthService.invalidateSessions(doc._id.toString());
      invalidateAgentCache(req.user?.userId || doc.userId);
      return res.json({
        success: true,
        agentId: doc._id.toString(),
        savedAccountsCount: sanitized.length,
        roles: sanitized.map(a => a.role),
        message: `Saved ${sanitized.length} synthetic test account(s) and invalidated cached sessions.`,
      });
    } catch (err) {
      return res.status(500).json({ error: 'AUTH_CONFIG_SAVE_FAILED', message: err.message });
    }
  },

  /**
   * GET /api/agents/:id/isolated-test-db
   * Returns safe non-secret isolated test database metadata (never exposes URIs).
   */
  async getIsolatedTestDb(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      const doc = /^[0-9a-fA-F]{24}$/.test(id) ? await Agent.findById(id).lean() : null;
      if (!doc) return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      const env = { ...(doc.manifest?.environment || {}), ...(doc.environment || {}) };
      const detected = IsolatedTestDatabaseService.detectDatabaseConfig(env);
      const iso = doc.isolatedTestDb || null;
      return res.json({
        success: true,
        agentId: doc._id.toString(),
        detectedDbType: detected?.dbType || null,
        detectedEnvKey: detected?.envKey || null,
        configured: Boolean(iso?.isolatedDbName && iso?.isolationVerified),
        isolatedTestDb: iso
          ? {
              dbType: iso.dbType,
              envKey: iso.envKey,
              originalDbName: iso.originalDbName,
              isolatedDbName: iso.isolatedDbName,
              isolationVerified: Boolean(iso.isolationVerified),
              verifiedAt: iso.verifiedAt,
            }
          : null,
      });
    } catch (err) {
      return res.status(500).json({ error: 'ISOLATED_DB_FETCH_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/isolated-test-db
   * Provisions a separate isolated test database after explicit user confirmation.
   */
  async provisionIsolatedTestDb(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      const { confirm = false } = req.body || {};
      if (!confirm) {
        return res.status(400).json({ error: 'CONFIRMATION_REQUIRED', message: 'Explicit user confirmation (confirm: true) is required before provisioning an isolated test database.' });
      }
      const doc = /^[0-9a-fA-F]{24}$/.test(id) ? await Agent.findById(id) : null;
      if (!doc) return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      const env = { ...(doc.manifest?.environment || {}), ...(doc.environment || {}) };
      const result = await IsolatedTestDatabaseService.provision({
        agent: doc,
        env,
        userId: req.user?.userId || doc.userId,
      });
      if (!result.success) {
        return res.status(result.manualRequired ? 422 : 500).json(result);
      }
      doc.isolatedTestDb = {
        dbType: result.dbType,
        envKey: result.envKey,
        originalDbName: result.originalDbName,
        isolatedDbName: result.isolatedDbName,
        isolatedUri: result.isolatedUri,
        isolationVerified: true,
        verifiedAt: result.verifiedAt,
      };
      doc.markModified('isolatedTestDb');
      await doc.save();
      invalidateAgentCache(req.user?.userId || doc.userId);
      return res.json({
        success: true,
        dbType: result.dbType,
        envKey: result.envKey,
        originalDbName: result.originalDbName,
        isolatedDbName: result.isolatedDbName,
        isolationVerified: true,
        verifiedAt: result.verifiedAt,
        message: result.message,
      });
    } catch (err) {
      return res.status(500).json({ error: 'ISOLATED_DB_PROVISION_FAILED', message: err.message });
    }
  },

  /**
   * POST /api/agents/:id/auto-provision-auth
   * Attempts safe automated synthetic test account provisioning for non-privileged roles
   * inside an already-verified isolated test database.
   */
  async autoProvisionAuthAccounts(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({ error: 'DATABASE_UNAVAILABLE', message: 'MongoDB Atlas is disconnected.' });
    }
    try {
      const { id } = req.params;
      const { baseUrl = '', confirm = false } = req.body || {};
      if (!confirm) {
        return res.status(400).json({ error: 'CONFIRMATION_REQUIRED', message: 'Explicit confirmation (confirm: true) is required to auto-provision synthetic test accounts.' });
      }
      const doc = /^[0-9a-fA-F]{24}$/.test(id) ? await Agent.findById(id) : null;
      if (!doc) return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent "${id}" not found.` });
      const isolationVerified = Boolean(doc.isolatedTestDb?.isolationVerified);
      const result = await AutoProvisionTestAccountService.provisionEligibleAccounts({
        agent: doc,
        baseUrl,
        isolationVerified,
      });
      if (result.created.length > 0) {
        const existing = Array.isArray(doc.testAuthAccounts) ? doc.testAuthAccounts : [];
        const existingRoles = new Set(existing.map(a => a.role));
        const merged = [
          ...existing,
          ...result.created
            .filter(c => !existingRoles.has(c.role))
            .map(c => ({ role: c.role, loginEndpoint: c.loginEndpoint, credentials: c.credentials })),
        ];
        doc.testAuthAccounts = merged;
        doc.markModified('testAuthAccounts');
        await doc.save();
        DynamicAuthService.invalidateSessions(doc._id.toString());
        invalidateAgentCache(req.user?.userId || doc.userId);
      }
      return res.json({
        success: result.success,
        code: result.code || null,
        provisionedRoles: result.created.map(c => c.role),
        manualRequired: result.manualRequired,
        message: result.message,
      });
    } catch (err) {
      return res.status(500).json({ error: 'AUTO_PROVISION_AUTH_FAILED', message: err.message });
    }
  },
};

export default AgentController;
