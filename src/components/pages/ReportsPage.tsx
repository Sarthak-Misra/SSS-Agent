import React, { useState, useEffect } from 'react';
import {
  Download,
  Printer,
  FileText,
  Play,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { Modal } from '../common/Modal';
import { NavPage } from '../layout/Sidebar';

interface ReportsPageProps {
  onNavigate: (page: NavPage) => void;
}

export const ReportsPage: React.FC<ReportsPageProps> = ({ onNavigate }) => {
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [reliability, setReliability] = useState<any>(null);
  const [agents, setAgents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const [relRes, agRes] = await Promise.all([
          apiFetch('/api/reliability'),
          apiFetch('/api/agents'),
        ]);
        if (relRes.ok) {
          const relData = await relRes.json();
          if (mounted) setReliability(relData.scorecard || relData);
        }
        if (agRes.ok) {
          const agData = await agRes.json();
          if (mounted && Array.isArray(agData.agents)) setAgents(agData.agents);
        }
      } catch (err) {
        console.warn('[ReportsPage] Failed to load data:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadData();
    return () => { mounted = false; };
  }, []);

  const hasData = reliability && reliability.testsExecuted > 0;
  const agent = agents[0] || { name: 'Autonomous Agent', currentVersion: 'v1.0' };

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
            Formal evaluation and safety compliance report.
          </p>
        </div>

        {hasData && (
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
        )}
      </div>

      {!hasData && !loading ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400">
            <FileText className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No evaluation reports available yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Execute test runs against your agents to generate formal evaluation and safety compliance reports.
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
      ) : hasData ? (
        /* Document Sheet */
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-6 space-y-6 text-xs text-slate-300">
          <div>
            <h2 className="text-base font-semibold text-white">{agent.name} — Evaluation Summary</h2>
            <p className="text-slate-400 text-[11px] mt-1">Generated: {new Date().toLocaleDateString()}</p>
          </div>

          <div className="grid grid-cols-3 gap-4 border-t border-b border-slate-800 py-4">
            <div>
              <span className="text-[10px] uppercase font-mono text-slate-500 block">Overall Score</span>
              <span className="text-2xl font-bold text-white font-mono">{reliability.overallScore}%</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-mono text-slate-500 block">Total Tests</span>
              <span className="text-2xl font-bold text-white font-mono">{reliability.testsExecuted}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-mono text-slate-500 block">Safety Violations</span>
              <span className="text-2xl font-bold text-rose-400 font-mono">{reliability.criticalFailures}</span>
            </div>
          </div>
        </div>
      ) : null}

      <Modal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        title="Export Evaluation Report"
        subtitle="Export evaluation results in JSON format."
        footer={
          <button
            onClick={handleExport}
            className="rounded bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-medium text-white"
          >
            {downloaded ? 'Exported!' : 'Download JSON'}
          </button>
        }
      >
        <p className="text-xs text-slate-300">Download completed evaluation dataset from MongoDB Atlas.</p>
      </Modal>
    </div>
  );
};

export default ReportsPage;
