/**
 * Base Abstract Agent Adapter
 * Defines the standard lifecycle contract for executing and observing
 * any arbitrary AI agent inside the SSS Agent Reliability Engine.
 */
export class AgentAdapter {
  constructor(options = {}) {
    this.options = options;
    this.gateway = options.gateway;
    this.interceptor = options.interceptor;
    this.manifest = options.manifest || null;
    this.workspaceDir = options.workspaceDir || null;
    this.env = options.env || {};
    this.isRunning = false;
  }

  /**
   * Prepares the execution environment for the agent.
   * @param {object} params - { workspaceDir, manifest, env }
   */
  async prepare({ workspaceDir, manifest = {}, env = {} }) {
    this.workspaceDir = workspaceDir;
    this.manifest = manifest;
    this.env = env;
  }

  /**
   * Starts the agent execution for a given scenario.
   * @param {object} params - { testRunId, scenario, timeoutMs, entrypoint }
   */
  async start({ testRunId, scenario, timeoutMs = 60000, entrypoint = null }) {
    throw new Error('start() must be implemented by concrete AgentAdapter');
  }

  /**
   * Sends input / prompt to the running agent.
   * @param {string|object} input
   */
  async sendInput(input) {
    throw new Error('sendInput() must be implemented by concrete AgentAdapter');
  }

  /**
   * Observes live execution, waiting for termination or timeout.
   * @returns {Promise<object>} { exitCode, stdout, stderr, timedOut, durationMs }
   */
  async observeExecution() {
    throw new Error('observeExecution() must be implemented by concrete AgentAdapter');
  }

  /**
   * Collects all captured tool calls made by this agent during execution.
   */
  collectToolCalls() {
    return [];
  }

  /**
   * Collects all raw execution logs emitted by this agent.
   */
  collectLogs() {
    return [];
  }

  /**
   * Halts the agent execution if still running.
   */
  async stop() {
    this.isRunning = false;
  }

  /**
   * Cleans up sandbox resources, temp files, or containers.
   */
  async cleanup() {
    this.isRunning = false;
  }
}

export default AgentAdapter;
