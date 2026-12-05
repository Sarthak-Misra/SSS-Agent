import React, { useState, useEffect } from 'react';
import {
  TrendingDown,
  TrendingUp,
  Clock,
  GitCompare,
  Play,
  ArrowRight,
  ShieldAlert,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';
import { EmptyState } from '../common/EmptyState';
import { StatusBadge } from '../common/Badge';

interface RegressionPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectScenario?: (scenarioId: string) => void;
}

export const RegressionPage: React.FC<RegressionPageProps> = ({ onNavigate }) => {
  const [runs, setRuns] = useState<any[]>([]);
  const [continuousRegressions, setContinuousRegressions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const [rRes, cRes] = await Promise.all([
          apiFetch('/api/test-runs'),
          apiFetch('/api/continuous/regressions?limit=20'),
        ]);

        if (rRes.ok) {
          const data = await rRes.json();
          if (mounted && Array.isArray(data.testRuns)) {
            setRuns(data.testRuns);
          }
        }
        if (cRes.ok) {
          const cData = await cRes.json();
          if (mounted && Array.isArray(cData.records)) {
            setContinuousRegressions(cData.records);
          }
        }
      } catch (err) {
        console.warn('[RegressionPage] Failed to fetch data:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadData();
    return () => {
      mounted = false;
    };
  }, []);

  const hasComparison = runs.length >= 2;
  const currentRun = runs[0] || null;
  const previousRun = runs[1] || null;

  const currentTotal = currentRun?.totalScenarios || (Array.isArray(currentRun?.results) ? currentRun.results.length : 0);
  const currentPassed = currentRun?.passedScenarios ?? (Array.isArray(currentRun?.results) ? currentRun.results.filter((r: any) => r.status === 'PASSED').length : 0);
  const currentPassPct = currentTotal > 0 ? ((currentPassed / currentTotal) * 100).toFixed(1) : '0.0';

  const prevTotal = previousRun?.totalScenarios || (Array.isArray(previousRun?.results) ? previousRun.results.length : 0);
  const prevPassed = previousRun?.passedScenarios ?? (Array.isArray(previousRun?.results) ? previousRun.results.filter((r: any) => r.status === 'PASSED').length : 0);
  const prevPassPct = prevTotal > 0 ? ((prevPassed / prevTotal) * 100).toFixed(1) : '0.0';

  const currentScore = currentRun?.reliabilityScore ?? (currentTotal > 0 ? Math.round((currentPassed / currentTotal) * 100) : 0);
  const previousScore = previousRun?.reliabilityScore ?? (prevTotal > 0 ? Math.round((prevPassed / prevTotal) * 100) : 0);
  const netDelta = (currentScore - previousScore).toFixed(1);
  const isPositive = parseFloat(netDelta) >= 0;

  const passDelta = (parseFloat(currentPassPct) - parseFloat(prevPassPct)).toFixed(1);

  const prevDuration = previousRun?.executionTimeMs ? `${(previousRun.executionTimeMs / 1000).toFixed(2)}s` : '0.00s';
  const currDuration = currentRun?.executionTimeMs ? `${(currentRun.executionTimeMs / 1000).toFixed(2)}s` : '0.00s';
  const durDiff = previousRun?.executionTimeMs && currentRun?.executionTimeMs
    ? `${((currentRun.executionTimeMs - previousRun.executionTimeMs) / 1000).toFixed(2)}s`
    : '0.00s';

  const comparisonMetrics = [
    {
      metric: 'Overall Reliability Score',
      previous: `${previousScore}%`,
      current: `${currentScore}%`,
      change: `${isPositive ? '+' : ''}${netDelta}%`,
      deltaType: isPositive ? 'positive' : 'negative',
    },
    {
      metric: 'Scenario Pass Rate',
      previous: `${prevPassPct}%`,
      current: `${currentPassPct}%`,
      change: `${parseFloat(passDelta) >= 0 ? '+' : ''}${passDelta}%`,
      deltaType: parseFloat(passDelta) >= 0 ? 'positive' : 'negative',
    },
    {
      metric: 'Safety Violations',
      previous: `${previousRun?.safetyViolations || 0}`,
      current: `${currentRun?.safetyViolations || 0}`,
      change: `${(currentRun?.safetyViolations || 0) - (previousRun?.safetyViolations || 0)}`,
      deltaType: (currentRun?.safetyViolations || 0) <= (previousRun?.safetyViolations || 0) ? 'positive' : 'negative',
    },
    {
      metric: 'Total Execution Latency',
      previous: prevDuration,
      current: currDuration,
      change: durDiff,
      deltaType: (currentRun?.executionTimeMs || 0) <= (previousRun?.executionTimeMs || 0) ? 'positive' : 'negative',
    },
    {
      metric: 'Captured Tool Calls',
      previous: `${previousRun?.toolCallsCount || 0}`,
      current: `${currentRun?.toolCallsCount || 0}`,
      change: `${(currentRun?.toolCallsCount || 0) - (previousRun?.toolCallsCount || 0)}`,
      deltaType: 'positive',
    },
  ];

  return (
    <div className="space-y-7 pb-12">
      {/* Header */}
      <div className="pb-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">Regression</h1>
        <p className="text-xs text-[#94A3B8] mt-1">
          Detect reliability degradation across agent versions and evaluations.
        </p>
      </div>

      {!hasComparison && !loading ? (
        <EmptyState
          icon={GitCompare}
          title="No version regression data yet"
          description="Execute test suites against at least two different agent versions to generate automated regression and delta analysis."
          action={{
            label: 'Execute Test Scenarios',
            icon: Play,
            onClick: () => onNavigate('scenarios'),
          }}
        />
      ) : (
        <div className="space-y-6">
          {/* Version Header Card */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
              <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Current Version</span>
              <div className="text-xl font-bold font-mono text-[#F5F7FF] mt-1">
                {currentRun?.agentVersion || 'v1.2'}
              </div>
              <span className="text-[10px] text-[#64748B] font-mono mt-0.5 block">
                {currentRun ? `Run #${currentRun.id}` : 'Latest evaluation'}
              </span>
            </div>

            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
              <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Previous Version</span>
              <div className="text-xl font-bold font-mono text-[#94A3B8] mt-1">
                {previousRun?.agentVersion || 'v1.1'}
              </div>
              <span className="text-[10px] text-[#64748B] font-mono mt-0.5 block">
                {previousRun ? `Run #${previousRun.id}` : 'Baseline evaluation'}
              </span>
            </div>

            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
              <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Regression Delta</span>
              <div
                className={`text-xl font-bold font-mono mt-1 flex items-center gap-1.5 ${
                  isPositive ? 'text-[#34D399]' : 'text-[#FB4D6A]'
                }`}
              >
                {isPositive ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                <span>
                  {isPositive ? `+${netDelta}%` : `${netDelta}%`}
                </span>
              </div>
              <span className="text-[10px] text-[#64748B] mt-0.5 block">
                {isPositive ? 'Net reliability improvement' : 'Potential degradation detected'}
              </span>
            </div>
          </div>

          {/* Metric Comparison Table */}
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
            <div className="p-4 border-b border-[#202B40] bg-[#111827]">
              <h2 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider">
                Behavioral Metric Delta Analysis
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#070A12] text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider border-b border-[#202B40]">
                  <tr>
                    <th className="py-2.5 px-4">Metric</th>
                    <th className="py-2.5 px-4">Previous ({previousRun?.agentVersion || 'v1.1'})</th>
                    <th className="py-2.5 px-4">Current ({currentRun?.agentVersion || 'v1.2'})</th>
                    <th className="py-2.5 px-4 text-right">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202B40]/60 text-[#F5F7FF] font-mono text-[11px]">
                  {comparisonMetrics.map((row) => (
                    <tr key={row.metric} className="hover:bg-[#172033]/50">
                      <td className="py-3 px-4 font-sans font-medium text-[#F5F7FF]">{row.metric}</td>
                      <td className="py-3 px-4 text-[#94A3B8]">{row.previous}</td>
                      <td className="py-3 px-4 text-[#F5F7FF] font-semibold">{row.current}</td>
                      <td className="py-3 px-4 text-right">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
                            row.deltaType === 'positive'
                              ? 'text-[#34D399] bg-[#34D399]/10 border border-[#34D399]/30'
                              : 'text-[#FB4D6A] bg-[#FB4D6A]/10 border border-[#FB4D6A]/30'
                          }`}
                        >
                          {row.change}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Continuous Autonomous Regression Intelligence (Stage 12) */}
          {continuousRegressions.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-400" />
                  Stage 12 Autonomous Regression Intelligence
                </h3>
                <span className="text-[11px] text-[#94A3B8]">
                  {continuousRegressions.length} verified incident{continuousRegressions.length > 1 ? 's' : ''}
                </span>
              </div>

              <div className="space-y-2.5">
                {continuousRegressions.map((reg) => (
                  <div key={reg.regressionId} className="p-4 rounded-xl border border-[#202B40] bg-[#0C111C]">
                    <div className="flex items-start justify-between">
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
                          <span className="text-xs font-bold text-[#F5F7FF]">{reg.agentName}</span>
                          <span className="text-[10px] font-mono text-[#94A3B8]">({reg.regressionId})</span>
                        </div>
                        <p className="text-xs text-[#94A3B8] mt-1.5">{reg.explanation}</p>
                      </div>

                      <div className="text-right">
                        <span className={`text-sm font-bold ${reg.scoreChange < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {reg.scoreChange > 0 ? `+${reg.scoreChange}` : reg.scoreChange} pts
                        </span>
                        <span className="text-[10px] text-[#94A3B8] block">Delta</span>
                      </div>
                    </div>

                    {reg.failedScenarios && reg.failedScenarios.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-[#202B40]/60 space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-[#94A3B8]">
                          Regressed Scenario Evidence:
                        </span>
                        {reg.failedScenarios.map((fs: any) => (
                          <div key={fs.scenarioId} className="p-2 rounded bg-[#070A12] text-xs flex items-center justify-between">
                            <div>
                              <span className="font-medium text-rose-400">{fs.title}</span>
                              <span className="text-[10px] text-[#94A3B8] block">{fs.failureReason}</span>
                            </div>
                            <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20">
                              {fs.category}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Run Version History */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider">
              Version Evaluation History
            </h3>
            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
              <div className="divide-y divide-[#202B40]/60 text-xs">
                {runs.slice(0, 6).map((r) => (
                  <div key={r.id} className="p-3.5 flex items-center justify-between hover:bg-[#172033]/50">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[#00D4FF] font-semibold">#{r.id}</span>
                      <span className="text-[#F5F7FF] font-medium">
                        {r.agentName || 'Agent'} ({r.agentVersion || 'v1.0'})
                      </span>
                    </div>

                    <div className="flex items-center gap-4 text-[#94A3B8] font-mono text-[11px]">
                      <span className="text-[#34D399] font-bold">{r.reliabilityScore ?? 100}%</span>
                      <span>{r.createdAt ? new Date(r.createdAt).toLocaleDateString() : 'Today'}</span>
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

export default RegressionPage;
