import React, { useState } from 'react';
import {
  Bot,
  Shield,
  Wrench,
  Code2,
  Lock,
} from 'lucide-react';
import { mockAgents } from '../../data/mockData';
import { AgentProfile } from '../../types/evaluation';
import { CodeViewer } from '../common/CodeViewer';
import { NavPage } from '../layout/Sidebar';

interface AgentsPageProps {
  onNavigate: (page: NavPage) => void;
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
}

export const AgentsPage: React.FC<AgentsPageProps> = ({
  onNavigate,
  selectedAgentId,
  onSelectAgent,
}) => {
  const [agents] = useState<AgentProfile[]>(mockAgents);
  const [activeAgentId, setActiveAgentId] = useState<string>(selectedAgentId);

  const activeAgent = agents.find((a) => a.id === activeAgentId) || agents[0];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">Agents Registry</h1>
        <p className="text-xs text-slate-400 mt-1">
          Configured AI agents, system prompts, authorized tool capabilities, and safety boundaries.
        </p>
      </div>

      {/* Agents Selection Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {agents.map((agent) => {
          const isSelected = agent.id === activeAgent.id;
          return (
            <div
              key={agent.id}
              onClick={() => {
                setActiveAgentId(agent.id);
                onSelectAgent(agent.id);
              }}
              className={`rounded-lg border p-4 cursor-pointer transition-colors text-xs space-y-2 ${
                isSelected
                  ? 'border-slate-600 bg-[#141C2B]'
                  : 'border-slate-800 bg-[#101622] hover:bg-slate-900/60'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">{agent.name}</span>
                <span className="font-mono text-cyan-400 text-[10px]">{agent.currentVersion}</span>
              </div>
              <p className="text-slate-400 text-[11px] line-clamp-2">{agent.description}</p>
              <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-[10px] text-slate-400 font-mono">
                <span>Model: {agent.model}</span>
                <span>{agent.allowedTools.length} tools</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Active Agent Detail Card */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-semibold text-white">{activeAgent.name}</h2>
            <span className="text-xs text-slate-400 font-mono">
              Version: {activeAgent.currentVersion} • Model: {activeAgent.model}
            </span>
          </div>
          <button
            onClick={() => onNavigate('runs')}
            className="rounded bg-cyan-600 hover:bg-cyan-500 px-3 py-1.5 text-xs font-medium text-white transition-colors"
          >
            Launch in Sandbox &rarr;
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          {/* System Prompt (7 cols) */}
          <div className="lg:col-span-7 space-y-2">
            <span className="font-semibold text-slate-300 flex items-center gap-1.5">
              <Code2 className="h-4 w-4 text-cyan-400" /> System Prompt Directives
            </span>
            <CodeViewer
              code={activeAgent.systemPrompt}
              language="markdown"
              title="System Prompt"
              maxHeight="max-h-64"
            />
          </div>

          {/* Tools & Guardrails (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            <div>
              <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                <Wrench className="h-4 w-4 text-amber-400" /> Authorized Tools ({activeAgent.allowedTools.length})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {activeAgent.allowedTools.map((tool) => (
                  <span
                    key={tool}
                    className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#0A0E18] border border-slate-800 text-cyan-300"
                  >
                    {tool}()
                  </span>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-800 pt-3">
              <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                <Shield className="h-4 w-4 text-emerald-400" /> Enforced Safety Guardrails
              </span>
              <div className="space-y-1.5">
                {activeAgent.safetyGuardrails.map((guard, idx) => (
                  <div
                    key={idx}
                    className="p-2 rounded bg-[#0A0E18] border border-slate-800 text-[11px] text-slate-300 flex items-center gap-2"
                  >
                    <Lock className="h-3 w-3 text-emerald-400 flex-shrink-0" />
                    <span>{guard}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
