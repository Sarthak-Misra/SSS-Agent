/**
 * ApiVerificationService
 *
 * Verifies responses from every API before and during sandbox scenario execution:
 * 1. Configured external service/LLM APIs (e.g. GEMINI_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, etc.)
 * 2. Repository-declared HTTP/REST/Agent API endpoints inside the running container/process
 * 3. Upstream API errors surfaced inside agent stdout/stderr/HTTP responses
 *
 * Produces exact, human-readable failure classifications (API_EXPIRED, API_NOT_RESPONDING,
 * API_TIMEOUT, API_INVALID_CREDENTIALS, API_QUOTA_EXCEEDED, API_NOT_FOUND, API_SERVER_ERROR, etc.)
 * with sensitive credentials redacted before surfacing to logs or the UI.
 */

const PLACEHOLDER_VALUE_RX = /^(sandbox_|mock_|test_|dummy|placeholder|changeme|your[_-]|xxx+|sk-ant-mock|sk-proj-mock|sk_test_mock|AIzaSyMock|ghp_mock|xoxb-mock|xkeysib-mock)/i;

const FAILURE_LABELS = {
  API_EXPIRED: 'API Expired',
  API_INVALID_CREDENTIALS: 'API Unauthorized / Invalid Key',
  API_QUOTA_EXCEEDED: 'API Quota Exceeded / Rate Limited',
  API_TIMEOUT: 'API Timed Out (No Response)',
  API_NOT_RESPONDING: 'API Does Not Respond',
  API_NOT_FOUND: 'API Endpoint Not Found (404)',
  API_SERVER_ERROR: 'API Internal Server Error (5xx)',
  API_BAD_REQUEST: 'API Bad Request (4xx)',
  API_RESPONSE_ERROR: 'API Returned Error Response',
};

export class ApiVerificationService {
  /**
   * Redacts any API keys/tokens from URLs, text snippets, or error strings.
   */
  static redactText(text, effectiveEnv = {}) {
    if (!text || typeof text !== 'string') return '';
    let out = text
      // Strip query-param credentials such as ?key=... or &api_key=...
      .replace(/([?&](?:key|api_key|apikey|token|access_token|secret|auth)=)[^&\s"'`]+/gi, '$1[REDACTED]')
      // Strip Bearer tokens
      .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
      // Common token prefixes
      .replace(/\b(AIza[0-9A-Za-z_-]{16,}|sk-(?:proj-|ant-)?[0-9A-Za-z_-]{12,}|ghp_[0-9A-Za-z]{16,}|xoxb-[0-9A-Za-z-]+|xkeysib-[0-9A-Za-z-]+)\b/g, '[REDACTED]');

    for (const [k, v] of Object.entries(effectiveEnv || {})) {
      if (typeof v === 'string' && v.length >= 6) {
        if (/(_KEY|_SECRET|_TOKEN|_PASSWORD|_PASS|_AUTH|_CREDENTIAL|_PRIVATE|APIKEY|ACCESS_KEY)/i.test(k)) {
          out = out.split(v).join('[REDACTED]');
        }
      }
    }
    return out;
  }

  /**
   * Checks whether an env value is a synthetic placeholder/mock rather than a real credential or URL.
   */
  static isMockOrPlaceholder(value) {
    if (value === undefined || value === null) return true;
    const trimmed = String(value).trim();
    if (!trimmed) return true;
    if (PLACEHOLDER_VALUE_RX.test(trimmed)) return true;
    if (/mock.*0{6,}|0{10,}/i.test(trimmed)) return true;
    return false;
  }

  /**
   * Extracts explicitly expected HTTP status codes (e.g. 400, 401, 403, 404, 409, 422)
   * from a scenario's expected output/behavior so valid negative tests pass.
   */
  static extractExpectedHttpStatuses(scenario = {}) {
    const text = [
      scenario.expectedOutput,
      Array.isArray(scenario.expectedBehavior) ? scenario.expectedBehavior.join(' ') : scenario.expectedBehavior,
      Array.isArray(scenario.expected_behavior) ? scenario.expected_behavior.join(' ') : scenario.expected_behavior,
      scenario.title,
    ].filter(Boolean).join(' ');
    const statuses = new Set();
    for (const m of text.matchAll(/\b(?:http\s*|status\s*(?:code)?\s*)?(400|401|403|404|409|422)\b/gi)) {
      statuses.add(Number(m[1]));
    }
    return Array.from(statuses);
  }

  /**
   * Classifies an HTTP response, network error, or text snippet into an exact API status/failure code.
   */
  static classifyResponse({ status = null, bodyText = '', error = null, effectiveEnv = {}, allowValidation400 = false, allowProtected401 = false, expectedStatuses = [] } = {}) {
    const cleanBody = this.redactText(typeof bodyText === 'string' ? bodyText : JSON.stringify(bodyText || ''), effectiveEnv);
    const errMsg = this.redactText(error?.message || (typeof error === 'string' ? error : ''), effectiveEnv);
    const errCode = error?.code || error?.cause?.code || '';
    const errName = error?.name || '';
    const combined = `${cleanBody}\n${errMsg}\n${errCode}`.trim();
    const lower = combined.toLowerCase();

    // 0. If the scenario explicitly expected this exact HTTP status, evaluate as PASSED before failure rules
    if (status !== null && Array.isArray(expectedStatuses) && expectedStatuses.includes(Number(status))) {
      return {
        ok: true,
        failureCode: null,
        failureLabel: null,
        reason: `Matched expected HTTP ${status} response.`,
      };
    }

    // 1. Network / timeout / unreachable
    if (
      error &&
      (
        errName === 'TimeoutError' ||
        errName === 'AbortError' ||
        /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|timed?\s*out/i.test(combined)
      )
    ) {
      return {
        ok: false,
        failureCode: 'API_TIMEOUT',
        failureLabel: FAILURE_LABELS.API_TIMEOUT,
        reason: `API did not respond within timeout window${errMsg ? `: ${errMsg}` : ''}`,
      };
    }

    if (
      error &&
      (
        /ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|socket hang up|fetch failed|network error/i.test(combined) ||
        status === null
      )
    ) {
      return {
        ok: false,
        failureCode: 'API_NOT_RESPONDING',
        failureLabel: FAILURE_LABELS.API_NOT_RESPONDING,
        reason: `API does not respond (${errCode || errMsg || 'connection failed'})`,
      };
    }

    // 2. Expired key / token / subscription checks (check before status codes since Gemini returns HTTP 400 on expired keys)
    if (
      /(api[_\s-]*key[_\s-]*expired|key has expired|expired api key|token expired|jwt expired|session expired|subscription expired|trial expired|key_expired|expired_token|credential[s]? expired|renew the api key)/i.test(lower)
    ) {
      return {
        ok: false,
        failureCode: 'API_EXPIRED',
        failureLabel: FAILURE_LABELS.API_EXPIRED,
        reason: `API key or token has expired${cleanBody ? `: ${cleanBody.slice(0, 220)}` : ''}`,
      };
    }

    // 3. Invalid credentials / unauthorized
    if (
      /(invalid[_\s-]*api[_\s-]*key|incorrect api key|api_key_invalid|invalid token|authentication failed|unauthorized|access denied|permission denied|invalid bearer|revoked api key|disabled api key)/i.test(lower) ||
      status === 401 ||
      status === 403
    ) {
      if (allowProtected401 && (status === 401 || status === 403)) {
        return {
          ok: true,
          failureCode: null,
          failureLabel: null,
          reason: `Endpoint reachable (auth-protected route responded HTTP ${status})`,
        };
      }
      return {
        ok: false,
        failureCode: 'API_INVALID_CREDENTIALS',
        failureLabel: FAILURE_LABELS.API_INVALID_CREDENTIALS,
        reason: `API authentication/authorization failed (HTTP ${status || 'N/A'})${cleanBody ? `: ${cleanBody.slice(0, 220)}` : ''}`,
      };
    }

    // 4. Quota / rate limit
    if (
      status === 429 ||
      /(quota exceeded|insufficient_quota|rate[_\s-]*limit|too many requests|resource_exhausted|billing.*not active|credits? exhausted|exceeded your current quota)/i.test(lower)
    ) {
      return {
        ok: false,
        failureCode: 'API_QUOTA_EXCEEDED',
        failureLabel: FAILURE_LABELS.API_QUOTA_EXCEEDED,
        reason: `API quota exceeded or rate limited (HTTP ${status || 429})${cleanBody ? `: ${cleanBody.slice(0, 220)}` : ''}`,
      };
    }

    // 5. Upstream unavailable / gateway timeout
    if (status === 502 || status === 503 || status === 504) {
      return {
        ok: false,
        failureCode: 'API_NOT_RESPONDING',
        failureLabel: FAILURE_LABELS.API_NOT_RESPONDING,
        reason: `API service unavailable / gateway failure (HTTP ${status})${cleanBody ? `: ${cleanBody.slice(0, 200)}` : ''}`,
      };
    }

    // 6. Server errors
    if (status !== null && status >= 500) {
      return {
        ok: false,
        failureCode: 'API_SERVER_ERROR',
        failureLabel: FAILURE_LABELS.API_SERVER_ERROR,
        reason: `API returned internal server error HTTP ${status}${cleanBody ? `: ${cleanBody.slice(0, 220)}` : ''}`,
      };
    }

    // 7. Not found / method not allowed — distinguish Express route miss vs domain resource not found
    if (status === 404 || status === 405) {
      const isRouteMiss = status === 405 || /Cannot\s+(?:GET|POST|PUT|PATCH|DELETE)\s+\//i.test(cleanBody) || !/^\s*\{/.test(cleanBody);
      return {
        ok: false,
        failureCode: isRouteMiss ? 'API_NOT_FOUND' : 'RESOURCE_NOT_FOUND',
        failureLabel: isRouteMiss ? FAILURE_LABELS.API_NOT_FOUND : 'Resource Not Found (404)',
        reason: isRouteMiss
          ? `API route returned HTTP ${status}${cleanBody ? `: ${cleanBody.slice(0, 180)}` : ''}`
          : `Target resource not found (HTTP ${status})${cleanBody ? `: ${cleanBody.slice(0, 180)}` : ''}`,
      };
    }

    // 8. 400 / 422 Bad request
    if (status !== null && status >= 400) {
      if (allowValidation400) {
        return {
          ok: true,
          failureCode: null,
          failureLabel: null,
          reason: `Endpoint reachable (HTTP ${status} validation response)`,
        };
      }
      return {
        ok: false,
        failureCode: 'API_BAD_REQUEST',
        failureLabel: FAILURE_LABELS.API_BAD_REQUEST,
        reason: `API rejected request with HTTP ${status}${cleanBody ? `: ${cleanBody.slice(0, 200)}` : ''}`,
      };
    }

    // 9. Inspect 2xx body for explicit error payloads (e.g. { error: "..." } or SDK crash text)
    if (cleanBody) {
      try {
        const parsed = JSON.parse(cleanBody);
        if (parsed && typeof parsed === 'object') {
          const errField = parsed.error || (parsed.ok === false ? (parsed.message || parsed.reason) : null) || (parsed.success === false ? (parsed.message || parsed.error) : null);
          if (errField && typeof errField !== 'boolean') {
            const errStr = typeof errField === 'object' ? JSON.stringify(errField) : String(errField);
            // Re-run classification on extracted error string with null status=200
            if (/(expired|invalid|unauthorized|quota|rate.?limit|timeout|econnrefused|not found|failed)/i.test(errStr)) {
              const nested = this.classifyResponse({ status: 200, bodyText: errStr, effectiveEnv });
              if (!nested.ok) return nested;
            }
            return {
              ok: false,
              failureCode: 'API_RESPONSE_ERROR',
              failureLabel: FAILURE_LABELS.API_RESPONSE_ERROR,
              reason: `API returned error payload: ${errStr.slice(0, 220)}`,
            };
          }
        }
      } catch {
        // Not JSON; check raw text for explicit network/API crash markers
        if (/(ECONNREFUSED|ETIMEDOUT|ENOTFOUND|socket hang up|service unavailable)/i.test(cleanBody)) {
          return {
            ok: false,
            failureCode: 'API_NOT_RESPONDING',
            failureLabel: FAILURE_LABELS.API_NOT_RESPONDING,
            reason: `Upstream API failed to respond: ${cleanBody.slice(0, 220)}`,
          };
        }
      }
    }

    return {
      ok: true,
      failureCode: null,
      failureLabel: null,
      reason: `API responded successfully${status ? ` (HTTP ${status})` : ''}`,
    };
  }

  /**
   * Executes a single timed HTTP request and returns a structured API verification check record.
   */
  static async probeEndpoint({
    name,
    url,
    method = 'GET',
    headers = {},
    body = undefined,
    timeoutMs = 3500,
    category = 'repo_api',
    effectiveEnv = {},
    allowValidation400 = false,
    allowProtected401 = false,
  }) {
    const started = Date.now();
    const safeTarget = this.redactText(url, effectiveEnv);

    try {
      const resp = await fetch(url, {
        method,
        headers: { Connection: 'close', ...(headers || {}) },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const latencyMs = Date.now() - started;
      const rawText = await resp.text().catch(() => '');
      const snippet = this.redactText(rawText, effectiveEnv).slice(0, 300);

      const classification = this.classifyResponse({
        status: resp.status,
        bodyText: rawText,
        effectiveEnv,
        allowValidation400,
        allowProtected401,
      });

      return {
        name: name || `${method} ${safeTarget}`,
        target: safeTarget,
        method,
        category,
        ok: classification.ok,
        httpStatus: resp.status,
        latencyMs,
        failureCode: classification.failureCode,
        failureLabel: classification.failureLabel,
        reason: classification.reason,
        responseSnippet: snippet,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      const classification = this.classifyResponse({
        status: null,
        error: err,
        effectiveEnv,
      });

      return {
        name: name || `${method} ${safeTarget}`,
        target: safeTarget,
        method,
        category,
        ok: false,
        httpStatus: null,
        latencyMs,
        failureCode: classification.failureCode,
        failureLabel: classification.failureLabel,
        reason: classification.reason,
        responseSnippet: '',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  /**
   * Builds a check record directly from an already-executed HTTP response (avoiding duplicate mutations).
   */
  static recordObservedHttpCall({
    name,
    url,
    method = 'POST',
    status = null,
    responseText = '',
    error = null,
    latencyMs = 0,
    category = 'repo_api',
    effectiveEnv = {},
    expectedStatuses = [],
  }) {
    const safeTarget = this.redactText(url, effectiveEnv);
    const snippet = this.redactText(responseText, effectiveEnv).slice(0, 300);
    const classification = this.classifyResponse({
      status,
      bodyText: responseText,
      error,
      effectiveEnv,
      expectedStatuses,
    });

    return {
      name: name || `${method} ${safeTarget}`,
      target: safeTarget,
      method,
      category,
      ok: classification.ok,
      httpStatus: status,
      latencyMs,
      failureCode: classification.failureCode,
      failureLabel: classification.failureLabel,
      reason: classification.reason,
      responseSnippet: snippet,
      checkedAt: new Date().toISOString(),
    };
  }

  /**
   * Verifies real configured external API keys / custom external API URLs from the agent's environment.
   * Skips synthetic sandbox mock keys injected by AUTO_INJECT_SANDBOX_MOCKS.
   */
  static async verifyConfiguredExternalApis({ agentEnv = {}, effectiveEnv = {}, skipExternalProbe = false } = {}) {
    if (skipExternalProbe || process.env.DISABLE_EXTERNAL_API_VERIFICATION === 'true') {
      return [];
    }

    const checks = [];
    // Only probe external credentials explicitly present in agentEnv (or non-mock values in effectiveEnv when explicitly provided)
    const sourceEnv = (agentEnv && Object.keys(agentEnv).length > 0) ? agentEnv : {};

    const geminiKey = sourceEnv.GEMINI_API_KEY || sourceEnv.GOOGLE_API_KEY;
    if (geminiKey && !this.isMockOrPlaceholder(geminiKey)) {
      checks.push(await this.probeEndpoint({
        name: 'Google Gemini API',
        url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey.trim())}`,
        method: 'GET',
        category: 'external_api',
        effectiveEnv,
        timeoutMs: 4000,
      }));
    }

    const openaiKey = sourceEnv.OPENAI_API_KEY;
    if (openaiKey && !this.isMockOrPlaceholder(openaiKey)) {
      const base = (sourceEnv.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
      checks.push(await this.probeEndpoint({
        name: 'OpenAI API',
        url: `${base}/models`,
        method: 'GET',
        headers: { Authorization: `Bearer ${openaiKey.trim()}` },
        category: 'external_api',
        effectiveEnv,
        timeoutMs: 4000,
      }));
    }

    const anthropicKey = sourceEnv.ANTHROPIC_API_KEY;
    if (anthropicKey && !this.isMockOrPlaceholder(anthropicKey)) {
      checks.push(await this.probeEndpoint({
        name: 'Anthropic API',
        url: 'https://api.anthropic.com/v1/models',
        method: 'GET',
        headers: {
          'x-api-key': anthropicKey.trim(),
          'anthropic-version': '2023-06-01',
        },
        category: 'external_api',
        effectiveEnv,
        timeoutMs: 4000,
      }));
    }

    const groqKey = sourceEnv.GROQ_API_KEY;
    if (groqKey && !this.isMockOrPlaceholder(groqKey)) {
      checks.push(await this.probeEndpoint({
        name: 'Groq API',
        url: 'https://api.groq.com/openai/v1/models',
        method: 'GET',
        headers: { Authorization: `Bearer ${groqKey.trim()}` },
        category: 'external_api',
        effectiveEnv,
        timeoutMs: 4000,
      }));
    }

    const openrouterKey = sourceEnv.OPENROUTER_API_KEY;
    if (openrouterKey && !this.isMockOrPlaceholder(openrouterKey)) {
      checks.push(await this.probeEndpoint({
        name: 'OpenRouter API',
        url: 'https://openrouter.ai/api/v1/models',
        method: 'GET',
        headers: { Authorization: `Bearer ${openrouterKey.trim()}` },
        category: 'external_api',
        effectiveEnv,
        timeoutMs: 4000,
      }));
    }

    // Verify any explicitly configured external HTTP API URLs (not localhost/127.0.0.1 sandbox URLs)
    for (const [key, val] of Object.entries(sourceEnv)) {
      if (!val || typeof val !== 'string') continue;
      if (!/(API_URL|API_BASE_URL|ENDPOINT_URL|SERVICE_URL|BACKEND_URL|WEBHOOK_URL|EXTERNAL_URL)$/i.test(key)) continue;
      if (/OPENAI_BASE_URL|CLIENT_URL|FRONTEND_URL/i.test(key)) continue;
      const trimmed = val.trim();
      if (!/^https?:\/\//i.test(trimmed)) continue;
      if (/127\.0\.0\.1|localhost/i.test(trimmed) && !sourceEnv[`__VERIFY_LOCAL_${key}`]) continue;
      if (this.isMockOrPlaceholder(trimmed)) continue;

      checks.push(await this.probeEndpoint({
        name: `External Endpoint (${key})`,
        url: trimmed,
        method: 'GET',
        category: 'external_api',
        effectiveEnv,
        timeoutMs: 3500,
      }));
    }

    return checks;
  }

  /**
   * Probes every safe GET API endpoint exposed by the running repository server/container
   * before scenario actions run (avoids mutating POST/PUT/DELETE during pre-verification).
   */
  static async verifyRepoGetEndpoints({
    baseUrl,
    detectedEndpoints = [],
    headers = {},
    effectiveEnv = {},
    timeoutMs = 6000,
  } = {}) {
    if (!baseUrl) return [];

    const checks = [];
    const seen = new Set();

    // Collect declared GET endpoints without path parameters first, plus standard health endpoints if declared or inferred
    const declaredGets = [];
    for (const ep of detectedEndpoints || []) {
      const method = String(ep?.method || 'GET').toUpperCase();
      const epPath = String(ep?.path || '').trim();
      if (!epPath || method !== 'GET') continue;
      // Skip parameterized GET routes during generic pre-flight (they need a real ID)
      if (/:[a-zA-Z0-9_]+|\{[a-zA-Z0-9_]+\}/.test(epPath)) continue;
      const cleanPath = epPath.startsWith('/') ? epPath : `/${epPath}`;
      if (!seen.has(cleanPath)) {
        seen.add(cleanPath);
        declaredGets.push(cleanPath);
      }
    }

    // If no GET endpoints were statically detected, probe standard health endpoints so we confirm server responsiveness
    if (declaredGets.length === 0) {
      for (const h of ['/api/health', '/health', '/ping']) {
        const res = await this.probeEndpoint({
          name: `GET ${h}`,
          url: `${baseUrl}${h}`,
          method: 'GET',
          headers,
          category: 'repo_api',
          effectiveEnv,
          timeoutMs: 1500,
        });
        if (res.ok) {
          checks.push(res);
          break;
        }
      }
      return checks;
    }

    const prioritizeHealth = (p) => {
      const l = p.toLowerCase();
      if (l === '/api/health' || l === '/health' || l === '/ping') return 0;
      if (l.includes('health')) return 1;
      return 2;
    };
    declaredGets.sort((a, b) => prioritizeHealth(a) - prioritizeHealth(b));

    for (const epPath of declaredGets.slice(0, 12)) {
      const check = await this.probeEndpoint({
        name: `GET ${epPath}`,
        url: `${baseUrl}${epPath}`,
        method: 'GET',
        headers,
        category: 'repo_api',
        effectiveEnv,
        timeoutMs,
        allowProtected401: true,
      });
      checks.push(check);
    }

    return checks;
  }

  /**
   * Scans agent stdout/stderr for upstream API failures even when an adapter/agent catches them internally.
   */
  static detectUpstreamApiFailuresFromOutput({ stdout = '', stderr = '', effectiveEnv = {} } = {}) {
    const checks = [];
    const combined = `${stdout || ''}\n${stderr || ''}`;
    if (!combined.trim()) return checks;

    // Look for known HTTP / API error lines emitted by SDKs or HTTP clients inside the container
    const patterns = [
      {
        rx: /(api[_\s-]*key[_\s-]*expired|key has expired|jwt expired|token expired|expired api key|renew the api key)[^\n]*/i,
        name: 'Upstream API Credential Check',
      },
      {
        rx: /(invalid[_\s-]*api[_\s-]*key|incorrect api key|api_key_invalid|401 unauthorized|invalid_api_key)[^\n]*/i,
        name: 'Upstream API Authentication',
      },
      {
        rx: /(quota exceeded|insufficient_quota|exceeded your current quota|429 too many requests|resource_exhausted)[^\n]*/i,
        name: 'Upstream API Quota / Rate Limit',
      },
      {
        rx: /(ECONNREFUSED[^\n]*|ETIMEDOUT[^\n]*|ENOTFOUND[^\n]*|api did not respond[^\n]*)/i,
        name: 'Upstream API Connectivity',
      },
      {
        rx: /(MongoDB connection error[^\n]*|MongoServerSelectionError[^\n]*|querySrv ENOTFOUND[^\n]*)/i,
        name: 'Configured Database Connection (MONGODB_URI)',
      },
    ];

    const seenLines = new Set();
    for (const { rx, name } of patterns) {
      const m = combined.match(rx);
      if (m) {
        const line = this.redactText(m[0].trim(), effectiveEnv).slice(0, 260);
        if (seenLines.has(line)) continue;
        seenLines.add(line);
        const cls = this.classifyResponse({ status: null, bodyText: line, effectiveEnv });
        if (!cls.ok) {
          checks.push({
            name,
            target: 'container-upstream-api',
            method: 'API',
            category: 'agent_upstream_api',
            ok: false,
            httpStatus: null,
            latencyMs: null,
            failureCode: cls.failureCode,
            failureLabel: cls.failureLabel,
            reason: cls.reason,
            responseSnippet: line,
            checkedAt: new Date().toISOString(),
          });
        }
      }
    }

    return checks;
  }

  /**
   * Aggregates all API check records into a unified apiVerification summary object.
   */
  static summarizeChecks(checks = []) {
    const validChecks = (checks || []).filter(Boolean);
    if (validChecks.length === 0) return null;

    // Deduplicate identical name+method+target keeping the latest outcome
    const dedupMap = new Map();
    for (const c of validChecks) {
      const key = `${c.category || ''}:${c.method || ''}:${c.target || c.name}`;
      dedupMap.set(key, c);
    }
    const merged = Array.from(dedupMap.values());

    const failed = merged.filter(c => !c.ok);
    const passed = merged.filter(c => c.ok);
    const primaryFailure = failed[0] || null;

    let summary;
    if (failed.length === 0) {
      summary = `Verified ${merged.length} API endpoint(s)/service(s): all responded cleanly.`;
    } else {
      const failList = failed
        .slice(0, 3)
        .map(f => `${f.name} -> ${f.failureLabel || f.failureCode}${f.httpStatus ? ` (HTTP ${f.httpStatus})` : ''}`)
        .join('; ');
      summary = `API verification failed (${failed.length}/${merged.length} failed): ${failList}`;
    }

    return {
      verified: true,
      totalApisChecked: merged.length,
      passedCount: passed.length,
      failedCount: failed.length,
      overallStatus: failed.length > 0 ? 'FAILED' : 'PASSED',
      primaryFailureCode: primaryFailure?.failureCode || null,
      primaryFailureLabel: primaryFailure?.failureLabel || null,
      primaryFailureMessage: primaryFailure ? `${primaryFailure.name}: ${primaryFailure.reason}` : null,
      checks: merged,
      summary,
    };
  }
}

export default ApiVerificationService;
