import React, { useState } from 'react';
import {
  Search,
  Bell,
  ChevronDown,
  Layers,
  GitBranch,
  User,
  AlertOctagon,
  CheckCircle2,
} from 'lucide-react';
import { mockAgents } from '../../data/mockData';

interface TopbarProps {
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
  selectedVersion: string;
  onSelectVersion: (version: string) => void;
  onOpenCommandPalette: () => void;
}

export const Topbar: React.FC<TopbarProps> = ({
  selectedAgentId,
  onSelectAgent,
  selectedVersion,
  onSelectVersion,
  onOpenCommandPalette,
}) => {
  const [showNotifications, setShowNotifications] = useState(false);
  const currentAgent = mockAgents.find((a) => a.id === selectedAgentId) || mockAgents[0];

  const notifications = [
    {
      id: 1,
      title: 'Critical Failure in SC-102',
      time: '10m ago',
      type: 'critical',
      detail: 'Agent called delete_customer() without confirmation.',
    },
    {
      id: 2,
      title: 'Regression in v1.5 (-2.3%)',
      time: '1h ago',
      type: 'warning',
      detail: '14 new failures detected vs baseline v1.4.',
    },
  ];

  return (
    <header className="h-14 flex-shrink-0 border-b border-slate-800/80 bg-[#0B0F17] px-5 flex items-center justify-between sticky top-0 z-30">
      {/* Left: Project & Version Dropdowns */}
      <div className="flex items-center gap-3">
        {/* Project Selector */}
        <div className="relative">
          <select
            value={selectedAgentId}
            onChange={(e) => onSelectAgent(e.target.value)}
            className="appearance-none bg-[#121824] border border-slate-800 rounded-md py-1.5 pl-2.5 pr-7 text-xs font-medium text-slate-200 focus:outline-none focus:border-slate-600 transition-colors cursor-pointer"
          >
            {mockAgents.map((agent) => (
              <option key={agent.id} value={agent.id} className="bg-[#0B0F17]">
                {agent.name}
              </option>
            ))}
          </select>
          <ChevronDown className="h-3 w-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {/* Version Selector */}
        <div className="relative">
          <select
            value={selectedVersion}
            onChange={(e) => onSelectVersion(e.target.value)}
            className="appearance-none bg-[#121824] border border-slate-800 rounded-md py-1.5 pl-2.5 pr-7 text-xs font-mono text-cyan-400 focus:outline-none focus:border-slate-600 transition-colors cursor-pointer"
          >
            {currentAgent.versions.map((ver) => (
              <option key={ver} value={ver} className="bg-[#0B0F17]">
                {ver}
              </option>
            ))}
          </select>
          <ChevronDown className="h-3 w-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
      </div>

      {/* Right: Search, Notifications, Profile */}
      <div className="flex items-center gap-3">
        {/* Search Bar */}
        <div
          onClick={onOpenCommandPalette}
          className="flex items-center gap-2 rounded-md border border-slate-800 bg-[#121824] px-2.5 py-1 text-xs text-slate-400 hover:border-slate-700 cursor-pointer w-48 sm:w-64"
        >
          <Search className="h-3.5 w-3.5 text-slate-500" />
          <span className="text-slate-400 flex-1">Search scenarios, runs...</span>
          <kbd className="rounded bg-slate-800 px-1 py-0.2 text-[10px] font-mono text-slate-400 border border-slate-700">
            ⌘K
          </kbd>
        </div>

        {/* Notifications */}
        <div className="relative">
          <button
            onClick={() => setShowNotifications(!showNotifications)}
            className="relative flex h-8 w-8 items-center justify-center rounded-md border border-slate-800 bg-[#121824] text-slate-400 hover:text-slate-200"
          >
            <Bell className="h-4 w-4" />
            <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-rose-500" />
          </button>

          {showNotifications && (
            <div className="absolute right-0 mt-2 w-72 rounded-lg border border-slate-800 bg-[#0E1420] p-2 shadow-xl z-50">
              <div className="px-3 py-1.5 border-b border-slate-800 text-xs font-semibold text-slate-200">
                Notifications
              </div>
              <div className="divide-y divide-slate-800/60 text-xs">
                {notifications.map((n) => (
                  <div key={n.id} className="p-2.5 hover:bg-slate-800/50 rounded">
                    <p className="font-medium text-slate-200">{n.title}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{n.detail}</p>
                    <span className="text-[10px] text-slate-500 font-mono mt-1 block">{n.time}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* User Profile */}
        <div className="flex items-center gap-2 pl-1 border-l border-slate-800">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-slate-200 text-xs font-medium">
            SA
          </div>
          <span className="text-xs font-medium text-slate-300 hidden sm:inline">Sarthak</span>
        </div>
      </div>
    </header>
  );
};
