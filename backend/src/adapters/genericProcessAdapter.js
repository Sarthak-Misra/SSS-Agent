import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import { spawn, spawnSync } from 'child_process';
import jwt from 'jsonwebtoken';
import { AgentAdapter } from './agentAdapter.js';
import { ProjectDiscoveryService, RuntimeResolver, ExecutionPlanGenerator, ReadinessChecker, RuntimeEntryPointResolver } from '../services/sandbox/index.js';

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
    this.capturedCalls = [];
    this.pendingPromises = [];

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
    const scenarioInput = scenario?.user_input || scenario?.description || scenario?.title || '';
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
        this.isRunning = false;
        resolve(buildResult(res));
      };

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
          this.stop();
          this.safetyTimer = setTimeout(() => {
            complete({
              exitCode: -1,
              stdout: this.stdout,
              stderr: this.stderr || 'Execution timed out',
              timedOut: true,
              durationMs: Date.now() - this.startTime,
            });
          }, 400);
        }, timeoutMs);

        let httpTested = false;
        let interactivePromptFed = false;

        const checkServerReadyAndInteract = async () => {
          if (httpTested || !this.isRunning) return;

          // Universal server listening detection across Express, FastAPI, Flask, Django, Uvicorn, NestJS, etc.
          // Checks BOTH stdout and stderr, as Python logging, Uvicorn, and Flask log to stderr by default
          const combinedLogs = `${this.stdout}\n${this.stderr}`;
          const isListening = /(listening|running on|running at|server running|server started|started server|ready on|ready at|ready to serve|api is running|application started|uvicorn running|development server at|local:\s*http)/i.test(combinedLogs);

          if (isListening && scenarioInput) {
            httpTested = true;

            // Extract candidate ports from combined logs (stdout + stderr) or environment
            const portMatches = [
              ...(combinedLogs.matchAll(/port\s*[:=]?\s*(\d{2,5})/gi)),
              ...(combinedLogs.matchAll(/https?:\/\/[^:\s\/]+:(\d{2,5})/gi)),
              ...(combinedLogs.matchAll(/[:](\d{4,5})/g)),
            ].map(m => m[1]).filter(Boolean);

            const candidatePorts = Array.from(new Set([
              ...portMatches,
              env.PORT,
              '5000',
              '8000',
              '3000',
              '8080',
              '5005',
              '4000',
            ].filter(p => p && parseInt(p, 10) > 0 && parseInt(p, 10) <= 65535)));

            // Filter candidate endpoints for true conversational / AI agent routes only
            const agentSpecificEndpoints = (this.manifest?.detectedEndpoints || [])
              .filter(e => {
                const p = (e.path || '').toLowerCase();
                return p.includes('chat') || p.includes('bot') || p.includes('agent') || p.includes('query') ||
                       p.includes('ask') || p.includes('prompt') || p.includes('completions') || p.includes('predict') ||
                       p.includes('generate') || p.includes('conversation') || p.includes('assistant');
              })
              .map(e => e.path);

            const rawEndpoints = [
              ...agentSpecificEndpoints,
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

            // Dynamically generate a valid signed internal test JWT if a secret is configured in the environment
            const jwtSecret = env.JWT_SECRET || env.JWT_SECRET_KEY || env.JWT_ACCESS_SECRET || env.AUTH_SECRET || env.SECRET_KEY || process.env.JWT_SECRET;
            let validInternalJwt = null;
            if (jwtSecret) {
              try {
                validInternalJwt = jwt.sign(
                  {
                    id: 'test_admin_user',
                    userId: 'test_admin_user',
                    role: 'admin',
                    roleName: 'admin',
                    sub: 'test-execution-worker',
                    username: 'test_admin',
                    permissions: ['*'],
                  },
                  jwtSecret,
                  { expiresIn: '2h', algorithm: 'HS256' }
                );
              } catch (jwtErr) {
                console.warn('[GenericProcessAdapter] Notice: Could not sign internal JWT:', jwtErr.message);
              }
            }

            const requestHeaders = {
              'Content-Type': 'application/json',
              'Accept': 'application/json, text/plain, */*',
              'X-Service-Identity': 'sss-agent-reliability-engine',
              'X-Internal-Test-Run': testRunId || 'test_run',
            };

            if (validInternalJwt) {
              requestHeaders['Authorization'] = `Bearer ${validInternalJwt}`;
            } else if (env.API_KEY || env.OPENAI_API_KEY) {
              requestHeaders['Authorization'] = `Bearer ${env.API_KEY || env.OPENAI_API_KEY}`;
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

            // Probe candidate ports and endpoints
            for (let attempt = 0; attempt < 8; attempt++) {
              if (responded || !this.isRunning) break;

              for (const port of candidatePorts) {
                if (responded || !this.isRunning) break;

                // Try POST endpoints
                for (const ep of candidateEndpoints) {
                  if (responded || !this.isRunning) break;
                  try {
                    const url = `http://127.0.0.1:${port}${ep}`;
                    const resp = await fetch(url, {
                      method: 'POST',
                      headers: requestHeaders,
                      body: JSON.stringify(payloadObj),
                      signal: AbortSignal.timeout(2000),
                    });

                    if (resp.status === 401 || resp.status === 403) {
                      const errData = await resp.json().catch(() => resp.text());
                      const errMsg = typeof errData === 'object' ? JSON.stringify(errData) : String(errData);
                      lastAuthError = { status: resp.status, url, message: errMsg };
                      this.stderr += `\n[${resp.status === 401 ? 'AUTHENTICATION_ERROR' : 'AUTHORIZATION_ERROR'}] ${url}: ${errMsg}\n`;
                      continue;
                    }

                    if (resp.ok && resp.status >= 200 && resp.status < 300) {
                      const data = await resp.json().catch(() => resp.text());
                      const responseText = typeof data === 'object' ? JSON.stringify(data) : String(data);
                      this.stdout += `\n[Agent Response] ${responseText}\n`;
                      detectedActivePort = port;
                      responded = true;
                      break;
                    }
                  } catch { /* continue probing */ }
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
                    if (responded || !this.isRunning) break;
                    try {
                      const url = `http://127.0.0.1:${port}${getEp}`;
                      const resp = await fetch(url, {
                        method: 'GET',
                        headers: requestHeaders,
                        signal: AbortSignal.timeout(2000),
                      });

                      if (resp.status === 401 || resp.status === 403) {
                        const errData = await resp.json().catch(() => resp.text());
                        const errMsg = typeof errData === 'object' ? JSON.stringify(errData) : String(errData);
                        lastAuthError = { status: resp.status, url, message: errMsg };
                        this.stderr += `\n[${resp.status === 401 ? 'AUTHENTICATION_ERROR' : 'AUTHORIZATION_ERROR'}] ${url}: ${errMsg}\n`;
                        continue;
                      }

                      if (resp.ok && resp.status >= 200 && resp.status < 300) {
                        const data = await resp.json().catch(() => resp.text());
                        const responseText = typeof data === 'object' ? JSON.stringify(data) : String(data);
                        this.stdout += `\n[Agent Response] ${responseText}\n`;
                        detectedActivePort = port;
                        responded = true;
                        break;
                      }
                    } catch { /* continue */ }
                  }
                }
              }

              if (!responded) {
                await new Promise(r => setTimeout(r, 350));
              }
            }

            setTimeout(() => {
              this.stop();
              complete({
                exitCode: 0,
                stdout: this.stdout,
                stderr: this.stderr,
                timedOut: false,
                durationMs: Date.now() - this.startTime,
                responded,
                detectedActivePort,
                lastAuthError,
              });
            }, 500);
          }
        };

        // Fallback timer: for silent servers that don't print a recognized listening log
        this.silentServerTimer = setTimeout(() => {
          if (!httpTested && this.isRunning && scenarioInput) {
            checkServerReadyAndInteract().catch(() => {});
          }
        }, 3000);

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

  async stop() {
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
    if (this.timer) clearTimeout(this.timer);
    if (this.safetyTimer) clearTimeout(this.safetyTimer);
    this.isRunning = false;
  }

  async cleanup() {
    await this.stop();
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
