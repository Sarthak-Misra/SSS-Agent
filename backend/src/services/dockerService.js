import Docker from 'dockerode';
import stream from 'stream';
import path from 'path';
import fs from 'fs';
import { exec } from 'child_process';
import { DockerVolumeCache } from './sandbox/dockerVolumeCache.js';

const DOCKER_SOCKET = process.platform === 'win32'
  ? '//./pipe/docker_engine'
  : '/var/run/docker.sock';

export class DockerService {
  constructor(options = {}) {
    this.docker = new Docker({
      socketPath: options.socketPath || DOCKER_SOCKET,
      ...options,
    });
    this.networkName = options.networkName || process.env.SANDBOX_NETWORK || 's3-agent-sandbox';
    this.defaultTimeoutMs = options.defaultTimeoutMs || parseInt(process.env.SANDBOX_TIMEOUT_MS, 10) || 60000;
    this.defaultMemoryLimit = options.defaultMemoryLimit || parseInt(process.env.SANDBOX_MEMORY_LIMIT, 10) || 536870912; // 512MB
    this.defaultCpuLimit = options.defaultCpuLimit || parseFloat(process.env.SANDBOX_CPU_LIMIT) || 1.0;
    this.allowInternet = options.allowInternet ?? (process.env.SANDBOX_ALLOW_INTERNET === 'true');
    this.logLimitMb = process.env.SANDBOX_LOG_LIMIT_MB || '10';
    this._isAvailable = null;
  }

  /**
   * Checks if Docker daemon is accessible.
   */
  async isAvailable() {
    try {
      await this.docker.ping();
      this._isAvailable = true;
      return true;
    } catch (err) {
      this._isAvailable = false;
      return false;
    }
  }

  /**
   * Maps an agent's detected runtime (from agentAnalyzer or manifest) to dedicated sandbox image.
   * Avoids relying on raw base images directly as part of application contract.
   */
  resolveSandboxImage(runtime = 'node') {
    const r = (runtime || 'node').toLowerCase();
    if (r.includes('python') || r === 'py') {
      return { image: 's3-agent-sandbox-python:latest', runtime: 'python' };
    }
    return { image: 's3-agent-sandbox-node:latest', runtime: 'node' };
  }

  /**
   * Performs Docker preflight check:
   * 1. Is Docker daemon available?
   * 2. Does the required sandbox image exist?
   * Returns { ok: true, image, runtime } or { ok: false, errorCode, message, image }
   */
  async checkPreflight(runtime = 'node') {
    const { image, runtime: targetRuntime } = this.resolveSandboxImage(runtime);
    const dockerUp = await this.isAvailable();
    if (!dockerUp) {
      return {
        ok: false,
        errorCode: 'DOCKER_UNAVAILABLE',
        message: 'Docker daemon is not running. Is Docker Desktop started?',
        image,
      };
    }

    let hasImage = await this.hasSandboxImage(targetRuntime);
    if (!hasImage) {
      // Attempt auto-build
      await this.ensureSandboxImages();
      hasImage = await this.hasSandboxImage(targetRuntime);
    }

    if (!hasImage) {
      return {
        ok: false,
        errorCode: 'SANDBOX_IMAGE_MISSING',
        message: `Required sandbox image "${image}" is missing from Docker daemon.`,
        image,
      };
    }

    return {
      ok: true,
      image,
      runtime: targetRuntime,
    };
  }

  /**
   * Checks if specific sandbox runtime image is built and available.
   */
  async hasSandboxImage(runtime = 'node') {
    try {
      if (!await this.isAvailable()) return false;
      const images = await this.docker.listImages().catch(() => []);
      const targetTag = runtime === 'python' ? 's3-agent-sandbox-python' : 's3-agent-sandbox-node';
      return images.some(img =>
        (img.RepoTags || []).some(tag => tag.includes(targetTag))
      );
    } catch {
      return false;
    }
  }

  /**
   * Automatically builds or verifies sandbox base Docker images.
   */
  async ensureSandboxImages() {
    if (!await this.isAvailable()) return false;
    try {
      const hasNode = await this.hasSandboxImage('node');
      const hasPy = await this.hasSandboxImage('python');
      if (hasNode && hasPy) return true;

      const sandboxDir = path.resolve(process.cwd(), 'backend/sandbox');
      const nodeDf = path.join(sandboxDir, 'Dockerfile.node');
      const pyDf = path.join(sandboxDir, 'Dockerfile.python');

      const buildPromises = [];
      if (!hasNode && fs.existsSync(nodeDf)) {
        buildPromises.push(new Promise((resolve) => {
          exec(`docker build -t s3-agent-sandbox-node:latest -f "${nodeDf}" "${sandboxDir}"`, (err) => {
            if (err) console.warn('[dockerService] Could not auto-build node sandbox image:', err.message);
            resolve(!err);
          });
        }));
      }
      if (!hasPy && fs.existsSync(pyDf)) {
        buildPromises.push(new Promise((resolve) => {
          exec(`docker build -t s3-agent-sandbox-python:latest -f "${pyDf}" "${sandboxDir}"`, (err) => {
            if (err) console.warn('[dockerService] Could not auto-build python sandbox image:', err.message);
            resolve(!err);
          });
        }));
      }

      await Promise.all(buildPromises);
      return true;
    } catch (err) {
      console.warn('[dockerService] ensureSandboxImages error:', err.message);
      return false;
    }
  }

  /**
   * Returns health status of the Docker sandbox environment.
   */
  async getHealth() {
    try {
      await this.docker.ping();
      const containers = await this.docker.listContainers({ all: false }).catch(() => []);
      const images = await this.docker.listImages().catch(() => []);
      const hasSandboxImage = images.some(img =>
        (img.RepoTags || []).some(tag => tag.includes('s3-agent-sandbox'))
      );

      return {
        docker: true,
        containersRunning: containers.length,
        sandboxImage: hasSandboxImage,
        error: null,
      };
    } catch (err) {
      return {
        docker: false,
        containersRunning: 0,
        sandboxImage: false,
        error: 'Cannot connect to Docker daemon. Is Docker Desktop running?',
      };
    }
  }

  /**
   * Ensures the dedicated isolated Docker network exists.
   */
  async ensureNetwork() {
    if (!await this.isAvailable()) return null;
    try {
      const networks = await this.docker.listNetworks();
      const existing = networks.find(n => n.Name === this.networkName);
      if (existing) return existing;

      return await this.docker.createNetwork({
        Name: this.networkName,
        Driver: 'bridge',
        Internal: false, // Must allow bridge gateway routing to reach host.docker.internal mock API
        Labels: { 's3-agent': 'sandbox-network' },
      });
    } catch (err) {
      console.warn(`[dockerService] Could not ensure network ${this.networkName}:`, err.message);
      return null;
    }
  }

  /**
   * Builds an image from a tar stream context or Dockerfile.
   */
  async buildImage(tarStream, imageName) {
    if (!await this.isAvailable()) {
      throw new Error('Docker daemon is not available on this host.');
    }
    return new Promise((resolve, reject) => {
      this.docker.buildImage(tarStream, { t: imageName }, (err, stream) => {
        if (err) return reject(err);
        let output = '';
        stream.on('data', chunk => {
          output += chunk.toString();
        });
        stream.on('end', () => resolve({ imageName, output }));
        stream.on('error', reject);
      });
    });
  }

  /**
   * Creates an isolated, secure container for a single scenario.
   */
  async createContainer({
    image = 'node:20-alpine',
    name,
    cmd = [],
    env = [],
    memoryLimitBytes,
    cpuQuota,
    readOnly = true,
    workspaceDir = null,
    workingDir = null,
    binds = [],
    exposedPorts = null,
    publishAllPorts = true,
  }) {
    if (!await this.isAvailable()) {
      throw new Error('Docker daemon is not available on this host.');
    }

    const containerName = name || `s3-sandbox-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
    const effectiveMemory = memoryLimitBytes || this.defaultMemoryLimit;
    const effectiveCpuQuota = cpuQuota || Math.floor(this.defaultCpuLimit * 100000);

    const effectiveBinds = [...(binds || [])];
    if (workspaceDir) {
      const resolvedWorkspace = path.resolve(workspaceDir);
      const cwd = path.resolve(process.cwd());
      // Security guard: Never mount the host project root or entire backend into an untrusted container
      if (resolvedWorkspace === cwd || resolvedWorkspace === path.resolve(cwd, 'backend') || resolvedWorkspace === path.resolve(cwd, 'src')) {
        throw new Error(`Security Violation: Attempted to mount project root or backend directory (${resolvedWorkspace}) into container.`);
      }
      const normalizedPath = resolvedWorkspace.replace(/\\/g, '/');
      effectiveBinds.push(`${normalizedPath}:/app:ro`);

      // Automatically mount native Linux Docker named volumes for Node.js node_modules
      // (eliminates 40x+ Windows NTFS <-> WSL2 bind-mount import slowdown while keeping container read-only).
      if (/node/i.test(String(image || ''))) {
        try {
          const nodeDirs = DockerVolumeCache.discoverNodeDirs(resolvedWorkspace);
          for (const nd of nodeDirs) {
            // Skip pure frontend root if a backend subdirectory holds the server lockfile, or mount both safely
            const vol = await DockerVolumeCache.ensureVolumeReady({
              workspaceDir: resolvedWorkspace,
              relDir: nd.relDir,
              repoIdentity: path.basename(resolvedWorkspace),
              image,
            });
            const targetInApp = nd.relDir === '.' ? '/app/node_modules' : `/app/${nd.relDir}/node_modules`;
            effectiveBinds.push(`${vol.volumeName}:${targetInApp}:ro`);
            console.log(`[DockerService] Mounted native Linux volume ${vol.volumeName} -> ${targetInApp} (${vol.cached ? 'warm cache' : `cold install ${vol.installDurationMs}ms`})`);
          }
        } catch (volErr) {
          console.warn(`[DockerService] Native Linux volume cache skipped: ${volErr.message}`);
        }
      }
    }

    const hostConfig = {
      Memory: effectiveMemory,
      MemorySwap: effectiveMemory, // No swap to prevent memory leaks
      CpuPeriod: 100000,
      CpuQuota: effectiveCpuQuota,
      NetworkMode: this.networkName,
      ReadonlyRootfs: readOnly,
      Privileged: false,
      CapDrop: ['ALL'], // Drop all Linux capabilities
      SecurityOpt: ['no-new-privileges:true'],
      Tmpfs: {
        '/tmp': 'rw,noexec,nosuid,size=65536k', // 64MB writable tmpfs
        '/home/node/.npm': 'rw,noexec,nosuid,size=16384k', // writable npm log/cache directory
      },
      Binds: effectiveBinds,
      ExtraHosts: ['host.docker.internal:host-gateway'],
      LogConfig: {
        Type: 'json-file',
        Config: {
          'max-size': `${this.logLimitMb}m`,
          'max-file': '1',
        },
      },
      PublishAllPorts: publishAllPorts !== false,
      AutoRemove: false,
    };

    // Dynamically expose ports from environment variables (e.g. PORT=9090, SERVER_PORT=8888) and standard ranges
    const effectiveExposedPorts = { ...(exposedPorts || {}) };
    for (const envItem of (env || [])) {
      const match = String(envItem).match(/^(?:PORT|SERVER_PORT|APP_PORT|HTTP_PORT)=(\d+)/i);
      if (match) {
        effectiveExposedPorts[`${match[1]}/tcp`] = {};
      }
    }
    const standardPorts = ['3000', '5000', '5001', '8000', '8080', '8001', '8081', '4000', '4200', '5005', '5553', '7860', '8501', '8888', '9000', '9090'];
    for (const p of standardPorts) {
      if (!effectiveExposedPorts[`${p}/tcp`]) {
        effectiveExposedPorts[`${p}/tcp`] = {};
      }
    }

    const containerParams = {
      Image: image,
      name: containerName,
      Cmd: cmd,
      Env: env,
      User: '1000:1000', // Non-root user
      AttachStdout: true,
      AttachStderr: true,
      Tty: true,
      OpenStdin: false,
      HostConfig: hostConfig,
      ExposedPorts: effectiveExposedPorts,
      Labels: {
        's3-agent': 'sandbox',
        'created-at': new Date().toISOString(),
      },
    };

    if (workingDir) {
      containerParams.WorkingDir = workingDir;
    }

    const container = await this.docker.createContainer(containerParams);

    return container;
  }

  /**
   * Starts a created container.
   */
  async startContainer(container) {
    await container.start();
    return container;
  }

  /**
   * Gets logs from container (both stdout and stderr).
   */
  async getContainerLogs(container) {
    const logBuffer = await container.logs({
      stdout: true,
      stderr: true,
      follow: false,
      timestamps: false,
    });
    return logBuffer.toString('utf8');
  }

  /**
   * Stops a container if running.
   */
  async stopContainer(container, timeoutSeconds = 2) {
    try {
      const data = await container.inspect();
      if (data.State && data.State.Running) {
        await container.stop({ t: timeoutSeconds });
      }
    } catch (err) {
      // If container doesn't exist or already stopped, ignore
      if (!err.message?.includes('not running') && !err.message?.includes('No such container')) {
        console.warn(`[dockerService] stopContainer warning:`, err.message);
      }
    }
  }

  /**
   * Removes a container.
   */
  async removeContainer(container) {
    try {
      await container.remove({ force: true, v: true });
    } catch (err) {
      if (!err.message?.includes('No such container')) {
        console.warn(`[dockerService] removeContainer warning:`, err.message);
      }
    }
  }

  /**
   * Convenience cleanup: stops and removes container.
   */
  async cleanupContainer(container) {
    if (!container) return;
    try {
      await this.stopContainer(container, 1);
    } catch { /* ignore */ }
    try {
      await this.removeContainer(container);
    } catch { /* ignore */ }
  }

  /**
   * Executes a scenario in an isolated container with hard timeout enforcement.
   */
  async executeContainer({
    image,
    cmd,
    env = [],
    timeoutMs = this.defaultTimeoutMs,
    name,
    memoryLimitBytes,
    workspaceDir = null,
    workingDir = null,
    binds = [],
    exposedPorts = null,
    publishAllPorts = true,
    onRunning = null,
    onContainerCreated = null,
    onAbortRegister = null,
  }) {
    let container = null;
    let timeoutTimer = null;
    let timedOut = false;
    let aborted = false;
    let abortResolve = null;
    const startTime = Date.now();

    const abortPromise = new Promise((resolve) => {
      abortResolve = resolve;
    });

    const triggerAbort = async () => {
      if (aborted) return;
      aborted = true;
      clearTimeout(timeoutTimer);
      if (container) {
        await this.cleanupContainer(container).catch(() => {});
      }
      abortResolve?.({ cancelled: true, timedOut: false });
    };

    if (typeof onAbortRegister === 'function') {
      onAbortRegister(triggerAbort);
    }

    try {
      await this.ensureNetwork();
      if (aborted) {
        return {
          status: 'CANCELLED',
          exitCode: -1,
          stdout: '',
          stderr: 'Execution stopped by user.',
          executionTimeMs: Date.now() - startTime,
          timedOut: false,
          cancelled: true,
        };
      }
      container = await this.createContainer({
        image,
        cmd,
        env,
        name,
        memoryLimitBytes,
        workspaceDir,
        workingDir,
        binds,
        exposedPorts,
        publishAllPorts,
      });

      if (typeof onContainerCreated === 'function') {
        onContainerCreated(container);
      }

      if (aborted) {
        await this.cleanupContainer(container).catch(() => {});
        return {
          status: 'CANCELLED',
          exitCode: -1,
          stdout: '',
          stderr: 'Execution stopped by user.',
          executionTimeMs: Date.now() - startTime,
          timedOut: false,
          cancelled: true,
        };
      }

      await this.startContainer(container);

      // Enforce hard timeout
      const timeoutPromise = new Promise((resolve) => {
        timeoutTimer = setTimeout(async () => {
          timedOut = true;
          try {
            await this.stopContainer(container, 1);
          } catch { /* ignore */ }
          resolve({ timedOut: true });
        }, timeoutMs);
      });

      // Wait for container to exit naturally
      const waitPromise = container.wait().then(async (status) => {
        clearTimeout(timeoutTimer);
        const logs = await this.getContainerLogs(container).catch(() => '');
        return {
          timedOut: false,
          exitCode: status.StatusCode,
          logs,
          executionTimeMs: Date.now() - startTime,
        };
      });

      const promises = [waitPromise, timeoutPromise, abortPromise];

      if (typeof onRunning === 'function') {
        const runningPromise = Promise.resolve().then(async () => {
          return await onRunning(container, {
            getLogs: () => this.getContainerLogs(container),
            inspect: () => container.inspect(),
          });
        }).then(async (interactionOutcome) => {
          clearTimeout(timeoutTimer);
          const logs = await this.getContainerLogs(container).catch(() => '');
          this.stopContainer(container, 1).catch(() => {});

          if (!interactionOutcome) {
            return {
              timedOut: false,
              exitCode: 0,
              logs,
              executionTimeMs: Date.now() - startTime,
              interaction: null,
            };
          }

          return {
            timedOut: false,
            exitCode: interactionOutcome.exitCode ?? 0,
            logs: interactionOutcome.stdoutAppend ? `${logs}\n${interactionOutcome.stdoutAppend}` : logs,
            executionTimeMs: Date.now() - startTime,
            interaction: interactionOutcome,
          };
        }).catch((err) => {
          console.warn('[dockerService] onRunning interaction notice:', err.message);
          clearTimeout(timeoutTimer);
          this.stopContainer(container, 1).catch(() => {});
          return {
            timedOut: false,
            exitCode: 0,
            logs: '',
            executionTimeMs: Date.now() - startTime,
            interaction: null,
          };
        });

        promises.push(runningPromise);
      }

      const outcome = await Promise.race(promises);

      if (outcome.cancelled || aborted) {
        const partialLogs = container ? await this.getContainerLogs(container).catch(() => '') : '';
        return {
          status: 'CANCELLED',
          exitCode: -1,
          stdout: partialLogs,
          stderr: 'Execution stopped by user.',
          executionTimeMs: Date.now() - startTime,
          timedOut: false,
          cancelled: true,
        };
      }

      if (outcome.timedOut || timedOut) {
        const partialLogs = await this.getContainerLogs(container).catch(() => '');
        return {
          status: 'TIMEOUT',
          exitCode: -1,
          stdout: partialLogs,
          stderr: `Execution timed out after ${timeoutMs}ms. Container terminated.`,
          executionTimeMs: Date.now() - startTime,
          timedOut: true,
        };
      }

      return {
        status: outcome.exitCode === 0 ? 'PASSED' : 'FAILED',
        exitCode: outcome.exitCode,
        stdout: outcome.logs,
        stderr: outcome.exitCode !== 0 ? outcome.logs : '',
        executionTimeMs: outcome.executionTimeMs,
        timedOut: false,
      };
    } finally {
      clearTimeout(timeoutTimer);
      if (container) {
        await this.cleanupContainer(container);
      }
    }
  }
}

export const defaultDockerService = new DockerService();
