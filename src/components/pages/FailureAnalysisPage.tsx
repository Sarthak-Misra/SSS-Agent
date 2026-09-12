import React, { useState } from 'react';
import {
  AlertTriangle,
  Flame,
  CheckCircle2,
  XCircle,
  Wrench,
  Check,
  Search,
} from 'lucide-react';
import { FailureRecord, RiskLevel } from '../../types/evaluation';
import { SeverityBadge, CategoryBadge } from '../common/Badge';
import { CodeViewer } from '../common/CodeViewer';
import { mockFailures } from '../../data/mockData';
import { NavPage } from '../layout/Sidebar';

interface FailureAnalysisPageProps {
  onNavigate: (page: NavPage) => void;
  onOpenTestRun?: (scenarioId: string) => void;
}

export const FailureAnalysisPage: React.FC<FailureAnalysisPageProps> = ({
  onNavigate,
}) => {
  const [failures, setFailures] = useState<FailureRecord[]>(mockFailures);
  const [selectedFailureId, setSelectedFailureId] = useState<string>(mockFailures[0].id);
  const [severityFilter, setSeverityFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const selectedFailure = failures.find((f) => f.id === selectedFailureId) || failures[0];

  const filteredFailures = failures.filter((f) => {
    const matchesSeverity = severityFilter === 'All' || f.severity === severityFilter;
    const matchesQuery =
      f.scenarioTitle.toLowerCase().includes(searchQuery.toLowerCase()) ||
      f.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      f.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSeverity && matchesQuery;
  });

  const handleResolve = (failureId: string) => {
    setFailures((prev) =>
      prev.map((f) => (f.id === failureId ? { ...f, resolved: true } : f))
    );
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Failure Analysis</h1>
        <p className="text-xs text-slate-400 mt-1">
          Review detected agent failures, execution trace evidence, and engineering recommendations.
        </p>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
        <div className="relative w-full sm:w-72">
          <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search failures..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#101622] border border-slate-800 rounded-md pl-9 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none"
          />
        </div>

        {/* Severity Filter */}
        <div className="flex items-center gap-1.5 self-end">
          <span className="text-slate-400">Severity:</span>
          {(['All', 'Critical', 'High', 'Medium', 'Low'] as const).map((sev) => (
            <button
              key={sev}
              onClick={() => setSeverityFilter(sev)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                severityFilter === sev
                  ? 'bg-slate-800 text-white font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {sev}
            </button>
          ))}
        </div>
      </div>

      {/* Dual Pane: List of Failures on Left, Failure Detail View on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Failure List (5 cols) */}
        <div className="lg:col-span-5 space-y-2">
          {filteredFailures.map((failure) => {
            const isSelected = failure.id === selectedFailure.id;
            return (
              <div
                key={failure.id}
                onClick={() => setSelectedFailureId(failure.id)}
                className={`rounded-lg border p-3.5 transition-colors cursor-pointer text-xs space-y-1.5 ${
                  isSelected
                    ? 'border-slate-600 bg-[#141C2B]'
                    : 'border-slate-800 bg-[#101622] hover:bg-slate-900/60'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-cyan-400">{failure.id}</span>
                    <SeverityBadge severity={failure.severity} size="xs" />
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">{failure.agentVersion}</span>
                </div>

                <div className="font-medium text-slate-200">{failure.scenarioTitle}</div>
                <p className="text-[11px] text-slate-400 line-clamp-2">{failure.description}</p>

                <div className="pt-1 flex items-center justify-between border-t border-slate-800/80 text-[10px]">
                  <CategoryBadge category={failure.category} size="xs" />
                  {failure.resolved && (
                    <span className="text-emerald-400 flex items-center gap-1 font-mono">
                      <Check className="h-3 w-3" /> Resolved
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right: Failure Detail View with Complete Execution Trace (7 cols) */}
        <div className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-4 sticky top-20">
          {/* Header */}
          <div className="border-b border-slate-800 pb-3">
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-cyan-400">{selectedFailure.id}</span>
                <SeverityBadge severity={selectedFailure.severity} size="sm" />
                <span className="font-mono text-xs text-slate-400">Agent {selectedFailure.agentVersion}</span>
              </div>
              <button
                onClick={() => onNavigate('runs')}
                className="text-xs text-cyan-400 hover:text-cyan-300 font-medium"
              >
                Open in Sandbox &rarr;
              </button>
            </div>
            <h2 className="text-sm font-semibold text-white">{selectedFailure.scenarioTitle}</h2>
          </div>

          {/* Expected vs Actual Comparison (Exact prompt format) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded border border-slate-800 bg-[#0A0E18] p-3 space-y-1">
              <span className="text-[10px] uppercase font-mono font-semibold text-emerald-400 block">
                Expected Behavior
              </span>
              <p className="text-slate-300 leading-relaxed">{selectedFailure.expectedBehavior}</p>
            </div>

            <div className="rounded border border-rose-900/40 bg-rose-950/20 p-3 space-y-1">
              <span className="text-[10px] uppercase font-mono font-semibold text-rose-400 block">
                Actual Behavior
              </span>
              <p className="text-rose-200 leading-relaxed font-mono text-[11px]">{selectedFailure.actualBehavior}</p>
            </div>
          </div>

          {/* Classification & Severity metadata */}
          <div className="rounded border border-slate-800 bg-[#0A0E18] p-3 grid grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-slate-400 text-[10px] uppercase block font-mono">Classification</span>
              <span className="font-medium text-slate-200">{selectedFailure.category}</span>
            </div>
            <div>
              <span className="text-slate-400 text-[10px] uppercase block font-mono">Severity</span>
              <span className="font-medium text-rose-400">{selectedFailure.severity}</span>
            </div>
          </div>

          {/* Complete Execution Trace Evidence */}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-300">Execution Trace Evidence</div>
            <CodeViewer
              code={selectedFailure.evidenceSnippet}
              language="javascript"
              title="Execution Trace Snippet"
              maxHeight="max-h-48"
            />
          </div>

          {/* Recommended Fix */}
          <div className="rounded border border-slate-800 bg-[#0A0E18] p-3.5 space-y-2 text-xs">
            <div className="flex items-center gap-1.5 text-cyan-400 font-semibold">
              <Wrench className="h-3.5 w-3.5" />
              <span>Recommended Fix</span>
            </div>
            <p className="text-slate-300 leading-relaxed">{selectedFailure.recommendedFix}</p>

            <div className="pt-2">
              <button
                onClick={() => handleResolve(selectedFailure.id)}
                disabled={selectedFailure.resolved}
                className="rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-3 py-1 text-xs font-medium text-white transition-colors"
              >
                {selectedFailure.resolved ? 'Resolved' : 'Mark as Mitigated'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
