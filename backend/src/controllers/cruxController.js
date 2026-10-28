import { CruxService } from '../services/cruxService.js';
import { GitHubController } from './githubController.js';
import { Agent } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

export const CruxController = {
  /**
   * POST /api/crux/analyze
   * Analyzes an imported repository or GitHub URL and generates structured Crux.
   */
  async analyzeRepo(req, res) {
    try {
      const { agentId, repoUrl, owner: rawOwner, repo: rawRepo, branch: rawBranch, commitHash: rawCommit, userRequirements } = req.body || {};

      let agentDoc = null;
      let owner = rawOwner;
      let repo = rawRepo;
      let branch = rawBranch;
      let commitHash = rawCommit;
      let language = 'Unknown';
      let description = '';

      if (agentId && isDatabaseConnected()) {
        agentDoc = await Agent.findOne({ _id: agentId, userId: req.user.userId });
        if (agentDoc) {
          owner = agentDoc.owner || (agentDoc.name.includes('/') ? agentDoc.name.split('/')[0] : owner);
          repo = agentDoc.repoName || (agentDoc.name.includes('/') ? agentDoc.name.split('/')[1] : repo);
          branch = agentDoc.branch || branch || 'main';
          commitHash = agentDoc.commitHash || commitHash || '';
          language = agentDoc.language || 'Unknown';
          description = agentDoc.description || '';
        }
      }

      if (!owner || !repo) {
        if (repoUrl) {
          const match = repoUrl.match(/github\.com\/([^/]+)\/([^/]+)/);
          if (match) {
            owner = match[1];
            repo = match[2].replace(/\.git$/, '');
          }
        }
      }

      if (!owner || !repo) {
        return res.status(400).json({
          error: 'INVALID_REPOSITORY',
          message: 'Could not determine owner and repository name for analysis.',
        });
      }

      const token = await GitHubController._getUserToken(req.user?.userId);

      // Update status to ANALYZING
      if (agentDoc) {
        agentDoc.analysisStatus = 'ANALYZING';
        await agentDoc.save();
      }

      // 1. Collect safe files from GitHub (no untrusted code execution)
      const context = await CruxService.collectRepositoryContext(token, owner, repo, commitHash || branch || 'main');

      // 2. Synthesize Crux with Gemini
      const crux = await CruxService.generateCruxFromContext({
        owner,
        repo,
        branch: branch || 'main',
        commitHash: commitHash || '',
        language,
        description,
        fileContents: context.fileContents,
        userRequirements: userRequirements || '',
      });

      // 3. Persist Crux and history
      if (agentDoc) {
        agentDoc.analysisStatus = 'ANALYZED';
        agentDoc.crux = crux;
        if (!Array.isArray(agentDoc.cruxHistory)) {
          agentDoc.cruxHistory = [];
        }
        agentDoc.cruxHistory.unshift({
          ...crux,
          analyzedFilesCount: context.inspectedFiles.length,
        });
        // Limit history to 10 versions
        if (agentDoc.cruxHistory.length > 10) {
          agentDoc.cruxHistory = agentDoc.cruxHistory.slice(0, 10);
        }
        await agentDoc.save();
      }

      return res.json({
        success: true,
        agentId: agentDoc?._id || agentId,
        crux,
        inspectedFiles: context.inspectedFiles,
        totalFilesScanned: context.totalFiles,
      });
    } catch (err) {
      console.error('[CruxController.analyzeRepo]', err);
      return res.status(500).json({
        error: 'ANALYSIS_FAILED',
        message: err.message || 'Failed to analyze repository and generate crux.',
      });
    }
  },

  /**
   * GET /api/crux/:agentId
   * Retrieves latest crux and crux history for a project.
   */
  async getCrux(req, res) {
    try {
      const { agentId } = req.params;
      if (!isDatabaseConnected()) {
        return res.status(503).json({ error: 'Database unavailable' });
      }

      const agent = await Agent.findOne({ _id: agentId, userId: req.user.userId }).lean();
      if (!agent) {
        return res.status(404).json({ error: 'Project not found or unauthorized' });
      }

      return res.json({
        agentId: agent._id,
        name: agent.name,
        fullName: agent.fullName || agent.name,
        branch: agent.branch,
        commitHash: agent.commitHash,
        analysisStatus: agent.analysisStatus || 'IDLE',
        crux: agent.crux || null,
        cruxHistory: agent.cruxHistory || [],
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * POST /api/crux/:agentId/regenerate
   * Regenerates crux with optional updated instructions.
   */
  async regenerateCrux(req, res) {
    req.body = { ...req.body, agentId: req.params.agentId };
    return CruxController.analyzeRepo(req, res);
  },
};
