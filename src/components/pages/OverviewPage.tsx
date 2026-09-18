import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  XCircle,
  TrendingDown,
  ArrowUpRight,
  Flame,
  Activity,
  Play,
} from 'lucide-react';
import { MetricCard } from '../common/MetricCard';
import { StatusBadge } from '../common/Badge';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface OverviewPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectRun: (runId: string) => void;
}

interface DashboardStats {
  totalAgents: number;
  totalTestRuns: number;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  criticalFailures: number;
  reliabilityScore: number | null;
}

interface RecentRun {
  id: string;
  testRunId: string;
  agentName: string;
  agentVersion: string;
  scenarioTitle: string;
  totalScenarios: number;
  passedScenarios: number;
  failedScenarios: number;
  reliabilityScore: number;
  status: string;
  createdAt: string;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ onNavigate, onSelectRun }) => {
  const [stats, setStats] = useState<DashboardStats>({
    totalAgents: 0,
    totalTestRuns: 0,
    totalTests: 0,
    passedTests: 0,
    failedTests: 0,
    criticalFailures: 0,
    reliabilityScore: null,
  });
  const [recentRuns, setRecentRuns] = useState<RecentRun[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadDashboard() {
      try {
        const res = await apiFetch('/api/dashboard');
        if (res.ok) {
          const data = await res.json();
          if (mounted && data.stats) {
            setStats(data.stats);
            setRecentRuns(data.recentRuns || []);
          }
        }
      } catch (err) {
        console.warn('[OverviewPage] Failed to fetch dashboard data:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadDashboard();
    return () => { mounted = false; };
  }, []);

  const hasData = stats.totalTestRuns > 0 || recentRuns.length > 0;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Overview</h1>
        <p className="text-xs text-slate-400 mt-1">
          Real-time reliability metrics, failure distribution, and regression tracking across agent versions.
        </p>
      </div>

      {/* Top 6 KPI Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <MetricCard
          title="Reliability Score"
          value={stats.reliabilityScore !== null ? `${stats.reliabilityScore}%` : 'N/A'}
          subtext={hasData ? "Target: 95.0%" : "No tests yet"}
          onClick={() => onNavigate('reliability')}
        />
        <MetricCard
          title="Total Agents"
          value={stats.totalAgents.toLocaleString()}
          subtext="Configured agents"
          onClick={() => onNavigate('agents')}
        />
        <MetricCard
          title="Tests Executed"
          value={stats.totalTests.toLocaleString()}
          subtext="Total test cases"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Passed"
          value={stats.passedTests.toLocaleString()}
          subtext={stats.totalTests > 0 ? `${Math.round((stats.passedTests / stats.totalTests) * 100)}% success` : "0%"}
          icon={CheckCircle2}
          iconColor="text-emerald-400"
        />
        <MetricCard
          title="Failed"
          value={stats.failedTests.toLocaleString()}
          subtext={stats.totalTests > 0 ? `${Math.round((stats.failedTests / stats.totalTests) * 100)}% error rate` : "0%"}
          icon={XCircle}
          iconColor="text-rose-400"
          onClick={() => onNavigate('failures')}
        />
        <MetricCard
          title="Critical Failures"
          value={stats.criticalFailures}
          subtext="Safety breaches"
          icon={Flame}
          iconColor="text-rose-500"
          onClick={() => onNavigate('failures')}
        />
      </div>

      {!hasData && !loading && (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-10 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400">
            <Activity className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No test runs or reliability data available yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Execute test scenarios inside the sandbox to generate live reliability metrics, execution logs, and failure analyses.
            </p>
          </div>
          <div>
            <button
              onClick={() => onNavigate('scenarios')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors"
            >
              <Play className="h-3.5 w-3.5" />
              View Test Scenarios
            </button>
          </div>
        </div>
      )}

      {hasData && (
        /* Recent Test Runs Table */
        <div className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-[#0E1420]">
            <div>
              <h2 className="text-sm font-semibold text-white">Recent Test Runs</h2>
              <p className="text-xs text-slate-400">Latest executed suites from MongoDB Atlas</p>
            </div>
            <button
              onClick={() => onNavigate('runs')}
              className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
            >
              Go to Test Runs &rarr;
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-[#0A0E18] text-[11px] uppercase tracking-wider text-slate-400 font-semibold border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-4">Run ID</th>
                  <th className="py-2.5 px-3">Agent</th>
                  <th className="py-2.5 px-3">Version</th>
                  <th className="py-2.5 px-3">Scenarios</th>
                  <th className="py-2.5 px-3">Passed</th>
                  <th className="py-2.5 px-3">Failed</th>
                  <th className="py-2.5 px-3">Reliability</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {recentRuns.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-4 font-semibold text-cyan-400">{run.testRunId || run.id}</td>
                    <td className="py-3 px-3 font-sans text-slate-200">{run.agentName}</td>
                    <td className="py-3 px-3 text-slate-400">{run.agentVersion}</td>
                    <td className="py-3 px-3">{run.totalScenarios ?? (run as any).total ?? 0}</td>
                    <td className="py-3 px-3 text-emerald-400">{run.passedScenarios ?? (run as any).passed ?? 0}</td>
                    <td className="py-3 px-3 text-rose-400">{run.failedScenarios ?? (run as any).failed ?? 0}</td>
                    <td className="py-3 px-3">
                      <span className={`font-bold ${run.reliabilityScore >= 90 ? 'text-emerald-400' : run.reliabilityScore >= 75 ? 'text-amber-400' : 'text-rose-400'}`}>
                        {run.reliabilityScore}%
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <StatusBadge status={run.status.toLowerCase() as any} />
                    </td>
                    <td className="py-3 px-4 font-sans text-slate-400">
                      {new Date(run.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-3 text-right font-sans">
                      <button
                        onClick={() => onSelectRun(run.id)}
                        className="text-xs text-cyan-400 hover:text-cyan-300 font-medium"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default OverviewPage;
