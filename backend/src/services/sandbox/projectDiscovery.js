import fs from 'fs';
import path from 'path';

/**
 * Generic Recursive Project Discovery Service
 * Discovers project roots, nested applications, monorepo packages, manifests,
 * and lockfiles without assuming hardcoded directory names.
 */
export class ProjectDiscoveryService {
  static IGNORED_DIRS = new Set([
    'node_modules',
    '.git',
    '.svn',
    '.hg',
    '__pycache__',
    '.pytest_cache',
    '.mypy_cache',
    '.tox',
    '.venv',
    'venv',
    'env',
    '.env',
    'virtualenv',
    'dist',
    'build',
    'out',
    '.next',
    '.nuxt',
    '.output',
    '.turbo',
    'target',
    '.gradle',
    'vendor',
    '.idea',
    '.vscode',
    '.cache',
    'coverage',
  ]);

  static MANIFEST_SIGNATURES = {
    python: [
      'requirements.txt',
      'pyproject.toml',
      'setup.py',
      'setup.cfg',
      'Pipfile',
      'Pipfile.lock',
      'poetry.lock',
      'uv.lock',
      'environment.yml',
    ],
    node: [
      'package.json',
      'package-lock.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'bun.lockb',
      'tsconfig.json',
    ],
    java: [
      'pom.xml',
      'build.gradle',
      'build.gradle.kts',
    ],
    go: [
      'go.mod',
    ],
    rust: [
      'Cargo.toml',
    ],
    docker: [
      'Dockerfile',
      'compose.yaml',
      'compose.yml',
      'docker-compose.yml',
      'docker-compose.yaml',
    ],
  };

  /**
   * Recursively scans directory and discovers all projects, manifests, and candidate entrypoints.
   * @param {string} rootDir
   * @param {object} options - { maxDepth: 5, maxFiles: 2000 }
   * @returns {Promise<object>} Discovery result
   */
  static async discoverProjects(rootDir, options = {}) {
    if (!rootDir || !fs.existsSync(rootDir)) {
      throw new Error(`Directory does not exist: ${rootDir}`);
    }

    const maxDepth = options.maxDepth || 5;
    const maxFiles = options.maxFiles || 2500;
    let fileCount = 0;

    const discoveredProjects = new Map(); // dirPath -> projectInfo
    const allFiles = [];

    const scan = (currentDir, currentDepth) => {
      if (currentDepth > maxDepth || fileCount >= maxFiles) return;

      let entries;
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        return; // Ignore permission/inaccessible folders
      }

      const filesInThisDir = [];
      const subDirs = [];

      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!this.IGNORED_DIRS.has(entry.name)) {
            subDirs.push(path.join(currentDir, entry.name));
          }
        } else if (entry.isFile()) {
          fileCount++;
          const relativePath = path.relative(rootDir, path.join(currentDir, entry.name)).replace(/\\/g, '/');
          const fileObj = {
            name: entry.name,
            fullPath: path.join(currentDir, entry.name),
            relativePath,
            dir: currentDir,
            relDir: path.relative(rootDir, currentDir).replace(/\\/g, '/') || '.',
          };
          filesInThisDir.push(fileObj);
          allFiles.push(fileObj);
        }
      }

      // Check if this directory qualifies as a project root
      const detectedManifests = [];
      let detectedEcosystem = null;

      for (const [ecosystem, signatures] of Object.entries(this.MANIFEST_SIGNATURES)) {
        for (const sig of signatures) {
          const match = filesInThisDir.find(f => f.name.toLowerCase() === sig.toLowerCase());
          if (match) {
            detectedManifests.push({
              ecosystem,
              manifest: sig,
              fullPath: match.fullPath,
              relativePath: match.relativePath,
            });
            if (!detectedEcosystem && ecosystem !== 'docker') {
              detectedEcosystem = ecosystem;
            }
          }
        }
      }

      if (detectedManifests.length > 0) {
        const relPath = path.relative(rootDir, currentDir).replace(/\\/g, '/') || '.';
        discoveredProjects.set(currentDir, {
          directory: currentDir,
          relativePath: relPath,
          ecosystem: detectedEcosystem || 'docker',
          manifests: detectedManifests,
          files: filesInThisDir,
        });
      } else if (filesInThisDir.some(f => /^(server|index|app|main|agent)\.(js|ts|py|go|java)$/i.test(f.name)) || (currentDir === rootDir && filesInThisDir.length > 0)) {
        // Subdirectory containing runnable entrypoint (e.g. backend/server.js) or manifest-free root
        const hasJs = filesInThisDir.some(f => /\.(js|ts|html)$/i.test(f.name));
        const hasPy = filesInThisDir.some(f => /\.py$/i.test(f.name));
        const hasJava = filesInThisDir.some(f => /\.java$/i.test(f.name));
        const hasGo = filesInThisDir.some(f => /\.go$/i.test(f.name));
        const ecosystem = hasPy ? 'python' : (hasJs ? 'node' : (hasJava ? 'java' : (hasGo ? 'go' : 'unknown')));
        const relPath = path.relative(rootDir, currentDir).replace(/\\/g, '/') || '.';

        discoveredProjects.set(currentDir, {
          directory: currentDir,
          relativePath: relPath,
          ecosystem,
          manifests: [],
          files: filesInThisDir,
        });
      }

      // Recurse into subdirectories
      for (const subDir of subDirs) {
        scan(subDir, currentDepth + 1);
      }
    };

    scan(rootDir, 0);

    const projectList = Array.from(discoveredProjects.values());

    // Enrich each discovered project with package info & entrypoint candidates
    for (const proj of projectList) {
      proj.entrypointCandidates = this._findEntrypointCandidates(proj.directory, proj.ecosystem, allFiles);
      proj.isMonorepo = projectList.length > 1;
      
      // Parse package.json or requirements if available
      if (proj.ecosystem === 'node') {
        const pkgManifest = proj.manifests.find(m => m.manifest === 'package.json');
        if (pkgManifest && fs.existsSync(pkgManifest.fullPath)) {
          try {
            const raw = JSON.parse(fs.readFileSync(pkgManifest.fullPath, 'utf8'));
            proj.name = raw.name || path.basename(proj.directory);
            proj.main = raw.main;
            proj.scripts = raw.scripts || {};
            proj.dependencies = Object.keys(raw.dependencies || {});
            proj.devDependencies = Object.keys(raw.devDependencies || {});
          } catch { /* ignore */ }
        }
      } else if (proj.ecosystem === 'python') {
        proj.name = path.basename(proj.directory);
      }
    }

    // Determine primary application project
    const primaryProject = this._selectPrimaryProject(projectList, rootDir, allFiles);

    return {
      rootDir,
      isMonorepo: projectList.length > 1,
      totalDiscoveredProjects: projectList.length,
      projects: projectList,
      primaryProject,
      allFilesCount: allFiles.length,
    };
  }

  /**
   * Identifies candidate entry points for a project directory.
   */
  static _findEntrypointCandidates(projectDir, ecosystem, allFiles) {
    const candidates = [];
    const directFiles = allFiles.filter(f => f.dir === projectDir);

    const pythonNames = [
      'main.py', 'app.py', 'agent.py', 'server.py', 'run.py',
      'api.py', 'cli.py', 'index.py', 'service.py', 'worker.py',
    ];
    const nodeNames = [
      'index.js', 'server.js', 'app.js', 'main.js', 'agent.js',
      'index.ts', 'server.ts', 'app.ts', 'main.ts', 'script.js',
    ];
    const javaNames = [
      'Main.java', 'App.java', 'Application.java', 'Server.java', 'Agent.java',
      'app.jar', 'main.jar', 'server.jar',
    ];
    const goNames = [
      'main.go', 'app.go', 'server.go', 'agent.go',
    ];

    let targetNames = nodeNames;
    if (ecosystem === 'python') targetNames = pythonNames;
    else if (ecosystem === 'java') targetNames = javaNames;
    else if (ecosystem === 'go') targetNames = goNames;

    for (const name of targetNames) {
      const found = directFiles.find(f => f.name.toLowerCase() === name.toLowerCase());
      if (found) {
        const relToProj = path.relative(projectDir, found.fullPath).replace(/\\/g, '/');
        candidates.push(relToProj);
      }
    }

    // Look one level deeper (e.g. src/main.py, app/main.py, src/index.js, src/Main.java, cmd/main.go)
    const nested = allFiles.filter(f => {
      const relToProj = path.relative(projectDir, f.fullPath).replace(/\\/g, '/');
      const depth = relToProj.split('/').length;
      return depth === 2 && targetNames.some(t => t.toLowerCase() === f.name.toLowerCase());
    });

    for (const nf of nested) {
      const relToProj = path.relative(projectDir, nf.fullPath).replace(/\\/g, '/');
      candidates.push(relToProj);
    }

    if (ecosystem === 'java') {
      const jarFiles = allFiles.filter(f => f.name.endsWith('.jar') && (f.dir.includes('target') || f.dir.includes('build')));
      for (const jf of jarFiles) {
        candidates.push(path.relative(projectDir, jf.fullPath).replace(/\\/g, '/'));
      }
    }

    return [...new Set(candidates)];
  }

  /**
   * Chooses the primary runnable project among discovered projects.
   * Prefers backend/agent/api projects over static clients or docs.
   */
  static _selectPrimaryProject(projects, rootDir, allFiles = []) {
    if (!projects || projects.length === 0) {
      const hasPy = allFiles.some(f => /\.py$/i.test(f.name));
      const hasJs = allFiles.some(f => /\.(js|ts)$/i.test(f.name));
      const eco = hasPy ? 'python' : (hasJs ? 'node' : 'unknown');
      return {
        directory: rootDir,
        relativePath: '.',
        ecosystem: eco,
        manifests: [],
        entrypointCandidates: [],
      };
    }

    if (projects.length === 1) {
      return projects[0];
    }

    // Monorepo scoring heuristic
    let best = projects[0];
    let highestScore = -1;

    for (const p of projects) {
      let score = 0;
      const lowerRel = p.relativePath.toLowerCase();

      // Backend / server / agent clues
      if (/backend|server|api|agent|service|bot/i.test(lowerRel)) score += 50;
      if (/frontend|client|ui|web|docs|example|demo/i.test(lowerRel)) score -= 20;

      // Python backends with FastAPI / Flask or Node servers
      if (p.ecosystem === 'python') score += 15;
      if (p.entrypointCandidates.length > 0) score += 10;
      if (p.manifests.some(m => m.manifest === 'requirements.txt' || m.manifest === 'package.json')) score += 10;

      // If at root level
      if (p.relativePath === '.') score += 5;

      if (score > highestScore) {
        highestScore = score;
        best = p;
      }
    }

    return best;
  }
}

export default ProjectDiscoveryService;
