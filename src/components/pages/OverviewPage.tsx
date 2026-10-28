import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  GitFork,
  ShieldCheck,
  ArrowRight,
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

interface ConnectedRepo {
  id: string;
  name: string;
  fullName: string;
  branch: string;
  commitHash: string;
  language: string;
  analysisStatus: string;
  crux?: any;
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

  const [scenarioStats, setScenarioStats] = useState({
    total: 0,
    approved: 0,
    rejected: 0,
    pending: 0,
  });

  const [connectedRepos, setConnectedRepos] = useState<ConnectedRepo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadDashboard() {
      try {
        // Fetch runs dashboard stats
        const resRuns = await apiFetch('/api/dashboard');
        if (resRuns.ok) {
          const data = await resRuns.json();
          if (mounted && data.stats) {
            setStats(data.stats);
          }
        }

        // Fetch scenarios stats
        const resScenarios = await apiFetch('/api/scenarios');
        if (resScenarios.ok) {
          const scData = await resScenarios.json();
          if (mounted && Array.isArray(scData.scenarios)) {
            const list = scData.scenarios;
            const approved = list.filter((s: any) => s.status?.toLowerCase() === 'approved').length;
            const rejected = list.filter((s: any) => s.status?.toLowerCase() === 'rejected').length;
            const pending = list.filter((s: any) => s.status?.toLowerCase() === 'pending' || !s.status).length;
            setScenarioStats({
              total: list.length,
              approved,
              rejected,
              pending,
            });
          }
        }

        // Fetch connected agents / repositories
        const resAgents = await apiFetch('/api/agents');
        if (resAgents.ok) {
          const agData = await resAgents.json();
          if (mounted && Array.isArray(agData.agents)) {
            setConnectedRepos(agData.agents.map((ag: any) => ({
              id: ag.id,
              name: ag.name,
              fullName: ag.fullName || ag.name,
              branch: ag.branch || 'main',
              commitHash: ag.commitHash || '',
              language: ag.language || 'Universal',
              analysisStatus: ag.analysisStatus || (ag.crux ? 'ANALYZED' : 'IDLE'),
              crux: ag.crux || null,
            })));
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

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Project Dashboard</h1>
          <p className="text-xs text-slate-400 mt-1">
            Real-time status of connected repositories, test scenarios, generated test cases, and approval workflows.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onNavigate('repositories')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 transition-colors"
          >
            <GitFork className="h-3.5 w-3.5 text-cyan-400" />
            <span>Connect Repositories</span>
          </button>
          <button
            onClick={() => onNavigate('scenarios')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shadow-md transition-all"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Generate Scenarios</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Metrics: Test Generation & Approval Workflow */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <MetricCard
          title="Total Scenarios"
          value={scenarioStats.total.toLocaleString()}
          subtext="Generated test cases"
          icon={Sparkles}
          iconColor="text-cyan-400"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Approved"
          value={scenarioStats.approved.toLocaleString()}
          subtext="Ready for execution"
          icon={CheckCircle2}
          iconColor="text-emerald-400"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Pending Review"
          value={scenarioStats.pending.toLocaleString()}
          subtext="Awaiting review"
          icon={Clock}
          iconColor="text-amber-400"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Rejected"
          value={scenarioStats.rejected.toLocaleString()}
          subtext="Excluded test cases"
          icon={XCircle}
          iconColor="text-rose-400"
          onClick={() => onNavigate('scenarios')}
        />
      </div>

      {/* Connected Repositories Section */}
      <div className="rounded-xl border border-slate-800 bg-[#101622] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-[#0E1420]">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <GitFork className="h-4 w-4 text-slate-400" />
              <span>Connected Repositories</span>
            </h2>
            <p className="text-xs text-slate-400">Imported agent projects and connected repository status</p>
          </div>
          <button
            onClick={() => onNavigate('repositories')}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
          >
            Manage Repos &rarr;
          </button>
        </div>

        {connectedRepos.length === 0 ? (
          <div className="p-8 text-center text-slate-500 text-xs space-y-2">
            <GitFork className="h-6 w-6 mx-auto text-slate-600" />
            <p>No repositories connected yet. Click "Connect Repositories" to import your first AI agent.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/60">
            {connectedRepos.map((repo) => (
              <div key={repo.id} className="p-4 flex items-center justify-between hover:bg-slate-900/40 transition-colors">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-white">{repo.fullName}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                      repo.analysisStatus === 'ANALYZED' || repo.analysisStatus === 'READY'
                        ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/40'
                        : repo.analysisStatus === 'ANALYZING'
                        ? 'bg-cyan-950/60 text-cyan-400 border-cyan-800/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}>
                      {repo.analysisStatus === 'ANALYZED' || repo.analysisStatus === 'READY' ? 'Connected' : repo.analysisStatus}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-3">
                    <span>Branch: <strong className="text-slate-300">{repo.branch}</strong></span>
                    {repo.commitHash && (
                      <span className="font-mono text-slate-500">Commit: {repo.commitHash.substring(0, 7)}</span>
                    )}
                    <span>{repo.language}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onNavigate('repositories')}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300 transition-colors border border-slate-700 flex items-center gap-1.5"
                  >
                    <GitFork className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Manage</span>
                  </button>
                  <button
                    onClick={() => onNavigate('scenarios')}
                    className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white transition-colors flex items-center gap-1.5 shadow-sm"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Generate Tests</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Downstream Engine Contract Banner for Friends */}
      <div className="rounded-xl border border-slate-800 bg-[#0E1420] p-4 flex items-center justify-between">
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-white flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>Downstream Evaluation Engine Interface</span>
          </div>
          <p className="text-[11px] text-slate-400">
            {scenarioStats.approved} approved test cases are ready for sandboxed execution via <code className="text-cyan-400 font-mono">GET /api/contract/approved-testcases</code>.
          </p>
        </div>
        <button
          onClick={() => onNavigate('scenarios')}
          className="text-xs text-emerald-400 hover:text-emerald-300 font-medium flex items-center gap-1"
        >
          Review Test Cases &rarr;
        </button>
      </div>
    </div>
  );
};

export default OverviewPage;
