import { EventEmitter } from 'events';

/**
 * Execution Events Manager
 * Provides Server-Sent Events (SSE) streaming for real-time sandbox execution monitoring.
 * Dispatches live execution lifecycle events from backend to connected frontend clients.
 */
class ExecutionEventManager extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
    // testRunId -> Array of client response objects
    this.clients = new Map();
    // testRunId -> Array of buffered recent events
    this.eventBuffer = new Map();
  }

  /**
   * Registers a client response stream for SSE.
   * @param {string} testRunId
   * @param {object} res - Express response object
   */
  subscribe(testRunId, res) {
    if (!this.clients.has(testRunId)) {
      this.clients.set(testRunId, new Set());
    }
    const clientSet = this.clients.get(testRunId);
    clientSet.add(res);

    // Send SSE initial connection headers with CORS support
    const origin = res.req?.headers?.origin;
    const sseHeaders = {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    };
    if (origin) {
      sseHeaders['Access-Control-Allow-Origin'] = origin;
      sseHeaders['Access-Control-Allow-Credentials'] = 'true';
    }

    res.writeHead(200, sseHeaders);

    // Send initial handshake
    res.write(`event: connected\ndata: ${JSON.stringify({ testRunId, connectedAt: new Date().toISOString() })}\n\n`);

    // Replay buffered events for this run to catch up client
    const buffered = this.eventBuffer.get(testRunId) || [];
    for (const evt of buffered) {
      res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
    }

    // Heartbeat ping every 15s to keep connection alive
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 15000);

    // Clean up on client disconnect
    res.on('close', () => {
      clearInterval(heartbeat);
      clientSet.delete(res);
      if (clientSet.size === 0) {
        this.clients.delete(testRunId);
      }
    });
  }

  /**
   * Emits a typed execution event to all connected clients and buffers it.
   * @param {string} testRunId
   * @param {string} eventType
   * @param {object} payload
   */
  emitEvent(testRunId, eventType, payload = {}) {
    const eventObject = {
      testRunId,
      type: eventType,
      scenarioId: payload.scenarioId || null,
      timestamp: payload.timestamp || new Date().toISOString(),
      status: payload.status || 'RUNNING',
      message: payload.message || '',
      data: payload.data || {},
      metrics: payload.metrics || null,
    };

    // Buffer the event (max 200 events per run)
    if (!this.eventBuffer.has(testRunId)) {
      this.eventBuffer.set(testRunId, []);
    }
    const buffer = this.eventBuffer.get(testRunId);
    buffer.push(eventObject);
    if (buffer.length > 200) buffer.shift();

    // Broadcast to SSE clients
    const clients = this.clients.get(testRunId);
    if (clients && clients.size > 0) {
      const serialized = `event: ${eventType}\ndata: ${JSON.stringify(eventObject)}\n\n`;
      for (const client of clients) {
        try {
          client.write(serialized);
        } catch (err) {
          clients.delete(client);
        }
      }
    }

    // Also emit locally for any backend listeners
    this.emit(`event:${testRunId}`, eventObject);
    this.emit('any_event', eventObject);
  }

  /**
   * Clears buffered events for a completed test run after a retention window.
   */
  cleanupRun(testRunId) {
    setTimeout(() => {
      this.eventBuffer.delete(testRunId);
      this.clients.delete(testRunId);
    }, 10 * 60 * 1000); // 10 minutes retention
  }
}

export const defaultExecutionEvents = new ExecutionEventManager();
export default defaultExecutionEvents;
