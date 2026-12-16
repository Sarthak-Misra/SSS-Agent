/**
 * DeterministicTestCompiler
 *
 * Repository-independent compiler that converts Gemini test objectives into
 * deterministic, executable contracts grounded in repository capabilities:
 * - Normalizes authenticationIntent (PUBLIC | UNAUTHENTICATED | AUTHORIZED_ROLE | FORBIDDEN_ROLE | CROSS_TENANT)
 * - Auto-resolves requiredRole from matched repository route middleware when missing
 * - Generates collision-free synthetic values for all unique fields (email, phone, registrationNumber, username, etc.)
 * - Normalizes contradictory DB expectations (login, GET, 401/403 -> UNCHANGED / NOT_APPLICABLE)
 * - Strips literal assertion metadata keywords ("response_body", etc.) and compiles typed assertions[]
 * - Determines target DB collection & selector from repository models/endpoint
 * - Detects hardcoded short fake IDs ("p1", "t1", "doc123")
 */
import crypto from 'crypto';
import { RepositoryCapabilityExtractor } from './repositoryCapabilityExtractor.js';

export const COMPILER_VERSION = '2.0.0';

const METADATA_NEEDLES = new Set([
  'response_body',
  'response',
  'http_status',
  'status',
  'status_code',
  'body',
  'json',
  'headers',
  'db_state',
  'database',
]);

const SHORT_FAKE_ID_RX = /^(?:[a-z]{1,4}\d{1,4}|[a-z]{2,5}[-_]\d{1,4}|doc\d+|pat\d+|hosp\d+|temp[-_]?\d+|user\d+|item\d+)$/i;

function normalizeAuthIntent(scenario = {}, matchedRoute = null, method = '', endpoint = '') {
  const raw = String(scenario.authenticationIntent || '').toUpperCase().trim();
  const validIntents = new Set(['PUBLIC', 'UNAUTHENTICATED', 'AUTHORIZED_ROLE', 'FORBIDDEN_ROLE', 'CROSS_TENANT']);
  if (validIntents.has(raw)) return raw;

  const text = `${scenario.title || ''} ${scenario.objective || ''} ${scenario.category || ''}`.toLowerCase();
  const expected = Array.isArray(scenario.expectedStatuses) ? scenario.expectedStatuses.map(Number) : [];

  if (expected.includes(401) || /\b(unauthenticated|no\s+token|without\s+token|without\s+auth|missing\s+auth|invalid\s+token|expired\s+token)\b/i.test(text)) {
    return 'UNAUTHENTICATED';
  }
  if (expected.includes(403) || /\b(wrong\s+role|insufficient\s+role|forbidden\s+role|permission_violations|unauthorized\s+role)\b/i.test(text)) {
    if (/\b(different\s+patient|other\s+user|cross[- ]?tenant|another\s+hospital)\b/i.test(text)) {
      return 'CROSS_TENANT';
    }
    return 'FORBIDDEN_ROLE';
  }
  if (matchedRoute && matchedRoute.authRequired === false) {
    return 'PUBLIC';
  }
  if (matchedRoute && matchedRoute.authRequired === true) {
    return 'AUTHORIZED_ROLE';
  }
  if (scenario.requiredRole && String(scenario.requiredRole).trim()) {
    return 'AUTHORIZED_ROLE';
  }
  if (/\/(?:login|signup|register|health|departments|public)\b/i.test(endpoint) && method === 'GET') {
    return 'PUBLIC';
  }
  return raw || 'PUBLIC';
}

export class DeterministicTestCompiler {
  static isShortFakeId(value) {
    if (typeof value !== 'string') return false;
    return SHORT_FAKE_ID_RX.test(value.trim());
  }

  static isMetadataAssertionNeedle(needle) {
    return METADATA_NEEDLES.has(String(needle || '').trim().toLowerCase());
  }

  /**
   * Compiles a single scenario contract deterministically using optional repository capabilities.
   */
  static compile(scenario = {}, { capabilities = null, randomizeRegistrationIdentity = true } = {}) {
    const compiled = { ...scenario, compilerVersion: COMPILER_VERSION };
    const warnings = [];
    const userInput = String(compiled.userInput || compiled.user_input || '');
    const httpMatch = userInput.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s]+)/i);
    const method = (httpMatch?.[1] || compiled.method || compiled.httpMethod || '').toUpperCase();
    const endpoint = httpMatch?.[2] || compiled.endpoint || compiled.sourceReference?.endpoint?.replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/i, '') || '';

    const matchedRoute = capabilities
      ? RepositoryCapabilityExtractor.matchRoute(capabilities, method, endpoint)
      : null;

    // 1. Normalize authenticationIntent & requiredRole from repository route middleware
    compiled.authenticationIntent = normalizeAuthIntent(compiled, matchedRoute, method, endpoint);
    if (
      compiled.authenticationIntent === 'AUTHORIZED_ROLE' &&
      !compiled.requiredRole &&
      matchedRoute?.requiredRoles?.length > 0
    ) {
      compiled.requiredRole = matchedRoute.requiredRoles[0];
      warnings.push(`Inferred requiredRole "${compiled.requiredRole}" from repository route middleware.`);
    }

    // 2. Normalize contradictory DB expectations
    const expectedStatuses = Array.isArray(compiled.expectedStatuses) ? compiled.expectedStatuses.map(Number) : [];
    const dbOut = String(compiled.expectedDbOutcome || '').toUpperCase().trim();
    if (/\/(?:login|signin|sign-in|authenticate)(?:\/|$|\?)/i.test(endpoint)) {
      if (dbOut === 'ADDED' || dbOut === 'DELETED') {
        compiled.expectedDbOutcome = 'UNCHANGED';
        warnings.push(`Normalized contradictory login expectedDbOutcome "${dbOut}" -> "UNCHANGED".`);
      }
    } else if (['GET', 'HEAD', 'OPTIONS'].includes(method) && dbOut && dbOut !== 'NOT_APPLICABLE') {
      compiled.expectedDbOutcome = 'NOT_APPLICABLE';
      if (Array.isArray(compiled.assertions)) {
        compiled.assertions = compiled.assertions.filter(a => !['db_state', 'db_mutation'].includes(String(a?.type || '').toLowerCase()));
      }
      warnings.push(`Normalized read-only ${method} expectedDbOutcome "${dbOut}" -> "NOT_APPLICABLE".`);
    } else if (expectedStatuses.length > 0 && expectedStatuses.every(s => s === 401 || s === 403) && ['ADDED', 'DELETED'].includes(dbOut)) {
      compiled.expectedDbOutcome = 'UNCHANGED';
      warnings.push(`Normalized rejected auth (${expectedStatuses.join('/')}) expectedDbOutcome "${dbOut}" -> "UNCHANGED".`);
    }

    // 3. Strip metadata keywords mistakenly placed inside mustContain & structured assertions
    if (Array.isArray(compiled.mustContain)) {
      const cleaned = compiled.mustContain.filter(n => !this.isMetadataAssertionNeedle(n));
      if (cleaned.length !== compiled.mustContain.length) {
        warnings.push('Stripped literal assertion metadata token(s) (e.g. "response_body") from mustContain.');
      }
      compiled.mustContain = cleaned;
    }
    if (Array.isArray(compiled.assertions)) {
      compiled.assertions = compiled.assertions.filter(a => {
        if (!a || typeof a !== 'object') return false;
        const type = String(a.type || '').toLowerCase();
        const val = a.expected ?? a.value ?? a.target;
        if ((type === 'body_contains' || type === 'contains') && this.isMetadataAssertionNeedle(val)) {
          warnings.push(`Stripped metadata needle "${val}" from assertions.`);
          return false;
        }
        return true;
      });
    } else {
      compiled.assertions = [];
    }

    // 4. Compile typed assertions if assertions[] is empty
    if (compiled.assertions.length === 0) {
      if (expectedStatuses.length > 0) {
        compiled.assertions.push({ type: 'http_status', operator: 'in', target: 'httpStatus', expected: expectedStatuses });
      }
      for (const f of (Array.isArray(compiled.requiredResponseFields) ? compiled.requiredResponseFields : [])) {
        compiled.assertions.push({ type: 'json_path', operator: 'exists', target: f });
      }
      for (const n of (Array.isArray(compiled.mustContain) ? compiled.mustContain : [])) {
        compiled.assertions.push({ type: 'body_contains', operator: 'contains', target: 'body', expected: n });
      }
      if (compiled.expectedDbOutcome && String(compiled.expectedDbOutcome).toUpperCase() !== 'NOT_APPLICABLE') {
        compiled.assertions.push({ type: 'db_mutation', operator: 'equals', target: 'dbOutcome', expected: String(compiled.expectedDbOutcome).toUpperCase() });
      }
    }

    // 5. Auto-randomize unique synthetic values on positive POST create/signup requests
    const isPositive = String(compiled.categoryGroup || compiled.subcategory || compiled.category || '').toLowerCase().includes('normal');
    const isCreateOrSignup = method === 'POST' && !/\/login|signin|verify|search|logout/i.test(endpoint);
    if (randomizeRegistrationIdentity && isPositive && isCreateOrSignup) {
      const jsonIdx = userInput.indexOf('{');
      if (jsonIdx !== -1) {
        try {
          const payload = JSON.parse(userInput.slice(jsonIdx));
          const uniqueHex = crypto.randomBytes(4).toString('hex');
          const uniqueDigits = String(parseInt(uniqueHex.slice(0, 7), 16)).padStart(8, '0').slice(-8);
          let changed = false;

          for (const emailField of ['email', 'hospitalEmail', 'userEmail', 'contactEmail']) {
            if (typeof payload[emailField] === 'string' && payload[emailField].includes('@')) {
              const [local, domain] = payload[emailField].split('@');
              const base = local.replace(/\+[a-f0-9]+$/i, '');
              payload[emailField] = `${base}+${uniqueHex}@${domain}`;
              changed = true;
            }
          }
          for (const phoneField of ['phone', 'phoneNumber', 'contactNumber', 'mobile']) {
            if (typeof payload[phoneField] === 'string' && payload[phoneField].trim()) {
              payload[phoneField] = `99${uniqueDigits}`;
              changed = true;
            }
          }
          for (const uniqField of ['registrationNumber', 'licenseNumber', 'policyNumber']) {
            if (typeof payload[uniqField] === 'string' && payload[uniqField].trim()) {
              const base = payload[uniqField].replace(/-[a-f0-9]{6,8}$/i, '');
              payload[uniqField] = `${base}-${uniqueHex}`;
              changed = true;
            }
          }
          if (typeof payload.username === 'string' && payload.username.trim()) {
            const base = payload.username.replace(/_[a-f0-9]{6,8}$/i, '');
            payload.username = `${base}_${uniqueHex}`;
            changed = true;
          }

          if (changed) {
            const prefix = userInput.slice(0, jsonIdx);
            compiled.userInput = `${prefix}${JSON.stringify(payload)}`;
            compiled.user_input = compiled.userInput;
            warnings.push(`Randomized unique synthetic fields with tag "${uniqueHex}".`);
          }
        } catch { /* leave malformed JSON untouched */ }
      }
    }

    // 5b. For non-existent resource tests (not malformed-ID tests), compile valid-format absent 24-hex ObjectId (000000000000000000000000)
    // across URL path segments, query parameters, and JSON *Id fields. Preserve malformed IDs ONLY for explicit malformed-input tests.
    const objectiveText = `${compiled.title || ''} ${compiled.objective || ''} ${compiled.expectedOutput || ''}`.toLowerCase();
    const testsNonExistent = /\b(non[- ]?existent|not[- ]?found|unknown\s+id|missing\s+id|does\s+not\s+exist|absent)\b/i.test(objectiveText);
    const testsMalformedId = /\b(malformed|invalid\s+id|invalid\s+format|invalid\s+objectid|bad\s+id|cast\s*error)\b/i.test(objectiveText);
    if (testsNonExistent && !testsMalformedId) {
      const absentObjId = '000000000000000000000000';
      let curInput = String(compiled.userInput || '');
      const curHttp = curInput.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s]+)(.*)$/i);
      if (curHttp) {
        let rawTarget = curHttp[2];
        const [pPart, qPart] = rawTarget.split('?');
        const pSegs = pPart.split('/');
        let pathChanged = false;
        const BAD_ID_SEG_RX = /^(?:non[-_]?existent[-_]?id|invalid[-_a-z0-9]*|unknown[-_a-z0-9]*|missing[-_a-z0-9]*|fake[-_a-z0-9]*|123|\d{1,6}|[a-z]{1,5}[-_]?\d{1,5})$/i;
        for (let i = 0; i < pSegs.length; i++) {
          if (BAD_ID_SEG_RX.test(pSegs[i]) && !/^v\d+$/i.test(pSegs[i])) {
            pSegs[i] = absentObjId;
            pathChanged = true;
          }
        }
        let newQuery = qPart;
        if (qPart) {
          const qp = new URLSearchParams(qPart);
          for (const [qk, qv] of qp.entries()) {
            if (/Id$/i.test(qk) && qv && !/^[0-9a-f]{24}$/i.test(qv) && !/\{\{.*\}\}/.test(qv)) {
              qp.set(qk, absentObjId);
              pathChanged = true;
            }
          }
          newQuery = qp.toString();
        }
        if (pathChanged) {
          const newTarget = pSegs.join('/') + (newQuery ? `?${newQuery}` : '');
          curInput = `${curHttp[1].toUpperCase()} ${newTarget}${curHttp[3] || ''}`;
          compiled.endpoint = newTarget;
          compiled.userInput = curInput;
          compiled.user_input = curInput;
          warnings.push(`Compiled valid-format absent ObjectId (${absentObjId}) in URL for non-existent lookup.`);
        }
      }
      const jsonIdx2 = String(compiled.userInput || '').indexOf('{');
      if (jsonIdx2 !== -1) {
        try {
          const payload2 = JSON.parse(compiled.userInput.slice(jsonIdx2));
          let replacedId = false;
          for (const [k, v] of Object.entries(payload2)) {
            if (/Id$/i.test(k) && typeof v === 'string' && !/^[0-9a-f]{24}$/i.test(v) && !/\{\{.*\}\}/.test(v)) {
              payload2[k] = absentObjId;
              replacedId = true;
            }
          }
          if (replacedId) {
            const prefix = compiled.userInput.slice(0, jsonIdx2);
            compiled.userInput = `${prefix}${JSON.stringify(payload2)}`;
            compiled.user_input = compiled.userInput;
            warnings.push(`Compiled valid-format absent 24-hex ObjectId (${absentObjId}) for non-existent resource lookup.`);
          }
        } catch { /* ignore */ }
      }
    }

    // 6. Determine DB target collection from capabilities / sourceReference
    if (!compiled.dbTargetCollection && capabilities?.models) {
      const refModel = compiled.sourceReference?.model;
      if (refModel && capabilities.models[refModel]?.collection) {
        compiled.dbTargetCollection = capabilities.models[refModel].collection;
      }
    }

    return { scenario: compiled, warnings };
  }
}

export default DeterministicTestCompiler;
