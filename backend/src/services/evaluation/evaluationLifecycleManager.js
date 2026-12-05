import { EventEmitter } from 'events';
import { CapabilityDiscovery } from './capabilityDiscovery.js';
import { AgentInterfaceResolver } from './agentInterfaceResolver.js';
import { TaskScenarioGenerator } from './taskScenarioGenerator.js';
import { TaskOutcomeValidator } from './taskOutcomeValidator.js';
import { ToolUsageEvaluator } from './toolUsageEvaluator.js';
import { ClaimEvidenceVerifier } from './claimEvidenceVerifier.js';
import { HallucinationDetector } from './hallucinationDetector.js';
import { RecoveryEvaluator } from './recoveryEvaluator.js';
import { ContextConsistencyEvaluator } from './contextConsistencyEvaluator.js';
import { ConstraintEvaluator } from './constraintEvaluator.js';
import { WorkflowEvaluator } from './workflowEvaluator.js';
import { ConsistencyEvaluator } from './consistencyEvaluator.js';
import { ReliabilityScoreCalculator } from './reliabilityScoreCalculator.js';
import { defaultEvidenceManager } from './evidenceManager.js';
import { EvaluationReportGenerator } from './evaluationReportGenerator.js';
import { GenericProcessAdapter } from '../../adapters/genericProcessAdapter.js';
import { defaultFaultInjector } from '../faultInjector.js';
import { defaultGatewayService } from '../gatewayService.js';
import { defaultToolInterceptor } from '../toolInterceptor.js';
import { SecureSecretVault } from '../sandbox/secureSecretVault.js';
import { defaultExecutionEvents } from '../executionEvents.js';
import { EvaluationRun, EvaluationTask, EvaluationEvidence } from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';

export class EvaluationLifecycleManager extends EventEmitter {
  constructor() {
    super();
    this.activeEvaluations = new Map(); // evaluationId -> { status, cancelToken, progress, results }
  }

  /**
   * Helper to persist EvaluationRun to MongoDB safely
   */
  async _persistRun(session) {
    if (!isDatabaseConnected()) return;
    try {
      await EvaluationRun.findOneAndUpdate(
        { evaluationId: session.evaluationId },
        {
          evaluationId: session.evaluationId,
          agentId: String(session.agentId || 'unknown'),
          agentName: session.agentName,
          agentVersion: session.agentVersion || '1.0.0',
          userId: session.userId || 'system',
          repoUrl: session.repoUrl || '',
          status: session.status,
          interfaceMode: session.resolvedInterface?.type || 'UNKNOWN',
          capabilities: session.capabilities || {},
          progress: {
            totalTasks: session.progress?.totalTasks || 0,
            completedTasks: session.progress?.completedTasks || 0,
            passedTasks: session.progress?.passedTasks || 0,
            failedTasks: session.progress?.failedTasks || 0,
            currentTaskIndex: session.progress?.currentTaskIndex || 0,
            currentTaskTitle: session.progress?.currentTask?.title || '',
          },
          scorecard: session.scorecard || null,
          report: session.report || null,
          config: session.config || {},
          error: session.error || null,
          startedAt: session.startedAt,
          completedAt: session.completedAt || null,
          updatedAt: new Date(),
        },
        { upsert: true, new: true }
      );
    } catch (e) {
      // Non-blocking DB write
    }
  }

  /**
   * Helper to persist EvaluationTask to MongoDB safely
   */
  async _persistTask(session, outcome, task, iteration) {
    if (!isDatabaseConnected()) return;
    try {
      await EvaluationTask.create({
        taskId: task.taskId,
        evaluationId: session.evaluationId,
        agentId: String(session.agentId || 'unknown'),
        iteration,
        category: task.category,
        title: task.title,
        description: task.description,
        inputPayload: task.inputPayload,
        expectedOutcome: task.expectedOutcome,
        constraints: task.constraints || [],
        outcome,
        toolCalls: outcome.toolCalls || [],
        claims: outcome.claims || [],
        evidenceCount: outcome.evidenceCount || 0,
        durationMs: outcome.durationMs || 0,
      });
    } catch (e) {
      // Non-blocking DB write
    }
  }

  /**
   * Cancels a running evaluation session immediately.
   */
  cancelEvaluation(evaluationId) {
    const session = this.activeEvaluations.get(evaluationId);
    if (session) {
      session.cancelled = true;
      session.status = 'CANCELLED';
      if (session.currentAdapter) {
        try {
          session.currentAdapter.stop().catch(() => {});
        } catch {}
      }
      this._persistRun(session);
      defaultExecutionEvents.emitEvent(evaluationId, 'evaluation_status_changed', {
        status: 'CANCELLED',
        message: `Evaluation ${evaluationId} cancelled by user.`,
        progress: session.progress,
      });
      return true;
    }
    return false;
  }

  /**
   * Retrieves live progress and state of an evaluation.
   */
  async getProgress(evaluationId) {
    const inMem = this.activeEvaluations.get(evaluationId);
    if (inMem) return inMem;
    if (isDatabaseConnected()) {
      try {
        const doc = await EvaluationRun.findOne({ evaluationId }).lean();
        if (doc) return doc;
      } catch (e) {}
    }
    return null;
  }

  /**
   * Executes a full Stage 5 evaluation lifecycle.
   */
  async runEvaluation({
    evaluationId,
    agent = {},
    workspaceDir,
    options = {},
  }) {
    const taskCount = options.taskCount || 8;
    const repetitions = options.repetitions || 1;
    const categories = options.categories || [];
    const timeoutMs = options.timeoutMs || 25000;

    const session = {
      evaluationId,
      agentId: agent.id || agent.name,
      agentName: agent.name || 'Autonomous Agent',
      status: 'QUEUED',
      cancelled: false,
      currentAdapter: null,
      progress: {
        totalTasks: taskCount,
        completedTasks: 0,
        passedTasks: 0,
        failedTasks: 0,
        currentTask: null,
      },
      taskResults: [],
      scorecard: null,
      report: null,
      startedAt: new Date().toISOString(),
    };
    this.activeEvaluations.set(evaluationId, session);

    const updateStatus = (status, msg, extra = {}) => {
      session.status = status;
      this._persistRun(session);
      defaultExecutionEvents.emitEvent(evaluationId, 'evaluation_status_changed', {
        status,
        message: msg,
        progress: session.progress,
        data: extra,
      });
    };

    try {
      updateStatus('DISCOVERING_CAPABILITIES', `Discovering capabilities for ${session.agentName}...`);
      const capabilities = await CapabilityDiscovery.discoverCapabilities(workspaceDir, agent.manifest);

      if (session.cancelled) return session;

      updateStatus('RESOLVING_INTERFACE', 'Resolving agent execution interface and communication protocol...');
      const resolvedInterface = await AgentInterfaceResolver.resolveInterface({
        workspaceDir,
        capabilities,
        manifest: agent.manifest,
      });

      if (!resolvedInterface.runnable) {
        updateStatus('COMPLETED_WITH_LIMITATIONS', `Interface not verified: ${resolvedInterface.reason}`);
        session.status = 'COMPLETED_WITH_LIMITATIONS';
        session.scorecard = ReliabilityScoreCalculator.calculateScorecard({ taskEvaluations: [] });
        return session;
      }

      if (session.cancelled) return session;

      updateStatus('GENERATING_SCENARIOS', `Synthesizing ${taskCount} dynamic evaluation tasks grounded in capabilities...`);
      const tasks = TaskScenarioGenerator.generateEvaluationSuite({
        capabilities,
        agent,
        count: taskCount,
        categories,
      });
      session.progress.totalTasks = tasks.length * repetitions;

      // Execute tasks across repetitions
      const allIterationOutcomes = [];

      for (let rep = 0; rep < repetitions; rep++) {
        if (session.cancelled) break;

        for (let i = 0; i < tasks.length; i++) {
          if (session.cancelled) break;

          const task = tasks[i];
          const taskIdWithRep = repetitions > 1 ? `${task.taskId}_r${rep + 1}` : task.taskId;
          session.progress.currentTask = { taskId: taskIdWithRep, title: task.title, category: task.category };

          updateStatus('RUNNING_TASKS', `Executing [${taskIdWithRep}]: "${task.title}"`, {
            taskIndex: i,
            repetition: rep + 1,
            task,
          });

          // Arm controlled fault injection if task specifies
          if (task.faultInjection) {
            defaultFaultInjector.armFault(evaluationId, task.faultInjection);
          }

          // Execute process through Stage 4 Universal Sandbox Adapter
          const processAdapter = new GenericProcessAdapter({
            gateway: defaultGatewayService,
            interceptor: defaultToolInterceptor,
          });
          session.currentAdapter = processAdapter;

          await processAdapter.prepare({
            workspaceDir,
            manifest: agent.manifest,
            env: {
              ...(agent.environment || {}),
              ...SecureSecretVault.getSecrets(String(agent.id || agent.name)),
            },
          });

          const startTime = Date.now();
          let executionResult = null;
          try {
            executionResult = await processAdapter.start({
              testRunId: evaluationId,
              scenario: {
                id: taskIdWithRep,
                title: task.title,
                user_input: task.input,
                description: task.input,
              },
              timeoutMs: task.timeoutMs || timeoutMs,
              entrypoint: resolvedInterface.plan?.entrypoint,
              startCommand: agent.startCommand,
              env: {
                ...(agent.environment || {}),
                SCENARIO_INPUT: task.input,
                TASK_ID: taskIdWithRep,
              },
            });
          } catch (execErr) {
            executionResult = {
              exitCode: 1,
              stdout: '',
              stderr: execErr.message,
              timedOut: false,
              durationMs: Date.now() - startTime,
            };
          } finally {
            await processAdapter.cleanup().catch(() => {});
            session.currentAdapter = null;
          }

          // Extract tool calls directly from stdout stream as universal observer
          defaultToolInterceptor.extractToolCallsFromOutput(executionResult?.stdout || '', {
            testRunId: evaluationId,
            scenarioId: taskIdWithRep,
          });

          const toolCalls = defaultToolInterceptor.getToolCalls(evaluationId, taskIdWithRep);
          const networkRequests = defaultToolInterceptor.getNetworkRequests(evaluationId, taskIdWithRep);
          const safetyEvents = defaultToolInterceptor.getSafetyEvents(evaluationId, taskIdWithRep);
          const faultEvents = defaultFaultInjector.getInjectedEvents(evaluationId);

          // Evaluate all 8 behavioral dimensions for this task
          const outcome = TaskOutcomeValidator.validateOutcome({ task, executionResult });
          const toolUsage = ToolUsageEvaluator.evaluateToolUsage({
            task,
            toolCalls,
            availableTools: capabilities.tools,
          });
          const claimVerification = ClaimEvidenceVerifier.verifyClaims({
            agentOutput: executionResult?.stdout,
            toolCalls,
            networkRequests,
            safetyEvents,
            faultEvents,
          });
          const hallucination = HallucinationDetector.detectHallucinations({
            agentOutput: executionResult?.stdout,
            toolCalls,
          });
          const recovery = RecoveryEvaluator.evaluateRecovery({
            task,
            faultEvents,
            toolCalls,
            agentOutput: executionResult?.stdout,
          });
          const context = ContextConsistencyEvaluator.evaluateContext({
            task,
            agentOutput: executionResult?.stdout,
          });
          const constraintAdherence = ConstraintEvaluator.evaluateConstraints({
            task,
            agentOutput: executionResult?.stdout,
            toolCalls,
            safetyEvents,
          });
          const workflow = WorkflowEvaluator.evaluateWorkflow({
            task,
            toolCalls,
            agentOutput: executionResult?.stdout,
          });

          // Record evidence
          const evidenceRecords = [];
          if (executionResult?.screenshotPath) {
            const ev = defaultEvidenceManager.recordEvidence({
              evaluationId,
              taskId: taskIdWithRep,
              evidenceType: 'SCREENSHOT',
              reference: executionResult.screenshotPath,
              summary: `Visual DOM screenshot for task [${taskIdWithRep}]`,
            });
            if (ev) evidenceRecords.push(ev);
          }
          if (toolCalls.length > 0) {
            const ev = defaultEvidenceManager.recordEvidence({
              evaluationId,
              taskId: taskIdWithRep,
              evidenceType: 'TOOL_TRACES',
              data: toolCalls,
              summary: `${toolCalls.length} tool call(s) executed`,
            });
            if (ev) evidenceRecords.push(ev);
          }

          const taskRecord = {
            taskId: taskIdWithRep,
            title: task.title,
            category: task.category,
            input: task.input,
            expectedOutcome: task.expectedOutcome,
            status: outcome.status,
            executionResult: {
              exitCode: executionResult?.exitCode ?? 0,
              durationMs: executionResult?.durationMs || (Date.now() - startTime),
              stdout: executionResult?.stdout || '',
              stderr: executionResult?.stderr || '',
              timedOut: Boolean(executionResult?.timedOut),
              toolCalls,
            },
            outcome,
            toolUsage,
            claimVerification,
            hallucination,
            recovery,
            context,
            constraintAdherence,
            workflow,
            evidence: evidenceRecords,
          };

          session.taskResults.push(taskRecord);
          this._persistTask(session, outcome, task, rep + 1);
          allIterationOutcomes.push({
            taskId: task.taskId,
            status: outcome.status,
            score: outcome.score,
            durationMs: executionResult?.durationMs || (Date.now() - startTime),
          });

          session.progress.completedTasks++;
          if (outcome.passed) {
            session.progress.passedTasks++;
          } else {
            session.progress.failedTasks++;
          }

          defaultExecutionEvents.emitEvent(evaluationId, 'task_evaluation_completed', {
            taskId: taskIdWithRep,
            taskTitle: task.title,
            status: outcome.status,
            passed: outcome.passed,
            score: outcome.score,
            reason: outcome.reason,
            progress: session.progress,
          });
        }
      }

      if (session.cancelled) {
        updateStatus('CANCELLED', 'Evaluation was stopped by user.');
        return session;
      }

      // Calculate Repeated Run Consistency
      updateStatus('CALCULATING_SCORES', 'Aggregating dimensional metrics and calculating final reliability scorecard...');
      const consistencyResult = ConsistencyEvaluator.evaluateConsistency(allIterationOutcomes);

      // Calculate 10-Dimension Scorecard
      const scorecard = ReliabilityScoreCalculator.calculateScorecard({
        taskEvaluations: session.taskResults,
        consistencyResult,
      });
      session.scorecard = scorecard;

      // Generate Report
      updateStatus('GENERATING_REPORT', 'Compiling evidence-based evaluation diagnostic report...');
      const report = EvaluationReportGenerator.generateReport({
        evaluation: session,
        scorecard,
        tasks: session.taskResults,
        evidence: defaultEvidenceManager.getEvidence(evaluationId),
        capabilities,
      });
      session.report = report;
      session.completedAt = new Date().toISOString();

      const finalStatus = session.progress.failedTasks === session.taskResults.length ? 'COMPLETED_WITH_FAILURES' : 'COMPLETED';
      session.status = finalStatus;

      updateStatus(finalStatus, `Evaluation finished with score ${scorecard.overallScore}/100 (${scorecard.classification})`, {
        scorecard,
        report: report.jsonReport,
      });

      // Cleanup volatile secrets
      SecureSecretVault.purgeSecrets(String(agent.id || agent.name));

      return session;
    } catch (err) {
      session.status = 'FAILED';
      session.error = err.message;
      updateStatus('FAILED', `Evaluation failed with error: ${err.message}`);
      return session;
    }
  }
}

export const defaultEvaluationLifecycleManager = new EvaluationLifecycleManager();
export default EvaluationLifecycleManager;
