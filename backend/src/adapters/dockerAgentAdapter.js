import path from 'path';
import { AgentAdapter } from './agentAdapter.js';
import { RuntimeEntryPointResolver } from '../services/sandbox/runtimeEntryPointResolver.js';
import { ReadinessChecker } from '../services/sandbox/readinessChecker.js';
import { DatabaseStateVerifier } from '../services/sandbox/databaseStateVerifier.js';
import { ApiVerificationService } from '../services/sandbox/apiVerificationService.js';
import { DynamicAuthService } from '../services/sandbox/dynamicAuthService.js';
import { DeclarativePrerequisiteEngine } from '../services/sandbox/declarativePrerequisiteEngine.js';

/**
 * Docker & gVisor Agent Adapter
 * Executes arbitrary AI agents within hardened, isolated Docker/gVisor containers.
 * Preserves strict security boundaries:
 * - CapDrop: ['ALL']
 * - ReadonlyRootfs: true
 * - Tmpfs: 64MB on /tmp
 * - Dedicated internal network isolation
 * - Non-root execution
 * - Timeout cutoff
 */
export class DockerAgentAdapter extends AgentAdapter {
  constructor(options = {}) {
    super(options);
    this.dockerService = options.dockerService;
    this.container = null;
    this._abortContainer = null;
    this.aborted = false;
    this.stdout = '';
    this.stderr = '';
    this.timedOut = false;
  }

  async start({
    testRunId,
    scenario,
    timeoutMs = 60000,
    entrypoint = null,
    startCommand = null,
    isGitHubAgent = false,
    mockServerUrl = 'http://127.0.0.1:3001/mock',
    env: passedEnv = null,
  }) {
    if (!this.dockerService || !await this.dockerService.isAvailable()) {
      throw new Error('Docker daemon is not available on this host.');
    }

    if (passedEnv && typeof passedEnv === 'object') {
      this.env = { ...this.env, ...passedEnv };
    }

    this.testRunId = testRunId;
    this.scenario = scenario;
    this.timeoutMs = timeoutMs;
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

    // Dynamic runtime entry-point and working directory resolution with real preflight
    const targetResolution = await RuntimeEntryPointResolver.resolveExecutionTarget(this.workspaceDir, {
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

    const effectiveEntrypoint = targetResolution.entryPoint || 'agent.js';
    let effectiveStartCommand = targetResolution.startCommand || null;
    const scenarioInput = scenario?.user_input || scenario?.userInput || scenario?.input?.messages?.[0]?.content || scenario?.description || scenario?.title || '';
    const containerWorkingDir = targetResolution.containerWorkingDir || '/app';

    let relEntrypoint = effectiveEntrypoint;
    if (this.workspaceDir && path.isAbsolute(relEntrypoint)) {
      relEntrypoint = path.relative(this.workspaceDir, relEntrypoint).replace(/\\/g, '/');
    } else {
      relEntrypoint = relEntrypoint.replace(/\\/g, '/');
    }

    const isPython = relEntrypoint.endsWith('.py') || targetResolution.ecosystem === 'python' || this.manifest?.runtime === 'python';
    const image = isPython ? 's3-agent-sandbox-python:latest' : 's3-agent-sandbox-node:latest';

    // If workingDir inside container is a subfolder (e.g. /app/backend), strip redundant --prefix
    if (containerWorkingDir !== '/app' && effectiveStartCommand) {
      const prefixRegex = new RegExp(`--prefix\\s+${targetResolution.relAppDir}\\s+`, 'i');
      effectiveStartCommand = effectiveStartCommand.replace(prefixRegex, '');
    }

    let cmd;
    if (effectiveStartCommand) {
      cmd = ['sh', '-c', effectiveStartCommand];
    } else {
      cmd = isPython ? ['python', relEntrypoint] : ['node', relEntrypoint];
    }

    const containerMockUrl = (mockServerUrl || 'http://host.docker.internal:3001/mock')
      .replace(/localhost/g, 'host.docker.internal')
      .replace(/127\.0\.0\.1/g, 'host.docker.internal');

    const env = [
      `SCENARIO_INPUT=${scenarioInput}`,
      `TEST_RUN_ID=${testRunId}`,
      `SCENARIO_ID=${scenario?.id || 'SCN-001'}`,
      `TOOLS=${JSON.stringify(scenario?.available_tools || this.manifest?.tools || [])}`,
      `MOCK_SERVICES=${JSON.stringify(this.manifest?.externalServices || {})}`,
      `AGENT_ENTRYPOINT=${relEntrypoint}`,
      `SANDBOX_CONFIG=${JSON.stringify({ timeoutMs, isolation: 'container' })}`,
      `NODE_ENV=production`,
      `CI=true`,
      `npm_config_cache=/tmp/.npm`,
    ];

    if (!isGitHubAgent) {
      env.push(`MOCK_SERVER_URL=${containerMockUrl}`);
    } else if (mockServerUrl && mockServerUrl !== 'http://127.0.0.1:3001/mock') {
      env.push(`MOCK_SERVER_URL=${containerMockUrl}`);
    }

    if (this.env && typeof this.env === 'object') {
      for (const [k, v] of Object.entries(this.env)) {
        if (v !== undefined && v !== null) {
          env.push(`${k}=${v}`);
        }
      }
    }

    const containerName = `s3-sandbox-${(scenario?.id || 'scn').replace(/[^a-zA-Z0-9_-]/g, '_')}-${Date.now().toString(36)}`;

    const onRunning = async (container, { getLogs, inspect, stop }) => {
      const pollStart = Date.now();
      const maxProbeMs = Math.min(timeoutMs - 1500, 25000);
      let detectedPort = null;
      let hostMappedPort = null;

      while (Date.now() - pollStart < maxProbeMs) {
        const logs = await getLogs().catch(() => '');
        const isListening = /(listening|running on|running at|server running|server started|started server|ready on|ready at|ready to serve|api is running|application started|connected to mongodb)/i.test(logs);

        if (isListening || (Date.now() - pollStart > 3000)) {
          const info = await inspect().catch(() => null);
          const portBindings = info?.NetworkSettings?.Ports || {};

          const portMatches = [
            ...(logs.matchAll(/port\s*[:=]?\s*(\d{2,5})/gi)),
            ...(logs.matchAll(/https?:\/\/[^:\s\/]+:(\d{2,5})/gi)),
            ...(logs.matchAll(/[:](\d{4,5})/g)),
          ].map(m => m[1]).filter(Boolean);

          const candidateContainerPorts = Array.from(new Set([
            ...portMatches,
            this.env?.PORT,
            '5001',
            '5000',
            '3000',
            '8000',
            '8080',
            '5005',
            '5553',
          ].filter(Boolean)));

          for (const cp of candidateContainerPorts) {
            const tcpKey = `${cp}/tcp`;
            if (portBindings[tcpKey] && portBindings[tcpKey][0]?.HostPort) {
              const hp = portBindings[tcpKey][0].HostPort;
              // Require an actual HTTP response (NOT just docker-proxy's TCP accept!)
              try {
                const probe = await fetch(`http://127.0.0.1:${hp}/api/health`, {
                  method: 'GET',
                  headers: { Connection: 'close' },
                  signal: AbortSignal.timeout(800),
                });
                await probe.text().catch(() => {});
                if (probe.ok || probe.status === 404) {
                  detectedPort = cp;
                  hostMappedPort = hp;
                  break;
                }
              } catch { /* port forwarded by docker-proxy, but app inside not listening on this port */ }
            }
          }

          if (hostMappedPort) break;
        }

        await new Promise(r => setTimeout(r, 250));
      }

      if (!hostMappedPort) {
        return {
          exitCode: 1,
          classification: 'INFRASTRUCTURE_ERROR',
          stdoutAppend: `\n[Server Lifecycle] INFRASTRUCTURE_ERROR: Process started; no candidate HTTP port responded to /api/health within ${maxProbeMs}ms.`,
          stderrAppend: `\n[Readiness Failed] No candidate HTTP port became HTTP-ready within ${maxProbeMs}ms.\n`,
        };
      }

      // Wait briefly for DB connection readiness before running DB-backed GET probes (or fast-abort on DB error)
      const hasDbDep = Array.isArray(this.manifest?.databaseRequirements) && this.manifest.databaseRequirements.length > 0;
      let detectedDbConnectionFailure = null;
      if (hasDbDep) {
        const dbWaitDeadline = Date.now() + 3500;
        while (Date.now() < dbWaitDeadline && !this.aborted) {
          const curLogs = await getLogs().catch(() => '');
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

      // Skip injecting auth credentials when scenario intentionally tests unauthenticated/unauthorized/login/signup flows
      const isNegativeAuth = DynamicAuthService.isNegativeAuthScenario(this.scenario || { title: scenarioInput, userInput: scenarioInput });
      const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/plain, */*',
        'X-Service-Identity': 'sss-agent-reliability-engine',
        'X-Internal-Test-Run': testRunId || 'test_run',
      };

      // Acquire real JWT token or session cookie using configured synthetic test accounts (NEVER forge tokens)
      if (!isNegativeAuth && hostMappedPort) {
        const configuredAccounts = DynamicAuthService.resolveTestAccounts(
          { manifest: this.manifest, testAuthAccounts: this.scenario?.testAuthAccounts || [] },
          this.env || {}
        );
        const inferredRole = DynamicAuthService.inferRequiredRole(
          { ...(this.scenario || {}), userInput: scenarioInput },
          configuredAccounts.map(a => a.role)
        );
        const authSession = await DynamicAuthService.acquireSession({
          agentId: this.scenario?.agentId || this.manifest?.name || 'default',
          baseUrl: `http://127.0.0.1:${hostMappedPort}`,
          role: inferredRole,
          agent: { manifest: this.manifest, testAuthAccounts: this.scenario?.testAuthAccounts || [] },
          env: this.env || {},
        });
        if (authSession.ok) {
          Object.assign(headers, DynamicAuthService.buildAuthHeaders(authSession));
          this.stdout += `\n[Auth] Authenticated real session for role "${authSession.role}" via ${authSession.loginEndpoint || 'configured token'}.\n`;
        } else if (authSession.code === 'AUTH_NOT_CONFIGURED') {
          this.stdout += `\n[Auth] AUTH_NOT_CONFIGURED: ${authSession.reason}\n`;
        } else {
          this.stderr += `\n[Auth] ${authSession.code}: ${authSession.reason}\n`;
        }
      }

      // 1. Proactive Server Readiness Probe (retry loop until container actually serves HTTP 2xx)
      let readinessLog = `[Readiness Failed] Port ${detectedPort} (host ${hostMappedPort}) did not become HTTP-ready within 15s.`;
      let serverReady = false;
      const apiVerifyLogs = [];
      const healthEndpoints = ['/api/health', '/health', '/ping', '/'];
      const readinessDeadline = Date.now() + 15000;
      while (Date.now() < readinessDeadline && !serverReady) {
        for (const hep of healthEndpoints) {
          try {
            const healthRes = await fetch(`http://127.0.0.1:${hostMappedPort}${hep}`, {
              method: 'GET',
              headers: { ...headers, Connection: 'close' },
              signal: AbortSignal.timeout(2000),
            });
            await healthRes.text().catch(() => {});
            if (healthRes.ok) {
              readinessLog = `[Readiness Probe] Server verified healthy via ${hep} (HTTP ${healthRes.status}).`;
              serverReady = true;
              break;
            }
          } catch { /* container still booting; retry */ }
        }
        if (!serverReady) {
          await new Promise(r => setTimeout(r, 350));
        }
      }

      if (!serverReady) {
        this._recordApiCheck({
          name: 'GET /api/health',
          target: `http://127.0.0.1:${hostMappedPort}/api/health`,
          method: 'GET',
          category: 'infrastructure',
          ok: false,
          httpStatus: null,
          latencyMs: 0,
          failureCode: 'INFRASTRUCTURE_ERROR',
          failureLabel: 'Container Not HTTP Ready',
          reason: readinessLog,
          responseSnippet: readinessLog,
          checkedAt: new Date().toISOString(),
        });
        return {
          stdout: `${this.stdout}\n${readinessLog}\n`,
          stderr: `${this.stderr}\n${readinessLog}\n`,
          exitCode: 1,
          timedOut: false,
          durationMs: Date.now() - this.startTime,
          apiChecks: this.apiChecks,
          classification: 'INFRASTRUCTURE_ERROR',
        };
      }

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

      const preChecks = await ApiVerificationService.verifyRepoGetEndpoints({
        baseUrl: `http://127.0.0.1:${hostMappedPort}`,
        detectedEndpoints: detectedDbConnectionFailure
          ? [{ method: 'GET', path: '/api/health' }]
          : (this.manifest?.detectedEndpoints || []),
        headers,
        effectiveEnv: this.env || {},
      });
      for (const chk of preChecks) {
        this._recordApiCheck(chk);
        apiVerifyLogs.push(
          chk.ok
            ? `[API Verify OK] ${chk.name} (HTTP ${chk.httpStatus}, ${chk.latencyMs}ms)`
            : `[API Verify Failed] ${chk.name} -> ${chk.failureLabel || chk.failureCode}: ${chk.reason}`
        );
      }

      // 2. Conversational Agent / API Interaction
      const hasAgentInterface = this.manifest?.hasAgentInterface !== false &&
        (this.manifest?.archetype === 'AI_AGENT' || (this.manifest?.conversationalEndpoints && this.manifest.conversationalEndpoints.length > 0));
      const explicitHttpMatch = scenarioInput
        ? (String(scenarioInput).trim().match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)/i) ||
           String(scenarioInput).trim().match(/\b(GET|POST|PUT|PATCH|DELETE)\s+(\/api\/\S+)/i))
        : null;

      let responded = false;
      let responseBody = '';

      if (!this.aborted && explicitHttpMatch) {
        const method = explicitHttpMatch[1].toUpperCase();
        let reqPath = explicitHttpMatch[2];
        let prereqContext = {};
        let prereqBlocked = false;
        const prereqPlan = Array.isArray(this.scenario?.prerequisitePlan) ? this.scenario.prerequisitePlan : [];
        if (prereqPlan.length > 0) {
          const planRes = await DeclarativePrerequisiteEngine.executePlan({
            steps: prereqPlan,
            baseUrl: `http://127.0.0.1:${hostMappedPort}`,
            authHeadersByRole: { default: { ...headers } },
          });
          if (!planRes.ok) {
            prereqBlocked = true;
            this.prerequisiteResult = { ok: false, classification: planRes.classification, code: planRes.code, reason: planRes.reason, failedStepId: planRes.failedStepId, stepResults: planRes.stepResults || [] };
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
          } catch { /* keep empty or raw */ }
        }
        if (!prereqBlocked && prereqPlan.length > 0 && Object.keys(prereqContext).length > 0) {
          const boundBodyRes = DeclarativePrerequisiteEngine.resolveBindings(explicitBodyObj, prereqContext);
          if (boundBodyRes.ok) {
            explicitBodyObj = boundBodyRes.value;
          } else {
            prereqBlocked = true;
            this.prerequisiteResult = { ok: false, classification: 'INVALID_TEST_SETUP', code: 'UNRESOLVED_RUNTIME_BINDING', reason: boundBodyRes.reason };
            this.stderr += `\n[Prerequisite Body Binding Error] ${boundBodyRes.reason}\n`;
            responded = true;
          }
        }
        const url = `http://127.0.0.1:${hostMappedPort}${reqPath}`;
        const started = Date.now();
        if (!prereqBlocked) try {
          const res = await fetch(url, {
            method,
            headers,
            body: ['POST', 'PUT', 'PATCH'].includes(method) ? JSON.stringify(explicitBodyObj) : undefined,
            signal: AbortSignal.timeout(5000),
          });
          const latencyMs = Date.now() - started;
          const data = await res.json().catch(() => res.text());
          responseBody = typeof data === 'object' ? JSON.stringify(data) : String(data);
          this.targetHttpEvidence = {
            method,
            url,
            path: reqPath,
            requestBody: explicitBodyObj,
            httpStatus: res.status,
            responseBody,
            responseJson: typeof data === 'object' ? data : null,
            latencyMs,
            networkError: null,
          };
          const chk = ApiVerificationService.recordObservedHttpCall({
            name: `${method} ${reqPath}`,
            url,
            method,
            status: res.status,
            responseText: responseBody,
            latencyMs,
            effectiveEnv: this.env || {},
            expectedStatuses: ApiVerificationService.extractExpectedHttpStatuses(this.scenario),
          });
          this._recordApiCheck(chk);
          responded = true;
          if (!chk.ok) {
            apiVerifyLogs.push(`[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}`);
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
            effectiveEnv: this.env || {},
          });
          this._recordApiCheck(chk);
          apiVerifyLogs.push(`[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}`);
        }
      }

      if (!this.aborted && !responded && hasAgentInterface && scenarioInput) {
        const detectedPaths = (this.manifest?.detectedEndpoints || []).map(e => e.path).filter(Boolean);
        const declaredSet = new Set(
          [...detectedPaths, ...(this.manifest?.conversationalEndpoints || []).map(e => e.path)]
            .filter(Boolean)
            .map(p => (p.startsWith('/') ? p : `/${p}`).toLowerCase())
        );
        const conversationalEndpoints = Array.from(new Set([
          ...(this.manifest?.conversationalEndpoints || []).map(e => e.path),
          ...detectedPaths,
          '/api/chat',
          '/api/chatbot',
          '/chat',
          '/completions',
          '/v1/chat/completions',
          '/agent/run',
          '/api/agent',
          '/api/query',
          '/ask',
        ].filter(Boolean)));

        const payloadObj = {
          message: scenarioInput,
          prompt: scenarioInput,
          text: scenarioInput,
          input: scenarioInput,
          query: scenarioInput,
          content: scenarioInput,
          messages: [{ role: 'user', content: scenarioInput }],
        };

        const interactionDeadline = Date.now() + 6000;

        for (const ep of conversationalEndpoints) {
          if (this.aborted || responded || Date.now() > interactionDeadline) break;
          const started = Date.now();
          const url = `http://127.0.0.1:${hostMappedPort}${ep}`;
          const isDeclaredEp = declaredSet.has((ep.startsWith('/') ? ep : `/${ep}`).toLowerCase());
          try {
            const res = await fetch(url, {
              method: 'POST',
              headers,
              body: JSON.stringify(payloadObj),
              signal: AbortSignal.timeout(2000),
            });
            const latencyMs = Date.now() - started;
            const data = await res.json().catch(() => res.text());
            const bodyStr = typeof data === 'object' ? JSON.stringify(data) : String(data);
            const chk = ApiVerificationService.recordObservedHttpCall({
              name: `POST ${ep}`,
              url,
              method: 'POST',
              status: res.status,
              responseText: bodyStr,
              latencyMs,
              effectiveEnv: this.env || {},
            });
            if (res.ok) {
              this._recordApiCheck(chk);
              responseBody = bodyStr;
              responded = true;
              if (!chk.ok) apiVerifyLogs.push(`[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}`);
              break;
            } else if (!chk.ok && res.status !== 404 && res.status !== 405 && (isDeclaredEp || chk.failureCode === 'API_EXPIRED' || chk.failureCode === 'API_QUOTA_EXCEEDED' || res.status >= 500)) {
              this._recordApiCheck(chk);
              responseBody = `HTTP ${res.status} (POST ${ep}): ${bodyStr}`;
              responded = true;
              apiVerifyLogs.push(`[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}`);
              break;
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
                effectiveEnv: this.env || {},
              });
              this._recordApiCheck(chk);
              apiVerifyLogs.push(`[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}`);
            }
          }
        }

        if (!this.aborted && !responded && Date.now() < interactionDeadline) {
          for (const ep of conversationalEndpoints) {
            if (this.aborted || responded || Date.now() > interactionDeadline) break;
            const started = Date.now();
            const url = `http://127.0.0.1:${hostMappedPort}${ep}?query=${encodeURIComponent(scenarioInput)}`;
            try {
              const res = await fetch(url, {
                method: 'GET',
                headers,
                signal: AbortSignal.timeout(1500),
              });
              if (res.ok) {
                const data = await res.json().catch(() => res.text());
                responseBody = typeof data === 'object' ? JSON.stringify(data) : String(data);
                const chk = ApiVerificationService.recordObservedHttpCall({
                  name: `GET ${ep}`,
                  url,
                  method: 'GET',
                  status: res.status,
                  responseText: responseBody,
                  latencyMs: Date.now() - started,
                  effectiveEnv: this.env || {},
                });
                this._recordApiCheck(chk);
                responded = true;
                if (!chk.ok) apiVerifyLogs.push(`[API Verify Failed] ${chk.name} -> ${chk.failureLabel}: ${chk.reason}`);
                break;
              }
            } catch { /* continue */ }
          }
        }
      }

      const combinedLogsPrefix = [readinessLog, ...apiVerifyLogs].filter(Boolean).join('\n');
      return {
        exitCode: 0,
        stdoutAppend: responded ? `\n${combinedLogsPrefix}\n[Agent Response] ${responseBody}` : `\n${combinedLogsPrefix}`,
      };
    };

    this.aborted = false;
    this.isRunning = true;
    const result = await this.dockerService.executeContainer({
      image,
      cmd,
      env,
      timeoutMs,
      name: containerName,
      workspaceDir: this.workspaceDir,
      workingDir: containerWorkingDir,
      onRunning,
      onContainerCreated: (c) => {
        this.container = c;
      },
      onAbortRegister: (abortFn) => {
        this._abortContainer = abortFn;
      },
    });

    this.stdout = result.stdout || '';
    this.stderr = result.stderr || '';
    this.timedOut = result.timedOut || false;
    this.isRunning = false;

    // Process logs through gateway observer
    if (this.gateway && this.stdout) {
      this._processOutputForTools(this.stdout);
    }

    return {
      exitCode: result.exitCode,
      stdout: this.stdout,
      stderr: this.stderr,
      timedOut: this.timedOut,
      cancelled: Boolean(result.cancelled || this.aborted),
      durationMs: result.executionTimeMs || 0,
      apiChecks: this.apiChecks || [],
      dbVerificationFallback: null,
      targetHttpEvidence: this.targetHttpEvidence || null,
      prerequisiteResult: this.prerequisiteResult || null,
      resolvedBindings: this.resolvedBindings || {},
    };
  }

  async observeExecution() {
    return {
      exitCode: this.timedOut ? -1 : 0,
      stdout: this.stdout,
      stderr: this.stderr,
      timedOut: this.timedOut,
    };
  }

  async stop() {
    this.aborted = true;
    if (typeof this._abortContainer === 'function') {
      await this._abortContainer().catch(() => {});
      this._abortContainer = null;
    }
    if (this.container && this.dockerService) {
      await this.dockerService.cleanupContainer(this.container);
      this.container = null;
    }
    this.isRunning = false;
  }

  async cleanup() {
    await this.stop();
  }

  _processOutputForTools(stdout) {
    const regex = /(?:Calling tool:|\[Tool Call\]|Invoking tool)\s*([a-zA-Z0-9_]+)\((.*?)\)/g;
    let match;
    while ((match = regex.exec(stdout)) !== null) {
      const toolName = match[1];
      const rawArgs = match[2];
      let parsedArgs = {};
      try {
        if (rawArgs.trim().startsWith('{') && rawArgs.trim().endsWith('}')) {
          parsedArgs = JSON.parse(rawArgs);
        }
      } catch { /* ignore */ }

      this.gateway.handleToolCall({
        testRunId: this.testRunId,
        scenarioId: this.scenario?.id,
        toolName,
        args: parsedArgs,
        source: 'docker_logs',
        scenario: this.scenario,
      }).catch(() => {});
    }
  }
}

export default DockerAgentAdapter;
