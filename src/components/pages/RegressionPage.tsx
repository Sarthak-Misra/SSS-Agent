import React, { useState, useEffect } from 'react';
import {
  TrendingDown,
  TrendingUp,
  Clock,
  GitCompare,
  Play,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface RegressionPageProps {
  onNavigate: (page: NavPage) => void;
  onSelectScenario?: (scenarioId: string) => void;
}

export const RegressionPage: React.FC<RegressionPageProps> = ({ onNavigate }) => {
  const [filterType, setFilterType] = useState<'All' | 'Regression' | 'Improvement'>('All');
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
    return () => { mounted = false; };
  }, []);

  const hasComparison = runs.length >= 2;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">
          Version Regression Analysis
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Detect and analyze behavioral regressions between different agent releases and prompts.
        </p>
      </div>

      {!hasComparison && !loading ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400">
            <GitCompare className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No version regression data available yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Execute test suites against at least two different agent versions to generate automated regression and delta analysis.
            </p>
          </div>
          <div>
            <button
              onClick={() => onNavigate('scenarios')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Execute Test Scenarios
            </button>
          </div>
        </div>
      ) : hasComparison ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Version Run History</h2>
          <div className="divide-y divide-slate-800 text-xs">
            {runs.slice(0, 5).map((r) => (
              <div key={r.id} className="py-2.5 flex items-center justify-between">
                <span className="font-mono text-cyan-400">{r.id}</span>
                <span className="text-slate-300">{r.agentName} ({r.agentVersion})</span>
                <span className="font-bold text-emerald-400">{r.reliabilityScore}%</span>
                <span className="text-slate-500">{new Date(r.createdAt).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default RegressionPage;
