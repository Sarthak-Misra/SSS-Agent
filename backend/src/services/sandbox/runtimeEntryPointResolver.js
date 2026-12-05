import fs from 'fs';
import path from 'path';
import { ProjectDiscoveryService } from './projectDiscovery.js';

/**
 * Universal Dynamic Runtime Entry-Point & Working Directory Resolver
 * 
 * Inspects actual repository contents, monorepo structures, package manifests,
 * and entry point candidates to dynamically determine:
 * 1. The target application directory (working directory)
 * 2. The entry point file (relative to workspace and application directory)
 * 3. The verified startup command (prioritizing package.json scripts, framework commands, entry files)
 * 4. Preflight validation verifying files actually exist before process/container launch.
 */
export class RuntimeEntryPointResolver {
  /**
   * Resolves the startup plan and preflight validation for any repository.
   * 
   * @param {string} workspaceDir - Absolute path to repository workspace
   * @param {object} [options]
   * @param {object} [options.manifest] - Existing agent manifest
   * @param {string} [options.entrypoint] - Configured or hint entrypoint
   * @param {string} [options.startCommand] - Configured or hint startCommand
   * @param {string} [options.runtime] - Configured or hint runtime
   * @returns {Promise<object>} Resolved execution details and preflight check
   */
  static async resolveExecutionTarget(workspaceDir, options = {}) {
    if (!workspaceDir || !fs.existsSync(workspaceDir)) {
      return {
        ok: false,
        errorCode: 'INVALID_WORKSPACE_DIR',
        classification: 'RUNTIME_CONFIGURATION_ERROR',
        reason: `Workspace directory does not exist: ${workspaceDir}`,
        diagnostics: {
          repoRoot: workspaceDir,
          exactReason: `Workspace directory "${workspaceDir}" was not found on disk.`,
        },
      };
    }

    const resolvedWorkspace = path.resolve(workspaceDir);

    // 1. Discover projects across repository
    let discovery;
    try {
      discovery = await ProjectDiscoveryService.discoverProjects(resolvedWorkspace);
    } catch (discErr) {
      discovery = {
        rootDir: resolvedWorkspace,
        projects: [],
        primaryProject: null,
      };
    }

    const projects = discovery.projects || [];
    const primaryProj = discovery.primaryProject || projects[0] || {
      directory: resolvedWorkspace,
      relativePath: '.',
      ecosystem: options.runtime || options.manifest?.runtime || 'node',
      entrypointCandidates: [],
      manifests: [],
    };

    // Collect all candidate startup scripts and entrypoints across all projects
    const candidateScripts = [];
    for (const proj of projects) {
      if (proj.scripts) {
        for (const [scriptName, scriptCmd] of Object.entries(proj.scripts)) {
          candidateScripts.push({
            project: proj.relativePath,
            type: 'npm_script',
            name: scriptName,
            command: scriptCmd,
          });
        }
      }
      if (Array.isArray(proj.entrypointCandidates)) {
        for (const cand of proj.entrypointCandidates) {
          candidateScripts.push({
            project: proj.relativePath,
            type: 'entrypoint_file',
            path: cand,
            fullPath: path.resolve(proj.directory, cand),
          });
        }
      }
    }

    // Determine target project directory (where the agent server/app code lives)
    let selectedProj = primaryProj;

    // Check if hints point to a specific subproject
    const hintEntry = options.entrypoint || options.manifest?.entryPoint;
    const hintCmd = options.startCommand || options.manifest?.startCommand;

    if (hintEntry) {
      const cleanHint = hintEntry.replace(/^[/\\]+/, '').replace(/\\/g, '/');
      const matchingProj = projects.find(p => p.relativePath !== '.' && cleanHint.startsWith(p.relativePath + '/'));
      if (matchingProj) {
        selectedProj = matchingProj;
      }
    } else if (hintCmd) {
      const prefixMatch = hintCmd.match(/--prefix\s+([^\s]+)/);
      if (prefixMatch) {
        const matchingProj = projects.find(p => p.relativePath === prefixMatch[1] || p.relativePath === path.normalize(prefixMatch[1]));
        if (matchingProj) {
          selectedProj = matchingProj;
        }
      }
    }

    const appDir = selectedProj.directory || resolvedWorkspace;
    const relAppDir = path.relative(resolvedWorkspace, appDir).replace(/\\/g, '/') || '.';
    const ecosystem = selectedProj.ecosystem || options.runtime || options.manifest?.runtime || 'node';
    const containerWorkingDir = relAppDir === '.' ? '/app' : `/app/${relAppDir}`;

    // Priority 1: Check package.json scripts (start, dev, etc.)
    let resolvedStartCommand = null;
    let resolvedEntryPoint = null;
    let resolvedStrategy = 'ENTRY_FILE';

    // Check selected project's package.json
    let projPkg = null;
    const pkgManifest = (selectedProj.manifests || []).find(m => m.manifest === 'package.json');
    if (pkgManifest && fs.existsSync(pkgManifest.fullPath)) {
      try {
        projPkg = JSON.parse(fs.readFileSync(pkgManifest.fullPath, 'utf8'));
      } catch { /* ignore */ }
    }

    // Also check root package.json if selected project has none
    let rootPkg = null;
    const rootPkgPath = path.join(resolvedWorkspace, 'package.json');
    if (fs.existsSync(rootPkgPath)) {
      try {
        rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
      } catch { /* ignore */ }
    }

    // Priority 1: If caller explicitly passed entrypoint or startCommand, respect their explicit configuration
    if (hintCmd) {
      resolvedStartCommand = hintCmd;
    }
    if (hintEntry) {
      resolvedEntryPoint = hintEntry;
    }

    // Priority 2: package.json "start" script if startCommand not explicitly provided
    if (!resolvedStartCommand && projPkg?.scripts?.start) {
      resolvedStrategy = 'NPM_START';
      resolvedStartCommand = relAppDir === '.' ? 'npm start' : `npm --prefix ${relAppDir} start`;
      if (!resolvedEntryPoint) {
        const entryMatch = projPkg.scripts.start.match(/(?:node|python3?|ts-node)\s+([^\s&|;]+)/i);
        if (entryMatch) {
          resolvedEntryPoint = entryMatch[1];
        }
      }
    } else if (!resolvedStartCommand && rootPkg?.scripts?.start && relAppDir === '.') {
      resolvedStrategy = 'NPM_START';
      resolvedStartCommand = 'npm start';
      if (!resolvedEntryPoint) {
        const entryMatch = rootPkg.scripts.start.match(/(?:node|python3?|ts-node)\s+([^\s&|;]+)/i);
        if (entryMatch) {
          resolvedEntryPoint = entryMatch[1];
        }
      }
    }

    // Priority 2: Framework-specific startup scripts (Next.js, Vite, FastAPI, Flask, Django, Spring Boot, Go)
    if (!resolvedStartCommand) {
      if (ecosystem === 'node' && (projPkg?.dependencies?.next || rootPkg?.dependencies?.next)) {
        resolvedStrategy = 'FRAMEWORK_NEXT';
        resolvedStartCommand = relAppDir === '.' ? 'npm run dev' : `npm --prefix ${relAppDir} run dev`;
        resolvedEntryPoint = 'package.json';
      } else if (ecosystem === 'node' && (projPkg?.dependencies?.vite || rootPkg?.dependencies?.vite)) {
        resolvedStrategy = 'FRAMEWORK_VITE';
        resolvedStartCommand = relAppDir === '.' ? 'npm run dev' : `npm --prefix ${relAppDir} run dev`;
        resolvedEntryPoint = 'index.html';
      } else if (ecosystem === 'python') {
        const pyFiles = ['main.py', 'app.py', 'server.py', 'agent.py', 'run.py', 'src/main.py', 'src/app.py'];
        for (const py of pyFiles) {
          if (fs.existsSync(path.join(appDir, py))) {
            try {
              const content = fs.readFileSync(path.join(appDir, py), 'utf8');
              if (content.includes('FastAPI') || content.includes('fastapi')) {
                resolvedEntryPoint = py;
                resolvedStrategy = 'FRAMEWORK_FASTAPI';
                const mod = py.replace(/\.py$/, '').replace(/[\\/]/g, '.');
                resolvedStartCommand = `uvicorn ${mod}:app --port 8000`;
                break;
              } else if (content.includes('Flask') || content.includes('flask')) {
                resolvedEntryPoint = py;
                resolvedStrategy = 'FRAMEWORK_FLASK';
                resolvedStartCommand = `python ${py}`;
                break;
              }
            } catch { /* continue */ }
          }
        }
        if (!resolvedStartCommand && fs.existsSync(path.join(appDir, 'manage.py'))) {
          resolvedEntryPoint = 'manage.py';
          resolvedStrategy = 'FRAMEWORK_DJANGO';
          resolvedStartCommand = 'python manage.py runserver';
        }
      } else if (ecosystem === 'java' || fs.existsSync(path.join(appDir, 'pom.xml')) || fs.existsSync(path.join(appDir, 'build.gradle'))) {
        if (fs.existsSync(path.join(appDir, 'pom.xml'))) {
          resolvedEntryPoint = 'pom.xml';
          resolvedStrategy = 'BUILD_TOOL_MAVEN';
          resolvedStartCommand = 'mvn spring-boot:run';
        } else if (fs.existsSync(path.join(appDir, 'build.gradle'))) {
          resolvedEntryPoint = 'build.gradle';
          resolvedStrategy = 'BUILD_TOOL_GRADLE';
          resolvedStartCommand = 'gradle bootRun';
        }
      } else if (ecosystem === 'go' || fs.existsSync(path.join(appDir, 'go.mod')) || fs.existsSync(path.join(appDir, 'main.go'))) {
        if (fs.existsSync(path.join(appDir, 'main.go'))) {
          resolvedEntryPoint = 'main.go';
          resolvedStrategy = 'GO_RUN';
          resolvedStartCommand = 'go run main.go';
        } else if (fs.existsSync(path.join(appDir, 'go.mod'))) {
          resolvedEntryPoint = 'go.mod';
          resolvedStrategy = 'GO_RUN';
          resolvedStartCommand = 'go run .';
        }
      }
    }

    // Priority 3: Package metadata "main"
    if (!resolvedStartCommand && projPkg?.main) {
      const mainPath = path.resolve(appDir, projPkg.main);
      if (fs.existsSync(mainPath)) {
        resolvedStrategy = 'PACKAGE_MAIN';
        resolvedEntryPoint = projPkg.main;
        resolvedStartCommand = ecosystem === 'node' ? `node ${projPkg.main}` : `python ${projPkg.main}`;
      }
    }

    // Priority 4: Discovered entry points (server.js, index.js, app.py, main.py, etc.)
    if (!resolvedStartCommand) {
      const candidates = selectedProj.entrypointCandidates || [];
      for (const cand of candidates) {
        const fullCand = path.resolve(appDir, cand);
        if (fs.existsSync(fullCand)) {
          resolvedEntryPoint = cand;
          resolvedStrategy = 'DISCOVERED_ENTRYPOINT';
          resolvedStartCommand = cand.endsWith('.py') ? `python ${cand}` : `node ${cand}`;
          break;
        }
      }
    }

    // If still not resolved, check repository files directly
    if (!resolvedStartCommand) {
      const commonEntries = [
        'server.js', 'index.js', 'app.js', 'main.js',
        'src/server.js', 'src/index.js', 'src/app.js', 'src/main.js',
        'main.py', 'app.py', 'server.py', 'agent.py', 'src/main.py', 'src/app.py',
      ];
      for (const entry of commonEntries) {
        if (fs.existsSync(path.join(appDir, entry))) {
          resolvedEntryPoint = entry;
          resolvedStrategy = 'COMMON_FALLBACK';
          resolvedStartCommand = entry.endsWith('.py') ? `python ${entry}` : `node ${entry}`;
          break;
        }
      }
    }

    // If a hint startCommand or entrypoint was explicitly configured, check and reconcile it
    if (hintCmd && !resolvedStartCommand) {
      resolvedStartCommand = hintCmd;
    }
    if (hintEntry && !resolvedEntryPoint) {
      resolvedEntryPoint = hintEntry;
    }

    // Reconcile user-specified startCommand/entrypoint if they provided one
    if (hintCmd) {
      // If hint command specified "node server.js" but we are in workspace root and server.js is in backend/
      const scriptMatch = hintCmd.match(/(?:node|python3?|npx\s+ts-node)\s+([^\s"']+)/i);
      if (scriptMatch) {
        const targetScript = scriptMatch[1];
        const inAppDir = fs.existsSync(path.join(appDir, targetScript));
        const inWorkspace = fs.existsSync(path.join(resolvedWorkspace, targetScript));

        if (!inAppDir && !inWorkspace) {
          // Find where targetScript actually lives
          const matchingProjWithScript = projects.find(p => fs.existsSync(path.join(p.directory, targetScript)));
          if (matchingProjWithScript) {
            // Re-point to the project where targetScript actually exists
            selectedProj = matchingProjWithScript;
            resolvedStartCommand = hintCmd;
            resolvedEntryPoint = targetScript;
          }
        } else if (inAppDir) {
          resolvedStartCommand = hintCmd;
          resolvedEntryPoint = targetScript;
        } else if (inWorkspace) {
          resolvedStartCommand = hintCmd;
          resolvedEntryPoint = targetScript;
        }
      } else {
        resolvedStartCommand = hintCmd;
      }
    }

    // Final entrypoint normalization
    if (!resolvedEntryPoint && resolvedStartCommand) {
      const m = resolvedStartCommand.match(/(?:node|python3?|ts-node)\s+([^\s"']+)/i);
      if (m) resolvedEntryPoint = m[1];
    }

    // PREFLIGHT VALIDATION: Check that target actually exists on disk before running!
    const preflight = this.validatePreflight({
      workspaceDir: resolvedWorkspace,
      appDir: selectedProj.directory || resolvedWorkspace,
      relAppDir: path.relative(resolvedWorkspace, selectedProj.directory || resolvedWorkspace).replace(/\\/g, '/') || '.',
      ecosystem,
      entryPoint: resolvedEntryPoint,
      startCommand: resolvedStartCommand,
      candidateScripts,
      projects,
    });

    return {
      ok: preflight.ok,
      errorCode: preflight.errorCode || null,
      classification: preflight.classification || null,
      reason: preflight.reason || null,
      diagnostics: preflight.diagnostics || null,
      workspaceDir: resolvedWorkspace,
      appDir: selectedProj.directory || resolvedWorkspace,
      relAppDir: path.relative(resolvedWorkspace, selectedProj.directory || resolvedWorkspace).replace(/\\/g, '/') || '.',
      containerWorkingDir: (path.relative(resolvedWorkspace, selectedProj.directory || resolvedWorkspace).replace(/\\/g, '/') || '.') === '.'
        ? '/app'
        : `/app/${path.relative(resolvedWorkspace, selectedProj.directory || resolvedWorkspace).replace(/\\/g, '/')}`,
      ecosystem,
      entryPoint: resolvedEntryPoint,
      startCommand: resolvedStartCommand,
      strategy: resolvedStrategy,
      discovery,
    };
  }

  /**
   * Preflight checks validating that directories and entry points physically exist on disk.
   */
  static validatePreflight({
    workspaceDir,
    appDir,
    relAppDir,
    ecosystem,
    entryPoint,
    startCommand,
    candidateScripts = [],
    projects = [],
  }) {
    const checkedPaths = [];

    // 1. Verify appDir exists
    if (!fs.existsSync(appDir)) {
      return {
        ok: false,
        errorCode: 'INVALID_WORKING_DIRECTORY',
        classification: 'RUNTIME_CONFIGURATION_ERROR',
        reason: `Selected application directory "${appDir}" does not exist on disk.`,
        diagnostics: {
          detectedRuntime: ecosystem,
          repoRoot: workspaceDir,
          selectedAppDir: appDir,
          selectedEntryPoint: entryPoint,
          generatedStartupCommand: startCommand,
          filesystemValidationResult: { checkedPaths: [appDir], exists: false },
          candidateStartupScriptsDiscovered: candidateScripts,
          exactReason: `Application directory "${appDir}" does not exist on disk.`,
        },
      };
    }

    // 2. If startCommand is npm start / npm run, verify package.json exists and has the script
    let npmCheckFailed = null;
    if (startCommand && /npm\s+(?:--prefix\s+[^\s]+\s+)?run\s+([^\s]+)|npm\s+(?:--prefix\s+[^\s]+\s+)?start/i.test(startCommand)) {
      const prefixMatch = startCommand.match(/--prefix\s+([^\s]+)/);
      const targetDir = prefixMatch ? path.resolve(workspaceDir, prefixMatch[1]) : appDir;
      const targetPkg = path.join(targetDir, 'package.json');
      checkedPaths.push(targetPkg);

      if (!fs.existsSync(targetPkg)) {
        return {
          ok: false,
          errorCode: 'ENTRY_POINT_NOT_FOUND',
          classification: 'RUNTIME_CONFIGURATION_ERROR',
          reason: `package.json required for "${startCommand}" does not exist in "${targetDir}".`,
          diagnostics: {
            detectedRuntime: ecosystem,
            repoRoot: workspaceDir,
            selectedAppDir: appDir,
            selectedEntryPoint: entryPoint,
            generatedStartupCommand: startCommand,
            filesystemValidationResult: { checkedPaths, exists: false },
            candidateStartupScriptsDiscovered: candidateScripts,
            exactReason: `package.json not found in "${targetDir}" for script command "${startCommand}".`,
          },
        };
      }

      try {
        const pkgData = JSON.parse(fs.readFileSync(targetPkg, 'utf8'));
        const scriptName = startCommand.includes('start') ? 'start' : (startCommand.match(/run\s+([^\s]+)/)?.[1] || 'dev');
        if (scriptName !== 'start' && (!pkgData.scripts || !pkgData.scripts[scriptName])) {
          return {
            ok: false,
            errorCode: 'ENTRY_POINT_NOT_FOUND',
            classification: 'RUNTIME_CONFIGURATION_ERROR',
            reason: `Script "${scriptName}" is not defined in ${targetPkg}.`,
            diagnostics: {
              detectedRuntime: ecosystem,
              repoRoot: workspaceDir,
              selectedAppDir: appDir,
              selectedEntryPoint: entryPoint,
              generatedStartupCommand: startCommand,
              filesystemValidationResult: { checkedPaths, exists: false, definedScripts: Object.keys(pkgData.scripts || {}) },
              candidateStartupScriptsDiscovered: candidateScripts,
              exactReason: `Script "${scriptName}" is missing from package.json scripts.`,
            },
          };
        }
      } catch (parseErr) {
        return {
          ok: false,
          errorCode: 'RUNTIME_CONFIGURATION_ERROR',
          classification: 'RUNTIME_CONFIGURATION_ERROR',
          reason: `Failed to parse package.json at ${targetPkg}: ${parseErr.message}`,
          diagnostics: {
            detectedRuntime: ecosystem,
            repoRoot: workspaceDir,
            selectedAppDir: appDir,
            selectedEntryPoint: entryPoint,
            generatedStartupCommand: startCommand,
            filesystemValidationResult: { checkedPaths, parseError: parseErr.message },
            candidateStartupScriptsDiscovered: candidateScripts,
            exactReason: `Syntax error in package.json at ${targetPkg}: ${parseErr.message}`,
          },
        };
      }
    }

    // 3. If file execution or specific entryPoint specified
    if (entryPoint && !['package.json', 'index.html'].includes(entryPoint)) {
      const cleanEntry = entryPoint.replace(/^[/\\]+/, '');
      const pathInAppDir = path.resolve(appDir, cleanEntry);
      const pathInWorkspace = path.resolve(workspaceDir, cleanEntry);
      checkedPaths.push(pathInAppDir, pathInWorkspace);

      const existsInApp = fs.existsSync(pathInAppDir);
      const existsInWorkspace = fs.existsSync(pathInWorkspace);

      if (!existsInApp && !existsInWorkspace) {
        return {
          ok: false,
          errorCode: 'ENTRY_POINT_NOT_FOUND',
          classification: 'RUNTIME_CONFIGURATION_ERROR',
          reason: `Configured entry point "${entryPoint}" does not exist in workspace or project directory.`,
          diagnostics: {
            detectedRuntime: ecosystem,
            repoRoot: workspaceDir,
            selectedAppDir: appDir,
            selectedEntryPoint: entryPoint,
            generatedStartupCommand: startCommand,
            filesystemValidationResult: { checkedPaths, exists: false },
            candidateStartupScriptsDiscovered: candidateScripts,
            exactReason: `Entry point "${entryPoint}" was not found at "${pathInAppDir}" or "${pathInWorkspace}".`,
          },
        };
      }
    }

    // If no entrypoint and no start command could be discovered
    if (!startCommand) {
      return {
        ok: false,
        errorCode: 'ENTRY_POINT_NOT_FOUND',
        classification: 'RUNTIME_CONFIGURATION_ERROR',
        reason: 'No viable entry point or start script could be discovered in the repository.',
        diagnostics: {
          detectedRuntime: ecosystem,
          repoRoot: workspaceDir,
          selectedAppDir: appDir,
          selectedEntryPoint: null,
          generatedStartupCommand: null,
          filesystemValidationResult: { checkedPaths: [appDir], exists: false },
          candidateStartupScriptsDiscovered: candidateScripts,
          exactReason: 'Repository lacks a runnable entry point (e.g. server.js, index.js, app.py, main.py, or package.json start script).',
        },
      };
    }

    return { ok: true };
  }
}

export default RuntimeEntryPointResolver;
