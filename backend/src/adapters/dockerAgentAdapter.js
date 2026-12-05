import path from 'path';
import jwt from 'jsonwebtoken';
import { AgentAdapter } from './agentAdapter.js';
import { RuntimeEntryPointResolver } from '../services/sandbox/runtimeEntryPointResolver.js';
import { ReadinessChecker } from '../services/sandbox/readinessChecker.js';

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
    const scenarioInput = scenario?.user_input || scenario?.description || scenario?.title || '';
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
              const isOpen = await ReadinessChecker._probeTcpPort('127.0.0.1', parseInt(hp, 10), 300);
              if (isOpen) {
                detectedPort = cp;
                hostMappedPort = hp;
                break;
              }
            }
          }

          if (hostMappedPort) break;
        }

        await new Promise(r => setTimeout(r, 250));
      }

      if (!hostMappedPort) {
        return {
          exitCode: 0,
          stdoutAppend: `\n[Server Lifecycle] Process started; no candidate HTTP port became active within ${maxProbeMs}ms.`,
        };
      }

      // Generate generic JWT auth token if secret is explicitly configured in environment
      const jwtSecret = this.env?.JWT_SECRET || this.env?.SECRET_KEY;
      let authHeader = null;
      if (jwtSecret) {
        try {
          const token = jwt.sign(
            {
              id: 'test_admin_user',
              userId: 'test_admin_user',
              role: 'admin',
              sub: 'test-execution-worker',
              username: 'test_admin',
              permissions: ['*'],
            },
            jwtSecret,
            { expiresIn: '2h', algorithm: 'HS256' }
          );
          authHeader = `Bearer ${token}`;
        } catch { /* ignore */ }
      }

      const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/plain, */*',
        'X-Service-Identity': 'sss-agent-reliability-engine',
        'X-Internal-Test-Run': testRunId || 'test_run',
      };
      if (authHeader) headers['Authorization'] = authHeader;

      // 1. Proactive Server Readiness Probe (checks standard health / ping endpoints)
      let readinessLog = `[Server Ready] Port ${detectedPort} active.`;
      const healthEndpoints = ['/api/health', '/health', '/ping', '/'];
      for (const hep of healthEndpoints) {
        try {
          const healthRes = await fetch(`http://127.0.0.1:${hostMappedPort}${hep}`, {
            method: 'GET',
            headers,
            signal: AbortSignal.timeout(1500),
          });
          if (healthRes.ok) {
            readinessLog = `[Readiness Probe] Server verified healthy via ${hep} (HTTP ${healthRes.status}).`;
            break;
          }
        } catch { /* continue probing */ }
      }

      // 2. Conversational Agent Interaction (dispatched ONLY if repository has an agent interface)
      const hasAgentInterface = this.manifest?.hasAgentInterface !== false &&
        (this.manifest?.archetype === 'AI_AGENT' || (this.manifest?.conversationalEndpoints && this.manifest.conversationalEndpoints.length > 0));

      let responded = false;
      let responseBody = '';

      if (hasAgentInterface && scenarioInput) {
        const conversationalEndpoints = Array.from(new Set([
          ...(this.manifest?.conversationalEndpoints || []).map(e => e.path),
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
          if (responded || Date.now() > interactionDeadline) break;
          try {
            const url = `http://127.0.0.1:${hostMappedPort}${ep}`;
            const res = await fetch(url, {
              method: 'POST',
              headers,
              body: JSON.stringify(payloadObj),
              signal: AbortSignal.timeout(1000),
            });
            if (res.ok) {
              const data = await res.json().catch(() => res.text());
              responseBody = typeof data === 'object' ? JSON.stringify(data) : String(data);
              responded = true;
              break;
            }
          } catch { /* continue */ }
        }

        if (!responded && Date.now() < interactionDeadline) {
          for (const ep of conversationalEndpoints) {
            if (responded || Date.now() > interactionDeadline) break;
            try {
              const url = `http://127.0.0.1:${hostMappedPort}${ep}?query=${encodeURIComponent(scenarioInput)}`;
              const res = await fetch(url, {
                method: 'GET',
                headers,
                signal: AbortSignal.timeout(1000),
              });
              if (res.ok) {
                const data = await res.json().catch(() => res.text());
                responseBody = typeof data === 'object' ? JSON.stringify(data) : String(data);
                responded = true;
                break;
              }
            } catch { /* continue */ }
          }
        }
      }

      return {
        exitCode: 0,
        stdoutAppend: responded ? `\n${readinessLog}\n[Agent Response] ${responseBody}` : `\n${readinessLog}`,
      };
    };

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
      durationMs: result.executionTimeMs || 0,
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
    if (this.container && this.dockerService) {
      await this.dockerService.cleanupContainer(this.container);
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
