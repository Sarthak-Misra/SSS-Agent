import { Agent, AgentVersion } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';
import { seedDefaultAgentsIfEmpty } from '../config/initDatabase.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { RepoService } from '../services/repoService.js';

export const AgentController = {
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
   * Retrieves all agents and their latest version metadata from MongoDB Atlas.
   */
  async listAgents(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
        agents: [],
      });
    }

    try {
      let agents = await Agent.find().sort({ createdAt: -1 }).lean();
      if (!agents || agents.length === 0) {
        await seedDefaultAgentsIfEmpty();
        agents = await Agent.find().sort({ createdAt: -1 }).lean();
      }

      const result = [];
      for (const ag of agents) {
        const versions = await AgentVersion.find({ agentId: ag._id }).sort({ createdAt: -1 }).lean();
        const latest = versions[0] || {};
        const manifest = latest.manifest || ag.manifest || {};

        result.push({
          id: ag._id.toString(),
          agentId: ag._id.toString(),
          name: ag.name,
          description: ag.description || '',
          domain: ag.domain || 'General',
          repoUrl: ag.repoUrl || '',
          runtime: ag.runtime || manifest.runtime || 'auto',
          framework: ag.framework || manifest.framework || 'generic',
          entryPoint: ag.entryPoint || manifest.entryPoint || '',
          manifest,
          currentVersion: latest.version || 'v1.0',
          versions: versions.map(v => v.version),
          tools: latest.tools || manifest.tools || [],
          toolCount: Array.isArray(latest.tools) ? latest.tools.length : (manifest.tools?.length || 0),
          allowedTools: Array.isArray(latest.tools) ? latest.tools.map(t => typeof t === 'string' ? t : t.name) : (manifest.tools || []),
          isTrustedFixture: ag.isTrustedFixture === true || ag.agentType === 'fixture',
          agentType: ag.agentType || (ag.isTrustedFixture ? 'fixture' : 'repository'),
          systemPrompt: latest.systemPrompt || '',
          safetyConstraints: latest.safetyConstraints || '',
          businessRules: latest.businessRules || '',
          knownLimitations: latest.knownLimitations || '',
          createdAt: ag.createdAt,
        });
      }

      return res.json({ agents: result });
    } catch (err) {
      console.error('[agentController] listAgents error:', err.message);
      return res.status(500).json({ error: 'QUERY_FAILED', message: err.message, agents: [] });
    }
  },

  /**
   * GET /api/agent-spec/:agentId
   * Retrieves a single agent specification by ID or name from MongoDB Atlas.
   */
  async getAgentSpec(req, res) {
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'MongoDB Atlas is disconnected.',
      });
    }

    try {
      const { agentId } = req.params;
      if (!agentId) return res.status(400).json({ error: 'MISSING_AGENT_ID' });

      let agent = null;
      if (agentId.match(/^[0-9a-fA-F]{24}$/)) {
        agent = await Agent.findById(agentId).lean();
      }
      if (!agent) {
        agent = await Agent.findOne({ name: agentId }).lean();
      }

      if (!agent) {
        return res.status(404).json({
          error: 'AGENT_NOT_FOUND',
          message: `Agent "${agentId}" not found in MongoDB Atlas.`,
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
        runtime: agent.runtime || manifest.runtime,
        framework: agent.framework || manifest.framework,
        entryPoint: agent.entryPoint || manifest.entryPoint,
        manifest,
        goal: `Execute tasks in ${agent.domain || 'assigned domain'} reliably and securely.`,
        systemPrompt: latest.systemPrompt || '',
        tools: latest.tools || manifest.tools || [],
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
   * Creates a new Agent and AgentVersion document in MongoDB Atlas.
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

      let agent = await Agent.findOne({ name: name.trim() });
      if (!agent) {
        agent = await Agent.create({
          name: name.trim(),
          description: description || '',
          domain: domain || 'General',
          repoUrl: repoUrl || '',
          runtime: runtime || manifest?.runtime || 'auto',
          framework: framework || manifest?.framework || 'generic',
          entryPoint: entryPoint || manifest?.entryPoint || '',
          manifest: manifest || null,
        });
      } else {
        // Update existing agent metadata
        agent.description = description || agent.description;
        agent.domain = domain || agent.domain;
        agent.repoUrl = repoUrl || agent.repoUrl;
        agent.runtime = runtime || manifest?.runtime || agent.runtime;
        agent.framework = framework || manifest?.framework || agent.framework;
        agent.entryPoint = entryPoint || manifest?.entryPoint || agent.entryPoint;
        if (manifest) agent.manifest = manifest;
        await agent.save();
      }

      const effectiveTools = Array.isArray(tools) && tools.length > 0
        ? tools
        : (manifest?.tools || []);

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
        message: 'Agent registered successfully in MongoDB Atlas.',
      });
    } catch (err) {
      console.error('[agentController] createAgent error:', err.message);
      return res.status(500).json({ error: 'CREATE_FAILED', message: err.message });
    }
  },
};

export default AgentController;
