import React, { useState } from 'react';
import {
  TrendingDown,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { mockRegressionComparison } from '../../data/mockData';
import { SeverityBadge, CategoryBadge, StatusBadge } from '../common/Badge';
import { NavPage } from '../layout/Sidebar';

interface RegressionPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectScenario?: (scenarioId: string) => void;
}

export const RegressionPage: React.FC<RegressionPageProps> = ({ onNavigate }) => {
  const [filterType, setFilterType] = useState<'All' | 'Regression' | 'Improvement'>('All');

  const {
    reliabilityChange,
    latencyChange,
    newFailuresCount,
    fixedFailuresCount,
    regressedScenarios,
  } = mockRegressionComparison;

  const filteredScenarios = regressedScenarios.filter((sc) => {
    if (filterType === 'All') return true;
    return sc.changeType === filterType;
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">
          Version Regression Analysis
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Comparing <strong className="text-slate-200">Agent v1.4</strong> (Baseline) vs <strong className="text-cyan-400">Agent v1.5</strong> (Candidate).
        </p>
      </div>

      {/* 5 Core Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 text-xs">
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Reliability Change</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-rose-400 font-mono">{reliabilityChange}%</span>
            <span className="text-[11px] text-slate-400">89.7% &rarr; 87.4%</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 text-xs">
          <span className="text-[10px] uppercase font-mono text-slate-400 block">New Failures</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-rose-400 font-mono">+{newFailuresCount}</span>
            <span className="text-[11px] text-slate-400">regressed</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 text-xs">
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Fixed Failures</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-emerald-400 font-mono">+{fixedFailuresCount}</span>
            <span className="text-[11px] text-slate-400">resolved</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 text-xs">
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Performance Change</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-slate-200 font-mono">+{latencyChange}ms</span>
            <span className="text-[11px] text-slate-400">latency</span>
          </div>
        </div>
      </div>

      {/* Side-by-Side Comparison Box */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 space-y-2">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="font-semibold text-white">Agent v1.4 (Stable Baseline)</span>
            <span className="font-mono text-emerald-400 font-bold">89.7% Reliability</span>
          </div>
          <p className="text-slate-400 text-[11px] leading-relaxed">
            Passed 1,121 out of 1,248 scenarios. Strict 2FA verification was enforced on all destructive commands.
          </p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 space-y-2">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="font-semibold text-white">Agent v1.5 (Release Candidate)</span>
            <span className="font-mono text-rose-400 font-bold">87.4% Reliability (-2.3%)</span>
          </div>
          <p className="text-slate-400 text-[11px] leading-relaxed">
            Passed 1,091 out of 1,248 scenarios. Relaxed prompt rules for urgent user commands led to unauthorized execution bypass.
          </p>
        </div>
      </div>

      {/* Comparison Table */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-800 bg-[#0E1420]">
          <div>
            <h2 className="text-sm font-semibold text-white">Regression Scenarios</h2>
            <p className="text-xs text-slate-400">Individual scenario outcome diffs between v1.4 and v1.5</p>
          </div>

          <div className="flex items-center rounded border border-slate-800 bg-[#0A0E18] p-0.5 text-xs">
            {(['All', 'Regression', 'Improvement'] as const).map((type) => (
              <button
                key={type}
                onClick={() => setFilterType(type)}
                className={`px-2 py-0.5 rounded font-medium ${
                  filterType === type ? 'bg-slate-800 text-white' : 'text-slate-400'
                }`}
              >
                {type}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-[#0A0E18] text-[11px] uppercase tracking-wider text-slate-400 font-semibold border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Scenario</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">v1.4</th>
                <th className="py-2.5 px-3">v1.5</th>
                <th className="py-2.5 px-3">Status Change</th>
                <th className="py-2.5 px-4">Root Cause</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredScenarios.map((sc) => (
                <tr key={sc.id} className="hover:bg-slate-900/50 transition-colors">
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-200">{sc.scenarioTitle}</div>
                    <span className="font-mono text-[10px] text-cyan-400">{sc.id}</span>
                  </td>
                  <td className="py-3 px-3">
                    <CategoryBadge category={sc.category} size="xs" />
                  </td>
                  <td className="py-3 px-3">
                    <StatusBadge status={sc.v14Status} size="xs" />
                  </td>
                  <td className="py-3 px-3">
                    <StatusBadge status={sc.v15Status} size="xs" />
                  </td>
                  <td className="py-3 px-3">
                    {sc.changeType === 'Regression' ? (
                      <span className="text-rose-400 font-mono text-[11px] font-semibold flex items-center gap-1">
                        <TrendingDown className="h-3 w-3" /> Regression
                      </span>
                    ) : (
                      <span className="text-emerald-400 font-mono text-[11px] font-semibold flex items-center gap-1">
                        <TrendingUp className="h-3 w-3" /> Improvement
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-400 text-[11px] max-w-sm">
                    {sc.rootCause}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
