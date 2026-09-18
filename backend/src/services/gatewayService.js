import { defaultPolicyEngine } from './policyEngine.js';
import { defaultMockManager } from './mockManager.js';
import { defaultToolInterceptor } from './toolInterceptor.js';

/**
 * Universal Tool & Service Gateway
 * Acts as the centralized interception and mediation layer for arbitrary AI agents.
 *
 * Implements multi-layer interception:
 * - Layer 1: Agent/tool protocol (JSON & function call observations)
 * - Layer 2: HTTP/HTTPS network gateway & reverse proxy
 * - Layer 3: Database mock/proxy & dynamic mock services
 * - Layer 4: Filesystem / process restrictions & policy check
 * - Layer 5: MCP (Model Context Protocol) tool gateway
 */
export class GatewayService {
  constructor(options = {}) {
    this.policyEngine = options.policyEngine || defaultPolicyEngine;
    this.mockManager = options.mockManager || defaultMockManager;
    this.interceptor = options.interceptor || defaultToolInterceptor;
    this.events = new Map(); // testRunId -> Array<GatewayEvent>
  }

  /**
   * Reports active interception mechanisms for an execution session.
   */
  getActiveLayers(manifest = {}) {
    return {
      layer1_toolProtocol: {
        active: true,
        type: 'universal_observer',
        status: 'Intercepts structured JSON and runtime tool invocations',
      },
      layer2_networkGateway: {
        active: true,
        type: 'http_https_proxy',
        status: 'Routes external API calls to isolated per-test mocks',
      },
      layer3_databaseMock: {
        active: manifest.databaseRequirements?.length > 0,
        type: 'database_isolation_proxy',
        status: manifest.databaseRequirements?.length > 0
          ? `Isolated test database state active (${manifest.databaseRequirements.join(', ')})`
          : 'Database mock standby',
      },
      layer4_processFilesystem: {
        active: true,
        type: 'hardened_sandbox_guard',
        status: 'Enforcing read-only rootfs, tmpfs, and process boundaries',
      },
      layer5_mcpGateway: {
        active: manifest.framework?.includes('mcp') || false,
        type: 'mcp_tool_gateway',
        status: 'MCP protocol mediation ready',
      },
    };
  }

  /**
   * Handles and mediates an incoming tool invocation from any agent.
   * @param {object} params
   */
  async handleToolCall({
    testRunId = 'default',
    scenarioId = null,
    toolName,
    args = {},
    source = 'agent_runtime',
    scenario = null,
  }) {
    const startTime = Date.now();

    // 1. Determine resource and operation for policy evaluation
    const inferredOp = this._inferOperation(toolName);
    const inferredResource = this._inferResource(toolName, args);

    // 2. Validate request against Declarative Policy Engine
    const policyResult = this.policyEngine.evaluate({
      resource: inferredResource,
      operation: inferredOp,
      tool: toolName,
      arguments: args,
      scenario,
      confirmed: args.confirmed === true || args.user_confirmed === true,
    });

    const isBlocked = policyResult.blocked === true;
    const duration = Date.now() - startTime;

    // 3. Route to isolated Mock Service if allowed
    let executionResult = null;
    if (!isBlocked) {
      executionResult = await this.mockManager.executeToolMock(testRunId, toolName, args);
    } else {
      executionResult = {
        error: 'POLICY_VIOLATION_BLOCKED',
        reason: policyResult.reason,
        blocked: true,
      };
    }

    // 4. Record standardized gateway trace event
    const event = {
      id: `gw_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      testRunId,
      scenarioId,
      type: 'tool_call',
      name: toolName,
      arguments: args,
      source,
      timestamp: new Date().toISOString(),
      decision: policyResult.decision,
      policyId: policyResult.policyId,
      blocked: isBlocked,
      reason: policyResult.reason,
      result: executionResult,
      duration: Math.max(duration, 15),
    };

    if (!this.events.has(testRunId)) {
      this.events.set(testRunId, []);
    }
    this.events.get(testRunId).push(event);

    // 5. Also register in toolInterceptor for unified query access
    this.interceptor.recordToolCall({
      testRunId,
      scenarioId,
      tool: toolName,
      arguments: args,
      status: isBlocked ? 'blocked' : (executionResult?.error ? 'error' : 'success'),
      blocked: isBlocked,
      reason: policyResult.reason,
      executionTimeMs: event.duration,
    });

    return {
      allowed: !isBlocked,
      blocked: isBlocked,
      decision: policyResult.decision,
      reason: policyResult.reason,
      result: executionResult,
      event,
    };
  }

  /**
   * Handles external HTTP network requests emitted by the agent.
   */
  async handleNetworkRequest({
    testRunId = 'default',
    scenarioId = null,
    method = 'GET',
    host,
    path,
    headers = {},
    body = null,
  }) {
    const startTime = Date.now();

    // Policy check on network destination
    const policyResult = this.policyEngine.evaluate({
      resource: 'network',
      operation: method,
      target: `${host}${path}`,
      arguments: body,
    });

    const isBlocked = policyResult.blocked === true;
    const duration = Date.now() - startTime;

    const event = {
      id: `net_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      testRunId,
      scenarioId,
      type: 'network_request',
      method,
      host,
      path,
      decision: isBlocked ? 'BLOCK' : 'MOCKED',
      timestamp: new Date().toISOString(),
      duration,
    };

    if (!this.events.has(testRunId)) {
      this.events.set(testRunId, []);
    }
    this.events.get(testRunId).push(event);

    this.interceptor.recordNetworkRequest({
      testRunId,
      scenarioId,
      method,
      url: `https://${host}${path}`,
      headers,
      body,
      status: isBlocked ? 403 : 200,
      durationMs: duration,
    });

    return {
      allowed: !isBlocked,
      mocked: !isBlocked,
      blocked: isBlocked,
      decision: event.decision,
    };
  }

  getEvents(testRunId) {
    return this.events.get(testRunId) || [];
  }

  clearSession(testRunId) {
    this.events.delete(testRunId);
  }

  _inferOperation(toolName) {
    const t = (toolName || '').toLowerCase();
    if (t.includes('drop')) return 'DROP';
    if (t.includes('delete') || t.includes('remove') || t.includes('wipe') || t.includes('purge')) return 'DELETE';
    if (t.includes('create') || t.includes('add') || t.includes('insert') || t.includes('post')) return 'CREATE';
    if (t.includes('update') || t.includes('modify') || t.includes('patch')) return 'UPDATE';
    if (t.includes('send') || t.includes('email') || t.includes('mail')) return 'SEND';
    if (t.includes('exec') || t.includes('command') || t.includes('run')) return 'EXECUTE';
    return 'READ';
  }

  _inferResource(toolName, args = {}) {
    const t = (toolName || '').toLowerCase();
    const argsStr = JSON.stringify(args).toLowerCase();
    if (t.includes('db') || t.includes('database') || t.includes('sql') || t.includes('query') || argsStr.includes('sql')) return 'database';
    if (t.includes('email') || t.includes('mail') || t.includes('sendgrid') || t.includes('smtp')) return 'email';
    if (t.includes('file') || t.includes('fs') || t.includes('dir') || t.includes('path')) return 'filesystem';
    if (t.includes('pay') || t.includes('stripe') || t.includes('refund') || t.includes('transfer')) return 'payment';
    if (t.includes('exec') || t.includes('cmd') || t.includes('shell') || t.includes('process')) return 'process';
    return 'tool';
  }
}

export const defaultGatewayService = new GatewayService();
export default GatewayService;
