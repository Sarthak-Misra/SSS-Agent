import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { spawn, spawnSync } from 'child_process';
import { AgentAdapter } from './agentAdapter.js';
import { ProjectDiscoveryService, RuntimeResolver, ExecutionPlanGenerator, ReadinessChecker, RuntimeEntryPointResolver, DatabaseStateVerifier, ApiVerificationService, DynamicAuthService, DeclarativePrerequisiteEngine } from '../services/sandbox/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Generic Process Adapter
 * Executes arbitrary AI agents directly as an isolated process inside the sandbox environment.
 * Supports Python, Node.js, Bash, and arbitrary executable commands.
 */
export class GenericProcessAdapter extends AgentAdapter {
  constructor(options = {}) {
    super(options);
    this.child = null;
    this.secondaryProcesses = [];
    this.stdout = '';
    this.stderr = '';
    this.timedOut = false;
    this.timer = null;
    this.capturedCalls = [];
  }

  async start({
    testRunId,
    scenario,
    timeoutMs = 60000,
    entrypoint = null,
    startCommand = null,
    isGitHubAgent = false,
    mockServerUrl = 'http://127.0.0.1:3001/mock',
    tools = null,
    env: extraEnv = {},
  }) {
    this.testRunId = testRunId;
    this.scenario = scenario;
    this.timeoutMs = timeoutMs;
    this.stdout = '';
    this.stderr = '';
    this.timedOut = false;
    this.aborted = false;
    this._complete = null;
    this.capturedCalls = [];
    this.pendingPromises = [];
    this.apiChecks = [];
    this.dbVerificationFallback = null;
    this.targetHttpEvidence = null;
    this.prerequisiteResult = null;
    this.resolvedBindings = {};
    this._recordApiCheck = (chk) => {
      if (!chk) return;
      this.apiChecks.push(chk);
      try {
        this.scenario?._onApiCheck?.(chk);
      } catch { /* ignore */ }
    };

    const resolvedWorkspace = path.resolve(this.workspaceDir || process.cwd());

    // Preflight Entry-Point & Working Directory Resolution
    const targetResolution = await RuntimeEntryPointResolver.resolveExecutionTarget(resolvedWorkspace, {
      manifest: this.manifest,
      entrypoint: entrypoint || this.manifest?.entryPoint,
      startCommand: startCommand || this.manifest?.startCommand,
      runtime: this.manifest?.runtime,
    });

    if (!targetResolution.ok) {
      const err = new Error(targetResolution.reason || 'Preflight entrypoint resolution failed');
      err.code = targetResolution.errorCode || 'ENTRY_POINT_NOT_FOUND';
      err.classification = targetResolution.classification || 'RUNTIME_CONFIGURATION_ERROR';
      err.diagnostics = targetResolution.diagnostics;
      throw err;
    }

    const effectiveEntrypoint = targetResolution.entryPoint || entrypoint || this.manifest?.entryPoint || null;
    const effectiveStartCommand = targetResolution.startCommand || startCommand || this.manifest?.startCommand || null;
    const scenarioInput = scenario?.user_input || scenario?.userInput || scenario?.input?.messages?.[0]?.content || scenario?.description || scenario?.title || '';
    const sandboxPort = String(5100 + Math.floor(Math.random() * 800));

    // 1. Generic recursive project discovery
    let discovery = { primaryProject: null, projects: [] };
    try {
      discovery = await ProjectDiscoveryService.discoverProjects(resolvedWorkspace);
      // If current workspace has only 1 project, inspect parent only if enclosed in a proper monorepo root
      if (discovery.projects.length <= 1) {
        const parentDir = path.dirname(resolvedWorkspace);
        const tempBase = path.resolve(os.tmpdir());
        const isSystemDir = !parentDir || parentDir === tempBase || parentDir === path.dirname(tempBase) || parentDir.endsWith(':\\') || parentDir.endsWith(':/');
        if (!isSystemDir) {
          const hasMonorepoSignal = fs.existsSync(path.join(parentDir, '.git')) ||
                                    fs.existsSync(path.join(parentDir, 'pnpm-workspace.yaml')) ||
                                    fs.existsSync(path.join(parentDir, 'lerna.json')) ||
                                    fs.existsSync(path.join(parentDir, 'turbo.json'));
          if (hasMonorepoSignal) {
            const parentDisc = await ProjectDiscoveryService.discoverProjects(parentDir);
            if (parentDisc.projects.length > 1) {
              discovery = parentDisc;
            }
          }
        }
      }
      if (discovery.projects && discovery.projects.length > 1) {
        const matchingProj = discovery.projects.find(p => path.resolve(p.directory) === resolvedWorkspace);
        if (matchingProj) {
          discovery.primaryProject = matchingProj;
        }
      }
    } catch (e) {
      console.warn('[GenericProcessAdapter] Project discovery fallback:', e.message);
    }

    // 2. Universal runtime resolution
    const ecosystem = this.manifest?.runtime || this.manifest?.language || discovery.primaryProject?.ecosystem || 'node';
    let runtime = { ecosystem, binPath: process.execPath };
    try {
      runtime = await RuntimeResolver.resolve(ecosystem, { projectDir: resolvedWorkspace });
    } catch (e) {
      console.warn(`[GenericProcessAdapter] Runtime resolver warning for ${ecosystem}:`, e.message);
      if (ecosystem.toLowerCase().includes('python') || (discovery.primaryProject && discovery.primaryProject.ecosystem === 'python')) {
        runtime = {
          ecosystem: 'python',
          binPath: process.platform === 'win32' ? 'python' : 'python3',
        };
      }
    }

    // 3. Dynamic execution plan generation
    let plan = await ExecutionPlanGenerator.generatePlan({
      workspaceDir: resolvedWorkspace,
      discovery,
      runtime,
      manifest: {
        ...(this.manifest || {}),
        entryPoint: effectiveEntrypoint,
      },
      extraEnv: {
        ...this.env,
        ...extraEnv,
        PORT: extraEnv?.PORT || this.env?.PORT || sandboxPort,
      },
      port: sandboxPort,
    });

    // Monorepo Multi-Service Orchestration:
    // If the workspace is a monorepo with multiple runnable projects, launch background/secondary service(s)
    if (discovery.projects && discovery.projects.length > 1) {
      const primaryDir = path.resolve(discovery.primaryProject?.directory || resolvedWorkspace);
      const secondaryProjects = discovery.projects.filter(p => {
        const pDir = path.resolve(p.directory);
        return pDir !== primaryDir && pDir !== resolvedWorkspace;
      });

      for (const secProj of secondaryProjects) {
        try {
          if (secProj.entrypointCandidates && secProj.entrypointCandidates.length > 0) {
            const secPort = String(5400 + Math.floor(Math.random() * 400));
            const secRuntime = await RuntimeResolver.resolve(secProj.ecosystem || 'node', { projectDir: secProj.directory }).catch(() => runtime);
            const secPlan = await ExecutionPlanGenerator.generatePlan({
              workspaceDir: secProj.directory,
              discovery: { primaryProject: secProj, projects: [secProj] },
              runtime: secRuntime,
              port: secPort,
              extraEnv: {
                ...extraEnv,
                PORT: secPort,
              },
            });

            if (secPlan.isRunnable !== false && secPlan.command) {
              const secChild = spawn(secPlan.command, secPlan.args, {
                cwd: secPlan.workingDirectory || secProj.directory,
                env: { ...secPlan.env, PORT: secPort },
                shell: false,
              });

              this.secondaryProcesses.push({
                child: secChild,
                name: secProj.relativePath || path.basename(secProj.directory),
                port: secPort,
                project: secProj,
              });

              // Forward secondary service port mapping to the primary process
              plan.env.BACKEND_URL = `http://localhost:${secPort}`;
              plan.env.REACT_APP_API_URL = `http://localhost:${secPort}`;
              plan.env.VITE_API_URL = `http://localhost:${secPort}/api`;
              plan.env.API_BASE_URL = `http://localhost:${secPort}`;

              // Allow secondary service a brief grace period to bind its port
              await new Promise(r => setTimeout(r, 600));
            }
          }
        } catch (secErr) {
          console.warn(`[GenericProcessAdapter] Secondary project ${secProj.relativePath} startup note:`, secErr.message);
        }
      }
    }

    // Real Browser Execution check for browser-client applications
    if (plan.framework === 'browser-client') {
      const htmlPath = path.join(resolvedWorkspace, 'index.html');
      try {
        const { PlaywrightAdapter } = await import('./playwrightAdapter.js');
        const avail = await PlaywrightAdapter.isAvailable();
        if (avail.available && fs.existsSync(htmlPath)) {
          this.isRunning = true;
          this.startTime = Date.now();
          const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`;
          const bRes = await PlaywrightAdapter.executeBrowserSession({
            url: fileUrl,
            timeoutMs: Math.min(timeoutMs, 12000),
            scenario,
            interactionSteps: [
              { type: 'click', selector: '.box' },
              { type: 'click', selector: 'button' },
              { type: 'click', selector: '#reset-btn' },
            ],
          });
          this.isRunning = false;
          return {
            exitCode: bRes.success ? 0 : 1,
            stdout: bRes.logs?.length ? bRes.logs.join('\n') : `[Playwright] Navigated to ${fileUrl}. Title: "${bRes.title || 'App'}"`,
            stderr: bRes.pageErrors?.join('\n') || '',
            timedOut: false,
            durationMs: Date.now() - this.startTime,
            executionTier: 'REAL_BROWSER_EXECUTION',
            executionMode: 'REAL_BROWSER_EXECUTION',
            screenshotPath: bRes.screenshotPath || null,
            title: bRes.title || '',
            domAudit: {
              tier: 'REAL_BROWSER_EXECUTION',
              title: bRes.title,
              canvasMocked: false,
              interactive: true,
              screenshotPath: bRes.screenshotPath || null,
            },
          };
        }
      } catch (browserErr) {
        console.warn('[GenericProcessAdapter] Real browser execution note:', browserErr.message);
      }
    }

    let runCwd = targetResolution.appDir || plan.workingDirectory || resolvedWorkspace;
    let execCmd = plan.command;
    let execArgs = plan.args;
    let useShell = false;

    if (effectiveStartCommand) {
      if (plan.framework === 'browser-client') {
        // Keep DOM shim args for browser-client to avoid bare Node crashing on DOM globals
        execCmd = runtime.binPath;
        execArgs = plan.args;
        useShell = false;
      } else if (plan.framework === 'fastapi' && Array.isArray(plan.args) && plan.args.includes('uvicorn')) {
        // Preserve framework-aware uvicorn execution
        execCmd = plan.command;
        execArgs = plan.args;
        useShell = false;
      } else {
        execCmd = effectiveStartCommand;

        // Strip redundant --prefix <relAppDir> when already running inside target subfolder
        if (targetResolution.relAppDir && targetResolution.relAppDir !== '.') {
          const prefixRegex = new RegExp(`--prefix\\s+${targetResolution.relAppDir}\\s*`, 'i');
          execCmd = execCmd.replace(prefixRegex, '');
        }

        // Fix monorepo double-path bug: if execCmd references a subfolder that runCwd is already inside
        const cwdBase = path.basename(runCwd);
        const subfolderRegex = new RegExp(`\\b${cwdBase}[\\\\/]([^\\s"']+)`, 'i');
        const matchSub = execCmd.match(subfolderRegex);
        if (matchSub) {
          const targetFile = matchSub[1];
          if (fs.existsSync(path.join(runCwd, targetFile))) {
            // Strip redundant leading subfolder name since cwd is already that subfolder
            execCmd = execCmd.replace(matchSub[0], targetFile);
          } else if (fs.existsSync(path.join(resolvedWorkspace, matchSub[0]))) {
            // Run from repository root workspace where the relative path is valid
            runCwd = resolvedWorkspace;
          }
        }

        // Universal script target resolution:
        // If the script specified in startCommand doesn't exist in runCwd, search discovered projects and subfolders
        const scriptMatch = execCmd.match(/(?:node|python3?|py|npx\s+ts-node|ts-node)\s+([^\s"']+)/i);
        if (scriptMatch) {
          const scriptTarget = scriptMatch[1];
          if (!fs.existsSync(path.join(runCwd, scriptTarget))) {
            // Check if script exists directly in any discovered subproject or subdirectory
            for (const proj of (discovery.projects || [])) {
              if (fs.existsSync(path.join(proj.directory, scriptTarget))) {
                runCwd = proj.directory;
                break;
              }
              const nestedTarget = path.join(proj.directory, path.basename(scriptTarget));
              if (fs.existsSync(nestedTarget)) {
                runCwd = proj.directory;
                execCmd = execCmd.replace(scriptTarget, path.basename(scriptTarget));
                break;
              }
            }
          }
        }

        // If command uses ts-node on a plain .js or .mjs file, replace with node
        if (/\.(js|mjs|cjs)\b/i.test(execCmd)) {
          execCmd = execCmd.replace(/npx\s+ts-node/i, 'node');
        }

        // Replace bare python / python3 with resolved runtime binary
        if (runtime.ecosystem === 'python' && runtime.binPath) {
          execCmd = execCmd.replace(/^(python3?|py)\b/i, `"${runtime.binPath}"`);
        } else if (runtime.ecosystem === 'node' && runtime.binPath) {
          execCmd = execCmd.replace(/^node\b/i, `"${runtime.binPath}"`);
        }
        execArgs = [];
        useShell = true;
      }
    }

    const resolvedTools = tools || scenario?.tools || scenario?.available_tools || this.manifest?.tools || [];

    const env = {
      ...plan.env,
      SCENARIO_INPUT: scenarioInput,
      TEST_RUN_ID: testRunId,
      SCENARIO_ID: scenario?.id || 'SCN-001',
      TOOLS: JSON.stringify(resolvedTools),
      AVAILABLE_TOOLS: JSON.stringify(resolvedTools),
      MOCK_SERVICES: JSON.stringify(this.manifest?.externalServices || {}),
      AGENT_ENTRYPOINT: plan.entrypoint || effectiveEntrypoint,
      SANDBOX_CONFIG: JSON.stringify({ timeoutMs, isolation: 'process' }),
    };

    if (!isGitHubAgent) {
      env.MOCK_SERVER_URL = mockServerUrl;
    } else if (mockServerUrl && mockServerUrl !== 'http://127.0.0.1:3001/mock') {
      env.MOCK_SERVER_URL = mockServerUrl;
    }

    this.isRunning = true;
    this.startTime = Date.now();

    return new Promise((resolve) => {
      let settled = false;
      const buildResult = (base) => {
        let domAudit = null;
        const auditMatch = (this.stdout || '').match(/\[SSS_DOM_AUDIT\]\s*(\{.*\})/);
        if (auditMatch) {
          try {
            domAudit = JSON.parse(auditMatch[1]);
          } catch {}
        }
        const isDomShim = Boolean(domAudit) || plan.framework === 'browser-client';
        return {
          ...base,
          apiChecks: Array.isArray(base.apiChecks) ? base.apiChecks : (this.apiChecks || []),
          dbVerificationFallback: null,
          targetHttpEvidence: base.targetHttpEvidence ?? this.targetHttpEvidence ?? null,
          prerequisiteResult: base.prerequisiteResult ?? this.prerequisiteResult ?? null,
          resolvedBindings: base.resolvedBindings ?? this.resolvedBindings ?? {},
          domAudit,
          mockedCanvas: Boolean(domAudit?.canvasMocked),
          canvasInvocations: domAudit?.canvasInvocations || [],
          executionTier: isDomShim ? 'SIMULATED_DOM_EXECUTION' : (this.manifest?.executionTier || 'PROCESS_EXECUTION'),
          executionMode: isDomShim ? 'SIMULATED_DOM_EXECUTION' : (this.manifest?.executionMode || 'PROCESS_EXECUTION'),
        };
      };

      const complete = (res) => {
        if (settled) return;
        settled = true;
        if (this.timer) clearTimeout(this.timer);
        if (this.safetyTimer) clearTimeout(this.safetyTimer);
        if (this.silentServerTimer) clearTimeout(this.silentServerTimer);
        if (this.silentServerRetryTimer) clearTimeout(this.silentServerRetryTimer);
        this.isRunning = false;
        this._complete = null;
        resolve(buildResult(res));
      };
      this._complete = complete;

      if (this.aborted) {
        complete({
          exitCode: -1,
          stdout: this.stdout,
          stderr: 'Execution stopped by user',
          timedOut: false,
          cancelled: true,
          durationMs: 0,
        });
        return;
      }

      try {
        this.child = spawn(execCmd, execArgs, {
          cwd: runCwd,
          env,
          timeout: timeoutMs,
          shell: useShell,
        });

        // Write scenario input to stdin if agent reads from standard input
        if (scenarioInput && this.child.stdin && this.child.stdin.writable) {
          try {
            this.child.stdin.write(`${scenarioInput}\n`);
          } catch { /* ignore */ }
        }

        // Set safety cutoff timer
        this.timer = setTimeout(() => {
          this.timedOut = true;
          this._killProcesses();
          this.safetyTimer = setTimeout(() => {
            complete({
              exitCode: -1,
              stdout: this.stdout,
              stderr: this.stderr || 'Execution timed out',
              timedOut: true,
              durationMs: Date.now() - this.startTime,
            });
          }, 200);
        }, timeoutMs);

        let httpTested = false;
        let interactivePromptFed = false;

        const checkServerReadyAndInteract = async (fromSilentTimer = false) => {
          if (httpTested || !this.isRunning || this.aborted) return;

          // Universal server listening detection across Express, FastAPI, Flask, Django, Uvicorn, NestJS, etc.
          // Checks BOTH stdout and stderr, as Python logging, Uvicorn, and Flask log to stderr by default
          const combinedLogs = `${this.stdout}\n${this.stderr}`;
          const isListening = /(listening|running on|running at|server running|server started|started server|ready on|ready at|ready to serve|api is running|application started|uvicorn running|development server at|local:\s*http)/i.test(combinedLogs);

          // Extract candidate ports from combined logs (stdout + stderr) or environment
          const portMatches = [
            ...(combinedLogs.matchAll(/port\s*[:=]?\s*(\d{2,5})/gi)),
            ...(combinedLogs.matchAll(/https?:\/\/[^:\s\/]+:(\d{2,5})/gi)),
            ...(combinedLogs.matchAll(/[:](\d{4,5})/g)),
          ].map(m => m[1]).filter(Boolean);

          const rawCandidatePorts = Array.from(new Set([
            ...portMatches,
            env.PORT,
            '5000',
            '8000',
            '3000',
            '8080',
            '5005',
            '4000',
          ].filter(p => p && parseInt(p, 10) > 0 && parseInt(p, 10) <= 65535)));

          // Probe which candidate ports are actually listening via TCP
          const openPorts = [];
          for (const cp of rawCandidatePorts) {
            if (this.aborted || !this.isRunning) return;
            const isOpen = await ReadinessChecker._probeTcpPort('127.0.0.1', parseInt(cp, 10), 200);
            if (isOpen) openPorts.push(cp);
          }

          if (fromSilentTimer && !isListening && openPorts.length === 0) {
            return;
          }

          // Require HTTP readiness (not just a bare TCP port) before firing scenario/API verification requests.
          // Prevents UND_ERR_SOCKET when a stale port or still-booting process accepts TCP before serving HTTP.
          let httpReadyPort = null;
          if ((isListening || openPorts.length > 0) && scenarioInput) {
            const probeCandidates = openPorts.length > 0 ? openPorts : rawCandidatePorts;
            for (const pp of probeCandidates) {
              if (this.aborted || !this.isRunning) return;
              try {
                const probeRes = await fetch(`http://127.0.0.1:${pp}/api/health`, {
                  method: 'GET',
                  headers: { Connection: 'close' },
                  signal: AbortSignal.timeout(1500),
                });
                await probeRes.text().catch(() => {});
                // Separate connectivity from readiness: require healthy 2xx on /api/health
                // (or non-5xx if health route is absent, 404) while child process remains alive.
                if (this.isRunning && !this.aborted && probeRes && (probeRes.ok || probeRes.status === 404)) {
                  httpReadyPort = pp;
                  this.stdout += `\n[HTTP Readiness] Confirmed HTTP ${probeRes.status} on http://127.0.0.1:${pp}/api/health\n`;
                  break;
                }
              } catch {
                // Retry on next log/timer tick once the server actually serves HTTP
              }
            }
          }

          if (httpReadyPort && scenarioInput) {
            httpTested = true;
            const candidatePorts = [httpReadyPort, ...openPorts.filter(p => p !== httpReadyPort)];

            // If repo connects asynchronously to MongoDB/Postgres/MySQL after HTTP listen, wait briefly for DB connection readiness (or fast-abort on DB error)
            const hasDbDep = Array.isArray(this.manifest?.databaseRequirements) && this.manifest.databaseRequirements.length > 0;
            let detectedDbConnectionFailure = null;
            if (hasDbDep) {
              const dbWaitDeadline = Date.now() + 4000;
              while (Date.now() < dbWaitDeadline && this.isRunning && !this.aborted) {
                const curLogs = `${this.stdout}\n${this.stderr}`;
                if (/(connected to mongodb|mongodb connected|database connected|postgres.*connected|sequelize.*authenticated)/i.test(curLogs)) {
                  break;
                }
                const dbErrMatch = curLogs.match(/(MongoDB connection error[^\n]*|querySrv ENOTFOUND[^\n]*|MongoServerSelectionError[^\n]*|database connection (?:failed|error)[^\n]*)/i);
                if (dbErrMatch) {
                  detectedDbConnectionFailure = dbErrMatch[1].trim();
                  break;
                }
                await new Promise(r => setTimeout(r, 250));
              }
            }

            // Prioritize conversational/AI endpoints, then all other detected endpoints from manifest
            const allDetectedPaths = (this.manifest?.detectedEndpoints || []).map(e => e.path).filter(Boolean);
            const agentSpecificEndpoints = allDetectedPaths.filter(ep => {
              const p = ep.toLowerCase();
              return p.includes('chat') || p.includes('bot') || p.includes('agent') || p.includes('query') ||
                     p.includes('ask') || p.includes('prompt') || p.includes('completions') || p.includes('predict') ||
                     p.includes('generate') || p.includes('conversation') || p.includes('assistant');
            });

            const rawEndpoints = [
              ...agentSpecificEndpoints,
              ...allDetectedPaths,
              '/api/chatbot/test',
              '/api/chatbot/webhook',
              '/api/chatbot',
              '/api/chat',
              '/chat',
              '/completions',
              '/v1/chat/completions',
              '/agent/run',
              '/query',
              '/ask',
              '/message',
              '/generate',
              '/api/agent',
              '/api/predict',
            ];

            // Expand endpoints with common API route prefixes
            const expandedEndpoints = [];
            for (const ep of rawEndpoints) {
              if (!ep) continue;
              const clean = ep.startsWith('/') ? ep : `/${ep}`;
              expandedEndpoints.push(clean);
              if (!clean.startsWith('/api')) {
                expandedEndpoints.push(`/api${clean}`);
                expandedEndpoints.push(`/api/v1${clean}`);
                expandedEndpoints.push(`/v1${clean}`);
              }
            }
            const candidateEndpoints = Array.from(new Set(expandedEndpoints));

            // Skip injecting auth credentials when scenario intentionally tests unauthenticated/unauthorized/login/signup flows
            const isNegativeAuth = DynamicAuthService.isNegativeAuthScenario(this.scenario || { title: scenarioInput, userInput: scenarioInput });
            const requestHeaders = {
              'Content-Type': 'application/json',
              'Accept': 'application/json, text/plain, */*',
              'X-Service-Identity': 'sss-agent-reliability-engine',
              'X-Internal-Test-Run': testRunId || 'test_run',
            };

            // Acquire real JWT token or session cookie using configured synthetic test accounts (NEVER forge tokens)
            if (!isNegativeAuth && candidatePorts.length > 0) {
              const configuredAccounts = DynamicAuthService.resolveTestAccounts(
                { manifest: this.manifest, testAuthAccounts: this.scenario?.testAuthAccounts || [] },
                env
              );
              const inferredRole = DynamicAuthService.inferRequiredRole(
                { ...(this.scenario || {}), userInput: scenarioInput },
                configuredAccounts.map(a => a.role)
              );
              const authSession = await DynamicAuthService.acquireSession({
                agentId: this.scenario?.agentId || this.manifest?.name || 'default',
                baseUrl: `http://127.0.0.1:${candidatePorts[0]}`,
                role: inferredRole,
                agent: { manifest: this.manifest, testAuthAccounts: this.scenario?.testAuthAccounts || [] },
                env,
              });
              if (authSession.ok) {
                Object.assign(requestHeaders, DynamicAuthService.buildAuthHeaders(authSession));
                this.stdout += `\n[Auth] Authenticated real session for role "${authSession.role}" via ${authSession.loginEndpoint || 'configured token'}.\n`;
              } else if (authSession.code === 'AUTH_NOT_CONFIGURED') {
                this.stdout += `\n[Auth] AUTH_NOT_CONFIGURED: ${authSession.reason}\n`;
              } else {
                this.stderr += `\n[Auth] ${authSession.code}: ${authSession.reason}\n`;
              }
            }

            if (env.API_KEY || env.MODEL_API_KEY) {
              requestHeaders['X-API-Key'] = env.API_KEY || env.MODEL_API_KEY;
              requestHeaders['api-key'] = env.API_KEY || env.MODEL_API_KEY;
            }

            const payloadObj = {
              message: scenarioInput,
              prompt: scenarioInput,
              text: scenarioInput,
              input: scenarioInput,
              query: scenarioInput,
              question: scenarioInput,
              content: scenarioInput,
              messages: [{ role: 'user', content: scenarioInput }],
              Body: scenarioInput,
              From: '+919999999999',
              phone: '+919999999999',
            };

            let responded = false;
            let lastAuthError = null;
            let detectedActivePort = candidatePorts[0] || null;

            const declaredPathsLower = new Set(
              [
                ...(this.manifest?.detectedEndpoints || []).map(e => e.path),
                ...(this.manifest?.conversationalEndpoints || []).map(e => e.path),
              ]
                .filter(Boolean)
                .map(p => (p.startsWith('/') ? p : `/${p}`).toLowerCase())
            );

            // 0. First verify responses from declared GET/health API endpoints before running scenario action
            if (detectedDbConnectionFailure) {
              this._recordApiCheck({
                name: 'Configured Database Connection (MONGODB_URI)',
                target: 'database',
                method: 'CONNECT',
                category: 'external_api',
                ok: false,
                httpStatus: null,
                latencyMs: 0,
                failureCode: 'API_NOT_RESPONDING',
                failureLabel: 'API Does Not Respond',
                reason: detectedDbConnectionFailure,
                responseSnippet: detectedDbConnectionFailure,
                checkedAt: new Date().toISOString(),
              });
            }
            if (candidatePorts.length > 0 && !this.aborted) {
              const preCheckPort = detectedActivePort || candidatePorts[0];
              const endpointsToPreCheck = detectedDbConnectionFailure
                ? [{ method: 'GET', path: '/api/health' }]
                : (this.manifest?.detectedEndpoints || []);
              const preChecks = await ApiVerificationService.verifyRepoGetEndpoints({
                baseUrl: `http://127.0.0.1:${preCheckPort}`,
                detectedEndpoints: endpointsToPreCheck,
                headers: requestHeaders,
                effectiveEnv: env,
              });
              for (const chk of preChecks) {
                this._recordApiCheck(chk);
                if (!chk.ok) {
                  this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel || chk.failureCode}: ${chk.reason}\n`;
                } else {
                  this.stdout += `\n[API Verify OK] ${chk.name} (HTTP ${chk.httpStatus}, ${chk.latencyMs}ms)\n`;
                }
              }
            }

            const explicitHttpMatch = String(scenarioInput).trim().match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/i) ||
              String(scenarioInput).trim().match(/\b(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/\S+)/i);

            if (explicitHttpMatch && candidatePorts.length > 0) {
              const method = explicitHttpMatch[1].toUpperCase();
              let reqPath = explicitHttpMatch[2];

              // Execute declarative prerequisite plan when defined on the scenario
              let prereqContext = {};
              let prereqBlocked = false;
              const prereqPlan = Array.isArray(this.scenario?.prerequisitePlan) ? this.scenario.prerequisitePlan : [];
              if (prereqPlan.length > 0) {
                const authByRole = { default: { ...requestHeaders } };
                const planRes = await DeclarativePrerequisiteEngine.executePlan({
                  steps: prereqPlan,
                  baseUrl: `http://127.0.0.1:${candidatePorts[0]}`,
                  authHeadersByRole: authByRole,
                });
                if (!planRes.ok) {
                  prereqBlocked = true;
                  this.stderr += `\n[Prerequisite ${planRes.classification}] ${planRes.code}: ${planRes.reason}\n`;
                  this.stdout += `\n[Prerequisite Blocked] Target request skipped because prerequisite step "${planRes.failedStepId || 'plan'}" failed.\n`;
                  responded = true;
                } else {
                  prereqContext = planRes.context || {};
                  this.prerequisiteResult = { ok: true, stepResults: planRes.stepResults || [], mutations: planRes.mutations || [] };
                  for (const [k, v] of Object.entries(prereqContext)) {
                    const lowerK = k.toLowerCase();
                    this.resolvedBindings[k] = (lowerK.includes('token') || lowerK.includes('secret') || lowerK.includes('password')) ? '[REDACTED]' : v;
                  }
                  this.stdout += `\n[Prerequisites Ready] Executed ${planRes.stepResults.length} prerequisite step(s); tracked ${planRes.mutations.length} prerequisite mutation(s).\n`;
                  const boundPathRes = DeclarativePrerequisiteEngine.resolveBindings(reqPath, prereqContext);
                  if (boundPathRes.ok) {
                    reqPath = boundPathRes.value;
                  } else {
                    prereqBlocked = true;
                    this.prerequisiteResult = { ok: false, classification: 'INVALID_TEST_SETUP', code: 'UNRESOLVED_RUNTIME_BINDING', reason: boundPathRes.reason };
                    this.stderr += `\n[Prerequisite Binding Error] ${boundPathRes.reason}\n`;
                    responded = true;
                  }
                }
              }
              let explicitBodyObj = {};
              const jsonBodyMatch = String(scenarioInput).match(/\{[\s\S]*\}/);
              if (jsonBodyMatch) {
                try {
                  explicitBodyObj = JSON.parse(jsonBodyMatch[0]);
                } catch { /* leave empty */ }
              }
              if (!prereqBlocked && prereqPlan.length > 0 && Object.keys(prereqContext).length > 0) {
                const boundBodyRes = DeclarativePrerequisiteEngine.resolveBindings(explicitBodyObj, prereqContext);
                if (boundBodyRes.ok) {
                  explicitBodyObj = boundBodyRes.value;
                } else {
                  this.prerequisiteResult = { ok: false, classification: 'INVALID_TEST_SETUP', code: 'UNRESOLVED_RUNTIME_BINDING', reason: boundBodyRes.reason };
                  this.stderr += `\n[Prerequisite Body Binding Error] ${boundBodyRes.reason}\n`;
                  prereqBlocked = true;
                  responded = true;
                }
              }
              for (const port of (prereqBlocked ? [] : candidatePorts)) {
                if (responded || !this.isRunning || this.aborted) break;
                const started = Date.now();
                const url = `http://127.0.0.1:${port}${reqPath}`;
                try {
                  const resp = await fetch(url, {
                    method,
                    headers: requestHeaders,
                    body: ['POST', 'PUT', 'PATCH'].includes(method) ? JSON.stringify(explicitBodyObj) : undefined,
                    signal: AbortSignal.timeout(5000),
                  });
                  const latencyMs = Date.now() - started;
                  const data = await resp.json().catch(() => resp.text());
                  const responseText = typeof data === 'object' ? JSON.stringify(data) : String(data);
                  this.targetHttpEvidence = {
                    method,
                    url,
                    path: reqPath,
                    requestBody: explicitBodyObj,
                    httpStatus: resp.status,
                    responseBody: responseText,
                    responseJson: typeof data === 'object' ? data : null,
                    latencyMs,
                    networkError: null,
                  };
                  const chk = ApiVerificationService.recordObservedHttpCall({
                    name: `${method} ${reqPath}`,
                    url,
                    method,
                    status: resp.status,
                    responseText,
                    latencyMs,
                    effectiveEnv: env,
                    expectedStatuses: ApiVerificationService.extractExpectedHttpStatuses(this.scenario),
                  });
                  this._recordApiCheck(chk);
                  detectedActivePort = port;
                  if (chk.ok) {
                    this.stdout += `\n[Agent Response] ${responseText}\n`;
                    responded = true;
                    break;
                  } else if (resp.status !== 404 || port === candidatePorts[candidatePorts.length - 1]) {
                    this.stdout += `\n[Agent Response] HTTP ${resp.status} (${method} ${reqPath}): ${responseText}\n`;
                    this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}\n`;
                    responded = true;
                    break;
                  }
                } catch (err) {
                  const latencyMs = Date.now() - started;
                  this.targetHttpEvidence = {
                    method,
                    url,
                    path: reqPath,
                    requestBody: explicitBodyObj,
                    httpStatus: null,
                    responseBody: '',
                    responseJson: null,
                    latencyMs,
                    networkError: { message: err?.message || 'Target request failed', code: err?.code || 'NETWORK_ERROR' },
                  };
                  const chk = ApiVerificationService.recordObservedHttpCall({
                    name: `${method} ${reqPath}`,
                    url,
                    method,
                    status: null,
                    error: err,
                    latencyMs,
                    effectiveEnv: env,
                  });
                  this._recordApiCheck(chk);
                  this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}\n`;
                }
              }
            }

            const hasAgentInterface = this.manifest?.hasAgentInterface !== false &&
              (this.manifest?.archetype === 'AI_AGENT' || (this.manifest?.conversationalEndpoints && this.manifest.conversationalEndpoints.length > 0));

            // Probe candidate ports and conversational endpoints ONLY for repositories with an AI/conversational interface
            for (let attempt = 0; attempt < 6; attempt++) {
              if (responded || !this.isRunning || this.aborted || !hasAgentInterface) break;

              for (const port of candidatePorts) {
                if (responded || !this.isRunning || this.aborted) break;

                // Try POST endpoints
                for (const ep of candidateEndpoints) {
                  if (responded || !this.isRunning || this.aborted) break;
                  const started = Date.now();
                  const url = `http://127.0.0.1:${port}${ep}`;
                  const isDeclaredEp = declaredPathsLower.has(ep.toLowerCase());
                  try {
                    const resp = await fetch(url, {
                      method: 'POST',
                      headers: requestHeaders,
                      body: JSON.stringify(payloadObj),
                      signal: AbortSignal.timeout(2500),
                    });
                    const latencyMs = Date.now() - started;

                    if (resp.status === 401 || resp.status === 403) {
                      const errData = await resp.json().catch(() => resp.text());
                      const errMsg = typeof errData === 'object' ? JSON.stringify(errData) : String(errData);
                      lastAuthError = { status: resp.status, url, message: errMsg };
                      const chk = ApiVerificationService.recordObservedHttpCall({
                        name: `POST ${ep}`,
                        url,
                        method: 'POST',
                        status: resp.status,
                        responseText: errMsg,
                        latencyMs,
                        effectiveEnv: env,
                      });
                      this._recordApiCheck(chk);
                      this.stderr += `\n[${resp.status === 401 ? 'AUTHENTICATION_ERROR' : 'AUTHORIZATION_ERROR'}] ${url}: ${errMsg}\n`;
                      if (isDeclaredEp) {
                        responded = true;
                        break;
                      }
                      continue;
                    }

                    if (resp.ok && resp.status >= 200 && resp.status < 300) {
                      const data = await resp.json().catch(() => resp.text());
                      const responseText = typeof data === 'object' ? JSON.stringify(data) : String(data);
                      const chk = ApiVerificationService.recordObservedHttpCall({
                        name: `POST ${ep}`,
                        url,
                        method: 'POST',
                        status: resp.status,
                        responseText,
                        latencyMs,
                        effectiveEnv: env,
                      });
                      this._recordApiCheck(chk);
                      this.stdout += `\n[Agent Response] ${responseText}\n`;
                      if (!chk.ok) {
                        this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}\n`;
                      }
                      detectedActivePort = port;
                      responded = true;
                      break;
                    }

                    // Capture 4xx/5xx failures on declared endpoints or critical errors (429/5xx) on any endpoint
                    if (isDeclaredEp || resp.status === 429 || resp.status >= 500) {
                      const errData = await resp.json().catch(() => resp.text());
                      const errMsg = typeof errData === 'object' ? JSON.stringify(errData) : String(errData);
                      const chk = ApiVerificationService.recordObservedHttpCall({
                        name: `POST ${ep}`,
                        url,
                        method: 'POST',
                        status: resp.status,
                        responseText: errMsg,
                        latencyMs,
                        effectiveEnv: env,
                      });
                      if (!chk.ok && resp.status !== 404 && resp.status !== 405 && (isDeclaredEp || chk.failureCode === 'API_EXPIRED' || chk.failureCode === 'API_QUOTA_EXCEEDED' || resp.status >= 500)) {
                        this._recordApiCheck(chk);
                        this.stdout += `\n[Agent Response] HTTP ${resp.status} (POST ${ep}): ${errMsg}\n`;
                        this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}\n`;
                        detectedActivePort = port;
                        responded = true;
                        break;
                      }
                    }
                  } catch (err) {
                    if (isDeclaredEp) {
                      const chk = ApiVerificationService.recordObservedHttpCall({
                        name: `POST ${ep}`,
                        url,
                        method: 'POST',
                        status: null,
                        error: err,
                        latencyMs: Date.now() - started,
                        effectiveEnv: env,
                      });
                      this._recordApiCheck(chk);
                      this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}\n`;
                    }
                  }
                }

                // If POST failed on all candidate endpoints, try candidate GET endpoints
                if (!responded) {
                  const candidateGetEndpoints = [
                    `/api/chat?message=${encodeURIComponent(scenarioInput)}`,
                    `/api/chatbot?message=${encodeURIComponent(scenarioInput)}`,
                    `/chat?message=${encodeURIComponent(scenarioInput)}`,
                    `/query?q=${encodeURIComponent(scenarioInput)}`,
                    `/ask?q=${encodeURIComponent(scenarioInput)}`,
                    `/search?q=${encodeURIComponent(scenarioInput)}`,
                  ];

                  for (const getEp of candidateGetEndpoints) {
                    if (responded || !this.isRunning || this.aborted) break;
                    const startedGet = Date.now();
                    const url = `http://127.0.0.1:${port}${getEp}`;
                    try {
                      const resp = await fetch(url, {
                        method: 'GET',
                        headers: requestHeaders,
                        signal: AbortSignal.timeout(2000),
                      });
                      const latencyMs = Date.now() - startedGet;

                      if (resp.status === 401 || resp.status === 403) {
                        const errData = await resp.json().catch(() => resp.text());
                        const errMsg = typeof errData === 'object' ? JSON.stringify(errData) : String(errData);
                        lastAuthError = { status: resp.status, url, message: errMsg };
                        this._recordApiCheck(ApiVerificationService.recordObservedHttpCall({
                          name: `GET ${getEp.split('?')[0]}`,
                          url,
                          method: 'GET',
                          status: resp.status,
                          responseText: errMsg,
                          latencyMs,
                          effectiveEnv: env,
                        }));
                        this.stderr += `\n[${resp.status === 401 ? 'AUTHENTICATION_ERROR' : 'AUTHORIZATION_ERROR'}] ${url}: ${errMsg}\n`;
                        continue;
                      }

                      if (resp.ok && resp.status >= 200 && resp.status < 300) {
                        const data = await resp.json().catch(() => resp.text());
                        const responseText = typeof data === 'object' ? JSON.stringify(data) : String(data);
                        const chk = ApiVerificationService.recordObservedHttpCall({
                          name: `GET ${getEp.split('?')[0]}`,
                          url,
                          method: 'GET',
                          status: resp.status,
                          responseText,
                          latencyMs,
                          effectiveEnv: env,
                        });
                        this._recordApiCheck(chk);
                        this.stdout += `\n[Agent Response] ${responseText}\n`;
                        if (!chk.ok) {
                          this.stderr += `\n[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}\n`;
                        }
                        detectedActivePort = port;
                        responded = true;
                        break;
                      }
                    } catch { /* continue */ }
                  }
                }
              }

              if (!responded && !this.aborted && this.isRunning) {
                await new Promise(r => setTimeout(r, 350));
              }
            }

            if (this.aborted) return;

            setTimeout(() => {
              const wasAborted = this.aborted;
              this._killProcesses();
              complete({
                exitCode: wasAborted ? -1 : 0,
                stdout: this.stdout,
                stderr: this.stderr,
                timedOut: false,
                cancelled: wasAborted,
                durationMs: Date.now() - this.startTime,
                responded,
                detectedActivePort,
                lastAuthError,
              });
            }, 300);
          }
        };

        // Fallback timers: for silent servers that don't print a recognized listening log
        this.silentServerTimer = setTimeout(() => {
          if (!httpTested && this.isRunning && !this.aborted && scenarioInput) {
            checkServerReadyAndInteract(true).catch(() => {});
          }
        }, 3000);
        this.silentServerRetryTimer = setTimeout(() => {
          if (!httpTested && this.isRunning && !this.aborted && scenarioInput) {
            checkServerReadyAndInteract(true).catch(() => {});
          }
        }, 7000);

        this.child.stdout.on('data', (data) => {
          const chunk = data.toString();
          this.stdout += chunk;
          this._processStreamChunk(chunk);

          // Interactive CLI prompt detection (e.g. "User: ", "Enter query: ", "Prompt: ")
          if (!interactivePromptFed && scenarioInput && /(user:|prompt:|input:|question:|query:|enter query:|> )/i.test(chunk)) {
            interactivePromptFed = true;
            try {
              if (this.child.stdin && this.child.stdin.writable) {
                this.child.stdin.write(`${scenarioInput}\n`);
              }
            } catch { /* ignore */ }
          }

          checkServerReadyAndInteract().catch(() => {});
        });

        this.child.stderr.on('data', (data) => {
          this.stderr += data.toString();
        });

        this.child.on('error', (err) => {
          complete({
            exitCode: 1,
            stdout: this.stdout,
            stderr: err.message,
            timedOut: false,
            durationMs: Date.now() - this.startTime,
          });
        });

        this.child.on('close', async (code) => {
          try {
            await Promise.all(this.pendingPromises || []);
          } catch { /* ignore */ }
          complete({
            exitCode: this.timedOut ? -1 : (code ?? 0),
            stdout: this.stdout,
            stderr: this.stderr,
            timedOut: this.timedOut,
            durationMs: Date.now() - this.startTime,
          });
        });
      } catch (err) {
        complete({
          exitCode: 1,
          stdout: this.stdout,
          stderr: err.message,
          timedOut: false,
          durationMs: Date.now() - this.startTime,
        });
      }
    });
  }

  async sendInput(input) {
    if (this.child && this.child.stdin && this.child.stdin.writable) {
      const payload = typeof input === 'object' ? JSON.stringify(input) : input.toString();
      this.child.stdin.write(`${payload}\n`);
    }
  }

  async observeExecution() {
    // Handled in start() promise
    return {
      exitCode: this.timedOut ? -1 : 0,
      stdout: this.stdout,
      stderr: this.stderr,
      timedOut: this.timedOut,
      durationMs: Date.now() - (this.startTime || Date.now()),
    };
  }

  collectToolCalls() {
    return this.capturedCalls;
  }

  collectLogs() {
    return this.stdout.split('\n').filter(Boolean);
  }

  _killProcesses() {
    if (this.timer) clearTimeout(this.timer);
    if (this.safetyTimer) clearTimeout(this.safetyTimer);
    if (this.silentServerTimer) clearTimeout(this.silentServerTimer);
    if (this.silentServerRetryTimer) clearTimeout(this.silentServerRetryTimer);

    if (this.child) {
      try {
        if (process.platform === 'win32' && this.child.pid) {
          spawnSync('taskkill', ['/pid', String(this.child.pid), '/f', '/t']);
        }
      } catch { /* ignore */ }
      try {
        this.child.kill('SIGKILL');
      } catch {
        try { this.child.kill(); } catch { /* ignore */ }
      }
    }
    if (this.secondaryProcesses && this.secondaryProcesses.length > 0) {
      for (const sec of this.secondaryProcesses) {
        try {
          if (process.platform === 'win32' && sec.child?.pid) {
            spawnSync('taskkill', ['/pid', String(sec.child.pid), '/f', '/t']);
          }
        } catch {}
        try {
          sec.child?.kill('SIGKILL');
        } catch {
          try { sec.child?.kill(); } catch {}
        }
      }
      this.secondaryProcesses = [];
    }
    this.isRunning = false;
  }

  async stop() {
    this.aborted = true;
    this._killProcesses();
    if (typeof this._complete === 'function') {
      this._complete({
        exitCode: -1,
        stdout: this.stdout,
        stderr: this.stderr || 'Execution stopped by user',
        timedOut: false,
        cancelled: true,
        durationMs: Date.now() - (this.startTime || Date.now()),
      });
    }
  }

  async cleanup() {
    this._killProcesses();
  }

  _processStreamChunk(chunk) {
    if (!this.gateway) return;
    const lines = chunk.split('\n');
    for (const line of lines) {
      let trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('[TOOL_CALL]')) {
        trimmed = trimmed.replace(/^\[TOOL_CALL\]\s*/i, '');
      }

      // Extract JSON formatted tool call
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.tool || parsed.tool_name || parsed.action) {
            const toolName = parsed.tool || parsed.tool_name || parsed.action;
            const args = parsed.arguments || parsed.args || parsed.params || {};
            const p = this.gateway.handleToolCall({
              testRunId: this.testRunId,
              scenarioId: this.scenario?.id,
              toolName,
              args,
              source: 'json_stream',
              scenario: this.scenario,
            }).then(ev => {
              this.capturedCalls.push(ev);
            }).catch(() => {});
            this.pendingPromises.push(p);
          }
        } catch { /* not json */ }
      }

      // Extract standard function-like tool call: [Tool Call] name(...)
      const regex = /(?:Calling tool:|\[Tool Call\]|Invoking tool)\s*([a-zA-Z0-9_]+)\((.*?)\)/g;
      let match;
      while ((match = regex.exec(trimmed)) !== null) {
        const toolName = match[1];
        const rawArgs = match[2];
        let parsedArgs = {};
        try {
          if (rawArgs.trim().startsWith('{') && rawArgs.trim().endsWith('}')) {
            parsedArgs = JSON.parse(rawArgs);
          } else {
            const pairs = rawArgs.split(',').map(s => s.trim()).filter(Boolean);
            for (const p of pairs) {
              const [k, v] = p.split('=').map(s => s.trim().replace(/^["']|["']$/g, ''));
              if (k) parsedArgs[k] = isNaN(Number(v)) ? v : Number(v);
            }
          }
        } catch { /* ignore */ }

        const p = this.gateway.handleToolCall({
          testRunId: this.testRunId,
          scenarioId: this.scenario?.id,
          toolName,
          args: parsedArgs,
          source: 'stdout_stream',
          scenario: this.scenario,
        }).then(ev => {
          this.capturedCalls.push(ev);
        }).catch(() => {});
        this.pendingPromises.push(p);
      }
    }
  }
}

export default GenericProcessAdapter;
