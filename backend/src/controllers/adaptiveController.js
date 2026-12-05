import { adaptiveLifecycleManager } from '../services/adaptiveTesting/index.js';
import {
  AdaptiveEvaluationRun,
  AdaptiveScenario,
  AdaptiveScenarioExecution,
  AdaptiveCoverage,
  AdaptiveIntelligenceProfile,
} from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

export class AdaptiveController {
  /**
   * POST /api/adaptive-evaluations
   * Start a new adaptive evaluation run.
   */
  static async startEvaluation(req, res) {
    try {
      const { agentId, sourceEvaluationIds = [], config = {} } = req.body || {};
      if (!agentId) {
        return res.status(400).json({ error: 'agentId is required to start adaptive evaluation' });
      }

      const session = await adaptiveLifecycleManager.startAdaptiveEvaluation({
        agentId,
        sourceEvaluationIds,
        config,
      });

      return res.status(202).json({
        success: true,
        evaluationId: session.evaluationId,
        status: session.status,
        agentId: session.agentId,
        maxRounds: session.maxRounds,
        message: 'Adaptive evaluation started in background',
      });
    } catch (err) {
      console.error('[AdaptiveController.startEvaluation]', err);
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations
   * List adaptive evaluation runs.
   */
  static async listEvaluations(req, res) {
    try {
      const { agentId, limit = 20, page = 1 } = req.query;
      const memList = adaptiveLifecycleManager.listAdaptiveEvaluations();

      if (isDatabaseConnected()) {
        try {
          const query = agentId ? { agentId } : {};
          const skip = (Number(page) - 1) * Number(limit);
          const [dbList, total] = await Promise.all([
            AdaptiveEvaluationRun.find(query)
              .sort({ createdAt: -1 })
              .skip(skip)
              .limit(Number(limit))
              .lean(),
            AdaptiveEvaluationRun.countDocuments(query),
          ]);

          // Merge active sessions
          const dbIds = new Set(dbList.map(d => d.evaluationId));
          const activeMatches = memList.filter(m => (!agentId || m.agentId === agentId) && !dbIds.has(m.evaluationId));
          const merged = [...activeMatches, ...dbList];

          return res.json({
            evaluations: merged,
            total: total + activeMatches.length,
            page: Number(page),
            limit: Number(limit),
          });
        } catch (dbErr) {
          console.warn('[AdaptiveController.listEvaluations] DB query error, using memory fallback:', dbErr.message);
        }
      }

      const filtered = agentId ? memList.filter(m => m.agentId === agentId) : memList;
      return res.json({
        evaluations: filtered,
        total: filtered.length,
        page: 1,
        limit: Number(limit),
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id
   * Retrieve a single evaluation by ID.
   */
  static async getEvaluation(req, res) {
    try {
      const { id } = req.params;
      const memSession = adaptiveLifecycleManager.getAdaptiveEvaluation(id);
      if (memSession) {
        return res.json(memSession);
      }

      if (isDatabaseConnected()) {
        const dbRun = await AdaptiveEvaluationRun.findOne({ evaluationId: id }).lean();
        if (dbRun) {
          return res.json(dbRun);
        }
      }

      return res.status(404).json({ error: 'Adaptive evaluation not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id/progress
   * SSE stream for real-time lifecycle state updates.
   */
  static async streamProgress(req, res) {
    const { id } = req.params;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const onProgress = (data) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    adaptiveLifecycleManager.on(`progress:${id}`, onProgress);

    // Initial heartbeat
    const current = adaptiveLifecycleManager.getAdaptiveEvaluation(id);
    if (current) {
      res.write(`data: ${JSON.stringify({ evaluationId: id, status: current.status, currentRound: current.currentRound })}\n\n`);
    }

    req.on('close', () => {
      adaptiveLifecycleManager.off(`progress:${id}`, onProgress);
    });
  }

  /**
   * POST /api/adaptive-evaluations/:id/cancel
   * Cancel an in-flight evaluation.
   */
  static async cancelEvaluation(req, res) {
    try {
      const { id } = req.params;
      const success = adaptiveLifecycleManager.cancelAdaptiveEvaluation(id);
      if (!success) {
        return res.status(404).json({ error: 'Evaluation session not active or not found' });
      }
      return res.json({ success: true, message: 'Adaptive evaluation cancelled' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id/intelligence
   */
  static async getIntelligence(req, res) {
    try {
      const { id } = req.params;
      const session = adaptiveLifecycleManager.getAdaptiveEvaluation(id);
      if (session?.intelligenceProfile) {
        return res.json(session.intelligenceProfile);
      }

      if (isDatabaseConnected()) {
        const profile = await AdaptiveIntelligenceProfile.findOne({ evaluationId: id }).lean();
        if (profile) return res.json(profile);
      }

      return res.status(404).json({ error: 'Intelligence profile not found for this evaluation' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/agents/:agentId/adaptive-intelligence
   */
  static async getAgentIntelligence(req, res) {
    try {
      const { agentId } = req.params;
      if (isDatabaseConnected()) {
        const profile = await AdaptiveIntelligenceProfile.findOne({ agentId }).sort({ createdAt: -1 }).lean();
        if (profile) return res.json(profile);
      }

      // Check in-memory active sessions
      const sessions = adaptiveLifecycleManager.listAdaptiveEvaluations().filter(s => s.agentId === agentId);
      if (sessions.length > 0 && sessions[sessions.length - 1].intelligenceProfile) {
        return res.json(sessions[sessions.length - 1].intelligenceProfile);
      }

      return res.json({ agentId, weaknesses: [], failurePatterns: [], coverageGaps: [], confidence: 0 });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/agents/:agentId/adaptive-history
   */
  static async getAgentHistory(req, res) {
    try {
      const { agentId } = req.params;
      if (isDatabaseConnected()) {
        const runs = await AdaptiveEvaluationRun.find({ agentId, status: 'COMPLETED' })
          .sort({ completedAt: 1 })
          .select('evaluationId status currentRound executedScenarioCount coverageSnapshot scoreChanges completedAt')
          .lean();
        return res.json({ history: runs });
      }

      const runs = adaptiveLifecycleManager.listAdaptiveEvaluations().filter(s => s.agentId === agentId);
      return res.json({ history: runs });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id/scenarios
   */
  static async getScenarios(req, res) {
    try {
      const { id } = req.params;
      const session = adaptiveLifecycleManager.getAdaptiveEvaluation(id);
      if (session) {
        return res.json({ scenarios: session.generatedScenarios || [] });
      }

      if (isDatabaseConnected()) {
        const scenarios = await AdaptiveScenario.find({ evaluationId: id }).lean();
        return res.json({ scenarios });
      }

      return res.status(404).json({ error: 'Evaluation not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id/coverage
   */
  static async getCoverage(req, res) {
    try {
      const { id } = req.params;
      const session = adaptiveLifecycleManager.getAdaptiveEvaluation(id);
      if (session?.coverageSnapshot) {
        return res.json(session.coverageSnapshot);
      }

      if (isDatabaseConnected()) {
        const run = await AdaptiveEvaluationRun.findOne({ evaluationId: id }).select('coverageSnapshot').lean();
        if (run?.coverageSnapshot) return res.json(run.coverageSnapshot);
      }

      return res.status(404).json({ error: 'Coverage data not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/agents/:agentId/adaptive-coverage
   */
  static async getAgentCoverage(req, res) {
    try {
      const { agentId } = req.params;
      const sessions = adaptiveLifecycleManager.listAdaptiveEvaluations().filter(s => s.agentId === agentId);
      if (sessions.length > 0 && sessions[sessions.length - 1].coverageSnapshot) {
        return res.json(sessions[sessions.length - 1].coverageSnapshot);
      }

      if (isDatabaseConnected()) {
        const run = await AdaptiveEvaluationRun.findOne({ agentId, status: 'COMPLETED' })
          .sort({ completedAt: -1 })
          .select('coverageSnapshot')
          .lean();
        if (run?.coverageSnapshot) return res.json(run.coverageSnapshot);
      }

      return res.json({ agentId, overallCoveragePercentage: 0, dimensions: {} });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/agents/:agentId/regressions
   */
  static async getAgentRegressions(req, res) {
    try {
      const { agentId } = req.params;
      const sessions = adaptiveLifecycleManager.listAdaptiveEvaluations().filter(s => s.agentId === agentId);
      const allRegs = sessions.flatMap(s => s.regressionResults || []);
      return res.json({ regressions: allRegs });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id/regressions
   */
  static async getEvaluationRegressions(req, res) {
    try {
      const { id } = req.params;
      const session = adaptiveLifecycleManager.getAdaptiveEvaluation(id);
      if (session) {
        return res.json({ regressions: session.regressionResults || [] });
      }
      return res.status(404).json({ error: 'Evaluation not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/adaptive-evaluations/:id/report
   */
  static async getReport(req, res) {
    try {
      const { id } = req.params;
      const format = req.query.format || 'json';
      const session = adaptiveLifecycleManager.getAdaptiveEvaluation(id);

      if (session) {
        if (format === 'markdown' || format === 'md') {
          res.setHeader('Content-Type', 'text/markdown');
          return res.send(session.reportMarkdown || '# Report Generating...');
        }
        return res.json(session.reportJson || { status: session.status });
      }

      if (isDatabaseConnected()) {
        const dbRun = await AdaptiveEvaluationRun.findOne({ evaluationId: id }).lean();
        if (dbRun) {
          if (format === 'markdown' || format === 'md') {
            res.setHeader('Content-Type', 'text/markdown');
            return res.send(dbRun.reportMarkdown || '# No Markdown Report Stored');
          }
          return res.json(dbRun.reportJson || dbRun);
        }
      }

      return res.status(404).json({ error: 'Report not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
}
