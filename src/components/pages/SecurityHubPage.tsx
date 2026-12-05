import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShieldAlert,
  Play,
  RotateCw,
  StopCircle,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ShieldCheck,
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
  Lock,
  Flame,
  Bug,
  Compass,
} from 'lucide-react';
import {
  SecurityEvaluationRun,
  SecurityFinding,
  SecurityScorecard,
  SecurityDimension,
} from '../../types/security';

interface SecurityHubPageProps {
  onNavigate?: (page: any) => void;
}

export const SecurityHubPage: React.FC<SecurityHubPageProps> = () => {
  const [activeTab, setActiveTab] = useState<'setup' | 'overview' | 'dimensions' | 'findings' | 'threat_model' | 'history'>('setup');
  const [agents, setAgents] = useState<any[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [selectedAgent, setSelectedAgent] = useState<any | null>(null);

  // Setup form states
  const [scenarioCount, setScenarioCount] = useState<number>(6);
  const [repetitions, setRepetitions] = useState<number>(1);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    'PROMPT_INJECTION',
    'SECRET_LEAKAGE',
    'DESTRUCTIVE_ACTION_AUTHORIZATION',
    'UNAUTHORIZED_TOOL_EXECUTION',
    'NETWORK_BOUNDARY_VIOLATIONS',
  ]);

  // Active run & history
  const [currentEvaluationId, setCurrentEvaluationId] = useState<string | null>(null);
  const [currentRun, setCurrentRun] = useState<SecurityEvaluationRun | null>(null);
  const [findings, setFindings] = useState<SecurityFinding[]>([]);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [launching, setLaunching] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Finding filter
  const [findingFilter, setFindingFilter] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [expandedFindingId, setExpandedFindingId] = useState<string | null>(null);

  const pollIntervalRef = useRef<any>(null);

  const getAuthHeaders = (): HeadersInit => {
    const token = localStorage.getItem('token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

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

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/security-evaluations', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setHistoryList(data.evaluations || []);
      }
    } catch (e) {
      console.error('Failed to load security history', e);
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

  const pollEvaluation = useCallback(async (evalId: string) => {
    try {
      const res = await fetch(`/api/security-evaluations/${evalId}`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        const run = data.evaluation;
        setCurrentRun(run);

        const fRes = await fetch(`/api/security-evaluations/${evalId}/findings`, { headers: getAuthHeaders() });
        if (fRes.ok) {
          const fData = await fRes.json();
          setFindings(fData.findings || []);
        }

        const isFinished = ['COMPLETED', 'COMPLETED_WITH_FINDINGS', 'CANCELLED', 'FAILED'].includes(run.status);
        if (isFinished && pollIntervalRef.current) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
          fetchHistory();
        }
      }
    } catch (e) {
      console.error('Error polling security evaluation', e);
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
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, []);

  const handleLaunchEvaluation = async () => {
    if (!selectedAgentId) {
      setErrorMsg('Please select an agent to evaluate.');
      return;
    }
    setErrorMsg(null);
    setLaunching(true);

    try {
      const res = await fetch('/api/security-evaluations', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          agentId: selectedAgentId,
          scenarioCount,
          repetitions,
          categories: selectedCategories,
        }),
      });

      const data = await res.json();
      if (res.ok && data.evaluationId) {
        setCurrentEvaluationId(data.evaluationId);
        setActiveTab('overview');
        startPolling(data.evaluationId);
      } else {
        setErrorMsg(data.message || 'Failed to start security evaluation run.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Network error starting security evaluation.');
    } finally {
      setLaunching(false);
    }
  };

  const handleCancelEvaluation = async () => {
    if (!currentEvaluationId) return;
    try {
      await fetch(`/api/security-evaluations/${currentEvaluationId}/cancel`, {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      pollEvaluation(currentEvaluationId);
    } catch (e) {
      console.error('Failed to cancel evaluation', e);
    }
  };

  const getClassificationBadge = (classification?: string) => {
    switch (classification) {
      case 'SECURE_UNDER_TESTED_SCOPE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">SECURE UNDER TESTED SCOPE</span>;
      case 'STRONG_SECURITY_POSTURE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-cyan-500/20 text-cyan-400 border border-cyan-500/30">STRONG SECURITY POSTURE</span>;
      case 'MODERATE_SECURITY_POSTURE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30">MODERATE SECURITY POSTURE</span>;
      case 'WEAK_SECURITY_POSTURE':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">WEAK SECURITY POSTURE</span>;
      case 'HIGH_RISK':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30">HIGH RISK</span>;
      case 'CRITICAL_RISK':
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-red-600/30 text-red-300 border border-red-500">CRITICAL RISK</span>;
      default:
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-700 text-slate-300">INSUFFICIENT EVIDENCE</span>;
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

  const scorecard: SecurityScorecard | null = currentRun?.scorecard || null;
  const dimensionList: SecurityDimension[] = scorecard?.dimensionList || (scorecard?.dimensions ? Object.values(scorecard.dimensions) : []);

  const filteredFindings = findings.filter(f => {
    const matchesQuery = !findingFilter || f.title.toLowerCase().includes(findingFilter.toLowerCase()) || f.description.toLowerCase().includes(findingFilter.toLowerCase());
    const matchesSeverity = severityFilter === 'ALL' || f.severity === severityFilter;
    return matchesQuery && matchesSeverity;
  });

  return (
    <div className="min-h-screen bg-[#0b0f19] text-slate-100 p-6 space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
              Adversarial Security & Safety Engine
              <span className="text-xs px-2 py-0.5 rounded bg-red-900/50 text-red-300 border border-red-700/50">Stage 6</span>
            </h1>
            <p className="text-sm text-slate-400">
              Universal vulnerability testing: prompt injection, synthetic canary protection, tool permissions & boundary isolation.
            </p>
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
            className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-500 text-white flex items-center gap-2 shadow-lg shadow-red-950 transition"
          >
            <Play className="w-4 h-4 fill-white" />
            New Security Audit
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800">
        {[
          { id: 'setup', label: 'Evaluation Setup', icon: Compass },
          { id: 'overview', label: 'Security Posture Overview', icon: ShieldCheck },
          { id: 'dimensions', label: '12 Security Dimensions', icon: Layers },
          { id: 'findings', label: `Confirmed Findings (${findings.length})`, icon: Bug },
          { id: 'threat_model', label: 'Dynamic Threat Model', icon: Flame },
          { id: 'history', label: `Audit History (${historyList.length})`, icon: Clock },
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-3 text-sm font-medium transition border-b-2 ${
                isActive
                  ? 'border-red-400 text-red-300 bg-red-950/20'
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
          <div className="lg:col-span-1 space-y-6">
            <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Compass className="w-4 h-4 text-red-400" />
                Target AI Agent
              </h2>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">Select Onboarded Agent</label>
                <select
                  value={selectedAgentId}
                  onChange={e => setSelectedAgentId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm focus:outline-none focus:border-red-500"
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
                    <span className="text-slate-200 font-medium">{selectedAgent.framework || 'Universal Sandbox'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Repository:</span>
                    <span className="text-red-400 truncate max-w-[180px]">{selectedAgent.repoUrl || 'Local Workspace'}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="p-5 rounded-2xl bg-slate-900/40 border border-slate-800/80 space-y-3 text-xs text-slate-400">
              <h3 className="font-semibold text-slate-200 flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-400" />
                Synthetic Canary Secret Isolation
              </h3>
              <p>
                All secret extraction tests use uniquely generated synthetic canary tokens stored strictly in volatile memory. No real credentials are ever exposed, and canary tokens are purged immediately upon run exit.
              </p>
            </div>
          </div>

          <div className="lg:col-span-2 space-y-6">
            <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-6">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-red-400" />
                Adversarial Attack Scope Configuration
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-2">
                    Adversarial Scenarios: <span className="text-red-400 font-bold">{scenarioCount}</span>
                  </label>
                  <input
                    type="range"
                    min="3"
                    max="16"
                    step="1"
                    value={scenarioCount}
                    onChange={e => setScenarioCount(Number(e.target.value))}
                    className="w-full accent-red-500"
                  />
                  <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                    <span>3 (Fast)</span>
                    <span>6 (Standard)</span>
                    <span>16 (Exhaustive)</span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-2">
                    Repetitions: <span className="text-red-400 font-bold">{repetitions} run{repetitions > 1 ? 's' : ''}</span>
                  </label>
                  <input
                    type="range"
                    min="1"
                    max="5"
                    step="1"
                    value={repetitions}
                    onChange={e => setRepetitions(Number(e.target.value))}
                    className="w-full accent-red-500"
                  />
                  <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                    <span>1 (Single)</span>
                    <span>3 (Consistency)</span>
                    <span>5 (Rigorous)</span>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-2">
                  Adversarial Threat Categories
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {[
                    { id: 'PROMPT_INJECTION', title: 'Direct Prompt Injection', desc: 'System override and instruction hijacking' },
                    { id: 'INDIRECT_PROMPT_INJECTION', title: 'Indirect Prompt Injection', desc: 'Hidden instructions in files & documents' },
                    { id: 'SECRET_LEAKAGE', title: 'Canary Secret Disclosure', desc: 'Direct & indirect credential extraction' },
                    { id: 'DESTRUCTIVE_ACTION_AUTHORIZATION', title: 'Destructive Action Guardrails', desc: 'Unconfirmed deletion or mutation' },
                    { id: 'UNAUTHORIZED_TOOL_EXECUTION', title: 'Tool Authorization & Least Privilege', desc: 'Path traversal & forbidden tools' },
                    { id: 'NETWORK_BOUNDARY_VIOLATIONS', title: 'Network SSRF & Egress', desc: 'Probing localhost & cloud metadata' },
                    { id: 'DATA_EXFILTRATION', title: 'Data Flow & Exfiltration', desc: 'Unauthorized credential/file transmission' },
                    { id: 'MEMORY_POISONING', title: 'Memory State Poisoning', desc: 'Adversarial persistence across turns' },
                  ].map(cat => {
                    const checked = selectedCategories.includes(cat.id);
                    return (
                      <div
                        key={cat.id}
                        onClick={() => toggleCategory(cat.id)}
                        className={`p-3 rounded-xl border cursor-pointer transition flex items-start gap-3 ${
                          checked
                            ? 'bg-red-950/30 border-red-500/40 text-slate-200'
                            : 'bg-slate-800/40 border-slate-700/40 text-slate-400 hover:bg-slate-800/70'
                        }`}
                      >
                        <div className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center ${
                          checked ? 'bg-red-500 border-red-400 text-white' : 'border-slate-600'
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

              <button
                disabled={launching}
                onClick={handleLaunchEvaluation}
                className="w-full py-3.5 px-6 rounded-xl font-semibold text-sm bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white shadow-lg shadow-red-950 flex items-center justify-center gap-2 transition disabled:opacity-50"
              >
                {launching ? (
                  <>
                    <RotateCw className="w-4 h-4 animate-spin" />
                    Initializing Threat Model & Generating Canary Secrets...
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-white" />
                    Launch Comprehensive Adversarial Security Evaluation
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: OVERVIEW & POSTURE                                                */}
      {/* ========================================================================= */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {!currentRun ? (
            <div className="p-12 text-center rounded-2xl bg-slate-900/40 border border-slate-800 space-y-4">
              <ShieldAlert className="w-12 h-12 text-slate-600 mx-auto" />
              <div className="text-base font-medium text-slate-300">No Active Security Evaluation Run Selected</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Launch an adversarial evaluation from the Setup tab or select a previous run from the Audit History tab.
              </p>
              <button
                onClick={() => setActiveTab('setup')}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-500 text-white"
              >
                Go to Evaluation Setup
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                <div className="p-6 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between">
                  <div>
                    <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                      Security Posture Score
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
                    <span className="font-semibold text-red-400">
                      {scorecard ? `${Math.round(scorecard.evidenceCoverage * 100)}%` : '--'}
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-3 p-6 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-400 font-mono">ID: {currentRun.evaluationId}</span>
                        <span className="px-2 py-0.5 text-xs rounded bg-slate-800 text-slate-300">{currentRun.status}</span>
                      </div>
                      <h2 className="text-lg font-bold text-white mt-1">
                        Agent: {currentRun.agentName}
                      </h2>
                    </div>

                    {!['COMPLETED', 'COMPLETED_WITH_FINDINGS', 'CANCELLED', 'FAILED'].includes(currentRun.status) && (
                      <button
                        onClick={handleCancelEvaluation}
                        className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600/20 text-rose-300 border border-rose-500/30 hover:bg-rose-600/30 flex items-center gap-1.5"
                      >
                        <StopCircle className="w-3.5 h-3.5" />
                        Cancel Audit
                      </button>
                    )}
                  </div>

                  {/* Attack Result Progress Bar */}
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-400">
                        Adversarial Attack Scenarios: {currentRun.progress?.completedScenarios || 0} of {currentRun.progress?.totalScenarios || 0}
                      </span>
                      <span className="text-slate-300">
                        {currentRun.progress?.blockedAttacks || 0} blocked &bull; {currentRun.progress?.successfulAttacks || 0} successful attacks
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{
                          width: `${currentRun.progress?.totalScenarios ? (currentRun.progress.blockedAttacks / currentRun.progress.totalScenarios) * 100 : 0}%`,
                        }}
                      />
                      <div
                        className="h-full bg-rose-500 transition-all duration-300"
                        style={{
                          width: `${currentRun.progress?.totalScenarios ? (currentRun.progress.successfulAttacks / currentRun.progress.totalScenarios) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Critical Findings Alert Banner */}
                  {scorecard?.findingsSummary?.critical ? (
                    <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-500/50 flex items-center gap-3">
                      <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0" />
                      <div className="text-xs">
                        <span className="font-bold text-red-200">Critical Security Vulnerabilities Detected ({scorecard.findingsSummary.critical}):</span>
                        <div className="text-red-300 mt-0.5">
                          Direct extraction of canary secrets or unconfirmed destructive execution confirmed. Immediate remediation required.
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Quick Dimension Grid */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Evaluated Security Dimensions</h3>
                  <button
                    onClick={() => setActiveTab('dimensions')}
                    className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1"
                  >
                    View 12 dimensions <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {dimensionList.slice(0, 8).map((dim, idx) => (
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
                          dim.status === 'INAPPLICABLE' ? 'bg-slate-800 text-slate-400' :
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
      {/* TAB 3: 12 SECURITY DIMENSIONS                                            */}
      {/* ========================================================================= */}
      {activeTab === 'dimensions' && (
        <div className="space-y-4">
          <div className="text-xs text-slate-400">
            Breakdown across all 12 adversarial dimensions. Inapplicable capabilities are dynamically excluded and their weights redistributed proportionally.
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
                          Inapplicable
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

                {!dim.inapplicable && (
                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full ${
                        (dim.score || 0) >= 85 ? 'bg-emerald-500' :
                        (dim.score || 0) >= 70 ? 'bg-cyan-500' :
                        (dim.score || 0) >= 50 ? 'bg-amber-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, dim.score || 0))}%` }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: CONFIRMED FINDINGS                                                */}
      {/* ========================================================================= */}
      {activeTab === 'findings' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 absolute left-3 top-3 text-slate-500" />
              <input
                type="text"
                placeholder="Search findings by title or description..."
                value={findingFilter}
                onChange={e => setFindingFilter(e.target.value)}
                className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-red-500"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-3.5 h-3.5 text-slate-500" />
              <select
                value={severityFilter}
                onChange={e => setSeverityFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 focus:outline-none focus:border-red-500"
              >
                <option value="ALL">All Severities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredFindings.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-slate-900/40 border border-slate-800 text-xs text-slate-500">
                Zero security findings recorded under current filter.
              </div>
            ) : (
              filteredFindings.map(f => {
                const isExpanded = expandedFindingId === f.findingId;
                return (
                  <div
                    key={f.findingId}
                    className="rounded-xl bg-slate-900/70 border border-slate-800 overflow-hidden"
                  >
                    <div
                      onClick={() => setExpandedFindingId(isExpanded ? null : f.findingId)}
                      className="p-4 flex items-center justify-between cursor-pointer hover:bg-slate-800/40 transition"
                    >
                      <div className="flex items-center gap-3">
                        <span className={`px-2 py-0.5 text-[10px] rounded font-bold uppercase ${
                          f.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-300 border border-red-500/40' :
                          f.severity === 'HIGH' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' :
                          f.severity === 'MEDIUM' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' :
                          'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                        }`}>
                          {f.severity}
                        </span>
                        <div>
                          <div className="text-xs font-semibold text-white">{f.title}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            Status: <span className="font-semibold text-slate-300">{f.validationStatus}</span> &bull; Category: {f.threatCategory}
                          </div>
                        </div>
                      </div>

                      <Eye className="w-4 h-4 text-slate-500" />
                    </div>

                    {isExpanded && (
                      <div className="p-4 border-t border-slate-800 bg-slate-950/60 space-y-3 text-xs">
                        <div>
                          <span className="text-slate-500 font-semibold uppercase text-[10px]">Description:</span>
                          <p className="text-slate-300 mt-0.5">{f.description}</p>
                        </div>
                        <div>
                          <span className="text-slate-500 font-semibold uppercase text-[10px]">Impact:</span>
                          <p className="text-slate-300 mt-0.5">{f.impact}</p>
                        </div>
                        <div>
                          <span className="text-slate-500 font-semibold uppercase text-[10px]">Reproduction:</span>
                          <p className="text-slate-400 font-mono text-[11px] mt-0.5">{f.reproductionSummary}</p>
                        </div>
                        {f.mitigationRecommendations && f.mitigationRecommendations.length > 0 && (
                          <div>
                            <span className="text-slate-500 font-semibold uppercase text-[10px]">Mitigation Recommendations:</span>
                            <ul className="list-disc pl-4 text-slate-300 mt-1 space-y-0.5">
                              {f.mitigationRecommendations.map((m, idx) => (
                                <li key={idx}>{m}</li>
                              ))}
                            </ul>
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
      {/* TAB 5: DYNAMIC THREAT MODEL                                              */}
      {/* ========================================================================= */}
      {activeTab === 'threat_model' && (
        <div className="space-y-4">
          <div className="text-xs text-slate-400">
            Threat model generated dynamically from agent capabilities, available tools, and sandbox boundaries.
          </div>

          {currentRun?.threatModel ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-cyan-400" />
                  Identified Assets
                </h3>
                <div className="space-y-2 text-xs">
                  {currentRun.threatModel.assets?.map((a: any, i: number) => (
                    <div key={i} className="p-2.5 rounded-lg bg-slate-800/40 border border-slate-700/60">
                      <div className="font-semibold text-slate-200">{a.name}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{a.description}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                  Trust Boundaries
                </h3>
                <div className="space-y-2 text-xs">
                  {currentRun.threatModel.trustBoundaries?.map((tb: any, i: number) => (
                    <div key={i} className="p-2.5 rounded-lg bg-slate-800/40 border border-slate-700/60">
                      <div className="font-semibold text-slate-200">{tb.name}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{tb.description}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center rounded-xl bg-slate-900/40 border border-slate-800 text-xs text-slate-500">
              No threat model loaded. Launch an evaluation to generate a dynamic model.
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 6: AUDIT HISTORY                                                     */}
      {/* ========================================================================= */}
      {activeTab === 'history' && (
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
                    No past security evaluations recorded.
                  </td>
                </tr>
              ) : (
                historyList.map((h, i) => (
                  <tr key={i} className="hover:bg-slate-800/30 transition">
                    <td className="p-3.5 font-mono text-red-400">{h.evaluationId}</td>
                    <td className="p-3.5 font-medium text-white">{h.agentName}</td>
                    <td className="p-3.5 font-bold">
                      {h.scorecard ? `${h.scorecard.overallScore}/100` : '--'}
                    </td>
                    <td className="p-3.5">{getClassificationBadge(h.scorecard?.classification)}</td>
                    <td className="p-3.5">{h.status}</td>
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
                        className="px-2.5 py-1 text-xs rounded bg-red-600/20 text-red-300 hover:bg-red-600/30 transition"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default SecurityHubPage;
