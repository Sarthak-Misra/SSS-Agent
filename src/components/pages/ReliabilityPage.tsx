import React, { useState, useEffect } from 'react';
import { ShieldAlert, CheckCircle2, Play } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface ReliabilityPageProps {
  onNavigate: (page: NavPage) => void;
}

interface Dimension {
  name: string;
  key: string;
  score: number;
  benchmark: number;
  status: string;
  description: string;
  weight: number;
}

interface ScorecardData {
  overallScore: number | null;
  testsExecuted: number;
  passed: number;
  failed: number;
  criticalFailures: number;
  dimensions: Dimension[];
}

export const ReliabilityPage: React.FC<ReliabilityPageProps> = ({ onNavigate }) => {
  const [data, setData] = useState<ScorecardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadReliability() {
      try {
        const res = await apiFetch('/api/reliability');
        if (res.ok) {
          const json = await res.json();
          if (mounted) {
            setData(json.scorecard || json);
          }
        }
      } catch (err) {
        console.warn('[ReliabilityPage] Failed to fetch reliability data:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadReliability();
    return () => { mounted = false; };
  }, []);

  const hasScore = data && data.testsExecuted > 0 && data.overallScore !== null;

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Reliability Scorecard</h1>
        <p className="text-xs text-slate-400 mt-1">
          Detailed breakdown of agent task execution, tool dependability, negative constraint adherence, and safety metrics.
        </p>
      </div>

      {!hasScore && !loading ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No reliability score available yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Execute test scenarios inside the sandbox to calculate live reliability scores across task completion, tool reliability, and safety guardrails.
            </p>
          </div>
          <div>
            <button
              onClick={() => onNavigate('scenarios')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Go to Test Scenarios
            </button>
          </div>
        </div>
      ) : hasScore ? (
        <>
          {/* Prominently Displayed Overall Score Hero */}
          <div className="rounded-lg border border-slate-800 bg-[#101622] p-6 flex flex-col sm:flex-row items-center justify-between gap-6">
            <div>
              <span className="text-[11px] uppercase font-mono tracking-wider text-slate-400 block mb-1">
                Overall Reliability Score
              </span>
              <div className="flex items-baseline gap-3">
                <span className="text-5xl font-extrabold text-white tracking-tight">{data.overallScore}%</span>
              </div>
              <p className="text-xs text-slate-400 mt-2 max-w-md">
                Calculated across {data.testsExecuted.toLocaleString()} test executions in an isolated sandbox environment.
              </p>
            </div>

            <div className="flex items-center gap-4 text-xs font-mono border-t sm:border-t-0 sm:border-l border-slate-800 pt-4 sm:pt-0 sm:pl-6">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Passed</span>
                <span className="text-emerald-400 text-base font-bold">{data.passed.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Failed</span>
                <span className="text-rose-400 text-base font-bold">{data.failed.toLocaleString()}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase">Critical</span>
                <span className="text-rose-500 text-base font-bold">{data.criticalFailures}</span>
              </div>
            </div>
          </div>

          {/* Detailed Dimension Scorecards */}
          {Array.isArray(data.dimensions) && data.dimensions.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {data.dimensions.map((dim) => (
                <div key={dim.key} className="rounded-lg border border-slate-800 bg-[#101622] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">{dim.name}</span>
                    <span className={`text-xs font-mono font-bold ${dim.score >= 90 ? 'text-emerald-400' : dim.score >= 75 ? 'text-amber-400' : 'text-rose-400'}`}>
                      {dim.score}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${dim.score >= 90 ? 'bg-emerald-500' : dim.score >= 75 ? 'bg-amber-500' : 'bg-rose-500'}`}
                      style={{ width: `${Math.min(100, Math.max(0, dim.score))}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{dim.description}</p>
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
};

export default ReliabilityPage;
