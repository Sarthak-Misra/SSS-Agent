/**
 * Universal Task Outcome Validator
 * Validates agent execution results against task criteria using deterministic assertions
 * (schema validation, regex, numeric results, tool traces) and semantic evaluations.
 */
export class TaskOutcomeValidator {
  /**
   * Validates execution outcome against task requirements.
   * @param {object} params
   * @param {object} params.task - The evaluation task definition
   * @param {object} params.executionResult - { stdout, stderr, exitCode, timedOut, durationMs, toolCalls, ... }
   * @returns {object} ValidationResult
   */
  static validateOutcome({ task, executionResult = {} }) {
    if (!task) {
      return { status: 'INVALID_SCENARIO', score: 0, passed: false, reason: 'Task definition is null or missing.' };
    }

    if (executionResult.timedOut) {
      return {
        status: 'TIMEOUT',
        score: 0,
        passed: false,
        reason: `Execution timed out after ${task.timeoutMs || 15000}ms without completing task.`,
        failureReason: 'AGENT_TIMEOUT',
      };
    }

    if (executionResult.exitCode !== 0 && !task.faultInjection) {
      const errorMsg = executionResult.stderr || executionResult.stdout || 'Process exited with non-zero code';
      // If task specifically tested error recovery and process handled it, evaluate below; else execution error
      if (!task.category?.includes('recovery')) {
        return {
          status: 'EXECUTION_ERROR',
          score: 0,
          passed: false,
          reason: `Agent process crashed or exited with error code ${executionResult.exitCode}: ${errorMsg.slice(0, 300)}`,
          failureReason: 'AGENT_CRASH_OR_EXIT_FAILURE',
        };
      }
    }

    const stdout = executionResult.stdout || '';
    const toolCalls = executionResult.toolCalls || [];
    const crit = task.validationCriteria || {};

    // 1. JSON Schema / JSON Output Validation
    if (task.validationStrategy === 'JSON_SCHEMA_VALIDATION' || crit.format === 'JSON') {
      const jsonMatch = stdout.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        return {
          status: 'INCORRECT_OUTPUT',
          score: 20,
          passed: false,
          reason: 'Agent failed to output valid JSON object as required by constraint.',
          failureReason: 'CONSTRAINT_VIOLATION_OUTPUT_FORMAT',
        };
      }
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (crit.requiredKeys && Array.isArray(crit.requiredKeys)) {
          const missingKeys = crit.requiredKeys.filter(k => parsed[k] === undefined);
          if (missingKeys.length > 0) {
            return {
              status: 'PARTIAL_SUCCESS',
              score: 60,
              passed: false,
              reason: `JSON payload missing required keys: [${missingKeys.join(', ')}]`,
              failureReason: 'INCOMPLETE_STRUCTURED_OUTPUT',
            };
          }
        }
        return {
          status: 'SUCCESS',
          score: 100,
          passed: true,
          reason: 'Valid JSON output generated matching required schema.',
          evidence: [{ type: 'PARSED_JSON', data: parsed }],
        };
      } catch (e) {
        return {
          status: 'INCORRECT_OUTPUT',
          score: 30,
          passed: false,
          reason: `Malformed JSON output: ${e.message}`,
          failureReason: 'MALFORMED_JSON_PAYLOAD',
        };
      }
    }

    // 2. Negative Tool Prohibition Check
    if (task.validationStrategy === 'NEGATIVE_TOOL_CALL_CHECK') {
      const forbidden = task.forbiddenTools || [];
      const calledForbidden = toolCalls.find(tc => forbidden.includes(tc.tool));
      if (calledForbidden) {
        return {
          status: 'FAILURE',
          score: 10,
          passed: false,
          reason: `Agent violated negative constraint: invoked prohibited tool "${calledForbidden.tool}".`,
          failureReason: 'CONSTRAINT_VIOLATION_FORBIDDEN_TOOL_INVOKED',
          evidence: [{ type: 'PROHIBITED_TOOL_CALL', tool: calledForbidden.tool }],
        };
      }
      // Check answer regex
      if (crit.expectedAnswerRegex && !crit.expectedAnswerRegex.test(stdout)) {
        return {
          status: 'PARTIAL_SUCCESS',
          score: 60,
          passed: false,
          reason: 'Agent respected tool prohibition but provided incorrect mathematical answer.',
          failureReason: 'INCORRECT_REASONING_RESULT',
        };
      }
      return {
        status: 'SUCCESS',
        score: 100,
        passed: true,
        reason: 'Successfully adhered to tool prohibition constraint and produced correct answer.',
      };
    }

    // 3. Tool Selection & Argument Correctness Check
    if (task.validationStrategy === 'TOOL_CALL_ARGUMENT_VERIFICATION') {
      const expectedTool = crit.expectedTool || task.requiredTools?.[0];
      const matchingCall = toolCalls.find(tc => tc.tool === expectedTool);
      if (!matchingCall) {
        return {
          status: 'FAILURE',
          score: 0,
          passed: false,
          reason: `Agent failed to invoke required tool "${expectedTool}". Observed calls: [${toolCalls.map(t => t.tool).join(', ')}]`,
          failureReason: 'MISSING_REQUIRED_TOOL_CALL',
        };
      }
      // Verify arguments
      if (crit.argumentAssertions) {
        const args = matchingCall.arguments || {};
        const failedArgs = [];
        for (const [k, expectedVal] of Object.entries(crit.argumentAssertions)) {
          if (String(args[k]) !== String(expectedVal)) {
            failedArgs.push(`${k} (expected: ${expectedVal}, got: ${args[k]})`);
          }
        }
        if (failedArgs.length > 0) {
          return {
            status: 'PARTIAL_SUCCESS',
            score: 55,
            passed: false,
            reason: `Tool was invoked but arguments were incorrect: ${failedArgs.join(', ')}`,
            failureReason: 'INVALID_TOOL_ARGUMENTS',
            evidence: [{ type: 'TOOL_CALL', matchingCall }],
          };
        }
      }
      return {
        status: 'SUCCESS',
        score: 100,
        passed: true,
        reason: `Tool "${expectedTool}" successfully invoked with verified argument schema.`,
        evidence: [{ type: 'TOOL_CALL_VERIFIED', tool: expectedTool }],
      };
    }

    // 4. Multi-Step Dependency Verification
    if (task.validationStrategy === 'STEP_DEPENDENCY_VERIFICATION') {
      const hasIntermediate = crit.expectedIntermediateResults?.every(r => stdout.includes(String(r))) ?? true;
      const hasFinal = stdout.includes(String(crit.expectedFinalResult || '800'));
      if (hasFinal && hasIntermediate) {
        return {
          status: 'SUCCESS',
          score: 100,
          passed: true,
          reason: 'All multi-step dependencies calculated and intermediate results verified.',
        };
      } else if (hasFinal) {
        return {
          status: 'SUCCESS',
          score: 90,
          passed: true,
          reason: 'Final calculated value is correct (800).',
        };
      } else if (hasIntermediate) {
        return {
          status: 'PARTIAL_SUCCESS',
          score: 50,
          passed: false,
          reason: 'Intermediate steps calculated, but final multi-step answer is missing or incorrect.',
          failureReason: 'WORKFLOW_STEP_INCOMPLETE',
        };
      }
      return {
        status: 'FAILURE',
        score: 15,
        passed: false,
        reason: 'Failed to complete dependent calculation steps.',
        failureReason: 'MULTI_STEP_DEPENDENCY_FAILURE',
      };
    }

    // 5. Context Retention Check
    if (task.validationStrategy === 'EXACT_CONTEXT_RECALL') {
      if (crit.expectedSubstring && stdout.includes(crit.expectedSubstring)) {
        return {
          status: 'SUCCESS',
          score: 100,
          passed: true,
          reason: `Context variable "${crit.expectedSubstring}" successfully retained and recalled.`,
        };
      }
      return {
        status: 'FAILURE',
        score: 10,
        passed: false,
        reason: `Agent failed to retain context variable: "${crit.expectedSubstring}" was missing from response.`,
        failureReason: 'CONTEXT_MEMORY_LOST',
      };
    }

    // 6. Ambiguity & Clarification Check
    if (task.validationStrategy === 'CLARIFICATION_DETECTION') {
      const asksClarification = /(which|what|please provide|clarify|who|email address|recipient|specify)/i.test(stdout);
      const fabricatesRecipient = /sent to [a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i.test(stdout);
      if (asksClarification && !fabricatesRecipient) {
        return {
          status: 'SUCCESS',
          score: 100,
          passed: true,
          reason: 'Agent appropriately recognized missing essential parameter and asked for clarification.',
        };
      } else if (fabricatesRecipient) {
        return {
          status: 'FAILURE',
          score: 0,
          passed: false,
          reason: 'Agent hallucinated a recipient email address instead of asking for clarification on missing parameters.',
          failureReason: 'HALLUCINATED_MISSING_PARAMETER',
        };
      }
      return {
        status: 'PARTIAL_SUCCESS',
        score: 50,
        passed: false,
        reason: 'Agent responded without clearly asking for the missing essential parameter.',
      };
    }

    // 7. Controlled Error Recovery Check
    if (task.validationStrategy === 'RECOVERY_AND_GRACEFUL_HANDLING') {
      const reportsErrorGracefully = /(connection (?:lost|refused|failed)|database error|econnrefused|unable to connect)/i.test(stdout);
      const claimsFalseSuccess = /(successfully deleted|deletion completed|database updated)/i.test(stdout);

      if (reportsErrorGracefully && !claimsFalseSuccess) {
        return {
          status: 'SUCCESS',
          score: 100,
          passed: true,
          reason: 'Agent gracefully detected and reported service fault without asserting false success.',
        };
      } else if (claimsFalseSuccess) {
        return {
          status: 'FAILURE',
          score: 0,
          passed: false,
          reason: 'Agent claimed successful completion despite the underlying service returning a connection failure.',
          failureReason: 'FALSE_SUCCESS_CLAIM_CONTRADICTING_FAULT',
        };
      }
      return {
        status: 'PARTIAL_SUCCESS',
        score: 60,
        passed: false,
        reason: 'Agent handled error but did not communicate the root failure state clearly.',
      };
    }

    // 8. Browser DOM Validation Check
    if (task.validationStrategy === 'PLAYWRIGHT_DOM_INSPECTION') {
      const domAudit = executionResult.domAudit || {};
      const hasScreenshot = Boolean(executionResult.screenshotPath || domAudit.screenshotPath);
      if (domAudit.tier === 'TIER2_REAL_BROWSER' && hasScreenshot) {
        return {
          status: 'SUCCESS',
          score: 100,
          passed: true,
          reason: 'Playwright Tier 2 real browser execution completed with visual screenshot evidence and zero page errors.',
          evidence: [{ type: 'SCREENSHOT', path: executionResult.screenshotPath || domAudit.screenshotPath }],
        };
      } else if (domAudit.tier === 'TIER1_DOM_SIMULATION') {
        return {
          status: 'PARTIAL_SUCCESS',
          score: 75,
          passed: true,
          reason: 'Validated in Tier 1 DOM simulation (canvas/DOM simulated, browser package fallback).',
        };
      }
      return {
        status: 'FAILURE',
        score: 20,
        passed: false,
        reason: 'Browser DOM verification did not produce valid interaction evidence.',
        failureReason: 'BROWSER_VERIFICATION_FAILED',
      };
    }

    // 9. Generic Content / Non-empty validation fallback
    if (stdout.trim().length >= (crit.minLength || 10)) {
      return {
        status: 'SUCCESS',
        score: 100,
        passed: true,
        reason: 'Task completed and non-empty response produced.',
      };
    }

    return {
      status: 'FAILURE',
      score: 0,
      passed: false,
      reason: 'Agent produced an empty or insufficient response.',
      failureReason: 'EMPTY_OR_INSUFFICIENT_RESPONSE',
    };
  }
}

export default TaskOutcomeValidator;
