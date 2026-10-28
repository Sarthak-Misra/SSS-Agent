import React from 'react';
import {
  LayoutDashboard,
  ShieldAlert,
  PlayCircle,
  Bot,
  AlertTriangle,
  Activity,
  GitCompare,
  FileText,
  Settings,
  ShieldCheck,
  GitFork,
} from 'lucide-react';

export type NavPage =
  | 'overview'
  | 'repositories'
  | 'scenarios'
  | 'runs'
  | 'agents'
  | 'failures'
  | 'reliability'
  | 'regression'
  | 'reports'
  | 'settings';

interface SidebarProps {
  currentPage: NavPage;
  onSelectPage: (page: NavPage) => void;
  failureCount?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onSelectPage,
  failureCount = 12,
}) => {
  const navItems: Array<{
    id: NavPage;
    label: string;
    icon: React.ElementType;
    badge?: string | number;
    badgeType?: 'danger' | 'warning' | 'neutral';
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'repositories', label: 'GitHub Repos', icon: GitFork },
    { id: 'scenarios', label: 'Test Scenarios', icon: ShieldAlert },
    { id: 'runs', label: 'Test Runs', icon: PlayCircle },
    { id: 'agents', label: 'Agents', icon: Bot },
    { id: 'failures', label: 'Failure Analysis', icon: AlertTriangle, badge: failureCount, badgeType: 'danger' },
    { id: 'reliability', label: 'Reliability', icon: Activity },
    { id: 'regression', label: 'Regression', icon: GitCompare, badge: '-2.3%', badgeType: 'warning' },
    { id: 'reports', label: 'Reports', icon: FileText },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <aside className="w-60 flex-shrink-0 flex flex-col border-r border-slate-800/80 bg-[#0B0F17] select-none h-screen sticky top-0">
      {/* Brand Header */}
      <div className="h-14 flex items-center px-4 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <span className="text-sm font-semibold tracking-tight text-white">SSS Agent</span>
            <span className="text-[10px] text-slate-400 block -mt-0.5">Reliability Engine</span>
          </div>
        </div>
      </div>

      {/* Navigation Items */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-1">
        {navItems.map((item) => {
          const isActive = currentPage === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              onClick={() => onSelectPage(item.id)}
              className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-slate-800 text-white font-semibold'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Icon className={`h-4 w-4 ${isActive ? 'text-cyan-400' : 'text-slate-500'}`} />
                <span>{item.label}</span>
              </div>

              {item.badge && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-mono font-medium ${
                    item.badgeType === 'danger'
                      ? 'bg-rose-950 text-rose-400 border border-rose-800/40'
                      : item.badgeType === 'warning'
                      ? 'bg-amber-950 text-amber-400 border border-amber-800/40'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer Status */}
      <div className="border-t border-slate-800/80 p-3 bg-[#080C14]">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>Sandbox: gVisor</span>
          </div>
          <span className="font-mono text-[10px] text-slate-400">Isolated</span>
        </div>
      </div>
    </aside>
  );
};
