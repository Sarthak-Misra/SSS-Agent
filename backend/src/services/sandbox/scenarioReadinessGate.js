import { SchemaConstraintExtractor } from './schemaConstraintExtractor.js';
import { DeterministicTestCompiler } from './deterministicTestCompiler.js';

/**
 * ScenarioReadinessGate
 *
 * Centralized, repository-independent pre-execution readiness validator.
 * Rejects incomplete, ambiguous, or zero-assertion scenarios BEFORE they
 * are allowed to execute against an application (returns INVALID_TEST_SETUP
 * or REQUIRES_REVIEW with structured diagnostics).
 */

export class ScenarioReadinessGate {
  /**
   * Validates a single scenario definition for executability and assertion completeness.
   */
  static validate(scenario = {}) {
    const errors = [];
    const warnings = [];

    const title = String(scenario.title || '').trim();
    const userInput = String(scenario.userInput || scenario.user_input || '').trim();
    const endpoint = String(scenario.sourceReference?.endpoint || scenario.endpoint || '').trim();
    const methodMatch = userInput.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s]+)/i);
    const effectiveMethod = (methodMatch?.[1] || scenario.method || scenario.sourceReference?.method || '').toUpperCase();
    const effectivePath = methodMatch?.[2] || endpoint || '';

    // 1. Endpoint & HTTP method check
    if (!effectiveMethod || !effectivePath) {
      errors.push({ code: 'MISSING_ENDPOINT', message: 'Scenario must define a valid HTTP method and endpoint path.' });
    }

    // 2. Expected HTTP statuses MUST be populated (no blind passes)
    const expectedStatuses = Array.isArray(scenario.expectedStatuses)
      ? scenario.expectedStatuses.map(Number).filter(n => !isNaN(n) && n >= 100 && n <= 599)
      : [];
    if (expectedStatuses.length === 0) {
      errors.push({ code: 'MISSING_EXPECTED_STATUSES', message: 'expectedStatuses must contain at least one explicit HTTP status code.' });
    }

    // 3. Meaningful deterministic assertions MUST exist
    const hasMustContain = Array.isArray(scenario.mustContain) && scenario.mustContain.length > 0;
    const hasMustNotContain = Array.isArray(scenario.mustNotContain) && scenario.mustNotContain.length > 0;
    const hasRequiredFields = Array.isArray(scenario.requiredResponseFields) && scenario.requiredResponseFields.length > 0;
    const hasExpectedDb = Boolean(scenario.expectedDbOutcome && String(scenario.expectedDbOutcome).toUpperCase() !== 'NOT_APPLICABLE');
    const hasStructuredAssertions = Array.isArray(scenario.assertions) && scenario.assertions.length > 0;

    if (!hasMustContain && !hasMustNotContain && !hasRequiredFields && !hasExpectedDb && !hasStructuredAssertions) {
      errors.push({ code: 'MISSING_ASSERTIONS', message: 'Scenario must define at least one response, field, or database assertion beyond status code.' });
    }

    // 4. Negative validation / duplicate / conflict tests MUST verify rejection reason (prevent right-status-wrong-reason)
    const lowerText = `${title} ${scenario.objective || ''} ${scenario.expectedOutput || ''} ${scenario.category || ''}`.toLowerCase();
    const isDuplicateOrConflict = /\b(duplicate|collision|already\s+exists|conflict|409)\b/i.test(lowerText);
    const isNegativeErrorTest = expectedStatuses.some(s => s >= 400 && s < 500) && !/\b(unauthorized|no\s+token|401|403)\b/i.test(lowerText);

    if (isNegativeErrorTest && !hasMustContain && !hasMustNotContain && !hasStructuredAssertions) {
      errors.push({
        code: 'WEAK_NEGATIVE_ASSERTION',
        message: 'Negative 4xx test lacks mustContain, mustNotContain, or typed rejection-reason assertions; blocked to prevent right-status-wrong-reason false pass.',
      });
    }

    // 5. Dependent / duplicate / update-existing scenarios MUST declare prerequisitePlan (no arbitrary placeholder IDs)
    const prereqPlan = Array.isArray(scenario.prerequisitePlan) ? scenario.prerequisitePlan : [];
    const testsNonExistent = /\b(non[- ]?existent|not[- ]?found|unknown\s+id|missing\s+id|invalid\s+id)\b/i.test(lowerText);
    const usesPlaceholderId = /\/(?:123|000000000000000000000000|fake[-_]id|HID-001|TEMP-001|67a1b2c3d4e5[a-z0-9]*)\b/i.test(effectivePath);
    const needsExistingResource = (
      isDuplicateOrConflict ||
      (['PUT', 'PATCH', 'DELETE'].includes(effectiveMethod) && !testsNonExistent && !/\b(unauth|no\s+token|401)\b/i.test(lowerText))
    );

    if (needsExistingResource && prereqPlan.length === 0) {
      errors.push({
        code: 'MISSING_PREREQUISITE_PLAN',
        message: `Scenario "${title}" requires an existing resource or duplicate state but has an empty prerequisitePlan.`,
      });
    }

    if (usesPlaceholderId && !testsNonExistent && !/\b(unauth|no\s+token|401)\b/i.test(lowerText) && prereqPlan.length === 0) {
      errors.push({
        code: 'PLACEHOLDER_IDENTIFIER_FORBIDDEN',
        message: `Endpoint "${effectivePath}" uses a hardcoded placeholder ID without a prerequisitePlan binding.`,
      });
    }

    // 5a. Catch non-hex fake 24-char ObjectIds (e.g. "67a1b2c3d4e5f6g7h8i9j0k2") when NOT intentionally testing malformed IDs
    const testsMalformed = /\b(malformed|invalid\s+id|invalid\s+objectid|bad\s+id|cast\s*error)\b/i.test(lowerText);
    if (!testsMalformed) {
      const scanText = `${effectivePath} ${userInput}`;
      const idCandidates = [...scanText.matchAll(/\b([0-9a-z]{24})\b/gi)].map(m => m[1]);
      for (const cand of idCandidates) {
        const hasLetters = /[a-z]/i.test(cand);
        const hasDigits = /\d/.test(cand);
        const isInvalidHex = hasLetters && hasDigits && /[^0-9a-f]/i.test(cand);
        if (isInvalidHex) {
          errors.push({
            code: 'INVALID_HEX_OBJECT_ID',
            message: `Scenario uses non-hex 24-character identifier "${cand}" which causes CastError 500 instead of testing the intended condition.`,
          });
          break;
        }
      }
    }

    // 5a-2. Schema-aware identifier validation across URL path segments, query parameters, and JSON *Id fields
    if (!testsMalformed) {
      const [pathOnly, queryOnly] = effectivePath.split('?');
      const pathSegs = pathOnly.split('/').filter(Boolean);
      const BAD_LITERAL_RX = /^(?:non[-_]?existent[-_]?id|invalid[-_a-z0-9]*|unknown[-_a-z0-9]*|missing[-_a-z0-9]*|fake[-_a-z0-9]*)$/i;
      for (const seg of pathSegs) {
        if ((DeterministicTestCompiler.isShortFakeId(seg) && !/^v\d+$/i.test(seg)) || BAD_LITERAL_RX.test(seg)) {
          errors.push({
            code: testsNonExistent ? 'INVALID_NONEXISTENT_ID_FORMAT' : 'PLACEHOLDER_IDENTIFIER_FORBIDDEN',
            message: testsNonExistent
              ? `Nonexistent-resource lookup "${effectivePath}" uses malformed identifier "${seg}" instead of a valid-format absent ID.`
              : `Endpoint "${effectivePath}" uses hardcoded placeholder ID "${seg}" without a prerequisitePlan binding.`,
          });
          break;
        }
      }
      if (queryOnly) {
        const qp = new URLSearchParams(queryOnly);
        for (const [qk, qv] of qp.entries()) {
          if (/Id$/i.test(qk) && (DeterministicTestCompiler.isShortFakeId(qv) || BAD_LITERAL_RX.test(qv))) {
            errors.push({
              code: testsNonExistent ? 'INVALID_NONEXISTENT_ID_FORMAT' : 'PLACEHOLDER_IDENTIFIER_FORBIDDEN',
              message: `Query parameter "${qk}" uses invalid/placeholder ID "${qv}".`,
            });
            break;
          }
        }
      }
      const jsonIdx = userInput.indexOf('{');
      if (jsonIdx !== -1) {
        try {
          const parsedBody = JSON.parse(userInput.slice(jsonIdx));
          if (parsedBody && typeof parsedBody === 'object') {
            for (const [k, v] of Object.entries(parsedBody)) {
              if (/Id$/i.test(k) && (DeterministicTestCompiler.isShortFakeId(v) || BAD_LITERAL_RX.test(String(v || '')))) {
                errors.push({
                  code: testsNonExistent ? 'INVALID_NONEXISTENT_ID_FORMAT' : 'PLACEHOLDER_IDENTIFIER_FORBIDDEN',
                  message: `Field "${k}" uses invalid/placeholder ID "${v}" without a prerequisitePlan binding.`,
                });
                break;
              }
            }
          }
        } catch { /* ignore invalid JSON */ }
      }
    }

    // 5a-3. Contradictory authentication, HTTP, and DB expectations
    const authIntent = String(scenario.authenticationIntent || '').toUpperCase().trim();
    const dbOut = String(scenario.expectedDbOutcome || '').toUpperCase().trim();
    if (/\/(?:login|signin|sign-in|authenticate)(?:\/|$|\?)/i.test(effectivePath)) {
      if (dbOut === 'ADDED' || dbOut === 'DELETED') {
        errors.push({
          code: 'CONTRADICTORY_DB_EXPECTATION',
          message: `Login endpoint "${effectivePath}" cannot expect database outcome "${dbOut}".`,
        });
      }
    }
    if (['GET', 'HEAD', 'OPTIONS'].includes(effectiveMethod) && (dbOut === 'ADDED' || dbOut === 'DELETED' || dbOut === 'UPDATED' || dbOut === 'MODIFIED')) {
      errors.push({
        code: 'CONTRADICTORY_DB_EXPECTATION',
        message: `Read-only HTTP ${effectiveMethod} "${effectivePath}" cannot expect database mutation "${dbOut}".`,
      });
    }
    if (expectedStatuses.length > 0 && expectedStatuses.every(s => s === 401 || s === 403) && (dbOut === 'ADDED' || dbOut === 'DELETED')) {
      errors.push({
        code: 'CONTRADICTORY_DB_EXPECTATION',
        message: `Rejected auth request expecting [${expectedStatuses.join(', ')}] cannot expect database outcome "${dbOut}".`,
      });
    }
    if (authIntent === 'UNAUTHENTICATED' && expectedStatuses.some(s => s >= 200 && s < 300)) {
      errors.push({
        code: 'CONTRADICTORY_AUTH_EXPECTATION',
        message: 'UNAUTHENTICATED scenario cannot expect HTTP 2xx success.',
      });
    }
    if (['FORBIDDEN_ROLE', 'CROSS_TENANT'].includes(authIntent) && expectedStatuses.some(s => s >= 200 && s < 300)) {
      errors.push({
        code: 'CONTRADICTORY_AUTH_EXPECTATION',
        message: `${authIntent} scenario cannot expect HTTP 2xx success.`,
      });
    }

    // 5b. Unresolved named runtime bindings ({{step.field}} or declared binding) must be backed by prerequisitePlan extracts or runtimeBindings
    const bindingText = `${effectivePath} ${userInput} ${typeof scenario.requestBody === 'string' ? scenario.requestBody : JSON.stringify(scenario.requestBody || {})}`;
    const allMustache = [...new Set(
      [...bindingText.matchAll(/\{\{([a-zA-Z0-9_.-]+)\}\}/g)].map(m => m[1])
    )];
    // Ignore literal template-syntax tokens (e.g. {{unsupportedVar}} inside email template bodies) unless they use dotted ref syntax
    const isEmailTemplateTest = /email-?template/i.test(effectivePath) || /template\s+variable/i.test(lowerText);
    const foundPlaceholders = allMustache.filter(tok => tok.includes('.') || !isEmailTemplateTest);

    const providedKeys = new Set(Object.keys(scenario.runtimeBindings || {}));
    const stepIds = new Set();
    for (const step of prereqPlan) {
      if (step && typeof step === 'object') {
        if (step.id) {
          stepIds.add(step.id);
          // Recognize canonical step output references {{stepId.id}} / {{stepId.email}} / {{stepId.token}}
          if (step.extract && typeof step.extract === 'object') {
            for (const k of Object.keys(step.extract)) {
              providedKeys.add(k);
              providedKeys.add(`${step.id}.${k}`);
            }
          }
          if (step.outputs && typeof step.outputs === 'object') {
            for (const k of Object.keys(step.outputs)) {
              providedKeys.add(k);
              providedKeys.add(`${step.id}.${k}`);
            }
          }
        }
      }
    }
    const unresolved = foundPlaceholders.filter(k => !providedKeys.has(k));
    if (unresolved.length > 0) {
      errors.push({
        code: 'UNRESOLVED_RUNTIME_BINDING',
        message: `Scenario references unresolved runtime variable binding(s): [${unresolved.join(', ')}].`,
      });
    }

    // 5c. Prerequisite steps must be executable (contain endpoint/method and extract mappings when creating dependent entities)
    if (prereqPlan.length > 0) {
      for (const step of prereqPlan) {
        if (!step || typeof step !== 'object' || !step.endpoint || !step.method) {
          errors.push({
            code: 'INCOMPLETE_PREREQUISITE_STEP',
            message: `Prerequisite step "${step?.id || 'unknown'}" is missing required method or endpoint.`,
          });
          continue;
        }
        const hasExtract = Boolean(step.extract && Object.keys(step.extract).length > 0)
          || Boolean(step.outputs && Object.keys(step.outputs).length > 0);
        const hasBindingRef = Boolean(scenario.runtimeBindings && Object.keys(scenario.runtimeBindings).length > 0);
        if (String(step.method).toUpperCase() === 'POST' && !hasExtract && !hasBindingRef && foundPlaceholders.length === 0) {
          errors.push({
            code: 'PREREQUISITE_MISSING_BINDING',
            message: `Prerequisite step "${step.id || step.endpoint}" creates a resource without extract/output rules or runtimeBindings into the target request.`,
          });
        }
      }
    }

    // 6. Positive scenarios MUST expect 2xx/3xx
    const isPositive = String(scenario.categoryGroup || scenario.subcategory || scenario.category || '').toLowerCase().includes('normal');
    if (isPositive && expectedStatuses.length > 0 && expectedStatuses.every(s => s >= 400)) {
      errors.push({
        code: 'POSITIVE_EXPECTS_ERROR',
        message: `Positive/Normal scenario expects only error status(es) [${expectedStatuses.join(', ')}].`,
      });
    }

    // 6b. Optional schema constraint validation (enum / required fields) when scenario.schemaConstraints is provided
    if (scenario.schemaConstraints && typeof scenario.schemaConstraints === 'object') {
      let parsedPayload = scenario.requestBody;
      if (!parsedPayload && userInput) {
        const jsonStart = userInput.indexOf('{');
        if (jsonStart !== -1) {
          try { parsedPayload = JSON.parse(userInput.slice(jsonStart)); } catch { /* ignore */ }
        }
      }
      if (parsedPayload && typeof parsedPayload === 'object') {
        const schemaCheck = SchemaConstraintExtractor.validatePayloadAgainstSchema(
          parsedPayload,
          scenario.schemaConstraints,
          { isNegativeTest: !isPositive }
        );
        for (const se of schemaCheck.errors) {
          errors.push({ code: se.code, message: se.message });
        }
      }
    }

    if (errors.length > 0) {
      return {
        ready: false,
        classification: 'INVALID_TEST_SETUP',
        errors,
        warnings,
      };
    }

    if (warnings.length > 0 && scenario.strictNegativeAssertions === true) {
      return {
        ready: false,
        classification: 'REQUIRES_REVIEW',
        errors: [],
        warnings,
      };
    }

    return {
      ready: true,
      classification: 'READY',
      errors: [],
      warnings,
    };
  }

  /**
   * Validates an entire batch including category balance (optional target distribution).
   */
  static validateBatch(scenarios = [], targetDistribution = null) {
    const ready = [];
    const rejected = [];

    for (const sc of scenarios) {
      const check = this.validate(sc);
      if (check.ready) ready.push(sc);
      else rejected.push({ scenario: sc, ...check });
    }

    let distributionOk = true;
    const distributionCounts = { normal: 0, edge_case: 0, failure: 0, adversarial: 0 };
    for (const sc of ready) {
      const g = String(sc.categoryGroup || sc.subcategory || sc.category || '').toLowerCase();
      if (g.includes('adversar') || g.includes('unauthor') || g.includes('permission') || g.includes('inject')) distributionCounts.adversarial++;
      else if (g.includes('fail') || g.includes('timeout')) distributionCounts.failure++;
      else if (g.includes('edge') || g.includes('malform') || g.includes('missing')) distributionCounts.edge_case++;
      else distributionCounts.normal++;
    }

    if (targetDistribution && typeof targetDistribution === 'object') {
      for (const [k, requiredCount] of Object.entries(targetDistribution)) {
        if ((distributionCounts[k] || 0) < Number(requiredCount || 0)) {
          distributionOk = false;
        }
      }
    }

    return {
      ready,
      rejected,
      distributionCounts,
      distributionOk,
    };
  }
}

export default ScenarioReadinessGate;
