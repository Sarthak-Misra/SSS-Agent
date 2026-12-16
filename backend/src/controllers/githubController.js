import jwt from 'jsonwebtoken';
import { GitHubService } from '../services/githubService.js';
import { User, Agent } from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';
import { onboardedAgentsRegistry, invalidateAgentCache } from './agentController.js';
import { ConfigurationRequirementDetector, SecureSecretVault } from '../services/sandbox/index.js';
import { AgentAnalyzer } from '../services/agentAnalyzer.js';
import { RepoService } from '../services/repoService.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_development_jwt_secret_123!';

// In-memory fallback map for active GitHub tokens by userId
const inMemoryGitHubTokens = new Map();

// Fast in-memory cache for GitHub repos (2-minute TTL per user)
const githubReposCache = new Map();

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
    if (isDatabaseConnected()) {
      try {
        if (userId) {
          const user = await User.findById(userId).select('+githubToken').lean();
          if (user?.githubToken) return user.githubToken;
        }
        // Fallback: Check any user in DB with an active GitHub token
        const anyUser = await User.findOne({ githubToken: { $exists: true, $ne: null } })
          .select('+githubToken')
          .sort({ githubConnectedAt: -1 })
          .lean();
        if (anyUser?.githubToken) return anyUser.githubToken;
      } catch (err) {
        console.warn('[GitHubController._getUserToken] DB lookup error:', err.message);
      }
    }

    if (userId) {
      const mem = inMemoryGitHubTokens.get(String(userId));
      if (mem?.token) return mem.token;
    }

    for (const mem of inMemoryGitHubTokens.values()) {
      if (mem?.token) return mem.token;
    }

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
        return res.status(422).json({ error: validation.error || 'GitHub rejected this Personal Access Token. Please verify token permissions.' });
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
      const forcePrompt = req.query.prompt === 'select_account' || req.query.force === 'true';
      const url = GitHubService.getOAuthUrl(userId, forcePrompt);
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

      // Keep token active in environment
      process.env.GITHUB_TOKEN = token;

      const userId = extractUserId(req) || state;

      if (userId) {
        inMemoryGitHubTokens.set(String(userId), { token, user: validation.user });
      }

      if (isDatabaseConnected()) {
        if (userId) {
          await User.findByIdAndUpdate(userId, {
            githubToken: token,
            githubUsername: validation.user.username,
            githubAvatar: validation.user.avatarUrl,
            githubConnectedAt: new Date(),
          });
        }
        // Also associate with any user matching this github username
        await User.updateMany(
          { githubUsername: validation.user.username },
          {
            githubToken: token,
            githubUsername: validation.user.username,
            githubAvatar: validation.user.avatarUrl,
            githubConnectedAt: new Date(),
          }
        ).catch(() => {});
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
      const token = await GitHubController._getUserToken(userId);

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

      // If current user is logged in and doesn't have githubToken saved on their document, link it now
      if (isDatabaseConnected() && userId) {
        User.findById(userId).select('+githubToken').then(async (u) => {
          if (u && !u.githubToken) {
            u.githubToken = token;
            u.githubUsername = validation.user.username;
            u.githubAvatar = validation.user.avatarUrl;
            u.githubConnectedAt = new Date();
            await u.save().catch(() => {});
          }
        }).catch(() => {});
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

      const { search = '', page = 1, perPage = 100, refresh } = req.query;
      const cacheKey = `${userId}_${page}_${perPage}_${search}`;
      if (refresh !== 'true') {
        const cached = githubReposCache.get(cacheKey);
        if (cached && Date.now() < cached.expiresAt) {
          return res.json({ repos: cached.repos, total: cached.repos.length, cached: true });
        }
      }

      const repos = await GitHubService.listRepositories(token, {
        page: parseInt(page, 10),
        perPage: parseInt(perPage, 10),
        search: String(search),
      });

      githubReposCache.set(cacheKey, { repos, expiresAt: Date.now() + 120000 }); // 2-min cache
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

      // Preserve any previously saved environment variables if re-importing this repo
      let existingEnv = {};
      const stableGithubRepoId = repoMeta.id ? String(repoMeta.id) : '';
      const normRepoUrl = String(repoUrl || '').trim().toLowerCase().replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
      let existingDoc = null;
      if (isDatabaseConnected() && userId) {
        try {
          const candidates = await Agent.find({
            userId,
            isArchived: { $ne: true },
            $or: [
              ...(stableGithubRepoId ? [{ githubRepoId: stableGithubRepoId }] : []),
              { fullName: new RegExp(`^${String(fullName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
              { repoUrl: new RegExp(`^${normRepoUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.git)?/?$`, 'i') },
            ],
          }).sort({ updatedAt: -1 }).lean();
          // Prefer the matching agent with the most configured credentials
          existingDoc = candidates.sort((a, b) => {
            const countA = Object.keys({ ...(a.manifest?.environment || {}), ...(a.environment || {}) }).length;
            const countB = Object.keys({ ...(b.manifest?.environment || {}), ...(b.environment || {}) }).length;
            return countB - countA;
          })[0] || null;
          if (existingDoc) {
            existingEnv = {
              ...(existingDoc.manifest?.environment || {}),
              ...(existingDoc.environment || {}),
            };
          }
        } catch { /* ignore */ }
      }

      // Clone repository into sandbox workspace for requirement analysis & execution (Section 1)
      let cloneResult = { targetDir: null, workspaceId: null };
      try {
        cloneResult = await RepoService.cloneRepo(repoUrl, { branch: effectiveBranch, token });
      } catch (cloneErr) {
        console.warn('[GitHubController.importRepo] Local workspace clone note:', cloneErr.message);
      }

      let analyzedManifest = null;
      let configSchema = null;
      let initialStatus = 'READY';
      if (cloneResult.targetDir) {
        try {
          analyzedManifest = await AgentAnalyzer.analyze(cloneResult.targetDir, {
            repoUrl,
            branch: effectiveBranch,
            environment: existingEnv,
          });
        } catch (analErr) {
          console.warn('[GitHubController.importRepo] AgentAnalyzer warning:', analErr.message);
        }

        try {
          configSchema = await ConfigurationRequirementDetector.detectRequirements(cloneResult.targetDir, {
            existingEnv,
          });
          if (configSchema.requiresUserInput) {
            initialStatus = 'CONFIGURATION_REQUIRED';
          }
        } catch (detErr) {
          console.warn('[GitHubController.importRepo] Requirement detection error:', detErr.message);
        }
      }

      const mergedManifest = {
        ...(analyzedManifest || {}),
        status: initialStatus,
        workspaceDir: cloneResult.targetDir,
        configurationSchema: configSchema,
        environment: existingEnv,
        missingVariables: configSchema?.requirements?.filter(r => r.required).map(r => r.key) || [],
      };

      let project = null;
      if (isDatabaseConnected() && userId) {
        const updatePayload = {
          name: existingDoc?.name || projectName || fullName,
          owner,
          repoName: repo,
          fullName,
          ...(stableGithubRepoId ? { githubRepoId: stableGithubRepoId } : {}),
          description: existingDoc?.crux?.projectPurpose || repoMeta.description || `Imported GitHub repository: ${fullName}`,
          domain: existingDoc?.crux?.domain || existingDoc?.domain || analyzedManifest?.framework || repoMeta.language || 'Universal AI Agent',
          repoUrl,
          defaultBranch,
          branch: effectiveBranch,
          commitHash: effectiveCommit || '',
          commitMessage: effectiveMessage || '',
          language: analyzedManifest?.language || repoMeta.language || 'Universal',
          runtime: analyzedManifest?.runtime || undefined,
          framework: analyzedManifest?.framework || undefined,
          entryPoint: analyzedManifest?.entryPoint || undefined,
          buildCommand: analyzedManifest?.buildCommand || undefined,
          startCommand: analyzedManifest?.startCommand || undefined,
          isPrivate: repoMeta.private ?? isPrivate,
          source: 'github',
          agentType: 'repository',
          workspaceDir: cloneResult.targetDir,
          workspaceId: cloneResult.workspaceId,
          status: initialStatus,
          analysisStatus: initialStatus,
          userId,
          organizationId: req.user?.organizationId || null,
          environment: existingEnv,
          manifest: mergedManifest,
          isArchived: false,
        };
        if (existingDoc?._id) {
          project = await Agent.findByIdAndUpdate(existingDoc._id, { $set: updatePayload }, { new: true });
        } else {
          project = await Agent.findOneAndUpdate({ userId, fullName }, updatePayload, { upsert: true, new: true });
        }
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
          language: analyzedManifest?.language || repoMeta.language || 'Universal',
          runtime: analyzedManifest?.runtime,
          framework: analyzedManifest?.framework,
          entryPoint: analyzedManifest?.entryPoint,
          startCommand: analyzedManifest?.startCommand,
          buildCommand: analyzedManifest?.buildCommand,
          isPrivate,
          analysisStatus: initialStatus,
          status: initialStatus,
          workspaceDir: cloneResult.targetDir,
          workspaceId: cloneResult.workspaceId,
          configurationSchema: configSchema,
          environment: existingEnv,
          manifest: mergedManifest,
          userId,
        };
      }

      const agentId = (project._id || project.id || '').toString();
      if (Object.keys(existingEnv).length > 0) {
        SecureSecretVault.storeSecrets(agentId, existingEnv);
      }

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
        runtime: project.runtime || analyzedManifest?.runtime,
        framework: project.framework || analyzedManifest?.framework,
        entryPoint: project.entryPoint || analyzedManifest?.entryPoint,
        startCommand: project.startCommand || analyzedManifest?.startCommand,
        buildCommand: project.buildCommand || analyzedManifest?.buildCommand,
        status: initialStatus,
        analysisStatus: initialStatus,
        workspaceDir: cloneResult.targetDir,
        workspaceId: cloneResult.workspaceId,
        environment: existingEnv,
        manifest: mergedManifest,
        envRequirements: mergedManifest.envRequirements || [],
        missingVariables: mergedManifest.missingVariables || [],
        userId: req.user?.userId,
      });

      invalidateAgentCache(userId);

      return res.status(201).json({
        success: true,
        agentId,
        status: initialStatus,
        requiresUserInput: Boolean(configSchema?.requiresUserInput),
        configurationSchema: configSchema,
        envRequirements: mergedManifest.envRequirements || [],
        missingVariables: mergedManifest.missingVariables || [],
        environment: existingEnv,
        message: initialStatus === 'CONFIGURATION_REQUIRED'
          ? `Repository imported and requires configuration: [${(configSchema?.requirements || []).filter(r => r.required).map(r => r.key).join(', ')}]`
          : `Successfully imported ${fullName}`,
        project,
        agent: project,
      });
    } catch (err) {
      console.error('[GitHubController.importRepo]', err);
      return res.status(500).json({ error: err.message || 'Failed to import repository.' });
    }
  },
};
