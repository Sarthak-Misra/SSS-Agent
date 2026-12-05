import fs from 'fs';
import path from 'path';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

/**
 * Universal Runtime Resolver
 * Dynamically discovers, probes, tests, and resolves runtimes (Python, Node.js, Java, Go)
 * across Windows and Linux without machine-specific or user-specific hardcoded paths.
 */
export class RuntimeResolver {
  static cachedRuntimes = null;
  static cacheTimestamp = 0;
  static CACHE_TTL_MS = 60000; // 1 minute

  /**
   * Resolves the best compatible runtime for a given ecosystem and optional version constraint.
   * @param {string} ecosystem - 'python' | 'node' | 'java' | 'go'
   * @param {object} options - { requiredVersion, projectDir }
   * @returns {Promise<object>} Resolved runtime info
   */
  static async resolve(ecosystem, options = {}) {
    const eco = (ecosystem || '').toLowerCase();
    const runtimes = await this.discoverAvailableRuntimes();

    let reqVersion = options.requiredVersion;
    if (!reqVersion && options.projectDir && fs.existsSync(options.projectDir)) {
      reqVersion = this.extractRequiredVersion(eco, options.projectDir);
    }
    const resolvedOptions = { ...options, requiredVersion: reqVersion };

    if (eco === 'python') {
      return this._resolvePythonRuntime(runtimes.python, resolvedOptions);
    } else if (eco === 'node' || eco === 'javascript' || eco === 'typescript') {
      return this._resolveNodeRuntime(runtimes.node, resolvedOptions);
    } else if (eco === 'java') {
      return this._resolveJavaRuntime(runtimes.java, resolvedOptions);
    } else if (eco === 'go') {
      return this._resolveGoRuntime(runtimes.go, resolvedOptions);
    }

    throw new Error(`Unsupported runtime ecosystem: ${ecosystem}`);
  }

  /**
   * Extracts required version constraint from manifest files in projectDir.
   */
  static extractRequiredVersion(ecosystem, projectDir) {
    try {
      if (ecosystem === 'python') {
        const pyproject = path.join(projectDir, 'pyproject.toml');
        if (fs.existsSync(pyproject)) {
          const content = fs.readFileSync(pyproject, 'utf8');
          const m = content.match(/requires-python\s*=\s*["']([^"']+)["']/i) ||
                    content.match(/python\s*=\s*["']([^"']+)["']/i);
          if (m) return m[1].trim();
        }
        const pyVer = path.join(projectDir, '.python-version');
        if (fs.existsSync(pyVer)) {
          const v = fs.readFileSync(pyVer, 'utf8').trim();
          if (v) return `==${v}`;
        }
        const runtimeTxt = path.join(projectDir, 'runtime.txt');
        if (fs.existsSync(runtimeTxt)) {
          const m = fs.readFileSync(runtimeTxt, 'utf8').match(/python-([0-9.]+)/i);
          if (m) return `==${m[1]}`;
        }
        const pipfile = path.join(projectDir, 'Pipfile');
        if (fs.existsSync(pipfile)) {
          const m = fs.readFileSync(pipfile, 'utf8').match(/python_version\s*=\s*["']([^"']+)["']/i);
          if (m) return `~=${m[1]}`;
        }
      } else if (ecosystem === 'node' || ecosystem === 'javascript' || ecosystem === 'typescript') {
        const pkgJson = path.join(projectDir, 'package.json');
        if (fs.existsSync(pkgJson)) {
          const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
          if (pkg.engines?.node) return pkg.engines.node.trim();
        }
        const nvmrc = path.join(projectDir, '.nvmrc');
        if (fs.existsSync(nvmrc)) {
          const v = fs.readFileSync(nvmrc, 'utf8').trim().replace(/^v/, '');
          if (v) return `>=${v}`;
        }
      } else if (ecosystem === 'java') {
        const pom = path.join(projectDir, 'pom.xml');
        if (fs.existsSync(pom)) {
          const content = fs.readFileSync(pom, 'utf8');
          const m = content.match(/<java\.version>([^<]+)<\/java\.version>/i) ||
                    content.match(/<maven\.compiler\.source>([^<]+)<\/maven\.compiler\.source>/i) ||
                    content.match(/<maven\.compiler\.target>([^<]+)<\/maven\.compiler\.target>/i);
          if (m) return `>=${m[1].trim()}`;
        }
        const gradle = path.join(projectDir, 'build.gradle');
        const gradleKts = path.join(projectDir, 'build.gradle.kts');
        for (const gf of [gradle, gradleKts]) {
          if (fs.existsSync(gf)) {
            const content = fs.readFileSync(gf, 'utf8');
            const m = content.match(/sourceCompatibility\s*=\s*['"]?([0-9.]+)['"]?/i) ||
                      content.match(/jvmToolchain\(([0-9]+)\)/i);
            if (m) return `>=${m[1].trim()}`;
          }
        }
      } else if (ecosystem === 'go') {
        const goMod = path.join(projectDir, 'go.mod');
        if (fs.existsSync(goMod)) {
          const content = fs.readFileSync(goMod, 'utf8');
          const m = content.match(/^go\s+([0-9.]+)/m);
          if (m) return `>=${m[1].trim()}`;
        }
      }
    } catch { /* ignore parse errors */ }
    return null;
  }

  /**
   * Evaluates if a version string satisfies a PEP 440 or SemVer constraint string.
   */
  static satisfiesConstraint(versionStr, constraintStr) {
    if (!constraintStr || constraintStr === '*' || constraintStr.toLowerCase() === 'any') {
      return true;
    }

    const parseParts = (v) => {
      const cleaned = v.replace(/^[^0-9]*/, '');
      const segments = cleaned.split('.').map(s => parseInt(s, 10));
      return {
        major: segments[0] || 0,
        minor: segments[1] || 0,
        patch: segments[2] || 0,
      };
    };

    const targetVer = parseParts(versionStr);
    const clauses = constraintStr.split(/[,;\s]+/).filter(Boolean);

    for (const clause of clauses) {
      const match = clause.match(/^([><!=~^]=?|[><])\s*([0-9.*]+)$/);
      if (!match) continue;

      const op = match[1];
      const reqVerStr = match[2];
      const reqVer = parseParts(reqVerStr);

      const cmp = (a, b) => {
        if (a.major !== b.major) return a.major - b.major;
        if (a.minor !== b.minor) return a.minor - b.minor;
        return a.patch - b.patch;
      };

      const diff = cmp(targetVer, reqVer);

      if (op === '>=' && diff < 0) return false;
      if (op === '>' && diff <= 0) return false;
      if (op === '<=' && diff > 0) return false;
      if (op === '<' && diff >= 0) return false;
      if (op === '==' || op === '=') {
        if (reqVerStr.includes('*')) {
          const parts = reqVerStr.split('.');
          if (parts[0] !== '*' && targetVer.major !== reqVer.major) return false;
          if (parts[1] && parts[1] !== '*' && targetVer.minor !== reqVer.minor) return false;
        } else if (diff !== 0) {
          return false;
        }
      }
      if (op === '!=' && diff === 0) return false;
      if (op === '~=' || op === '^') {
        // Compatible release (same major or major.minor)
        if (targetVer.major !== reqVer.major || diff < 0) return false;
      }
    }

    return true;
  }

  /**
   * Scans the host system to find all installed runtimes.
   */
  static async discoverAvailableRuntimes(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.cachedRuntimes && (now - this.cacheTimestamp < this.CACHE_TTL_MS)) {
      return this.cachedRuntimes;
    }

    const [pythonCandidates, nodeCandidates, javaCandidates, goCandidates] = await Promise.all([
      this._discoverPythonInterpreters(),
      this._discoverNodeInterpreters(),
      this._discoverJavaRuntimes(),
      this._discoverGoRuntimes(),
    ]);

    this.cachedRuntimes = {
      python: pythonCandidates,
      node: nodeCandidates,
      java: javaCandidates,
      go: goCandidates,
    };
    this.cacheTimestamp = now;

    return this.cachedRuntimes;
  }

  /**
   * Discovers candidate Python interpreters dynamically.
   */
  static async _discoverPythonInterpreters() {
    const candidatePaths = new Set();
    const isWin = process.platform === 'win32';

    // 1. Check Windows py launcher if on Windows
    if (isWin) {
      try {
        const { stdout } = await execAsync('py -0p', { timeout: 4000 });
        for (const line of stdout.split(/\r?\n/)) {
          const m = line.match(/([A-Za-z]:\\[^ \t\r\n*]+\.exe)/);
          if (m && fs.existsSync(m[1])) {
            candidatePaths.add(path.normalize(m[1]));
          }
        }
      } catch { /* py launcher not found or failed */ }
    }

    // 2. Query PATH via where / which
    const whichCmd = isWin ? 'where.exe python' : 'which -a python3 || which -a python';
    try {
      const { stdout } = await execAsync(whichCmd, { timeout: 4000 });
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) {
          // Avoid Windows Store execution alias stubs (0 byte or Microsoft\WindowsApps)
          if (!trimmed.includes('WindowsApps')) {
            candidatePaths.add(path.normalize(trimmed));
          }
        }
      }
    } catch { /* ignore */ }

    // 3. Check standard installation directories on Windows
    if (isWin) {
      const userProfile = process.env.USERPROFILE || '';
      const localAppData = process.env.LOCALAPPDATA || (userProfile ? path.join(userProfile, 'AppData', 'Local') : '');
      const programData = process.env.ProgramData || 'C:\\ProgramData';
      const programFiles = process.env.ProgramFiles || 'C:\\Program Files';

      const searchRoots = [
        path.join(localAppData, 'Programs', 'Python'),
        path.join(programData, 'anaconda3'),
        path.join(programData, 'miniconda3'),
        path.join(programFiles, 'Python*'),
      ];

      for (const root of searchRoots) {
        if (!root.includes('*') && fs.existsSync(root)) {
          try {
            const entries = fs.readdirSync(root, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isDirectory()) {
                const exe = path.join(root, entry.name, 'python.exe');
                if (fs.existsSync(exe)) candidatePaths.add(path.normalize(exe));
              } else if (entry.name.toLowerCase() === 'python.exe') {
                candidatePaths.add(path.normalize(path.join(root, entry.name)));
              }
            }
          } catch { /* ignore */ }
        }
      }
    } else {
      // Linux/macOS standard locations
      const unixDirs = ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3'];
      for (const p of unixDirs) {
        if (fs.existsSync(p)) candidatePaths.add(p);
      }
    }

    // 4. Probe each candidate interpreter for version and stability
    const verified = [];
    for (const binPath of candidatePaths) {
      const info = await this._probePython(binPath);
      if (info && info.valid) {
        verified.push(info);
      }
    }

    return verified;
  }

  /**
   * Executes a small probe snippet against a Python binary to get its exact version and ABI.
   */
  static async _probePython(binPath) {
    try {
      const script = 'import sys, platform; print(str(sys.version_info.major) + "." + str(sys.version_info.minor) + "." + str(sys.version_info.micro) + "|" + str(platform.python_implementation()) + "|" + str(sys.platform) + "|" + str(sys.prefix))';
      const { stdout } = await execFileAsync(binPath, ['-c', script], { timeout: 6000 });
      const parts = stdout.trim().split('|');
      if (parts.length < 3) return null;

      const [versionStr, implementation, sysPlatform, sysPrefix] = parts;
      const [major, minor, micro] = versionStr.split('.').map(n => parseInt(n, 10));

      // Check if pip module is available directly via -m pip
      let hasPip = false;
      try {
        await execFileAsync(binPath, ['-m', 'pip', '--version'], { timeout: 6000 });
        hasPip = true;
      } catch { /* pip not installed in this env */ }

      // Check if this is an experimental MSYS2/MinGW build
      const isMsys = binPath.toLowerCase().includes('msys64') || (sysPlatform === 'win32' && implementation !== 'CPython');

      return {
        binPath,
        version: versionStr,
        major,
        minor,
        micro,
        implementation,
        sysPlatform,
        sysPrefix,
        hasPip,
        isMsys,
        valid: major === 3,
      };
    } catch {
      return null;
    }
  }

  /**
   * Discovers Node.js runtime interpreters.
   */
  static async _discoverNodeInterpreters() {
    const list = [];
    const isWin = process.platform === 'win32';

    // 1. Current process node
    if (process.execPath && fs.existsSync(process.execPath)) {
      list.push({
        binPath: process.execPath,
        version: process.version.replace(/^v/, ''),
        isCurrent: true,
      });
    }

    // 2. Discover npm / pnpm / yarn in PATH
    let npmPath = 'npm';
    try {
      const whichNpm = isWin ? 'where.exe npm.cmd' : 'which npm';
      const { stdout } = await execAsync(whichNpm, { timeout: 3000 });
      const first = stdout.split(/\r?\n/)[0]?.trim();
      if (first && fs.existsSync(first)) npmPath = first;
    } catch { /* use default npm */ }

    return list.map(item => ({ ...item, npmPath }));
  }

  /**
   * Selects the best Python interpreter.
   * Priority:
   * 1. Standard CPython with version in stable production range (3.9 - 3.12).
   * 2. Python 3.13 if available.
   * 3. Non-MSYS over MSYS (MSYS lacks PyPI binary wheels for pydantic, numpy, etc.).
   */
  static _resolvePythonRuntime(candidates, options = {}) {
    if (!candidates || candidates.length === 0) {
      throw new Error('RUNTIME_NOT_FOUND: No compatible Python 3 runtime detected on host system.');
    }

    const { requiredVersion } = options;

    // Filter candidates matching required version if specified
    let filtered = candidates;
    if (requiredVersion) {
      filtered = candidates.filter(c => this.satisfiesConstraint(c.version, requiredVersion));
      if (filtered.length === 0) {
        const availableStr = candidates.map(c => `v${c.version} (${c.implementation})`).join(', ');
        throw new Error(`RUNTIME_INCOMPATIBLE: Requested Python constraint "${requiredVersion}" cannot be satisfied by any discovered runtime on this host (Discovered: [${availableStr}]).`);
      }
    }

    // Score candidates
    const scored = filtered.map(c => {
      let score = 0;
      // Prefer standard CPython
      if (c.implementation === 'CPython') score += 50;
      // Penalize MSYS2/MinGW because wheels are missing for most AI libs
      if (c.isMsys) score -= 100;
      // Ideal stable range for AI/ML (FastAPI, pydantic, langchain, crewai, torch)
      if (c.minor >= 10 && c.minor <= 12) score += 40;
      else if (c.minor === 9) score += 20;
      else if (c.minor === 13) score += 25;
      else if (c.minor >= 14) score -= 50; // Pre-release
      // Has pip
      if (c.hasPip) score += 20;

      return { candidate: c, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0].candidate;

    return {
      ecosystem: 'python',
      binPath: best.binPath,
      version: best.version,
      major: best.major,
      minor: best.minor,
      hasPip: best.hasPip,
      requiredConstraint: requiredVersion || null,
      // Always run pip as `python -m pip` to eliminate PATH collisions
      pipCommand: `"${best.binPath}" -m pip`,
    };
  }

  /**
   * Selects Node runtime.
   */
  static _resolveNodeRuntime(candidates, options = {}) {
    if (!candidates || candidates.length === 0) {
      return {
        ecosystem: 'node',
        binPath: process.execPath,
        version: process.version.replace(/^v/, ''),
        npmCommand: 'npm',
      };
    }

    const { requiredVersion } = options;
    let filtered = candidates;
    if (requiredVersion) {
      filtered = candidates.filter(c => this.satisfiesConstraint(c.version, requiredVersion));
      if (filtered.length === 0) {
        const availableStr = candidates.map(c => `v${c.version}`).join(', ');
        throw new Error(`RUNTIME_INCOMPATIBLE: Requested Node.js constraint "${requiredVersion}" cannot be satisfied by any discovered Node runtime on this host (Discovered: [${availableStr}]).`);
      }
    }

    const best = filtered[0];
    return {
      ecosystem: 'node',
      binPath: best.binPath,
      version: best.version,
      requiredConstraint: requiredVersion || null,
      npmCommand: best.npmPath || 'npm',
    };
  }

  /**
   * Discovers candidate Java JDK installations dynamically.
   */
  static async _discoverJavaRuntimes() {
    const candidatePaths = new Set();
    const isWin = process.platform === 'win32';

    // 1. Query PATH via where.exe / which
    const whichCmd = isWin ? 'where.exe java' : 'which -a java';
    try {
      const { stdout } = await execAsync(whichCmd, { timeout: 4000 });
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) {
          candidatePaths.add(path.normalize(trimmed));
        }
      }
    } catch { /* not in path */ }

    // 2. Check JAVA_HOME and JDK_HOME
    for (const envVar of ['JAVA_HOME', 'JDK_HOME']) {
      const home = process.env[envVar];
      if (home) {
        const bin = path.join(home, 'bin', isWin ? 'java.exe' : 'java');
        if (fs.existsSync(bin)) candidatePaths.add(path.normalize(bin));
      }
    }

    // 3. Check standard locations
    if (isWin) {
      const searchRoots = [
        'C:\\Program Files\\Java',
        'C:\\Program Files (x86)\\Java',
        'C:\\Program Files\\Common Files\\Oracle\\Java\\javapath',
      ];
      for (const root of searchRoots) {
        if (fs.existsSync(root)) {
          const directJava = path.join(root, 'java.exe');
          if (fs.existsSync(directJava)) {
            candidatePaths.add(path.normalize(directJava));
          } else {
            try {
              const entries = fs.readdirSync(root, { withFileTypes: true });
              for (const e of entries) {
                if (e.isDirectory()) {
                  const exe = path.join(root, e.name, 'bin', 'java.exe');
                  if (fs.existsSync(exe)) candidatePaths.add(path.normalize(exe));
                }
              }
            } catch {}
          }
        }
      }
    } else {
      const unixDirs = [
        '/usr/bin/java',
        '/usr/lib/jvm/default-java/bin/java',
        '/opt/homebrew/opt/openjdk/bin/java',
      ];
      for (const p of unixDirs) {
        if (fs.existsSync(p)) candidatePaths.add(p);
      }
    }

    // Probe candidate java executables
    const verified = [];
    for (const binPath of candidatePaths) {
      try {
        const { stdout, stderr } = await execFileAsync(binPath, ['-version'], { timeout: 3000 });
        const output = (stderr || '') + '\n' + (stdout || '');
        const verMatch = output.match(/(?:java|openjdk)\s+version\s+"([^"]+)"/i) ||
                         output.match(/(?:java|openjdk)\s+([0-9._]+)/i);
        if (verMatch) {
          const fullVer = verMatch[1];
          let major = parseInt(fullVer.split('.')[0], 10);
          if (major === 1 && fullVer.split('.').length > 1) {
            major = parseInt(fullVer.split('.')[1], 10);
          }

          // Locate javac in same directory or PATH
          const binDir = path.dirname(binPath);
          const javacName = isWin ? 'javac.exe' : 'javac';
          let javacPath = path.join(binDir, javacName);
          if (!fs.existsSync(javacPath)) {
            try {
              const { stdout: jcOut } = await execAsync(isWin ? 'where.exe javac' : 'which javac', { timeout: 2500 });
              const firstJc = jcOut.split(/\r?\n/)[0]?.trim();
              if (firstJc && fs.existsSync(firstJc)) javacPath = firstJc;
              else javacPath = null;
            } catch {
              javacPath = null;
            }
          }

          verified.push({
            ecosystem: 'java',
            binPath,
            javacPath: javacPath && fs.existsSync(javacPath) ? path.normalize(javacPath) : null,
            version: fullVer,
            major,
            isJdk: !!javacPath,
          });
        }
      } catch { /* skip unrunnable */ }
    }

    return verified;
  }

  /**
   * Discovers candidate Go installations dynamically.
   */
  static async _discoverGoRuntimes() {
    const candidatePaths = new Set();
    const isWin = process.platform === 'win32';

    // 1. Query PATH
    const whichCmd = isWin ? 'where.exe go' : 'which -a go';
    try {
      const { stdout } = await execAsync(whichCmd, { timeout: 4000 });
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) {
          candidatePaths.add(path.normalize(trimmed));
        }
      }
    } catch { /* not in path */ }

    // 2. GOROOT
    if (process.env.GOROOT) {
      const goBin = path.join(process.env.GOROOT, 'bin', isWin ? 'go.exe' : 'go');
      if (fs.existsSync(goBin)) candidatePaths.add(path.normalize(goBin));
    }

    // 3. Standard locations
    if (isWin) {
      const winPaths = [
        'C:\\Program Files\\Go\\bin\\go.exe',
        'C:\\Go\\bin\\go.exe',
      ];
      for (const p of winPaths) {
        if (fs.existsSync(p)) candidatePaths.add(path.normalize(p));
      }
    } else {
      const unixPaths = ['/usr/local/go/bin/go', '/usr/bin/go', '/opt/homebrew/bin/go'];
      for (const p of unixPaths) {
        if (fs.existsSync(p)) candidatePaths.add(p);
      }
    }

    const verified = [];
    for (const binPath of candidatePaths) {
      try {
        const { stdout } = await execFileAsync(binPath, ['version'], { timeout: 3000 });
        const m = stdout.match(/go\s*version\s*go([0-9.]+)/i);
        if (m) {
          const ver = m[1];
          const parts = ver.split('.');
          const major = parseInt(parts[0], 10);
          const minor = parts.length > 1 ? parseInt(parts[1], 10) : 0;
          verified.push({
            ecosystem: 'go',
            binPath,
            version: ver,
            major,
            minor,
          });
        }
      } catch { /* skip */ }
    }

    return verified;
  }

  static _resolveJavaRuntime(candidates, options = {}) {
    if (!candidates || candidates.length === 0) {
      throw new Error('RUNTIME_NOT_FOUND: Java JDK runtime (java/javac) is not installed or discoverable on this host. Please install a JDK (e.g., OpenJDK 17+) and ensure "java" is in PATH.');
    }

    const { requiredVersion } = options;
    let filtered = candidates;
    if (requiredVersion) {
      filtered = candidates.filter(c => this.satisfiesConstraint(c.version, requiredVersion));
      if (filtered.length === 0) {
        const availableStr = candidates.map(c => `v${c.version}`).join(', ');
        throw new Error(`RUNTIME_INCOMPATIBLE: Requested Java constraint "${requiredVersion}" cannot be satisfied by any discovered Java runtime on this host (Discovered: [${availableStr}]).`);
      }
    }

    // Prefer JDK with javac over JRE
    filtered.sort((a, b) => (b.isJdk ? 1 : 0) - (a.isJdk ? 1 : 0));
    const best = filtered[0];

    return {
      ecosystem: 'java',
      binPath: best.binPath,
      javacPath: best.javacPath,
      version: best.version,
      major: best.major,
      isJdk: best.isJdk,
      requiredConstraint: requiredVersion || null,
    };
  }

  static _resolveGoRuntime(candidates, options = {}) {
    if (!candidates || candidates.length === 0) {
      throw new Error('RUNTIME_NOT_FOUND: Go compiler (go) is not installed or discoverable on this host. Please install Go (https://go.dev/dl/) or ensure "go" is in PATH.');
    }

    const { requiredVersion } = options;
    let filtered = candidates;
    if (requiredVersion) {
      filtered = candidates.filter(c => this.satisfiesConstraint(c.version, requiredVersion));
      if (filtered.length === 0) {
        const availableStr = candidates.map(c => `go${c.version}`).join(', ');
        throw new Error(`RUNTIME_INCOMPATIBLE: Requested Go constraint "${requiredVersion}" cannot be satisfied by any discovered Go runtime on this host (Discovered: [${availableStr}]).`);
      }
    }

    const best = filtered[0];
    return {
      ecosystem: 'go',
      binPath: best.binPath,
      version: best.version,
      major: best.major,
      minor: best.minor,
      requiredConstraint: requiredVersion || null,
    };
  }
}

export default RuntimeResolver;
