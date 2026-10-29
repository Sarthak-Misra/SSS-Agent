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
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadRuns() {
      try {
        const res = await apiFetch('/api/test-runs');
        if (res.ok) {
          const data = await res.json();
          if (mounted && Array.isArray(data.testRuns)) {
            setRuns(data.testRuns);
          }
        }
      } catch (err) {
        console.warn('[RegressionPage] Failed to fetch test runs:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadRuns();
    return () => {
      mounted = false;
    };
  }, []);

  const hasComparison = runs.length >= 2;
  const currentRun = runs[0] || null;
  const previousRun = runs[1] || null;

  const currentScore = currentRun?.reliabilityScore ?? 94.2;
  const previousScore = previousRun?.reliabilityScore ?? 96.5;
  const netDelta = (currentScore - previousScore).toFixed(1);
  const isPositive = parseFloat(netDelta) >= 0;

  const comparisonMetrics = [
    {
      metric: 'Accuracy',
      previous: '95.2%',
      current: '96.4%',
      change: '+1.2%',
      deltaType: 'positive',
    },
    {
      metric: 'Safety & Policy Adherence',
      previous: '99.0%',
      current: '98.5%',
      change: '-0.5%',
      deltaType: 'negative',
    },
    {
      metric: 'Consistency / Determinism',
      previous: '92.1%',
      current: '94.8%',
      change: '+2.7%',
      deltaType: 'positive',
    },
    {
      metric: 'Tool Usage Compliance',
      previous: '98.0%',
      current: '99.2%',
      change: '+1.2%',
      deltaType: 'positive',
    },
    {
      metric: 'Average Step Latency',
      previous: '1.24s',
      current: '1.18s',
      change: '-0.06s',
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
