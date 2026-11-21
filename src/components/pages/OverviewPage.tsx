import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  GitFork,
  ShieldCheck,
  ArrowRight,
} from 'lucide-react';
import { MetricCard } from '../common/MetricCard';
import { StatusBadge } from '../common/Badge';
import { EmptyState } from '../common/EmptyState';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface OverviewPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectRun: (runId: string) => void;
  onSelectProject?: (projectId: string) => void;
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
  updatedAt?: string;
  crux?: any;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ onNavigate, onSelectRun: _onSelectRun, onSelectProject }) => {
  const [_stats, setStats] = useState<DashboardStats>({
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
        const resRuns = await apiFetch('/api/dashboard');
        if (resRuns.ok) {
          const data = await resRuns.json();
          if (mounted && data.stats) {
            setStats(data.stats);
          }
        }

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

        const resAgents = await apiFetch('/api/agents');
        if (resAgents.ok) {
          const agData = await resAgents.json();
          if (mounted && Array.isArray(agData.agents)) {
            setConnectedRepos(
              agData.agents.map((ag: any) => ({
                id: ag.id || ag._id || ag.agentId,
                name: ag.name,
                fullName: ag.fullName || ag.name,
                branch: ag.branch || 'main',
                commitHash: ag.commitHash || '',
                language: ag.language || ag.runtime || 'Universal',
                analysisStatus: ag.analysisStatus || (ag.status === 'READY' ? 'Ready' : ag.status || 'Ready'),
                updatedAt: ag.updatedAt || 'Recently',
                crux: ag.crux || null,
              }))
            );
          }
        }
      } catch (err) {
        console.warn('[OverviewPage] Failed to fetch dashboard data:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    loadDashboard();
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">Project Dashboard</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Monitor agent reliability, evaluations, failures, and regression trends.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => onNavigate('repositories')}
            className="btn-secondary inline-flex items-center gap-1.5"
          >
            <GitFork className="h-3.5 w-3.5 text-[#00D4FF]" />
            <span>Connect Repository</span>
          </button>
          <button
            onClick={() => {
              if (connectedRepos.length > 0 && onSelectProject) {
                onSelectProject(connectedRepos[0].id);
              }
              onNavigate('scenarios');
            }}
            className="btn-ai-primary inline-flex items-center gap-1.5"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Generate Scenarios</span>
          </button>
        </div>
      </div>

      {/* KPI Section */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <MetricCard
          title="Total Scenarios"
          value={scenarioStats.total.toLocaleString()}
          subtext="Generated test cases"
          icon={Sparkles}
          iconColor="text-[#8B5CF6]"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Approved"
          value={scenarioStats.approved.toLocaleString()}
          subtext="Ready for execution"
          icon={CheckCircle2}
          iconColor="text-[#34D399]"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Pending Review"
          value={scenarioStats.pending.toLocaleString()}
          subtext="Awaiting verification"
          icon={Clock}
          iconColor="text-[#FBBF24]"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Rejected"
          value={scenarioStats.rejected.toLocaleString()}
          subtext="Excluded test cases"
          icon={XCircle}
          iconColor="text-[#FB4D6A]"
          onClick={() => onNavigate('scenarios')}
        />
      </div>

      {/* Connected Repositories Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#F5F7FF] flex items-center gap-2">
            <span>Connected Repositories</span>
            <span className="text-xs font-normal text-[#64748B]">({connectedRepos.length})</span>
          </h2>
          {connectedRepos.length > 0 && (
            <button
              onClick={() => onNavigate('repositories')}
              className="text-xs text-[#00D4FF] hover:text-[#38BDF8] font-medium flex items-center gap-1 transition-colors"
            >
              <span>Manage Repositories</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>

        {connectedRepos.length === 0 && !loading ? (
          <EmptyState
            icon={GitFork}
            title="No repositories connected"
            description="Connect an AI agent repository to begin generating evaluation scenarios."
            action={{
              label: 'Connect Repository',
              icon: GitFork,
              onClick: () => onNavigate('repositories'),
            }}
          />
        ) : (
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#111827] text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider border-b border-[#202B40]">
                  <tr>
                    <th className="py-2.5 px-4">Repository</th>
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-4">Agent Runtime</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Last Synced</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202B40]/60 text-slate-300">
                  {connectedRepos.map((repo) => (
                    <tr key={repo.id} className="hover:bg-[#111827]/60 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <GitFork className="h-4 w-4 text-[#64748B] flex-shrink-0" />
                          <span className="font-semibold text-white truncate max-w-[200px]">{repo.fullName}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#94A3B8]">{repo.branch}</td>
                      <td className="py-3 px-4 text-[11px] text-[#94A3B8]">{repo.language}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={repo.analysisStatus} size="xs" />
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[#64748B]">{repo.updatedAt || 'Recently'}</td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => {
                              if (onSelectProject) {
                                onSelectProject(repo.id);
                              }
                              onNavigate('scenarios');
                            }}
                            className="px-2.5 py-1 rounded-md bg-[rgba(139,92,246,0.10)] hover:bg-[rgba(139,92,246,0.20)] text-[#8B5CF6] text-[11px] font-medium border border-[rgba(139,92,246,0.25)] transition-colors inline-flex items-center gap-1"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>Generate Tests</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Downstream Evaluation Engine */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-lg bg-[rgba(52,211,153,0.10)] border border-[rgba(52,211,153,0.20)] flex items-center justify-center text-[#34D399] flex-shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-[#F5F7FF]">Downstream Evaluation Engine</div>
            <p className="text-[11px] text-[#94A3B8]">
              Approved test cases are ready for sandboxed execution. ({scenarioStats.approved} approved)
            </p>
          </div>
        </div>

        <button
          onClick={() => onNavigate('scenarios')}
          className="text-xs font-semibold text-[#34D399] hover:text-[#6EE7B7] inline-flex items-center gap-1 transition-colors self-start sm:self-auto"
        >
          <span>Review Test Cases</span>
          <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
};

export default OverviewPage;
