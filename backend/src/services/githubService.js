/**
 * GitHub Integration Service
 * Manages GitHub OAuth, personal access tokens, repository listing,
 * branch and commit selection, and secure file tree retrieval.
 * Tokens are never transmitted to frontend clients.
 */

const GITHUB_API_BASE = 'https://api.github.com';

export class GitHubService {
  /**
   * Helper to perform GitHub API requests with standard headers
   */
  static async _request(endpoint, token = null, options = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `${GITHUB_API_BASE}${endpoint}`;
    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'SSS-Agent-Reliability-Engine',
      ...(token ? { 'Authorization': `Bearer ${token.trim()}` } : {}),
      ...(options.headers || {}),
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 15000);

    try {
      const response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });

      // Check rate limit headers
      const remaining = response.headers.get('x-ratelimit-remaining');
      const resetTime = response.headers.get('x-ratelimit-reset');
      if (response.status === 403 && remaining === '0') {
        const resetDate = resetTime ? new Date(parseInt(resetTime, 10) * 1000).toLocaleTimeString() : 'soon';
        const err = new Error(`GitHub API rate limit exceeded. Resets at ${resetDate}.`);
        err.code = 'RATE_LIMIT_EXCEEDED';
        throw err;
      }

      return response;
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Validates a GitHub token (PAT or OAuth token) and returns user profile.
   */
  static async validateToken(token) {
    if (!token || typeof token !== 'string' || !token.trim()) {
      return { valid: false, error: 'Token is required.' };
    }

    try {
      const resp = await this._request('/user', token);
      if (!resp.ok) {
        if (resp.status === 401) {
          return { valid: false, error: 'Invalid or expired GitHub Personal Access Token. Please check that the token was copied correctly and has the "repo" and "read:user" scopes.' };
        }
        return { valid: false, error: `GitHub API error: ${resp.statusText}` };
      }

      const userData = await resp.json();
      const scopes = resp.headers.get('x-oauth-scopes') || '';

      let email = userData.email;
      if (!email && token) {
        try {
          const emailResp = await this._request('/user/emails', token);
          if (emailResp.ok) {
            const emails = await emailResp.json();
            const primary = emails.find(e => e.primary && e.verified) || emails.find(e => e.verified) || emails[0];
            if (primary) email = primary.email;
          }
        } catch { /* proceed without private email */ }
      }

      return {
        valid: true,
        user: {
          username: userData.login,
          name: userData.name || userData.login,
          avatarUrl: userData.avatar_url,
          profileUrl: userData.html_url,
          email: email || `${userData.login}@users.noreply.github.com`,
          scopes: scopes.split(',').map(s => s.trim()).filter(Boolean),
        },
      };
    } catch (err) {
      return { valid: false, error: err.message };
    }
  }

  /**
   * Builds the GitHub OAuth authorization URL
   */
  static getOAuthUrl(state = '', forcePrompt = false) {
    const clientId = process.env.GITHUB_CLIENT_ID;
    if (!clientId) return null;
    const redirectUri = process.env.GITHUB_REDIRECT_URI || `${process.env.FRONTEND_URL || 'http://localhost:5173'}/`;
    const scope = 'repo,read:user';
    const promptQuery = forcePrompt ? '&prompt=select_account' : '';
    return `https://github.com/login/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scope}&state=${state}${promptQuery}`;
  }

  /**
   * Exchanges an OAuth temporary code for an access token
   */
  static async exchangeOAuthCode(code) {
    const clientId = process.env.GITHUB_CLIENT_ID;
    const clientSecret = process.env.GITHUB_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      throw new Error('GitHub OAuth credentials (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET) are not configured.');
    }

    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to exchange GitHub OAuth code: ${response.statusText}`);
    }

    const data = await response.json();
    if (data.error) {
      throw new Error(data.error_description || data.error);
    }

    return data.access_token;
  }

  /**
   * Lists repositories the user has access to.
   */
  static async listRepositories(token, { page = 1, perPage = 100, search = '' } = {}) {
    const endpoint = `/user/repos?sort=updated&direction=desc&per_page=${perPage}&page=${page}&affiliation=owner,collaborator,organization_member`;
    const resp = await this._request(endpoint, token);

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      throw new Error(errBody.message || `Failed to fetch repositories (${resp.status})`);
    }

    const repos = await resp.json();
    const mapped = repos.map(r => ({
      id: r.id,
      name: r.name,
      fullName: r.full_name,
      owner: r.owner.login,
      ownerAvatar: r.owner.avatar_url,
      isPrivate: r.private,
      description: r.description,
      defaultBranch: r.default_branch || 'main',
      language: r.language || 'Unknown',
      stars: r.stargazers_count,
      updatedAt: r.updated_at,
      htmlUrl: r.html_url,
      cloneUrl: r.clone_url,
    }));

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      return mapped.filter(r =>
        r.name.toLowerCase().includes(q) ||
        r.fullName.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q))
      );
    }

    return mapped;
  }

  /**
   * Lists branches for a repository
   */
  static async listBranches(token, owner, repo) {
    const resp = await this._request(`/repos/${owner}/${repo}/branches?per_page=100`, token);
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.message || `Failed to fetch branches for ${owner}/${repo}`);
    }
    const branches = await resp.json();
    return branches.map(b => ({
      name: b.name,
      commitSha: b.commit?.sha,
      protected: b.protected,
    }));
  }

  /**
   * Lists recent commits for a repository and branch
   */
  static async listCommits(token, owner, repo, branch = 'main') {
    const resp = await this._request(`/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=25`, token);
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.message || `Failed to fetch commits for ${owner}/${repo}`);
    }
    const commits = await resp.json();
    return commits.map(c => ({
      sha: c.sha,
      shortSha: c.sha.substring(0, 7),
      message: (c.commit?.message || '').split('\n')[0],
      author: c.commit?.author?.name || c.author?.login || 'Unknown',
      date: c.commit?.author?.date || c.commit?.committer?.date,
    }));
  }

  /**
   * Fetches repository git tree recursively for static analysis
   */
  static async fetchFileTree(token, owner, repo, commitOrBranch = 'main') {
    const resp = await this._request(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(commitOrBranch)}?recursive=1`, token);
    if (!resp.ok) {
      // Fallback: try default branch if specific branch/commit 404s
      const fallbackResp = await this._request(`/repos/${owner}/${repo}/git/trees/main?recursive=1`, token);
      if (fallbackResp.ok) {
        const data = await fallbackResp.json();
        return data.tree || [];
      }
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.message || `Failed to fetch file tree for ${owner}/${repo}`);
    }
    const data = await resp.json();
    return data.tree || [];
  }

  /**
   * Fetches raw file content from GitHub without executing code
   */
  static async fetchRawFile(token, owner, repo, filePath, ref = 'main') {
    const resp = await this._request(
      `/repos/${owner}/${repo}/contents/${filePath}?ref=${encodeURIComponent(ref)}`,
      token,
      { headers: { 'Accept': 'application/vnd.github.v3.raw' } }
    );
    if (!resp.ok) {
      return null;
    }
    return await resp.text();
  }

  /**
   * Fetches repository overview metadata
   */
  static async getRepoMetadata(token, owner, repo) {
    const resp = await this._request(`/repos/${owner}/${repo}`, token);
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.message || `Repository ${owner}/${repo} not found`);
    }
    return await resp.json();
  }
}
