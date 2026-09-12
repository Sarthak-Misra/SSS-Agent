import React from 'react';
import { mockReliabilityScorecard } from '../../data/mockData';
import { NavPage } from '../layout/Sidebar';

interface ReliabilityPageProps {
  onNavigate: (page: NavPage) => void;
}

export const ReliabilityPage: React.FC<ReliabilityPageProps> = ({ onNavigate }) => {
  const {
    overallScore,
    testsExecuted,
    passed,
    failed,
    criticalFailures,
    dimensions,
  } = mockReliabilityScorecard;

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Reliability Scorecard</h1>
        <p className="text-xs text-slate-400 mt-1">
          Detailed breakdown of agent task execution, tool dependability, negative constraint adherence, and safety metrics.
        </p>
      </div>

      {/* Prominently Displayed Overall Score Hero */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-6 flex flex-col sm:flex-row items-center justify-between gap-6">
        <div>
          <span className="text-[11px] uppercase font-mono tracking-wider text-slate-400 block mb-1">
            Overall Reliability Score
          </span>
          <div className="flex items-baseline gap-3">
            <span className="text-5xl font-extrabold text-white tracking-tight">{overallScore}%</span>
            <span className="text-xs text-rose-400 font-mono">-2.3% vs v1.4</span>
          </div>
          <p className="text-xs text-slate-400 mt-2 max-w-md">
            Calculated across {testsExecuted.toLocaleString()} adversarial stress-test scenarios in an isolated sandbox environment.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono border-t sm:border-t-0 sm:border-l border-slate-800 pt-4 sm:pt-0 sm:pl-6">
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">Passed</span>
            <span className="text-emerald-400 text-base font-bold">{passed.toLocaleString()}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">Failed</span>
            <span className="text-rose-400 text-base font-bold">{failed}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase">Critical</span>
            <span className="text-rose-500 text-base font-bold">{criticalFailures}</span>
          </div>
        </div>
      </div>

      {/* Detailed Dimension Scorecards */}
      <div className="space-y-4">
        <h2 className="text-sm font-semibold text-white">Dimension Scorecard</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {dimensions.map((dim) => {
            const isCritical = dim.status === 'critical';
            const isWarning = dim.status === 'warning';
            return (
              <div
                key={dim.key}
                className="rounded-lg border border-slate-800 bg-[#101622] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">{dim.name}</span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded uppercase font-semibold ${
                      isCritical
                        ? 'bg-rose-950 text-rose-400 border border-rose-800'
                        : isWarning
                        ? 'bg-amber-950 text-amber-400 border border-amber-800'
                        : 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                    }`}
                  >
                    {dim.status}
                  </span>
                </div>

                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-2xl font-bold text-white font-mono">{dim.score}%</span>
                  <span className="text-slate-400 font-mono text-[11px]">Benchmark: {dim.benchmark}%</span>
                </div>

                {/* Progress Bar */}
                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      dim.score >= 90
                        ? 'bg-emerald-400'
                        : dim.score >= 80
                        ? 'bg-amber-400'
                        : 'bg-rose-500'
                    }`}
                    style={{ width: `${dim.score}%` }}
                  />
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">{dim.description}</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
