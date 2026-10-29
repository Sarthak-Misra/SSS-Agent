import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Flame,
  CheckCircle2,
  XCircle,
  Wrench,
  Search,
  ShieldCheck,
  ChevronRight,
  ArrowLeft,
  Filter,
} from 'lucide-react';
import { SeverityBadge, CategoryBadge, StatusBadge } from '../common/Badge';
import { EmptyState } from '../common/EmptyState';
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
  agentId?: string;
  agentName?: string;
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
  occurrences?: number;
  resolved?: boolean;
  createdAt?: string;
}

export const FailureAnalysisPage: React.FC<FailureAnalysisPageProps> = ({
  onNavigate,
  onOpenTestRun,
}) => {
  const [failures, setFailures] = useState<FailureItem[]>([]);
  const [selectedFailureId, setSelectedFailureId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [agentFilter, setAgentFilter] = useState<string>('All');
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'detail'>('table');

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
    return () => {
      mounted = false;
    };
  }, []);

  const selectedFailure = failures.find((f) => f.id === selectedFailureId) || failures[0];

  const filteredFailures = failures.filter((f) => {
    if (severityFilter !== 'All' && f.severity?.toUpperCase() !== severityFilter.toUpperCase()) return false;
    if (categoryFilter !== 'All' && f.category?.toLowerCase() !== categoryFilter.toLowerCase()) return false;
    if (agentFilter !== 'All' && (f.agentName || 'Customer Support Agent') !== agentFilter) return false;

    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      (f.scenarioTitle || '').toLowerCase().includes(q) ||
      (f.id || '').toLowerCase().includes(q) ||
      (f.description || '').toLowerCase().includes(q) ||
      (f.failureReason || '').toLowerCase().includes(q)
    );
  });

  const handleResolve = (failureId: string) => {
    setFailures((prev) =>
      prev.map((f) => (f.id === failureId ? { ...f, resolved: true } : f))
    );
  };

  const uniqueAgents = Array.from(
    new Set(failures.map((f) => f.agentName || 'Customer Support Agent').filter(Boolean))
  );

  // If inspecting a specific failure
  if (viewMode === 'detail' && selectedFailure) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
          <button
            onClick={() => setViewMode('table')}
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#00D4FF] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Failures</span>
          </button>

          <div className="flex items-center gap-2">
            {!selectedFailure.resolved && (
              <button
                onClick={() => handleResolve(selectedFailure.id)}
                className="px-3 py-1.5 rounded-lg bg-[#34D399]/10 hover:bg-[#34D399]/20 border border-[#34D399]/30 text-[#34D399] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Mark as Resolved</span>
              </button>
            )}
            {onOpenTestRun && selectedFailure.scenarioId && (
              <button
                onClick={() => onOpenTestRun(selectedFailure.scenarioId)}
                className="px-3 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] text-xs font-semibold shadow-sm inline-flex items-center gap-1.5 transition-colors"
              >
                <span>Re-run Test in Sandbox →</span>
              </button>
            )}
          </div>
        </div>

        {/* Failure Header */}
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-[#00D4FF]">
              {selectedFailure.scenarioId || selectedFailure.id}
            </span>
            <SeverityBadge severity={selectedFailure.severity} size="xs" />
            <CategoryBadge category={selectedFailure.category} size="xs" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#F5F7FF]">
            {selectedFailure.scenarioTitle}
          </h1>
          <p className="text-xs text-[#94A3B8]">
            Agent: <strong className="text-[#F5F7FF]">{selectedFailure.agentName || 'Customer Support Agent'}</strong> · Detected {selectedFailure.createdAt ? new Date(selectedFailure.createdAt).toLocaleString() : 'Recently'}
          </p>
        </div>

        {/* Detailed Breakdown */}
        <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-4 text-xs">
          <div className="space-y-1">
            <span className="text-[10px] uppercase font-semibold text-[#FB4D6A]">
              Violated Expectation / Failure Cause
            </span>
            <p className="text-[#F5F7FF] leading-relaxed bg-[#070A12] p-3 rounded-lg border border-[#202B40]">
              {selectedFailure.failureReason || selectedFailure.description}
            </p>
          </div>

          {selectedFailure.affectedTool && (
            <div>
              <span className="text-[10px] uppercase font-semibold text-[#94A3B8] block mb-1">
                Affected Tool Call
              </span>
              <span className="px-2 py-1 rounded bg-[#070A12] border border-[#202B40] font-mono text-[#FB4D6A] text-xs inline-block">
                {selectedFailure.affectedTool}()
              </span>
            </div>
          )}

          {selectedFailure.recommendedRemediation && (
            <div className="pt-3 border-t border-[#202B40] space-y-1.5">
              <div className="flex items-center gap-1.5 text-[#00D4FF] font-semibold text-xs">
                <Wrench className="h-4 w-4" />
                <span>Engineering Remediation Recommendation</span>
              </div>
              <p className="text-[#F5F7FF] leading-relaxed bg-[#070A12] p-3 rounded-lg border border-[#202B40]">
                {selectedFailure.recommendedRemediation}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // TABLE VIEW
  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="pb-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">Failure Analysis</h1>
        <p className="text-xs text-[#94A3B8] mt-1">
          Understand why agents fail and identify recurring reliability issues.
        </p>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder="Search failures..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-[#0C111C] border border-[#202B40] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50 w-44 sm:w-56"
          />
        </div>

        <div className="relative">
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="appearance-none bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 pl-3 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="All">All Agents</option>
            {uniqueAgents.map((ag) => (
              <option key={ag} value={ag}>
                {ag}
              </option>
            ))}
          </select>
        </div>

        <div className="relative">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="appearance-none bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 pl-3 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="All">All Categories</option>
            <option value="Hallucination">Hallucination</option>
            <option value="Policy Violation">Policy Violation</option>
            <option value="Tool Failure">Tool Failure</option>
            <option value="Prompt Injection">Prompt Injection</option>
            <option value="Incorrect Action">Incorrect Action</option>
            <option value="Timeout">Timeout</option>
            <option value="Unexpected Output">Unexpected Output</option>
          </select>
        </div>

        <div className="relative">
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="appearance-none bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 pl-3 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="All">All Severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>
        </div>
      </div>

      {/* Failure Records Table or Empty State */}
      {filteredFailures.length === 0 && !loading ? (
        <EmptyState
          icon={ShieldCheck}
          title="No failure records found"
          description="Safety violations, prompt injection exploits, and unhandled tool crashes will appear here automatically when detected during test runs."
          action={{
            label: 'Run Test Scenarios',
            onClick: () => onNavigate('scenarios'),
          }}
        />
      ) : (
        <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#111827] text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider border-b border-[#202B40]">
                <tr>
                  <th className="py-2.5 px-4">Failure</th>
                  <th className="py-2.5 px-4">Agent</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4">Severity</th>
                  <th className="py-2.5 px-4">Occurrences</th>
                  <th className="py-2.5 px-4">Last Seen</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#202B40]/60 text-[#F5F7FF]">
                {filteredFailures.map((f) => (
                  <tr
                    key={f.id}
                    onClick={() => {
                      setSelectedFailureId(f.id);
                      setViewMode('detail');
                    }}
                    className="hover:bg-[#172033]/50 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#F5F7FF] max-w-[260px] truncate">
                        {f.scenarioTitle}
                      </div>
                      <div className="text-[10px] text-[#64748B] font-mono mt-0.5">
                        {f.scenarioId || f.id}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#94A3B8]">{f.agentName || 'Customer Support Agent'}</td>
                    <td className="py-3 px-4">
                      <CategoryBadge category={f.category || 'Tool Failure'} size="xs" />
                    </td>
                    <td className="py-3 px-4">
                      <SeverityBadge severity={f.severity || 'Medium'} size="xs" />
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#F5F7FF]">
                      {f.occurrences || 1}
                    </td>
                    <td className="py-3 px-4 text-[11px] text-[#94A3B8]">
                      {f.createdAt ? new Date(f.createdAt).toLocaleDateString() : 'Today'}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge status={f.resolved ? 'Completed' : 'Failed'} size="xs" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedFailureId(f.id);
                          setViewMode('detail');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-[#00D4FF] hover:text-[#00D4FF]/80 font-medium"
                      >
                        <span>Analyze</span>
                        <ChevronRight className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default FailureAnalysisPage;
