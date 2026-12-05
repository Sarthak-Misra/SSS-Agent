import fs from 'fs';
import path from 'path';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import { RuntimeResolver } from './runtimeResolver.js';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

/**
 * Adaptive Environment Manager & Dependency Installer
 * Creates isolated project environments and installs dependencies automatically
 * based on detected manifests and lockfiles.
 */
export class EnvironmentManager {
  /**
   * Prepares the isolated runtime environment and installs dependencies.
   * @param {object} project - Discovered project from ProjectDiscoveryService
   * @param {object} options - { createVenv: false, timeoutMs: 120000, logger: console.log }
   * @returns {Promise<object>} Preparation result
   */
  static async prepareProject(project, options = {}) {
    const logger = options.logger || console.log;
    const timeoutMs = options.timeoutMs || 120000;
    const projectDir = project.directory;
    const ecosystem = project.ecosystem;

    const result = {
      status: 'PENDING',
      ecosystem,
      projectDir,
      runtime: null,
      installedPackages: [],
      logs: [],
      error: null,
    };

    try {
      if (ecosystem === 'python') {
        return await this._preparePythonProject(project, result, options);
      } else if (ecosystem === 'node' || ecosystem === 'javascript' || ecosystem === 'typescript') {
        return await this._prepareNodeProject(project, result, options);
      } else if (ecosystem === 'java') {
        return await this._prepareJavaProject(project, result, options);
      } else if (ecosystem === 'go') {
        return await this._prepareGoProject(project, result, options);
      } else {
        result.status = 'SKIPPED';
        result.logs.push(`No specialized preparation required for ecosystem: ${ecosystem}`);
        return result;
      }
    } catch (err) {
      result.status = 'DEPENDENCY_INSTALLATION_FAILED';
      result.error = err.message;
      result.logs.push(`[FATAL] Environment preparation failed: ${err.message}`);
      return result;
    }
  }

  /**
   * Prepares Python project: resolves runtime, locates manifests, installs packages.
   */
  static async _preparePythonProject(project, result, options) {
    const logger = options.logger || console.log;
    const timeoutMs = options.timeoutMs || 120000;
    const projectDir = project.directory;

    // 1. Resolve compatible Python runtime dynamically
    const runtime = await RuntimeResolver.resolve('python', { projectDir });
    result.runtime = runtime;
    let pythonBin = runtime.binPath;

    // 2. Locate dependency manifests
    const manifests = project.manifests || [];
    const reqManifest = manifests.find(m => m.manifest.toLowerCase() === 'requirements.txt');
    const pyprojectManifest = manifests.find(m => m.manifest.toLowerCase() === 'pyproject.toml');
    const setupManifest = manifests.find(m => m.manifest.toLowerCase() === 'setup.py');

    if (!reqManifest && !pyprojectManifest && !setupManifest) {
      result.status = 'NO_DEPENDENCY_MANIFEST';
      result.logs.push('No Python dependency manifests found; skipping package installation.');
      return result;
    }

    // 3. Optional Virtualenv creation
    let pipCmd = runtime.pipCommand;
    if (options.createVenv) {
      const venvDir = path.join(projectDir, '.venv');
      try {
        if (!fs.existsSync(venvDir)) {
          logger(`[EnvironmentManager] Creating isolated virtualenv in ${venvDir}...`);
          await execFileAsync(pythonBin, ['-m', 'venv', venvDir], { timeout: 30000 });
        }
        const venvPy = process.platform === 'win32'
          ? path.join(venvDir, 'Scripts', 'python.exe')
          : path.join(venvDir, 'bin', 'python');
        if (fs.existsSync(venvPy)) {
          pythonBin = venvPy;
          pipCmd = `"${pythonBin}" -m pip`;
          result.venvPath = venvDir;
          result.runtime.binPath = pythonBin;
        }
      } catch (venvErr) {
        logger(`[EnvironmentManager] Virtualenv creation note: ${venvErr.message}. Using interpreter environment.`);
      }
    }

    // 4. Install dependencies
    if (reqManifest && fs.existsSync(reqManifest.fullPath)) {
      logger(`[EnvironmentManager] Installing dependencies from ${reqManifest.relativePath}...`);
      const installArgs = [
        '-m', 'pip', 'install',
        '--no-warn-script-location',
        '--prefer-binary',
        '-r', reqManifest.fullPath,
      ];

      try {
        const { stdout, stderr } = await execFileAsync(pythonBin, installArgs, {
          cwd: projectDir,
          timeout: timeoutMs,
        });
        result.logs.push(stdout);
        if (stderr) result.logs.push(stderr);
      } catch (installErr) {
        result.status = 'DEPENDENCY_INSTALLATION_FAILED';
        result.error = installErr.message;
        result.logs.push(`Pip install failed: ${installErr.message}`);
        // Non-fatal if partial install succeeds, but record error
        logger(`[EnvironmentManager] Pip install warning: ${installErr.message}`);
      }
    } else if (pyprojectManifest && fs.existsSync(pyprojectManifest.fullPath)) {
      logger(`[EnvironmentManager] Installing dependencies from ${pyprojectManifest.relativePath}...`);
      const installArgs = [
        '-m', 'pip', 'install',
        '--no-warn-script-location',
        '--prefer-binary',
        '.',
      ];
      try {
        const { stdout, stderr } = await execFileAsync(pythonBin, installArgs, {
          cwd: projectDir,
          timeout: timeoutMs,
        });
        result.logs.push(stdout);
        if (stderr) result.logs.push(stderr);
      } catch (installErr) {
        result.logs.push(`Pyproject install warning: ${installErr.message}`);
      }
    }

    result.status = 'SUCCESS';
    result.pythonBin = pythonBin;
    return result;
  }

  /**
   * Prepares Node.js project: resolves runtime, checks lockfiles (pnpm, yarn, npm), runs install if needed.
   */
  static async _prepareNodeProject(project, result, options) {
    const logger = options.logger || console.log;
    const timeoutMs = options.timeoutMs || 90000;
    const projectDir = project.directory;
    result.packageManager = 'npm';
    result.lockfile = null;
    result.limitations = [];

    const runtime = await RuntimeResolver.resolve('node', { projectDir });
    result.runtime = runtime;
    result.nodeBin = runtime.binPath;

    const nodeModulesPath = path.join(projectDir, 'node_modules');
    const pkgPath = path.join(projectDir, 'package.json');

    // 1. Detect package manager lockfile (Section 9)
    const isWin = process.platform === 'win32';
    const hasPnpmLock = fs.existsSync(path.join(projectDir, 'pnpm-lock.yaml'));
    const hasYarnLock = fs.existsSync(path.join(projectDir, 'yarn.lock'));
    const hasNpmLock = fs.existsSync(path.join(projectDir, 'package-lock.json'));

    let targetManager = 'npm';
    let installArgs = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'];

    if (hasPnpmLock) {
      result.lockfile = 'pnpm-lock.yaml';
      const hasPnpm = await this._isCommandAvailable(isWin ? 'pnpm.cmd' : 'pnpm');
      if (hasPnpm) {
        targetManager = isWin ? 'pnpm.cmd' : 'pnpm';
        installArgs = ['install', '--frozen-lockfile', '--prefer-offline'];
      } else {
        result.limitations.push('Lockfile pnpm-lock.yaml detected but pnpm CLI is not installed on host. Fallback to npm may compromise lockfile fidelity.');
        logger('[EnvironmentManager] pnpm-lock.yaml detected but pnpm is not available on host. Using npm with limitation.');
      }
    } else if (hasYarnLock) {
      result.lockfile = 'yarn.lock';
      const hasYarn = await this._isCommandAvailable(isWin ? 'yarn.cmd' : 'yarn');
      if (hasYarn) {
        targetManager = isWin ? 'yarn.cmd' : 'yarn';
        installArgs = ['install', '--frozen-lockfile', '--prefer-offline'];
      } else {
        result.limitations.push('Lockfile yarn.lock detected but yarn CLI is not installed on host. Fallback to npm may compromise lockfile fidelity.');
        logger('[EnvironmentManager] yarn.lock detected but yarn is not available on host. Using npm with limitation.');
      }
    } else if (hasNpmLock) {
      result.lockfile = 'package-lock.json';
    }

    result.packageManager = targetManager;

    if (fs.existsSync(pkgPath) && !fs.existsSync(nodeModulesPath)) {
      logger(`[EnvironmentManager] Installing dependencies using ${targetManager} in ${projectDir}...`);
      try {
        const installCmd = `${targetManager} ${installArgs.join(' ')}`;
        const { stdout, stderr } = await execAsync(installCmd, {
          cwd: projectDir,
          timeout: timeoutMs,
        });
        result.logs.push(stdout);
        if (stderr) result.logs.push(stderr);
      } catch (err) {
        result.logs.push(`Package install error: ${err.message}`);
        result.limitations.push(`Package installation failed: ${err.message}`);
      }
    }

    result.status = result.limitations.length > 0 ? 'SUCCESS_WITH_LIMITATIONS' : 'SUCCESS';
    return result;
  }

  /**
   * Prepares Java project: checks JDK, javac, Maven/Gradle build tools.
   */
  static async _prepareJavaProject(project, result, options) {
    const logger = options.logger || console.log;
    const projectDir = project.directory;
    result.limitations = [];

    const runtime = await RuntimeResolver.resolve('java', { projectDir });
    result.runtime = runtime;
    result.javaBin = runtime.binPath;
    result.javacBin = runtime.javacPath;

    const isWin = process.platform === 'win32';
    const pomPath = path.join(projectDir, 'pom.xml');
    const gradlePath = path.join(projectDir, 'build.gradle');

    if (fs.existsSync(pomPath)) {
      result.manifest = 'pom.xml';
      const hasMvn = await this._isCommandAvailable(isWin ? 'mvn.cmd' : 'mvn');
      if (hasMvn) {
        logger(`[EnvironmentManager] Building Java Maven project in ${projectDir}...`);
        try {
          const { stdout, stderr } = await execAsync('mvn compile -DskipTests', {
            cwd: projectDir,
            timeout: options.timeoutMs || 90000,
          });
          result.logs.push(stdout);
          if (stderr) result.logs.push(stderr);
        } catch (err) {
          result.limitations.push(`Maven build warning: ${err.message}`);
        }
      } else {
        result.limitations.push('pom.xml detected but Maven CLI (mvn) is not installed on host. Standard Java runtime is available.');
        logger('[EnvironmentManager] pom.xml detected but mvn not found. JDK available for direct execution.');
      }
    } else if (fs.existsSync(gradlePath)) {
      result.manifest = 'build.gradle';
      const gradlew = isWin ? 'gradlew.bat' : './gradlew';
      const hasGradlew = fs.existsSync(path.join(projectDir, gradlew));
      const hasGradle = await this._isCommandAvailable(isWin ? 'gradle.bat' : 'gradle');

      if (hasGradlew || hasGradle) {
        logger(`[EnvironmentManager] Building Java Gradle project in ${projectDir}...`);
        try {
          const cmd = hasGradlew ? path.join(projectDir, gradlew) : (isWin ? 'gradle.bat' : 'gradle');
          const { stdout, stderr } = await execAsync(`${cmd} classes`, {
            cwd: projectDir,
            timeout: options.timeoutMs || 90000,
          });
          result.logs.push(stdout);
          if (stderr) result.logs.push(stderr);
        } catch (err) {
          result.limitations.push(`Gradle build warning: ${err.message}`);
        }
      } else {
        result.limitations.push('build.gradle detected but Gradle CLI (gradle/gradlew) is not installed on host.');
      }
    }

    result.status = result.limitations.length > 0 ? 'SUCCESS_WITH_LIMITATIONS' : 'SUCCESS';
    return result;
  }

  /**
   * Prepares Go project: verifies Go compiler, downloads modules.
   */
  static async _prepareGoProject(project, result, options) {
    const logger = options.logger || console.log;
    const projectDir = project.directory;
    result.limitations = [];

    const runtime = await RuntimeResolver.resolve('go', { projectDir });
    result.runtime = runtime;
    result.goBin = runtime.binPath;

    const goMod = path.join(projectDir, 'go.mod');
    if (fs.existsSync(goMod)) {
      result.manifest = 'go.mod';
      logger(`[EnvironmentManager] Downloading Go modules in ${projectDir}...`);
      try {
        const { stdout, stderr } = await execFileAsync(runtime.binPath, ['mod', 'download'], {
          cwd: projectDir,
          timeout: options.timeoutMs || 60000,
        });
        if (stdout) result.logs.push(stdout);
        if (stderr) result.logs.push(stderr);
      } catch (err) {
        result.limitations.push(`Go module download warning: ${err.message}`);
      }
    }

    result.status = result.limitations.length > 0 ? 'SUCCESS_WITH_LIMITATIONS' : 'SUCCESS';
    return result;
  }

  /**
   * Helper to check if a CLI tool is executable on host system.
   */
  static async _isCommandAvailable(cmd) {
    try {
      const isWin = process.platform === 'win32';
      const checkCmd = isWin ? `where.exe ${cmd}` : `which ${cmd}`;
      await execAsync(checkCmd, { timeout: 2500 });
      return true;
    } catch {
      return false;
    }
  }
}

export default EnvironmentManager;
