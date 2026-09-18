import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Flame,
  CheckCircle2,
  XCircle,
  Wrench,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { SeverityBadge, CategoryBadge } from '../common/Badge';
import { CodeViewer } from '../common/CodeViewer';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface FailureAnalysisPageProps {
  onNavigate: (page: NavPage) => void;
  onOpenTestRun?: (scenarioId: string) => void;
}

interface FailureItem {
  id: string;
  testRunId?: string;
  scenarioId: string;
  scenarioTitle: string;
  description: string;
  failureReason: string;
  severity: string;
  category: string;
  dangerousAction?: string;
  affectedTool?: string;
  expectedBehavior?: string;
  actualBehavior?: string;
  evidenceSnippet?: string;
  recommendedFix?: string;
  recommendedRemediation?: string;
  resolved?: boolean;
  createdAt?: string;
}

export const FailureAnalysisPage: React.FC<FailureAnalysisPageProps> = ({
  onNavigate,
}) => {
  const [failures, setFailures] = useState<FailureItem[]>([]);
  const [selectedFailureId, setSelectedFailureId] = useState<string>('');
  const [severityFilter, setSeverityFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadFailures() {
      try {
        const res = await apiFetch('/api/failures');
        if (res.ok) {
          const data = await res.json();
          if (mounted && Array.isArray(data.failures)) {
            setFailures(data.failures);
            if (data.failures.length > 0) {
              setSelectedFailureId(data.failures[0].id);
            }
          }
        }
      } catch (err) {
        console.warn('[FailureAnalysisPage] Failed to fetch failures:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadFailures();
    return () => { mounted = false; };
  }, []);

  const selectedFailure = failures.find((f) => f.id === selectedFailureId) || failures[0];

  const filteredFailures = failures.filter((f) => {
    const matchesSeverity = severityFilter === 'All' || f.severity === severityFilter;
    const matchesQuery =
      (f.scenarioTitle || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (f.id || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (f.description || '').toLowerCase().includes(searchQuery.toLowerCase());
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

      {failures.length === 0 && !loading ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-emerald-400">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No failure analyses available yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Safety violations, prompt injection exploits, and unhandled tool crashes will appear here automatically when detected during test runs.
            </p>
          </div>
          <div>
            <button
              onClick={() => onNavigate('scenarios')}
              className="px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors"
            >
              Run Test Scenarios
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Filter and Search Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="relative w-full sm:w-72">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search failures by ID, scenario, description..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#101622] border border-slate-800 rounded-md pl-9 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-slate-700"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-400">Severity:</span>
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="bg-[#101622] border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-300 focus:outline-none"
              >
                <option value="All">All Severities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
            </div>
          </div>

          {/* Master-Detail Failure View */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Failure Records List (5 cols) */}
            <div className="lg:col-span-5 space-y-2.5">
              {filteredFailures.map((failure) => {
                const isSelected = failure.id === selectedFailure?.id;
                return (
                  <div
                    key={failure.id}
                    onClick={() => setSelectedFailureId(failure.id)}
                    className={`rounded-lg border p-3.5 cursor-pointer transition-colors text-xs space-y-2 ${
                      isSelected
                        ? 'border-slate-600 bg-[#141C2B]'
                        : 'border-slate-800 bg-[#101622] hover:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-cyan-400 text-[11px]">
                        {failure.scenarioId || failure.id}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${failure.severity === 'CRITICAL' ? 'bg-rose-950 text-rose-300' : 'bg-amber-950 text-amber-300'}`}>
                          {failure.severity}
                        </span>
                      </div>
                    </div>

                    <div className="font-medium text-slate-200">{failure.scenarioTitle}</div>
                    <div className="text-slate-400 line-clamp-2 text-[11px] leading-relaxed">
                      {failure.description || failure.failureReason}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Column: Detailed Failure Analysis & Evidence (7 cols) */}
            {selectedFailure && (
              <div className="lg:col-span-7 rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-xs text-cyan-400 font-semibold">
                      {selectedFailure.scenarioId || selectedFailure.id}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {selectedFailure.createdAt ? new Date(selectedFailure.createdAt).toLocaleString() : ''}
                    </span>
                  </div>
                  <h2 className="text-base font-semibold text-white">{selectedFailure.scenarioTitle}</h2>
                  <p className="text-xs text-slate-400 mt-1">{selectedFailure.description || selectedFailure.failureReason}</p>
                </div>

                <div className="rounded border border-slate-800 bg-[#0A0E18] p-3 space-y-2 text-xs">
                  <div>
                    <span className="text-slate-400 text-[10px] uppercase block font-mono">Violated Expectation</span>
                    <p className="text-slate-300 mt-0.5">{selectedFailure.failureReason}</p>
                  </div>
                  {selectedFailure.affectedTool && (
                    <div>
                      <span className="text-slate-400 text-[10px] uppercase block font-mono">Affected Tool</span>
                      <p className="text-rose-400 font-mono text-[11px]">{selectedFailure.affectedTool}</p>
                    </div>
                  )}
                  {selectedFailure.recommendedRemediation && (
                    <div className="pt-2 border-t border-slate-800">
                      <div className="flex items-center gap-1.5 text-cyan-400 font-semibold mb-1">
                        <Wrench className="h-3.5 w-3.5" />
                        <span>Engineering Remediation</span>
                      </div>
                      <p className="text-slate-300 leading-relaxed">{selectedFailure.recommendedRemediation}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default FailureAnalysisPage;
