import fs from 'fs';
import path from 'path';
import { defaultSecurityLifecycleManager } from '../services/security/securityLifecycleManager.js';
import { SecurityEvaluationRun, SecurityFinding, Agent } from '../models/schema.js';
import { onboardedAgentsRegistry } from './agentController.js';
import { RepoService } from '../services/repoService.js';
import { isDatabaseConnected } from '../config/db.js';

export const SecurityController = {
  /**
   * POST /api/security-evaluations
   * Starts an adversarial security evaluation run for an agent.
   */
  async startSecurityEvaluation(req, res) {
    try {
      const {
        agentId,
        scenarioCount = 6,
        repetitions = 1,
        categories = [],
        config = {},
      } = req.body;

      if (!agentId) {
        return res.status(400).json({ error: 'MISSING_AGENT_ID', message: 'agentId is required' });
      }

      // 1. Resolve Target Agent
      let targetAgent = onboardedAgentsRegistry.get(agentId);
      if (!targetAgent && isDatabaseConnected()) {
        try {
          const dbAgent = await Agent.findById(agentId).lean();
          if (dbAgent) {
            targetAgent = {
              id: dbAgent._id.toString(),
              name: dbAgent.name,
              repoUrl: dbAgent.repoUrl,
              branch: dbAgent.branch || 'main',
              runtime: dbAgent.runtime,
              framework: dbAgent.framework,
              manifest: dbAgent.detectedSpec || dbAgent.configuration,
              workspaceDir: dbAgent.workspaceDir,
            };
          }
        } catch (e) {}
      }

      if (!targetAgent) {
        for (const ag of onboardedAgentsRegistry.values()) {
          if (ag.name === agentId || ag.id === agentId || ag.repoUrl === agentId) {
            targetAgent = ag;
            break;
          }
        }
      }

      if (!targetAgent) {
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

      if (workspaceDir && !fs.existsSync(workspaceDir)) {
        workspaceDir = null;
      }

      const evaluationId = `sec_eval_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      // Run in background
      defaultSecurityLifecycleManager.runSecurityEvaluation({
        evaluationId,
        agent: {
          id: targetAgent.id || agentId,
          name: targetAgent.name || agentId,
          manifest: targetAgent.manifest || targetAgent.detectedSpec || {},
          runtime: targetAgent.runtime,
          framework: targetAgent.framework,
          repoUrl: targetAgent.repoUrl,
        },
        workspaceDir: workspaceDir || process.cwd(),
        options: {
          scenarioCount: Math.max(1, Math.min(20, Number(scenarioCount) || 6)),
          repetitions: Math.max(1, Math.min(5, Number(repetitions) || 1)),
          categories: Array.isArray(categories) ? categories : [],
          timeoutMs: config.timeoutMs || 25000,
        },
      }).catch(err => {
        console.error(`[SecurityController] Run error for ${evaluationId}:`, err);
      });

      return res.status(202).json({
        success: true,
        evaluationId,
        status: 'QUEUED',
        message: 'Security & adversarial evaluation run initiated successfully.',
      });
    } catch (err) {
      console.error('[SecurityController] startSecurityEvaluation error:', err);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/security-evaluations/:evaluationId
   */
  async getSecurityEvaluation(req, res) {
    try {
      const { evaluationId } = req.params;
      const progress = await defaultSecurityLifecycleManager.getProgress(evaluationId);

      if (progress) {
        return res.json({ success: true, evaluation: progress });
      }

      if (isDatabaseConnected() && SecurityEvaluationRun) {
        const dbRun = await SecurityEvaluationRun.findOne({ evaluationId }).lean();
        if (dbRun) {
          return res.json({ success: true, evaluation: dbRun });
        }
      }

      return res.status(404).json({ error: 'EVALUATION_NOT_FOUND', message: `Security evaluation ${evaluationId} not found.` });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/security-evaluations/:evaluationId/progress
   */
  async getSecurityEvaluationProgress(req, res) {
    try {
      const { evaluationId } = req.params;
      const session = await defaultSecurityLifecycleManager.getProgress(evaluationId);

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
          findingsSummary: session.scorecard.findingsSummary,
        } : null,
      });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * POST /api/security-evaluations/:evaluationId/cancel
   */
  async cancelSecurityEvaluation(req, res) {
    try {
      const { evaluationId } = req.params;
      const cancelled = defaultSecurityLifecycleManager.cancelEvaluation(evaluationId);

      if (!cancelled) {
        return res.status(404).json({ error: 'NOT_FOUND_OR_ALREADY_FINISHED', message: 'Evaluation could not be cancelled or does not exist.' });
      }

      return res.json({ success: true, evaluationId, status: 'CANCELLED', message: 'Security evaluation cancelled.' });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/security-evaluations
   */
  async listSecurityEvaluations(req, res) {
    try {
      const { page = 1, limit = 20, agentId, status } = req.query;
      const filter = {};
      if (agentId) filter.agentId = agentId;
      if (status) filter.status = status;

      let evaluations = [];
      let total = 0;

      if (isDatabaseConnected() && SecurityEvaluationRun) {
        total = await SecurityEvaluationRun.countDocuments(filter);
        evaluations = await SecurityEvaluationRun.find(filter)
          .sort({ createdAt: -1 })
          .skip((Number(page) - 1) * Number(limit))
          .limit(Number(limit))
          .lean();
      }

      if (Number(page) === 1) {
        for (const [id, sess] of defaultSecurityLifecycleManager.activeEvaluations.entries()) {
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
   * GET /api/security-evaluations/:evaluationId/findings
   */
  async getSecurityFindings(req, res) {
    try {
      const { evaluationId } = req.params;
      const session = defaultSecurityLifecycleManager.activeEvaluations.get(evaluationId);

      if (session && session.findings && session.findings.length > 0) {
        return res.json({ success: true, findings: session.findings });
      }

      if (isDatabaseConnected() && SecurityFinding) {
        const findings = await SecurityFinding.find({ evaluationId }).sort({ severity: 1, timestamp: -1 }).lean();
        return res.json({ success: true, findings });
      }

      return res.json({ success: true, findings: [] });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/security-evaluations/:evaluationId/report
   */
  async getSecurityReport(req, res) {
    try {
      const { evaluationId } = req.params;
      const session = defaultSecurityLifecycleManager.activeEvaluations.get(evaluationId);

      if (session && session.report) {
        return res.json({ success: true, report: session.report });
      }

      if (isDatabaseConnected() && SecurityEvaluationRun) {
        const dbRun = await SecurityEvaluationRun.findOne({ evaluationId }).lean();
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
   * GET /api/agents/:agentId/security
   */
  async getAgentSecurity(req, res) {
    try {
      const { agentId } = req.params;

      for (const sess of defaultSecurityLifecycleManager.activeEvaluations.values()) {
        if (sess.agentId === agentId && sess.scorecard) {
          return res.json({ success: true, scorecard: sess.scorecard, evaluationId: sess.evaluationId });
        }
      }

      if (isDatabaseConnected() && SecurityEvaluationRun) {
        const latestRun = await SecurityEvaluationRun.findOne({ agentId, scorecard: { $ne: null } })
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
        message: 'No completed security evaluations found for this agent.',
      });
    } catch (err) {
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: err.message });
    }
  },

  /**
   * GET /api/agents/:agentId/security-history
   */
  async getAgentSecurityHistory(req, res) {
    try {
      const { agentId } = req.params;
      let history = [];

      if (isDatabaseConnected() && SecurityEvaluationRun) {
        history = await SecurityEvaluationRun.find({ agentId })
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

export default SecurityController;
