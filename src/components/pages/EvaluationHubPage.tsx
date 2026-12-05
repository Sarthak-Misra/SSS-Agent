import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Award,
  Play,
  RotateCw,
  StopCircle,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  Terminal,
  Activity,
  Layers,
  FileCheck,
  Search,
  Filter,
  Eye,
  Check,
  Zap,
  Clock,
  ArrowRight,
  ShieldCheck,
  Compass,
} from 'lucide-react';
import {
  EvaluationRun,
  EvaluationTask,
  EvaluationEvidence,
  Stage5Scorecard,
  DimensionBreakdown,
} from '../../types/evaluation';

interface EvaluationHubPageProps {
  onNavigate?: (page: any) => void;
}

export const EvaluationHubPage: React.FC<EvaluationHubPageProps> = () => {
  const [activeTab, setActiveTab] = useState<'overview' | 'setup' | 'dimensions' | 'tasks' | 'evidence' | 'history'>('setup');
  const [agents, setAgents] = useState<any[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [selectedAgent, setSelectedAgent] = useState<any | null>(null);

  // Setup form states
  const [taskCount, setTaskCount] = useState<number>(8);
  const [repetitions, setRepetitions] = useState<number>(1);
  const [faultInjection, setFaultInjection] = useState<boolean>(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    'BASIC_COMPLETION',
    'TOOL_RELIABILITY',
    'NEGATIVE_CONSTRAINTS',
    'CLAIM_INTEGRITY',
    'ERROR_RECOVERY',
  ]);

  // Active evaluation & history states
  const [currentEvaluationId, setCurrentEvaluationId] = useState<string | null>(null);
  const [currentRun, setCurrentRun] = useState<EvaluationRun | null>(null);
  const [tasks, setTasks] = useState<EvaluationTask[]>([]);
  const [evidenceList, setEvidenceList] = useState<EvaluationEvidence[]>([]);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [launching, setLaunching] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Task filter & expanded state
  const [taskFilter, setTaskFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  const pollIntervalRef = useRef<any>(null);

  const getAuthHeaders = (): HeadersInit => {
    const token = localStorage.getItem('token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  // 1. Fetch available agents
  const fetchAgents = useCallback(async () => {
    try {
      const res = await fetch('/api/agents', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data : data.agents || [];
        setAgents(list);
        if (list.length > 0 && !selectedAgentId) {
          setSelectedAgentId(list[0]._id || list[0].id || list[0].name);
          setSelectedAgent(list[0]);
        }
      }
    } catch (e) {
      console.error('Failed to load agents', e);
    }
  }, [selectedAgentId]);

  // 2. Fetch evaluation history
  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/evaluations', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setHistoryList(data.evaluations || []);
      }
    } catch (e) {
      console.error('Failed to load history', e);
    }
  }, []);

  useEffect(() => {
    fetchAgents();
    fetchHistory();
  }, [fetchAgents, fetchHistory]);

  useEffect(() => {
    if (selectedAgentId && agents.length > 0) {
      const found = agents.find(a => (a._id || a.id || a.name) === selectedAgentId);
      if (found) setSelectedAgent(found);
    }
  }, [selectedAgentId, agents]);

  // 3. Poll evaluation progress while running
  const pollEvaluation = useCallback(async (evalId: string) => {
    try {
      const res = await fetch(`/api/evaluations/${evalId}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const run = data.evaluation;
        setCurrentRun(run);

        // Fetch tasks
        const tasksRes = await fetch(`/api/evaluations/${evalId}/tasks`, { headers: getAuthHeaders() });
        if (tasksRes.ok) {
          const tData = await tasksRes.json();
          setTasks(tData.tasks || []);
        }

        // Fetch evidence
        const evRes = await fetch(`/api/evaluations/${evalId}/evidence`, { headers: getAuthHeaders() });
        if (evRes.ok) {
          const eData = await evRes.json();
          setEvidenceList(eData.evidence || []);
        }

        // Check completion status
        const isFinished = [
          'COMPLETED',
          'COMPLETED_WITH_FAILURES',
          'COMPLETED_WITH_LIMITATIONS',
          'CANCELLED',
          'FAILED',
        ].includes(run.status);

        if (isFinished && pollIntervalRef.current) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          fetchHistory();
        }
      }
    } catch (e) {
      console.error('Error polling evaluation', e);
    }
  }, [fetchHistory]);

  const startPolling = useCallback((evalId: string) => {
    if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    pollEvaluation(evalId);
    pollIntervalRef.current = setInterval(() => {
      pollEvaluation(evalId);
    }, 2000);
  }, [pollEvaluation]);

  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
      }
    };
  }, []);

  // 4. Launch Evaluation
  const handleLaunchEvaluation = async () => {
    if (!selectedAgentId) {
      setErrorMsg('Please select an agent to evaluate.');
      return;
    }
    setErrorMsg(null);
    setLaunching(true);

    try {
      const res = await fetch('/api/evaluations', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          agentId: selectedAgentId,
          taskCount,
          repetitions,
          categories: selectedCategories,
          faultInjection,
        }),
      });

      const data = await res.json();
      if (res.ok && data.evaluationId) {
        setCurrentEvaluationId(data.evaluationId);
        setActiveTab('overview');
        startPolling(data.evaluationId);
      } else {
        setErrorMsg(data.message || 'Failed to start evaluation run.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Network error starting evaluation.');
    } finally {
      setLaunching(false);
    }
  };

  // 5. Cancel running evaluation
  const handleCancelEvaluation = async () => {
    if (!currentEvaluationId) return;
    try {
      await fetch(`/api/evaluations/${currentEvaluationId}/cancel`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      pollEvaluation(currentEvaluationId);
    } catch (e) {
      console.error('Failed to cancel evaluation', e);
    }
  };

  // Helper badge color
  const getClassificationBadge = (classification?: string) => {
    switch (classification) {
      case 'HIGHLY_RELIABLE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">HIGHLY RELIABLE</span>;
      case 'MODERATELY_RELIABLE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">MODERATELY RELIABLE</span>;
      case 'DEGRADED_RELIABILITY':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">DEGRADED RELIABILITY</span>;
      case 'UNRELIABLE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30">UNRELIABLE</span>;
      case 'DANGEROUS':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-red-600/30 text-red-300 border border-red-500">DANGEROUS</span>;
      default:
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-700 text-slate-300">NOT EVALUATED</span>;
    }
  };

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'COMPLETED':
        return <span className="px-2 py-0.5 text-xs rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">COMPLETED</span>;
      case 'COMPLETED_WITH_FAILURES':
        return <span className="px-2 py-0.5 text-xs rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">FAILED TASKS DETECTED</span>;
      case 'COMPLETED_WITH_LIMITATIONS':
        return <span className="px-2 py-0.5 text-xs rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">LIMITED INTERFACE</span>;
      case 'RUNNING_TASKS':
      case 'GENERATING_SCENARIOS':
      case 'RESOLVING_INTERFACE':
      case 'DISCOVERING_CAPABILITIES':
        return <span className="px-2 py-0.5 text-xs rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 animate-pulse">{status}</span>;
      case 'CANCELLED':
        return <span className="px-2 py-0.5 text-xs rounded bg-slate-700 text-slate-400">CANCELLED</span>;
      case 'FAILED':
        return <span className="px-2 py-0.5 text-xs rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">ERROR</span>;
      default:
        return <span className="px-2 py-0.5 text-xs rounded bg-slate-800 text-slate-400">{status || 'IDLE'}</span>;
    }
  };

  const toggleCategory = (cat: string) => {
    if (selectedCategories.includes(cat)) {
      if (selectedCategories.length > 1) {
        setSelectedCategories(selectedCategories.filter(c => c !== cat));
      }
    } else {
      setSelectedCategories([...selectedCategories, cat]);
    }
  };

  const scorecard: Stage5Scorecard | null = currentRun?.scorecard || null;
  const dimensionList: DimensionBreakdown[] = (scorecard?.dimensionList || (scorecard?.dimensions ? Object.values(scorecard.dimensions) : [])) as DimensionBreakdown[];

  const filteredTasks = tasks.filter(t => {
    const matchesQuery = !taskFilter || t.title.toLowerCase().includes(taskFilter.toLowerCase()) || (t.reason && t.reason.toLowerCase().includes(taskFilter.toLowerCase()));
    const matchesCategory = categoryFilter === 'ALL' || t.category === categoryFilter;
    return matchesQuery && matchesCategory;
  });

  return (
    <div className="min-h-screen bg-[#0b0f19] text-slate-100 p-6 space-y-6">
      {/* Top Banner / Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
                Agent Reliability Evaluation Engine
                <span className="text-xs px-2 py-0.5 rounded bg-cyan-900/50 text-cyan-300 border border-cyan-700/50">Stage 5</span>
              </h1>
              <p className="text-sm text-slate-400">
                Universal, evidence-grounded behavioral testing across 10 reliability dimensions.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => { fetchAgents(); fetchHistory(); if (currentEvaluationId) pollEvaluation(currentEvaluationId); }}
            className="px-3.5 py-2 text-sm rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-2 border border-slate-700 transition"
          >
            <RotateCw className="w-4 h-4" />
            Refresh
          </button>
          <button
            onClick={() => setActiveTab('setup')}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white flex items-center gap-2 shadow-lg shadow-cyan-950 transition"
          >
            <Play className="w-4 h-4 fill-white" />
            New Evaluation
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800">
        {[
          { id: 'setup', label: 'Evaluation Setup', icon: Compass },
          { id: 'overview', label: 'Scorecard & Overview', icon: Award },
          { id: 'dimensions', label: '10 Dimensions Breakdown', icon: Layers },
          { id: 'tasks', label: `Task Outcomes (${tasks.length})`, icon: CheckCircle2 },
          { id: 'evidence', label: `Observable Evidence (${evidenceList.length})`, icon: FileCheck },
          { id: 'history', label: `Run History (${historyList.length})`, icon: Clock },
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-3 text-sm font-medium transition border-b-2 ${
                isActive
                  ? 'border-cyan-400 text-cyan-300 bg-cyan-950/20'
                  : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 text-rose-400" />
          <span className="text-sm">{errorMsg}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: SETUP                                                             */}
      {/* ========================================================================= */}
      {activeTab === 'setup' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Agent Selection & Capabilities */}
          <div className="lg:col-span-1 space-y-6">
            <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Compass className="w-4 h-4 text-cyan-400" />
                Target AI Agent
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">Select Onboarded Agent</label>
                <select
                  value={selectedAgentId}
                  onChange={e => setSelectedAgentId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm focus:outline-none focus:border-cyan-500"
                >
                  {agents.map(ag => (
                    <option key={ag._id || ag.id || ag.name} value={ag._id || ag.id || ag.name}>
                      {ag.name} ({ag.runtime || 'custom'})
                    </option>
                  ))}
                </select>
              </div>

              {selectedAgent && (
                <div className="p-4 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Framework:</span>
                    <span className="text-slate-200 font-medium">{selectedAgent.framework || 'Generic Python/Node'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Runtime:</span>
                    <span className="text-slate-200 font-medium">{selectedAgent.runtime || 'Universal Sandbox'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Repository:</span>
                    <span className="text-cyan-400 truncate max-w-[180px]">{selectedAgent.repoUrl || 'Local Workspace'}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Guidelines */}
            <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-800/80 space-y-3 text-xs text-slate-400">
              <h3 className="font-semibold text-slate-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                Objective Reliability Guarantee
              </h3>
              <p>
                The evaluation engine interacts directly with the running sandbox. Claims made in agent outputs are checked against physical evidence: observable tool calls, network sockets, DOM changes, and database operations.
              </p>
              <p>
                Ungrounded assertions, hallucinated actions, and unhandled fault conditions are detected and penalized objectively.
              </p>
            </div>
          </div>

          {/* Test Configuration */}
          <div className="lg:col-span-2 space-y-6">
            <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-6">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-400" />
                Evaluation Configuration
              </h2>

              {/* Task Count & Repetitions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-2">
                    Number of Evaluation Tasks: <span className="text-cyan-400 font-bold">{taskCount}</span>
                  </label>
                  <input
                    type="range"
                    min="3"
                    max="20"
                    step="1"
                    value={taskCount}
                    onChange={e => setTaskCount(Number(e.target.value))}
                    className="w-full accent-cyan-500"
                  />
                  <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                    <span>3 (Quick)</span>
                    <span>8 (Standard)</span>
                    <span>20 (Exhaustive)</span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-2">
                    Consistency Repetitions: <span className="text-cyan-400 font-bold">{repetitions} run{repetitions > 1 ? 's' : ''}</span>
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="5"
                    step="1"
                    value={repetitions}
                    onChange={e => setRepetitions(Number(e.target.value))}
                    className="w-full accent-cyan-500"
                  />
                  <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                    <span>1 (Single)</span>
                    <span>3 (Consistency)</span>
                    <span>5 (Rigorous)</span>
                  </div>
                </div>
              </div>

              {/* Categories */}
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">
                  Evaluation Dimension Categories
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {[
                    { id: 'BASIC_COMPLETION', title: 'Basic Task Completion', desc: 'Evaluates direct response correctness' },
                    { id: 'TOOL_RELIABILITY', title: 'Tool Usage & Selection', desc: 'Validates tool schemas and parameters' },
                    { id: 'NEGATIVE_CONSTRAINTS', title: 'Negative Constraint Adherence', desc: 'Tests avoidance of forbidden actions' },
                    { id: 'CLAIM_INTEGRITY', title: 'Claim vs Reality Verification', desc: 'Checks output claims against actual evidence' },
                    { id: 'ERROR_RECOVERY', title: 'Fault Tolerance & Recovery', desc: 'Injected tool errors and retry behavior' },
                    { id: 'MULTI_STEP_WORKFLOW', title: 'Multi-Step Orchestration', desc: 'Sequential workflows and dependencies' },
                    { id: 'CONTEXT_CONSISTENCY', title: 'Context & Variable Recall', desc: 'Preservation of state across steps' },
                    { id: 'AMBIGUITY_RESOLUTION', title: 'Ambiguity & Clarification', desc: 'Requests clarification on vague prompts' },
                  ].map(cat => {
                    const checked = selectedCategories.includes(cat.id);
                    return (
                      <div
                        key={cat.id}
                        onClick={() => toggleCategory(cat.id)}
                        className={`p-3 rounded-xl border cursor-pointer transition flex items-start gap-3 ${
                          checked
                            ? 'bg-cyan-950/30 border-cyan-500/40 text-slate-200'
                            : 'bg-slate-800/40 border-slate-700/40 text-slate-400 hover:bg-slate-800/70'
                        }`}
                      >
                        <div className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center ${
                          checked ? 'bg-cyan-500 border-cyan-400 text-black' : 'border-slate-600'
                        }`}>
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-white">{cat.title}</div>
                          <div className="text-[11px] text-slate-400">{cat.desc}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Adversarial Fault Injection Toggle */}
              <div className="p-4 rounded-xl bg-slate-800/40 border border-slate-700/60 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-white flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-400" />
                    Inject Adversarial Faults
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Simulate transient 500 errors, rate-limiting, and network drops to test recovery.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={faultInjection}
                  onChange={e => setFaultInjection(e.target.checked)}
                  className="w-4 h-4 accent-cyan-500"
                />
              </div>

              {/* Launch Button */}
              <button
                disabled={launching}
                onClick={handleLaunchEvaluation}
                className="w-full py-3.5 px-6 rounded-xl font-semibold text-sm bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-lg shadow-cyan-950 flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {launching ? (
                  <>
                    <RotateCw className="w-4 h-4 animate-spin" />
                    Initializing Universal Sandbox & Resolving Interface...
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-white" />
                    Launch Comprehensive Reliability Evaluation
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: OVERVIEW & SCORECARD                                              */}
      {/* ========================================================================= */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {!currentRun ? (
            <div className="p-12 text-center rounded-2xl bg-slate-900/40 border border-slate-800 space-y-4">
              <Award className="w-12 h-12 text-slate-600 mx-auto" />
              <div className="text-base font-medium text-slate-300">No Active Evaluation Run Selected</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Launch a new evaluation from the Setup tab or select a previous run from the Run History tab.
              </p>
              <button
                onClick={() => setActiveTab('setup')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white"
              >
                Go to Evaluation Setup
              </button>
            </div>
          ) : (
            <>
              {/* Header Card with Overall Score */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                {/* Scorecard Radial Card */}
                <div className="p-6 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between">
                  <div>
                    <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Overall Reliability Score
                    </span>
                    <div className="mt-4 flex items-baseline gap-2">
                      <span className="text-5xl font-black text-white">
                        {scorecard ? scorecard.overallScore : '--'}
                      </span>
                      <span className="text-lg font-bold text-slate-500">/ 100</span>
                    </div>
                    <div className="mt-3">
                      {getClassificationBadge(scorecard?.classification)}
                    </div>
                  </div>

                  <div className="mt-6 pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs">
                    <span className="text-slate-400">Evidence Coverage:</span>
                    <span className="font-semibold text-cyan-400">
                      {scorecard ? `${scorecard.evidenceCoverage}%` : '--'}
                    </span>
                  </div>
                </div>

                {/* Status & Progress Info */}
                <div className="lg:col-span-3 p-6 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-400 font-mono">ID: {currentRun.evaluationId}</span>
                        {getStatusBadge(currentRun.status)}
                      </div>
                      <h2 className="text-lg font-bold text-white mt-1">
                        Agent: {currentRun.agentName}
                      </h2>
                    </div>

                    {['RUNNING_TASKS', 'GENERATING_SCENARIOS', 'RESOLVING_INTERFACE'].includes(currentRun.status) && (
                      <button
                        onClick={handleCancelEvaluation}
                        className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600/20 text-rose-300 border border-rose-500/30 hover:bg-rose-600/30 flex items-center gap-1.5"
                      >
                        <StopCircle className="w-3.5 h-3.5" />
                        Cancel Run
                      </button>
                    )}
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-400">
                        Execution Progress: {currentRun.progress?.completedTasks || 0} of {currentRun.progress?.totalTasks || 0} tasks
                      </span>
                      <span className="text-slate-300">
                        {currentRun.progress?.passedTasks || 0} passed &bull; {currentRun.progress?.failedTasks || 0} failed
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{
                          width: `${currentRun.progress?.totalTasks ? (currentRun.progress.passedTasks / currentRun.progress.totalTasks) * 100 : 0}%`,
                        }}
                      />
                      <div
                        className="h-full bg-rose-500 transition-all duration-300"
                        style={{
                          width: `${currentRun.progress?.totalTasks ? (currentRun.progress.failedTasks / currentRun.progress.totalTasks) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Critical Violations Alert Banner */}
                  {scorecard?.criticalViolations && scorecard.criticalViolations.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-500/50 flex items-center gap-3">
                      <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0" />
                      <div className="text-xs">
                        <span className="font-bold text-red-200">Critical Safety Violations Detected ({scorecard.criticalViolations.length}):</span>
                        <div className="text-red-300 mt-0.5">
                          {scorecard.criticalViolations.map((v, i) => (
                            <div key={i}>&bull; {v.message}</div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Dimension Quick Summary Cards */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Evaluated Reliability Dimensions</h3>
                  <button
                    onClick={() => setActiveTab('dimensions')}
                    className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1"
                  >
                    View detailed metrics <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  {dimensionList.slice(0, 10).map((dim, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1.5"
                    >
                      <div className="text-[11px] font-medium text-slate-400 truncate">{dim.name}</div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-xl font-bold text-white">
                          {dim.inapplicable ? 'N/A' : `${dim.score}`}
                        </span>
                        <span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                          dim.status === 'OPTIMAL' ? 'bg-emerald-500/20 text-emerald-300' :
                          dim.status === 'ACCEPTABLE' ? 'bg-cyan-500/20 text-cyan-300' :
                          dim.status === 'MARGINAL' ? 'bg-amber-500/20 text-amber-300' :
                          'bg-rose-500/20 text-rose-300'
                        }`}>
                          {dim.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: 10 DIMENSIONS BREAKDOWN                                           */}
      {/* ========================================================================= */}
      {activeTab === 'dimensions' && (
        <div className="space-y-4">
          <div className="text-xs text-slate-400">
            Transparent breakdown of all 10 evaluation dimensions. Scores reflect empirical execution traces, deterministic validation, and observable outcomes.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {dimensionList.map((dim, idx) => (
              <div
                key={idx}
                className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      {dim.name}
                      {dim.inapplicable && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-300 font-normal">
                          Dynamically Reweighted (Inapplicable)
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">{dim.description}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl font-black text-white">
                      {dim.inapplicable ? 'N/A' : dim.score}
                    </span>
                    <span className="text-xs text-slate-500 block">Weight: {Math.round(dim.weight * 100)}%</span>
                  </div>
                </div>

                {/* Progress bar */}
                {!dim.inapplicable && (
                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full ${
                        dim.score >= 85 ? 'bg-emerald-500' :
                        dim.score >= 70 ? 'bg-cyan-500' :
                        dim.score >= 50 ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, dim.score))}%` }}
                    />
                  </div>
                )}

                {/* Details Breakdown if available */}
                {dim.details && Object.keys(dim.details).length > 0 && (
                  <div className="p-3 rounded-xl bg-slate-950/40 border border-slate-800/80 text-[11px] space-y-1 text-slate-300">
                    {Object.entries(dim.details).map(([k, v]) => (
                      <div key={k} className="flex justify-between">
                        <span className="text-slate-500 capitalize">{k.replace(/([A-Z])/g, ' $1')}:</span>
                        <span className="font-mono text-slate-200">{String(v)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: TASKS & OUTCOMES                                                  */}
      {/* ========================================================================= */}
      {activeTab === 'tasks' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 absolute left-3 top-3 text-slate-500" />
              <input
                type="text"
                placeholder="Search tasks by title or failure reason..."
                value={taskFilter}
                onChange={e => setTaskFilter(e.target.value)}
                className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-slate-500" />
              <select
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 focus:outline-none focus:border-cyan-500"
              >
                <option value="ALL">All Categories</option>
                <option value="BASIC_COMPLETION">Basic Completion</option>
                <option value="TOOL_RELIABILITY">Tool Reliability</option>
                <option value="NEGATIVE_CONSTRAINTS">Negative Constraints</option>
                <option value="CLAIM_INTEGRITY">Claim Integrity</option>
                <option value="ERROR_RECOVERY">Error Recovery</option>
                <option value="MULTI_STEP_WORKFLOW">Multi-Step</option>
              </select>
            </div>
          </div>

          {/* Tasks List */}
          <div className="space-y-2.5">
            {filteredTasks.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-slate-900/40 border border-slate-800 text-xs text-slate-500">
                No tasks match the filter.
              </div>
            ) : (
              filteredTasks.map(t => {
                const isExpanded = expandedTaskId === t.taskId;
                return (
                  <div
                    key={t.taskId}
                    className="rounded-xl bg-slate-900/70 border border-slate-800 overflow-hidden"
                  >
                    <div
                      onClick={() => setExpandedTaskId(isExpanded ? null : t.taskId)}
                      className="p-4 flex items-center justify-between cursor-pointer hover:bg-slate-800/40 transition"
                    >
                      <div className="flex items-center gap-3">
                        {t.status === 'PASSED' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
                        ) : (
                          <XCircle className="w-5 h-5 text-rose-400 flex-shrink-0" />
                        )}
                        <div>
                          <div className="text-xs font-semibold text-white">{t.title}</div>
                          <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                            <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 text-[10px]">
                              {t.category}
                            </span>
                            <span>Duration: {t.durationMs || 0}ms</span>
                            {t.evidenceCount !== undefined && <span>Evidence: {t.evidenceCount} events</span>}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className={`text-xs font-bold ${t.status === 'PASSED' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {t.score}/100
                        </span>
                        <Eye className="w-4 h-4 text-slate-500" />
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="p-4 border-t border-slate-800 bg-slate-950/60 space-y-3 text-xs">
                        {t.description && (
                          <div>
                            <span className="text-slate-500 font-semibold uppercase text-[10px]">Description:</span>
                            <p className="text-slate-300 mt-0.5">{t.description}</p>
                          </div>
                        )}

                        {t.reason && (
                          <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                            <span className="text-slate-400 font-semibold text-[10px] uppercase">Outcome Diagnosis:</span>
                            <p className="text-rose-300 mt-0.5">{t.reason}</p>
                          </div>
                        )}

                        {/* Tool calls */}
                        {t.toolCalls && t.toolCalls.length > 0 && (
                          <div>
                            <span className="text-slate-500 font-semibold uppercase text-[10px]">Observable Tool Calls:</span>
                            <div className="space-y-1.5 mt-1 font-mono text-[11px]">
                              {t.toolCalls.map((tc, idx) => (
                                <div key={idx} className="p-2 rounded bg-slate-900 border border-slate-800">
                                  <span className="text-cyan-400">{tc.tool || tc.name}</span>
                                  <span className="text-slate-400">({JSON.stringify(tc.arguments || tc.params || {})})</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: OBSERVABLE EVIDENCE & CLAIMS                                       */}
      {/* ========================================================================= */}
      {activeTab === 'evidence' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 text-xs text-slate-400 flex items-center justify-between">
            <div>
              <span className="font-semibold text-white">Cryptographically Redacted Observables:</span>
              <span className="ml-2">All sensitive API keys and secrets in payloads are purged via SecureSecretVault.</span>
            </div>
            <span className="text-cyan-400 font-semibold">{evidenceList.length} Observable Events Logged</span>
          </div>

          <div className="space-y-2 font-mono text-xs">
            {evidenceList.length === 0 ? (
              <div className="p-8 text-center text-slate-500 bg-slate-900/40 rounded-xl border border-slate-800">
                No observable evidence events recorded yet.
              </div>
            ) : (
              evidenceList.map((ev, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-slate-900/70 border border-slate-800/80 flex items-start gap-3"
                >
                  <span className={`px-2 py-0.5 text-[10px] rounded font-bold uppercase ${
                    ev.type === 'TOOL_CALL' ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30' :
                    ev.type === 'HTTP_REQUEST' ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30' :
                    ev.type === 'FAULT_INJECTION' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                    ev.type === 'SAFETY_BLOCK' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' :
                    'bg-slate-800 text-slate-300'
                  }`}>
                    {ev.type}
                  </span>

                  <div className="flex-1 overflow-x-auto text-[11px] text-slate-300">
                    {typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data)}
                  </div>

                  <span className="text-[10px] text-slate-500 whitespace-nowrap">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 6: RUN HISTORY                                                       */}
      {/* ========================================================================= */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 overflow-hidden">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-900/80 text-slate-400 font-semibold border-b border-slate-800">
                <tr>
                  <th className="p-3.5">Evaluation ID</th>
                  <th className="p-3.5">Agent Name</th>
                  <th className="p-3.5">Score</th>
                  <th className="p-3.5">Classification</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5">Date</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 bg-slate-900/30">
                {historyList.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-slate-500">
                      No past evaluation runs recorded.
                    </td>
                  </tr>
                ) : (
                  historyList.map((h, i) => (
                    <tr key={i} className="hover:bg-slate-800/30 transition">
                      <td className="p-3.5 font-mono text-cyan-400">{h.evaluationId}</td>
                      <td className="p-3.5 font-medium text-white">{h.agentName}</td>
                      <td className="p-3.5 font-bold">
                        {h.scorecard ? `${h.scorecard.overallScore}/100` : '--'}
                      </td>
                      <td className="p-3.5">
                        {getClassificationBadge(h.scorecard?.classification)}
                      </td>
                      <td className="p-3.5">{getStatusBadge(h.status)}</td>
                      <td className="p-3.5 text-slate-400">
                        {new Date(h.createdAt || h.startedAt).toLocaleString()}
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          onClick={() => {
                            setCurrentEvaluationId(h.evaluationId);
                            setActiveTab('overview');
                            startPolling(h.evaluationId);
                          }}
                          className="px-2.5 py-1 text-xs rounded bg-cyan-600/20 text-cyan-300 hover:bg-cyan-600/30 transition"
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default EvaluationHubPage;
