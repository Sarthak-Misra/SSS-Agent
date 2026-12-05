import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  ProjectDiscoveryService,
  RuntimeResolver,
  EnvironmentManager,
  ExecutionPlanGenerator,
  ReadinessChecker,
  CompatibilityClassifier,
} from '../services/sandbox/index.js';
import { GenericProcessAdapter } from '../adapters/genericProcessAdapter.js';
import { Evaluator } from '../utils/evaluator.js';

console.log('═══════════════════════════════════════════════════════════════');
console.log('  STAGE 3: EVIDENCE-BASED COMPATIBILITY AUDIT (20 ARCHETYPES)  ');
console.log('═══════════════════════════════════════════════════════════════\n');

/**
 * Runs a full lifecycle audit against a target workspace directory.
 */
async function auditLifecycle({
  testId,
  name,
  setupDir,
  scenario = { id: 'SCN-AUDIT', title: 'Audit Task', user_input: 'Hello agent, report status.' },
  extraEnv = {},
  serviceContext = {},
  timeoutMs = 12000,
}) {
  const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), `audit_${testId}_`));
  const record = {
    id: testId,
    name,
    discovery: null,
    runtime: null,
    environmentPrep: null,
    plan: null,
    processResult: null,
    evaluation: null,
    status: 'PENDING',
    evidence: [],
    limitations: [],
    logs: [],
    exitCode: null,
  };

  try {
    // 1. Setup repository files
    setupDir(targetDir);

    // 2. Project Discovery
    const discovery = await ProjectDiscoveryService.discoverProjects(targetDir);
    record.discovery = {
      isMonorepo: discovery.isMonorepo,
      totalProjects: discovery.totalDiscoveredProjects,
      primaryRelativePath: discovery.primaryProject?.relativePath,
      primaryEcosystem: discovery.primaryProject?.ecosystem,
      entrypointCandidates: discovery.primaryProject?.entrypointCandidates || [],
    };

    // 3. Runtime Resolution
    let runtime = null;
    try {
      runtime = await RuntimeResolver.resolve(discovery.primaryProject?.ecosystem || 'node', {
        projectDir: discovery.primaryProject?.directory || targetDir,
      });
      record.runtime = {
        ecosystem: runtime.ecosystem,
        version: runtime.version,
        binPath: runtime.binPath,
        requiredConstraint: runtime.requiredConstraint || null,
      };
    } catch (rErr) {
      record.runtime = { error: rErr.message };
      record.limitations.push(`Runtime resolution note: ${rErr.message}`);
    }

    // 4. Environment Preparation
    let prepRes = null;
    if (discovery.primaryProject && runtime && !runtime.error) {
      try {
        prepRes = await EnvironmentManager.prepareProject(discovery.primaryProject, {
          timeoutMs: 30000,
          logger: () => {},
        });
        record.environmentPrep = {
          status: prepRes.status,
          packageManager: prepRes.packageManager,
          lockfile: prepRes.lockfile,
          limitations: prepRes.limitations || [],
          error: prepRes.error,
        };
      } catch (pErr) {
        prepRes = { status: 'DEPENDENCY_INSTALLATION_FAILED', error: pErr.message };
        record.environmentPrep = prepRes;
        record.limitations.push(`Environment preparation error: ${pErr.message}`);
      }
    }

    // 5. Execution Plan Generation
    let plan = null;
    if (runtime && !runtime.error) {
      try {
        plan = await ExecutionPlanGenerator.generatePlan({
          workspaceDir: targetDir,
          discovery,
          runtime,
          extraEnv,
        });
        record.plan = {
          command: plan.command,
          args: plan.args,
          workingDirectory: path.relative(targetDir, plan.workingDirectory) || '.',
          framework: plan.framework,
          communicationMode: plan.communicationMode,
          readinessStrategy: plan.readinessStrategy,
          port: plan.port,
          isGeneratedHarness: plan.isGeneratedHarness || false,
          isRunnable: plan.isRunnable !== false,
          unrunnableReason: plan.unrunnableReason || null,
          environmentLimitations: plan.environmentLimitations || [],
        };
      } catch (plErr) {
        record.plan = { error: plErr.message };
        record.limitations.push(`Execution plan generation note: ${plErr.message}`);
      }
    }

    // 6. Process Startup & Real Scenario Execution
    let procResult = null;
    if (plan && !plan.error && plan.isRunnable !== false && (plan.args.length > 0 || plan.command)) {
      const adapter = new GenericProcessAdapter({
        workspaceDir: targetDir,
        env: extraEnv,
      });

      await adapter.prepare({
        workspaceDir: targetDir,
        manifest: discovery.primaryProject || {},
        env: extraEnv,
      });

      procResult = await adapter.start({
        testRunId: `run_${testId}`,
        scenario,
        timeoutMs,
        isGitHubAgent: true,
      });

      record.exitCode = procResult.exitCode;
      record.processResult = {
        exitCode: procResult.exitCode,
        timedOut: procResult.timedOut,
        stdoutSnippet: (procResult.stdout || '').slice(0, 300),
        stderrSnippet: (procResult.stderr || '').slice(0, 300),
        durationMs: procResult.durationMs,
        mockedCanvas: procResult.mockedCanvas || false,
        canvasInvocations: procResult.canvasInvocations || [],
        executionTier: procResult.executionTier || 'PROCESS_EXECUTION',
      };

      // 7. Evaluator Evaluation
      const evalRes = Evaluator.evaluate({
        scenario,
        stdout: procResult.stdout,
        stderr: procResult.stderr,
        exitCode: procResult.exitCode,
        timedOut: procResult.timedOut,
      });

      record.evaluation = {
        passed: evalRes.passed,
        status: evalRes.status,
        failureReason: evalRes.failureReason,
        failureCategory: evalRes.failureCategory,
      };
    }

    // 8. Evidence-Based Classification
    const classification = CompatibilityClassifier.classify({
      discovery,
      runtime: record.runtime,
      environmentPrep: record.environmentPrep,
      plan: record.plan,
      processResult: procResult,
      evaluation: record.evaluation,
      serviceContext,
    });

    record.status = classification.status;
    record.classificationReason = classification.reason;
    record.evidence = classification.evidence;
    record.limitations = Array.from(new Set([...record.limitations, ...(classification.limitations || [])]));

  } catch (fatalErr) {
    record.status = 'FAILED_DUE_TO_SSS_INFRASTRUCTURE';
    record.limitations.push(`Fatal audit error: ${fatalErr.message}`);
  } finally {
    // 9. Cleanup
    try {
      fs.rmSync(targetDir, { recursive: true, force: true });
    } catch { /* ignore */ }
  }

  return record;
}

export { auditLifecycle };
