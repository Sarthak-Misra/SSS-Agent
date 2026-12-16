import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Flame,
  History,
  Loader2,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  GitBranch,
  GitCommit,
  FileCode2,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { apiFetch } from '../../api/client';

export interface ExecutionHistoryAttempt {
  attemptNumber: number;
  testRunId?: string;
  commitId?: string;
  branch?: string;
  statusAfterAttempt: string;
  rawRunnerStatus?: string;
  failureReason?: string;
  actualOutput?: string;
  executionTimeMs?: number;
  errorLogs?: string[];
  executedAt: string;
}

export interface FailedTestCaseRecord {
  failedTestId: string;
  agentId?: string;
  repositoryId: string;
  repositoryName: string;
  repoUrl?: string;
  branch?: string;
  commitId?: string;
  scenarioId: string;
  targetFeature?: string;
  repositoryDomain?: string;
  title: string;
  description?: string;
  category: string;
  failureCategory?: string;
  riskLevel?: string;
  originalInput: string;
  expectedOutput?: string;
  expectedBehavior?: string[] | string;
  actualOutput?: string;
  failureReason?: string;
  errorLogs?: string[];
  sourceReference?: {
    file?: string;
    functionName?: string;
    endpoint?: string;
    model?: string;
  } | null;
  status: 'Failed' | 'Re-testing' | 'Still Failing' | 'Fixed' | 'Regression Detected' | 'Requires Review';
  reviewReason?: string;
  attempts: number;
  lastExecutedAt: string;
  resolvedAt?: string | null;
  executionHistory: ExecutionHistoryAttempt[];
}

interface FailedTestsStats {
  totalSaved: number;
  unresolvedFailed: number;
  fixedCount: number;
  regressionCount: number;
  requiresReviewCount: number;
  fixSuccessRate: number;
  lastExecutedAt: string | null;
}

interface Props {
  selectedAgentId?: string;
  selectedRepositoryId?: string;
}

const STATUS_BADGE_STYLES: Record<string, string> = {
  'Failed': 'bg-red-500/15 text-red-300 border-red-500/30',
  'Re-testing': 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  'Still Failing': 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  'Fixed': 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  'Regression Detected': 'bg-rose-600/20 text-rose-300 border-rose-500/40',
  'Requires Review': 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  'INFRASTRUCTURE_ERROR': 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  'CONFIGURATION_ERROR': 'bg-yellow-500/15 text-yellow-300 border-yellow-500/30',
  'BLOCKED': 'bg-slate-700/40 text-slate-300 border-slate-500/40',
  'UNSUPPORTED': 'bg-slate-700/40 text-slate-300 border-slate-500/40',
};

export const FailedTestCasesSection: React.FC<Props> = ({
  selectedAgentId,
  selectedRepositoryId,
}) => {
  const [stats, setStats] = useState<FailedTestsStats>({
    totalSaved: 0,
    unresolvedFailed: 0,
    fixedCount: 0,
    regressionCount: 0,
    requiresReviewCount: 0,
    fixSuccessRate: 0,
    lastExecutedAt: null,
  });
  const [unresolvedCases, setUnresolvedCases] = useState<FailedTestCaseRecord[]>([]);
  const [resolvedCases, setResolvedCases] = useState<FailedTestCaseRecord[]>([]);
  const [repoOptions, setRepoOptions] = useState<Array<{ repositoryId: string; repositoryName: string }>>([]);
  const [featureOptions, setFeatureOptions] = useState<string[]>([]);
  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);

  const [activeTab, setActiveTab] = useState<'unresolved' | 'infra' | 'resolved'>('unresolved');
  const [repoFilter, setRepoFilter] = useState<string>('All');
  const [featureFilter, setFeatureFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [detailCase, setDetailCase] = useState<FailedTestCaseRecord | null>(null);

  const loadFailedTests = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (repoFilter !== 'All') params.set('repositoryId', repoFilter);
      else if (selectedRepositoryId && repoFilter === 'All') {
        // Allow user to explicitly keep 'All' unless scoped
      }
      if (featureFilter !== 'All') params.set('feature', featureFilter);
      if (categoryFilter !== 'All') params.set('failureCategory', categoryFilter);
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (dateFilter) {
        params.set('dateFrom', dateFilter);
        params.set('dateTo', dateFilter);
      }
      if (searchQuery.trim()) params.set('search', searchQuery.trim());

      const res = await apiFetch(`/api/failed-tests?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setStats(
          data.stats || {
            totalSaved: 0,
            unresolvedFailed: 0,
            fixedCount: 0,
            regressionCount: 0,
            requiresReviewCount: 0,
            fixSuccessRate: 0,
            lastExecutedAt: null,
          }
        );
        setUnresolvedCases(Array.isArray(data.unresolvedCases) ? data.unresolvedCases : []);
        setResolvedCases(Array.isArray(data.resolvedCases) ? data.resolvedCases : []);
        if (data.filters) {
          setRepoOptions(data.filters.repositories || []);
          setFeatureOptions(data.filters.features || []);
          setCategoryOptions(data.filters.failureCategories || []);
        }
      }
    } catch (err) {
      console.warn('[FailedTestCasesSection] Failed to load failed test history:', err);
    } finally {
      setLoading(false);
    }
  }, [repoFilter, featureFilter, categoryFilter, statusFilter, dateFilter, searchQuery, selectedRepositoryId]);

  useEffect(() => {
    loadFailedTests();
  }, [loadFailedTests]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRerunSingle = async (item: FailedTestCaseRecord) => {
    setRunningIds((prev) => ({ ...prev, [item.failedTestId]: true }));
    setActionMessage(null);
    try {
      const res = await apiFetch(`/api/failed-tests/${encodeURIComponent(item.failedTestId)}/rerun`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const outcome = data.results?.[0];
        setActionMessage(
          `Re-ran "${item.title}": status is now ${outcome?.status || 'updated'} (Commit ${outcome?.commitId?.slice(0, 7) || 'synced'}).`
        );
      } else {
        setActionMessage(data.message || 'Failed to re-run test case.');
      }
      await loadFailedTests();
    } catch (err: any) {
      setActionMessage(err?.message || 'Error while re-running test case.');
    } finally {
      setRunningIds((prev) => ({ ...prev, [item.failedTestId]: false }));
    }
  };

  const handleRerunSelected = async () => {
    if (selectedIds.length === 0 || isBulkRunning) return;
    setIsBulkRunning(true);
    setActionMessage(null);
    try {
      const res = await apiFetch('/api/failed-tests/rerun-selected', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ failedTestIds: selectedIds }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setActionMessage(
          `Re-ran ${data.executed} selected case(s): ${data.fixed} Fixed, ${data.stillFailing} Still Failing, ${data.regressionDetected} Regression Detected, ${data.requiresReview} Requires Review.`
        );
        setSelectedIds([]);
      } else {
        setActionMessage(data.message || 'Failed to re-run selected test cases.');
      }
      await loadFailedTests();
    } catch (err: any) {
      setActionMessage(err?.message || 'Error while re-running selected test cases.');
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleRerunAllFailed = async () => {
    if (unresolvedCases.length === 0 || isBulkRunning) return;
    setIsBulkRunning(true);
    setActionMessage(null);
    try {
      const res = await apiFetch('/api/failed-tests/rerun-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repositoryId: repoFilter !== 'All' ? repoFilter : (selectedRepositoryId || undefined),
          agentId: selectedAgentId || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setActionMessage(
          `Re-ran ${data.executed} failed case(s): ${data.fixed} Fixed, ${data.stillFailing} Still Failing, ${data.regressionDetected} Regression Detected, ${data.requiresReview} Requires Review.`
        );
      } else {
        setActionMessage(data.message || 'Failed to re-run all failed cases.');
      }
      await loadFailedTests();
    } catch (err: any) {
      setActionMessage(err?.message || 'Error while re-running all failed test cases.');
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleDeleteSavedCase = async (item: FailedTestCaseRecord) => {
    setDeletingId(item.failedTestId);
    setActionMessage(null);
    try {
      const res = await apiFetch(`/api/failed-tests/${encodeURIComponent(item.failedTestId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setSelectedIds((prev) => prev.filter((id) => id !== item.failedTestId));
        if (detailCase?.failedTestId === item.failedTestId) setDetailCase(null);
        setActionMessage(`Removed "${item.title}" from SSS Agent test history (repository database untouched).`);
        await loadFailedTests();
      }
    } catch (err: any) {
      setActionMessage(err?.message || 'Failed to delete saved test case.');
    } finally {
      setDeletingId(null);
    }
  };

  const isInfraOrBlocked = (c: FailedTestCaseRecord) =>
    ['infrastructure', 'configuration', 'blocked'].includes((c as any).failureType || '') ||
    ['INFRASTRUCTURE_ERROR', 'CONFIGURATION_ERROR', 'BLOCKED'].includes(c.status);
  const appBugCases = unresolvedCases.filter((c) => !isInfraOrBlocked(c));
  const infraBlockedCases = unresolvedCases.filter((c) => isInfraOrBlocked(c));
  const displayedRows =
    activeTab === 'unresolved'
      ? appBugCases
      : activeTab === 'infra'
      ? infraBlockedCases
      : resolvedCases;

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-4 shadow-sm">
      {/* Header & Bulk Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-lg bg-[rgba(251,77,106,0.12)] border border-[rgba(251,77,106,0.28)] flex items-center justify-center text-[#FB4D6A] flex-shrink-0 mt-0.5">
            <Flame className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#F5F7FF]">Failed Test Cases &amp; Regression History</h2>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Failed Gemini test cases are persisted automatically. After pushing fixes, sync and re-run exact original cases to verify resolution or catch regressions.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadFailedTests()}
            disabled={loading || isBulkRunning}
            className="h-9 px-3 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#94A3B8] hover:text-[#F5F7FF] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleRerunSelected}
            disabled={selectedIds.length === 0 || isBulkRunning}
            className="h-9 px-3 rounded-lg border border-[#00D4FF]/40 bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-[#00D4FF] inline-flex items-center gap-1.5 transition-colors"
          >
            {isBulkRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>Re-run Selected ({selectedIds.length})</span>
          </button>

          <button
            type="button"
            onClick={handleRerunAllFailed}
            disabled={unresolvedCases.length === 0 || isBulkRunning}
            className="h-9 px-3.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors shadow-sm"
          >
            {isBulkRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
            <span>Re-run All Failed ({unresolvedCases.length})</span>
          </button>
        </div>
      </div>

      {/* Dashboard Statistics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Total Saved</div>
          <div className="text-base font-bold text-[#F5F7FF] mt-0.5">{stats.totalSaved}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Unresolved Failed</div>
          <div className="text-base font-bold text-[#FB4D6A] mt-0.5">{stats.unresolvedFailed}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Fixed</div>
          <div className="text-base font-bold text-[#34D399] mt-0.5">{stats.fixedCount}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Regression Failures</div>
          <div className="text-base font-bold text-[#F43F5E] mt-0.5">{stats.regressionCount}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Fix Success Rate</div>
          <div className="text-base font-bold text-[#00D4FF] mt-0.5">
            {stats.fixSuccessRate === null || stats.fixSuccessRate === undefined ? 'N/A' : `${stats.fixSuccessRate}%`}
          </div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Last Execution</div>
          <div className="text-xs font-mono text-[#94A3B8] mt-1 truncate">
            {stats.lastExecutedAt ? new Date(stats.lastExecutedAt).toLocaleString() : 'Never'}
          </div>
        </div>
      </div>

      {/* Action feedback */}
      {actionMessage && (
        <div className="rounded-lg border border-[#00D4FF]/30 bg-[#00D4FF]/10 px-3.5 py-2 text-xs text-[#F5F7FF] flex items-center justify-between gap-2">
          <span>{actionMessage}</span>
          <button onClick={() => setActionMessage(null)} className="text-[11px] text-[#00D4FF] hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-tabs: Unresolved Failed vs Resolved Test Cases */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#202B40] pb-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('unresolved');
              setSelectedIds([]);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'unresolved'
                ? 'bg-[#FB4D6A]/15 text-[#FB4D6A] border border-[#FB4D6A]/35'
                : 'text-[#94A3B8] hover:text-[#F5F7FF] bg-[#111827] border border-[#202B40]'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>Failed Test Cases ({appBugCases.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('infra');
              setSelectedIds([]);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'infra'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                : 'text-[#94A3B8] hover:text-[#F5F7FF] bg-[#111827] border border-[#202B40]'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>Infrastructure / Blocked ({infraBlockedCases.length})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('resolved');
              setSelectedIds([]);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              activeTab === 'resolved'
                ? 'bg-[#34D399]/15 text-[#34D399] border border-[#34D399]/35'
                : 'text-[#94A3B8] hover:text-[#F5F7FF] bg-[#111827] border border-[#202B40]'
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Resolved Test Cases ({resolvedCases.length})</span>
          </button>
        </div>
      </div>

      {/* Filters Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ID, title, reason..."
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[#202B40] bg-[#070A12] text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]"
          />
        </div>

        <select
          aria-label="Filter failed tests by repository"
          value={repoFilter}
          onChange={(e) => setRepoFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Repositories</option>
          {repoOptions.map((r) => (
            <option key={r.repositoryId} value={r.repositoryId}>
              {r.repositoryName}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter failed tests by feature"
          value={featureFilter}
          onChange={(e) => setFeatureFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Features</option>
          {featureOptions.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter failed tests by failure category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Failure Categories</option>
          {categoryOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter failed tests by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Statuses</option>
          <option value="Failed">Failed</option>
          <option value="Re-testing">Re-testing</option>
          <option value="Still Failing">Still Failing</option>
          <option value="Fixed">Fixed</option>
          <option value="Regression Detected">Regression Detected</option>
          <option value="Requires Review">Requires Review</option>
        </select>

        <input
          type="date"
          aria-label="Filter failed tests by execution date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        />
      </div>

      {/* Cases Table */}
      <div className="rounded-lg border border-[#202B40] bg-[#070A12] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#111827] text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] border-b border-[#202B40]">
              <tr>
                <th className="py-2.5 px-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all visible test cases"
                    checked={displayedRows.length > 0 && displayedRows.every((r) => selectedIds.includes(r.failedTestId))}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(displayedRows.map((r) => r.failedTestId));
                      else setSelectedIds([]);
                    }}
                  />
                </th>
                <th className="py-2.5 px-3">Test Case</th>
                <th className="py-2.5 px-3">Repository &amp; Feature</th>
                <th className="py-2.5 px-3">Failure Category</th>
                <th className="py-2.5 px-3">Attempts</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#202B40]/60 text-slate-300">
              {loading && displayedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#64748B]">
                    <Loader2 className="h-4 w-4 animate-spin inline mr-2" />
                    Loading persisted test history...
                  </td>
                </tr>
              ) : displayedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#64748B]">
                    {activeTab === 'unresolved'
                      ? 'No unresolved failed test cases matching filters.'
                      : 'No resolved test cases yet. Once failed tests pass after fixes, they move here for regression monitoring.'}
                  </td>
                </tr>
              ) : (
                displayedRows.map((item) => {
                  const isBusy = !!runningIds[item.failedTestId] || item.status === 'Re-testing';
                  return (
                    <tr key={item.failedTestId} className="hover:bg-[#111827]/50 transition-colors">
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(item.failedTestId)}
                          onChange={() => toggleSelect(item.failedTestId)}
                        />
                      </td>
                      <td className="py-3 px-3 max-w-[260px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[10px] text-[#00D4FF]">{item.scenarioId}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded border text-[9px] font-medium ${
                              (item as any).source === 'User Created'
                                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                                : (item as any).source === 'User Imported'
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                : (item as any).source === 'AI Assisted'
                                ? 'bg-violet-500/15 text-violet-300 border-violet-500/30'
                                : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                            }`}
                          >
                            {(item as any).source || 'AI Generated'}
                          </span>
                        </div>
                        <div className="font-semibold text-[#F5F7FF] truncate">{item.title}</div>
                        {item.failureReason && (
                          <div className="text-[11px] text-[#FB4D6A] truncate mt-0.5">{item.failureReason}</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-[#F5F7FF]">{item.repositoryName}</div>
                        <div className="text-[11px] text-[#94A3B8] truncate max-w-[180px]">
                          {item.targetFeature || item.category}
                        </div>
                        {item.commitId && (
                          <div className="text-[10px] font-mono text-[#64748B] flex items-center gap-1 mt-0.5">
                            <GitBranch className="h-3 w-3" /> {item.branch || 'main'} • {item.commitId.slice(0, 7)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-[11px] text-[#94A3B8]">
                        {item.failureCategory || item.category}
                      </td>
                      <td className="py-3 px-3 font-mono text-xs text-[#F5F7FF]">
                        {item.attempts}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                            STATUS_BADGE_STYLES[item.status] || 'bg-slate-700/40 text-slate-300 border-slate-600'
                          }`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleRerunSingle(item)}
                            disabled={isBusy || isBulkRunning}
                            className="px-2.5 py-1 rounded bg-[#00D4FF]/15 hover:bg-[#00D4FF]/25 border border-[#00D4FF]/35 text-[11px] font-semibold text-[#00D4FF] inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                            <span>Re-run</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setDetailCase(item)}
                            className="px-2 py-1 rounded bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[11px] text-[#F5F7FF] inline-flex items-center gap-1"
                          >
                            <Eye className="h-3 w-3" />
                            <span>View Details</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteSavedCase(item)}
                            disabled={deletingId === item.failedTestId}
                            className="px-2 py-1 rounded bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-[11px] text-red-300 inline-flex items-center gap-1 disabled:opacity-50"
                            title="Delete Test Case from History"
                          >
                            {deletingId === item.failedTestId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                            <span>Delete Test Case</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* View Details & Execution History Modal */}
      <Modal
        isOpen={Boolean(detailCase)}
        onClose={() => setDetailCase(null)}
        title={
          <span className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#00D4FF]" />
            <span>{detailCase?.title}</span>
          </span>
        }
        subtitle={detailCase ? `${detailCase.repositoryName} • ${detailCase.scenarioId} • Status: ${detailCase.status}` : ''}
        maxWidth="3xl"
        footer={
          detailCase && (
            <>
              <button
                type="button"
                onClick={() => handleRerunSingle(detailCase)}
                disabled={Boolean(runningIds[detailCase.failedTestId]) || isBulkRunning}
                className="px-4 py-2 rounded-lg bg-[#00D4FF]/20 hover:bg-[#00D4FF]/30 border border-[#00D4FF]/40 text-xs font-semibold text-[#00D4FF] inline-flex items-center gap-1.5"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Re-run This Test</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailCase(null)}
                className="px-4 py-2 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#94A3B8]"
              >
                Close
              </button>
            </>
          )
        }
      >
        {detailCase && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-2 font-mono text-[10px]">
              <span className="px-2 py-1 rounded bg-[#070A12] border border-[#202B40] text-[#94A3B8]">
                Feature: <strong className="text-[#F5F7FF]">{detailCase.targetFeature || 'N/A'}</strong>
              </span>
              {detailCase.sourceReference?.file && (
                <span className="px-2 py-1 rounded bg-[#070A12] border border-[#202B40] text-[#8B5CF6] inline-flex items-center gap-1">
                  <FileCode2 className="h-3 w-3" /> {detailCase.sourceReference.file}
                </span>
              )}
              {detailCase.sourceReference?.endpoint && (
                <span className="px-2 py-1 rounded bg-[#070A12] border border-[#202B40] text-[#00D4FF]">
                  {detailCase.sourceReference.endpoint}
                </span>
              )}
              {detailCase.resolvedAt && (
                <span className="px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                  Resolved: {new Date(detailCase.resolvedAt).toLocaleString()}
                </span>
              )}
            </div>

            {detailCase.reviewReason && (
              <div className="p-3 rounded-lg border border-amber-500/35 bg-amber-950/25 text-amber-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <div>
                  <strong>Requires Review:</strong> {detailCase.reviewReason}
                </div>
              </div>
            )}

            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] mb-1">Original Test Inputs</div>
              <pre className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] font-mono text-[11px] text-[#F5F7FF] whitespace-pre-wrap overflow-x-auto">
                {detailCase.originalInput}
              </pre>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#34D399] mb-1">Expected Output</div>
                <pre className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] font-mono text-[11px] text-[#F5F7FF] whitespace-pre-wrap">
                  {detailCase.expectedOutput || 'N/A'}
                </pre>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#FB4D6A] mb-1">Latest Actual Output</div>
                <pre className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] font-mono text-[11px] text-[#F5F7FF] whitespace-pre-wrap max-h-40 overflow-y-auto">
                  {detailCase.actualOutput || '(No output recorded)'}
                </pre>
              </div>
            </div>

            {(detailCase.failureReason || (detailCase.errorLogs && detailCase.errorLogs.length > 0)) && (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#FB4D6A] mb-1">Failure Logs</div>
                <div className="p-3 rounded-lg bg-red-950/20 border border-red-500/30 font-mono text-[11px] text-red-200 space-y-1 max-h-36 overflow-y-auto">
                  {detailCase.failureReason && <div>{detailCase.failureReason}</div>}
                  {(detailCase.errorLogs || []).map((line, i) => (
                    <div key={i} className="text-red-300/80">
                      {line}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#00D4FF] mb-2 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" />
                <span>Execution History ({detailCase.executionHistory?.length || 0} attempts)</span>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {[...(detailCase.executionHistory || [])].reverse().map((h) => (
                  <div key={h.attemptNumber} className="p-2.5 rounded-lg bg-[#070A12] border border-[#202B40] flex flex-col gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[#00D4FF] font-semibold">Attempt #{h.attemptNumber}</span>
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${STATUS_BADGE_STYLES[h.statusAfterAttempt] || ''}`}>
                          {h.statusAfterAttempt}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-[#64748B]">
                        {new Date(h.executedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-[#94A3B8]">
                      <span className="inline-flex items-center gap-1">
                        <GitCommit className="h-3 w-3" /> {h.commitId ? h.commitId.slice(0, 10) : 'N/A'} ({h.branch || 'main'})
                      </span>
                      <span>Duration: {h.executionTimeMs || 0}ms</span>
                    </div>
                    {h.failureReason && <div className="text-[11px] text-[#FB4D6A]">{h.failureReason}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default FailedTestCasesSection;
