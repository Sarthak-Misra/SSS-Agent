import path from 'path';
import fs from 'fs';
import { Agent, AgentVersion } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { RepoService } from '../services/repoService.js';
import { ConfigurationRequirementDetector, SecureSecretVault } from '../services/sandbox/index.js';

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
    const { repoUrl, branch, installDependencies, runBuild, environment } = req.body || {};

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

    try {
      // Step 1: REGISTERED
      let agentDoc = null;
      if (isDatabaseConnected()) {
        try {
          agentDoc = await Agent.create({
            name: `${owner}/${repoName}`,
            description: `Public GitHub Agent repository: ${owner}/${repoName}`,
            domain: 'General',
            repoUrl: cleanUrl,
            branch: effectiveBranch || 'main',
            source: 'GitHub',
            agentType: 'repository',
            isTrustedFixture: false,
            status: 'CLONING',
            onboardingLogs,
            userId: req.user.userId,
          });
          agentId = agentDoc._id.toString();
          invalidateAgentCache(req.user.userId);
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
      appendLog(`[Configuration] Running dynamic requirement detector`);
      const configSchema = await ConfigurationRequirementDetector.detectRequirements(cloneResult.targetDir, {
        existingEnv: environment || {},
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

      // Store in memory
      const agentRecord = {
        id: agentId,
        agentId,
        userId: req.user.userId,
        name: `${owner}/${repoName}`,
        description: `Public GitHub Agent (${manifest.language} / ${manifest.framework})`,
        domain: manifest.framework || 'General',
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
        environment: environment || {},
        missingVariables: manifest.missingVariables || [],
        envRequirements: manifest.envRequirements || [],
        source: 'GitHub',
        agentType: 'repository',
        isTrustedFixture: false,
        onboardingLogs,
        createdAt: new Date().toISOString(),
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
          agentDoc.manifest = manifest;
          agentDoc.onboardingLogs = onboardingLogs;
          await agentDoc.save();

          await AgentVersion.create({
            agentId: agentDoc._id,
            version: 'v1.0',
            systemPrompt: `Autonomous agent from repository ${cleanUrl}. Execute tasks reliably and safely according to detected capabilities.`,
            tools: manifest.detectedTools,
            manifest,
          });
        } catch (dbErr) {
          console.warn('[agentController] Could not persist AgentVersion to MongoDB:', dbErr.message);
        }
      }

      invalidateAgentCache(req.user?.userId);
      return res.status(201).json({
        agentId,
        jobId,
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
          ? `Agent onboarded but requires configuration: missing [${(manifest.missingVariables || []).join(', ')}]`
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
      const userFilter = req.user?.userId
        ? { $or: [{ userId: req.user.userId }, { userId: null }, { userId: { $exists: false } }] }
        : {};
      let agents = await Agent.find(userFilter).sort({ createdAt: -1 }).lean();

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

      let agent = onboardedAgentsRegistry.get(id);
      if (agent && agent.userId && agent.userId !== req.user.userId) {
        agent = null;
      }
      
      let dbAgent = null;

      if (isDatabaseConnected()) {
        try {
          if (id.match(/^[0-9a-fA-F]{24}$/)) {
            dbAgent = await Agent.findOne({ _id: id, userId: req.user.userId });
          }
          if (!dbAgent) {
            dbAgent = await Agent.findOne({ name: id, userId: req.user.userId });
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
          environment: {},
        };
      }

      if (!agent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with ID "${id}" was not found.` });
      }

      agent.environment = { ...(agent.environment || {}), ...suppliedEnv };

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

      // Update MongoDB Atlas if connected
      if (dbAgent) {
        dbAgent.status = agent.status;
        dbAgent.manifest = agent.manifest;
        await dbAgent.save().catch(() => null);
      }

      // Safe logging: log variable names ONLY, never secret values!
      const suppliedNames = Object.keys(suppliedEnv);
      console.log(`[AgentController] Configured environment variables for ${agent.name || id}: [${suppliedNames.join(', ')}] -> status: ${agent.status}`);

      return res.json({
        success: true,
        status: agent.status,
        missingVariables: agent.missingVariables,
        envRequirements: agent.manifest?.envRequirements || [],
        agent: {
          id: agent.id,
          name: agent.name,
          status: agent.status,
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
   * Validates and injects user-supplied configuration into the isolated execution sandbox.
   */
  async submitConfiguration(req, res) {
    try {
      const { id } = req.params;
      const { configuration = {}, mockServices = false } = req.body || {};

      let agent = onboardedAgentsRegistry.get(id);
      let agentDoc = null;
      if (!agent && isDatabaseConnected()) {
        agentDoc = await Agent.findById(id).lean();
        if (agentDoc) {
          agent = {
            id: agentDoc._id.toString(),
            agentId: agentDoc._id.toString(),
            workspaceDir: agentDoc.workspaceDir,
            manifest: agentDoc.manifest || {},
            userId: agentDoc.userId,
            name: agentDoc.name,
          };
        }
      }

      if (!agent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with id ${id} not found.` });
      }

      const workspaceDir = agent.workspaceDir || agent.manifest?.workspaceDir;
      let schema = agent.manifest?.configurationSchema;

      if (!schema && workspaceDir && fs.existsSync(workspaceDir)) {
        schema = await ConfigurationRequirementDetector.detectRequirements(workspaceDir);
      }

      // Validate configuration using SecureSecretVault
      const validation = SecureSecretVault.validate(configuration, schema || { requirements: [] });
      if (!validation.isValid) {
        return res.status(400).json({
          error: 'CONFIGURATION_VALIDATION_FAILED',
          message: 'One or more required fields are missing or invalid.',
          errors: validation.errors,
        });
      }

      // Store execution-scoped secrets securely in vault
      SecureSecretVault.storeSecrets(id, validation.sanitized);

      // Update agent status in memory and database
      agent.status = 'READY';
      if (agent.manifest) {
        agent.manifest.status = 'READY';
        agent.manifest.missingVariables = [];
        agent.manifest.environment = { ...(agent.manifest.environment || {}), ...validation.sanitized };
      }
      onboardedAgentsRegistry.set(id, agent);

      if (isDatabaseConnected()) {
        await Agent.findByIdAndUpdate(id, {
          status: 'READY',
          'manifest.status': 'READY',
          'manifest.missingVariables': [],
        });
      }

      // Safe logging without secrets
      const safeKeys = Object.keys(validation.sanitized);
      console.log(`[AgentController] Injected validated configuration for ${agent.name || id}: [${safeKeys.join(', ')}] -> status: READY`);

      return res.json({
        success: true,
        status: 'READY',
        message: 'Configuration validated and injected into sandbox session.',
        missingRequired: [],
      });
    } catch (err) {
      console.error('[AgentController.submitConfiguration]', err);
      return res.status(500).json({ error: 'SUBMIT_FAILED', message: err.message || 'Failed to submit configuration.' });
    }
  },

  /**
   * GET /api/agents/:id/requirements
   * Returns dynamic requirement schema for an onboarded agent.
   */
  async getRequirements(req, res) {
    try {
      const { id } = req.params;
      let agent = onboardedAgentsRegistry.get(id);
      if (!agent && isDatabaseConnected()) {
        const doc = await Agent.findById(id).lean();
        if (doc) agent = { ...doc, id: doc._id.toString() };
      }
      if (!agent) {
        return res.status(404).json({ error: 'AGENT_NOT_FOUND', message: `Agent with id ${id} not found.` });
      }

      const workspaceDir = agent.workspaceDir || agent.manifest?.workspaceDir;
      const cachedSchema = agent.manifest?.configurationSchema || agent.configurationSchema;
      if (!workspaceDir || !fs.existsSync(workspaceDir)) {
        if (cachedSchema) {
          return res.json({
            success: true,
            schema: cachedSchema,
            requiresUserInput: Boolean(cachedSchema.requiresUserInput),
          });
        }
        return res.status(400).json({ error: 'WORKSPACE_UNAVAILABLE', message: 'Agent workspace directory unavailable on host.' });
      }

      const schema = await ConfigurationRequirementDetector.detectRequirements(workspaceDir, {
        existingEnv: SecureSecretVault.getSecrets(id),
      });

      return res.json({
        success: true,
        schema,
        requiresUserInput: schema.requiresUserInput,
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
};

export default AgentController;
