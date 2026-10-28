import { GitHubService } from '../services/githubService.js';
import { User, Agent } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

export const GitHubController = {
  /**
   * Helper to retrieve the current user's GitHub token
   */
  async _getUserToken(userId) {
    if (!userId || !isDatabaseConnected()) return process.env.GITHUB_TOKEN || null;
    const user = await User.findById(userId).select('+githubToken').lean();
    return user?.githubToken || process.env.GITHUB_TOKEN || null;
  },

  /**
   * POST /api/github/connect
   * Connects user account to GitHub using a Personal Access Token or OAuth token
   */
  async connect(req, res) {
    try {
      const { token } = req.body || {};
      if (!token || typeof token !== 'string' || !token.trim()) {
        return res.status(400).json({ error: 'GitHub access token is required.' });
      }

      const validation = await GitHubService.validateToken(token.trim());
      if (!validation.valid) {
        return res.status(401).json({ error: validation.error || 'Invalid GitHub token.' });
      }

      if (isDatabaseConnected() && req.user?.userId) {
        await User.findByIdAndUpdate(req.user.userId, {
          githubToken: token.trim(),
          githubUsername: validation.user.username,
          githubAvatar: validation.user.avatarUrl,
          githubConnectedAt: new Date(),
        });
      }

      return res.json({
        success: true,
        message: `Successfully connected GitHub account as @${validation.user.username}`,
        connected: true,
        githubUser: {
          username: validation.user.username,
          name: validation.user.name,
          avatarUrl: validation.user.avatarUrl,
          profileUrl: validation.user.profileUrl,
          scopes: validation.user.scopes,
        },
      });
    } catch (err) {
      console.error('[GitHubController.connect]', err);
      return res.status(500).json({ error: err.message || 'Failed to connect GitHub account.' });
    }
  },

  /**
   * GET /api/github/oauth-url
   */
  async getOAuthUrl(req, res) {
    try {
      const state = req.user?.userId || '';
      const url = GitHubService.getOAuthUrl(state);
      if (!url) {
        return res.status(503).json({
          error: 'OAUTH_NOT_CONFIGURED',
          message: 'GitHub OAuth Client ID is not configured on the backend. You can connect using a Personal Access Token instead.',
        });
      }
      return res.json({ url });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * POST /api/github/oauth-callback
   */
  async handleOAuthCallback(req, res) {
    try {
      const { code } = req.body || {};
      if (!code) {
        return res.status(400).json({ error: 'Authorization code is required.' });
      }

      const token = await GitHubService.exchangeOAuthCode(code);
      const validation = await GitHubService.validateToken(token);

      if (!validation.valid) {
        return res.status(401).json({ error: 'Exchanged token is invalid.' });
      }

      if (isDatabaseConnected() && req.user?.userId) {
        await User.findByIdAndUpdate(req.user.userId, {
          githubToken: token,
          githubUsername: validation.user.username,
          githubAvatar: validation.user.avatarUrl,
          githubConnectedAt: new Date(),
        });
      }

      return res.json({
        success: true,
        connected: true,
        githubUser: {
          username: validation.user.username,
          avatarUrl: validation.user.avatarUrl,
        },
      });
    } catch (err) {
      console.error('[GitHubController.handleOAuthCallback]', err);
      return res.status(500).json({ error: err.message || 'OAuth callback failed.' });
    }
  },

  /**
   * POST /api/github/disconnect
   */
  async disconnect(req, res) {
    try {
      if (isDatabaseConnected() && req.user?.userId) {
        await User.findByIdAndUpdate(req.user.userId, {
          $unset: { githubToken: 1, githubUsername: 1, githubAvatar: 1, githubConnectedAt: 1 },
        });
      }
      return res.json({ success: true, connected: false });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * GET /api/github/status
   */
  async getStatus(req, res) {
    try {
      if (!isDatabaseConnected() || !req.user?.userId) {
        const fallback = process.env.GITHUB_TOKEN ? true : false;
        return res.json({
          connected: fallback,
          isGlobalFallback: fallback,
        });
      }

      const user = await User.findById(req.user.userId).lean();
      const token = user?.githubToken || process.env.GITHUB_TOKEN;

      if (!token) {
        return res.json({ connected: false });
      }

      // Check if token is still valid
      const validation = await GitHubService.validateToken(token);
      if (!validation.valid) {
        return res.json({ connected: false, error: 'Token expired or revoked.' });
      }

      return res.json({
        connected: true,
        githubUser: {
          username: validation.user.username,
          name: validation.user.name,
          avatarUrl: validation.user.avatarUrl,
          profileUrl: validation.user.profileUrl,
          scopes: validation.user.scopes,
        },
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * GET /api/github/repos
   */
  async listRepos(req, res) {
    try {
      const token = await GitHubController._getUserToken(req.user?.userId);
      if (!token) {
        return res.status(401).json({
          error: 'GITHUB_NOT_CONNECTED',
          message: 'Please connect your GitHub account or provide a GitHub token to browse repositories.',
        });
      }

      const { search = '', page = 1, perPage = 100 } = req.query;
      const repos = await GitHubService.listRepositories(token, {
        page: parseInt(page, 10),
        perPage: parseInt(perPage, 10),
        search: String(search),
      });

      return res.json({ repos, total: repos.length });
    } catch (err) {
      console.error('[GitHubController.listRepos]', err);
      if (err.code === 'RATE_LIMIT_EXCEEDED') {
        return res.status(429).json({ error: err.message });
      }
      return res.status(500).json({ error: err.message || 'Failed to list GitHub repositories.' });
    }
  },

  /**
   * GET /api/github/repos/:owner/:repo/branches
   */
  async listBranches(req, res) {
    try {
      const { owner, repo } = req.params;
      const token = await GitHubController._getUserToken(req.user?.userId);
      const branches = await GitHubService.listBranches(token, owner, repo);
      return res.json({ branches });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * GET /api/github/repos/:owner/:repo/commits
   */
  async listCommits(req, res) {
    try {
      const { owner, repo } = req.params;
      const { branch = 'main' } = req.query;
      const token = await GitHubController._getUserToken(req.user?.userId);
      const commits = await GitHubService.listCommits(token, owner, repo, String(branch));
      return res.json({ commits });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  },

  /**
   * POST /api/github/import
   * Imports a selected GitHub repository into the user's projects/agents.
   */
  async importRepo(req, res) {
    try {
      const {
        owner,
        repo,
        branch = 'main',
        commitHash = '',
        commitMessage = '',
        isPrivate = false,
      } = req.body || {};

      if (!owner || !repo) {
        return res.status(400).json({ error: 'Owner and repo name are required.' });
      }

      const token = await GitHubController._getUserToken(req.user?.userId);
      const repoUrl = `https://github.com/${owner}/${repo}`;
      const fullName = `${owner}/${repo}`;

      // Fetch repo metadata from GitHub
      let repoMeta = {};
      try {
        repoMeta = await GitHubService.getRepoMetadata(token, owner, repo);
      } catch {
        repoMeta = { name: repo, description: '', language: 'Unknown' };
      }

      const defaultBranch = repoMeta.default_branch || 'main';
      const effectiveBranch = branch || defaultBranch;

      // If no commit provided, grab latest commit for the branch
      let effectiveCommit = commitHash;
      let effectiveMessage = commitMessage;
      if (!effectiveCommit) {
        try {
          const commits = await GitHubService.listCommits(token, owner, repo, effectiveBranch);
          if (commits.length > 0) {
            effectiveCommit = commits[0].sha;
            effectiveMessage = commits[0].message;
          }
        } catch { /* proceed without commit hash */ }
      }

      let project = null;
      if (isDatabaseConnected()) {
        project = await Agent.findOneAndUpdate(
          {
            userId: req.user.userId,
            fullName,
          },
          {
            name: fullName,
            owner,
            repoName: repo,
            fullName,
            description: repoMeta.description || `Imported GitHub repository: ${fullName}`,
            domain: repoMeta.language || 'Universal AI Agent',
            repoUrl,
            defaultBranch,
            branch: effectiveBranch,
            commitHash: effectiveCommit || '',
            commitMessage: effectiveMessage || '',
            language: repoMeta.language || 'Unknown',
            isPrivate: repoMeta.private ?? isPrivate,
            source: 'github',
            agentType: 'repository',
            status: 'READY',
            analysisStatus: 'IDLE',
            userId: req.user.userId,
            organizationId: req.user.organizationId || null,
          },
          { upsert: true, new: true }
        );
      } else {
        project = {
          _id: `agent_${Date.now()}`,
          name: fullName,
          fullName,
          owner,
          repoName: repo,
          repoUrl,
          branch: effectiveBranch,
          commitHash: effectiveCommit,
          language: repoMeta.language,
          isPrivate,
          analysisStatus: 'IDLE',
          status: 'READY',
        };
      }

      return res.status(201).json({
        success: true,
        message: `Successfully imported ${fullName}`,
        project,
      });
    } catch (err) {
      console.error('[GitHubController.importRepo]', err);
      return res.status(500).json({ error: err.message || 'Failed to import repository.' });
    }
  },
};
