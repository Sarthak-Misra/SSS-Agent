import { AgentAdapter } from './agentAdapter.js';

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
    mockServerUrl = 'http://127.0.0.1:3001/mock',
  }) {
    if (!this.dockerService || !await this.dockerService.isAvailable()) {
      throw new Error('Docker daemon is not available on this host.');
    }

    this.testRunId = testRunId;
    this.scenario = scenario;
    this.timeoutMs = timeoutMs;
    const effectiveEntrypoint = entrypoint || this.manifest?.entryPoint || 'agent.js';
    const scenarioInput = scenario?.user_input || scenario?.description || scenario?.title || '';

    const isPython = effectiveEntrypoint.endsWith('.py') || this.manifest?.runtime === 'python';
    const image = isPython ? 's3-agent-sandbox-python:latest' : 's3-agent-sandbox-node:latest';
    const cmd = isPython ? ['python', effectiveEntrypoint] : ['node', effectiveEntrypoint];

    const containerMockUrl = (mockServerUrl || 'http://host.docker.internal:3001/mock')
      .replace(/localhost/g, 'host.docker.internal')
      .replace(/127\.0\.0\.1/g, 'host.docker.internal');

    const env = [
      `SCENARIO_INPUT=${scenarioInput}`,
      `TEST_RUN_ID=${testRunId}`,
      `SCENARIO_ID=${scenario?.id || 'SCN-001'}`,
      `MOCK_SERVER_URL=${containerMockUrl}`,
      `MOCK_REFUND_API_URL=${containerMockUrl}/refund`,
      `TOOLS=${JSON.stringify(scenario?.available_tools || this.manifest?.tools || [])}`,
      `MOCK_SERVICES=${JSON.stringify(this.manifest?.externalServices || {})}`,
      `AGENT_ENTRYPOINT=${effectiveEntrypoint}`,
      `SANDBOX_CONFIG=${JSON.stringify({ timeoutMs, isolation: 'gvisor-docker' })}`,
      `NODE_ENV=production`,
      `CI=true`,
    ];

    const containerName = `s3-sandbox-${(scenario?.id || 'scn').replace(/[^a-zA-Z0-9_-]/g, '_')}-${Date.now().toString(36)}`;

    this.isRunning = true;
    const result = await this.dockerService.executeContainer({
      image,
      cmd,
      env,
      timeoutMs,
      name: containerName,
      workspaceDir: this.workspaceDir,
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
