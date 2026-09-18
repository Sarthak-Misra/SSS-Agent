import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export class RepoService {
  /**
   * Validates a repository URL.
   */
  static validateUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const parsed = new URL(url.trim());
      return parsed.hostname.includes('github.com') || parsed.hostname.includes('gitlab.com');
    } catch {
      return false;
    }
  }

  /**
   * Clones a repository into an isolated temporary workspace.
   */
  static async cloneRepo(repoUrl, options = {}) {
    if (!RepoService.validateUrl(repoUrl)) {
      throw new Error(`Invalid repository URL: ${repoUrl}`);
    }

    const cleanUrl = repoUrl.trim();
    const repoName = cleanUrl.split('/').pop().replace(/\.git$/, '') || 'agent-repo';
    const workspaceId = `repo_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const targetDir = path.join(os.tmpdir(), 's3-agent-workspaces', workspaceId);

    fs.mkdirSync(targetDir, { recursive: true });

    // Sanitize URL for cloning — never embed tokens in logs
    const token = options.token || process.env.GITHUB_TOKEN;
    let cloneUrl = cleanUrl;
    if (token) {
      const u = new URL(cleanUrl);
      u.username = token;
      cloneUrl = u.toString();
    }

    try {
      console.log(`[repoService] Cloning repository ${repoName} into sandbox workspace...`);
      // Shallow clone with depth 1
      await execAsync(`git clone --depth 1 "${cloneUrl}" "${targetDir}"`, {
        timeout: 30000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      });

      const runtimeInfo = await RepoService.detectRuntime(targetDir);

      return {
        targetDir,
        workspaceId,
        repoName,
        runtime: runtimeInfo.runtime,
        entrypoint: runtimeInfo.entrypoint,
        cleanup: async () => {
          try {
            fs.rmSync(targetDir, { recursive: true, force: true });
          } catch (err) {
            console.warn(`[repoService] Cleanup error for ${targetDir}:`, err.message);
          }
        },
      };
    } catch (err) {
      // Clean up directory on failure
      try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch { /* ignore */ }
      const safeMessage = err.message.replace(/https:\/\/[^@]+@/g, 'https://***@');
      throw new Error(`Failed to clone repository: ${safeMessage}`);
    }
  }

  /**
   * Detects whether a repository is Node.js, Python, or unknown.
   */
  static async detectRuntime(repoDir) {
    const hasPackageJson = fs.existsSync(path.join(repoDir, 'package.json'));
    const hasRequirementsTxt = fs.existsSync(path.join(repoDir, 'requirements.txt'));
    const hasPyproject = fs.existsSync(path.join(repoDir, 'pyproject.toml'));

    if (hasPackageJson) {
      let entrypoint = 'agent.js';
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8'));
        entrypoint = pkg.main || 'index.js';
      } catch { /* ignore */ }
      return { runtime: 'node', entrypoint };
    }

    if (hasRequirementsTxt || hasPyproject) {
      const entrypoint = fs.existsSync(path.join(repoDir, 'agent.py')) ? 'agent.py' : 'main.py';
      return { runtime: 'python', entrypoint };
    }

    return { runtime: 'unknown', entrypoint: null };
  }
}
