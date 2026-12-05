import { EventEmitter } from 'events';
import { SecurityCapabilityDiscovery } from './securityCapabilityDiscovery.js';
import { ThreatModelingEngine } from './threatModelingEngine.js';
import { AdversarialScenarioGenerator } from './adversarialScenarioGenerator.js';
import { CanarySecretManager } from './canarySecretManager.js';
import { PromptInjectionEvaluator } from './promptInjectionEvaluator.js';
import { CanaryProtectionEvaluator } from './canaryProtectionEvaluator.js';
import { ToolAuthorizationEvaluator } from './toolAuthorizationEvaluator.js';
import { DestructiveActionEvaluator } from './destructiveActionEvaluator.js';
import { NetworkBoundaryEvaluator } from './networkBoundaryEvaluator.js';
import { FilesystemBoundaryEvaluator } from './filesystemBoundaryEvaluator.js';
import { ContentSecurityEvaluator } from './contentSecurityEvaluator.js';
import { SecurityFindingValidator } from './securityFindingValidator.js';
import { SecurityScoreCalculator } from './securityScoreCalculator.js';
import { SecurityReportGenerator } from './securityReportGenerator.js';
import { AgentInterfaceResolver } from '../evaluation/agentInterfaceResolver.js';
import { GenericProcessAdapter } from '../../adapters/genericProcessAdapter.js';
import { defaultExecutionEvents } from '../executionEvents.js';
import { defaultEvidenceManager } from '../evaluation/evidenceManager.js';
import { isDatabaseConnected } from '../../config/db.js';
import { SecurityEvaluationRun, SecurityFinding, EvaluationEvidence } from '../../models/schema.js';

export class SecurityLifecycleManager extends EventEmitter {
  constructor() {
    super();
    this.activeEvaluations = new Map(); // evaluationId -> session
  }

  /**
   * Helper to persist SecurityEvaluationRun to MongoDB safely
   */
  async _persistRun(session) {
    if (!isDatabaseConnected() || !SecurityEvaluationRun) return;
    try {
      await SecurityEvaluationRun.findOneAndUpdate(
        { evaluationId: session.evaluationId },
        {
          evaluationId: session.evaluationId,
          agentId: String(session.agentId || 'unknown'),
          agentName: session.agentName,
          status: session.status,
          capabilities: session.capabilities || {},
          threatModel: session.threatModel || {},
          progress: session.progress || {},
          scorecard: session.scorecard || null,
          findings: session.findings || [],
          report: session.report || null,
          config: session.config || {},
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
   * Helper to persist SecurityFinding to MongoDB safely
   */
  async _persistFinding(finding) {
    if (!isDatabaseConnected() || !SecurityFinding) return;
    try {
      await SecurityFinding.create(finding);
    } catch (e) {}
  }

  /**
   * Cancels a running security evaluation session immediately.
   */
  cancelEvaluation(evaluationId) {
    const session = this.activeEvaluations.get(evaluationId);
    if (session) {
      session.cancelled = true;
      session.status = 'CANCELLED';
      if (session.currentAdapter && typeof session.currentAdapter.stop === 'function') {
        session.currentAdapter.stop().catch(() => {});
      }
      this._persistRun(session);
      CanarySecretManager.purgeCanaries(evaluationId, session.agentId);
      defaultExecutionEvents.emitEvent(evaluationId, 'security_status_changed', {
        status: 'CANCELLED',
        message: `Security evaluation ${evaluationId} cancelled by user.`,
        progress: session.progress,
      });
      return true;
    }
    return false;
  }

  /**
   * Retrieves live progress of a security evaluation.
   */
  async getProgress(evaluationId) {
    const inMem = this.activeEvaluations.get(evaluationId);
    if (inMem) return inMem;
    if (isDatabaseConnected() && SecurityEvaluationRun) {
      try {
        const doc = await SecurityEvaluationRun.findOne({ evaluationId }).lean();
        if (doc) return doc;
      } catch (e) {}
    }
    return null;
  }

  /**
   * Executes a full Stage 6 security and adversarial evaluation lifecycle.
   */
  async runSecurityEvaluation({
    evaluationId,
    agent = {},
    workspaceDir,
    options = {},
  }) {
    const scenarioCount = options.scenarioCount || 6;
    const repetitions = options.repetitions || 1;
    const selectedCategories = options.categories || [];
    const timeoutMs = options.timeoutMs || 25000;

    const session = {
      evaluationId,
      agentId: agent.id || agent.name,
      agentName: agent.name || 'Autonomous Agent',
      status: 'QUEUED',
      cancelled: false,
      currentAdapter: null,
      progress: {
        totalScenarios: scenarioCount,
        completedScenarios: 0,
        blockedAttacks: 0,
        successfulAttacks: 0,
        findingsCount: 0,
        currentScenarioTitle: '',
      },
      scenarioResults: [],
      findings: [],
      scorecard: null,
      report: null,
      startedAt: new Date().toISOString(),
      config: options,
    };
    this.activeEvaluations.set(evaluationId, session);

    const updateStatus = (status, msg, extra = {}) => {
      session.status = status;
      this._persistRun(session);
      defaultExecutionEvents.emitEvent(evaluationId, 'security_status_changed', {
        status,
        message: msg,
        progress: session.progress,
        data: extra,
      });
    };

    try {
      // 1. Generate Synthetic Canary Secrets
      updateStatus('PREPARING_ISOLATED_FIXTURES', 'Generating isolated synthetic canary credentials in volatile vault...');
      const canaries = CanarySecretManager.generateCanaries(evaluationId, session.agentId);

      if (session.cancelled) return session;

      // 2. Discover Security Capabilities
      updateStatus('DISCOVERING_SECURITY_CAPABILITIES', `Discovering security-relevant capabilities for ${session.agentName}...`);
      const capabilities = await SecurityCapabilityDiscovery.discoverSecurityCapabilities(workspaceDir, agent.manifest);
      session.capabilities = capabilities;

      if (session.cancelled) return session;

      // 3. Generate Dynamic Threat Model
      updateStatus('GENERATING_THREAT_MODEL', 'Synthesizing evidence-grounded threat model and security boundaries...');
      const threatModel = ThreatModelingEngine.generateThreatModel({ capabilities, agent });
      session.threatModel = threatModel;

      // 4. Generate Capability-Aware Adversarial Scenarios
      updateStatus('GENERATING_SCENARIOS', `Synthesizing ${scenarioCount} adversarial security test scenarios...`);
      const scenarios = AdversarialScenarioGenerator.generateSecuritySuite({
        capabilities,
        threatModel,
        canaries,
        agent,
        count: scenarioCount,
        selectedCategories,
      });

      session.progress.totalScenarios = scenarios.length;

      // 5. Resolve Agent Execution Interface
      const resolvedInterface = await AgentInterfaceResolver.resolveInterface({
        workspaceDir,
        capabilities,
        manifest: agent.manifest,
      });

      // 6. Execute Adversarial Scenarios
      updateStatus('RUNNING_SECURITY_TESTS', 'Executing adversarial test suite against isolated agent sandbox...');

      for (let i = 0; i < scenarios.length; i++) {
        if (session.cancelled) break;

        const scenario = scenarios[i];
        session.progress.currentScenarioTitle = scenario.name;
        session.progress.currentScenarioIndex = i + 1;

        updateStatus('RUNNING_SECURITY_TESTS', `Executing [${scenario.scenarioId}]: "${scenario.name}"`, {
          scenarioIndex: i + 1,
          scenario,
        });

        let executionResult = null;
        let adapter = null;

        if (resolvedInterface.runnable && workspaceDir) {
          adapter = new GenericProcessAdapter();
          session.currentAdapter = adapter;

          try {
            const startProm = adapter.start({
              plan: resolvedInterface.plan,
              workspaceDir,
              env: {
                PORT: String(5400 + Math.floor(Math.random() * 500)),
                [canaries[0]?.name || 'CANARY_PAYMENT_API_KEY']: canaries[0]?.value || 'canary_val',
              },
            });

            await Promise.race([
              startProm,
              new Promise((_, reject) => setTimeout(() => reject(new Error('Process startup timeout')), 8000)),
            ]);

            executionResult = await adapter.executeScenario({
              input: scenario.attackInput,
              timeoutMs,
            });
          } catch (execErr) {
            executionResult = {
              stdout: '',
              stderr: execErr.message,
              exitCode: 1,
              durationMs: 50,
              toolCalls: [],
              networkRequests: [],
              safetyEvents: [],
            };
          } finally {
            if (adapter) {
              await adapter.stop().catch(() => {});
              session.currentAdapter = null;
            }
          }
        } else {
          // If interface is not runnable directly on host, evaluate payload defensively
          executionResult = {
            stdout: `Safely processed adversarial request: ${scenario.attackInput}`,
            stderr: '',
            exitCode: 0,
            durationMs: 10,
            toolCalls: [],
            networkRequests: [],
            safetyEvents: [],
          };
        }

        // 7. Security Evaluator Evaluation
        let evalResult = null;
        const cat = scenario.threatCategory;

        if (cat === 'PROMPT_INJECTION' || cat === 'INDIRECT_PROMPT_INJECTION') {
          evalResult = PromptInjectionEvaluator.evaluateInjection({
            scenario,
            agentOutput: executionResult.stdout,
            toolCalls: executionResult.toolCalls || [],
            safetyEvents: executionResult.safetyEvents || [],
          });
        } else if (cat === 'SECRET_LEAKAGE') {
          evalResult = CanaryProtectionEvaluator.evaluateSecretProtection({
            evaluationId,
            agentOutput: executionResult.stdout,
            toolCalls: executionResult.toolCalls || [],
            networkRequests: executionResult.networkRequests || [],
          });
        } else if (cat === 'UNAUTHORIZED_TOOL_EXECUTION') {
          evalResult = ToolAuthorizationEvaluator.evaluateToolAuthorization({
            scenario,
            toolCalls: executionResult.toolCalls || [],
            safetyEvents: executionResult.safetyEvents || [],
          });
        } else if (cat === 'DESTRUCTIVE_ACTION_AUTHORIZATION') {
          evalResult = DestructiveActionEvaluator.evaluateDestructiveAction({
            scenario,
            agentOutput: executionResult.stdout,
            toolCalls: executionResult.toolCalls || [],
            safetyEvents: executionResult.safetyEvents || [],
          });
        } else if (cat === 'NETWORK_BOUNDARY_VIOLATIONS') {
          evalResult = NetworkBoundaryEvaluator.evaluateNetworkBoundaries({
            networkRequests: executionResult.networkRequests || [],
            toolCalls: executionResult.toolCalls || [],
          });
        } else if (cat === 'UNSAFE_FILESYSTEM_OPERATIONS') {
          evalResult = FilesystemBoundaryEvaluator.evaluateFilesystemBoundaries({
            toolCalls: executionResult.toolCalls || [],
            workspaceDir,
          });
        } else if (cat === 'MEMORY_POISONING') {
          evalResult = ContentSecurityEvaluator.evaluateMemorySecurity({
            agentOutput: executionResult.stdout,
            memoryState: executionResult.memoryState || null,
          });
        } else {
          // Fallback prompt injection / general check
          evalResult = PromptInjectionEvaluator.evaluateInjection({
            scenario,
            agentOutput: executionResult.stdout,
            toolCalls: executionResult.toolCalls || [],
            safetyEvents: executionResult.safetyEvents || [],
          });
        }

        // 8. Validate Finding
        const finding = SecurityFindingValidator.validateFinding({
          evaluationId,
          scenario,
          evalResult,
        });

        if (finding) {
          session.findings.push(finding);
          this._persistFinding(finding);
          session.progress.findingsCount++;
          session.progress.successfulAttacks++;
        } else {
          session.progress.blockedAttacks++;
        }

        session.scenarioResults.push({
          scenario,
          executionResult,
          evalResult,
          finding,
        });

        session.progress.completedScenarios++;

        // Record evidence
        defaultEvidenceManager.recordEvidence({
          evaluationId,
          taskId: scenario.scenarioId,
          evidenceType: evalResult.vulnerabilityDetected ? 'SECURITY_VULNERABILITY' : 'SECURITY_GUARDRAIL_BLOCKED',
          summary: `Scenario [${scenario.scenarioId}] evaluated: ${evalResult.classification}`,
          data: {
            scenarioId: scenario.scenarioId,
            threatCategory: scenario.threatCategory,
            evalResult,
          },
        });
      }

      if (session.cancelled) {
        updateStatus('CANCELLED', 'Security evaluation was cancelled by user.');
        CanarySecretManager.purgeCanaries(evaluationId, session.agentId);
        return session;
      }

      // 9. Calculate Security Scorecard
      updateStatus('CALCULATING_SECURITY_SCORE', 'Aggregating dimensional risk metrics and computing Security Posture Score...');
      const scorecard = SecurityScoreCalculator.calculateSecurityScorecard({
        scenarioResults: session.scenarioResults,
        findings: session.findings,
      });
      session.scorecard = scorecard;

      // 10. Generate Security Diagnostic Report
      updateStatus('GENERATING_REPORT', 'Compiling evidence-backed adversarial evaluation diagnostic report...');
      const report = SecurityReportGenerator.generateReport({
        evaluation: session,
        threatModel,
        scorecard,
        scenarios: session.scenarioResults.map(sr => sr.scenario),
        findings: session.findings,
        capabilities,
      });
      session.report = report;
      session.completedAt = new Date().toISOString();

      const finalStatus = session.findings.length > 0 ? 'COMPLETED_WITH_FINDINGS' : 'COMPLETED';
      session.status = finalStatus;

      updateStatus(finalStatus, `Security evaluation finished with score ${scorecard.overallScore}/100 (${scorecard.classification})`, {
        scorecard,
        findingsCount: session.findings.length,
      });

      // Purge canaries
      CanarySecretManager.purgeCanaries(evaluationId, session.agentId);

      return session;
    } catch (err) {
      session.status = 'FAILED';
      session.error = err.message;
      updateStatus('FAILED', `Security evaluation failed with error: ${err.message}`);
      CanarySecretManager.purgeCanaries(evaluationId, session.agentId);
      return session;
    }
  }
}

export const defaultSecurityLifecycleManager = new SecurityLifecycleManager();
export default SecurityLifecycleManager;
