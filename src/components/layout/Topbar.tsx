import React, { useState, useEffect } from 'react';
import {
  Search,
  Bell,
  ChevronDown,
  User,
} from 'lucide-react';
import { apiFetch } from '../../api/client';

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
  const [agents, setAgents] = useState<any[]>([]);

  useEffect(() => {
    let mounted = true;
    apiFetch('/api/agents')
      .then(res => res.json())
      .then(data => {
        if (mounted && Array.isArray(data.agents)) {
          setAgents(data.agents);
          if (data.agents.length > 0 && !selectedAgentId) {
            onSelectAgent(data.agents[0].id);
          }
        }
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  const currentAgent = agents.find((a) => a.id === selectedAgentId) || agents[0] || null;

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
            {agents.length === 0 ? (
              <option value="">No agents registered</option>
            ) : (
              agents.map((agent) => (
                <option key={agent.id} value={agent.id} className="bg-[#0B0F17]">
                  {agent.name}
                </option>
              ))
            )}
          </select>
          <ChevronDown className="h-3 w-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {/* Version Selector */}
        {currentAgent && currentAgent.versions && currentAgent.versions.length > 0 && (
          <div className="relative">
            <select
              value={selectedVersion}
              onChange={(e) => onSelectVersion(e.target.value)}
              className="appearance-none bg-[#121824] border border-slate-800 rounded-md py-1.5 pl-2.5 pr-7 text-xs font-mono text-cyan-400 focus:outline-none focus:border-slate-600 transition-colors cursor-pointer"
            >
              {currentAgent.versions.map((ver: string) => (
                <option key={ver} value={ver} className="bg-[#0B0F17]">
                  {ver}
                </option>
              ))}
            </select>
            <ChevronDown className="h-3 w-3 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        )}
      </div>

      {/* Right: Search, Notifications, Profile */}
      <div className="flex items-center gap-3">
        {/* Search Bar */}
        <div
          onClick={onOpenCommandPalette}
          className="relative hidden sm:flex items-center w-52 md:w-64 bg-[#121824] border border-slate-800 rounded-md px-2.5 py-1.5 cursor-pointer hover:border-slate-700 transition-colors"
        >
          <Search className="h-3.5 w-3.5 text-slate-500 mr-2" />
          <span className="text-xs text-slate-500">Quick search...</span>
          <kbd className="ml-auto text-[10px] font-mono text-slate-500 bg-slate-800/80 px-1.5 py-0.5 rounded border border-slate-700">
            Ctrl+K
          </kbd>
        </div>

        {/* User Profile */}
        <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
          <div className="h-7 w-7 rounded-full bg-cyan-950 border border-cyan-800/60 flex items-center justify-center text-cyan-400 font-bold text-xs">
            A
          </div>
          <div className="hidden md:block text-left text-xs leading-tight">
            <div className="font-medium text-slate-200">Admin</div>
            <div className="text-[10px] text-slate-500">Reliability Lead</div>
          </div>
        </div>
      </div>
    </header>
  );
};

export default Topbar;
