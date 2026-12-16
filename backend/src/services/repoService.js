import fs from 'fs';
import path from 'path';
import os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';
import { ProjectDiscoveryService, RuntimeResolver, EnvironmentManager } from './sandbox/index.js';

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
    const token = options.token ? String(options.token).trim() : null;

    if (branch && !/^[a-zA-Z0-9._\-/]+$/.test(branch)) {
      throw new Error(`Invalid branch name format: "${branch}"`);
    }

    const workspaceId = `agent_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const baseWorkspaceDir = path.join(os.tmpdir(), 's3-agent-workspaces');
    const targetDir = path.join(baseWorkspaceDir, workspaceId);

    fs.mkdirSync(targetDir, { recursive: true });

    try {
      console.log(`[repoService] Cloning GitHub repository ${owner}/${repoName}${branch ? ` (branch: ${branch})` : ''} into isolated workspace ${workspaceId}...`);

      const branchArg = branch ? `--branch "${branch}"` : '';
      const cloneSource = token
        ? `https://x-access-token:${encodeURIComponent(token)}@github.com/${owner}/${repoName}.git`
        : cleanUrl;
      const cloneCmd = `git clone --depth 1 ${branchArg} "${cloneSource}" "${targetDir}"`;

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
   * Universal runtime and entrypoint detection using generic recursive project discovery.
   */
  static async detectRuntime(repoDir) {
    try {
      const discovery = await ProjectDiscoveryService.discoverProjects(repoDir);
      const primary = discovery.primaryProject;

      if (!primary || primary.ecosystem === 'unknown') {
        return { runtime: 'unknown', entrypoint: null, discovery };
      }

      const entrypoint = primary.entrypointCandidates[0] || primary.main || null;
      return {
        runtime: primary.ecosystem,
        entrypoint,
        discovery,
      };
    } catch (err) {
      console.warn('[repoService] Runtime detection fallback:', err.message);
      return { runtime: 'unknown', entrypoint: null };
    }
  }

  /**
   * Prepares the agent workspace: executes generic dependency installation or build step.
   * Leverages adaptive EnvironmentManager and ProjectDiscovery across any repository structure.
   * @param {string} targetDir
   * @param {object} manifest
   * @param {object} options - { installDependencies, runBuild }
   */
  static async prepareWorkspace(targetDir, manifest = {}, options = {}) {
    if (!targetDir || !fs.existsSync(targetDir)) {
      throw new Error(`Target directory does not exist: ${targetDir}`);
    }

    if (options.installDependencies) {
      try {
        const discovery = await ProjectDiscoveryService.discoverProjects(targetDir);
        console.log(`[repoService] Discovered ${discovery.projects.length} project(s) in workspace.`);

        for (const project of discovery.projects) {
          console.log(`[repoService] Preparing project environment for "${project.relativePath}" (${project.ecosystem})...`);
          const prepRes = await EnvironmentManager.prepareProject(project, {
            timeoutMs: 120000,
            logger: (msg) => console.log(msg),
          });
          if (prepRes.status === 'DEPENDENCY_INSTALLATION_FAILED') {
            console.warn(`[repoService] Dependency warning in ${project.relativePath}: ${prepRes.error}`);
          }
        }
      } catch (err) {
        console.warn(`[repoService] Adaptive workspace preparation warning:`, err.message);
      }
    }

    if (options.runBuild && manifest.buildCommand) {
      try {
        await execAsync(manifest.buildCommand, { cwd: targetDir, timeout: 60000 });
      } catch (err) {
        console.warn(`[repoService] Build command warning: ${err.message}`);
      }
    }

    return { success: true };
  }

  /**
   * Reads current HEAD commit hash & subject from a workspace directory.
   */
  static async getWorkspaceCommit(workspaceDir) {
    if (!workspaceDir || !fs.existsSync(path.join(workspaceDir, '.git'))) {
      return { commitHash: '', commitMessage: '' };
    }
    try {
      const [{ stdout: shaOut }, { stdout: msgOut }] = await Promise.all([
        execAsync('git rev-parse HEAD', { cwd: workspaceDir, timeout: 5000 }),
        execAsync('git log -1 --pretty=%s', { cwd: workspaceDir, timeout: 5000 }).catch(() => ({ stdout: '' })),
      ]);
      return {
        commitHash: shaOut.trim(),
        commitMessage: msgOut.trim(),
      };
    } catch {
      return { commitHash: '', commitMessage: '' };
    }
  }

  /**
   * Synchronizes a connected repository workspace with the latest code from the selected branch,
   * re-analyzes the codebase, and updates/rebuilds dependencies inside the sandbox workspace.
   */
  static async syncRepoWorkspace({ workspaceDir, repoUrl, branch = 'main', token = null } = {}) {
    const cleanBranch = (branch && /^[a-zA-Z0-9._\-/]+$/.test(branch.trim())) ? branch.trim() : 'main';
    let targetDir = workspaceDir;
    let syncedViaReset = false;

    if (targetDir && fs.existsSync(path.join(targetDir, '.git'))) {
      try {
        if (token && repoUrl && repoUrl.includes('github.com')) {
          const parsed = RepoService.validateGitHubUrl(repoUrl);
          if (parsed.valid) {
            const authUrl = `https://x-access-token:${encodeURIComponent(token.trim())}@github.com/${parsed.owner}/${parsed.repo}.git`;
            await execAsync(`git remote set-url origin "${authUrl}"`, { cwd: targetDir, timeout: 5000 }).catch(() => {});
          }
        }
        await execAsync(`git fetch origin "${cleanBranch}" --depth=1`, {
          cwd: targetDir,
          timeout: 30000,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
        await execAsync(`git reset --hard "origin/${cleanBranch}"`, {
          cwd: targetDir,
          timeout: 15000,
        });
        syncedViaReset = true;
      } catch (fetchErr) {
        console.warn(`[repoService.syncRepoWorkspace] Fetch/reset fallback triggered for ${targetDir}: ${fetchErr.message}`);
      }
    }

    if (!syncedViaReset && (!targetDir || !fs.existsSync(targetDir))) {
      if (repoUrl && /github\.com/i.test(repoUrl)) {
        const cloned = await RepoService.cloneRepo(repoUrl, { branch: cleanBranch, token });
        targetDir = cloned.targetDir;
      } else if (repoUrl && (repoUrl.startsWith('file://') || fs.existsSync(repoUrl))) {
        const wsId = `agent_sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const dest = path.join(os.tmpdir(), 's3-agent-workspaces', wsId);
        fs.mkdirSync(dest, { recursive: true });
        await execAsync(`git clone --depth 1 --branch "${cleanBranch}" "${repoUrl}" "${dest}"`, {
          timeout: 30000,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        });
        targetDir = dest;
      } else {
        throw new Error('Cannot synchronize repository: missing valid workspace directory or repository URL.');
      }
    }

    const { commitHash, commitMessage } = await RepoService.getWorkspaceCommit(targetDir);
    const { AgentAnalyzer } = await import('./agentAnalyzer.js');
    const freshManifest = await AgentAnalyzer.analyze(targetDir, { repoUrl: repoUrl || '', branch: cleanBranch });
    await RepoService.prepareWorkspace(targetDir, freshManifest, {
      installDependencies: true,
      runBuild: Boolean(freshManifest.buildCommand),
    });

    return {
      workspaceDir: targetDir,
      branch: cleanBranch,
      commitHash,
      commitMessage,
      manifest: freshManifest,
      syncedAt: new Date().toISOString(),
    };
  }
}

export default RepoService;
