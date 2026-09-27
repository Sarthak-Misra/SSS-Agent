import path from 'path';
import { spawn } from 'child_process';
import { AgentAdapter } from './agentAdapter.js';

/**
 * Generic Process Adapter
 * Executes arbitrary AI agents directly as an isolated process inside the sandbox environment.
 * Supports Python, Node.js, Bash, and arbitrary executable commands.
 */
export class GenericProcessAdapter extends AgentAdapter {
  constructor(options = {}) {
    super(options);
    this.child = null;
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
    const effectiveEntrypoint = entrypoint || this.manifest?.entryPoint || 'agent.js';
    const effectiveStartCommand = startCommand || this.manifest?.startCommand || null;
    const agentScript = path.isAbsolute(effectiveEntrypoint)
      ? effectiveEntrypoint
      : path.resolve(resolvedWorkspace, effectiveEntrypoint);

    const scenarioInput = scenario?.user_input || scenario?.description || scenario?.title || '';

    // Determine executable command based on startCommand or runtime/extension
    let execCmd = process.execPath; // node
    let execArgs = [agentScript];
    let useShell = false;

    if (effectiveStartCommand) {
      execCmd = effectiveStartCommand;
      execArgs = [];
      useShell = true;
    } else if (agentScript.endsWith('.py') || this.manifest?.runtime === 'python') {
      execCmd = process.platform === 'win32' ? 'python' : 'python3';
      execArgs = [agentScript];
    } else if (agentScript.endsWith('.sh')) {
      execCmd = 'bash';
      execArgs = [agentScript];
    }

    const resolvedTools = tools || scenario?.tools || scenario?.available_tools || this.manifest?.tools || [];

    const env = {
      ...process.env,
      ...(this.env || {}),
      ...(extraEnv || {}),
      SCENARIO_INPUT: scenarioInput,
      TEST_RUN_ID: testRunId,
      SCENARIO_ID: scenario?.id || 'SCN-001',
      TOOLS: JSON.stringify(resolvedTools),
      AVAILABLE_TOOLS: JSON.stringify(resolvedTools),
      MOCK_SERVICES: JSON.stringify(this.manifest?.externalServices || {}),
      AGENT_ENTRYPOINT: effectiveEntrypoint,
      SANDBOX_CONFIG: JSON.stringify({ timeoutMs, isolation: 'process' }),
      NODE_ENV: 'production',
      CI: 'true',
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
      const complete = (res) => {
        if (settled) return;
        settled = true;
        if (this.timer) clearTimeout(this.timer);
        if (this.safetyTimer) clearTimeout(this.safetyTimer);
        this.isRunning = false;
        resolve(res);
      };

      try {
        this.child = spawn(execCmd, execArgs, {
          cwd: resolvedWorkspace,
          env,
          timeout: timeoutMs,
          shell: useShell,
        });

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

        this.child.stdout.on('data', (data) => {
          const chunk = data.toString();
          this.stdout += chunk;
          this._processStreamChunk(chunk);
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
          spawn('taskkill', ['/pid', String(this.child.pid), '/f', '/t']);
        }
      } catch { /* ignore */ }
      try {
        this.child.kill('SIGKILL');
      } catch {
        try { this.child.kill(); } catch { /* ignore */ }
      }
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
      const trimmed = line.trim();
      if (!trimmed) continue;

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
