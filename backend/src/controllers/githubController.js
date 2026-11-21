import jwt from 'jsonwebtoken';
import { GitHubService } from '../services/githubService.js';
import { User, Agent } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';
import { onboardedAgentsRegistry } from './agentController.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_development_jwt_secret_123!';

// In-memory fallback map for active GitHub tokens by userId
const inMemoryGitHubTokens = new Map();

function extractUserId(req) {
  if (req?.user?.userId) return req.user.userId;
  const auth = req?.headers?.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(auth.split(' ')[1], JWT_SECRET);
      return decoded.userId;
    } catch {
      /* ignore invalid token */
    }
  }
  return null;
}

export const GitHubController = {
  /**
   * Helper to retrieve the current user's GitHub token
   */
  async _getUserToken(userId) {
    if (!userId) return process.env.GITHUB_TOKEN || null;

    if (isDatabaseConnected()) {
      try {
        const user = await User.findById(userId).select('+githubToken').lean();
        if (user?.githubToken) return user.githubToken;
      } catch (err) {
        console.warn('[GitHubController._getUserToken] DB lookup error:', err.message);
      }
    }

    const mem = inMemoryGitHubTokens.get(String(userId));
    if (mem?.token) return mem.token;

    return process.env.GITHUB_TOKEN || null;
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
      if (!validation.valid || !validation.user) {
        return res.status(401).json({ error: validation.error || 'Invalid GitHub token.' });
      }

      const userId = extractUserId(req);

      if (userId) {
        inMemoryGitHubTokens.set(String(userId), { token: token.trim(), user: validation.user });
      }

      if (isDatabaseConnected() && userId) {
        await User.findByIdAndUpdate(userId, {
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
          login: validation.user.username,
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
      const userId = extractUserId(req) || '';
      const url = GitHubService.getOAuthUrl(userId);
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
      const { code, state } = req.body || {};
      if (!code) {
        return res.status(400).json({ error: 'Authorization code is required.' });
      }

      const token = await GitHubService.exchangeOAuthCode(code);
      const validation = await GitHubService.validateToken(token);

      if (!validation.valid || !validation.user) {
        return res.status(401).json({ error: validation.error || 'Exchanged token is invalid.' });
      }

      const userId = extractUserId(req) || state;

      if (userId) {
        inMemoryGitHubTokens.set(String(userId), { token, user: validation.user });
      }

      if (isDatabaseConnected() && userId) {
        await User.findByIdAndUpdate(userId, {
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
          login: validation.user.username,
          name: validation.user.name,
          avatarUrl: validation.user.avatarUrl,
          profileUrl: validation.user.profileUrl,
          scopes: validation.user.scopes,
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
      const userId = extractUserId(req);

      if (userId) {
        inMemoryGitHubTokens.delete(String(userId));
      }

      if (isDatabaseConnected() && userId) {
        await User.findByIdAndUpdate(userId, {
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
      const userId = extractUserId(req);
      let token = null;

      if (isDatabaseConnected() && userId) {
        const user = await User.findById(userId).select('+githubToken').lean();
        token = user?.githubToken;
      }

      if (!token && userId) {
        const mem = inMemoryGitHubTokens.get(String(userId));
        if (mem?.token) token = mem.token;
      }

      if (!token) {
        token = process.env.GITHUB_TOKEN || null;
      }

      if (!token) {
        return res.json({ connected: false });
      }

      // Check if token is still valid
      const validation = await GitHubService.validateToken(token);
      if (!validation.valid || !validation.user) {
        if (isDatabaseConnected() && userId) {
          await User.findByIdAndUpdate(userId, {
            $unset: { githubToken: 1, githubUsername: 1, githubAvatar: 1, githubConnectedAt: 1 },
          }).catch(() => {});
        }
        if (userId) inMemoryGitHubTokens.delete(String(userId));
        return res.json({ connected: false, error: 'Token expired or revoked.' });
      }

      return res.json({
        connected: true,
        githubUser: {
          username: validation.user.username,
          login: validation.user.username,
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
      const userId = extractUserId(req);
      const token = await GitHubController._getUserToken(userId);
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
      const userId = extractUserId(req);
      const token = await GitHubController._getUserToken(userId);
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
      const userId = extractUserId(req);
      const token = await GitHubController._getUserToken(userId);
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
      let {
        owner,
        repo,
        fullName,
        repoUrl,
        branch = 'main',
        commitHash = '',
        commitMessage = '',
        isPrivate = false,
        projectName,
        rootDirectory,
      } = req.body || {};

      // Parse owner and repo from fullName or repoUrl if not provided directly
      if ((!owner || !repo) && fullName) {
        const parts = fullName.split('/');
        owner = owner || parts[0];
        repo = repo || parts[1];
      }
      if ((!owner || !repo) && repoUrl) {
        const match = repoUrl.match(/github\.com\/([^/]+)\/([^/\s#?]+)/i);
        if (match) {
          owner = owner || match[1];
          repo = repo || match[2].replace(/\.git$/, '');
        }
      }
      if (!fullName && owner && repo) {
        fullName = `${owner}/${repo}`;
      }

      if (!owner || !repo) {
        return res.status(400).json({ error: 'Owner and repository name are required.' });
      }

      const userId = extractUserId(req);
      const token = await GitHubController._getUserToken(userId);
      repoUrl = repoUrl || `https://github.com/${owner}/${repo}`;
      fullName = fullName || `${owner}/${repo}`;

      // Fetch repo metadata from GitHub (if possible; otherwise fallback gracefully)
      let repoMeta = {};
      try {
        repoMeta = await GitHubService.getRepoMetadata(token, owner, repo);
      } catch {
        repoMeta = { name: repo, description: '', language: 'Universal' };
      }

      const defaultBranch = repoMeta.default_branch || 'main';
      const effectiveBranch = branch || defaultBranch;

      // If no commit provided, grab latest commit for the branch
      let effectiveCommit = commitHash;
      let effectiveMessage = commitMessage;
      if (!effectiveCommit && token) {
        try {
          const commits = await GitHubService.listCommits(token, owner, repo, effectiveBranch);
          if (commits.length > 0) {
            effectiveCommit = commits[0].sha;
            effectiveMessage = commits[0].message;
          }
        } catch { /* proceed without commit hash */ }
      }

      let project = null;
      if (isDatabaseConnected() && userId) {
        project = await Agent.findOneAndUpdate(
          {
            userId,
            fullName,
          },
          {
            name: projectName || fullName,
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
            language: repoMeta.language || 'Universal',
            isPrivate: repoMeta.private ?? isPrivate,
            source: 'github',
            agentType: 'repository',
            status: 'READY',
            analysisStatus: 'READY',
            userId,
            organizationId: req.user?.organizationId || null,
          },
          { upsert: true, new: true }
        );
      } else {
        project = {
          _id: `agent_${Date.now()}`,
          id: `agent_${Date.now()}`,
          name: projectName || fullName,
          fullName,
          owner,
          repoName: repo,
          repoUrl,
          branch: effectiveBranch,
          commitHash: effectiveCommit,
          language: repoMeta.language || 'Universal',
          isPrivate,
          analysisStatus: 'READY',
          status: 'READY',
          userId,
        };
      }

      const agentId = (project._id || project.id || '').toString();
      onboardedAgentsRegistry.set(agentId, {
        id: agentId,
        agentId,
        name: project.name || fullName,
        fullName: project.fullName || fullName,
        owner,
        repoName: repo,
        repoUrl,
        branch: effectiveBranch,
        commitHash: effectiveCommit,
        language: project.language || 'Universal',
        status: 'READY',
        analysisStatus: 'READY',
        userId: req.user?.userId,
      });

      return res.status(201).json({
        success: true,
        message: `Successfully imported ${fullName}`,
        project,
        agent: project,
      });
    } catch (err) {
      console.error('[GitHubController.importRepo]', err);
      return res.status(500).json({ error: err.message || 'Failed to import repository.' });
    }
  },
};
