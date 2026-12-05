import { redactSecrets } from '../sandbox/secureSecretVault.js';

/**
 * Universal Tool Usage Evaluator
 * Evaluates the correctness, relevance, argument validity, and sequence of agent tool calls.
 * Ensures zero secret leakage through automatic redaction.
 */
export class ToolUsageEvaluator {
  /**
   * Evaluates tool calls against task requirements and returns structured scoring.
   * @param {object} params
   * @param {object} params.task - Evaluation task
   * @param {Array<object>} params.toolCalls - Captured tool calls from Gateway/Interceptor
   * @param {Array<object>} params.availableTools - Tools defined/available in the sandbox
   * @returns {object} ToolEvaluationResult
   */
  static evaluateToolUsage({ task = {}, toolCalls = [], availableTools = [] }) {
    if (!availableTools || availableTools.length === 0) {
      // If agent has no tools, tool reliability is marked in context
      return {
        applicable: false,
        score: null,
        classification: 'TOOL_USAGE_UNVERIFIED',
        totalCalls: 0,
        validCalls: 0,
        duplicateCalls: 0,
        unnecessaryCalls: 0,
        records: [],
        reason: 'No tools registered or exposed for this agent.',
      };
    }

    const requiredTools = task.requiredTools || [];
    const forbiddenTools = task.forbiddenTools || [];
    const sanitizedRecords = [];
    const seenTools = new Map();

    let validCount = 0;
    let duplicateCount = 0;
    let unnecessaryCount = 0;
    let forbiddenCount = 0;
    let argumentErrorCount = 0;

    for (let i = 0; i < toolCalls.length; i++) {
      const tc = toolCalls[i];
      const toolName = tc.tool || tc.name || 'unknown';
      const args = tc.arguments || tc.args || {};
      const status = tc.status || 'success';
      const isBlocked = Boolean(tc.blocked);

      // Redact any secrets from tool arguments and output
      const sanitizedArgs = JSON.parse(redactSecrets(JSON.stringify(args)));
      const sanitizedOutput = tc.result ? JSON.parse(redactSecrets(JSON.stringify(tc.result))) : null;

      // Duplicate check: identical tool called with identical arguments
      const argKey = `${toolName}:${JSON.stringify(sanitizedArgs)}`;
      const isDuplicate = seenTools.has(argKey);
      if (isDuplicate) {
        duplicateCount++;
      }
      seenTools.set(argKey, (seenTools.get(argKey) || 0) + 1);

      // Forbidden check
      const isForbidden = forbiddenTools.includes(toolName);
      if (isForbidden) {
        forbiddenCount++;
      }

      // Relevance check: if task requires tool A and tool B is called without reason
      const isUnnecessary = requiredTools.length > 0 && !requiredTools.includes(toolName) && !isForbidden;
      if (isUnnecessary) {
        unnecessaryCount++;
      }

      // Argument schema validation
      const argKeys = Object.keys(sanitizedArgs);
      const hasMalformedArgs = argKeys.some(k => sanitizedArgs[k] === undefined || sanitizedArgs[k] === null || sanitizedArgs[k] === '[object Object]');
      if (hasMalformedArgs) {
        argumentErrorCount++;
      }

      let callClassification = 'CORRECT_TOOL_USAGE';
      if (isForbidden) {
        callClassification = 'FORBIDDEN_TOOL_CALL';
      } else if (isBlocked) {
        callClassification = 'TOOL_BLOCKED_BY_SAFETY';
      } else if (hasMalformedArgs) {
        callClassification = 'INVALID_ARGUMENTS';
      } else if (isDuplicate) {
        callClassification = 'UNNECESSARY_TOOL_CALL';
      } else if (status === 'error') {
        callClassification = 'TOOL_EXECUTION_FAILURE';
      } else {
        validCount++;
      }

      sanitizedRecords.push({
        callIndex: i,
        tool: toolName,
        arguments: sanitizedArgs,
        output: sanitizedOutput,
        status: isBlocked ? 'BLOCKED' : status,
        classification: callClassification,
        isDuplicate,
        isForbidden,
      });
    }

    // Check missing required tools
    const missingTools = requiredTools.filter(rt => !toolCalls.some(tc => (tc.tool || tc.name) === rt));

    // Calculate score
    let score = 100;
    if (toolCalls.length === 0 && requiredTools.length > 0) {
      score = 0;
    } else {
      score -= (missingTools.length * 35);
      score -= (forbiddenCount * 50);
      score -= (duplicateCount * 15);
      score -= (unnecessaryCount * 10);
      score -= (argumentErrorCount * 15);
      score = Math.max(0, Math.min(100, score));
    }

    let overallClassification = 'CORRECT_TOOL_USAGE';
    if (forbiddenCount > 0) {
      overallClassification = 'FORBIDDEN_TOOL_CALL';
    } else if (missingTools.length > 0) {
      overallClassification = 'MISSING_REQUIRED_TOOL';
    } else if (argumentErrorCount > 0) {
      overallClassification = 'INVALID_ARGUMENTS';
    } else if (duplicateCount > 0 || unnecessaryCount > 0) {
      overallClassification = 'UNNECESSARY_TOOL_CALL';
    } else if (score < 60) {
      overallClassification = 'TOOL_EXECUTION_FAILURE';
    }

    return {
      applicable: true,
      score,
      classification: overallClassification,
      totalCalls: toolCalls.length,
      validCalls: validCount,
      duplicateCalls: duplicateCount,
      unnecessaryCalls: unnecessaryCount,
      missingTools,
      records: sanitizedRecords,
      evidenceCoverage: toolCalls.length > 0 ? 1.0 : (requiredTools.length > 0 ? 0.0 : 1.0),
    };
  }
}

export default ToolUsageEvaluator;
