/**
 * DeclarativePrerequisiteEngine
 *
 * Repository-independent multi-step prerequisite planner, topological dependency resolver,
 * output extractor, and named runtime variable binder (`{{entity.field}}`).
 * - Zero hardcoded repository endpoints, models, or roles.
 * - Fails closed on circular dependencies, missing dependencies, unresolved bindings,
 *   or failed prerequisite steps.
 */

function getByDotPath(obj, pathStr = '') {
  if (!obj || typeof obj !== 'object' || !pathStr) return undefined;
  const parts = String(pathStr).split('.').filter(Boolean);
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

export class DeclarativePrerequisiteEngine {
  /**
   * Topologically sorts prerequisite steps and detects missing/circular dependencies.
   */
  static resolveExecutionOrder(steps = []) {
    if (!Array.isArray(steps) || steps.length === 0) {
      return { ok: true, ordered: [] };
    }

    const byId = new Map();
    for (const s of steps) {
      if (!s || !s.id) {
        return { ok: false, code: 'INVALID_STEP', reason: 'Every prerequisite step must define a unique "id".' };
      }
      if (byId.has(s.id)) {
        return { ok: false, code: 'DUPLICATE_STEP_ID', reason: `Duplicate prerequisite step id "${s.id}".` };
      }
      byId.set(s.id, s);
    }

    // Validate all dependsOn references exist
    for (const s of steps) {
      for (const dep of (Array.isArray(s.dependsOn) ? s.dependsOn : [])) {
        if (!byId.has(dep)) {
          return {
            ok: false,
            code: 'MISSING_DEPENDENCY',
            reason: `Prerequisite step "${s.id}" depends on unknown step "${dep}".`,
          };
        }
      }
    }

    const visiting = new Set();
    const visited = new Set();
    const ordered = [];

    const visit = (id) => {
      if (visited.has(id)) return null;
      if (visiting.has(id)) {
        return { ok: false, code: 'CIRCULAR_DEPENDENCY', reason: `Circular prerequisite dependency detected involving step "${id}".` };
      }
      visiting.add(id);
      const step = byId.get(id);
      for (const dep of (Array.isArray(step.dependsOn) ? step.dependsOn : [])) {
        const err = visit(dep);
        if (err) return err;
      }
      visiting.delete(id);
      visited.add(id);
      ordered.push(step);
      return null;
    };

    for (const s of steps) {
      const err = visit(s.id);
      if (err) return err;
    }

    return { ok: true, ordered };
  }

  /**
   * Resolves all `{{namespace.field}}` placeholders recursively in strings, arrays, or objects.
   * Rejects any unresolved binding (fail-closed) while leaving literal nonexistent IDs untouched.
   */
  static resolveBindings(template, context = {}) {
    const unresolved = [];

    const walk = (val) => {
      if (typeof val === 'string') {
        return val.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, expr) => {
          const resolved = getByDotPath(context, expr);
          if (resolved === undefined || resolved === null || resolved === '') {
            unresolved.push(expr);
            return _match;
          }
          return String(resolved);
        });
      }
      if (Array.isArray(val)) return val.map(walk);
      if (val && typeof val === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(val)) {
          out[k] = walk(v);
        }
        return out;
      }
      return val;
    };

    const value = walk(template);
    if (unresolved.length > 0) {
      return {
        ok: false,
        code: 'UNRESOLVED_BINDING',
        unresolved: Array.from(new Set(unresolved)),
        reason: `Unresolved runtime variable binding(s): ${Array.from(new Set(unresolved)).join(', ')}`,
      };
    }

    return { ok: true, value };
  }

  /**
   * Extracts named values from a prerequisite JSON response using `{ alias: "dot.path" }` rules.
   */
  static extractOutputs(responseBody = {}, extractRules = {}) {
    const extracted = {};
    for (const [alias, dotPath] of Object.entries(extractRules || {})) {
      let val = getByDotPath(responseBody, dotPath);
      if ((val === undefined || val === null || val === '') && (dotPath === 'id' || alias === 'id') && responseBody && typeof responseBody === 'object') {
        val = responseBody._id ?? responseBody.id ?? responseBody.data?._id ?? responseBody.data?.id ?? null;
        if (!val && Array.isArray(responseBody) && responseBody.length > 0) {
          val = responseBody[0]?._id ?? responseBody[0]?.id ?? null;
        }
        if (!val) {
          for (const k of Object.keys(responseBody)) {
            const sub = responseBody[k];
            if (Array.isArray(sub) && sub.length > 0 && (sub[0]?._id || sub[0]?.id)) {
              val = sub[0]._id ?? sub[0].id;
              break;
            }
            if (sub && typeof sub === 'object' && !Array.isArray(sub) && (sub._id || sub.id)) {
              val = sub._id ?? sub.id;
              break;
            }
          }
        }
      }
      if (val !== undefined && val !== null && val !== '') {
        extracted[alias] = val;
      }
    }
    return extracted;
  }

  /**
   * Executes a declarative prerequisite plan against `baseUrl` in topological order.
   * Tracks every prerequisite mutation separately from the target scenario request.
   */
  static async executePlan({
    steps = [],
    baseUrl = '',
    authHeadersByRole = {},
    initialContext = {},
    fetchFn = globalThis.fetch,
    timeoutMs = 8000,
  } = {}) {
    const orderRes = this.resolveExecutionOrder(steps);
    if (!orderRes.ok) {
      return { ok: false, classification: 'INVALID_TEST_SETUP', ...orderRes, context: { ...initialContext }, mutations: [] };
    }

    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    const context = { ...initialContext };
    const mutations = [];
    const stepResults = [];

    for (const step of orderRes.ordered) {
      const method = String(step.method || 'POST').toUpperCase();
      const role = String(step.role || 'default').toLowerCase();

      const pathRes = this.resolveBindings(step.endpoint || '', context);
      const queryRes = step.query ? this.resolveBindings(step.query, context) : { ok: true, value: null };
      const rawBody = step.body !== undefined ? step.body : (step.requestBody !== undefined ? step.requestBody : step.payload);
      const bodyRes = rawBody !== undefined ? this.resolveBindings(rawBody, context) : { ok: true, value: undefined };
      const hdrRes = step.headers ? this.resolveBindings(step.headers, context) : { ok: true, value: {} };

      for (const chk of [pathRes, queryRes, bodyRes, hdrRes]) {
        if (!chk.ok) {
          return {
            ok: false,
            classification: 'INVALID_TEST_SETUP',
            failedStepId: step.id,
            ...chk,
            context,
            mutations,
            stepResults,
          };
        }
      }

      let fullUrl = `${cleanBase}${pathRes.value}`;
      if (queryRes.value && typeof queryRes.value === 'object') {
        const qs = new URLSearchParams(queryRes.value).toString();
        if (qs) fullUrl += `${fullUrl.includes('?') ? '&' : '?'}${qs}`;
      }

      const headers = {
        'Content-Type': 'application/json',
        ...(authHeadersByRole[role] || authHeadersByRole.default || {}),
        ...(hdrRes.value || {}),
      };

      try {
        const resp = await fetchFn(fullUrl, {
          method,
          headers,
          body: ['POST', 'PUT', 'PATCH'].includes(method) && bodyRes.value !== undefined
            ? JSON.stringify(bodyRes.value)
            : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await resp.text();
        let json = {};
        try { json = JSON.parse(text); } catch { /* non-JSON */ }

        const expectedStatuses = Array.isArray(step.expectedStatuses) && step.expectedStatuses.length > 0
          ? step.expectedStatuses
          : [200, 201];

        if (!expectedStatuses.includes(resp.status)) {
          return {
            ok: false,
            classification: 'BLOCKED',
            code: 'PREREQUISITE_FAILED',
            failedStepId: step.id,
            httpStatus: resp.status,
            reason: `Prerequisite step "${step.id}" (${method} ${pathRes.value}) returned HTTP ${resp.status} (expected ${expectedStatuses.join('/')}).`,
            context,
            mutations,
            stepResults,
          };
        }

        const extracted = this.extractOutputs(json, step.extract || {});
        const missingExtracts = Object.keys(step.extract || {}).filter(k => extracted[k] === undefined);
        if (missingExtracts.length > 0) {
          return {
            ok: false,
            classification: 'INVALID_TEST_SETUP',
            code: 'MISSING_EXTRACTED_OUTPUT',
            failedStepId: step.id,
            reason: `Prerequisite step "${step.id}" succeeded (HTTP ${resp.status}) but did not return expected field(s): ${missingExtracts.join(', ')}.`,
            context,
            mutations,
            stepResults,
          };
        }

        context[step.id] = { ...(context[step.id] || {}), ...extracted };
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
          mutations.push({
            stepId: step.id,
            role,
            method,
            endpoint: pathRes.value,
            httpStatus: resp.status,
            extracted,
          });
        }
        stepResults.push({ stepId: step.id, ok: true, httpStatus: resp.status, extracted });
      } catch (err) {
        return {
          ok: false,
          classification: 'INFRASTRUCTURE_ERROR',
          code: 'PREREQUISITE_NETWORK_ERROR',
          failedStepId: step.id,
          reason: `Prerequisite step "${step.id}" failed to reach ${fullUrl}: ${err.message}`,
          context,
          mutations,
          stepResults,
        };
      }
    }

    return { ok: true, context, mutations, stepResults };
  }
}

export default DeclarativePrerequisiteEngine;
