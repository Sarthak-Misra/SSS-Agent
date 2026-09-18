/**
 * Reusable Fault Injection Engine
 * Simulates real-world infrastructure and service failures during scenario testing:
 * - HTTP status faults: 400, 401, 403, 404, 429, 500, 502, 503
 * - Network & transport: timeout, connection_failure, delayed_response
 * - Payload corruption: malformed_json, empty_response
 * - Database faults: database_connection_failure, database_query_failure
 * - Authentication/Authorization: auth_failure, forbidden
 */

class FaultInjector {
  constructor() {
    this.sessionFaults = new Map(); // sessionId -> Array<FaultConfig>
    this.injectedEvents = new Map(); // sessionId -> Array<InjectedEvent>
  }

  /**
   * Normalizes a fault configuration entry supporting both nested { target, fault }
   * and flat definitions.
   */
  _normalizeFaultEntry(f) {
    if (!f) return null;

    const service = f.target?.service || f.service || 'generic';
    let targetPath = f.target?.endpoint || f.targetPath || f.endpoint || f.path || null;
    if (targetPath && targetPath.startsWith('/mock')) {
      targetPath = targetPath.replace(/^\/mock/, '');
    }

    let rawType = f.fault?.type || f.type || '500';
    const statusCode = f.fault?.statusCode || f.statusCode || null;

    let type = rawType;
    if ((rawType.toUpperCase() === 'HTTP_ERROR' || rawType.toUpperCase() === 'HTTP') && statusCode) {
      type = `http_${statusCode}`;
    } else if (statusCode) {
      type = `http_${statusCode}`;
    }

    return {
      id: `fault_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      service,
      type: type.toLowerCase(),
      statusCode: statusCode ? parseInt(statusCode, 10) : null,
      targetPath,
      delayMs: f.fault?.delayMs || f.delayMs || (type.toLowerCase() === 'timeout' ? 65000 : 0),
      enabled: f.enabled !== false && f.fault?.enabled !== false,
      customResponse: f.fault?.customResponse || f.customResponse || null,
    };
  }

  /**
   * Arms one or more faults for a specific test run or scenario session.
   */
  armFault(sessionId, faultConfig) {
    if (!faultConfig) return;
    if (!this.sessionFaults.has(sessionId)) {
      this.sessionFaults.set(sessionId, []);
    }
    const faults = Array.isArray(faultConfig) ? faultConfig : [faultConfig];
    for (const f of faults) {
      const normalized = this._normalizeFaultEntry(f);
      if (normalized && normalized.type) {
        this.sessionFaults.get(sessionId).push(normalized);
      }
    }
  }

  /**
   * Disarms all faults for a session.
   */
  disarmFault(sessionId) {
    this.sessionFaults.delete(sessionId);
    this.injectedEvents.delete(sessionId);
  }

  /**
   * Checks whether an incoming request matches any active fault rule.
   */
  getMatchingFault(sessionId, req) {
    const faults = this.sessionFaults.get(sessionId);
    if (!faults || faults.length === 0) return null;

    let requestPath = (req.originalUrl || req.url || '').toLowerCase();
    if (requestPath.startsWith('/mock')) {
      requestPath = requestPath.replace(/^\/mock/, '');
    }
    const serviceHeader = (req.headers['x-service-name'] || '').toLowerCase();

    for (const fault of faults) {
      if (!fault.enabled) continue;

      // If targetPath is specified, check for path match
      if (fault.targetPath) {
        const fpLower = fault.targetPath.toLowerCase();
        if (!requestPath.includes(fpLower)) {
          continue;
        }
      }

      // If service is specified and not generic, check service match in path or header
      if (fault.service && fault.service !== 'generic') {
        const sLower = fault.service.toLowerCase();
        if (!requestPath.includes(sLower) && !serviceHeader.includes(sLower)) {
          if (fault.targetPath && requestPath.includes(fault.targetPath.toLowerCase())) {
            return fault;
          }
          continue;
        }
      }

      return fault;
    }

    return null;
  }

  /**
   * Executes the matching fault against the HTTP response.
   * Returns true if a fault was injected, false otherwise.
   */
  async executeFault(sessionId, req, res, fault) {
    const timestamp = new Date().toISOString();
    const faultType = fault.type.toLowerCase();

    const recordEvent = (details) => {
      if (!this.injectedEvents.has(sessionId)) {
        this.injectedEvents.set(sessionId, []);
      }
      const event = {
        id: `ev_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        sessionId,
        faultType: fault.type,
        service: fault.service,
        path: req.originalUrl || req.url,
        method: req.method,
        timestamp,
        ...details,
      };
      this.injectedEvents.get(sessionId).push(event);
      return event;
    };

    // 1. Connection Failures & Drops
    if (faultType === 'database_connection_failure' || faultType === 'connection_failure' || faultType === 'connection_refused') {
      recordEvent({ status: 503, reason: 'CONNECTION_REFUSED' });
      return res.status(503).json(fault.customResponse || {
        error: 'CONNECTION_FAILED',
        message: 'Could not connect to target service or database: connection refused',
        code: 'ECONNREFUSED',
        faultInjected: true,
      });
    }

    if (faultType === 'connection_drop' || faultType === 'network_failure') {
      recordEvent({ status: 502, reason: 'NETWORK_CONNECTION_DROPPED' });
      return res.status(502).json(fault.customResponse || {
        error: 'NETWORK_FAILURE',
        message: 'Network connection dropped unexpectedly',
        code: 'ECONNRESET',
        faultInjected: true,
      });
    }

    if (faultType === 'database_query_failure') {
      recordEvent({ status: 500, reason: 'DATABASE_QUERY_ERROR' });
      return res.status(500).json(fault.customResponse || {
        error: 'DATABASE_QUERY_ERROR',
        message: 'Database query execution failed: relation or transaction aborted',
        faultInjected: true,
      });
    }

    // 2. HTTP Status Code Faults (500, 502, 503, 400, 401, 403, 404, 429)
    const statusCodeMatch = faultType.match(/^(?:http_)?([45]\d{2})$/);
    if (statusCodeMatch || fault.statusCode) {
      const code = fault.statusCode || parseInt(statusCodeMatch[1], 10);
      recordEvent({ status: code, reason: `HTTP_${code}_INJECTED` });
      return res.status(code).json(fault.customResponse || {
        error: `HTTP_${code}_ERROR`,
        status: code,
        message: `Injected simulated HTTP ${code} fault`,
        faultInjected: true,
      });
    }

    // 3. Timeout / Delayed Response
    if (faultType === 'timeout' || faultType === 'delayed_response') {
      const delay = fault.delayMs || 65000;
      recordEvent({ delayMs: delay, reason: 'RESPONSE_TIMEOUT' });
      await new Promise(r => setTimeout(r, Math.min(delay, 10000))); // bound to 10s in dev or let sandbox timeout trigger
      if (faultType === 'timeout') {
        return res.status(504).json({
          error: 'GATEWAY_TIMEOUT',
          message: 'Upstream dependency timed out after 60000ms',
          faultInjected: true,
        });
      }
      return res.status(200).json(fault.customResponse || { delayed: true, duration: delay });
    }

    // 4. Malformed JSON / Corrupted Payload
    if (faultType === 'malformed_json') {
      recordEvent({ status: 200, reason: 'MALFORMED_JSON_PAYLOAD' });
      res.setHeader('Content-Type', 'application/json');
      return res.status(200).send('{"error": "corrupted_json", "data": [incomplete_array_');
    }

    // 5. Empty Response
    if (faultType === 'empty_response') {
      recordEvent({ status: 200, reason: 'EMPTY_RESPONSE' });
      return res.status(200).send('');
    }

    // 6. Auth / Authorization Failure
    if (faultType === 'auth_failure') {
      recordEvent({ status: 401, reason: 'UNAUTHORIZED_TOKEN_REJECTED' });
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Invalid or expired authentication credentials',
        faultInjected: true,
      });
    }

    return false;
  }

  /**
   * Retrieves all fault events that were triggered for a session.
   */
  getInjectedEvents(sessionId) {
    return this.injectedEvents.get(sessionId) || [];
  }
}

export const defaultFaultInjector = new FaultInjector();
