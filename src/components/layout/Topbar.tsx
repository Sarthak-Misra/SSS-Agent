import React, { useState, useEffect } from 'react';
import {
  Search,
  ChevronDown,
  Bot,
  LogOut,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { authService } from '../../api/authService';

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
  const [agents, setAgents] = useState<any[]>(() => {
    try {
      const cached = sessionStorage.getItem('sss_cached_imported_projects');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [activeId, setActiveId] = useState<string>(selectedAgentId || localStorage.getItem('sss_selected_agent') || '');

  // Current user from auth service
  const user = authService.getUser();
  const userName = user?.name || 'Engineer';
  const userInitial = userName.charAt(0).toUpperCase();
  const userRole = user?.role === 'admin' ? 'Admin' : 'Member';

  const refreshAgents = React.useCallback(async (targetId?: string) => {
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.agents)) {
          setAgents(data.agents);
          const effectiveTarget = targetId || activeId || selectedAgentId || localStorage.getItem('sss_selected_agent');
          if (data.agents.length > 0) {
            const found = data.agents.find((a: any) =>
              a.id === effectiveTarget ||
              a._id === effectiveTarget ||
              a.name === effectiveTarget ||
              (a.fullName && effectiveTarget && (a.fullName.toLowerCase() === effectiveTarget.toLowerCase() || effectiveTarget.toLowerCase().includes(a.name.toLowerCase())))
            );
            if (found) {
              setActiveId(found.id);
            } else if (!effectiveTarget) {
              setActiveId(data.agents[0].id);
              onSelectAgent(data.agents[0].id);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[Topbar] Failed to fetch agents:', err);
    }
  }, [activeId, selectedAgentId, onSelectAgent]);

  useEffect(() => {
    refreshAgents();

    const handleAgentsChanged = (e: any) => {
      const targetId = e?.detail?.agentId;
      if (targetId) {
        setActiveId(targetId);
        localStorage.setItem('sss_selected_agent', targetId);
      }
      refreshAgents(targetId);
    };

    window.addEventListener('sss_agents_changed', handleAgentsChanged);
    window.addEventListener('focus', () => refreshAgents());

    return () => {
      window.removeEventListener('sss_agents_changed', handleAgentsChanged);
      window.removeEventListener('focus', () => refreshAgents());
    };
  }, [refreshAgents]);

  useEffect(() => {
    if (selectedAgentId && selectedAgentId !== activeId) {
      setActiveId(selectedAgentId);
      localStorage.setItem('sss_selected_agent', selectedAgentId);
      refreshAgents(selectedAgentId);
    }
  }, [selectedAgentId]);

  const currentAgent = agents.find((a) =>
    a.id === activeId ||
    a._id === activeId ||
    a.name === activeId ||
    a.id === selectedAgentId ||
    a._id === selectedAgentId ||
    a.name === selectedAgentId ||
    (a.fullName && activeId && (a.fullName.toLowerCase() === activeId.toLowerCase() || activeId.toLowerCase().includes(a.name.toLowerCase()))) ||
    (a.fullName && selectedAgentId && (a.fullName.toLowerCase() === selectedAgentId.toLowerCase() || selectedAgentId.toLowerCase().includes(a.name.toLowerCase())))
  ) || agents[0] || null;

  return (
    <header className="h-14 flex-shrink-0 border-b border-[#202B40] bg-[#070A12] px-6 flex items-center justify-between sticky top-0 z-30">
      {/* Left: Global Evaluation Context (Agent & Version Selector) */}
      <div className="flex items-center gap-2.5">
        <div className="relative flex items-center">
          <div className="absolute left-2.5 pointer-events-none text-[#64748B]">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <select
            value={currentAgent?.id || activeId || selectedAgentId}
            onFocus={() => refreshAgents()}
            onChange={(e) => {
              const val = e.target.value;
              setActiveId(val);
              onSelectAgent(val);
              localStorage.setItem('sss_selected_agent', val);
              window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: val } }));
            }}
            className="appearance-none bg-[#0C111C] hover:bg-[#111827] border border-[#202B40] rounded-lg py-1.5 pl-8 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF] focus:ring-1 focus:ring-[rgba(0,212,255,0.15)] transition-all cursor-pointer"
          >
            {agents.length === 0 ? (
              <option value="">No agent selected</option>
            ) : (
              agents.map((agent) => (
                <option key={agent.id} value={agent.id} className="bg-[#0C111C] text-[#F5F7FF]">
                  {agent.name}
                </option>
              ))
            )}
          </select>
          <ChevronDown className="h-3 w-3 text-[#64748B] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {/* Version Selector (if versions exist) */}
        {currentAgent && currentAgent.versions && currentAgent.versions.length > 0 && (
          <div className="relative">
            <select
              value={selectedVersion}
              onChange={(e) => onSelectVersion(e.target.value)}
              className="appearance-none bg-[#0C111C] hover:bg-[#111827] border border-[#202B40] rounded-lg py-1.5 pl-2.5 pr-6 text-xs font-mono text-[#00D4FF] focus:outline-none focus:border-[#00D4FF] focus:ring-1 focus:ring-[rgba(0,212,255,0.15)] transition-all cursor-pointer"
            >
              {currentAgent.versions.map((ver: string) => (
                <option key={ver} value={ver} className="bg-[#0C111C] text-[#F5F7FF]">
                  {ver}
                </option>
              ))}
            </select>
            <ChevronDown className="h-3 w-3 text-[#64748B] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        )}
      </div>

      {/* Right: Quick Search, User Info & Logout */}
      <div className="flex items-center gap-3">
        {/* Quick Search Palette Trigger */}
        <div
          onClick={onOpenCommandPalette}
          className="relative hidden sm:flex items-center w-48 md:w-56 bg-[#0C111C] hover:bg-[#111827] border border-[#202B40] rounded-lg px-2.5 py-1.5 cursor-pointer transition-all"
        >
          <Search className="h-3.5 w-3.5 text-[#64748B] mr-2" />
          <span className="text-xs text-[#64748B]">Search actions...</span>
          <kbd className="ml-auto text-[10px] font-mono text-[#64748B] bg-[#111827] px-1.5 py-0.5 rounded border border-[#202B40]">
            Ctrl+K
          </kbd>
        </div>

        {/* User Profile */}
        <div className="flex items-center gap-3 pl-3 border-l border-[#202B40]">
          <div className="flex items-center gap-2">
            <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-[#111827] to-[#151D30] border border-[#202B40] flex items-center justify-center text-[#F5F7FF] font-semibold text-xs">
              {userInitial}
            </div>
            <div className="hidden md:block text-left text-xs leading-tight">
              <div className="font-semibold text-[#F5F7FF] truncate max-w-[120px]">{userName}</div>
              <div className="text-[10px] text-[#64748B]">{userRole}</div>
            </div>
          </div>
          <button
            onClick={() => {
              localStorage.removeItem('sss_auth_token');
              localStorage.removeItem('sss_auth_user');
              window.location.href = '/login';
            }}
            className="text-xs text-[#64748B] hover:text-[#FB4D6A] transition-colors p-1"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
};

export default Topbar;
