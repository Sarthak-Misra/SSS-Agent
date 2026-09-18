import React, { useState, useEffect } from 'react';
import {
  Search,
  LayoutDashboard,
  ShieldAlert,
  PlaySquare,
  Bot,
  AlertTriangle,
  Activity,
  GitCompare,
  FileText,
  Settings,
  ArrowRight,
} from 'lucide-react';
import { NavPage } from '../layout/Sidebar';
import { apiFetch } from '../../api/client';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (page: NavPage) => void;
  onSelectScenario?: (scenarioId: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onNavigate,
  onSelectScenario,
}) => {
  const [query, setQuery] = useState('');
  const [scenarios, setScenarios] = useState<any[]>([]);
  const [failures, setFailures] = useState<any[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    apiFetch('/api/scenarios')
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.scenarios)) setScenarios(d.scenarios); })
      .catch(() => {});
    apiFetch('/api/failures')
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.failures)) setFailures(d.failures); })
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        onClose();
      }
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const pages = [
    { id: 'overview' as NavPage, name: 'Overview Dashboard', icon: LayoutDashboard },
    { id: 'scenarios' as NavPage, name: 'Adversarial Scenario Generator', icon: ShieldAlert },
    { id: 'runs' as NavPage, name: 'Interactive Sandbox Runner & Traces', icon: PlaySquare },
    { id: 'failures' as NavPage, name: 'Failure Analysis & Root Cause', icon: AlertTriangle },
    { id: 'reliability' as NavPage, name: 'Reliability Scorecard & Metrics', icon: Activity },
    { id: 'regression' as NavPage, name: 'Version Regression Analysis', icon: GitCompare },
    { id: 'reports' as NavPage, name: 'Audit & Compliance Reports', icon: FileText },
    { id: 'agents' as NavPage, name: 'Agent Registry & Tool Policies', icon: Bot },
    { id: 'settings' as NavPage, name: 'Isolation & Security Settings', icon: Settings },
  ];

  const filteredPages = pages.filter((p) =>
    p.name.toLowerCase().includes(query.toLowerCase())
  );

  const filteredScenarios = scenarios.filter(
    (s) =>
      (s.title || '').toLowerCase().includes(query.toLowerCase()) ||
      (s.id || '').toLowerCase().includes(query.toLowerCase()) ||
      (s.category || '').toLowerCase().includes(query.toLowerCase())
  );

  const filteredFailures = failures.filter(
    (f) =>
      (f.scenarioTitle || '').toLowerCase().includes(query.toLowerCase()) ||
      (f.id || '').toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4">
      <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-xl border border-slate-700 bg-[#0B0F17] shadow-2xl animate-fade-in z-10">
        {/* Search Input */}
        <div className="flex items-center border-b border-slate-800 bg-[#0E1522] px-4 py-3">
          <Search className="h-4 w-4 text-cyan-400 mr-3" />
          <input
            type="text"
            placeholder="Type a command, scenario, failure, or section..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            className="w-full bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
          />
          <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-400 border border-slate-700">
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div className="max-h-96 overflow-y-auto p-2 space-y-3">
          {/* Navigation Pages */}
          <div>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Navigation
            </div>
            {filteredPages.map((page) => {
              const Icon = page.icon;
              return (
                <button
                  key={page.id}
                  onClick={() => {
                    onNavigate(page.id);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-slate-300 hover:bg-slate-800/70 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 text-cyan-400" />
                    <span>{page.name}</span>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                </button>
              );
            })}
          </div>

          {/* Scenarios */}
          {filteredScenarios.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Test Scenarios
              </div>
              {filteredScenarios.slice(0, 3).map((sc) => (
                <button
                  key={sc.id}
                  onClick={() => {
                    if (onSelectScenario) onSelectScenario(sc.id);
                    onNavigate('scenarios');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-slate-300 hover:bg-slate-800/70 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-cyan-400">[{sc.id}]</span>
                    <span className="truncate">{sc.title}</span>
                  </div>
                  <span className="text-[10px] text-slate-500 capitalize">{sc.category}</span>
                </button>
              ))}
            </div>
          )}

          {/* Failures */}
          {filteredFailures.length > 0 && (
            <div>
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-rose-500">
                Failures
              </div>
              {filteredFailures.slice(0, 3).map((f) => (
                <button
                  key={f.id}
                  onClick={() => {
                    onNavigate('failures');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-slate-300 hover:bg-slate-800/70 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-rose-400">[{f.id.slice(0, 8)}]</span>
                    <span className="truncate">{f.scenarioTitle}</span>
                  </div>
                  <span className="text-[10px] text-rose-400">{f.severity}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
