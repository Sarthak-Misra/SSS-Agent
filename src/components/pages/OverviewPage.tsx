import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  GitFork,
  ShieldCheck,
  ArrowRight,
  Trash2,
  Database,
  AlertTriangle,
  Loader2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import { MetricCard } from '../common/MetricCard';
import { StatusBadge } from '../common/Badge';
import { EmptyState } from '../common/EmptyState';
import { Modal } from '../common/Modal';
import { FailedTestCasesSection } from '../dashboard/FailedTestCasesSection';
import { CustomTestCasesSection } from '../dashboard/CustomTestCasesSection';
import { ExternalServicesPanel } from '../dashboard/ExternalServicesPanel';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface OverviewPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectRun: (runId: string) => void;
  onSelectProject?: (projectId: string) => void;
  selectedAgentId?: string;
}

interface TrackedChangeItem {
  changeId: string;
  executionId: string;
  scenarioId?: string;
  tableName: string;
  primaryKeyField: string;
  recordId: string;
  operationType: 'INSERT' | 'UPDATE' | 'DELETE';
  dbType: string;
  dbName: string;
  ownershipVerified: boolean;
  rollbackStatus: string;
  rollbackDetails?: string;
  createdAt: string;
}

interface DatabaseAuditSummary {
  agentId: string;
  repositoryId: string;
  repoName: string;
  databaseSummary: { databaseId: string; dbType: string; dbLabel: string; dbName: string } | null;
  eligibleCount: number;
  totalTracked: number;
  breakdown: { INSERT: number; UPDATE: number; DELETE: number };
  rolledBackCount: number;
  conflictCount: number;
  unverifiedCount: number;
  changes: TrackedChangeItem[];
}

interface RollbackResultSummary {
  success: boolean;
  error?: string;
  summary: {
    deletedCount: number;
    restoredCount: number;
    skippedCount: number;
    conflictCount: number;
    failedCount: number;
    totalProcessed: number;
    transactionCommitted: boolean;
  };
  conflicts?: Array<{ changeId: string; tableName: string; recordId: string; operationType: string; reason: string }>;
  message?: string;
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

export const OverviewPage: React.FC<OverviewPageProps> = ({
  onNavigate,
  onSelectRun,
  onSelectProject,
  selectedAgentId,
}) => {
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
  const [activeRepoId, setActiveRepoId] = useState<string>(selectedAgentId || '');
  const [auditSummary, setAuditSummary] = useState<DatabaseAuditSummary | null>(null);
  const [loadingChanges, setLoadingChanges] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isRollingBack, setIsRollingBack] = useState(false);
  const [rollbackResult, setRollbackResult] = useState<RollbackResultSummary | null>(null);
  const [rollbackError, setRollbackError] = useState<string | null>(null);
  const [showTrackedList, setShowTrackedList] = useState(false);

  useEffect(() => {
    if (selectedAgentId) {
      setActiveRepoId(selectedAgentId);
      setRollbackResult(null);
      setRollbackError(null);
    }
  }, [selectedAgentId]);

  const activeRepo =
    connectedRepos.find(
      (r) =>
        r.id === activeRepoId ||
        r.name === activeRepoId ||
        r.fullName === activeRepoId ||
        r.id === selectedAgentId
    ) ||
    connectedRepos[0] ||
    null;

  const fetchDatabaseChanges = useCallback(async (repoId: string) => {
    if (!repoId) {
      setAuditSummary(null);
      return;
    }
    setLoadingChanges(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(repoId)}/database-changes`);
      if (res.ok) {
        const data = await res.json();
        setAuditSummary(data);
      } else {
        setAuditSummary(null);
      }
    } catch (err) {
      console.warn('[OverviewPage] Failed to load DB audit summary:', err);
      setAuditSummary(null);
    } finally {
      setLoadingChanges(false);
    }
  }, []);

  useEffect(() => {
    if (activeRepo?.id) {
      fetchDatabaseChanges(activeRepo.id);
    }
  }, [activeRepo?.id, fetchDatabaseChanges]);

  const handleConfirmDeleteAgentChanges = async () => {
    if (!activeRepo?.id || isRollingBack) return;
    setIsRollingBack(true);
    setRollbackError(null);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(activeRepo.id)}/rollback-changes`, {
        method: 'POST',
      });
      const data: RollbackResultSummary & { trackedState?: DatabaseAuditSummary } = await res.json();
      setRollbackResult(data);
      if (!res.ok || !data.success) {
        setRollbackError(data.error || 'Failed to complete database rollback cleanly. Database transaction was rolled back.');
      }
      if (data.trackedState) {
        setAuditSummary(data.trackedState);
      } else {
        await fetchDatabaseChanges(activeRepo.id);
      }
      setIsConfirmModalOpen(false);
    } catch (err: any) {
      setRollbackError(err?.message || 'Unexpected error while reverting agent database changes.');
      setIsConfirmModalOpen(false);
    } finally {
      setIsRollingBack(false);
    }
  };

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

      {/* Connected Repository Database Safety & Rollback */}
      {connectedRepos.length > 0 && (
        <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-4 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-[rgba(239,68,68,0.12)] border border-[rgba(239,68,68,0.28)] flex items-center justify-center text-[#F87171] flex-shrink-0 mt-0.5">
                <Database className="h-4 w-4" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#F5F7FF]">SSS Agent Database Changes</h2>
                  {auditSummary?.databaseSummary && (
                    <span className="px-2 py-0.5 rounded bg-[#111827] border border-[#202B40] text-[10px] font-mono text-[#00D4FF]">
                      {auditSummary.databaseSummary.dbLabel}
                      {auditSummary.databaseSummary.dbName ? ` • ${auditSummary.databaseSummary.dbName}` : ''}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#94A3B8]">
                  Only database INSERT, UPDATE, and DELETE operations verified as created by the SSS Agent in the selected repository are tracked and eligible for safe rollback.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Select connected repository for agent database cleanup"
                value={activeRepo?.id || ''}
                onChange={(e) => {
                  const newId = e.target.value;
                  setActiveRepoId(newId);
                  setRollbackResult(null);
                  setRollbackError(null);
                  if (onSelectProject && newId) {
                    onSelectProject(newId);
                  }
                }}
                className="h-9 rounded-lg border border-[#202B40] bg-[#111827] px-3 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]"
              >
                {connectedRepos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.fullName}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => activeRepo?.id && fetchDatabaseChanges(activeRepo.id)}
                disabled={loadingChanges || isRollingBack}
                className="h-9 px-3 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#94A3B8] hover:text-[#F5F7FF] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                title="Refresh tracked changes"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${loadingChanges ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>

              <button
                type="button"
                onClick={() => setIsConfirmModalOpen(true)}
                disabled={loadingChanges || isRollingBack || !activeRepo || (auditSummary?.eligibleCount ?? 0) === 0}
                className="h-9 px-3.5 rounded-lg bg-red-600 hover:bg-red-500 active:bg-red-700 disabled:bg-red-900/40 disabled:text-red-300/50 disabled:border-red-900/40 disabled:cursor-not-allowed text-white text-xs font-semibold border border-red-500/60 shadow-sm inline-flex items-center gap-2 transition-colors"
              >
                {isRollingBack ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Reverting Changes...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Agent Changes</span>
                    {typeof auditSummary?.eligibleCount === 'number' && auditSummary.eligibleCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-black/25 text-[10px] font-mono">
                        {auditSummary.eligibleCount}
                      </span>
                    )}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Tracked Changes Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Eligible Changes</div>
              <div className="text-base font-bold text-[#F5F7FF] mt-0.5">
                {loadingChanges ? '...' : (auditSummary?.eligibleCount ?? 0)}
              </div>
            </div>
            <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Inserts</div>
              <div className="text-base font-bold text-[#34D399] mt-0.5">
                {loadingChanges ? '...' : (auditSummary?.breakdown?.INSERT ?? 0)}
              </div>
            </div>
            <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Updates</div>
              <div className="text-base font-bold text-[#FBBF24] mt-0.5">
                {loadingChanges ? '...' : (auditSummary?.breakdown?.UPDATE ?? 0)}
              </div>
            </div>
            <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Deletes</div>
              <div className="text-base font-bold text-[#FB4D6A] mt-0.5">
                {loadingChanges ? '...' : (auditSummary?.breakdown?.DELETE ?? 0)}
              </div>
            </div>
            <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Previously Reverted</div>
              <div className="text-base font-bold text-[#94A3B8] mt-0.5">
                {loadingChanges ? '...' : (auditSummary?.rolledBackCount ?? 0)}
              </div>
            </div>
          </div>

          {/* Rollback Error Alert */}
          {rollbackError && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-3 text-xs text-red-200 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-red-400 flex-shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Rollback Transaction Aborted</div>
                <p className="mt-0.5 text-red-300/90">{rollbackError}</p>
              </div>
            </div>
          )}

          {/* Post-Rollback Summary Card */}
          {rollbackResult && rollbackResult.success && (
            <div className="rounded-lg border border-[#202B40] bg-[#111827] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F7FF]">
                  <CheckCircle2 className="h-4 w-4 text-[#34D399]" />
                  <span>Agent Database Cleanup Summary ({activeRepo?.fullName})</span>
                </div>
                <span className="text-[10px] font-mono text-[#64748B]">
                  {rollbackResult.summary.transactionCommitted ? 'ACID Transaction Committed' : 'Aborted'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded border border-[#202B40] bg-[#070A12] px-3 py-2">
                  <span className="text-[#94A3B8]">Deleted Records:</span>{' '}
                  <strong className="text-[#34D399] font-mono">{rollbackResult.summary.deletedCount}</strong>
                </div>
                <div className="rounded border border-[#202B40] bg-[#070A12] px-3 py-2">
                  <span className="text-[#94A3B8]">Restored Records:</span>{' '}
                  <strong className="text-[#00D4FF] font-mono">{rollbackResult.summary.restoredCount}</strong>
                </div>
                <div className="rounded border border-[#202B40] bg-[#070A12] px-3 py-2">
                  <span className="text-[#94A3B8]">Skipped Records:</span>{' '}
                  <strong className="text-[#94A3B8] font-mono">{rollbackResult.summary.skippedCount}</strong>
                </div>
                <div className="rounded border border-[#202B40] bg-[#070A12] px-3 py-2">
                  <span className="text-[#94A3B8]">Conflicts Preserved:</span>{' '}
                  <strong className="text-[#FBBF24] font-mono">{rollbackResult.summary.conflictCount}</strong>
                </div>
              </div>

              {rollbackResult.conflicts && rollbackResult.conflicts.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-950/20 p-3 space-y-1.5">
                  <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Conflicts Detected &amp; External Data Preserved</span>
                  </div>
                  <ul className="space-y-1 text-[11px] text-amber-200/90">
                    {rollbackResult.conflicts.map((cf) => (
                      <li key={cf.changeId} className="font-mono">
                        [{cf.tableName}#{cf.recordId}] ({cf.operationType}): {cf.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Expandable Tracked Audit Log Preview */}
          {(auditSummary?.totalTracked ?? 0) > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowTrackedList((prev) => !prev)}
                className="text-[11px] font-medium text-[#00D4FF] hover:text-[#38BDF8] inline-flex items-center gap-1 transition-colors"
              >
                {showTrackedList ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <span>
                  {showTrackedList ? 'Hide' : 'Inspect'} tracked database audit log ({auditSummary?.totalTracked} total)
                </span>
              </button>

              {showTrackedList && auditSummary?.changes && (
                <div className="mt-2.5 max-h-56 overflow-y-auto rounded-lg border border-[#202B40] bg-[#070A12]">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-[#111827] text-[#94A3B8] uppercase sticky top-0 border-b border-[#202B40]">
                      <tr>
                        <th className="py-2 px-3">Table / Collection</th>
                        <th className="py-2 px-3">Record ID</th>
                        <th className="py-2 px-3">Operation</th>
                        <th className="py-2 px-3">Session ID</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#202B40]/60 text-slate-300">
                      {auditSummary.changes.map((ch) => (
                        <tr key={ch.changeId}>
                          <td className="py-2 px-3 font-mono text-[#F5F7FF]">{ch.tableName}</td>
                          <td className="py-2 px-3 font-mono text-[#94A3B8] truncate max-w-[140px]">{ch.recordId}</td>
                          <td className="py-2 px-3 font-mono font-semibold">{ch.operationType}</td>
                          <td className="py-2 px-3 font-mono text-[#64748B] truncate max-w-[130px]">{ch.executionId}</td>
                          <td className="py-2 px-3">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                ch.rollbackStatus === 'ACTIVE'
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : ch.rollbackStatus === 'CONFLICT_SKIPPED'
                                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                  : 'bg-slate-700/40 text-slate-400 border border-slate-600/40'
                              }`}
                            >
                              {ch.rollbackStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Modal */}
      <Modal
        isOpen={isConfirmModalOpen}
        onClose={() => !isRollingBack && setIsConfirmModalOpen(false)}
        title={
          <span className="flex items-center gap-2 text-red-400">
            <AlertTriangle className="h-5 w-5" />
            <span>Confirm Delete Agent Changes</span>
          </span>
        }
        subtitle={`Target Repository: ${activeRepo?.fullName || 'Selected Repository'}`}
        maxWidth="lg"
        footer={
          <>
            <button
              type="button"
              disabled={isRollingBack}
              onClick={() => setIsConfirmModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#94A3B8] hover:text-[#F5F7FF] transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isRollingBack}
              onClick={handleConfirmDeleteAgentChanges}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors disabled:opacity-60"
            >
              {isRollingBack ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Reverting Changes...</span>
                </>
              ) : (
                <>
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Agent Changes</span>
                </>
              )}
            </button>
          </>
        }
      >
        <p className="text-sm text-[#F5F7FF] leading-relaxed">
          Are you sure you want to remove all changes made by the SSS Agent in this connected repository? Original database data will remain unaffected.
        </p>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] p-3 text-xs text-[#94A3B8] space-y-1">
          <div>
            Tracked eligible operations:{' '}
            <strong className="text-[#F5F7FF]">{auditSummary?.eligibleCount ?? 0}</strong>{' '}
            ({auditSummary?.breakdown?.INSERT ?? 0} insert(s), {auditSummary?.breakdown?.UPDATE ?? 0} update(s),{' '}
            {auditSummary?.breakdown?.DELETE ?? 0} delete(s))
          </div>
          <div>
            Records modified externally by users or other services after agent execution will be preserved automatically and reported as conflicts.
          </div>
        </div>
      </Modal>

      {/* External Service Connectivity Panel */}
      <ExternalServicesPanel selectedAgentId={activeRepo?.id || selectedAgentId} />

      {/* Custom Test Cases & Hybrid Testing */}
      <CustomTestCasesSection
        selectedAgentId={activeRepo?.id || selectedAgentId}
        selectedRepositoryId={auditSummary?.repositoryId}
        onLaunchRun={onSelectRun}
        onNavigate={onNavigate}
      />

      {/* Failed Test Cases & Re-testing History */}
      <FailedTestCasesSection
        selectedAgentId={activeRepo?.id || selectedAgentId}
        selectedRepositoryId={auditSummary?.repositoryId}
      />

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
