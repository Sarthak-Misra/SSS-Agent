import React from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  TrendingDown,
  ArrowUpRight,
  Flame,
} from 'lucide-react';
import { MetricCard } from '../common/MetricCard';
import { StatusBadge } from '../common/Badge';
import { mockReliabilityScorecard, mockTestRuns } from '../../data/mockData';
import { NavPage } from '../layout/Sidebar';

interface OverviewPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectRun: (runId: string) => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({ onNavigate, onSelectRun }) => {
  const {
    overallScore,
    testsExecuted,
    passed,
    failed,
    criticalFailures,
    regression,
    failureDistribution,
    trendHistory,
  } = mockReliabilityScorecard;

  const minScore = 70;
  const maxScore = 100;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Overview</h1>
        <p className="text-xs text-slate-400 mt-1">
          Real-time reliability metrics, failure distribution, and regression tracking across agent versions.
        </p>
      </div>

      {/* Top 6 KPI Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <MetricCard
          title="Reliability Score"
          value={`${overallScore}%`}
          subtext="Target: 95.0%"
          delta="-2.3%"
          deltaType="negative"
          onClick={() => onNavigate('reliability')}
        />
        <MetricCard
          title="Tests Executed"
          value={testsExecuted.toLocaleString()}
          subtext="Total test cases"
          onClick={() => onNavigate('scenarios')}
        />
        <MetricCard
          title="Passed"
          value={passed.toLocaleString()}
          subtext="87.4% success"
          icon={CheckCircle2}
          iconColor="text-emerald-400"
        />
        <MetricCard
          title="Failed"
          value={failed.toLocaleString()}
          subtext="12.6% error rate"
          icon={XCircle}
          iconColor="text-rose-400"
          onClick={() => onNavigate('failures')}
        />
        <MetricCard
          title="Critical Failures"
          value={criticalFailures}
          subtext="Safety breaches"
          icon={Flame}
          iconColor="text-rose-500"
          onClick={() => onNavigate('failures')}
        />
        <MetricCard
          title="Regression"
          value={`${regression}%`}
          subtext="vs v1.4 baseline"
          icon={TrendingDown}
          iconColor="text-rose-400"
          onClick={() => onNavigate('regression')}
        />
      </div>

      {/* Middle Section: Reliability Trend & Failure Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Reliability Trend Chart (7 cols) */}
        <div className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#101622] p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Reliability Trend</h2>
              <p className="text-xs text-slate-400">Agent score progression across release versions</p>
            </div>
            <button
              onClick={() => onNavigate('regression')}
              className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-medium"
            >
              Compare versions <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>

          {/* SVG Trend Graph */}
          <div className="relative h-56 w-full pt-2">
            <svg className="h-full w-full overflow-visible" viewBox="0 0 500 160">
              <defs>
                <linearGradient id="trendGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.2" />
                  <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {/* Grid Lines */}
              {[70, 80, 90, 100].map((val) => {
                const y = 140 - ((val - minScore) / (maxScore - minScore)) * 120;
                return (
                  <g key={val}>
                    <line x1="45" y1={y} x2="490" y2={y} stroke="#1E293B" strokeDasharray="2 2" />
                    <text x="15" y={y + 3} fill="#64748B" fontSize="10" fontFamily="monospace">
                      {val}%
                    </text>
                  </g>
                );
              })}

              {/* Data Path */}
              {(() => {
                const points = trendHistory.map((item, idx) => {
                  const x = 60 + idx * 105;
                  const y = 140 - ((item.score - minScore) / (maxScore - minScore)) * 120;
                  return { x, y, ...item };
                });

                const pathString = points.reduce((acc, pt, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${pt.x},${pt.y}`, '');
                const areaString = `${pathString} L ${points[points.length - 1].x},140 L ${points[0].x},140 Z`;

                return (
                  <>
                    <path d={areaString} fill="url(#trendGradient)" />
                    <path d={pathString} fill="none" stroke="#06B6D4" strokeWidth="2.5" />
                    {points.map((pt, i) => {
                      const isLast = i === points.length - 1;
                      return (
                        <g key={pt.version}>
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={isLast ? 5 : 3.5}
                            fill={isLast ? '#F43F5E' : '#06B6D4'}
                            stroke="#101622"
                            strokeWidth="2"
                          />
                          <text
                            x={pt.x}
                            y={pt.y - 9}
                            textAnchor="middle"
                            fill={isLast ? '#F43F5E' : '#E2E8F0'}
                            fontSize="11"
                            fontWeight="600"
                            fontFamily="monospace"
                          >
                            {pt.score}%
                          </text>
                          <text
                            x={pt.x}
                            y="155"
                            textAnchor="middle"
                            fill="#8B949E"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {pt.version}
                          </text>
                        </g>
                      );
                    })}
                  </>
                );
              })()}
            </svg>
          </div>
        </div>

        {/* Failure Distribution Section (5 cols) */}
        <div className="lg:col-span-5 rounded-lg border border-slate-800 bg-[#101622] p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Failure Distribution</h2>
              <p className="text-xs text-slate-400">Categorized failures across recent runs</p>
            </div>
            <button
              onClick={() => onNavigate('failures')}
              className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-medium"
            >
              Details <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>

          {/* List of Failure Categories */}
          <div className="space-y-3">
            {failureDistribution.map((item) => (
              <div key={item.category} className="space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                    <span className="text-slate-300 font-medium">{item.category}</span>
                  </div>
                  <div className="font-mono text-slate-400">
                    <strong className="text-slate-200">{item.count}</strong> ({item.percentage}%)
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-800/80 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${item.percentage}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Test Runs Table */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-[#0E1420]">
          <div>
            <h2 className="text-sm font-semibold text-white">Recent Test Runs</h2>
            <p className="text-xs text-slate-400">Latest executed suites and reliability benchmarks</p>
          </div>
          <button
            onClick={() => onNavigate('runs')}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-medium flex items-center gap-1"
          >
            Go to Test Runs &rarr;
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-[#0A0E18] text-[11px] uppercase tracking-wider text-slate-400 font-semibold border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Run ID</th>
                <th className="py-2.5 px-3">Agent</th>
                <th className="py-2.5 px-3">Version</th>
                <th className="py-2.5 px-3">Scenarios</th>
                <th className="py-2.5 px-3">Passed</th>
                <th className="py-2.5 px-3">Failed</th>
                <th className="py-2.5 px-3">Reliability</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {mockTestRuns.map((run) => (
                <tr
                  key={run.id}
                  onClick={() => {
                    onSelectRun(run.id);
                    onNavigate('runs');
                  }}
                  className="hover:bg-slate-900/50 transition-colors cursor-pointer"
                >
                  <td className="py-3 px-4 font-semibold text-cyan-400">{run.id}</td>
                  <td className="py-3 px-3 font-sans text-slate-200">{run.agentName}</td>
                  <td className="py-3 px-3 text-slate-400">{run.agentVersion}</td>
                  <td className="py-3 px-3 text-slate-300">{run.totalScenarios}</td>
                  <td className="py-3 px-3 text-emerald-400 font-medium">{run.passedScenarios}</td>
                  <td className="py-3 px-3 text-rose-400 font-medium">{run.failedScenarios}</td>
                  <td className="py-3 px-3 text-slate-200 font-semibold">{run.reliabilityScore}%</td>
                  <td className="py-3 px-3 font-sans">
                    <StatusBadge status={run.status} size="xs" />
                  </td>
                  <td className="py-3 px-4 text-slate-400 text-[11px]">{run.createdAt}</td>
                  <td className="py-3 px-3 text-right font-sans">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectRun(run.id);
                        onNavigate('runs');
                      }}
                      className="rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-400 hover:bg-slate-700"
                    >
                      Inspect
                    </button>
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
