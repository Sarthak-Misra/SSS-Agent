import { benchmarkLifecycleManager, BenchmarkSuiteManager } from '../services/benchmarking/index.js';
import {
  BenchmarkSession,
  BenchmarkAgentResult,
  BenchmarkRanking,
  BenchmarkHistory,
} from '../models/schema.js';
import { isDatabaseConnected } from '../config/db.js';

export class BenchmarkController {
  /**
   * POST /api/benchmarks
   * Starts a new comparative benchmark session.
   */
  static async startBenchmark(req, res) {
    try {
      const {
        participatingAgentIds = [],
        benchmarkSuiteId = 'SUITE_CORE_RELIABILITY_V1',
        mode = 'STANDARDIZED',
        config = {},
      } = req.body || {};

      if (!Array.isArray(participatingAgentIds) || participatingAgentIds.length < 2) {
        return res.status(400).json({ error: 'At least two participating agents are required to start a benchmark' });
      }

      const session = await benchmarkLifecycleManager.startBenchmarkSession({
        participatingAgentIds,
        benchmarkSuiteId,
        mode,
        config,
      });

      return res.status(202).json({
        success: true,
        sessionId: session.sessionId,
        status: session.status,
        participatingAgentIds: session.participatingAgentIds,
        benchmarkSuiteId: session.benchmarkSuiteId,
        mode: session.mode,
        message: 'Benchmark session started in background',
      });
    } catch (err) {
      console.error('[BenchmarkController.startBenchmark]', err);
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks
   * Lists benchmark sessions.
   */
  static async listBenchmarks(req, res) {
    try {
      const { agentId, limit = 20, page = 1 } = req.query;
      const memList = benchmarkLifecycleManager.listBenchmarkSessions();

      if (isDatabaseConnected()) {
        try {
          const query = agentId ? { participatingAgentIds: agentId } : {};
          const skip = (Number(page) - 1) * Number(limit);
          const [dbList, total] = await Promise.all([
            BenchmarkSession.find(query)
              .sort({ createdAt: -1 })
              .skip(skip)
              .limit(Number(limit))
              .lean(),
            BenchmarkSession.countDocuments(query),
          ]);

          const dbIds = new Set(dbList.map(d => d.sessionId));
          const activeMatches = memList.filter(m => (!agentId || m.participatingAgentIds.includes(agentId)) && !dbIds.has(m.sessionId));
          const merged = [...activeMatches, ...dbList];

          return res.json({
            sessions: merged,
            total: total + activeMatches.length,
            page: Number(page),
            limit: Number(limit),
          });
        } catch (dbErr) {
          console.warn('[BenchmarkController.listBenchmarks] DB error, using memory fallback:', dbErr.message);
        }
      }

      const filtered = agentId ? memList.filter(m => m.participatingAgentIds.includes(agentId)) : memList;
      return res.json({
        sessions: filtered,
        total: filtered.length,
        page: 1,
        limit: Number(limit),
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks/:id
   * Retrieves single benchmark session details.
   */
  static async getBenchmark(req, res) {
    try {
      const { id } = req.params;
      const memSession = benchmarkLifecycleManager.getBenchmarkSession(id);
      if (memSession) {
        return res.json(memSession);
      }

      if (isDatabaseConnected()) {
        const dbSession = await BenchmarkSession.findOne({ sessionId: id }).lean();
        if (dbSession) {
          return res.json(dbSession);
        }
      }

      return res.status(404).json({ error: 'Benchmark session not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks/:id/progress
   * SSE stream for real-time benchmark lifecycle progress.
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

    benchmarkLifecycleManager.on(`progress:${id}`, onProgress);

    // Initial heartbeat
    const current = benchmarkLifecycleManager.getBenchmarkSession(id);
    if (current) {
      res.write(`data: ${JSON.stringify({ sessionId: id, status: current.status, comparabilityStatus: current.comparability?.status })}\n\n`);
    }

    req.on('close', () => {
      benchmarkLifecycleManager.off(`progress:${id}`, onProgress);
    });
  }

  /**
   * POST /api/benchmarks/:id/cancel
   * Cancels an active benchmark session.
   */
  static async cancelBenchmark(req, res) {
    try {
      const { id } = req.params;
      const success = benchmarkLifecycleManager.cancelBenchmarkSession(id);
      if (!success) {
        return res.status(404).json({ error: 'Benchmark session not active or not found' });
      }
      return res.json({ success: true, message: 'Benchmark session cancelled' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmark-suites
   * Lists available benchmark suites.
   */
  static async listSuites(req, res) {
    try {
      const suites = BenchmarkSuiteManager.listSuites({
        capabilityFilter: req.query.capability || null,
      });
      return res.json({ suites });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmark-suites/:id
   * Retrieves benchmark suite details.
   */
  static async getSuite(req, res) {
    try {
      const suite = BenchmarkSuiteManager.getSuite(req.params.id);
      if (!suite) {
        return res.status(404).json({ error: 'Benchmark suite not found' });
      }
      return res.json(suite);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks/:id/results
   * Retrieves agent results for a session.
   */
  static async getResults(req, res) {
    try {
      const { id } = req.params;
      const session = benchmarkLifecycleManager.getBenchmarkSession(id);
      if (session?.agentResults) {
        return res.json({ results: session.agentResults });
      }

      if (isDatabaseConnected()) {
        const dbResults = await BenchmarkAgentResult.find({ sessionId: id }).lean();
        if (dbResults && dbResults.length > 0) {
          return res.json({ results: dbResults });
        }
      }

      return res.status(404).json({ error: 'Benchmark results not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks/:id/rankings
   * Retrieves official rankings leaderboard.
   */
  static async getRankings(req, res) {
    try {
      const { id } = req.params;
      const session = benchmarkLifecycleManager.getBenchmarkSession(id);
      if (session?.rankings) {
        return res.json({ rankings: session.rankings });
      }

      if (isDatabaseConnected()) {
        const dbRank = await BenchmarkRanking.findOne({ sessionId: id }).lean();
        if (dbRank?.rankings) {
          return res.json({ rankings: dbRank.rankings });
        }
      }

      return res.status(404).json({ error: 'Rankings not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks/:id/failure-analysis
   */
  static async getFailureAnalysis(req, res) {
    try {
      const { id } = req.params;
      const session = benchmarkLifecycleManager.getBenchmarkSession(id);
      if (session?.failureIntelligence) {
        return res.json(session.failureIntelligence);
      }

      if (isDatabaseConnected()) {
        const dbSession = await BenchmarkSession.findOne({ sessionId: id }).select('crossAgentFailures').lean();
        if (dbSession?.crossAgentFailures) {
          return res.json(dbSession.crossAgentFailures);
        }
      }

      return res.status(404).json({ error: 'Failure analysis not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/agents/:agentId/benchmark-history
   */
  static async getAgentHistory(req, res) {
    try {
      const { agentId } = req.params;
      if (isDatabaseConnected()) {
        const history = await BenchmarkHistory.find({ agentId }).sort({ timestamp: -1 }).lean();
        return res.json({ history });
      }
      return res.json({ history: [] });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  /**
   * GET /api/benchmarks/:id/report
   */
  static async getReport(req, res) {
    try {
      const { id } = req.params;
      const format = req.query.format || 'json';
      const session = benchmarkLifecycleManager.getBenchmarkSession(id);

      if (session) {
        if (format === 'markdown' || format === 'md') {
          res.setHeader('Content-Type', 'text/markdown');
          return res.send(session.reportMarkdown || '# Report Generating...');
        }
        return res.json(session.reportJson || { status: session.status });
      }

      if (isDatabaseConnected()) {
        const dbSession = await BenchmarkSession.findOne({ sessionId: id }).lean();
        if (dbSession) {
          if (format === 'markdown' || format === 'md') {
            res.setHeader('Content-Type', 'text/markdown');
            return res.send(dbSession.reportMarkdown || '# No Report Stored');
          }
          return res.json(dbSession.reportJson || dbSession);
        }
      }

      return res.status(404).json({ error: 'Report not found' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }
}
