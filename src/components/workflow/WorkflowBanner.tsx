import React from 'react';
import {
  Bot,
  Sparkles,
  PlaySquare,
  Activity,
  AlertTriangle,
  Award,
  GitCompare,
  FileCheck2,
  ChevronRight,
} from 'lucide-react';
import { NavPage } from '../layout/Sidebar';

interface WorkflowBannerProps {
  currentPage: NavPage;
  onSelectStep: (page: NavPage) => void;
}

export const WorkflowBanner: React.FC<WorkflowBannerProps> = ({
  currentPage,
  onSelectStep,
}) => {
  const steps: Array<{
    id: number;
    title: string;
    page: NavPage;
    icon: React.ElementType;
  }> = [
    { id: 1, title: 'Select Agent', page: 'agents', icon: Bot },
    { id: 2, title: 'Generate Scenarios', page: 'scenarios', icon: Sparkles },
    { id: 3, title: 'Run Sandbox', page: 'runs', icon: PlaySquare },
    { id: 4, title: 'Capture Traces', page: 'runs', icon: Activity },
    { id: 5, title: 'Classify Failures', page: 'failures', icon: AlertTriangle },
    { id: 6, title: 'Reliability Score', page: 'reliability', icon: Award },
    { id: 7, title: 'Compare Versions', page: 'regression', icon: GitCompare },
    { id: 8, title: 'Generate Report', page: 'reports', icon: FileCheck2 },
  ];

  return (
    <div className="mb-6 rounded-xl border border-slate-800/90 bg-[#090E17] p-3 shadow-sm">
      <div className="flex items-center justify-between px-2 mb-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
          Evaluation & Reliability Lifecycle
        </span>
        <span className="text-[10px] text-slate-400">Click any stage to inspect</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5">
        {steps.map((step) => {
          const Icon = step.icon;
          const isActive = currentPage === step.page;

          return (
            <button
              key={step.id}
              onClick={() => onSelectStep(step.page)}
              className={`group flex items-center gap-2 rounded-lg p-2 text-left transition-all border ${
                isActive
                  ? 'bg-cyan-950/60 border-cyan-500/40 text-cyan-300 shadow-[0_0_12px_rgba(6,182,212,0.15)]'
                  : 'bg-slate-900/40 border-slate-800/80 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <div
                className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-[11px] font-mono font-bold ${
                  isActive
                    ? 'bg-cyan-500 text-slate-950'
                    : 'bg-slate-800 text-slate-400 group-hover:bg-slate-700 group-hover:text-slate-200'
                }`}
              >
                {step.id}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-medium leading-tight">{step.title}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
