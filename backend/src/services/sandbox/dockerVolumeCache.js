/**
 * DockerVolumeCache
 *
 * Repository-independent native Linux Docker named-volume manager for Node.js `node_modules`.
 * Eliminates catastrophic Windows NTFS <-> WSL2/9p bind-mount I/O overhead (e.g., >90s imports)
 * while keeping full Docker container isolation and preventing cross-repo/cross-user cache contamination.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync, spawn } from 'child_process';

const inFlightInstalls = new Map(); // volumeName -> Promise

export class DockerVolumeCache {
  /**
   * Dynamically discovers Node.js package.json directories (root and up to depth 2).
   */
  static discoverNodeDirs(workspaceDir) {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) return [];
    const results = [];
    const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache']);

    const walk = (dir, depth = 0) => {
      if (depth > 2) return;
      const pkgPath = path.join(dir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const rel = path.relative(workspaceDir, dir).replace(/\\/g, '/');
        results.push({ absDir: dir, relDir: rel || '.' });
      }
      if (depth === 2) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (!e.isDirectory() || skip.has(e.name)) continue;
        walk(path.join(dir, e.name), depth + 1);
      }
    };

    walk(workspaceDir, 0);
    return results;
  }

  /**
   * Computes a collision-free cache key per repo/user/dir/manifest/lockfile/image.
   */
  static computeVolumeInfo({ workspaceDir, relDir, repoIdentity = 'default', image = 's3-agent-sandbox-node:latest' }) {
    const absDir = relDir === '.' ? workspaceDir : path.join(workspaceDir, relDir);
    const hash = crypto.createHash('sha256');
    hash.update(`repo:${repoIdentity}\n`);
    hash.update(`image:${image}\n`);
    hash.update(`rel:${relDir}\n`);
    hash.update(`platform:linux\n`);

    const pkgFile = path.join(absDir, 'package.json');
    if (fs.existsSync(pkgFile)) {
      hash.update('pkg:');
      hash.update(fs.readFileSync(pkgFile));
    }

    let lockType = 'none';
    for (const [fname, kind] of [['package-lock.json', 'npm-ci'], ['yarn.lock', 'yarn'], ['pnpm-lock.yaml', 'pnpm']]) {
      const lp = path.join(absDir, fname);
      if (fs.existsSync(lp)) {
        lockType = kind;
        hash.update(`${fname}:`);
        hash.update(fs.readFileSync(lp));
        break;
      }
    }

    const digest = hash.digest('hex').slice(0, 16);
    const volumeName = `sss_nm_${digest}`;
    const containerMountPath = relDir === '.' ? '/workspace/node_modules' : `/workspace/${relDir}/node_modules`;
    const sentinelFile = `.sss_ready_${digest}`;
    return { absDir, relDir, digest, volumeName, containerMountPath, sentinelFile, lockType };
  }

  /**
   * Ensures a Docker named volume exists and has Linux dependencies installed for the exact manifest hash.
   * Safe against concurrent executions via per-volume promise lock.
   */
  static async ensureVolumeReady({
    workspaceDir,
    relDir = '.',
    repoIdentity = 'default',
    image = 's3-agent-sandbox-node:latest',
    installTimeoutMs = 180000,
  }) {
    const info = this.computeVolumeInfo({ workspaceDir, relDir, repoIdentity, image });
    const startMs = Date.now();

    // Create volume if absent and ensure ownership for unprivileged `node` user
    let volumeCreated = false;
    try {
      execFileSync('docker', ['volume', 'inspect', info.volumeName], { stdio: 'ignore' });
    } catch {
      execFileSync('docker', ['volume', 'create', info.volumeName], { stdio: 'ignore' });
      volumeCreated = true;
    }
    if (volumeCreated) {
      execFileSync('docker', [
        'run', '--rm', '-u', '0:0',
        '-v', `${info.volumeName}:/nm`,
        image,
        'chown', '-R', '1000:1000', '/nm',
      ], { stdio: 'ignore', timeout: 15000 });
    }

    // Fast sentinel check (warm cache)
    const isWarm = (() => {
      try {
        execFileSync('docker', [
          'run', '--rm',
          '-v', `${info.volumeName}:/nm:ro`,
          image,
          'test', '-f', `/nm/${info.sentinelFile}`,
        ], { stdio: 'ignore', timeout: 10000 });
        return true;
      } catch {
        return false;
      }
    })();

    if (isWarm) {
      return { ...info, cached: true, installDurationMs: Date.now() - startMs };
    }

    // Ensure unprivileged `node` user owns the volume directory before cold install
    execFileSync('docker', [
      'run', '--rm', '-u', '0:0',
      '-v', `${info.volumeName}:/nm`,
      image,
      'chown', '1000:1000', '/nm',
    ], { stdio: 'ignore', timeout: 15000 });

    // Serialize concurrent cold installs on the same volume
    if (inFlightInstalls.has(info.volumeName)) {
      await inFlightInstalls.get(info.volumeName);
      return { ...info, cached: true, installDurationMs: Date.now() - startMs };
    }

    const workDirInContainer = relDir === '.' ? '/workspace' : `/workspace/${relDir}`;
    const installCmd = info.lockType === 'npm-ci'
      ? `npm ci --no-audit --no-fund && touch /workspace/${relDir === '.' ? '' : `${relDir}/`}node_modules/${info.sentinelFile}`
      : `npm install --no-audit --no-fund && touch /workspace/${relDir === '.' ? '' : `${relDir}/`}node_modules/${info.sentinelFile}`;

    const installPromise = new Promise((resolve, reject) => {
      const proc = spawn('docker', [
        'run', '--rm',
        '-v', `${workspaceDir}:/workspace`,
        '-v', `${info.volumeName}:${info.containerMountPath}`,
        '-w', workDirInContainer,
        image,
        'sh', '-c', installCmd,
      ], { stdio: ['ignore', 'pipe', 'pipe'] });

      let stderr = '';
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        reject(new Error(`Dependency install timed out after ${installTimeoutMs}ms for ${info.volumeName}`));
      }, installTimeoutMs);

      proc.stderr.on('data', d => { stderr += d.toString(); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`Linux npm install failed (exit ${code}): ${stderr.slice(-300)}`));
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    inFlightInstalls.set(info.volumeName, installPromise);
    try {
      await installPromise;
    } finally {
      inFlightInstalls.delete(info.volumeName);
    }

    return { ...info, cached: false, installDurationMs: Date.now() - startMs };
  }
}
