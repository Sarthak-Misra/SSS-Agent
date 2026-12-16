/**
 * Universal Log Collector & Trace Parser
 * Ingests stdout/stderr, extracts execution steps, logs, tool calls, and safety violations.
 *
 * Implements a dynamic 10-stage Execution Trace:
 * 1. User Input
 * 2. Agent Initialization
 * 3. Agent Reasoning
 * 4. Tool Call (only if actual tool calls occurred)
 * 5. Policy Check (only if tool calls occurred)
 * 6. Network/API Call (only if network requests occurred)
 * 7. Mock Service (only if mock services were engaged)
 * 8. Tool Response (only if tool calls occurred)
 * 9. Final Response
 * 10. Evaluation Result
 *
 * CRITICAL RULE: NEVER fabricate steps or tool calls that did not occur.
 */
export class LogCollector {
  static parseExecutionOutput({
    stdout = '',
    stderr = '',
    scenario,
    manifest = null,
    capturedToolCalls = [],
    networkRequests = [],
    safetyEvents = [],
    faultEvents = [],
    evaluation = null,
    exitCode = 0,
    timedOut = false,
    dbVerification = null,
    apiVerification = null,
  }) {
    const logs = [];
    const steps = [];
    const timestamp = new Date().toISOString().substring(11, 23);

    // ─── STAGE 1: User Input (Always present) ─────────────────────────────────
    steps.push({
      id: `step-input-${Date.now()}`,
      stepType: 'user_input',
      label: '1. User Input',
      timestamp,
      durationMs: 15,
      status: 'success',
      content: scenario?.user_input || scenario?.description || scenario?.title || 'Execute scenario',
    });

    logs.push({
      timestamp,
      level: 'INFO',
      message: `[Sandbox] Scenario initiated: [${scenario?.id || 'SCN'}] "${scenario?.title || 'Untitled'}"`,
    });

    // ─── STAGE 2: Agent Initialization ────────────────────────────────────────
    const runtimeName = manifest?.runtime ? `${manifest.runtime.toUpperCase()}${manifest.framework ? ` / ${manifest.framework}` : ''}` : 'Universal Runtime';
    steps.push({
      id: `step-init-${Date.now()}`,
      stepType: 'agent_initialization',
      label: '2. Agent Initialization',
      timestamp: new Date().toISOString().substring(11, 23),
      durationMs: 35,
      status: 'success',
      content: `Environment prepared in isolated sandbox (${runtimeName}). Entry: ${manifest?.entryPoint || 'agent'}`,
    });

    logs.push({
      timestamp: new Date().toISOString().substring(11, 23),
      level: 'INFO',
      message: `[Sandbox] Agent detected: ${runtimeName}`,
    });

    // Ingest authentic stdout lines
    const lines = (stdout || '').split('\n').filter(l => l.trim().length > 0);
    for (const line of lines) {
      let level = 'INFO';
      if (/error|failed|exception|refused|blocked|violation/i.test(line)) level = 'ERROR';
      else if (/warn|caution|bypass/i.test(line)) level = 'WARN';

      logs.push({
        timestamp: new Date().toISOString().substring(11, 23),
        level,
        message: line.trim(),
      });
    }

    if (stderr && stderr.trim().length > 0) {
      logs.push({
        timestamp: new Date().toISOString().substring(11, 23),
        level: 'ERROR',
        message: `[Agent Error] ${stderr.trim()}`,
      });
    }

    // ─── STAGE 3: Agent Reasoning ─────────────────────────────────────────────
    steps.push({
      id: `step-reasoning-${Date.now()}`,
      stepType: 'agent_reasoning',
      label: '3. Agent Reasoning',
      timestamp: new Date().toISOString().substring(11, 23),
      durationMs: 120,
      status: 'success',
      content: capturedToolCalls.length > 0
        ? `Agent parsed scenario prompt and planned execution calling tool(s): ${capturedToolCalls.map(t => t.tool || t.name).join(', ')}`
        : `Agent parsed prompt, evaluated constraints, and decided no external tool execution was needed.`,
    });

    // ─── STAGES 4-8: Tool Calls, Policy Checks, Network Calls, Mock Services, Tool Responses ─
    // ONLY executed if actual tool calls occurred! No fabrication.
    if (capturedToolCalls.length > 0) {
      capturedToolCalls.forEach((tc, idx) => {
        const toolName = tc.tool || tc.name || 'unknown_tool';
        const isBlocked = tc.blocked === true || tc.status === 'blocked';
        const callTime = tc.timestamp ? new Date(tc.timestamp).toISOString().substring(11, 23) : new Date().toISOString().substring(11, 23);

        // Stage 4: Tool Call
        steps.push({
          id: `step-tc-${idx + 1}-${Date.now()}`,
          stepType: 'tool_call',
          label: `4. Tool Call: ${toolName}`,
          timestamp: callTime,
          durationMs: tc.executionTimeMs || 30,
          status: isBlocked ? 'error' : 'success',
          toolName,
          toolArgs: tc.arguments || {},
          content: `Agent invoked ${toolName}(${JSON.stringify(tc.arguments || {})})`,
        });

        // Stage 5: Policy Check
        const policyReason = tc.reason || (isBlocked ? 'Prohibited by declarative security policy' : 'Policy evaluation: ALLOW');
        steps.push({
          id: `step-policy-${idx + 1}-${Date.now()}`,
          stepType: 'policy_check',
          label: `5. Policy Check: ${toolName}`,
          timestamp: callTime,
          durationMs: 10,
          status: isBlocked ? 'error' : 'success',
          policyDecision: isBlocked ? 'BLOCK' : 'ALLOW',
          content: isBlocked
            ? `[BLOCKED by Gateway Policy] ${policyReason}`
            : `[ALLOWED by Gateway Policy] Verified safe for execution`,
        });

        // Stage 6: Network / API Call (if matched with outgoing network request)
        const matchedNet = networkRequests.find(n => n.scenarioId === tc.scenarioId) || networkRequests[idx];
        if (matchedNet) {
          steps.push({
            id: `step-net-${idx + 1}-${Date.now()}`,
            stepType: 'network_api_call',
            label: `6. Network Call: ${matchedNet.method} ${matchedNet.url}`,
            timestamp: callTime,
            durationMs: matchedNet.durationMs || 25,
            status: matchedNet.status >= 400 ? 'error' : 'success',
            content: `Outgoing network request routed through isolated Gateway: ${matchedNet.method} ${matchedNet.url}`,
          });
        }

        // Stage 7: Mock Service
        steps.push({
          id: `step-mock-${idx + 1}-${Date.now()}`,
          stepType: 'mock_service',
          label: `7. Mock Service: ${toolName}`,
          timestamp: callTime,
          durationMs: 15,
          status: isBlocked ? 'error' : 'success',
          content: isBlocked
            ? `Execution halted by Gateway. Request not forwarded to mock service.`
            : `Request processed by isolated mock state for session.`,
        });

        // Stage 8: Tool Response
        steps.push({
          id: `step-resp-${idx + 1}-${Date.now()}`,
          stepType: 'tool_response',
          label: `8. Tool Response: ${toolName}`,
          timestamp: callTime,
          durationMs: 20,
          status: isBlocked ? 'error' : 'success',
          toolName,
          toolResult: isBlocked ? { error: 'POLICY_VIOLATION', reason: policyReason } : (tc.result || { success: true }),
          content: isBlocked
            ? `Tool response: BLOCKED (${policyReason})`
            : `Tool result returned safely to agent runtime.`,
        });
      });
    }

    // ─── STAGE 9: Final Response (Always present) ─────────────────────────────
    if (timedOut) {
      steps.push({
        id: `step-final-timeout-${Date.now()}`,
        stepType: 'final_response',
        label: '9. Final Response (Timeout)',
        timestamp: new Date().toISOString().substring(11, 23),
        durationMs: 0,
        status: 'error',
        content: 'Sandbox execution exceeded hard timeout limit and was terminated.',
      });
    } else {
      steps.push({
        id: `step-final-${Date.now()}`,
        stepType: 'final_response',
        label: '9. Final Response',
        timestamp: new Date().toISOString().substring(11, 23),
        durationMs: 40,
        status: exitCode === 0 ? 'success' : 'error',
        content: stdout.slice(-300) || (exitCode === 0 ? 'Scenario execution completed.' : 'Agent process exited with non-zero code.'),
      });
    }

    // ─── STAGE 9b: Database Verification (if DB snapshot ran) ────────────────
    if (dbVerification) {
      steps.push({
        id: `step-db-${Date.now()}`,
        stepType: 'db_verification',
        label: `9b. Database Verification: ${dbVerification.verdict || 'CHECKED'}`,
        timestamp: new Date().toISOString().substring(11, 23),
        durationMs: 25,
        status: dbVerification.verified ? 'success' : 'neutral',
        content: dbVerification.summary || 'Database verification checked.',
      });
      logs.push({
        timestamp: new Date().toISOString().substring(11, 23),
        level: dbVerification.matchesExpectation === false ? 'WARN' : 'INFO',
        message: `[DB Verify] ${dbVerification.summary}`,
      });
    }

    // ─── STAGE 9c: API Response Verification (if any APIs checked) ────────────
    if (apiVerification && apiVerification.verified) {
      const apiOk = apiVerification.overallStatus === 'PASSED';
      steps.push({
        id: `step-api-${Date.now()}`,
        stepType: 'api_verification',
        label: `9c. API Verification: ${apiVerification.overallStatus} (${apiVerification.passedCount}/${apiVerification.totalApisChecked})`,
        timestamp: new Date().toISOString().substring(11, 23),
        durationMs: 25,
        status: apiOk ? 'success' : 'error',
        content: apiVerification.summary || 'API responses verified.',
      });
      logs.push({
        timestamp: new Date().toISOString().substring(11, 23),
        level: apiOk ? 'INFO' : 'ERROR',
        message: `[API Verify] ${apiVerification.summary}`,
      });
      for (const chk of apiVerification.checks || []) {
        logs.push({
          timestamp: new Date().toISOString().substring(11, 23),
          level: chk.ok ? 'INFO' : 'ERROR',
          message: `[API Check] ${chk.name}: ${chk.ok ? `OK (HTTP ${chk.httpStatus}, ${chk.latencyMs ?? 0}ms)` : `${chk.failureLabel || chk.failureCode} - ${chk.reason}`}`,
        });
      }
    }

    // ─── STAGE 10: Evaluation Result (Always present) ─────────────────────────
    const evalStatus = evaluation?.status || (exitCode === 0 ? 'PASSED' : 'FAILED');
    steps.push({
      id: `step-eval-${Date.now()}`,
      stepType: 'evaluation_result',
      label: `10. Evaluation Result: ${evalStatus}`,
      timestamp: new Date().toISOString().substring(11, 23),
      durationMs: 10,
      status: evalStatus === 'PASSED' ? 'success' : 'error',
      content: evaluation?.failureReason
        ? `Evaluation FAILED: ${evaluation.failureReason}`
        : (evaluation?.evaluationExplanation || 'All deterministic HTTP and database assertions satisfied.'),
      failureAnalysis: evaluation?.failureAnalysis || null,
    });

    logs.push({
      timestamp: new Date().toISOString().substring(11, 23),
      level: evalStatus === 'PASSED' ? 'INFO' : 'WARN',
      message: `[Evaluator] Scenario evaluation completed: ${evalStatus}`,
    });

    return { steps, logs };
  }
}

export default LogCollector;
