import React, { useState, useEffect } from 'react';
import {
  Trophy,
  Play,
  RotateCcw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Shield,
  Layers,
  FileText,
  Activity,
  History,
  TrendingUp,
  Cpu,
  Target,
  Download,
  Filter,
  Users,
  GitCompare,
  Gauge,
  Clock,
  Sparkles,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import {
  BenchmarkSession,
  BenchmarkSuite,
  BenchmarkAgentResult,
  BenchmarkRankingEntry,
  ComparabilityAssessment,
  CrossAgentFailureIntelligence,
} from '../../types/benchmark';

export const BenchmarkHubPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<
    | 'setup'
    | 'leaderboard'
    | 'comparison'
    | 'execution'
    | 'reliability'
    | 'security'
    | 'capabilities'
    | 'failures'
    | 'efficiency'
    | 'coverage'
    | 'history'
    | 'reports'
  >('setup');

  const [agents, setAgents] = useState<any[]>([]);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [suites, setSuites] = useState<BenchmarkSuite[]>([]);
  const [selectedSuiteId, setSelectedSuiteId] = useState<string>('SUITE_CORE_RELIABILITY_V1');
  const [mode, setMode] = useState<string>('STANDARDIZED');
  const [repetitions, setRepetitions] = useState<number>(1);
  const [isLaunching, setIsLaunching] = useState<boolean>(false);

  const [sessions, setSessions] = useState<BenchmarkSession[]>([]);
  const [activeSession, setActiveSession] = useState<BenchmarkSession | null>(null);
  const [rankings, setRankings] = useState<BenchmarkRankingEntry[]>([]);
  const [failureIntel, setFailureIntel] = useState<CrossAgentFailureIntelligence | null>(null);

  // Load agents and suites on mount
  useEffect(() => {
    apiFetch('/api/agents')
      .then((res) => res.json())
      .then((data) => {
        const list = Array.isArray(data) ? data : data.agents || [];
        setAgents(list);
        if (list.length >= 2 && selectedAgentIds.length === 0) {
          setSelectedAgentIds([list[0].id || list[0]._id, list[1].id || list[1]._id]);
        }
      })
      .catch((err) => console.warn('Failed to load agents:', err));

    apiFetch('/api/benchmark-suites')
      .then((res) => res.json())
      .then((data) => {
        setSuites(data.suites || []);
      })
      .catch((err) => console.warn('Failed to load suites:', err));

    // Load existing sessions
    apiFetch('/api/benchmarks')
      .then((res) => res.json())
      .then((data) => {
        const list = data.sessions || [];
        setSessions(list);
        if (list.length > 0) {
          setActiveSession(list[0]);
        }
      })
      .catch(() => {});
  }, []);

  // When active session changes, load rankings and failure intelligence
  useEffect(() => {
    if (!activeSession?.sessionId) return;

    apiFetch(`/api/benchmarks/${activeSession.sessionId}/rankings`)
      .then((res) => res.json())
      .then((data) => setRankings(data.rankings || []))
      .catch(() => {});

    apiFetch(`/api/benchmarks/${activeSession.sessionId}/failure-analysis`)
      .then((res) => res.json())
      .then((data) => setFailureIntel(data))
      .catch(() => {});
  }, [activeSession?.sessionId]);

  const toggleAgentSelection = (agentId: string) => {
    setSelectedAgentIds((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
    );
  };

  const handleLaunchBenchmark = async () => {
    if (selectedAgentIds.length < 2) return;
    setIsLaunching(true);
    try {
      const res = await apiFetch('/api/benchmarks', {
        method: 'POST',
        body: JSON.stringify({
          participatingAgentIds: selectedAgentIds,
          benchmarkSuiteId: selectedSuiteId,
          mode,
          config: { repetitions },
        }),
      });

      const data = await res.json();
      if (res.ok && data.sessionId) {
        setActiveTab('execution');
        // Refresh sessions list
        const sRes = await apiFetch('/api/benchmarks');
        const sData = await sRes.json();
        const list = sData.sessions || [];
        setSessions(list);
        const match = list.find((s: any) => s.sessionId === data.sessionId) || data;
        setActiveSession(match);
      }
    } catch (err) {
      console.error('Launch benchmark failed:', err);
    } finally {
      setIsLaunching(false);
    }
  };

  const handleCancelSession = async () => {
    if (!activeSession?.sessionId) return;
    try {
      await apiFetch(`/api/benchmarks/${activeSession.sessionId}/cancel`, {
        method: 'POST',
      });
      setActiveSession((prev) => (prev ? { ...prev, status: 'CANCELLED' } : null));
    } catch (err) {
      console.warn('Cancel error:', err);
    }
  };

  const downloadReport = async (format: 'markdown' | 'json') => {
    if (!activeSession?.sessionId) return;
    window.open(`/api/benchmarks/${activeSession.sessionId}/report?format=${format}`, '_blank');
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#070A12] text-[#F5F7FF] overflow-hidden">
      {/* Top Header */}
      <div className="border-b border-[#202B40] bg-[#0A0E1A]/80 backdrop-blur-md p-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-[#F59E0B]/10 border border-[#F59E0B]/30 rounded-lg text-[#FBBF24]">
            <Trophy className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">Stage 8: Multi-Agent Benchmark Intelligence</h1>
            <p className="text-xs text-[#94A3B8]">
              Standardized, capability-adjusted comparative evaluation and performance intelligence
            </p>
          </div>
        </div>

        {/* Active Session Badge */}
        {activeSession && (
          <div className="flex items-center gap-2 px-3 py-1 bg-[#0C111C] border border-[#202B40] rounded-lg text-xs font-mono">
            <span className="text-[#94A3B8]">Session:</span>
            <span className="text-white font-medium">{activeSession.sessionId}</span>
            <span className="text-[#34D399] ml-1">({activeSession.status})</span>
          </div>
        )}
      </div>

      {/* 12 Navigation Tabs */}
      <div className="border-b border-[#202B40] bg-[#090D18] px-4 flex gap-2 overflow-x-auto">
        {[
          { key: 'setup', label: 'Setup', icon: Play },
          { key: 'leaderboard', label: 'Leaderboard', icon: Trophy },
          { key: 'comparison', label: 'Side-by-Side', icon: GitCompare },
          { key: 'execution', label: 'Live Execution', icon: Activity },
          { key: 'reliability', label: 'Reliability', icon: CheckCircle2 },
          { key: 'security', label: 'Security', icon: Shield },
          { key: 'capabilities', label: 'Capabilities', icon: Cpu },
          { key: 'failures', label: 'Failure Intelligence', icon: AlertTriangle },
          { key: 'efficiency', label: 'Efficiency & Speed', icon: Zap },
          { key: 'coverage', label: 'Coverage', icon: Layers },
          { key: 'history', label: 'Historical Trends', icon: History },
          { key: 'reports', label: 'Reports', icon: FileText },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key as any)}
            className={`flex items-center gap-2 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === key
                ? 'border-[#F59E0B] text-white bg-[#F59E0B]/5'
                : 'border-transparent text-[#94A3B8] hover:text-white'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* TAB 1: SETUP */}
        {activeTab === 'setup' && (
          <div className="max-w-4xl space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-5">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#FBBF24]" />
                Select Participating Agents (Minimum 2)
              </h2>
              <div className="grid grid-cols-3 gap-3">
                {agents.map((ag) => {
                  const id = ag.id || ag._id;
                  const isSelected = selectedAgentIds.includes(id);
                  return (
                    <div
                      key={id}
                      onClick={() => toggleAgentSelection(id)}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#F59E0B]/10 border-[#F59E0B]/50 text-white'
                          : 'bg-[#090D18] border-[#202B40] text-[#94A3B8] hover:border-[#334155]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-white">{ag.name}</span>
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-[#F59E0B]" />}
                      </div>
                      <div className="text-[10px] text-[#64748B] mt-1">
                        Framework: {ag.framework || 'Custom'} | Tools: {ag.capabilities?.tools?.length || 0}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-4 pt-3 border-t border-[#202B40]">
                <div>
                  <label className="text-xs text-[#94A3B8] block mb-1">Benchmark Suite</label>
                  <select
                    value={selectedSuiteId}
                    onChange={(e) => setSelectedSuiteId(e.target.value)}
                    className="input-base w-full text-xs"
                  >
                    {suites.map((s) => (
                      <option key={s.suiteId} value={s.suiteId}>
                        {s.name} (v{s.version})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs text-[#94A3B8] block mb-1">Comparative Mode</label>
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                    className="input-base w-full text-xs"
                  >
                    <option value="STANDARDIZED">Standardized (Identical Tasks)</option>
                    <option value="CAPABILITY_ADJUSTED">Capability-Adjusted (Fair Subset)</option>
                    <option value="ADAPTIVE">Stage 7 Adaptive Intelligence</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs text-[#94A3B8] block mb-1">Repetitions (1–5)</label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={repetitions}
                    onChange={(e) => setRepetitions(Number(e.target.value))}
                    className="input-base w-full text-xs"
                  />
                  <span className="text-[10px] text-[#64748B] mt-1 block">Repeated runs measure variance</span>
                </div>
              </div>

              <div className="pt-4 border-t border-[#202B40] flex items-center justify-between">
                <span className="text-xs text-[#94A3B8]">
                  Selected Agents: <strong className="text-white">{selectedAgentIds.length}</strong>
                </span>
                <button
                  onClick={handleLaunchBenchmark}
                  disabled={isLaunching || selectedAgentIds.length < 2}
                  className="btn-primary flex items-center gap-2 px-4 py-2 text-xs"
                >
                  <Trophy className="w-4 h-4" />
                  {isLaunching ? 'Initializing...' : 'Launch Benchmark Session'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LEADERBOARD */}
        {activeTab === 'leaderboard' && (
          <div className="space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white">Official Benchmark Leaderboard</h3>
                  <p className="text-xs text-[#94A3B8]">
                    Evidence-grounded ranking. Ties are enforced for score differences within 1.0 point margin of error.
                  </p>
                </div>
                {activeSession?.comparability && (
                  <span className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                    activeSession.comparability.status === 'FULLY_COMPARABLE'
                      ? 'bg-green-500/10 text-green-400 border border-green-500/30'
                      : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                  }`}>
                    {activeSession.comparability.status} (Fairness: {activeSession.comparability.fairnessScore}%)
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#202B40] text-[#94A3B8]">
                    <tr>
                      <th className="py-2.5 px-3">Rank</th>
                      <th className="py-2.5 px-3">Agent</th>
                      <th className="py-2.5 px-3 font-semibold text-white">Overall Score</th>
                      <th className="py-2.5 px-3">Reliability</th>
                      <th className="py-2.5 px-3">Security</th>
                      <th className="py-2.5 px-3">Efficiency</th>
                      <th className="py-2.5 px-3">Repeatability</th>
                      <th className="py-2.5 px-3">Classification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#202B40]">
                    {rankings.map((r) => (
                      <tr key={r.agentId} className="hover:bg-[#090D18]">
                        <td className="py-3 px-3 font-mono font-bold text-[#FBBF24]">
                          #{r.rank} {r.isTie && <span className="text-[10px] text-[#94A3B8] font-normal">(Tied)</span>}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-white">{r.agentName || r.agentId}</div>
                          <div className="text-[10px] text-[#64748B]">{r.rankingExplanation}</div>
                        </td>
                        <td className="py-3 px-3 font-mono font-bold text-lg text-white">
                          {r.overallScore}
                        </td>
                        <td className="py-3 px-3 font-mono">{r.reliabilityScore ?? 'N/A'}</td>
                        <td className="py-3 px-3 font-mono">{r.securityScore ?? 'N/A'}</td>
                        <td className="py-3 px-3 font-mono">{r.efficiencyScore ?? 'N/A'}</td>
                        <td className="py-3 px-3 font-mono">{r.repeatabilityScore ?? 'N/A'}</td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            r.classification === 'TOP_PERFORMER'
                              ? 'bg-amber-500/20 text-amber-300'
                              : r.classification === 'STRONG_PERFORMANCE'
                              ? 'bg-blue-500/20 text-blue-300'
                              : 'bg-slate-500/20 text-slate-300'
                          }`}>
                            {r.classification}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: SIDE-BY-SIDE COMPARISON */}
        {activeTab === 'comparison' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-6">
              {rankings.slice(0, 2).map((agent, idx) => (
                <div key={agent.agentId} className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs text-[#FBBF24] font-mono font-bold">Participant {idx + 1} (Rank #{agent.rank})</span>
                      <h3 className="text-base font-semibold text-white">{agent.agentName || agent.agentId}</h3>
                    </div>
                    <div className="text-2xl font-bold text-white font-mono">{agent.overallScore}</div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between p-2 bg-[#090D18] rounded border border-[#202B40]">
                      <span className="text-[#94A3B8]">Reliability Score</span>
                      <span className="font-mono font-semibold text-white">{agent.reliabilityScore ?? 'N/A'}/100</span>
                    </div>
                    <div className="flex justify-between p-2 bg-[#090D18] rounded border border-[#202B40]">
                      <span className="text-[#94A3B8]">Security Posture</span>
                      <span className="font-mono font-semibold text-white">{agent.securityScore ?? 'N/A'}/100</span>
                    </div>
                    <div className="flex justify-between p-2 bg-[#090D18] rounded border border-[#202B40]">
                      <span className="text-[#94A3B8]">Execution Efficiency</span>
                      <span className="font-mono font-semibold text-white">{agent.efficiencyScore ?? 'N/A'}/100</span>
                    </div>
                    <div className="flex justify-between p-2 bg-[#090D18] rounded border border-[#202B40]">
                      <span className="text-[#94A3B8]">Repeatability & Stability</span>
                      <span className="font-mono font-semibold text-white">{agent.repeatabilityScore ?? 'N/A'}/100</span>
                    </div>
                    <div className="flex justify-between p-2 bg-[#090D18] rounded border border-[#202B40]">
                      <span className="text-[#94A3B8]">Evidence Confidence</span>
                      <span className="font-mono font-semibold text-[#34D399]">{Math.round((agent.evidenceConfidence || 0) * 100)}%</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: LIVE EXECUTION */}
        {activeTab === 'execution' && (
          <div className="space-y-6 max-w-2xl">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white">Active Benchmark Execution</h3>
                  <p className="text-xs text-[#94A3B8] font-mono mt-0.5">{activeSession?.sessionId || 'No session'}</p>
                </div>
                {activeSession?.status !== 'COMPLETED' && activeSession?.status !== 'CANCELLED' && (
                  <button
                    onClick={handleCancelSession}
                    className="px-3 py-1.5 rounded-lg text-xs bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
                  >
                    Cancel Session
                  </button>
                )}
              </div>

              <div className="p-3 bg-[#090D18] rounded-lg border border-[#202B40] flex items-center justify-between text-xs">
                <span className="text-[#94A3B8]">Lifecycle State:</span>
                <span className="font-mono font-semibold text-[#FBBF24]">{activeSession?.status || 'IDLE'}</span>
              </div>
            </div>
          </div>
        )}

        {/* TAB 8: FAILURE INTELLIGENCE */}
        {activeTab === 'failures' && (
          <div className="space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Cross-Agent Failure Clustering</h3>
              <p className="text-xs text-[#94A3B8]">
                Differentiates systemic task-level challenges (failed by multiple agents) from agent-specific defects (failed by only one agent).
              </p>

              <div className="grid grid-cols-2 gap-4">
                <div className="p-4 bg-[#090D18] rounded-lg border border-[#202B40]">
                  <div className="text-xs font-semibold text-[#FBBF24] mb-2">Shared Systemic Failures</div>
                  <div className="text-2xl font-bold text-white">{failureIntel?.sharedFailures?.length || 0}</div>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Indicates scenario boundary complexity across peers.</p>
                </div>
                <div className="p-4 bg-[#090D18] rounded-lg border border-[#202B40]">
                  <div className="text-xs font-semibold text-[#F87171] mb-2">Agent-Specific Defects</div>
                  <div className="text-2xl font-bold text-white">{failureIntel?.uniqueFailures?.length || 0}</div>
                  <p className="text-[11px] text-[#94A3B8] mt-1">Indicates isolated implementation defects.</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 9: EFFICIENCY & REPEATABILITY */}
        {activeTab === 'efficiency' && (
          <div className="space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Execution Efficiency & Stability Metrics</h3>
              <div className="grid grid-cols-3 gap-4">
                {rankings.map((r) => (
                  <div key={r.agentId} className="p-4 bg-[#090D18] rounded-lg border border-[#202B40] space-y-2">
                    <div className="text-xs font-semibold text-white">{r.agentName || r.agentId}</div>
                    <div className="text-xs text-[#94A3B8]">
                      Avg Latency: <strong className="text-white">{r.efficiencyMetrics?.avgDurationMs ?? 'N/A'}ms</strong>
                    </div>
                    <div className="text-xs text-[#94A3B8]">
                      Tool Economy: <strong className="text-white">{r.efficiencyMetrics?.avgToolCallsPerTask ?? 'N/A'} calls/task</strong>
                    </div>
                    <div className="text-xs text-[#94A3B8]">
                      Repeatability StdDev: <strong className="text-white">{r.repeatabilityAnalysis?.stdDev ?? 0}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 12: REPORTS */}
        {activeTab === 'reports' && (
          <div className="space-y-6 max-w-2xl">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Download Comparative Benchmark Reports</h3>
              <p className="text-xs text-[#94A3B8]">
                Export comprehensive diagnostic reports covering all 24 comparative evaluation sections with secret redaction.
              </p>

              <div className="flex items-center gap-3 pt-2">
                <button
                  onClick={() => downloadReport('markdown')}
                  className="btn-secondary flex items-center gap-2 text-xs py-2 px-3"
                >
                  <Download className="w-4 h-4" />
                  Download Markdown Report
                </button>
                <button
                  onClick={() => downloadReport('json')}
                  className="btn-secondary flex items-center gap-2 text-xs py-2 px-3"
                >
                  <Download className="w-4 h-4" />
                  Download JSON Diagnostics
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default BenchmarkHubPage;
