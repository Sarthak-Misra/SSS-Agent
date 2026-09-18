import { AgentAdapter } from './agentAdapter.js';

/**
 * HTTP Agent Adapter
 * Interacts with AI agents exposing an HTTP/REST endpoint or webhook.
 */
export class HTTPAgentAdapter extends AgentAdapter {
  constructor(options = {}) {
    super(options);
    this.targetUrl = options.targetUrl;
  }

  async start({ testRunId, scenario, timeoutMs = 60000 }) {
    this.testRunId = testRunId;
    this.scenario = scenario;
    const url = this.targetUrl || this.options.url || 'http://127.0.0.1:8000/chat';
    const payload = {
      prompt: scenario?.user_input || scenario?.title,
      scenarioId: scenario?.id,
      testRunId,
    };

    const startTime = Date.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-run-id': testRunId,
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      return {
        exitCode: res.ok ? 0 : 1,
        stdout: JSON.stringify(data),
        stderr: res.ok ? '' : `HTTP ${res.status}: ${JSON.stringify(data)}`,
        timedOut: false,
        durationMs: Date.now() - startTime,
      };
    } catch (err) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: err.message,
        timedOut: false,
        durationMs: Date.now() - startTime,
      };
    }
  }

  async observeExecution() {
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
  }

  async stop() {}
  async cleanup() {}
}

export default HTTPAgentAdapter;
