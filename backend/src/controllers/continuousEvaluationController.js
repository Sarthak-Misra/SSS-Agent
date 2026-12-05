import {
  defaultEvaluationScheduler,
  defaultEvaluationQueue,
  defaultEvaluationTriggerService,
  defaultMultiRepoCoordinator,
  defaultRegressionIntelligenceService,
  HistoryService,
  CrossRepoBenchmarkService,
  ContinuousAnalyticsService,
} from '../services/continuous/index.js';

export class ContinuousEvaluationController {
  // ─── Schedule Management ───────────────────────────────────────────────────
  static async createSchedule(req, res) {
    try {
      const schedule = await defaultEvaluationScheduler.createSchedule({
        ...req.body,
        owner: req.user?.email || req.body.owner || 'system',
      });
      return res.status(201).json({ success: true, schedule });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  static async listSchedules(req, res) {
    try {
      const result = await defaultEvaluationScheduler.listSchedules(req.query);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async getSchedule(req, res) {
    try {
      const schedule = await defaultEvaluationScheduler.getSchedule(req.params.id);
      if (!schedule) return res.status(404).json({ error: 'Schedule not found' });
      return res.json({ schedule });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async updateSchedule(req, res) {
    try {
      const updated = await defaultEvaluationScheduler.updateSchedule(
        req.params.id,
        req.body,
        req.user?.email || 'user'
      );
      return res.json({ success: true, schedule: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  static async updateScheduleStatus(req, res) {
    try {
      const { status } = req.body;
      const updated = await defaultEvaluationScheduler.setStatus(
        req.params.id,
        status,
        req.user?.email || 'user'
      );
      return res.json({ success: true, schedule: updated });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  static async deleteSchedule(req, res) {
    try {
      const result = await defaultEvaluationScheduler.deleteSchedule(
        req.params.id,
        req.user?.email || 'user'
      );
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async triggerSchedule(req, res) {
    try {
      const schedule = await defaultEvaluationScheduler.getSchedule(req.params.id);
      if (!schedule) return res.status(404).json({ error: 'Schedule not found' });

      const job = await defaultEvaluationScheduler._triggerSchedule(schedule);
      return res.status(202).json({ success: true, message: 'Schedule triggered', job });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // ─── Queue Management ───────────────────────────────────────────────────────
  static async listQueue(req, res) {
    try {
      const result = await defaultEvaluationQueue.listJobs(req.query);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async getQueueJob(req, res) {
    try {
      const job = await defaultEvaluationQueue.getJob(req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found' });
      return res.json({ job });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async cancelQueueJob(req, res) {
    try {
      const { reason } = req.body || {};
      const job = await defaultEvaluationQueue.cancelJob(req.params.id, reason);
      return res.json({ success: true, job });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // ─── Triggers ──────────────────────────────────────────────────────────────
  static async triggerManual(req, res) {
    try {
      const job = await defaultEvaluationTriggerService.triggerManual({
        ...req.body,
        userId: req.user?.email || 'user',
      });
      return res.status(202).json({ success: true, job });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  static async triggerRepoChange(req, res) {
    try {
      const result = await defaultEvaluationTriggerService.triggerRepoChange(req.body);
      return res.status(202).json({ success: true, result });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // ─── Multi-Repository Batch ────────────────────────────────────────────────
  static async createBatch(req, res) {
    try {
      const batch = await defaultMultiRepoCoordinator.createBatch(req.body);
      return res.status(202).json({ success: true, batch });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  static async listBatches(req, res) {
    try {
      const result = await defaultMultiRepoCoordinator.listBatches(req.query);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async getBatch(req, res) {
    try {
      const batch = await defaultMultiRepoCoordinator.getBatch(req.params.id);
      if (!batch) return res.status(404).json({ error: 'Batch not found' });
      return res.json({ batch });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async cancelBatch(req, res) {
    try {
      const batch = await defaultMultiRepoCoordinator.cancelBatch(req.params.id, req.body.reason);
      return res.json({ success: true, batch });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // ─── Regressions ───────────────────────────────────────────────────────────
  static async listRegressions(req, res) {
    try {
      const result = await defaultRegressionIntelligenceService.listRegressions(req.query);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async getRegression(req, res) {
    try {
      const record = await defaultRegressionIntelligenceService.getRegression(req.params.id);
      if (!record) return res.status(404).json({ error: 'Regression record not found' });
      return res.json({ regression: record });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  // ─── History & Comparisons ─────────────────────────────────────────────────
  static async listHistory(req, res) {
    try {
      const result = await HistoryService.listEvaluationHistory(req.query);
      return res.json(result);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async compareEvaluations(req, res) {
    try {
      const { evalId1, evalId2 } = req.query;
      if (!evalId1 || !evalId2) {
        return res.status(400).json({ error: 'Both evalId1 and evalId2 query parameters are required' });
      }
      const comparison = await HistoryService.compareEvaluations(evalId1, evalId2);
      return res.json(comparison);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  static async compareRepositories(req, res) {
    try {
      const agentIds = typeof req.query.agentIds === 'string'
        ? req.query.agentIds.split(',')
        : req.query.agentIds || [];
      const suiteId = req.query.suiteId || 'SUITE_CORE_RELIABILITY_V1';

      const result = await CrossRepoBenchmarkService.compareRepositories(agentIds, suiteId);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // ─── Analytics ─────────────────────────────────────────────────────────────
  static async getOverviewMetrics(req, res) {
    try {
      const metrics = await ContinuousAnalyticsService.getOverviewMetrics();
      return res.json(metrics);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  static async getTrends(req, res) {
    try {
      const trends = await ContinuousAnalyticsService.getTimeSeriesTrends(req.query);
      return res.json({ trends });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
}
