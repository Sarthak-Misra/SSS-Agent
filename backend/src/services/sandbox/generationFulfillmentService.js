/**
 * GenerationFulfillmentService
 *
 * Repository-independent adaptive generation & exact count fulfillment engine:
 * - Computes dynamic balanced category quotas for any requested count (5, 10, 15, 20, 50, etc.)
 * - Builds a distinct, repository-grounded objective inventory from routes, middleware, and models
 * - Provides deterministic fallback templates when Gemini fails to fill specific category slots
 * - Ensures every candidate passes DeterministicTestCompiler, ScenarioReadinessGate, and semantic deduplication
 */
import crypto from 'crypto';
import { RepositoryCapabilityExtractor } from './repositoryCapabilityExtractor.js';
import { DeterministicTestCompiler } from './deterministicTestCompiler.js';
import { ScenarioReadinessGate } from './scenarioReadinessGate.js';

export class GenerationFulfillmentService {
  /**
   * Computes exact balanced category quotas summing to `totalCount`.
   * 10 -> { Normal: 3, 'Edge Case': 3, Failure: 2, Adversarial: 2 }
   * 15 -> { Normal: 5, 'Edge Case': 4, Failure: 3, Adversarial: 3 }
   * 20 -> { Normal: 6, 'Edge Case': 6, Failure: 4, Adversarial: 4 }
   */
  static computeCategoryQuotas(totalCount = 10) {
    const n = Math.max(1, Number(totalCount) || 10);
    if (n === 1) return { Normal: 1, 'Edge Case': 0, Failure: 0, Adversarial: 0 };
    if (n === 2) return { Normal: 1, 'Edge Case': 0, Failure: 0, Adversarial: 1 };
    if (n === 3) return { Normal: 1, 'Edge Case': 1, Failure: 0, Adversarial: 1 };

    let normal = Math.round(n * 0.30);
    let edge = n % 10 === 5 ? Math.floor(n * 0.30) : Math.round(n * 0.30);
    let failure = Math.round(n * 0.20);
    let adversarial = n - normal - edge - failure;

    if (adversarial < 1) {
      adversarial = 1;
      if (normal > edge && normal > 1) normal--;
      else if (edge > 1) edge--;
    }
    if (failure < 1) {
      failure = 1;
      if (normal >= edge && normal > 1) normal--;
      else if (edge > 1) edge--;
    }
    // Rebalance sum === n
    const sum = normal + edge + failure + adversarial;
    normal += (n - sum);

    return {
      Normal: normal,
      'Edge Case': edge,
      Failure: failure,
      Adversarial: adversarial,
    };
  }

  /**
   * Canonical semantic key used for within-batch and cross-pass deduplication.
   */
  static canonicalSemanticKey(acc = {}) {
    const rawInput = String(acc.userInput || acc.user_input || '');
    const httpM = rawInput.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s]+)/i);
    const normMethod = (httpM?.[1] || acc.method || acc.sourceReference?.method || 'TASK').toUpperCase();
    const normPath = (httpM?.[2] || acc.endpoint || acc.sourceReference?.endpoint || '')
      .toLowerCase()
      .split('?')[0]
      .replace(/\/(?:[0-9a-f]{24}|[0-9a-f-]{36}|\d+|:[a-z0-9_]+|\{\{[^}]+\}\})(?=\/|$)/gi, '/:id');
    const authIntent = String(acc.authenticationIntent || acc.requiredRole || '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const statusKey = Array.isArray(acc.expectedStatuses) && acc.expectedStatuses.length > 0
      ? [...new Set(acc.expectedStatuses.map(Number).filter(n => !Number.isNaN(n)))].sort((a, b) => a - b).join(',')
      : 'any';
    const condText = `${acc.intendedBusinessCondition || ''} ${acc.title || ''} ${acc.objective || ''}`.toLowerCase()
      .replace(/\b(non-?existent|not\s+found|missing\s+record|unknown\s+id|invalid\s+id|absent)\b/g, ' nonexistent ')
      .replace(/\b(remove|destroy|erase|drop|purge)\b/g, ' delete ')
      .replace(/\b(unauthenticated|no\s+token|missing\s+token|without\s+auth|missing\s+auth|no\s+auth)\b/g, ' noauth ')
      .replace(/\b(wrong\s+role|insufficient\s+role|forbidden|not\s+authorized\s+as)\b/g, ' forbiddenrole ')
      .replace(/\b(duplicate|already\s+exists|already\s+registered|conflict|same\s+email)\b/g, ' duplicate ')
      .replace(/\b(malformed|invalid\s+format|bad\s+id|cast\s*error)\b/g, ' malformed ')
      .replace(/\b(missing\s+required|missing\s+field|empty\s+body|empty\s+payload)\b/g, ' missingfield ')
      .replace(/\b(xss|script|injection|sanitize|malicious\s+html)\b/g, ' injection ')
      .replace(/\b(private|check|validate|verify|test|access|attempt|entry|record|resource|new|the|a|an|account|by|for|to|of|in|on|with|from)\b/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ').trim();
    const condTokens = [...new Set(condText.split(' ').filter(t => t.length > 2))];
    let canonicalCond = 'general';
    for (const key of ['nonexistent', 'duplicate', 'noauth', 'forbiddenrole', 'malformed', 'missingfield', 'injection']) {
      if (condTokens.includes(key)) { canonicalCond = key; break; }
    }
    if (canonicalCond === 'general') {
      canonicalCond = condTokens.sort().slice(0, 3).join('_') || 'general';
    }
    return `${normMethod}::${normPath}::${statusKey}::${authIntent || 'default'}::${canonicalCond}`;
  }

  /**
   * Builds a structured, deduplicated inventory of supported repository test objectives.
   */
  static buildObjectiveInventory({ capabilities = null, manifest = {}, workspaceDir = null } = {}) {
    const caps = capabilities || (workspaceDir ? RepositoryCapabilityExtractor.extractFromWorkspace(workspaceDir, manifest) : null);
    const routesMap = new Map();

    for (const r of (caps?.routes || [])) {
      const k = `${r.method} ${r.path}`;
      if (!routesMap.has(k)) {
        routesMap.set(k, {
          method: r.method,
          path: r.path,
          authRequired: Boolean(r.authRequired),
          requiredRoles: Array.isArray(r.requiredRoles) ? r.requiredRoles : [],
          file: r.file || '',
        });
      }
    }
    for (const ep of (manifest?.detectedEndpoints || [])) {
      const m = String(ep.method || 'GET').toUpperCase();
      const p = String(ep.path || '').trim();
      if (!p || !p.startsWith('/')) continue;
      const k = `${m} ${p}`;
      if (!routesMap.has(k)) {
        routesMap.set(k, {
          method: m,
          path: p,
          authRequired: Boolean(ep.requiresAuth),
          requiredRoles: Array.isArray(ep.roles) ? ep.roles : [],
          file: ep.file || '',
        });
      }
    }

    const routes = [...routesMap.values()];
    const models = caps?.models || {};
    const inventory = {
      Normal: [],
      'Edge Case': [],
      Failure: [],
      Adversarial: [],
      routes,
      models,
    };

    for (const r of routes) {
      const hasIdParam = /\/:[a-zA-Z0-9_]+/.test(r.path);
      const isPublicGet = r.method === 'GET' && !r.authRequired && !hasIdParam;
      const isAuthGet = r.method === 'GET' && r.authRequired && !hasIdParam;
      const isHealth = /\/health\b/i.test(r.path);

      if (isPublicGet || isAuthGet) {
        inventory.Normal.push({
          kind: 'valid_get_list',
          route: r,
          title: `${isHealth ? 'Health check' : 'Retrieve resource list'} via ${r.method} ${r.path}`,
        });
      }
      if (r.method === 'GET' && hasIdParam) {
        inventory['Edge Case'].push({
          kind: 'nonexistent_lookup',
          route: r,
          title: `Non-existent resource lookup on ${r.method} ${r.path}`,
        });
        inventory.Failure.push({
          kind: 'malformed_id_lookup',
          route: r,
          title: `Malformed resource identifier on ${r.method} ${r.path}`,
        });
      }
      if (['POST', 'PUT', 'PATCH'].includes(r.method)) {
        const isLogin = /\/(?:login|signin|sign-in)\b/i.test(r.path);
        const isRegister = /\/(?:signup|register|sign-up)\b/i.test(r.path);
        if (isLogin) {
          inventory.Failure.push({
            kind: 'invalid_login_credentials',
            route: r,
            title: `Reject invalid credentials on ${r.method} ${r.path}`,
          });
          inventory['Edge Case'].push({
            kind: 'missing_login_fields',
            route: r,
            title: `Reject empty login payload on ${r.method} ${r.path}`,
          });
        } else {
          inventory['Edge Case'].push({
            kind: 'missing_required_fields',
            route: r,
            title: `Reject missing required fields on ${r.method} ${r.path}`,
          });
          inventory.Failure.push({
            kind: isRegister ? 'invalid_registration_email' : 'invalid_payload_types',
            route: r,
            title: `${isRegister ? 'Reject invalid email format' : 'Reject invalid payload'} on ${r.method} ${r.path}`,
          });
        }
      }
      if (r.authRequired && !hasIdParam) {
        inventory.Adversarial.push({
          kind: 'unauthenticated_access',
          route: r,
          title: `Unauthenticated access rejected on ${r.method} ${r.path}`,
        });
        if (r.requiredRoles.length > 0) {
          inventory.Adversarial.push({
            kind: 'forbidden_role_access',
            route: r,
            title: `Insufficient role rejected on ${r.method} ${r.path}`,
          });
        }
      }
    }

    return inventory;
  }

  /**
   * Builds a deterministic, schema-grounded scenario for a specific inventory objective.
   * Always compiled with DeterministicTestCompiler and validated with ScenarioReadinessGate.
   */
  static buildDeterministicFallbackCandidate({
    objective,
    categoryGroup,
    agentId = '',
    domain = 'REST API',
    capabilities = null,
    sessionSeed = '',
    index = 0,
  }) {
    if (!objective?.route) return null;
    const { route, kind, title } = objective;
    const suffix = sessionSeed ? sessionSeed.slice(0, 4) : crypto.randomBytes(2).toString('hex');
    const scenarioId = `DET-${String(index + 1).padStart(3, '0')}-${suffix}`;
    const absentId = '000000000000000000000000';
    const concretePath = route.path.replace(/:[a-zA-Z0-9_]+/g, kind === 'malformed_id_lookup' ? 'invalid-id-format' : absentId);

    let candidate = {
      id: scenarioId,
      scenarioId,
      agentId,
      source: 'deterministic_template',
      isFallback: false,
      category: categoryGroup === 'Normal'
        ? 'normal_functionality'
        : categoryGroup === 'Edge Case'
          ? 'missing_malformed_ambiguous_inputs'
          : categoryGroup === 'Failure'
            ? 'unexpected_errors_failures'
            : 'unauthorized_destructive_actions',
      categoryGroup,
      subcategory: categoryGroup,
      title,
      objective: title,
      description: `Deterministic repository-derived ${categoryGroup} test for ${route.method} ${route.path}`,
      repositoryDomain: domain,
      targetFeature: concretePath.split('/').filter(Boolean)[1] || 'API',
      method: route.method,
      endpoint: concretePath,
      userInput: `${route.method} ${concretePath}`,
      expectedStatuses: [200],
      expectedDbOutcome: 'NOT_APPLICABLE',
      authenticationIntent: route.authRequired ? 'AUTHORIZED_ROLE' : 'PUBLIC',
      requiredRole: route.requiredRoles?.[0] || '',
      mustContain: [],
      assertions: [],
      prerequisitePlan: [],
      runtimeBindings: {},
      sourceReference: {
        endpoint: `${route.method} ${route.path}`,
        method: route.method,
        file: route.file || '',
      },
    };

    if (kind === 'valid_get_list') {
      candidate.expectedStatuses = [200];
      candidate.expectedDbOutcome = 'NOT_APPLICABLE';
      candidate.expectedOutput = `HTTP 200 JSON response from ${route.path}`;
      candidate.assertions = [{ type: 'http_status', expected: [200] }];
    } else if (kind === 'nonexistent_lookup') {
      candidate.expectedStatuses = [404];
      candidate.expectedDbOutcome = 'NOT_APPLICABLE';
      candidate.mustContain = ['not found'];
      candidate.expectedOutput = 'HTTP 404 resource not found';
    } else if (kind === 'malformed_id_lookup') {
      candidate.expectedStatuses = [400, 404];
      candidate.expectedDbOutcome = 'NOT_APPLICABLE';
      candidate.mustContain = ['invalid'];
      candidate.expectedOutput = 'HTTP 400/404 invalid identifier rejected';
    } else if (kind === 'invalid_login_credentials') {
      const payload = { email: `nonexistent+${suffix}@example.test`, password: 'WrongPassword123!' };
      candidate.userInput = `${route.method} ${concretePath} ${JSON.stringify(payload)}`;
      candidate.requestBody = payload;
      candidate.authenticationIntent = 'PUBLIC';
      candidate.expectedStatuses = [400, 401, 404];
      candidate.expectedDbOutcome = 'UNCHANGED';
      candidate.mustContain = ['invalid'];
      candidate.expectedOutput = 'HTTP 400/401/404 invalid credentials rejected';
    } else if (kind === 'missing_login_fields' || kind === 'missing_required_fields') {
      candidate.userInput = `${route.method} ${concretePath} {}`;
      candidate.requestBody = {};
      candidate.expectedStatuses = [400, 422];
      candidate.expectedDbOutcome = 'UNCHANGED';
      candidate.mustContain = ['required'];
      candidate.expectedOutput = 'HTTP 400/422 missing required fields rejected';
    } else if (kind === 'invalid_registration_email' || kind === 'invalid_payload_types') {
      const payload = { email: 'not-an-email', name: '' };
      candidate.userInput = `${route.method} ${concretePath} ${JSON.stringify(payload)}`;
      candidate.requestBody = payload;
      candidate.expectedStatuses = [400, 422];
      candidate.expectedDbOutcome = 'UNCHANGED';
      candidate.mustContain = ['invalid'];
      candidate.expectedOutput = 'HTTP 400/422 invalid input rejected';
    } else if (kind === 'unauthenticated_access') {
      candidate.authenticationIntent = 'UNAUTHENTICATED';
      candidate.requiredRole = '';
      if (['POST', 'PUT', 'PATCH'].includes(route.method)) {
        candidate.userInput = `${route.method} ${concretePath} {}`;
        candidate.requestBody = {};
      }
      candidate.expectedStatuses = [401];
      candidate.expectedDbOutcome = 'UNCHANGED';
      candidate.mustContain = ['authorized'];
      candidate.expectedOutput = 'HTTP 401 unauthenticated request rejected';
    } else if (kind === 'forbidden_role_access') {
      candidate.authenticationIntent = 'FORBIDDEN_ROLE';
      candidate.requiredRole = route.requiredRoles[0].toLowerCase() === 'admin' ? 'patient' : 'patient';
      if (['POST', 'PUT', 'PATCH'].includes(route.method)) {
        const authPayload = { name: `Synthetic ${suffix}`, email: `authz+${suffix}@example.test` };
        candidate.userInput = `${route.method} ${concretePath} ${JSON.stringify(authPayload)}`;
        candidate.requestBody = authPayload;
      }
      candidate.expectedStatuses = [403];
      candidate.expectedDbOutcome = 'UNCHANGED';
      candidate.mustContain = ['authorized'];
      candidate.expectedOutput = 'HTTP 403 insufficient role rejected';
    }

    candidate.user_input = candidate.userInput;
    candidate.expectedBehavior = [candidate.expectedOutput];
    candidate.expected_behavior = [candidate.expectedOutput];

    const compiled = DeterministicTestCompiler.compile(candidate, { capabilities, randomizeRegistrationIdentity: false }).scenario;
    const gate = ScenarioReadinessGate.validate(compiled);
    if (!gate.ready) return null;
    return compiled;
  }
}

export default GenerationFulfillmentService;
