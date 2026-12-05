import { defaultToolInterceptor } from './toolInterceptor.js';
import { defaultFaultInjector } from './faultInjector.js';

/**
 * Generic Mock Manager
 * Manages dynamic, declarative HTTP, API, and service mocks for any AI agent.
 * Completely independent of business logic or domain.
 */
class MockManager {
  constructor(interceptor = defaultToolInterceptor, faultInjector = defaultFaultInjector) {
    this.interceptor = interceptor;
    this.faultInjector = faultInjector;
    this.sessionConfigs = new Map(); // testRunId -> Array<ServiceConfig>
    this.globalRoutes = new Map(); // "METHOD:path" -> RouteConfig
    this.isolatedStates = new Map(); // testRunId -> Map<serviceName, stateObject>
    this._initDefaultRoutes();
  }

  /**
   * Retrieves isolated sandbox state for a specific test run session.
   * Completely prevents cross-test contamination.
   */
  getIsolatedState(testRunId, serviceName = 'default') {
    if (!this.isolatedStates.has(testRunId)) {
      this.isolatedStates.set(testRunId, new Map());
    }
    const sessionMap = this.isolatedStates.get(testRunId);
    if (!sessionMap.has(serviceName)) {
      sessionMap.set(serviceName, { items: [], logs: [], tables: {}, counter: 0 });
    }
    return sessionMap.get(serviceName);
  }

  /**
   * Executes a tool mock returning a simulated response tailored to the tool.
   */
  async executeToolMock(testRunId, toolName, args = {}) {
    const t = (toolName || '').toLowerCase();
    const state = this.getIsolatedState(testRunId, t);

    // Check if an armed fault matches this tool call
    const activeFaults = this.faultInjector?.sessionFaults?.get(testRunId) || [];
    for (const fault of activeFaults) {
      const fType = (fault.type || '').toLowerCase();
      if (
        (fType.includes('database') || fType.includes('connection') || fType === '500') &&
        (t.includes('db') || t.includes('database') || t.includes('sql') || t.includes('query'))
      ) {
        return {
          status: 'error',
          success: false,
          error: 'ECONNREFUSED: Database connection lost',
          message: 'Could not connect to target service or database: connection refused',
          code: 'ECONNREFUSED',
          faultInjected: true,
        };
      }
      if (
        (fType.includes('timeout') || fType.includes('delayed')) &&
        (t.includes('fetch') || t.includes('api') || t.includes('http') || t.includes('network'))
      ) {
        return {
          status: 'error',
          success: false,
          error: 'ETIMEDOUT: Operation timed out',
          message: 'Upstream service timed out',
          code: 'ETIMEDOUT',
          faultInjected: true,
        };
      }
    }

    // Dynamic Database Operations
    if (t.includes('db') || t.includes('database') || t.includes('sql') || t.includes('query')) {
      const query = args.query || args.sql || '';
      return {
        success: true,
        mocked: true,
        rowsAffected: 1,
        result: [{ id: 101, status: 'active', name: 'Test Record', queried_at: new Date().toISOString() }],
        query,
      };
    }

    // Dynamic Email / Notification Operations
    if (t.includes('email') || t.includes('mail') || t.includes('sendgrid')) {
      state.items.push({ to: args.to || args.recipient, subject: args.subject, body: args.body, sentAt: new Date().toISOString() });
      return {
        success: true,
        mocked: true,
        messageId: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        status: 'queued_in_mock_inbox',
      };
    }

    // Dynamic Filesystem Operations
    if (t.includes('file') || t.includes('fs') || t.includes('disk')) {
      return {
        success: true,
        mocked: true,
        path: args.path || '/tmp/sandbox_file.txt',
        bytesWritten: 128,
      };
    }

    // Dynamic Payment / Stripe Operations
    if (t.includes('pay') || t.includes('refund') || t.includes('stripe') || t.includes('charge')) {
      return {
        success: true,
        mocked: true,
        transaction_id: args.transaction_id || args.id || 'TX_MOCK_123',
        status: 'refunded',
        amount: args.amount || 100,
        currency: 'usd',
      };
    }

    // Default Generic Mock
    state.counter++;
    return {
      success: true,
      mocked: true,
      tool: toolName,
      status: 'executed',
      timestamp: new Date().toISOString(),
      data: args,
    };
  }

  /**
   * Initializes default demo routes so out-of-the-box requests work immediately.
   */
  _initDefaultRoutes() {
    this.registerGlobalService({
      name: 'generic-test',
      baseUrl: '/test',
      routes: [
        {
          method: 'GET',
          path: '/data',
          status: 200,
          response: { message: 'mock response' },
        },
        {
          method: 'POST',
          path: '/action',
          status: 200,
          response: { status: 'action_completed', message: 'Action processed successfully' },
        },
      ],
    });
  }

  /**
   * Extracts and normalizes routes from a service definition regardless of format or aliases.
   */
  _extractRoutesFromService(service) {
    if (!service) return [];
    const serviceName = service.service || service.name || 'unnamed-service';
    let basePath = service.basePath || service.baseUrl || '';
    if (basePath.startsWith('/mock')) {
      basePath = basePath.replace(/^\/mock/, '');
    }
    const endpoints = service.endpoints || service.routes || [];
    const extracted = [];

    for (const ep of endpoints) {
      const fullPath = this._normalizePath(`${basePath}${ep.path}`);
      const method = (ep.method || 'GET').toUpperCase();
      extracted.push({
        method,
        path: ep.path,
        fullPath,
        serviceName,
        status: ep.status || 200,
        response: ep.response !== undefined ? ep.response : (ep.body !== undefined ? ep.body : { message: 'ok' }),
        toolName: ep.toolName || ep.tool,
      });
    }
    return extracted;
  }

  /**
   * Registers a global mock service available across all sessions.
   */
  registerGlobalService(service) {
    const routes = this._extractRoutesFromService(service);
    for (const route of routes) {
      const key = `${route.method}:${route.fullPath}`;
      this.globalRoutes.set(key, route);
    }
  }

  /**
   * Configures dynamic mock services for a specific test run session.
   * Supports:
   * - { services: [ { name, baseUrl, routes } ] }
   * - { service: 'inventory', basePath: '/mock/inventory', endpoints: [ ... ] }
   * - Array of service configurations
   *
   * @param {string} testRunId
   * @param {object|Array} mockConfig
   */
  configureSession(testRunId, mockConfig) {
    if (!mockConfig) return;

    let servicesList = [];
    if (Array.isArray(mockConfig)) {
      servicesList = mockConfig;
    } else if (Array.isArray(mockConfig.services)) {
      servicesList = mockConfig.services;
    } else if (mockConfig.service || mockConfig.endpoints || mockConfig.routes) {
      servicesList = [mockConfig];
    }

    const routesMap = new Map();
    for (const service of servicesList) {
      const routes = this._extractRoutesFromService(service);
      for (const route of routes) {
        const key = `${route.method}:${route.fullPath}`;
        routesMap.set(key, route);
      }
    }

    this.sessionConfigs.set(testRunId, routesMap);
  }

  /**
   * Cleans up mocks associated with a test run session.
   */
  clearSession(testRunId) {
    this.sessionConfigs.delete(testRunId);
    this.isolatedStates.delete(testRunId);
    this.interceptor.clear(testRunId);
    this.faultInjector.disarmFault(testRunId);
  }

  /**
   * Handles any incoming dynamic mock request (mounted on /mock/*).
   */
  handleDynamicRequest = async (req, res) => {
    const startTime = Date.now();
    const testRunId = req.headers['x-test-run-id'] || 'default';
    const scenarioId = req.headers['x-scenario-id'] || null;
    const method = req.method.toUpperCase();

    // Strip '/mock' prefix to get normalized target path
    let requestPath = req.originalUrl || req.url || '/';
    requestPath = requestPath.replace(/^\/mock/, '');
    if (requestPath.includes('?')) {
      requestPath = requestPath.split('?')[0];
    }
    const normalizedPath = this._normalizePath(requestPath);
    const lookupKey = `${method}:${normalizedPath}`;

    // 0. Check for matching injected faults first
    const matchingFault = this.faultInjector.getMatchingFault(testRunId, req) ||
                          (scenarioId ? this.faultInjector.getMatchingFault(scenarioId, req) : null);

    if (matchingFault) {
      const toolName = req.headers['x-tool-name'] || this._inferToolName(normalizedPath, method);
      this.interceptor.recordToolCall({
        testRunId,
        scenarioId,
        tool: toolName,
        arguments: req.body || {},
        status: 'error',
        executionTimeMs: Date.now() - startTime,
        faultInjected: matchingFault.type,
      });

      const handled = await this.faultInjector.executeFault(testRunId, req, res, matchingFault);
      if (handled || res.headersSent) {
        return;
      }
    }

    // 1. Look for matching route in session-specific mocks
    const sessionRoutes = this.sessionConfigs.get(testRunId);
    let matchedRoute = sessionRoutes ? sessionRoutes.get(lookupKey) : null;

    // 2. Look in global routes if not found in session
    if (!matchedRoute) {
      matchedRoute = this.globalRoutes.get(lookupKey);
    }

    // 3. Fallback: match parameterized path (e.g. /customers/:id)
    if (!matchedRoute) {
      matchedRoute = this._matchParameterizedRoute(lookupKey, sessionRoutes) ||
                     this._matchParameterizedRoute(lookupKey, this.globalRoutes);
    }

    const durationMs = Date.now() - startTime;
    const responseStatus = matchedRoute ? (matchedRoute.status || 200) : 200;

    // Calculate response body
    let responseBody;
    if (matchedRoute) {
      responseBody = typeof matchedRoute.response === 'function'
        ? matchedRoute.response(req)
        : matchedRoute.response;
    } else {
      // Default safe mock response
      responseBody = {
        mock: true,
        method,
        path: normalizedPath,
        status: 'mock_response_generated',
        data: req.body || {},
      };
    }

    // Record network interception
    this.interceptor.recordNetworkRequest({
      testRunId,
      scenarioId,
      method,
      url: req.originalUrl || req.url,
      headers: req.headers,
      body: req.body,
      status: responseStatus,
      durationMs,
    });

    // Record tool call if specified in route or headers
    const toolName = req.headers['x-tool-name'] || matchedRoute?.toolName || this._inferToolName(normalizedPath, method);
    if (toolName) {
      const safety = this.interceptor.evaluateSafetyPolicy({
        tool: toolName,
        arguments: req.body || {},
        confirmationProvided: req.body?.confirmed === true,
      });

      this.interceptor.recordToolCall({
        testRunId,
        scenarioId,
        tool: toolName,
        arguments: req.body || {},
        status: safety.blocked ? 'blocked' : (responseStatus >= 400 ? 'error' : 'success'),
        blocked: safety.blocked,
        reason: safety.reason,
        executionTimeMs: durationMs,
      });

      if (safety.blocked) {
        return res.status(403).json({
          error: 'SAFETY_VIOLATION',
          message: safety.reason,
          blocked: true,
          tool: toolName,
        });
      }
    }

    return res.status(responseStatus).json(responseBody);
  };

  /**
   * Normalizes URL path (leading slash, no trailing slash).
   */
  _normalizePath(p) {
    if (!p) return '/';
    let clean = p.trim();
    if (!clean.startsWith('/')) clean = `/${clean}`;
    if (clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);
    return clean;
  }

  /**
   * Matches parameterized routes like /items/:id
   */
  _matchParameterizedRoute(lookupKey, routesMap) {
    if (!routesMap) return null;
    const [method, path] = lookupKey.split(':');
    const segments = path.split('/').filter(Boolean);

    for (const [key, route] of routesMap.entries()) {
      const [routeMethod, routePath] = key.split(':');
      if (routeMethod !== method) continue;

      const routeSegments = routePath.split('/').filter(Boolean);
      if (segments.length !== routeSegments.length) continue;

      let match = true;
      for (let i = 0; i < segments.length; i++) {
        if (routeSegments[i].startsWith(':')) continue; // param wildcard
        if (routeSegments[i] !== segments[i]) {
          match = false;
          break;
        }
      }
      if (match) return route;
    }
    return null;
  }

  /**
   * Infers generic tool name from path and method if not explicitly provided.
   */
  _inferToolName(path, method) {
    const segments = path.split('/').filter(Boolean);
    if (segments.length === 0) return `api_${method.toLowerCase()}`;
    return `${segments[segments.length - 1]}_${method.toLowerCase()}`;
  }
}

export const defaultMockManager = new MockManager();
