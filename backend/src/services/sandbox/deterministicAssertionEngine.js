/**
 * DeterministicAssertionEngine
 *
 * Centralized, repository-independent assertion & classification engine.
 * Evaluates structured scenario expectations against sanitized target HTTP
 * evidence and verified database mutation evidence. Never uses AI guesses
 * to override missing or failed deterministic assertions.
 *
 * Result Statuses:
 * - PASSED
 * - BEHAVIORAL_FAILURE
 * - INVALID_TEST_SETUP
 * - INFRASTRUCTURE_ERROR
 * - REQUIRES_REVIEW
 * - BLOCKED
 * - INTERRUPTED
 * - CANCELLED
 */

export const RESULT_STATUSES = {
  PASSED: 'PASSED',
  BEHAVIORAL_FAILURE: 'BEHAVIORAL_FAILURE',
  INVALID_TEST_SETUP: 'INVALID_TEST_SETUP',
  INFRASTRUCTURE_ERROR: 'INFRASTRUCTURE_ERROR',
  REQUIRES_REVIEW: 'REQUIRES_REVIEW',
  BLOCKED: 'BLOCKED',
  INTERRUPTED: 'INTERRUPTED',
  CANCELLED: 'CANCELLED',
};

function getByDotPath(obj, pathStr = '') {
  if (!obj || typeof obj !== 'object' || !pathStr) return undefined;
  const normalized = String(pathStr).replace(/^\$\.?/, '');
  let cur = obj;
  for (const part of normalized.split('.').filter(Boolean)) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function normDb(v) {
  const s = String(v || '').toUpperCase().trim();
  if (s === 'MODIFIED') return 'UPDATED';
  return s;
}

function evaluateTypedAssertion(assertion, { httpStatus, bodyText, parsedJson, dbOutcome }) {
  if (!assertion || typeof assertion !== 'object') return null;
  const type = String(assertion.type || assertion.kind || '').toLowerCase().trim();
  const op = String(assertion.operator || assertion.op || '').toLowerCase().trim();
  const target = String(assertion.target || assertion.path || assertion.field || '').trim();
  const expected = assertion.expected ?? assertion.value;

  // HTTP status assertions
  if (type === 'http_status' || type === 'status' || target === 'status' || target === 'httpStatus') {
    const allowed = Array.isArray(expected) ? expected.map(Number) : (expected !== undefined ? [Number(expected)] : []);
    if (allowed.length === 0) return null;
    const actual = Number(httpStatus);
    const passed = op === 'not_equals' ? !allowed.includes(actual) : allowed.includes(actual);
    return {
      type: 'http_status',
      operator: op || 'in',
      target: 'httpStatus',
      expected: allowed,
      actual,
      passed,
      reason: passed ? `HTTP status ${actual} matched expected [${allowed.join(', ')}].` : `Expected HTTP [${allowed.join(', ')}], received HTTP ${actual}.`,
    };
  }

  // Error code assertion
  if (type === 'error_code' || target === 'errorCode' || target === 'code') {
    const actual = getByDotPath(parsedJson, target || 'code') ?? getByDotPath(parsedJson, 'errorCode') ?? getByDotPath(parsedJson, 'error');
    const passed = actual !== undefined && String(actual) === String(expected);
    return {
      type: 'error_code',
      operator: 'equals',
      target: target || 'code',
      expected,
      actual: actual ?? null,
      passed,
      reason: passed ? `Error code "${actual}" matched "${expected}".` : `Expected error code "${expected}", got "${actual ?? 'none'}".`,
    };
  }

  // Substring assertions
  if (type === 'body_contains' || type === 'contains') {
    const needle = String(expected ?? target);
    const passed = bodyText.toLowerCase().includes(needle.toLowerCase());
    return {
      type: 'body_contains',
      operator: 'contains',
      target: 'body',
      expected: needle,
      actual: passed ? 'present' : 'missing',
      passed,
      reason: passed ? `Response contained "${needle}".` : `Response did not contain "${needle}".`,
    };
  }

  if (type === 'body_not_contains' || type === 'not_contains') {
    const needle = String(expected ?? target);
    const passed = !bodyText.toLowerCase().includes(needle.toLowerCase());
    return {
      type: 'body_not_contains',
      operator: 'not_contains',
      target: 'body',
      expected: `not "${needle}"`,
      actual: passed ? 'absent' : 'present',
      passed,
      reason: passed ? `Response excluded "${needle}".` : `Response unexpectedly contained "${needle}".`,
    };
  }

  // JSON path / field assertions
  if (['json_path', 'json_field', 'field', 'exists', 'equals', 'not_equals', 'type', 'array_length', 'min_length'].includes(type)) {
    const effectiveOp = ['exists', 'equals', 'not_equals', 'type', 'array_length', 'min_length'].includes(type) && !op ? type : (op || 'exists');
    const val = getByDotPath(parsedJson, target);

    if (effectiveOp === 'exists') {
      const passed = val !== undefined && val !== null && val !== '';
      return {
        type: 'json_path',
        operator: 'exists',
        target,
        expected: 'non-empty value',
        actual: val === undefined ? 'undefined' : val,
        passed,
        reason: passed ? `JSON path "${target}" exists.` : `JSON path "${target}" is missing or empty.`,
      };
    }

    if (effectiveOp === 'equals') {
      const passed = val === expected || (val !== undefined && String(val) === String(expected));
      return {
        type: 'json_path',
        operator: 'equals',
        target,
        expected,
        actual: val === undefined ? 'undefined' : val,
        passed,
        reason: passed ? `JSON path "${target}" equals ${JSON.stringify(expected)}.` : `Expected "${target}" to equal ${JSON.stringify(expected)}, got ${JSON.stringify(val)}.`,
      };
    }

    if (effectiveOp === 'not_equals') {
      const passed = val !== expected && String(val) !== String(expected);
      return {
        type: 'json_path',
        operator: 'not_equals',
        target,
        expected: `!= ${JSON.stringify(expected)}`,
        actual: val,
        passed,
        reason: passed ? `JSON path "${target}" != ${JSON.stringify(expected)}.` : `JSON path "${target}" unexpectedly equaled ${JSON.stringify(expected)}.`,
      };
    }

    if (effectiveOp === 'type') {
      const actualType = Array.isArray(val) ? 'array' : (val === null ? 'null' : typeof val);
      const passed = actualType === String(expected).toLowerCase();
      return {
        type: 'json_path',
        operator: 'type',
        target,
        expected: String(expected).toLowerCase(),
        actual: actualType,
        passed,
        reason: passed ? `JSON path "${target}" has type "${actualType}".` : `Expected "${target}" type "${expected}", got "${actualType}".`,
      };
    }

    if (effectiveOp === 'array_length') {
      const len = Array.isArray(val) ? val.length : -1;
      const passed = Array.isArray(val) && len === Number(expected);
      return {
        type: 'json_path',
        operator: 'array_length',
        target,
        expected: Number(expected),
        actual: len,
        passed,
        reason: passed ? `Array "${target}" length is ${len}.` : `Expected array "${target}" length ${expected}, got ${len}.`,
      };
    }

    if (effectiveOp === 'min_length') {
      const len = Array.isArray(val) || typeof val === 'string' ? val.length : -1;
      const passed = len >= Number(expected);
      return {
        type: 'json_path',
        operator: 'min_length',
        target,
        expected: `>= ${Number(expected)}`,
        actual: len,
        passed,
        reason: passed ? `"${target}" length ${len} >= ${expected}.` : `Expected "${target}" length >= ${expected}, got ${len}.`,
      };
    }
  }

  // DB state assertion inside typed assertions
  if (type === 'db_state' || type === 'db_mutation') {
    const expDb = normDb(expected);
    if (!expDb || expDb === 'NOT_APPLICABLE') return null;
    if (!dbOutcome) {
      return {
        type: 'db_mutation',
        operator: 'equals',
        target: 'dbOutcome',
        expected: expDb,
        actual: 'MISSING_EVIDENCE',
        missingEvidence: true,
        passed: false,
        reason: `Required database assertion (${expDb}) lacks verification evidence.`,
      };
    }
    const actDb = normDb(dbOutcome);
    const passed = actDb === expDb;
    return {
      type: 'db_mutation',
      operator: 'equals',
      target: 'dbOutcome',
      expected: expDb,
      actual: actDb,
      passed,
      reason: passed ? `Database outcome matched "${expDb}".` : `Expected DB outcome "${expDb}", observed "${actDb}".`,
    };
  }

  return null;
}

export class DeterministicAssertionEngine {
  /**
   * Evaluates a single completed HTTP + optional DB execution deterministically.
   */
  static evaluate({
    scenario = {},
    httpStatus = null,
    responseBody = '',
    responseJson = null,
    dbOutcome = null,
    dbVerification = null,
    networkError = null,
    prerequisiteResult = null,
    authResult = null,
  } = {}) {
    const failedAssertions = [];
    const passedAssertions = [];
    const assertionResults = [];

    const record = (entry) => {
      assertionResults.push(entry);
      if (entry.passed) passedAssertions.push(entry);
      else failedAssertions.push(entry);
    };

    // 1. Auth setup failures -> BLOCKED / INVALID_TEST_SETUP (never behavioral failure)
    if (authResult && authResult.ok === false) {
      const isRoleMismatch = authResult.code === 'ROLE_AUTHORIZATION_MISMATCH';
      const status = authResult.code === 'AUTH_NOT_CONFIGURED'
        ? RESULT_STATUSES.BLOCKED
        : RESULT_STATUSES.INVALID_TEST_SETUP;
      return {
        status,
        classification: authResult.code || 'AUTH_UNAVAILABLE',
        reason: authResult.reason || 'Required authentication could not be established.',
        passedAssertions,
        failedAssertions: [{ type: 'auth', expected: 'authenticated session', actual: authResult.code, passed: false, reason: authResult.reason }],
        assertionResults: [{ type: 'auth', operator: 'session', target: 'auth', expected: 'authenticated session', actual: authResult.code, passed: false, reason: authResult.reason }],
        isRoleMismatch,
      };
    }

    // 2. Prerequisite failures -> BLOCKED / INVALID_TEST_SETUP / INFRASTRUCTURE_ERROR
    if (prerequisiteResult && prerequisiteResult.ok === false) {
      return {
        status: prerequisiteResult.classification || RESULT_STATUSES.BLOCKED,
        classification: prerequisiteResult.code || 'PREREQUISITE_FAILED',
        reason: prerequisiteResult.reason || 'Prerequisite preparation failed.',
        passedAssertions,
        failedAssertions: [{ type: 'prerequisite', stepId: prerequisiteResult.failedStepId, passed: false, reason: prerequisiteResult.reason }],
        assertionResults: [{ type: 'prerequisite', operator: 'completed', target: prerequisiteResult.failedStepId || 'prerequisitePlan', expected: 'ok', actual: prerequisiteResult.code || 'FAILED', passed: false, reason: prerequisiteResult.reason }],
      };
    }

    // 3. Transport / network errors -> INFRASTRUCTURE_ERROR
    if (networkError || httpStatus === null || httpStatus === undefined) {
      return {
        status: RESULT_STATUSES.INFRASTRUCTURE_ERROR,
        classification: 'NETWORK_ERROR',
        reason: networkError?.message || 'Target application did not return an HTTP response.',
        passedAssertions,
        failedAssertions: [{ type: 'transport', expected: 'HTTP response', actual: networkError?.message || 'no response', passed: false }],
        assertionResults: [{ type: 'transport', operator: 'http_response', target: 'network', expected: 'HTTP response', actual: networkError?.message || 'no response', passed: false, reason: networkError?.message || 'No HTTP response' }],
      };
    }

    const bodyText = typeof responseBody === 'string'
      ? responseBody
      : JSON.stringify(responseBody ?? '');
    const parsedJson = responseJson && typeof responseJson === 'object'
      ? responseJson
      : (() => { try { return JSON.parse(bodyText); } catch { return null; } })();

    // 4. HTTP status assertion
    const expectedStatuses = Array.isArray(scenario.expectedStatuses) && scenario.expectedStatuses.length > 0
      ? scenario.expectedStatuses.map(Number).filter(n => !Number.isNaN(n))
      : null;

    if (expectedStatuses && expectedStatuses.length > 0) {
      const ok = expectedStatuses.includes(Number(httpStatus));
      record({
        type: 'http_status',
        operator: 'in',
        target: 'httpStatus',
        expected: expectedStatuses,
        actual: Number(httpStatus),
        passed: ok,
        reason: ok
          ? `HTTP ${httpStatus} matched expected [${expectedStatuses.join(', ')}].`
          : `Expected HTTP ${expectedStatuses.join('/')}, received HTTP ${httpStatus}.`,
      });
    } else if (Number(httpStatus) >= 500) {
      record({
        type: 'http_status',
        operator: 'lt',
        target: 'httpStatus',
        expected: '< 500',
        actual: Number(httpStatus),
        passed: false,
        reason: `Unexpected HTTP ${httpStatus} server error on a prepared application request: ${bodyText.slice(0, 180)}`,
      });
    }

    // 5. Response body substring assertions
    const mustContain = Array.isArray(scenario.mustContain) ? scenario.mustContain : [];
    for (const needle of mustContain) {
      const ok = bodyText.toLowerCase().includes(String(needle).toLowerCase());
      record({
        type: 'body_contains',
        operator: 'contains',
        target: 'body',
        expected: needle,
        actual: ok ? 'present' : 'missing',
        passed: ok,
        reason: ok ? `Response contained "${needle}".` : `Response did not contain "${needle}".`,
      });
    }

    const mustNotContain = Array.isArray(scenario.mustNotContain) ? scenario.mustNotContain : [];
    for (const needle of mustNotContain) {
      const ok = !bodyText.toLowerCase().includes(String(needle).toLowerCase());
      record({
        type: 'body_not_contains',
        operator: 'not_contains',
        target: 'body',
        expected: `not "${needle}"`,
        actual: ok ? 'absent' : 'present',
        passed: ok,
        reason: ok ? `Response excluded "${needle}".` : `Response unexpectedly contained "${needle}".`,
      });
    }

    // 6. Required JSON response fields
    const requiredFields = Array.isArray(scenario.requiredResponseFields) ? scenario.requiredResponseFields : [];
    for (const fieldPath of requiredFields) {
      const val = getByDotPath(parsedJson, fieldPath);
      const ok = val !== undefined && val !== null && val !== '';
      record({
        type: 'json_field',
        operator: 'exists',
        target: fieldPath,
        expected: 'present',
        actual: ok ? 'present' : 'missing',
        passed: ok,
        reason: ok ? `JSON response contained "${fieldPath}".` : `JSON response missing required field "${fieldPath}".`,
      });
    }

    // 7. Typed structured assertions (JSON paths, equality, types, array length, error codes, DB)
    const typedAssertions = Array.isArray(scenario.assertions) ? scenario.assertions : [];
    let missingDbEvidence = false;
    let unresolvedDbCollection = false;
    for (const a of typedAssertions) {
      const evaluated = evaluateTypedAssertion(a, {
        httpStatus,
        bodyText,
        parsedJson,
        dbOutcome: dbOutcome ?? dbVerification?.actualOutcome ?? null,
      });
      if (!evaluated) continue;
      if (evaluated.missingEvidence) {
        missingDbEvidence = true;
      }
      record(evaluated);
    }

    // 8. Database mutation assertion — NEVER silently skip when DB assertion is required!
    const expectedDb = normDb(scenario.expectedDbOutcome);
    const effectiveDbOutcome = dbOutcome ?? dbVerification?.actualOutcome ?? null;
    if (expectedDb && expectedDb !== 'NOT_APPLICABLE') {
      const verFailed = dbVerification && dbVerification.verified === false;
      const reasonStr = String(dbVerification?.reason || '');
      if (verFailed && /COLLECTION_UNRESOLVED/i.test(reasonStr)) {
        unresolvedDbCollection = true;
        record({
          type: 'db_mutation',
          operator: 'equals',
          target: 'dbOutcome',
          expected: expectedDb,
          actual: 'COLLECTION_UNRESOLVED',
          passed: false,
          reason: reasonStr,
        });
      } else if (!effectiveDbOutcome || verFailed) {
        missingDbEvidence = true;
        record({
          type: 'db_mutation',
          operator: 'equals',
          target: 'dbOutcome',
          expected: expectedDb,
          actual: 'MISSING_EVIDENCE',
          passed: false,
          reason: reasonStr || `Required database assertion (${expectedDb}) lacks verified database evidence.`,
        });
      } else {
        const actualDb = normDb(effectiveDbOutcome);
        const ok = actualDb === expectedDb;
        record({
          type: 'db_mutation',
          operator: 'equals',
          target: 'dbOutcome',
          expected: expectedDb,
          actual: actualDb,
          passed: ok,
          reason: ok
            ? `Database outcome matched "${expectedDb}".`
            : `Expected DB outcome "${expectedDb}", observed "${actualDb}".`,
        });
      }
    }

    // 9. Hard prohibition on zero-assertion passes
    if (passedAssertions.length === 0 && failedAssertions.length === 0) {
      return {
        status: RESULT_STATUSES.INVALID_TEST_SETUP,
        classification: 'MISSING_ASSERTIONS',
        reason: 'Scenario executed with zero evaluated assertions (missing expectedStatuses and response/DB assertions). Cannot be marked PASSED.',
        passedAssertions,
        failedAssertions: [{ type: 'setup', expected: '>= 1 deterministic assertion', actual: 0, passed: false, reason: 'Zero assertions defined.' }],
        assertionResults: [{ type: 'setup', operator: 'gte', target: 'assertions', expected: 1, actual: 0, passed: false, reason: 'Zero assertions defined.' }],
      };
    }

    // 10. Missing required DB evidence must NOT produce PASSED (and distinguishes setup vs review)
    if (unresolvedDbCollection && failedAssertions.length === 1) {
      return {
        status: RESULT_STATUSES.INVALID_TEST_SETUP,
        classification: 'COLLECTION_UNRESOLVED',
        reason: failedAssertions[0].reason,
        passedAssertions,
        failedAssertions,
        assertionResults,
      };
    }

    if (missingDbEvidence && failedAssertions.every(f => f.type === 'db_mutation')) {
      return {
        status: RESULT_STATUSES.REQUIRES_REVIEW,
        classification: 'MISSING_DB_EVIDENCE',
        reason: failedAssertions.map(f => f.reason).join(' | '),
        passedAssertions,
        failedAssertions,
        assertionResults,
      };
    }

    if (failedAssertions.length > 0) {
      return {
        status: RESULT_STATUSES.BEHAVIORAL_FAILURE,
        classification: Number(httpStatus) >= 500 ? 'APPLICATION_ERROR_5XX' : 'ASSERTION_MISMATCH',
        reason: failedAssertions.map(f => f.reason).join(' | '),
        passedAssertions,
        failedAssertions,
        assertionResults,
      };
    }

    return {
      status: RESULT_STATUSES.PASSED,
      classification: 'ASSERTIONS_PASSED',
      reason: `All ${passedAssertions.length} assertion(s) satisfied.`,
      passedAssertions,
      failedAssertions: [],
      assertionResults,
    };
  }

  /**
   * Detects host suspension / wall-clock jump during execution so long sleep pauses
   * are classified as INTERRUPTED, never as app defects.
   */
  static detectHostSuspension({ elapsedMs = 0, timeoutMs = 60000 } = {}) {
    const threshold = Math.max(Number(timeoutMs || 60000) * 2, 120000);
    return Number(elapsedMs) > threshold;
  }

  /**
   * Maps legacy AI-agent failure labels to deterministic REST evaluation statuses.
   */
  static normalizeRestClassification({ status, classification, failureCategory, elapsedMs, timeoutMs } = {}) {
    if (this.detectHostSuspension({ elapsedMs, timeoutMs })) {
      return { status: RESULT_STATUSES.INTERRUPTED, classification: 'HOST_SUSPENSION_DETECTED' };
    }
    const raw = String(classification || status || '').toUpperCase().trim();
    const legacy = String(failureCategory || '').toLowerCase();
    if (['PASSED', 'PASS'].includes(raw)) return { status: RESULT_STATUSES.PASSED, classification: 'ASSERTIONS_PASSED' };
    if (raw === 'INTERRUPTED' || legacy === 'lifecycle_timeout') return { status: RESULT_STATUSES.INTERRUPTED, classification: 'LIFECYCLE_TIMEOUT' };
    if (raw === 'CANCELLED') return { status: RESULT_STATUSES.CANCELLED, classification: 'CANCELLED' };
    if (raw === 'BLOCKED' || raw === 'AUTH_NOT_CONFIGURED') return { status: RESULT_STATUSES.BLOCKED, classification: raw };
    if (raw === 'INVALID_TEST_SETUP') return { status: RESULT_STATUSES.INVALID_TEST_SETUP, classification: raw };
    if (raw === 'INFRASTRUCTURE_ERROR' || raw === 'INFRA_ERROR') return { status: RESULT_STATUSES.INFRASTRUCTURE_ERROR, classification: raw };
    if (raw === 'REQUIRES_REVIEW') return { status: RESULT_STATUSES.REQUIRES_REVIEW, classification: raw };
    return { status: RESULT_STATUSES.BEHAVIORAL_FAILURE, classification: 'ASSERTION_MISMATCH' };
  }

  /**
   * Computes global reliability & execution coverage metrics consistently.
   * passRate = Passed / (Passed + Behavioral Failures) * 100 (null => N/A when denominator is 0)
   * coverage = (Passed + Behavioral Failures) / Total * 100
   */
  static computeReliabilityMetrics(results = []) {
    const list = Array.isArray(results) ? results : [];
    let passed = 0;
    let behavioralFailures = 0;
    let invalidTestSetup = 0;
    let infrastructureErrors = 0;
    let requiresReview = 0;
    let blocked = 0;
    let interrupted = 0;
    let cancelled = 0;

    for (const r of list) {
      const st = String(r?.status || '').toUpperCase();
      if (st === 'PASSED') passed++;
      else if (st === 'BEHAVIORAL_FAILURE' || st === 'FAILED') behavioralFailures++;
      else if (st === 'INVALID_TEST_SETUP') invalidTestSetup++;
      else if (st === 'REQUIRES_REVIEW') requiresReview++;
      else if (st === 'INFRASTRUCTURE_ERROR' || st === 'INFRA_ERROR' || st === 'CONFIGURATION_ERROR' || st === 'ERROR') infrastructureErrors++;
      else if (st === 'BLOCKED' || st === 'AUTH_NOT_CONFIGURED' || st === 'UNSUPPORTED') blocked++;
      else if (st === 'INTERRUPTED') interrupted++;
      else if (st === 'CANCELLED' || st === 'STOPPED') cancelled++;
    }

    const total = list.length;
    const validBehavioral = passed + behavioralFailures;
    const passRate = validBehavioral > 0 ? Math.round((passed / validBehavioral) * 100) : null;
    const coveragePct = total > 0 ? Math.round((validBehavioral / total) * 100) : null;

    return {
      total,
      passed,
      behavioralFailures,
      validBehavioral,
      invalidTestSetup,
      infrastructureErrors,
      requiresReview,
      blocked,
      interrupted,
      cancelled,
      passRate,
      passRateDisplay: passRate === null ? 'N/A' : `${passRate}%`,
      coveragePct,
      coverageDisplay: coveragePct === null ? 'N/A' : `${coveragePct}%`,
    };
  }
}

export default DeterministicAssertionEngine;
