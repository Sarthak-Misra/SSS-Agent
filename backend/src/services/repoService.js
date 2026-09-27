import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export class RepoService {
  /**
   * Validates a public GitHub repository URL.
   * Only public GitHub repositories are accepted.
   * @param {string} url
   * @returns {{ valid: boolean, owner?: string, repo?: string, cleanUrl?: string, error?: string }}
   */
  static validateGitHubUrl(url) {
    if (!url || typeof url !== 'string' || !url.trim()) {
      return { valid: false, error: 'Repository URL is required.' };
    }

    const trimmed = url.trim();

    // Check protocol and hostname
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { valid: false, error: 'Invalid URL protocol. Only HTTP and HTTPS GitHub URLs are supported.' };
      }

      const host = parsed.hostname.toLowerCase();
      if (host !== 'github.com' && host !== 'www.github.com') {
        return { valid: false, error: 'Only public GitHub repositories (https://github.com/...) are supported.' };
      }

      // Check path structure: /owner/repo
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length < 2) {
        return { valid: false, error: 'Invalid GitHub repository URL. Must be in the format: https://github.com/owner/repository' };
      }

      const owner = segments[0];
      const repo = segments[1].replace(/\.git$/, '');

      if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
        return { valid: false, error: 'Invalid characters in GitHub repository owner or repository name.' };
      }

      const cleanUrl = `https://github.com/${owner}/${repo}`;
      return { valid: true, owner, repo, cleanUrl };
    } catch {
      return { valid: false, error: 'Invalid URL format. Please provide a valid public GitHub URL.' };
    }
  }

  /**
   * Generic repository URL validator for backwards compatibility.
   */
  static validateUrl(url) {
    return RepoService.validateGitHubUrl(url).valid;
  }

  /**
   * Clones a public GitHub repository into an isolated temporary workspace.
   * Untrusted code is never executed during cloning or workspace setup.
   *
   * @param {string} repoUrl
   * @param {object} options - { branch }
   * @returns {Promise<{ targetDir, workspaceId, repoName, owner, branch, cleanup }>}
   */
  static async cloneRepo(repoUrl, options = {}) {
    const validation = RepoService.validateGitHubUrl(repoUrl);
    if (!validation.valid) {
      throw new Error(validation.error || `Invalid GitHub repository URL: ${repoUrl}`);
    }

    const cleanUrl = validation.cleanUrl;
    const repoName = validation.repo;
    const owner = validation.owner;
    const branch = options.branch ? options.branch.trim() : null;

    if (branch && !/^[a-zA-Z0-9._\-/]+$/.test(branch)) {
      throw new Error(`Invalid branch name format: "${branch}"`);
    }

    const workspaceId = `agent_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const baseWorkspaceDir = path.join(os.tmpdir(), 's3-agent-workspaces');
    const targetDir = path.join(baseWorkspaceDir, workspaceId);

    fs.mkdirSync(targetDir, { recursive: true });

    try {
      console.log(`[repoService] Cloning public GitHub repository ${owner}/${repoName}${branch ? ` (branch: ${branch})` : ''} into isolated workspace ${workspaceId}...`);

      const branchArg = branch ? `--branch "${branch}"` : '';
      const cloneCmd = `git clone --depth 1 ${branchArg} "${cleanUrl}" "${targetDir}"`;

      await execAsync(cloneCmd, {
        timeout: 45000,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0', // Do not prompt for interactive password
        },
      });

      // Detect the active branch if not explicitly provided
      let effectiveBranch = branch;
      if (!effectiveBranch) {
        try {
          const { stdout: branchOut } = await execAsync('git branch --show-current', { cwd: targetDir });
          effectiveBranch = branchOut.trim() || 'main';
        } catch {
          effectiveBranch = 'main';
        }
      }

      console.log(`[repoService] Repository cloned successfully into ${targetDir}`);

      const runtimeInfo = await RepoService.detectRuntime(targetDir);

      return {
        targetDir,
        workspaceId,
        repoName,
        owner,
        branch: effectiveBranch,
        cleanUrl,
        runtime: runtimeInfo.runtime,
        entrypoint: runtimeInfo.entrypoint,
        cleanup: async () => {
          return RepoService.cleanupWorkspace(targetDir);
        },
      };
    } catch (err) {
      // Clean up directory on failure
      try {
        fs.rmSync(targetDir, { recursive: true, force: true });
      } catch { /* ignore */ }

      const rawMsg = err.message || '';

      if (rawMsg.includes('Remote branch') || rawMsg.includes('not found in upstream') || rawMsg.includes('could not find remote branch')) {
        throw new Error(`Branch "${branch}" not found in repository ${owner}/${repoName}.`);
      }

      if (rawMsg.includes('Repository not found') || rawMsg.includes('Authentication failed') || rawMsg.includes('could not read Username') || rawMsg.includes('terminal prompts disabled')) {
        throw new Error(`Repository does not exist, is private, or requires authentication. Only public GitHub repositories are supported.`);
      }

      if (rawMsg.includes('timed out') || rawMsg.includes('timeout')) {
        throw new Error(`Git clone operation timed out after 45 seconds.`);
      }

      const safeMessage = rawMsg.replace(/https:\/\/[^@]+@/g, 'https://***@');
      throw new Error(`Failed to clone repository: ${safeMessage}`);
    }
  }

  /**
   * Safely deletes an isolated temporary workspace directory.
   * @param {string} workspaceDir
   */
  static async cleanupWorkspace(workspaceDir) {
    if (!workspaceDir || typeof workspaceDir !== 'string') return;
    try {
      const resolved = path.resolve(workspaceDir);
      const baseDir = path.resolve(os.tmpdir(), 's3-agent-workspaces');
      // Safety guard: only delete directories located inside s3-agent-workspaces
      if (resolved.startsWith(baseDir) && resolved !== baseDir) {
        fs.rmSync(resolved, { recursive: true, force: true });
        console.log(`[repoService] Cleaned up workspace: ${resolved}`);
      } else {
        console.warn(`[repoService] Skipped cleanup of unsafe path: ${resolved}`);
      }
    } catch (err) {
      console.warn(`[repoService] Cleanup error for ${workspaceDir}:`, err.message);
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
      const candidatePy = ['agent.py', 'main.py', 'app.py', 'run.py'];
      const found = candidatePy.find(c => fs.existsSync(path.join(repoDir, c)));
      return { runtime: 'python', entrypoint: found || 'main.py' };
    }

    return { runtime: 'unknown', entrypoint: null };
  }

  /**
   * Prepares the agent workspace: executes dependency installation or build step if requested.
   * Untrusted install scripts (--ignore-scripts) are disabled for security.
   * @param {string} targetDir
   * @param {object} manifest
   * @param {object} options - { installDependencies, runBuild }
   */
  static async prepareWorkspace(targetDir, manifest = {}, options = {}) {
    if (!targetDir || !fs.existsSync(targetDir)) {
      throw new Error(`Target directory does not exist: ${targetDir}`);
    }

    if (options.installDependencies) {
      if (manifest.packageManager === 'npm' || fs.existsSync(path.join(targetDir, 'package.json'))) {
        try {
          await execAsync('npm install --ignore-scripts --no-audit --no-fund', { cwd: targetDir, timeout: 60000 });
        } catch (err) {
          const e = new Error(`Failed to install dependencies: ${err.message}`);
          e.code = 'DEPENDENCY_INSTALL_FAILED';
          throw e;
        }
      } else if ((manifest.language === 'Python' || manifest.runtime === 'python') && fs.existsSync(path.join(targetDir, 'requirements.txt'))) {
        try {
          const pyCmd = process.platform === 'win32' ? 'pip install -r requirements.txt' : 'pip3 install -r requirements.txt';
          await execAsync(pyCmd, { cwd: targetDir, timeout: 60000 });
        } catch (err) {
          const e = new Error(`Failed to install Python dependencies: ${err.message}`);
          e.code = 'DEPENDENCY_INSTALL_FAILED';
          throw e;
        }
      }
    }

    if (options.runBuild && manifest.buildCommand) {
      try {
        await execAsync(manifest.buildCommand, { cwd: targetDir, timeout: 60000 });
      } catch (err) {
        const e = new Error(`Build step failed: ${err.message}`);
        e.code = 'BUILD_FAILED';
        throw e;
      }
    }
    return { success: true };
  }
}

export default RepoService;
