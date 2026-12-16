import fs from 'fs';
import path from 'path';
import { defaultEvaluationLifecycleManager } from '../services/evaluation/evaluationLifecycleManager.js';
import { defaultEvidenceManager } from '../services/evaluation/evidenceManager.js';
import { EvaluationRun, EvaluationTask, EvaluationEvidence, Agent } from '../models/schema.js';
import { onboardedAgentsRegistry } from './agentController.js';
import { RepoService } from '../services/repoService.js';
import { isDatabaseConnected } from '../config/db.js';
import { SecureSecretVault } from '../services/sandbox/index.js';

export const EvaluationController = {
  /**
   * POST /api/evaluations
   * Starts a dynamic evaluation run for an agent.
   */
  async startEvaluation(req, res) {
    try {
      const {
        agentId,
        taskCount = 8,
        repetitions = 1,
        categories = [],
        config = {},
        faultInjection = false,
      } = req.body;

      if (!agentId) {
        return res.status(400).json({ error: 'MISSING_AGENT_ID', message: 'agentId is required' });
      }

      // 1. Resolve Agent
      let targetAgent = onboardedAgentsRegistry.get(agentId);
      if (!targetAgent && isDatabaseConnected()) {
        try {
          const dbAgent = await Agent.findById(agentId).lean();
          if (dbAgent) {
            const savedDbEnv = {
              ...(dbAgent.manifest?.environment || {}),
              ...(dbAgent.environment || {}),
            };
            const dbAgentIdStr = dbAgent._id.toString();
            if (Object.keys(savedDbEnv).length > 0) {
              SecureSecretVault.storeSecrets(dbAgentIdStr, savedDbEnv);
            }
            targetAgent = {
              id: dbAgentIdStr,
              name: dbAgent.name,
              repoUrl: dbAgent.repoUrl,
              branch: dbAgent.branch || 'main',
              runtime: dbAgent.runtime,
              framework: dbAgent.framework,
              entryPoint: dbAgent.entryPoint,
              startCommand: dbAgent.startCommand,
              environment: savedDbEnv,
              manifest: dbAgent.manifest || dbAgent.detectedSpec || dbAgent.configuration || {},
              workspaceDir: dbAgent.workspaceDir,
            };
          }
        } catch (e) {
          // ignore lookup error
        }
      }

      // If still not found, search registry by name
      if (!targetAgent) {
        for (const ag of onboardedAgentsRegistry.values()) {
          if (ag.name === agentId || ag.id === agentId || ag.repoUrl === agentId) {
            targetAgent = ag;
            break;
          }
        }
      }

      if (!targetAgent) {
        // Fallback agent object if onboarded dynamically without database
        targetAgent = {
          id: agentId,
          name: agentId,
          manifest: {},
        };
      }

      // 2. Resolve Workspace Directory
      let workspaceDir = targetAgent.workspaceDir || targetAgent.localPath;
      if (!workspaceDir && targetAgent.repoUrl) {
        workspaceDir = RepoService.getWorkspaceDir(targetAgent.repoUrl, targetAgent.branch || 'main');
      }

      // Check if directory exists
      if (workspaceDir && !fs.existsSync(workspaceDir)) {
        workspaceDir = null;
      }

      // If workspaceDir is null, see if there's any active temporary agent workspace
      if (!workspaceDir) {
        try {
          const tmpDir = process.env.TEMP || process.env.TMP || 'C:\\Users\\Sarthak\\AppData\\Local\\Temp';
          const entries = fs.readdirSync(tmpDir).filter(f => f.startsWith('s3-agent-') || f.startsWith('agent_'));
          if (entries.length > 0) {
            workspaceDir = path.join(tmpDir, entries[entries.length - 1]);
          }
        } catch {}
      }

      const evaluationId = `eval_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      // Run in background
      defaultEvaluationLifecycleManager.runEvaluation({
        evaluationId,
        agent: {
          id: targetAgent.id || agentId,
          name: targetAgent.name || agentId,
          manifest: targetAgent.manifest || targetAgent.detectedSpec || {},
          runtime: targetAgent.runtime,
          framework: targetAgent.framework,
          startCommand: targetAgent.startCommand,
          entryPoint: targetAgent.entryPoint,
          environment: targetAgent.environment || {},
          repoUrl: targetAgent.repoUrl,
          userId: req.user?.userId || 'system',
        },
        workspaceDir: workspaceDir || process.cwd(),
        options: {
          taskCount: Math.max(1, Math.min(25, Number(taskCount) || 8)),
          repetitions: Math.max(1, Math.min(5, Number(repetitions) || 1)),
          categories: Array.isArray(categories) ? categories : [],
          timeoutMs: config.timeoutMs || 25000,
          faultInjection: Boolean(faultInjection),
        },
      }).catch(err => {
        console.error(`[EvaluationController] Run error for ${evaluationId}:`, err);
      });

      return res.status(202).json({
        success: true,
        evaluationId,
        status: 'QUEUED',
        message: 'Evaluation run initiated successfully.',
      });
    } catch (err) {
      console.error('[EvaluationController] startEvaluation error:', err);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/evaluations/:evaluationId
   * Retrieves full details, status, scorecard, and report of an evaluation.
   */
  async getEvaluation(req, res) {
    try {
      const { evaluationId } = req.params;
      const progress = await defaultEvaluationLifecycleManager.getProgress(evaluationId);

      if (progress) {
        return res.json({ success: true, evaluation: progress });
      }

      if (isDatabaseConnected()) {
        const dbRun = await EvaluationRun.findOne({ evaluationId }).lean();
        if (dbRun) {
          return res.json({ success: true, evaluation: dbRun });
        }
      }

      return res.status(404).json({ error: 'EVALUATION_NOT_FOUND', message: `Evaluation ${evaluationId} not found.` });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/evaluations/:evaluationId/progress
   * Returns lightweight progress polling endpoint.
   */
  async getEvaluationProgress(req, res) {
    try {
      const { evaluationId } = req.params;
      const session = await defaultEvaluationLifecycleManager.getProgress(evaluationId);

      if (!session) {
        return res.status(404).json({ error: 'EVALUATION_NOT_FOUND', message: 'Evaluation not found' });
      }

      return res.json({
        success: true,
        evaluationId,
        status: session.status,
        progress: session.progress,
        scorecard: session.scorecard ? {
          overallScore: session.scorecard.overallScore,
          classification: session.scorecard.classification,
          evidenceCoverage: session.scorecard.evidenceCoverage,
        } : null,
      });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * POST /api/evaluations/:evaluationId/cancel
   * Stops a running evaluation immediately.
   */
  async cancelEvaluation(req, res) {
    try {
      const { evaluationId } = req.params;
      const cancelled = defaultEvaluationLifecycleManager.cancelEvaluation(evaluationId);

      if (!cancelled) {
        return res.status(404).json({ error: 'NOT_FOUND_OR_ALREADY_FINISHED', message: 'Evaluation could not be cancelled or does not exist.' });
      }

      return res.json({ success: true, evaluationId, status: 'CANCELLED', message: 'Evaluation cancelled.' });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/evaluations
   * Lists past and current evaluations.
   */
  async listEvaluations(req, res) {
    try {
      const { page = 1, limit = 20, agentId, status } = req.query;
      const filter = {};
      if (agentId) filter.agentId = agentId;
      if (status) filter.status = status;

      let evaluations = [];
      let total = 0;

      if (isDatabaseConnected()) {
        total = await EvaluationRun.countDocuments(filter);
        evaluations = await EvaluationRun.find(filter)
          .sort({ createdAt: -1 })
          .skip((Number(page) - 1) * Number(limit))
          .limit(Number(limit))
          .lean();
      }

      // Merge active memory evaluations if on page 1
      if (Number(page) === 1) {
        for (const [id, sess] of defaultEvaluationLifecycleManager.activeEvaluations.entries()) {
          if (!evaluations.some(e => e.evaluationId === id)) {
            if (!agentId || sess.agentId === agentId) {
              if (!status || sess.status === status) {
                evaluations.unshift({
                  evaluationId: sess.evaluationId,
                  agentId: sess.agentId,
                  agentName: sess.agentName,
                  status: sess.status,
                  progress: sess.progress,
                  scorecard: sess.scorecard,
                  startedAt: sess.startedAt,
                  createdAt: sess.startedAt,
                });
                total++;
              }
            }
          }
        }
      }

      return res.json({
        success: true,
        evaluations,
        pagination: {
          page: Number(page),
          limit: Number(limit),
          total,
        },
      });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/evaluations/:evaluationId/tasks
   * Retrieves evaluated tasks for an evaluation.
   */
  async getEvaluationTasks(req, res) {
    try {
      const { evaluationId } = req.params;
      const session = defaultEvaluationLifecycleManager.activeEvaluations.get(evaluationId);

      if (session && session.taskResults && session.taskResults.length > 0) {
        return res.json({ success: true, tasks: session.taskResults });
      }

      if (isDatabaseConnected()) {
        const tasks = await EvaluationTask.find({ evaluationId }).sort({ createdAt: 1 }).lean();
        return res.json({ success: true, tasks });
      }

      return res.json({ success: true, tasks: [] });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/evaluations/:evaluationId/evidence
   * Retrieves evidence records.
   */
  async getEvaluationEvidence(req, res) {
    try {
      const { evaluationId } = req.params;
      const memEvidence = defaultEvidenceManager.getEvidence(evaluationId);

      if (memEvidence && memEvidence.length > 0) {
        return res.json({ success: true, evidence: memEvidence });
      }

      if (isDatabaseConnected()) {
        const dbEvidence = await EvaluationEvidence.find({ evaluationId }).sort({ timestamp: 1 }).lean();
        return res.json({ success: true, evidence: dbEvidence });
      }

      return res.json({ success: true, evidence: [] });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/evaluations/:evaluationId/report
   * Retrieves markdown and JSON evaluation diagnostic reports.
   */
  async getEvaluationReport(req, res) {
    try {
      const { evaluationId } = req.params;
      const session = defaultEvaluationLifecycleManager.activeEvaluations.get(evaluationId);

      if (session && session.report) {
        return res.json({ success: true, report: session.report });
      }

      if (isDatabaseConnected()) {
        const dbRun = await EvaluationRun.findOne({ evaluationId }).lean();
        if (dbRun && dbRun.report) {
          return res.json({ success: true, report: dbRun.report });
        }
      }

      return res.status(404).json({ error: 'REPORT_NOT_FOUND', message: 'Report not ready or evaluation not found' });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/agents/:agentId/reliability
   * Retrieves latest reliability scorecard for an agent.
   */
  async getAgentReliability(req, res) {
    try {
      const { agentId } = req.params;

      // Find in active sessions first
      for (const sess of defaultEvaluationLifecycleManager.activeEvaluations.values()) {
        if (sess.agentId === agentId && sess.scorecard) {
          return res.json({ success: true, scorecard: sess.scorecard, evaluationId: sess.evaluationId });
        }
      }

      if (isDatabaseConnected()) {
        const latestRun = await EvaluationRun.findOne({ agentId, scorecard: { $ne: null } })
          .sort({ completedAt: -1, createdAt: -1 })
          .lean();

        if (latestRun && latestRun.scorecard) {
          return res.json({
            success: true,
            scorecard: latestRun.scorecard,
            evaluationId: latestRun.evaluationId,
            completedAt: latestRun.completedAt,
          });
        }
      }

      return res.json({
        success: true,
        scorecard: null,
        message: 'No completed evaluations found for this agent.',
      });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/agents/:agentId/evaluation-history
   * Retrieves history of evaluations for an agent.
   */
  async getAgentEvaluationHistory(req, res) {
    try {
      const { agentId } = req.params;
      let history = [];

      if (isDatabaseConnected()) {
        history = await EvaluationRun.find({ agentId })
          .select('evaluationId agentId agentName status scorecard startedAt completedAt createdAt')
          .sort({ createdAt: -1 })
          .limit(20)
          .lean();
      }

      return res.json({ success: true, history });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },
};

export default EvaluationController;
