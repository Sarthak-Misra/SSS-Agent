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
  Award,
  Brain,
  Trophy,
  Zap,
} from 'lucide-react';

export type NavPage =
  | 'overview'
  | 'repositories'
  | 'scenarios'
  | 'runs'
  | 'evaluations'
  | 'security'
  | 'adaptive'
  | 'benchmarks'
  | 'monitoring'
  | 'certifications'
  | 'continuous'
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

interface NavItem {
  id: NavPage;
  label: string;
  icon: React.ElementType;
  badge?: string | number;
  badgeType?: 'danger' | 'warning' | 'neutral';
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentPage,
  onSelectPage,
  failureCount = 0,
}) => {
  const navGroups: NavGroup[] = [
    {
      label: 'WORKSPACE',
      items: [
        { id: 'overview', label: 'Overview', icon: LayoutDashboard },
        { id: 'agents', label: 'Agents', icon: Bot },
        { id: 'repositories', label: 'Repositories', icon: GitFork },
      ],
    },
    {
      label: 'EVALUATION',
      items: [
        { id: 'scenarios', label: 'Test Scenarios', icon: ShieldAlert },
        { id: 'runs', label: 'Test Runs', icon: PlayCircle },
        { id: 'evaluations', label: 'Reliability Evaluations', icon: Award },
        { id: 'security', label: 'Adversarial Security', icon: ShieldAlert },
        { id: 'adaptive', label: 'Adaptive Intelligence', icon: Brain },
        { id: 'benchmarks', label: 'Benchmarking', icon: Trophy },
        { id: 'continuous', label: 'Continuous Evaluation', icon: Zap },
        { id: 'monitoring', label: 'Continuous Monitoring', icon: Activity },
        { id: 'certifications', label: 'Certification & Ecosystem', icon: Award },
      ],
    },
    {
      label: 'INSIGHTS',
      items: [
        {
          id: 'failures',
          label: 'Failure Analysis',
          icon: AlertTriangle,
          badge: failureCount > 0 ? failureCount : undefined,
          badgeType: 'danger',
        },
        { id: 'reliability', label: 'Reliability', icon: Activity },
        { id: 'regression', label: 'Regression', icon: GitCompare },
        { id: 'reports', label: 'Reports', icon: FileText },
      ],
    },
    {
      label: 'SYSTEM',
      items: [{ id: 'settings', label: 'Settings', icon: Settings }],
    },
  ];

  return (
    <aside className="w-64 flex-shrink-0 flex flex-col border-r border-[#202B40] bg-[#070A12] select-none h-screen sticky top-0">
      {/* Brand Header */}
      <div className="h-14 flex items-center px-4 border-b border-[#202B40]">
        <div className="flex items-center gap-2.5">
          {/* SSS Agent Logo: Subtle Cyan -> Violet Signature Gradient */}
          <div className="relative flex h-7 w-7 items-center justify-center rounded-lg p-[1px] bg-gradient-to-br from-[#00D4FF] via-[#6366F1] to-[#8B5CF6]">
            <div className="flex h-full w-full items-center justify-center rounded-[7px] bg-[#0C111C]">
              <ShieldCheck className="h-4 w-4 text-[#00D4FF]" />
            </div>
          </div>
          <div>
            <span className="text-xs font-bold tracking-tight text-[#F5F7FF]">SSS Agent</span>
            <span className="text-[10px] text-[#64748B] block -mt-0.5 font-mono">Reliability Engine</span>
          </div>
        </div>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-0.5">
            <div className="px-3 py-1 text-[10px] font-semibold text-[#64748B] tracking-wider uppercase">
              {group.label}
            </div>
            {group.items.map((item) => {
              const isActive = currentPage === item.id;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectPage(item.id)}
                  className={`group relative flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                    isActive
                      ? 'bg-[#151D30] text-[#F5F7FF] font-semibold'
                      : 'text-[#94A3B8] hover:bg-[#111827] hover:text-[#F5F7FF]'
                  }`}
                >
                  {/* Subtle Left-side Cyan Indicator */}
                  {isActive && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[#00D4FF]" />
                  )}

                  <div className="flex items-center gap-2.5 pl-0.5">
                    <Icon
                      className={`h-4 w-4 transition-colors ${
                        isActive ? 'text-[#00D4FF]' : 'text-[#64748B] group-hover:text-[#94A3B8]'
                      }`}
                    />
                    <span>{item.label}</span>
                  </div>

                  {item.badge !== undefined && (
                    <span
                      className={`rounded px-1.5 py-0.2 text-[10px] font-mono font-medium ${
                        item.badgeType === 'danger'
                          ? 'bg-[rgba(251,77,106,0.12)] text-[#FB4D6A] border border-[rgba(251,77,106,0.25)]'
                          : item.badgeType === 'warning'
                          ? 'bg-[rgba(251,191,36,0.12)] text-[#FBBF24] border border-[rgba(251,191,36,0.25)]'
                          : 'bg-[#111827] text-[#94A3B8] border border-[#202B40]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Footer Status */}
      <div className="border-t border-[#202B40] p-3 bg-[#070A12]">
        <div className="flex items-center justify-between text-[11px] text-[#64748B]">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
            <span className="font-medium text-[#94A3B8]">Sandbox: gVisor</span>
          </div>
          <span className="font-mono text-[10px] text-[#64748B]">Isolated</span>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
