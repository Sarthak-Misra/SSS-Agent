/**
 * DynamicAuthService
 *
 * Repository-independent dynamic authentication manager for SSS Agent sandbox execution.
 * - Auto-detects login endpoints & roles from the repository manifest.
 * - Acquires real JWT tokens or session cookies using authorized synthetic test accounts.
 * - Preserves missing/invalid authentication for negative security/auth test cases.
 * - Never forges tokens, bypasses middleware, or stores credentials in logs.
 */

const sessionCache = new Map(); // key: `${agentId}::${baseUrl}::${role}` -> { token, cookie, obtainedAt, expiresAt }

function inferRoleFromPath(endpointPath = '') {
  const lower = String(endpointPath || '').toLowerCase();
  const parts = lower.split('/').filter(Boolean);
  // e.g. /api/auth/patient/login -> 'patient'
  const loginIdx = parts.findIndex(p => /^(login|signin|sign-in|token|authenticate)$/.test(p));
  if (loginIdx > 0) {
    const prev = parts[loginIdx - 1];
    if (!/^(auth|api|v\d+|users?)$/.test(prev)) {
      return prev;
    }
    if (/^users?$/.test(prev)) return 'user';
  }
  return 'default';
}

export class DynamicAuthService {
  /**
   * Detects all login / token acquisition endpoints from an agent manifest.
   */
  static detectAuthEndpoints(manifest = {}) {
    const endpoints = Array.isArray(manifest?.detectedEndpoints) ? manifest.detectedEndpoints : [];
    const loginEndpoints = [];
    const seen = new Set();

    for (const ep of endpoints) {
      const method = String(ep.method || 'POST').toUpperCase();
      const epPath = String(ep.path || '').trim();
      if (method !== 'POST' || !epPath) continue;
      if (/(?:\/|^)(?:login|signin|sign-in|authenticate|token)(?:\/|$)/i.test(epPath) && !/logout|forgot|reset|verify|signup|register/i.test(epPath)) {
        const key = `${method} ${epPath}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const role = inferRoleFromPath(epPath);
        loginEndpoints.push({
          method,
          path: epPath,
          role,
          credentialFields: role === 'admin' ? ['username', 'email', 'password'] : ['email', 'password'],
        });
      }
    }

    return loginEndpoints;
  }

  /**
   * Parses configured synthetic test accounts from agent document / environment.
   * Supports:
   * - `agent.testAuthAccounts`: Array<{ role, loginEndpoint, credentials: { email/username, password } }>
   * - `env.SSS_TEST_AUTH_ACCOUNTS`: JSON array string in the same format
   * - Role-specific env vars: e.g. `TEST_PATIENT_EMAIL` + `TEST_PATIENT_PASSWORD`, `TEST_ADMIN_USERNAME` + `TEST_ADMIN_PASSWORD`, `TEST_AUTH_EMAIL` + `TEST_AUTH_PASSWORD`
   */
  static resolveTestAccounts(agent = {}, env = {}) {
    const accounts = [];
    const seenRoles = new Set();

    // 1. Structured accounts array on agent doc or env JSON
    const structuredSources = [];
    if (Array.isArray(agent?.testAuthAccounts)) structuredSources.push(...agent.testAuthAccounts);
    if (env?.SSS_TEST_AUTH_ACCOUNTS) {
      try {
        const parsed = typeof env.SSS_TEST_AUTH_ACCOUNTS === 'string'
          ? JSON.parse(env.SSS_TEST_AUTH_ACCOUNTS)
          : env.SSS_TEST_AUTH_ACCOUNTS;
        if (Array.isArray(parsed)) structuredSources.push(...parsed);
      } catch { /* ignore malformed JSON */ }
    }

    for (const acc of structuredSources) {
      if (!acc || typeof acc !== 'object') continue;
      const role = String(acc.role || 'default').toLowerCase().trim();
      if (!acc.credentials || typeof acc.credentials !== 'object') continue;
      const hasSecret = Boolean(acc.credentials.password || acc.credentials.token || acc.credentials.apiKey);
      if (!hasSecret) continue;
      seenRoles.add(role);
      accounts.push({
        role,
        loginEndpoint: acc.loginEndpoint || '',
        credentials: acc.credentials,
      });
    }

    // 2. Role-specific env vars (e.g. TEST_PATIENT_EMAIL / TEST_PATIENT_PASSWORD)
    const detected = this.detectAuthEndpoints(agent?.manifest || {});
    for (const ep of detected) {
      const roleKey = ep.role.toUpperCase().replace(/[^A-Z0-9]/g, '_');
      if (seenRoles.has(ep.role)) continue;
      const email = env[`TEST_${roleKey}_EMAIL`] || env[`TEST_${roleKey}_USERNAME`] || env.TEST_AUTH_EMAIL || '';
      const password = env[`TEST_${roleKey}_PASSWORD`] || env.TEST_AUTH_PASSWORD || '';
      if (email && password) {
        seenRoles.add(ep.role);
        accounts.push({
          role: ep.role,
          loginEndpoint: ep.path,
          credentials: ep.role === 'admin' && !env[`TEST_${roleKey}_EMAIL`]
            ? { username: email, password }
            : { email, password },
        });
      }
    }

    return accounts;
  }

  /**
   * Determines whether a scenario intentionally tests missing/invalid auth (should NOT auto-attach token).
   */
  static isNegativeAuthScenario(scenario = {}) {
    const endpoint = String(scenario.sourceReference?.endpoint || scenario.endpoint || scenario.userInput || '').toLowerCase();
    // Never auto-attach auth to signup, login, or progressive password-setup endpoints
    if (/\/(?:login|signin|signup|register|set-password|verify-email|verify-hospital)\b/i.test(endpoint)) {
      return true;
    }
    const text = [
      scenario.title,
      scenario.description,
      scenario.objective,
      scenario.expectedOutput,
      Array.isArray(scenario.expectedBehavior) ? scenario.expectedBehavior.join(' ') : scenario.expectedBehavior,
    ].filter(Boolean).join(' ').toLowerCase();

    return /(without\s+auth|no\s+token|missing\s+token|unauthenticated|unauthorized\s+access|unauthorized\s+deletion|without\s+jwt|invalid\s+token|expired\s+token|401\s+unauthorized|not\s+authorized)/i.test(text);
  }

  /**
   * Invalidates cached session tokens for an agent.
   */
  static invalidateSessions(agentId = null) {
    if (!agentId) {
      sessionCache.clear();
      return;
    }
    const prefix = `${String(agentId)}::`;
    for (const key of Array.from(sessionCache.keys())) {
      if (key.startsWith(prefix)) sessionCache.delete(key);
    }
  }

  /**
   * Performs a real login request to obtain a JWT token or session cookie.
   * Never forges tokens or logs credentials.
   */
  static async acquireSession({ agentId, baseUrl, role = 'default', agent = {}, env = {}, forceRefresh = false } = {}) {
    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    const cacheKey = `${agentId || 'default'}::${cleanBase}::${role}`;

    if (!forceRefresh && sessionCache.has(cacheKey)) {
      const cached = sessionCache.get(cacheKey);
      if (!cached.expiresAt || Date.now() < cached.expiresAt) {
        return { ok: true, ...cached, fromCache: true };
      }
      sessionCache.delete(cacheKey);
    }

    const detected = this.detectAuthEndpoints(agent?.manifest || {});
    const accounts = this.resolveTestAccounts(agent, env);
    const account = accounts.find(a => a.role === role) || accounts.find(a => a.role === 'default') || accounts[0];
    if (!account) {
      return {
        ok: false,
        code: 'AUTH_NOT_CONFIGURED',
        reason: `No authorized synthetic test account configured for role "${role}". Configure Test Authentication credentials in the agent settings.`,
      };
    }

    // If user directly provided a pre-issued valid token
    if (account.credentials?.token) {
      const session = {
        token: String(account.credentials.token),
        cookie: null,
        role: account.role,
        obtainedAt: new Date().toISOString(),
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
      sessionCache.set(cacheKey, session);
      return { ok: true, ...session, fromCache: false };
    }

    const loginEp = account.loginEndpoint
      || detected.find(e => e.role === account.role)?.path
      || detected[0]?.path;

    if (!loginEp) {
      return {
        ok: false,
        code: 'LOGIN_ENDPOINT_NOT_FOUND',
        reason: `No login endpoint detected for role "${role}".`,
      };
    }

    try {
      const resp = await fetch(`${cleanBase}${loginEp}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(account.credentials),
        signal: AbortSignal.timeout(8000),
      });

      const bodyText = await resp.text();
      if (!resp.ok) {
        return {
          ok: false,
          code: 'AUTH_LOGIN_FAILED',
          status: resp.status,
          reason: `Login to ${loginEp} failed with HTTP ${resp.status}. Verify synthetic test account credentials.`,
        };
      }

      let data = {};
      try { data = JSON.parse(bodyText); } catch { /* ignore */ }
      const token = data.token || data.accessToken || data.access_token || data.jwt || data.data?.token || data.data?.accessToken || null;
      const setCookie = resp.headers.get('set-cookie') || null;
      const cookie = setCookie ? setCookie.split(';')[0] : null;

      if (!token && !cookie) {
        return {
          ok: false,
          code: 'AUTH_TOKEN_MISSING',
          reason: `Login to ${loginEp} succeeded (HTTP ${resp.status}) but returned no JWT token or session cookie.`,
        };
      }

      const session = {
        token,
        cookie,
        role: account.role,
        loginEndpoint: loginEp,
        obtainedAt: new Date().toISOString(),
        expiresAt: Date.now() + 45 * 60 * 1000,
      };
      sessionCache.set(cacheKey, session);
      return { ok: true, ...session, fromCache: false };
    } catch (err) {
      return {
        ok: false,
        code: 'AUTH_NETWORK_ERROR',
        reason: `Failed to reach login endpoint ${loginEp}: ${err.message}`,
      };
    }
  }

  /**
   * Infers the appropriate role for a scenario dynamically from explicit metadata,
   * scenario text, route path, and configured accounts. Never defaults blindly to
   * a low-privilege role when a privileged/provider role is indicated.
   */
  static inferRequiredRole(scenario = {}, availableRoles = []) {
    const roles = Array.isArray(availableRoles) ? availableRoles.map(r => String(r).toLowerCase()) : [];
    const pick = (preferred) => (roles.length === 0 || roles.includes(preferred) ? preferred : null);

    // 1. Explicit role metadata on scenario
    const explicit = String(scenario.requiredRole || scenario.authRole || scenario.role || '').toLowerCase().trim();
    if (explicit && pick(explicit)) return explicit;

    const endpoint = String(scenario.sourceReference?.endpoint || scenario.endpoint || scenario.userInput || '').toLowerCase();
    const text = [
      scenario.targetFeature,
      scenario.title,
      scenario.description,
      scenario.objective,
      scenario.expectedOutput,
    ].filter(Boolean).join(' ').toLowerCase();

    // 2. Explicit negative RBAC role tests (e.g. "patient tries to delete doctor")
    if (/as\s+a\s+patient\b|non-hospital|non-admin/.test(text) && pick('patient')) return 'patient';

    // 3. Privileged / provider role cues from objective or endpoint
    if (/email-templates?/.test(`${endpoint} ${text}`) && (pick('hospital') || pick('admin'))) {
      return pick('hospital') || pick('admin');
    }
    if (/\badmin\b|\/admin\b/.test(`${endpoint} ${text}`) && pick('admin')) return 'admin';
    if (/\bhospital\b|\/hospital\b|verify-qr|walkin|walk-in|inventory/.test(`${endpoint} ${text}`) && pick('hospital')) return 'hospital';
    if (/\bdoctor\b|\/doctor\b/.test(`${endpoint} ${text}`) && pick('doctor')) return 'doctor';
    if (/\bmedical\b|\/medical\b|pharmacy/.test(`${endpoint} ${text}`) && (pick('medical') || pick('hospital'))) {
      return pick('medical') || pick('hospital');
    }

    // 4. Standard user/patient fallback for general protected routes (e.g. insurance, appointments)
    if (/\bpatient\b|\/patient\b|\/insurance\b/.test(`${endpoint} ${text}`) && pick('patient')) return 'patient';
    if (roles.includes('default')) return 'default';
    return roles[0] || 'default';
  }

  /**
   * Builds authorization headers for a given session object.
   */
  static buildAuthHeaders(session) {
    const headers = {};
    if (session?.token) headers.Authorization = `Bearer ${session.token}`;
    if (session?.cookie) headers.Cookie = session.cookie;
    return headers;
  }
}

export default DynamicAuthService;
