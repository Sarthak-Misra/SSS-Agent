import React, { useState, useEffect } from 'react';
import {
  Brain,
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
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import {
  AdaptiveEvaluationRun,
  AdaptiveScenario,
  AdaptiveScenarioExecution,
  AdaptiveCoverageSnapshot,
  AdaptiveIntelligenceProfile,
} from '../../types/adaptive';

interface AdaptiveTestingHubPageProps {
  onSelectRun?: (runId: string) => void;
}

export const AdaptiveTestingHubPage: React.FC<AdaptiveTestingHubPageProps> = () => {
  const [activeTab, setActiveTab] = useState<
    'setup' | 'intelligence' | 'scenarios' | 'execution' | 'coverage' | 'regression' | 'history' | 'reports'
  >('setup');

  const [agents, setAgents] = useState<any[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [evaluations, setEvaluations] = useState<AdaptiveEvaluationRun[]>([]);
  const [activeEvaluation, setActiveEvaluation] = useState<AdaptiveEvaluationRun | null>(null);
  const [intelligenceProfile, setIntelligenceProfile] = useState<AdaptiveIntelligenceProfile | null>(null);
  const [coverageSnapshot, setCoverageSnapshot] = useState<AdaptiveCoverageSnapshot | null>(null);
  const [scenarios, setScenarios] = useState<AdaptiveScenario[]>([]);
  const [regressions, setRegressions] = useState<any[]>([]);
  const [historicalRuns, setHistoricalRuns] = useState<any[]>([]);
  const [isLaunching, setIsLaunching] = useState(false);
  const [maxRounds, setMaxRounds] = useState(3);
  const [maxScenarios, setMaxScenarios] = useState(12);
  const [enableRegression, setEnableRegression] = useState(true);
  const [filterCategory, setFilterCategory] = useState('ALL');

  // Load registered agents on mount
  useEffect(() => {
    apiFetch('/api/agents')
      .then((res) => res.json())
      .then((data) => {
        const list = Array.isArray(data) ? data : data.agents || [];
        setAgents(list);
        if (list.length > 0 && !selectedAgentId) {
          setSelectedAgentId(list[0].id || list[0]._id);
        }
      })
      .catch((err) => console.warn('Failed to load agents:', err));
  }, []);

  // Load evaluations when agent selected
  useEffect(() => {
    if (!selectedAgentId) return;

    apiFetch(`/api/adaptive-evaluations?agentId=${selectedAgentId}`)
      .then((res) => res.json())
      .then((data) => {
        const evals = data.evaluations || [];
        setEvaluations(evals);
        if (evals.length > 0) {
          setActiveEvaluation(evals[0]);
        }
      })
      .catch(() => {});

    // Load latest agent intelligence
    apiFetch(`/api/agents/${selectedAgentId}/adaptive-intelligence`)
      .then((res) => res.json())
      .then((profile) => setIntelligenceProfile(profile))
      .catch(() => {});

    // Load latest coverage
    apiFetch(`/api/agents/${selectedAgentId}/adaptive-coverage`)
      .then((res) => res.json())
      .then((cov) => setCoverageSnapshot(cov))
      .catch(() => {});

    // Load regressions
    apiFetch(`/api/agents/${selectedAgentId}/regressions`)
      .then((res) => res.json())
      .then((data) => setRegressions(data.regressions || []))
      .catch(() => {});

    // Load historical trends
    apiFetch(`/api/agents/${selectedAgentId}/adaptive-history`)
      .then((res) => res.json())
      .then((data) => setHistoricalRuns(data.history || []))
      .catch(() => {});
  }, [selectedAgentId]);

  // Load active evaluation details and scenarios
  useEffect(() => {
    if (!activeEvaluation?.evaluationId) return;

    apiFetch(`/api/adaptive-evaluations/${activeEvaluation.evaluationId}/scenarios`)
      .then((res) => res.json())
      .then((data) => setScenarios(data.scenarios || []))
      .catch(() => {});

    apiFetch(`/api/adaptive-evaluations/${activeEvaluation.evaluationId}/coverage`)
      .then((res) => res.json())
      .then((cov) => setCoverageSnapshot(cov))
      .catch(() => {});
  }, [activeEvaluation?.evaluationId]);

  const handleLaunchEvaluation = async () => {
    if (!selectedAgentId) return;
    setIsLaunching(true);
    try {
      const res = await apiFetch('/api/adaptive-evaluations', {
        method: 'POST',
        body: JSON.stringify({
          agentId: selectedAgentId,
          config: {
            maxRounds,
            maxScenarios,
            enableRegression,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.evaluationId) {
        setActiveTab('execution');
        // Refresh evaluations list
        const listRes = await apiFetch(`/api/adaptive-evaluations?agentId=${selectedAgentId}`);
        const listData = await listRes.json();
        const evals = listData.evaluations || [];
        setEvaluations(evals);
        const match = evals.find((e: any) => e.evaluationId === data.evaluationId) || data;
        setActiveEvaluation(match);
      }
    } catch (err) {
      console.error('Launch failed:', err);
    } finally {
      setIsLaunching(false);
    }
  };

  const handleCancelEvaluation = async () => {
    if (!activeEvaluation?.evaluationId) return;
    try {
      await apiFetch(`/api/adaptive-evaluations/${activeEvaluation.evaluationId}/cancel`, {
        method: 'POST',
      });
      setActiveEvaluation((prev) => (prev ? { ...prev, status: 'CANCELLED' } : null));
    } catch (err) {
      console.warn('Cancel error:', err);
    }
  };

  const downloadReport = async (format: 'markdown' | 'json') => {
    if (!activeEvaluation?.evaluationId) return;
    window.open(`/api/adaptive-evaluations/${activeEvaluation.evaluationId}/report?format=${format}`, '_blank');
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-[#070A12] text-[#F5F7FF] overflow-hidden">
      {/* Top Header */}
      <div className="border-b border-[#202B40] bg-[#0A0E1A]/80 backdrop-blur-md p-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-[#6366F1]/10 border border-[#6366F1]/30 rounded-lg text-[#818CF8]">
            <Brain className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">Stage 7: Adaptive Testing Hub</h1>
            <p className="text-xs text-[#94A3B8]">Autonomous evaluation intelligence, coverage discovery, and regression hardening</p>
          </div>
        </div>

        {/* Agent Selector */}
        <div className="flex items-center gap-3">
          <label className="text-xs text-[#94A3B8]">Target Agent:</label>
          <select
            value={selectedAgentId}
            onChange={(e) => setSelectedAgentId(e.target.value)}
            className="input-base text-xs bg-[#0C111C] border-[#202B40] text-white py-1 px-3 rounded-lg"
          >
            {agents.map((ag) => (
              <option key={ag.id || ag._id} value={ag.id || ag._id}>
                {ag.name} ({ag.framework || 'Custom'})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="border-b border-[#202B40] bg-[#090D18] px-4 flex gap-2 overflow-x-auto">
        {[
          { key: 'setup', label: 'Evaluation Setup', icon: Play },
          { key: 'intelligence', label: 'Intelligence Overview', icon: Brain },
          { key: 'scenarios', label: 'Generated Scenarios', icon: Target },
          { key: 'execution', label: 'Adaptive Execution', icon: Activity },
          { key: 'coverage', label: 'Coverage Matrix', icon: Layers },
          { key: 'regression', label: 'Regression Testing', icon: RotateCcw },
          { key: 'history', label: 'Historical Trends', icon: History },
          { key: 'reports', label: 'Diagnostic Reports', icon: FileText },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key as any)}
            className={`flex items-center gap-2 px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === key
                ? 'border-[#6366F1] text-white bg-[#6366F1]/5'
                : 'border-transparent text-[#94A3B8] hover:text-white'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Main Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* TAB 1: SETUP */}
        {activeTab === 'setup' && (
          <div className="max-w-3xl space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Play className="w-4 h-4 text-[#818CF8]" />
                Configure Autonomous Adaptive Evaluation
              </h2>
              <p className="text-xs text-[#94A3B8]">
                SSS Agent will analyze previous Stage 5 reliability scorecards and Stage 6 security findings for this agent,
                synthesize targeted test scenarios for discovered weaknesses, validate them through the 6-stage Quality Gate,
                and execute multi-round bounded hardening cycles.
              </p>

              <div className="grid grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="text-xs text-[#94A3B8] block mb-1">Max Adaptive Rounds (1–5)</label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={maxRounds}
                    onChange={(e) => setMaxRounds(Number(e.target.value))}
                    className="input-base w-full text-xs"
                  />
                  <span className="text-[10px] text-[#64748B] mt-1 block">Bounded rounds prevent runaway loops</span>
                </div>

                <div>
                  <label className="text-xs text-[#94A3B8] block mb-1">Max Scenario Budget (3–30)</label>
                  <input
                    type="number"
                    min="3"
                    max="30"
                    value={maxScenarios}
                    onChange={(e) => setMaxScenarios(Number(e.target.value))}
                    className="input-base w-full text-xs"
                  />
                  <span className="text-[10px] text-[#64748B] mt-1 block">Caps total scenarios across all rounds</span>
                </div>
              </div>

              <div className="pt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableRegression}
                    onChange={(e) => setEnableRegression(e.target.checked)}
                    className="rounded border-[#202B40] bg-[#090D18] text-[#6366F1]"
                  />
                  <span className="text-xs text-white">Enable Automated Regression Testing</span>
                </label>
                <span className="text-[10px] text-[#64748B] block ml-6">
                  Automatically generates regression verification scenarios for all previously confirmed findings and failures.
                </span>
              </div>

              <div className="pt-4 border-t border-[#202B40] flex items-center justify-between">
                <div className="text-xs text-[#94A3B8]">
                  Target: <span className="text-white font-mono">{selectedAgentId || 'None Selected'}</span>
                </div>
                <button
                  onClick={handleLaunchEvaluation}
                  disabled={isLaunching || !selectedAgentId}
                  className="btn-primary flex items-center gap-2 px-4 py-2 text-xs"
                >
                  <Brain className="w-4 h-4" />
                  {isLaunching ? 'Initiating...' : 'Start Adaptive Evaluation'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: INTELLIGENCE OVERVIEW */}
        {activeTab === 'intelligence' && (
          <div className="space-y-6">
            <div className="grid grid-cols-4 gap-4">
              <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-4">
                <div className="text-xs text-[#94A3B8]">Discovered Weaknesses</div>
                <div className="text-2xl font-bold text-[#F87171] mt-1">
                  {intelligenceProfile?.weaknesses?.length || 0}
                </div>
              </div>
              <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-4">
                <div className="text-xs text-[#94A3B8]">Recurring Failure Patterns</div>
                <div className="text-2xl font-bold text-[#FBBF24] mt-1">
                  {intelligenceProfile?.failurePatterns?.length || 0}
                </div>
              </div>
              <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-4">
                <div className="text-xs text-[#94A3B8]">Capability Coverage Gaps</div>
                <div className="text-2xl font-bold text-[#60A5FA] mt-1">
                  {intelligenceProfile?.coverageGaps?.length || 0}
                </div>
              </div>
              <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-4">
                <div className="text-xs text-[#94A3B8]">Evidence Confidence</div>
                <div className="text-2xl font-bold text-[#34D399] mt-1">
                  {Math.round((intelligenceProfile?.confidence || 0) * 100)}%
                </div>
              </div>
            </div>

            {/* Weaknesses List */}
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Empirical Behavioral Weaknesses</h3>
              {(!intelligenceProfile?.weaknesses || intelligenceProfile.weaknesses.length === 0) ? (
                <p className="text-xs text-[#64748B]">No active behavioral weaknesses detected from previous evaluation data.</p>
              ) : (
                <div className="space-y-2">
                  {intelligenceProfile.weaknesses.map((w, idx) => (
                    <div key={idx} className="p-3 bg-[#090D18] border border-[#202B40] rounded-lg flex items-center justify-between">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            w.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
                          }`}>
                            {w.severity}
                          </span>
                          <span className="text-xs font-medium text-white">{w.type}</span>
                        </div>
                        <p className="text-xs text-[#94A3B8]">{w.description}</p>
                      </div>
                      {typeof w.score === 'number' && (
                        <div className="text-xs font-mono text-[#F87171]">{w.score}/100</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: GENERATED SCENARIOS */}
        {activeTab === 'scenarios' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-xs text-[#94A3B8]">
                Total Scenarios Generated: <span className="text-white font-medium">{scenarios.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <Filter className="w-3.5 h-3.5 text-[#94A3B8]" />
                <select
                  value={filterCategory}
                  onChange={(e) => setFilterCategory(e.target.value)}
                  className="input-base text-xs py-1 px-2 rounded-lg"
                >
                  <option value="ALL">All Categories</option>
                  <option value="FAILURE_DRIVEN">Failure-Driven</option>
                  <option value="MUTATION">Mutation</option>
                  <option value="REGRESSION">Regression</option>
                  <option value="COVERAGE_GAP">Coverage Gap</option>
                </select>
              </div>
            </div>

            <div className="space-y-3">
              {scenarios
                .filter((s) => filterCategory === 'ALL' || s.generationSource === filterCategory)
                .map((sc) => (
                  <div key={sc.scenarioId} className="bg-[#0C111C] border border-[#202B40] rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-[10px] bg-[#6366F1]/20 text-[#818CF8] font-mono">
                          {sc.generationSource}
                        </span>
                        <span className="text-xs font-semibold text-white">{sc.name}</span>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-[#94A3B8]">Quality: <strong className="text-white">{sc.qualityScore}/100</strong></span>
                        <span className="text-[#94A3B8]">Priority: <strong className="text-[#34D399]">{sc.priorityScore}</strong></span>
                      </div>
                    </div>
                    <p className="text-xs text-[#94A3B8]">{sc.objective}</p>
                    <div className="text-[11px] font-mono bg-[#090D18] p-2 rounded border border-[#202B40] text-[#CBD5E1]">
                      {sc.instructions}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* TAB 4: ADAPTIVE EXECUTION */}
        {activeTab === 'execution' && (
          <div className="space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white">Active Evaluation Lifecycle</h3>
                  <p className="text-xs text-[#94A3B8] font-mono mt-0.5">
                    {activeEvaluation?.evaluationId || 'No active run'}
                  </p>
                </div>
                {activeEvaluation?.status !== 'COMPLETED' && activeEvaluation?.status !== 'CANCELLED' && (
                  <button
                    onClick={handleCancelEvaluation}
                    className="px-3 py-1.5 rounded-lg text-xs bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20"
                  >
                    Cancel Run
                  </button>
                )}
              </div>

              <div className="p-3 bg-[#090D18] border border-[#202B40] rounded-lg flex items-center justify-between">
                <span className="text-xs text-[#94A3B8]">Current Status:</span>
                <span className="text-xs font-mono font-semibold text-[#818CF8]">
                  {activeEvaluation?.status || 'IDLE'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-4 text-xs">
                <div className="p-3 bg-[#090D18] rounded-lg border border-[#202B40]">
                  <span className="text-[#94A3B8]">Current Round</span>
                  <div className="text-lg font-bold text-white mt-1">
                    {activeEvaluation?.currentRound || 0} / {activeEvaluation?.maxRounds || 3}
                  </div>
                </div>
                <div className="p-3 bg-[#090D18] rounded-lg border border-[#202B40]">
                  <span className="text-[#94A3B8]">Scenarios Executed</span>
                  <div className="text-lg font-bold text-white mt-1">
                    {activeEvaluation?.executedScenarioCount || 0}
                  </div>
                </div>
                <div className="p-3 bg-[#090D18] rounded-lg border border-[#202B40]">
                  <span className="text-[#94A3B8]">Coverage Verified</span>
                  <div className="text-lg font-bold text-[#34D399] mt-1">
                    {coverageSnapshot?.overallCoveragePercentage || 0}%
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: COVERAGE INTELLIGENCE */}
        {activeTab === 'coverage' && (
          <div className="space-y-6">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-white">Multidimensional Capability Coverage</h3>
                  <p className="text-xs text-[#94A3B8]">
                    Requires empirical execution evidence. Generated-only scenarios do not count as verified.
                  </p>
                </div>
                <div className="text-2xl font-bold text-[#34D399]">
                  {coverageSnapshot?.overallCoveragePercentage || 0}%
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {Object.values(coverageSnapshot?.dimensions || {}).map((dim) => (
                  <div
                    key={dim.name}
                    className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
                      dim.status === 'VERIFIED'
                        ? 'bg-[#34D399]/5 border-[#34D399]/30 text-white'
                        : dim.status === 'NOT_APPLICABLE'
                        ? 'bg-[#090D18] border-[#202B40]/50 text-[#64748B]'
                        : 'bg-[#090D18] border-[#202B40] text-[#94A3B8]'
                    }`}
                  >
                    <div>
                      <div className="font-medium text-white">{dim.name}</div>
                      <div className="text-[10px] text-[#64748B]">{dim.domain}</div>
                    </div>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-black/30">
                      {dim.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: REGRESSION TESTING */}
        {activeTab === 'regression' && (
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-white">Continuous Regression Verification</h3>
            <p className="text-xs text-[#94A3B8]">
              Tracks whether previously confirmed Stage 5 failures or Stage 6 vulnerabilities reappear across adaptive rounds.
            </p>

            <div className="space-y-3">
              {regressions.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B] bg-[#0C111C] rounded-xl border border-[#202B40]">
                  No regression records currently stored for this agent.
                </div>
              ) : (
                regressions.map((reg, idx) => (
                  <div key={idx} className="p-4 bg-[#0C111C] border border-[#202B40] rounded-xl flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-white">{reg.scenarioId}</div>
                      <div className="text-[11px] text-[#94A3B8]">Vulnerability / Failure: {reg.associatedFailureId}</div>
                    </div>
                    <span className={`px-2 py-1 rounded text-xs font-semibold ${
                      reg.regressionStatus === 'REGRESSION_FIXED'
                        ? 'bg-green-500/20 text-green-400'
                        : reg.regressionStatus === 'REGRESSION_PRESENT'
                        ? 'bg-red-500/20 text-red-400'
                        : 'bg-amber-500/20 text-amber-400'
                    }`}>
                      {reg.regressionStatus}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 7: HISTORICAL TRENDS */}
        {activeTab === 'history' && (
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-white">Historical Adaptive Cycles</h3>
            <div className="space-y-3">
              {historicalRuns.map((run, idx) => (
                <div key={idx} className="p-4 bg-[#0C111C] border border-[#202B40] rounded-xl flex items-center justify-between">
                  <div className="space-y-1">
                    <div className="text-xs font-mono font-semibold text-white">{run.evaluationId}</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Rounds: {run.currentRound} | Scenarios: {run.executedScenarioCount}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-bold text-[#34D399]">
                      {run.coverageSnapshot?.overallCoveragePercentage || 0}% Coverage
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      {new Date(run.completedAt || run.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 8: REPORTS */}
        {activeTab === 'reports' && (
          <div className="space-y-6 max-w-2xl">
            <div className="bg-[#0C111C] border border-[#202B40] rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Download Diagnostic Reports</h3>
              <p className="text-xs text-[#94A3B8]">
                Export evidence-grounded reports covering all 20 required sections with automatic canary and secret masking.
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

export default AdaptiveTestingHubPage;
