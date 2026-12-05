/**
 * Evidence-Based Compatibility Classification Engine
 * Evaluates the complete execution lifecycle and assigns an honest, evidence-backed
 * status without inflating success counts.
 */
export class CompatibilityClassifier {
  static STATUSES = {
    FULLY_VALIDATED: 'FULLY_VALIDATED',
    EXECUTED_WITH_LIMITATIONS: 'EXECUTED_WITH_LIMITATIONS',
    MOCKED_EXECUTION: 'MOCKED_EXECUTION',
    DETECTED_NOT_EXECUTED: 'DETECTED_NOT_EXECUTED',
    ENVIRONMENT_FAILURE: 'ENVIRONMENT_FAILURE',
    RUNTIME_INCOMPATIBLE: 'RUNTIME_INCOMPATIBLE',
    STARTUP_FAILURE: 'STARTUP_FAILURE',
    REPOSITORY_REQUIREMENTS_UNAVAILABLE: 'REPOSITORY_REQUIREMENTS_UNAVAILABLE',
    UNSUPPORTED_EXECUTION_MODE: 'UNSUPPORTED_EXECUTION_MODE',
  };

  /**
   * Classifies the repository execution based on concrete pipeline evidence.
   */
  static classify({
    discovery = {},
    runtime = {},
    environmentPrep = {},
    plan = {},
    processResult = null,
    evaluation = {},
    serviceContext = {},
  }) {
    const evidence = [];
    const limitations = [];

    // 1. Runtime Incompatibility check
    if (runtime?.error && runtime.error.includes('RUNTIME_INCOMPATIBLE')) {
      return {
        status: this.STATUSES.RUNTIME_INCOMPATIBLE,
        reason: runtime.error,
        evidence: [runtime.error],
        limitations: ['Target repository requires a runtime version unavailable on this host.'],
      };
    }

    if (runtime?.error) {
      return {
        status: this.STATUSES.ENVIRONMENT_FAILURE,
        reason: `Runtime resolution failed: ${runtime.error}`,
        evidence: [runtime.error],
        limitations: ['No compatible runtime found.'],
      };
    }

    // 2. Repository Requirements Unavailable
    if (serviceContext?.missingServices && serviceContext.missingServices.length > 0) {
      return {
        status: this.STATUSES.REPOSITORY_REQUIREMENTS_UNAVAILABLE,
        reason: `Required services unavailable: [${serviceContext.missingServices.join(', ')}]`,
        evidence: [`Missing services: ${serviceContext.missingServices.join(', ')}`],
        limitations: serviceContext.missingServices.map(s => `External service '${s}' could not be provisioned.`),
      };
    }

    // 3. Environment Preparation Failure
    if (environmentPrep?.status === 'DEPENDENCY_INSTALLATION_FAILED') {
      return {
        status: this.STATUSES.ENVIRONMENT_FAILURE,
        reason: `Dependency installation failed: ${environmentPrep.error || 'package manager error'}`,
        evidence: [environmentPrep.error || 'Failed to install manifest packages'],
        limitations: ['Repository dependencies could not be resolved from package registry.'],
      };
    }

    // 4. Detected but Not Executed (e.g. unrunnable library or no plan)
    if (plan?.isRunnable === false || !processResult) {
      const reason = plan?.unrunnableReason || 'Application was detected but no runnable entrypoint could be executed.';
      return {
        status: this.STATUSES.DETECTED_NOT_EXECUTED,
        reason,
        evidence: [reason],
        limitations: ['Repository does not expose a standalone executable or runnable service.'],
      };
    }

    // 5. Startup Failure (process crashed or non-zero exit with no response)
    const combinedOutput = `${processResult.stdout || ''}\n${processResult.stderr || ''}`;
    const hasAgentResponse = combinedOutput.includes('[Agent Response]') ||
                             combinedOutput.includes('[Agent Output]') ||
                             combinedOutput.includes('FastAPI received') ||
                             combinedOutput.includes('Flask received') ||
                             combinedOutput.includes('Express handled') ||
                             combinedOutput.includes('Next.js API route reply');

    if (processResult.exitCode !== 0 && !hasAgentResponse) {
      const failureSnippet = (processResult.stderr || processResult.stdout || 'Process terminated with non-zero code').slice(0, 300);
      return {
        status: this.STATUSES.STARTUP_FAILURE,
        reason: `Process crashed during initialization (exit code ${processResult.exitCode})`,
        evidence: [failureSnippet],
        limitations: ['Application failed to initialize or crashed during boot.'],
      };
    }

    // 6. Mocked Execution
    // Check if mocked services, mocked database, or mocked canvas were used
    const hasMockCanvas = Boolean(processResult.mockedCanvas);
    const hasMockServices = serviceContext?.mockServicesUsed && serviceContext.mockServicesUsed.length > 0;
    const isVirtualDb = serviceContext?.isVirtualDatabase === true;

    if (hasMockCanvas) {
      evidence.push(`Canvas 2D API was mocked: [${(processResult.canvasInvocations || []).join(', ')}]`);
      limitations.push('Graphical rendering was simulated via Tier 1 DOM shim; real pixels were not generated.');
      return {
        status: this.STATUSES.MOCKED_EXECUTION,
        reason: 'Executed using simulated graphical canvas APIs without real browser rendering.',
        evidence,
        limitations,
      };
    }

    if (hasMockServices || isVirtualDb) {
      const mockNames = serviceContext?.mockServicesUsed?.join(', ') || 'virtual database';
      evidence.push(`Mocked external services utilized: ${mockNames}`);
      limitations.push(`External service integration was simulated (${mockNames}). Real backend integration was not tested.`);
      return {
        status: this.STATUSES.MOCKED_EXECUTION,
        reason: `Execution succeeded against simulated services (${mockNames}).`,
        evidence,
        limitations,
      };
    }

    // 7. Executed With Limitations
    // E.g. Generated harness for library, Tier 1 DOM simulation, missing lockfile tool, or Next.js dependency limitation
    if (plan.isGeneratedHarness) {
      evidence.push(`Executed via isolated synthesized harness targeting: ${plan.harnessTarget || plan.entrypoint}`);
      limitations.push('Repository is a library; execution was achieved via a synthesized test harness rather than native application lifecycle.');
      return {
        status: this.STATUSES.EXECUTED_WITH_LIMITATIONS,
        reason: 'Executed via generated harness for library repository.',
        evidence,
        limitations,
      };
    }

    if (plan.executionTier === 'TIER1_DOM_SIMULATION' || processResult.executionTier === 'TIER1_DOM_SIMULATION') {
      evidence.push('DOM APIs (document, window, event listeners) were simulated via Tier 1 Node.js globals shim.');
      limitations.push('Browser execution tier was limited to Tier 1 DOM simulation. Real browser rendering was not performed.');
      return {
        status: this.STATUSES.EXECUTED_WITH_LIMITATIONS,
        reason: 'Client application executed using lightweight Tier 1 DOM simulation.',
        evidence,
        limitations,
      };
    }

    if (plan.environmentLimitations && plan.environmentLimitations.length > 0) {
      evidence.push(...plan.environmentLimitations);
      limitations.push(...plan.environmentLimitations);
      return {
        status: this.STATUSES.EXECUTED_WITH_LIMITATIONS,
        reason: `Executed with environment limitations: ${plan.environmentLimitations[0]}`,
        evidence,
        limitations,
      };
    }

    if (environmentPrep?.limitations && environmentPrep.limitations.length > 0) {
      evidence.push(...environmentPrep.limitations);
      limitations.push(...environmentPrep.limitations);
      return {
        status: this.STATUSES.EXECUTED_WITH_LIMITATIONS,
        reason: `Executed with package manager limitations: ${environmentPrep.limitations[0]}`,
        evidence,
        limitations,
      };
    }

    // 8. Fully Validated
    // Process launched natively, exited 0 or handled HTTP requests, real agent response received, no mocks
    if (processResult.exitCode === 0 && hasAgentResponse) {
      evidence.push(`Application launched natively with ${runtime.ecosystem} (${runtime.version}).`);
      evidence.push(`Verified agent communication via ${plan.communicationMode || 'native protocol'}.`);
      evidence.push(`Agent output confirmed: "${processResult.stdout.slice(0, 150).replace(/\r?\n/g, ' ')}..."`);
      return {
        status: this.STATUSES.FULLY_VALIDATED,
        reason: 'Application launched, initialized dependencies natively, and successfully processed agent communication.',
        evidence,
        limitations: [],
      };
    }

    // Fallback if exit code 0 but no clear agent response
    return {
      status: this.STATUSES.EXECUTED_WITH_LIMITATIONS,
      reason: 'Process exited cleanly (code 0) but no verifiable agent communication response was detected.',
      evidence: ['Process completed with exitCode 0 without explicit agent response markers.'],
      limitations: ['Agent protocol communication could not be fully verified.'],
    };
  }
}

export default CompatibilityClassifier;
