import React, { useState, useEffect } from 'react';
import {
  Activity,
  Play,
  RotateCcw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Layers,
  Calendar,
  Shield,
  TrendingDown,
  TrendingUp,
  Search,
  Plus,
  Trash2,
  Pause,
  ArrowRight,
  GitCompare,
  Zap,
  RefreshCw,
  Sliders,
  Check,
  AlertCircle,
  BarChart3,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import {
  ContinuousSchedule,
  EvaluationQueueJob,
  MultiRepoBatch,
  RegressionRecord,
  ContinuousOverviewMetrics,
} from '../../types/continuous';

interface ContinuousEvaluationHubPageProps {
  onNavigate?: (page: any) => void;
  selectedAgentId?: string;
}

export const ContinuousEvaluationHubPage: React.FC<ContinuousEvaluationHubPageProps> = ({
  onNavigate,
  selectedAgentId,
}) => {
  const [activeTab, setActiveTab] = useState<
    'overview' | 'schedules' | 'queue' | 'multirepo' | 'regressions' | 'comparison' | 'history'
  >('overview');

  const [metrics, setMetrics] = useState<ContinuousOverviewMetrics | null>(null);
  const [schedules, setSchedules] = useState<ContinuousSchedule[]>([]);
  const [queueJobs, setQueueJobs] = useState<EvaluationQueueJob[]>([]);
  const [batches, setBatches] = useState<MultiRepoBatch[]>([]);
  const [regressions, setRegressions] = useState<RegressionRecord[]>([]);
  const [historyRuns, setHistoryRuns] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [suites, setSuites] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  // New Schedule Modal State
  const [isNewScheduleModalOpen, setIsNewScheduleModalOpen] = useState(false);
  const [newSchedName, setNewSchedName] = useState('Daily Health & Security Evaluation');
  const [newSchedAgentId, setNewSchedAgentId] = useState('');
  const [newSchedSuite, setNewSchedSuite] = useState('SUITE_CORE_RELIABILITY_V1');
  const [newSchedFrequency, setNewSchedFrequency] = useState<'DAILY' | 'WEEKLY' | 'INTERVAL' | 'ONCE'>('DAILY');
  const [newSchedInterval, setNewSchedInterval] = useState(1440);
  const [newSchedPriority, setNewSchedPriority] = useState(5);

  // Multi-Repo Batch Launch State
  const [batchTitle, setBatchTitle] = useState('Cross-Repository Security & Reliability Batch');
  const [batchSuiteId, setBatchSuiteId] = useState('SUITE_CORE_RELIABILITY_V1');
  const [batchSelectedAgentIds, setBatchSelectedAgentIds] = useState<string[]>([]);
  const [isLaunchingBatch, setIsLaunchingBatch] = useState(false);

  // Comparison State
  const [compareAgentIds, setCompareAgentIds] = useState<string[]>([]);
  const [comparisonResult, setComparisonResult] = useState<any>(null);

  // History Run Comparison Modal
  const [compareEval1, setCompareEval1] = useState<string>('');
  const [compareEval2, setCompareEval2] = useState<string>('');
  const [runComparisonData, setRunComparisonData] = useState<any>(null);
  const [isRunCompareModalOpen, setIsRunCompareModalOpen] = useState(false);

  useEffect(() => {
    loadAllData();
    const interval = setInterval(() => {
      loadLiveMetrics();
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  const loadAllData = async () => {
    setIsLoading(true);
    await Promise.all([
      loadLiveMetrics(),
      loadSchedules(),
      loadQueue(),
      loadBatches(),
      loadRegressions(),
      loadHistory(),
      loadAgentsAndSuites(),
    ]);
    setIsLoading(false);
  };

  const loadLiveMetrics = async () => {
    try {
      const res = await apiFetch('/api/continuous/analytics/overview');
      if (res.ok) {
        const data = await res.json();
        setMetrics(data);
      }
    } catch {}
  };

  const loadSchedules = async () => {
    try {
      const res = await apiFetch('/api/continuous/schedules');
      if (res.ok) {
        const data = await res.json();
        setSchedules(data.schedules || []);
      }
    } catch {}
  };

  const loadQueue = async () => {
    try {
      const res = await apiFetch('/api/continuous/queue?limit=50');
      if (res.ok) {
        const data = await res.json();
        setQueueJobs(data.jobs || []);
      }
    } catch {}
  };

  const loadBatches = async () => {
    try {
      const res = await apiFetch('/api/continuous/batches?limit=20');
      if (res.ok) {
        const data = await res.json();
        setBatches(data.batches || []);
      }
    } catch {}
  };

  const loadRegressions = async () => {
    try {
      const res = await apiFetch('/api/continuous/regressions?limit=50');
      if (res.ok) {
        const data = await res.json();
        setRegressions(data.records || []);
      }
    } catch {}
  };

  const loadHistory = async () => {
    try {
      const res = await apiFetch('/api/continuous/history?limit=30');
      if (res.ok) {
        const data = await res.json();
        setHistoryRuns(data.evaluations || []);
      }
    } catch {}
  };

  const loadAgentsAndSuites = async () => {
    try {
      const [agRes, stRes] = await Promise.all([
        apiFetch('/api/agents'),
        apiFetch('/api/benchmark-suites'),
      ]);
      if (agRes.ok) {
        const data = await agRes.json();
        const list = Array.isArray(data) ? data : data.agents || [];
        setAgents(list);
        if (list.length > 0 && !newSchedAgentId) {
          setNewSchedAgentId(list[0].id || list[0]._id);
        }
        if (list.length >= 2 && batchSelectedAgentIds.length === 0) {
          setBatchSelectedAgentIds([list[0].id || list[0]._id, list[1].id || list[1]._id]);
          setCompareAgentIds([list[0].id || list[0]._id, list[1].id || list[1]._id]);
        }
      }
      if (stRes.ok) {
        const data = await stRes.json();
        setSuites(data.suites || []);
      }
    } catch {}
  };

  const handleCreateSchedule = async () => {
    if (!newSchedName || !newSchedAgentId) return;
    try {
      const res = await apiFetch('/api/continuous/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: newSchedName,
          agentId: newSchedAgentId,
          suiteId: newSchedSuite,
          frequency: newSchedFrequency,
          intervalMinutes: Number(newSchedInterval),
          priority: Number(newSchedPriority),
        }),
      });
      if (res.ok) {
        setIsNewScheduleModalOpen(false);
        loadSchedules();
        loadLiveMetrics();
      }
    } catch {}
  };

  const handleToggleScheduleStatus = async (schedule: ContinuousSchedule) => {
    const nextStatus = schedule.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    try {
      await apiFetch(`/api/continuous/schedules/${schedule.scheduleId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      loadSchedules();
      loadLiveMetrics();
    } catch {}
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    try {
      await apiFetch(`/api/continuous/schedules/${scheduleId}`, { method: 'DELETE' });
      loadSchedules();
      loadLiveMetrics();
    } catch {}
  };

  const handleTriggerScheduleNow = async (scheduleId: string) => {
    try {
      await apiFetch(`/api/continuous/schedules/${scheduleId}/trigger`, { method: 'POST' });
      loadQueue();
      loadSchedules();
      loadLiveMetrics();
    } catch {}
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      await apiFetch(`/api/continuous/queue/${jobId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by operator via UI' }),
      });
      loadQueue();
      loadLiveMetrics();
    } catch {}
  };

  const handleLaunchBatch = async () => {
    if (batchSelectedAgentIds.length === 0) return;
    setIsLaunchingBatch(true);
    try {
      const res = await apiFetch('/api/continuous/batches', {
        method: 'POST',
        body: JSON.stringify({
          title: batchTitle,
          suiteId: batchSuiteId,
          participatingAgentIds: batchSelectedAgentIds,
        }),
      });
      if (res.ok) {
        loadBatches();
        loadQueue();
        loadLiveMetrics();
      }
    } catch {}
    setIsLaunchingBatch(false);
  };

  const handleRunComparison = async () => {
    if (compareAgentIds.length < 2) return;
    try {
      const res = await apiFetch(
        `/api/continuous/benchmark-comparison?agentIds=${compareAgentIds.join(',')}&suiteId=SUITE_CORE_RELIABILITY_V1`
      );
      if (res.ok) {
        const data = await res.json();
        setComparisonResult(data);
      }
    } catch {}
  };

  const handleCompareTwoRuns = async () => {
    if (!compareEval1 || !compareEval2) return;
    try {
      const res = await apiFetch(`/api/continuous/history/compare?evalId1=${compareEval1}&evalId2=${compareEval2}`);
      if (res.ok) {
        const data = await res.json();
        setRunComparisonData(data);
        setIsRunCompareModalOpen(true);
      }
    } catch {}
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1E2640] pb-5">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
              <Activity className="w-6 h-6 text-indigo-400" />
              Continuous Autonomous Evaluation
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              Stage 12 Active
            </span>
          </div>
          <p className="text-sm text-slate-400 mt-1">
            Automated evaluation scheduling, multi-repository benchmarking, persistent queuing & regression intelligence.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => loadAllData()}
            className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#141A2E] hover:bg-[#1E2640] text-slate-300 border border-[#232D4B] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            onClick={() => setIsNewScheduleModalOpen(true)}
            className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New Schedule
          </button>
        </div>
      </div>

      {/* Primary Navigation Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-[#1E2640] pb-2">
        {[
          { id: 'overview', label: 'Dashboard Overview', icon: Activity },
          { id: 'schedules', label: `Schedules (${schedules.length})`, icon: Calendar },
          { id: 'queue', label: `Evaluation Queue (${queueJobs.length})`, icon: Clock },
          { id: 'multirepo', label: `Multi-Repo Batch (${batches.length})`, icon: Layers },
          { id: 'regressions', label: `Regressions (${regressions.length})`, icon: TrendingDown },
          { id: 'comparison', label: 'Cross-Repo Benchmark', icon: GitCompare },
          { id: 'history', label: 'History & Traceability', icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg whitespace-nowrap transition-all ${
                isActive
                  ? 'bg-indigo-600/15 text-indigo-400 border border-indigo-500/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#141A2E]'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Top KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-4 rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <span className="text-xs text-slate-400 font-medium">Total Evaluations</span>
              <div className="text-2xl font-bold text-white mt-1">{metrics?.totalEvaluations ?? 0}</div>
              <span className="text-[10px] text-emerald-400 mt-1 block">Persisted records</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <span className="text-xs text-slate-400 font-medium">Running & Queued</span>
              <div className="text-2xl font-bold text-amber-400 mt-1">
                {(metrics?.runningEvaluations ?? 0) + (metrics?.queuedEvaluations ?? 0)}
              </div>
              <span className="text-[10px] text-slate-400 mt-1 block">
                {metrics?.runningEvaluations ?? 0} running, {metrics?.queuedEvaluations ?? 0} queued
              </span>
            </div>
            <div className="p-4 rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <span className="text-xs text-slate-400 font-medium">Active Schedules</span>
              <div className="text-2xl font-bold text-indigo-400 mt-1">
                {metrics?.activeSchedules ?? 0} / {metrics?.totalSchedules ?? 0}
              </div>
              <span className="text-[10px] text-indigo-400/80 mt-1 block">Auto-executing</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <span className="text-xs text-slate-400 font-medium">Regressions Logged</span>
              <div className="text-2xl font-bold text-rose-400 mt-1">{metrics?.regressionsCount ?? 0}</div>
              <span className="text-[10px] text-rose-400/80 mt-1 block">Evidence-backed</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <span className="text-xs text-slate-400 font-medium">Certified Agents</span>
              <div className="text-2xl font-bold text-emerald-400 mt-1">{metrics?.activeCertificationsCount ?? 0}</div>
              <span className="text-[10px] text-emerald-400/80 mt-1 block">Active standards</span>
            </div>
            <div className="p-4 rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <span className="text-xs text-slate-400 font-medium">Average Reliability</span>
              <div className="text-2xl font-bold text-cyan-400 mt-1">
                {metrics?.averageReliabilityScore ? `${metrics.averageReliabilityScore}%` : 'N/A'}
              </div>
              <span className="text-[10px] text-cyan-400/80 mt-1 block">Normalized across repos</span>
            </div>
          </div>

          {/* Quick Engine Status Card */}
          <div className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-white">Autonomous Evaluation Daemon Operational</h3>
                <p className="text-xs text-slate-400">
                  Persistent queue worker active with concurrency limit (3 sandboxes max). Zero unhandled exceptions.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setActiveTab('schedules')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#141A2E] text-slate-300 border border-[#232D4B] hover:bg-[#1E2640]"
              >
                Manage Schedules
              </button>
              <button
                onClick={() => setActiveTab('multirepo')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
              >
                Launch Multi-Repo Batch
              </button>
            </div>
          </div>

          {/* Recent Continuous Activity Table */}
          <div className="rounded-xl bg-[#0D1224] border border-[#1E2640] overflow-hidden">
            <div className="p-4 border-b border-[#1E2640] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-indigo-400" />
                Recent Evaluation Queue Activity
              </h3>
              <button
                onClick={() => setActiveTab('queue')}
                className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-medium"
              >
                View Full Queue <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {metrics?.recentActivity && metrics.recentActivity.length > 0 ? (
              <div className="divide-y divide-[#1E2640]">
                {metrics.recentActivity.map((act) => (
                  <div key={act.jobId} className="p-4 flex items-center justify-between hover:bg-[#141A2E]/50 transition-colors">
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          act.status === 'COMPLETED'
                            ? 'bg-emerald-400'
                            : act.status === 'FAILED'
                            ? 'bg-rose-400'
                            : 'bg-amber-400 animate-pulse'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-semibold text-white">{act.agentName}</div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{act.jobId}</span>
                          <span>•</span>
                          <span className="uppercase text-[10px] text-slate-400">{act.triggerType}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <div className="text-xs font-bold text-slate-200">
                          {act.score !== undefined ? `${act.score}% Reliability` : 'In Progress'}
                        </div>
                        <div className="text-[10px] text-slate-400">{new Date(act.createdAt).toLocaleTimeString()}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                          act.status === 'COMPLETED'
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                            : act.status === 'FAILED'
                            ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                            : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                        }`}
                      >
                        {act.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 text-center text-slate-400 text-xs">
                No recent evaluations recorded. Create a schedule or trigger a batch to start.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SCHEDULES */}
      {activeTab === 'schedules' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Continuous Evaluation Schedules</h2>
            <button
              onClick={() => setIsNewScheduleModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Schedule
            </button>
          </div>

          {schedules.length === 0 ? (
            <div className="p-12 text-center rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <Calendar className="w-8 h-8 text-slate-500 mx-auto mb-2" />
              <h3 className="text-sm font-semibold text-white">No Schedules Configured</h3>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                Set up automated schedules to evaluate your agents daily, weekly, or at custom intervals.
              </p>
              <button
                onClick={() => setIsNewScheduleModalOpen(true)}
                className="mt-4 px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
              >
                Create First Schedule
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {schedules.map((s) => (
                <div key={s.scheduleId} className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640] flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-white">{s.name}</h4>
                        <span className="text-xs text-indigo-400 font-medium">{s.agentName || s.agentId}</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          s.status === 'ACTIVE'
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                            : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                        }`}
                      >
                        {s.status}
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2 rounded-lg bg-[#141A2E]/60 border border-[#1E2640]">
                        <span className="text-[10px] text-slate-400 block">Frequency</span>
                        <span className="font-semibold text-slate-200">
                          {s.frequency} {s.frequency === 'INTERVAL' ? `(${s.intervalMinutes}m)` : ''}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-[#141A2E]/60 border border-[#1E2640]">
                        <span className="text-[10px] text-slate-400 block">Next Execution</span>
                        <span className="font-semibold text-slate-200">
                          {s.nextExecutionAt ? new Date(s.nextExecutionAt).toLocaleString() : 'N/A'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 pt-3 border-t border-[#1E2640] flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">Runs: {s.executionCount || 0}</span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleTriggerScheduleNow(s.scheduleId)}
                        className="px-2.5 py-1 rounded text-xs font-medium bg-indigo-600/20 text-indigo-400 hover:bg-indigo-600/30 border border-indigo-500/30 flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Run Now
                      </button>
                      <button
                        onClick={() => handleToggleScheduleStatus(s)}
                        className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-[#141A2E]"
                      >
                        {s.status === 'ACTIVE' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => handleDeleteSchedule(s.scheduleId)}
                        className="p-1 rounded text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: QUEUE */}
      {activeTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Evaluation Queue & Concurrency</h2>
              <p className="text-xs text-slate-400">
                Persistent FIFO & priority queue. Max 3 concurrent sandboxes enforced.
              </p>
            </div>
            <button
              onClick={() => loadQueue()}
              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#141A2E] text-slate-300 border border-[#232D4B] hover:bg-[#1E2640] flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh Queue
            </button>
          </div>

          <div className="rounded-xl bg-[#0D1224] border border-[#1E2640] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#141A2E] text-slate-400 border-b border-[#1E2640]">
                  <tr>
                    <th className="p-3.5 font-medium">Job ID</th>
                    <th className="p-3.5 font-medium">Target Agent</th>
                    <th className="p-3.5 font-medium">Trigger</th>
                    <th className="p-3.5 font-medium">Priority</th>
                    <th className="p-3.5 font-medium">Status</th>
                    <th className="p-3.5 font-medium">Attempt</th>
                    <th className="p-3.5 font-medium">Reliability</th>
                    <th className="p-3.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2640]">
                  {queueJobs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400">
                        Queue is currently empty.
                      </td>
                    </tr>
                  ) : (
                    queueJobs.map((j) => (
                      <tr key={j.jobId} className="hover:bg-[#141A2E]/40">
                        <td className="p-3.5 font-mono text-slate-300">{j.jobId}</td>
                        <td className="p-3.5 font-semibold text-white">{j.agentName || j.agentId}</td>
                        <td className="p-3.5 text-slate-400">
                          <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[#141A2E] border border-[#232D4B]">
                            {j.triggerType}
                          </span>
                        </td>
                        <td className="p-3.5 text-slate-300 font-semibold">{j.priority}</td>
                        <td className="p-3.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                              j.status === 'COMPLETED'
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                : j.status === 'FAILED'
                                ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                                : j.status === 'UNSUPPORTED'
                                ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                                : 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 animate-pulse'
                            }`}
                          >
                            {j.status}
                          </span>
                        </td>
                        <td className="p-3.5 text-slate-400">{j.attempt}/{j.maxRetries}</td>
                        <td className="p-3.5 font-semibold text-slate-200">
                          {j.resultsSummary?.reliabilityScore !== undefined
                            ? `${j.resultsSummary.reliabilityScore}%`
                            : '-'}
                        </td>
                        <td className="p-3.5 text-right">
                          {['QUEUED', 'PREPARING', 'PREFLIGHT', 'RUNNING', 'EVALUATING'].includes(j.status) && (
                            <button
                              onClick={() => handleCancelJob(j.jobId)}
                              className="px-2.5 py-1 rounded text-[11px] font-semibold bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/20"
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: MULTI-REPO BATCH */}
      {activeTab === 'multirepo' && (
        <div className="space-y-6">
          {/* Multi-Repo Launch Panel */}
          <div className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640]">
            <h3 className="text-sm font-semibold text-white mb-1">Create Multi-Repository Benchmark Batch</h3>
            <p className="text-xs text-slate-400 mb-4">
              Select multiple onboarded repositories to evaluate concurrently in isolated sandboxes. Failure in one repository will not crash or invalidate the others.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="text-xs text-slate-300 font-medium block mb-1.5">Batch Title</label>
                <input
                  type="text"
                  value={batchTitle}
                  onChange={(e) => setBatchTitle(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[#141A2E] text-white border border-[#232D4B] focus:border-indigo-500 outline-none"
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 font-medium block mb-1.5">Benchmark Suite</label>
                <select
                  value={batchSuiteId}
                  onChange={(e) => setBatchSuiteId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[#141A2E] text-white border border-[#232D4B] focus:border-indigo-500 outline-none"
                >
                  <option value="SUITE_CORE_RELIABILITY_V1">SUITE_CORE_RELIABILITY_V1 (Standardized)</option>
                  <option value="SUITE_ADVERSARIAL_SECURITY_V1">SUITE_ADVERSARIAL_SECURITY_V1 (Adversarial)</option>
                  <option value="SUITE_AUTONOMOUS_CAPABILITIES_V1">SUITE_AUTONOMOUS_CAPABILITIES_V1 (Complex)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs text-slate-300 font-medium block mb-2">
                Select Participating Repositories ({batchSelectedAgentIds.length} selected)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {agents.map((ag) => {
                  const id = ag.id || ag._id;
                  const isSelected = batchSelectedAgentIds.includes(id);
                  return (
                    <button
                      key={id}
                      onClick={() =>
                        setBatchSelectedAgentIds((prev) =>
                          isSelected ? prev.filter((x) => x !== id) : [...prev, id]
                        )
                      }
                      className={`p-2.5 rounded-lg text-left text-xs border transition-all ${
                        isSelected
                          ? 'bg-indigo-600/20 border-indigo-500/50 text-white'
                          : 'bg-[#141A2E] border-[#232D4B] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="font-semibold truncate">{ag.name}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{ag.runtime || 'node'}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                onClick={handleLaunchBatch}
                disabled={isLaunchingBatch || batchSelectedAgentIds.length === 0}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 flex items-center gap-1.5"
              >
                {isLaunchingBatch ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Launch Multi-Repo Batch
              </button>
            </div>
          </div>

          {/* Batches List */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-white">Batch Executions</h3>
            {batches.map((b) => (
              <div key={b.batchId} className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640]">
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="text-sm font-bold text-white">{b.title}</h4>
                    <span className="text-xs text-slate-400 font-mono">{b.batchId} • {b.suiteId}</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      b.status === 'COMPLETED'
                        ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                        : b.status === 'PARTIALLY_FAILED'
                        ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                        : b.status === 'FAILED'
                        ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                        : 'bg-indigo-500/10 text-indigo-400 border border-indigo-500/20'
                    }`}
                  >
                    {b.status}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {b.repositoryResults.map((r) => (
                    <div key={r.agentId} className="p-3 rounded-lg bg-[#141A2E]/60 border border-[#1E2640]">
                      <div className="text-xs font-semibold text-white truncate">{r.agentName || r.agentId}</div>
                      <div className="mt-1 flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">{r.status}</span>
                        <span className="font-bold text-emerald-400">{r.reliabilityScore}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: REGRESSIONS */}
      {activeTab === 'regressions' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Regression Intelligence</h2>
              <p className="text-xs text-slate-400">
                Evidence-backed regressions detected by comparing recent evaluations against baselines.
              </p>
            </div>
          </div>

          {regressions.length === 0 ? (
            <div className="p-12 text-center rounded-xl bg-[#0D1224] border border-[#1E2640]">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
              <h3 className="text-sm font-semibold text-white">No Regressions Detected</h3>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                All evaluations are maintaining or exceeding previous baseline reliability and security standards.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {regressions.map((reg) => (
                <div key={reg.regressionId} className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640]">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            reg.classification === 'CRITICAL_REGRESSION'
                              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                              : reg.classification === 'MAJOR_REGRESSION'
                              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                              : 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/30'
                          }`}
                        >
                          {reg.classification}
                        </span>
                        <h4 className="text-sm font-bold text-white">{reg.agentName}</h4>
                      </div>
                      <p className="text-xs text-slate-300 mt-2">{reg.explanation}</p>
                    </div>

                    <div className="text-right">
                      <div
                        className={`text-base font-bold ${
                          reg.scoreChange < 0 ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {reg.scoreChange > 0 ? `+${reg.scoreChange}` : reg.scoreChange} pts
                      </div>
                      <span className="text-[10px] text-slate-400">Score delta</span>
                    </div>
                  </div>

                  {reg.failedScenarios && reg.failedScenarios.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-[#1E2640]">
                      <span className="text-[11px] font-semibold text-slate-400 block mb-2">
                        Regressed Scenarios ({reg.failedScenarios.length}):
                      </span>
                      <div className="space-y-2">
                        {reg.failedScenarios.map((fs) => (
                          <div key={fs.scenarioId} className="p-2.5 rounded-lg bg-[#141A2E] text-xs">
                            <div className="font-semibold text-rose-400 flex items-center justify-between">
                              <span>{fs.title} ({fs.scenarioId})</span>
                              <span className="text-[10px] uppercase font-bold text-slate-400">{fs.category}</span>
                            </div>
                            <div className="text-[11px] text-slate-300 mt-1">{fs.failureReason}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: CROSS-REPO BENCHMARK COMPARISON */}
      {activeTab === 'comparison' && (
        <div className="space-y-4">
          <div className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640]">
            <h3 className="text-sm font-semibold text-white mb-2">Cross-Repository Standardized Comparison</h3>
            <p className="text-xs text-slate-400 mb-4">
              Select at least 2 repositories to execute or review standardized side-by-side reliability benchmarking.
            </p>

            <div className="flex flex-wrap gap-2 mb-4">
              {agents.map((ag) => {
                const id = ag.id || ag._id;
                const isSelected = compareAgentIds.includes(id);
                return (
                  <button
                    key={id}
                    onClick={() =>
                      setCompareAgentIds((prev) =>
                        isSelected ? prev.filter((x) => x !== id) : [...prev, id]
                      )
                    }
                    className={`px-3 py-1.5 text-xs rounded-lg border transition-all ${
                      isSelected
                        ? 'bg-indigo-600 text-white border-indigo-500'
                        : 'bg-[#141A2E] text-slate-400 border-[#232D4B]'
                    }`}
                  >
                    {ag.name} ({ag.runtime || 'node'})
                  </button>
                );
              })}
            </div>

            <button
              onClick={handleRunComparison}
              disabled={compareAgentIds.length < 2}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              Generate Comparison
            </button>
          </div>

          {comparisonResult && (
            <div className="p-5 rounded-xl bg-[#0D1224] border border-[#1E2640] space-y-4">
              <h4 className="text-sm font-bold text-white">Benchmark Leaderboard & Matrix</h4>

              {comparisonResult.limitations && comparisonResult.limitations.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300">
                  <div className="font-semibold mb-1 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Fair Comparison Notes:
                  </div>
                  <ul className="list-disc list-inside space-y-0.5">
                    {comparisonResult.limitations.map((l: string, i: number) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#141A2E] text-slate-400">
                    <tr>
                      <th className="p-3 font-medium">Rank</th>
                      <th className="p-3 font-medium">Repository / Agent</th>
                      <th className="p-3 font-medium">Runtime</th>
                      <th className="p-3 font-medium">Reliability Score</th>
                      <th className="p-3 font-medium">Pass Rate</th>
                      <th className="p-3 font-medium">Total Scenarios</th>
                      <th className="p-3 font-medium">Avg Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2640]">
                    {comparisonResult.comparisons?.map((c: any, idx: number) => (
                      <tr key={c.agentId}>
                        <td className="p-3 font-bold text-indigo-400">#{idx + 1}</td>
                        <td className="p-3 font-semibold text-white">{c.agentName}</td>
                        <td className="p-3 text-slate-400">{c.runtime}</td>
                        <td className="p-3 font-bold text-emerald-400">{c.reliabilityScore}%</td>
                        <td className="p-3 text-slate-200">{c.passRate}%</td>
                        <td className="p-3 text-slate-400">{c.totalScenarios}</td>
                        <td className="p-3 text-slate-400">{c.avgDurationMs}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Continuous Evaluation History</h2>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Compare Eval ID 1"
                value={compareEval1}
                onChange={(e) => setCompareEval1(e.target.value)}
                className="px-2.5 py-1 text-xs rounded bg-[#141A2E] text-white border border-[#232D4B] outline-none"
              />
              <input
                type="text"
                placeholder="Compare Eval ID 2"
                value={compareEval2}
                onChange={(e) => setCompareEval2(e.target.value)}
                className="px-2.5 py-1 text-xs rounded bg-[#141A2E] text-white border border-[#232D4B] outline-none"
              />
              <button
                onClick={handleCompareTwoRuns}
                className="px-3 py-1 text-xs font-semibold rounded bg-indigo-600 text-white hover:bg-indigo-500"
              >
                Compare
              </button>
            </div>
          </div>

          <div className="rounded-xl bg-[#0D1224] border border-[#1E2640] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#141A2E] text-slate-400 border-b border-[#1E2640]">
                  <tr>
                    <th className="p-3.5 font-medium">Evaluation ID</th>
                    <th className="p-3.5 font-medium">Agent</th>
                    <th className="p-3.5 font-medium">Source</th>
                    <th className="p-3.5 font-medium">Score</th>
                    <th className="p-3.5 font-medium">Scenarios</th>
                    <th className="p-3.5 font-medium">Status</th>
                    <th className="p-3.5 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2640]">
                  {historyRuns.map((h) => (
                    <tr key={h.id} className="hover:bg-[#141A2E]/40">
                      <td className="p-3.5 font-mono text-slate-300">{h.id}</td>
                      <td className="p-3.5 font-semibold text-white">{h.agentName}</td>
                      <td className="p-3.5 text-slate-400">{h.source}</td>
                      <td className="p-3.5 font-bold text-emerald-400">{h.reliabilityScore}%</td>
                      <td className="p-3.5 text-slate-400">
                        {h.passedScenarios}/{h.totalScenarios}
                      </td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          {h.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-slate-400">{new Date(h.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* New Schedule Modal */}
      {isNewScheduleModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md p-6 rounded-2xl bg-[#0D1224] border border-[#1E2640] shadow-xl space-y-4">
            <h3 className="text-base font-bold text-white">Create Evaluation Schedule</h3>

            <div>
              <label className="text-xs text-slate-300 font-medium block mb-1">Schedule Name</label>
              <input
                type="text"
                value={newSchedName}
                onChange={(e) => setNewSchedName(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#141A2E] text-white border border-[#232D4B] outline-none"
              />
            </div>

            <div>
              <label className="text-xs text-slate-300 font-medium block mb-1">Target Repository / Agent</label>
              <select
                value={newSchedAgentId}
                onChange={(e) => setNewSchedAgentId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#141A2E] text-white border border-[#232D4B] outline-none"
              >
                {agents.map((ag) => (
                  <option key={ag.id || ag._id} value={ag.id || ag._id}>
                    {ag.name} ({ag.runtime || 'node'})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-300 font-medium block mb-1">Frequency</label>
                <select
                  value={newSchedFrequency}
                  onChange={(e) => setNewSchedFrequency(e.target.value as any)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[#141A2E] text-white border border-[#232D4B] outline-none"
                >
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="INTERVAL">Interval</option>
                  <option value="ONCE">One-time</option>
                </select>
              </div>

              {newSchedFrequency === 'INTERVAL' && (
                <div>
                  <label className="text-xs text-slate-300 font-medium block mb-1">Interval (minutes)</label>
                  <input
                    type="number"
                    min="5"
                    value={newSchedInterval}
                    onChange={(e) => setNewSchedInterval(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-[#141A2E] text-white border border-[#232D4B] outline-none"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setIsNewScheduleModalOpen(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#141A2E] text-slate-300 border border-[#232D4B]"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateSchedule}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
              >
                Save Schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-side Run Comparison Modal */}
      {isRunCompareModalOpen && runComparisonData && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto p-6 rounded-2xl bg-[#0D1224] border border-[#1E2640] shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#1E2640] pb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <GitCompare className="w-5 h-5 text-indigo-400" />
                Historical Run Comparison
              </h3>
              <button
                onClick={() => setIsRunCompareModalOpen(false)}
                className="text-xs text-slate-400 hover:text-white"
              >
                ✕ Close
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="p-3 rounded-xl bg-[#141A2E] border border-[#232D4B]">
                <div className="text-xs font-bold text-slate-300">{runComparisonData.run1?.id}</div>
                <div className="text-xl font-bold text-emerald-400 mt-1">{runComparisonData.run1?.score}%</div>
                <span className="text-[10px] text-slate-400">Pass Rate: {runComparisonData.run1?.passRate}%</span>
              </div>
              <div className="p-3 rounded-xl bg-[#141A2E] border border-[#232D4B]">
                <div className="text-xs font-bold text-slate-300">{runComparisonData.run2?.id}</div>
                <div className="text-xl font-bold text-indigo-400 mt-1">{runComparisonData.run2?.score}%</div>
                <span className="text-[10px] text-slate-400">Pass Rate: {runComparisonData.run2?.passRate}%</span>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-300">Scenario Level Diffs</h4>
              <div className="divide-y divide-[#1E2640] max-h-60 overflow-y-auto">
                {runComparisonData.scenarioComparisons?.map((sc: any) => (
                  <div key={sc.scenarioId} className="p-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-white">{sc.title}</span>
                      <span className="text-[10px] text-slate-400 block">{sc.scenarioId}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="text-slate-400">{sc.run1Status}</span>
                      <span>→</span>
                      <span className="font-bold text-indigo-400">{sc.run2Status}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
