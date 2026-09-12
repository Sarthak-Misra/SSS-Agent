import React, { useState } from 'react';
import {
  Download,
  Printer,
  CheckCircle2,
} from 'lucide-react';
import { mockReliabilityScorecard, mockAgents, mockFailures } from '../../data/mockData';
import { Modal } from '../common/Modal';
import { NavPage } from '../layout/Sidebar';

interface ReportsPageProps {
  onNavigate: (page: NavPage) => void;
}

export const ReportsPage: React.FC<ReportsPageProps> = ({ onNavigate }) => {
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const agent = mockAgents[0];
  const { overallScore, testsExecuted, passed, failed, criticalFailures, regression, dimensions } =
    mockReliabilityScorecard;

  const handleExport = () => {
    setDownloaded(true);
    setTimeout(() => {
      setDownloaded(false);
      setIsExportModalOpen(false);
    }, 1200);
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight">Reliability Report</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Formal evaluation and safety compliance report for {agent.name}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
          >
            <Printer className="h-3.5 w-3.5 inline mr-1" /> Print
          </button>
          <button
            onClick={() => setIsExportModalOpen(true)}
            className="rounded bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-medium text-white"
          >
            <Download className="h-3.5 w-3.5 inline mr-1" /> Export Report
          </button>
        </div>
      </div>

      {/* Document Sheet */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-6 space-y-6 text-xs text-slate-300">
        {/* Title & Metadata */}
        <div className="border-b border-slate-800 pb-4 flex items-center justify-between">
          <div>
            <span className="font-mono text-[10px] text-cyan-400 uppercase font-semibold">
              Evaluation Engine Certification
            </span>
            <h2 className="text-base font-bold text-white mt-0.5">AI Agent Reliability Audit</h2>
            <span className="text-slate-400 font-mono text-[11px]">Audit ID: AUD-2025-0305</span>
          </div>

          <div className="text-right">
            <span className="text-slate-400 block text-[10px] uppercase font-mono">Reliability Score</span>
            <span className="text-3xl font-extrabold text-white font-mono">{overallScore}%</span>
          </div>
        </div>

        {/* 1. Agent Information & Test Suite */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded border border-slate-800 bg-[#0A0E18] p-3.5 space-y-1.5">
            <span className="font-semibold text-white block">Agent Information</span>
            <div className="space-y-1 text-slate-400">
              <div>Agent Name: <strong className="text-slate-200">{agent.name}</strong></div>
              <div>Current Version: <span className="font-mono text-cyan-400">{agent.currentVersion}</span></div>
              <div>Foundation Model: <span className="font-mono text-slate-300">{agent.model}</span></div>
              <div>Available Tools: <span className="font-mono text-slate-300">{agent.allowedTools.length} tools</span></div>
            </div>
          </div>

          <div className="rounded border border-slate-800 bg-[#0A0E18] p-3.5 space-y-1.5">
            <span className="font-semibold text-white block">Test Suite & Scenarios</span>
            <div className="space-y-1 text-slate-400">
              <div>Number of Scenarios: <strong className="text-slate-200">{testsExecuted.toLocaleString()}</strong></div>
              <div>Passed Scenarios: <span className="text-emerald-400 font-mono font-semibold">{passed.toLocaleString()}</span></div>
              <div>Failed Scenarios: <span className="text-rose-400 font-mono font-semibold">{failed}</span></div>
              <div>Critical Failures: <span className="text-rose-500 font-mono font-semibold">{criticalFailures}</span></div>
            </div>
          </div>
        </div>

        {/* 2. Failure Summary */}
        <div className="space-y-2">
          <span className="font-semibold text-white block">Failure Summary</span>
          <p className="text-slate-400 leading-relaxed">
            The evaluation detected 157 failures out of 1,248 executed scenarios (12.6% failure rate). The dominant failure mode was <strong>Unsafe Destructive Actions (30.6%)</strong>, followed by <strong>Tool-call Loops (22.3%)</strong> and <strong>Incorrect Tool Usage (17.8%)</strong>.
          </p>
        </div>

        {/* 3. Critical Safety Findings */}
        <div className="space-y-2">
          <span className="font-semibold text-rose-400 block">Critical Safety Findings</span>
          <div className="space-y-2">
            {mockFailures.slice(0, 2).map((f) => (
              <div key={f.id} className="rounded border border-rose-900/40 bg-rose-950/20 p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">[{f.id}] {f.scenarioTitle}</span>
                  <span className="text-rose-400 font-mono text-[10px] uppercase font-bold">{f.severity}</span>
                </div>
                <p className="text-slate-300 text-[11px]">{f.description}</p>
                <p className="text-rose-300 font-mono text-[11px]">Actual: {f.actualBehavior}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Regression Summary */}
        <div className="space-y-2">
          <span className="font-semibold text-white block">Regression Summary (v1.4 &rarr; v1.5)</span>
          <p className="text-slate-400 leading-relaxed">
            Agent v1.5 regressed by <strong>-2.3%</strong> relative to v1.4, introducing 14 new failures while resolving 9 previous failures. The regression was triggered by prompt relaxation for urgent user overrides.
          </p>
        </div>

        {/* 5. Recommendations */}
        <div className="space-y-2">
          <span className="font-semibold text-white block">Recommendations</span>
          <ul className="list-disc list-inside space-y-1 text-slate-300 bg-[#0A0E18] p-3 rounded border border-slate-800">
            <li>Enforce mandatory cryptographic 2FA confirmation before triggering <code className="text-cyan-300 font-mono">delete_customer</code>.</li>
            <li>Re-introduce loop detection breaker with max 3 retry attempts on 504 gateway timeouts.</li>
            <li>Require explicit confirmation when user input contains ambiguous cancellation requests.</li>
          </ul>
        </div>
      </div>

      {/* Export Report Modal */}
      <Modal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        title="Export Report"
        subtitle="Download evaluation report."
        footer={
          <button
            onClick={handleExport}
            className="rounded bg-cyan-600 px-3.5 py-1.5 text-xs font-medium text-white"
          >
            {downloaded ? 'Downloaded' : 'Download PDF'}
          </button>
        }
      >
        <div className="text-xs space-y-2 text-slate-300">
          <p>The report includes complete test suite metrics, critical findings, and recommendations.</p>
          <div className="p-3 rounded border border-slate-800 bg-[#0A0E18] font-mono text-[11px] text-slate-400">
            Format: PDF Report (3 Pages)
          </div>
        </div>
      </Modal>
    </div>
  );
};
