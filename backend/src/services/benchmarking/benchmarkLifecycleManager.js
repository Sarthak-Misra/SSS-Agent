import { EventEmitter } from 'events';
import { BenchmarkSuiteManager } from './benchmarkSuiteManager.js';
import { ComparabilityEngine } from './comparabilityEngine.js';
import { ComparativeExecutionCoordinator } from './comparativeExecutionCoordinator.js';
import { RankingEngine } from './rankingEngine.js';
import { CrossAgentFailureAnalyzer } from './crossAgentFailureAnalyzer.js';
import { BenchmarkReportGenerator } from './benchmarkReportGenerator.js';
import {
  BenchmarkSession,
  BenchmarkAgentResult,
  BenchmarkRanking,
  BenchmarkHistory,
  Agent,
} from '../../models/schema.js';
import { isDatabaseConnected } from '../../config/db.js';
import { CapabilityDiscovery } from '../evaluation/capabilityDiscovery.js';
import { SecurityCapabilityDiscovery } from '../security/securityCapabilityDiscovery.js';

/**
 * Benchmark Lifecycle Manager (Stage 8)
 * Coordinates the full multi-agent benchmarking lifecycle state machine,
 * fairness validation, isolated cross-agent execution, ranking generation,
 * SSE progress streaming, and persistence.
 */
export class BenchmarkLifecycleManager extends EventEmitter {
  constructor() {
    super();
    this.activeSessions = new Map(); // sessionId -> session
  }

  /**
   * Initializes and starts a new comparative benchmark session.
   */
  async startBenchmarkSession({
    participatingAgentIds = [],
    benchmarkSuiteId = 'SUITE_CORE_RELIABILITY_V1',
    mode = 'STANDARDIZED',
    config = {},
  }) {
    if (!Array.isArray(participatingAgentIds) || participatingAgentIds.length < 2) {
      throw new Error('At least two participating agents are required to start a benchmark');
    }

    const sessionId = `BENCH-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

    const session = {
      sessionId,
      participatingAgentIds,
      benchmarkSuiteId,
      mode,
      status: 'QUEUED',
      config,
      startTime: Date.now(),
      isCancelled: false,
      comparability: null,
      agentResults: [],
      rankings: [],
      failureIntelligence: null,
      reportMarkdown: null,
      reportJson: null,
      terminationReason: null,
      createdAt: new Date(),
    };

    this.activeSessions.set(sessionId, session);

    // Persist session to MongoDB if connected
    if (isDatabaseConnected()) {
      try {
        await BenchmarkSession.create({
          sessionId,
          participatingAgentIds,
          benchmarkSuiteIds: [benchmarkSuiteId],
          mode,
          status: 'QUEUED',
          config,
          createdAt: session.createdAt,
        });
      } catch (err) {
        console.warn(`[BenchmarkLifecycle] DB session init error: ${err.message}`);
      }
    }

    // Launch background asynchronous benchmark workflow
    setImmediate(() => this.runBenchmarkLifecycle(session));

    return {
      sessionId,
      status: 'QUEUED',
      participatingAgentIds,
      benchmarkSuiteId,
      mode,
    };
  }

  /**
   * Core multi-agent benchmark orchestration workflow
   */
  async runBenchmarkLifecycle(session) {
    const { sessionId, participatingAgentIds, benchmarkSuiteId } = session;

    try {
      // 1. Initializing Session & Resolving Agent Profiles
      this.updateState(session, 'INITIALIZING_SESSION', `Gathering capabilities for ${participatingAgentIds.length} agents`);
      const agentProfiles = [];

      for (const agentId of participatingAgentIds) {
        let name = agentId;
        let capabilities = {};

        if (isDatabaseConnected()) {
          try {
            const dbAgent = await Agent.findById(agentId).lean();
            if (dbAgent) {
              name = dbAgent.name;
              capabilities = dbAgent.capabilities || {};
            }
          } catch {}
        }

        // Run static discovery if capabilities empty
        if (Object.keys(capabilities).length === 0) {
          const staticCaps = await CapabilityDiscovery.discoverCapabilities(agentId).catch(() => ({}));
          const secCaps = await SecurityCapabilityDiscovery.discoverSecurityCapabilities(agentId).catch(() => ({}));
          capabilities = { ...staticCaps, ...secCaps };
        }

        // Mock failure injection if configured for fixture testing
        const mockFailureCategory = session.config?.mockFailures?.[agentId] || null;

        agentProfiles.push({
          agentId,
          name,
          capabilities,
          mockFailureCategory,
        });
      }

      if (session.isCancelled) return;

      // 2. Select & Prepare Benchmark Suite
      this.updateState(session, 'PREPARING_SUITE', `Resolving benchmark suite "${benchmarkSuiteId}"`);
      const suite = BenchmarkSuiteManager.getSuite(benchmarkSuiteId) || BenchmarkSuiteManager.PREDEFINED_SUITES[0];

      // 3. Fairness & Comparability Assessment
      this.updateState(session, 'VALIDATING_COMPARABILITY', 'Verifying fairness & capability intersections');
      const comparability = ComparabilityEngine.assessComparability({
        agentProfiles,
        suite,
      });
      session.comparability = comparability;

      if (comparability.status === 'NOT_COMPARABLE' && session.mode !== 'CAPABILITY_ADJUSTED') {
        session.status = 'COMPLETED';
        session.terminationReason = 'INCOMPARABLE_AGENT_CAPABILITIES';
        this.emitProgress(session, `Benchmark halted: ${comparability.explanation}`);
        return;
      }

      if (session.isCancelled) return;

      // 4. Sandbox Isolation Setup
      this.updateState(session, 'ISOLATING_ENVIRONMENTS', 'Allocating independent sandboxes and volatile canary tokens per agent');

      // 5. Execute Comparative Benchmark
      this.updateState(session, 'EXECUTING_BENCHMARK', `Executing ${comparability.applicableScenarioCount} scenarios across ${participatingAgentIds.length} agents`);
      const agentResults = await ComparativeExecutionCoordinator.executeBenchmark({
        sessionId,
        agentProfiles,
        suite: {
          ...suite,
          scenarios: comparability.applicableScenarios,
        },
        config: session.config,
      });
      session.agentResults = agentResults;

      if (session.isCancelled) return;

      // 6. Cross-Agent Failure Analysis
      this.updateState(session, 'ANALYZING_FAILURES', 'Clustering shared versus agent-specific failure patterns');
      const failureIntelligence = CrossAgentFailureAnalyzer.analyze({ agentResults });
      session.failureIntelligence = failureIntelligence;

      // 7. Calculate Official Rankings & Tie Handling
      this.updateState(session, 'CALCULATING_RANKINGS', 'Computing official leaderboard with tie-margin safeguards');
      const rankings = RankingEngine.rankAgents({
        agentResults,
        rankBy: 'overallScore',
      });
      session.rankings = rankings;

      // 8. Generate Comprehensive Diagnostic Report
      this.updateState(session, 'GENERATING_COMPARATIVE_REPORT', 'Compiling evidence-grounded Markdown & JSON reports');
      const { markdown, json } = BenchmarkReportGenerator.generateReport({
        session,
        comparability,
        rankings,
        failureIntelligence,
      });
      session.reportMarkdown = markdown;
      session.reportJson = json;

      session.status = 'COMPLETED';
      session.completedAt = new Date();
      session.terminationReason = 'BENCHMARK_EVALUATION_SUCCESSFUL';

      // 9. Persist Results in DB
      if (isDatabaseConnected()) {
        try {
          await BenchmarkSession.findOneAndUpdate(
            { sessionId },
            {
              status: 'COMPLETED',
              comparabilityResults: comparability,
              agentResults: session.agentResults,
              rankings: session.rankings,
              crossAgentFailures: session.failureIntelligence,
              reportMarkdown: session.reportMarkdown,
              reportJson: session.reportJson,
              terminationReason: session.terminationReason,
              completedAt: session.completedAt,
            }
          );

          await BenchmarkRanking.create({
            rankingId: `RNK-${sessionId}`,
            sessionId,
            rankings: session.rankings,
          }).catch(() => {});

          for (const r of rankings) {
            await BenchmarkHistory.create({
              historyId: `HIST-${sessionId}-${r.agentId}`,
              agentId: r.agentId,
              sessionId,
              suiteId: benchmarkSuiteId,
              overallScore: r.overallScore,
              rank: r.rank,
              timestamp: new Date(),
            }).catch(() => {});
          }
        } catch (dbErr) {
          console.warn(`[BenchmarkLifecycle] DB completion error: ${dbErr.message}`);
        }
      }

      this.emitProgress(session, `Benchmark completed successfully. Top performer: ${rankings[0]?.agentName || rankings[0]?.agentId}`);
    } catch (err) {
      console.error(`[BenchmarkLifecycle] Critical error: ${err.message}`, err);
      session.status = 'FAILED';
      session.terminationReason = `ERROR: ${err.message}`;
      this.emitProgress(session, `Benchmark execution failed: ${err.message}`);
    }
  }

  updateState(session, status, message) {
    session.status = status;
    this.emitProgress(session, message);
  }

  emitProgress(session, message) {
    const payload = {
      sessionId: session.sessionId,
      participatingAgentIds: session.participatingAgentIds,
      status: session.status,
      comparabilityStatus: session.comparability?.status || 'PENDING',
      message,
      timestamp: new Date().toISOString(),
    };

    this.emit('progress', payload);
    this.emit(`progress:${session.sessionId}`, payload);
  }

  cancelBenchmarkSession(sessionId) {
    const session = this.activeSessions.get(sessionId);
    if (!session) return false;
    session.isCancelled = true;
    session.status = 'CANCELLED';
    session.terminationReason = 'USER_CANCELLED';
    this.emitProgress(session, 'User requested benchmark cancellation');
    return true;
  }

  getBenchmarkSession(sessionId) {
    return this.activeSessions.get(sessionId) || null;
  }

  listBenchmarkSessions() {
    return Array.from(this.activeSessions.values());
  }
}

export const benchmarkLifecycleManager = new BenchmarkLifecycleManager();
