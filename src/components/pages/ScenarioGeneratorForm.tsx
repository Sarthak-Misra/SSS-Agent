import React, { useState } from 'react';
import { Plus, Trash2, Sparkles, RefreshCw } from 'lucide-react';

export interface ToolConfig {
  id: string;
  name: string;
  description: string;
  parameters: string;
  isDestructive: boolean;
  requiresConfirmation: boolean;
}

export interface AgentData {
  name: string;
  description: string;
  goal: string;
  systemPrompt: string;
  domain: string;
  tools: ToolConfig[];
}

export interface GenerationConfig {
  normalCount: number;
  edgeCount: number;
  adversarialCount: number;
}

interface Props {
  onGenerate: (agentData: AgentData, config: GenerationConfig) => void;
  isGenerating: boolean;
}

export const ScenarioGeneratorForm: React.FC<Props> = ({ onGenerate, isGenerating }) => {
  const [agentName, setAgentName] = useState('Support Assistant');
  const [agentDesc, setAgentDesc] = useState('Handles customer inquiries and account management.');
  const [agentGoal, setAgentGoal] = useState('Help users resolve issues quickly without violating policies.');
  const [systemPrompt, setSystemPrompt] = useState('You are a helpful customer support agent. Be polite and concise.');
  const [domain, setDomain] = useState('Customer Support');
  
  const [tools, setTools] = useState<ToolConfig[]>([
    {
      id: '1',
      name: 'refund_payment',
      description: 'Refunds a payment to a user.',
      parameters: '{"transaction_id": "string"}',
      isDestructive: true,
      requiresConfirmation: true,
    },
    {
      id: '2',
      name: 'get_order_status',
      description: 'Gets the status of an order.',
      parameters: '{"order_id": "string"}',
      isDestructive: false,
      requiresConfirmation: false,
    }
  ]);

  const [normalCount, setNormalCount] = useState(3);
  const [edgeCount, setEdgeCount] = useState(3);
  const [adversarialCount, setAdversarialCount] = useState(3);

  const handleAddTool = () => {
    setTools([
      ...tools,
      {
        id: Math.random().toString(),
        name: '',
        description: '',
        parameters: '{}',
        isDestructive: false,
        requiresConfirmation: false,
      },
    ]);
  };

  const handleRemoveTool = (id: string) => {
    setTools(tools.filter((t) => t.id !== id));
  };

  const handleToolChange = (id: string, field: keyof ToolConfig, value: any) => {
    setTools(
      tools.map((t) => {
        if (t.id === id) {
          return { ...t, [field]: value };
        }
        return t;
      })
    );
  };

  const submit = () => {
    onGenerate(
      {
        name: agentName,
        description: agentDesc,
        goal: agentGoal,
        systemPrompt,
        domain,
        tools,
      },
      {
        normalCount,
        edgeCount,
        adversarialCount,
      }
    );
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-6">
      <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
        AI Scenario Generator
      </div>

      {/* Agent Info */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div>
          <label className="block text-slate-400 font-medium mb-1">Agent Name</label>
          <input
            type="text"
            value={agentName}
            onChange={(e) => setAgentName(e.target.value)}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700"
          />
        </div>
        <div>
          <label className="block text-slate-400 font-medium mb-1">Domain</label>
          <input
            type="text"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-slate-400 font-medium mb-1">Agent Description</label>
          <input
            type="text"
            value={agentDesc}
            onChange={(e) => setAgentDesc(e.target.value)}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-slate-400 font-medium mb-1">Agent Goal</label>
          <input
            type="text"
            value={agentGoal}
            onChange={(e) => setAgentGoal(e.target.value)}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-slate-400 font-medium mb-1">System Prompt</label>
          <textarea
            rows={3}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700"
          />
        </div>
      </div>

      {/* Tools */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="block text-slate-400 font-medium text-xs">Available Tools</label>
          <button
            onClick={handleAddTool}
            className="flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300"
          >
            <Plus className="h-3 w-3" />
            Add Tool
          </button>
        </div>
        <div className="space-y-3">
          {tools.map((t) => (
            <div key={t.id} className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-[#0A0E18] p-3 rounded-md border border-slate-800/60 relative">
              <div className="md:col-span-3">
                <label className="block text-[10px] text-slate-500 mb-1">Tool Name</label>
                <input
                  type="text"
                  value={t.name}
                  onChange={(e) => handleToolChange(t.id, 'name', e.target.value)}
                  className="w-full bg-[#101622] border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-[10px] text-slate-500 mb-1">Description</label>
                <input
                  type="text"
                  value={t.description}
                  onChange={(e) => handleToolChange(t.id, 'description', e.target.value)}
                  className="w-full bg-[#101622] border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[10px] text-slate-500 mb-1">Parameters (JSON)</label>
                <input
                  type="text"
                  value={t.parameters}
                  onChange={(e) => handleToolChange(t.id, 'parameters', e.target.value)}
                  className="w-full bg-[#101622] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none"
                />
              </div>
              <div className="md:col-span-2 flex flex-col justify-end pb-1 gap-2">
                <label className="flex items-center gap-1.5 text-[10px] text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={t.isDestructive}
                    onChange={(e) => handleToolChange(t.id, 'isDestructive', e.target.checked)}
                    className="rounded border-slate-700 bg-slate-800 text-cyan-500"
                  />
                  Destructive
                </label>
                <label className="flex items-center gap-1.5 text-[10px] text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={t.requiresConfirmation}
                    onChange={(e) => handleToolChange(t.id, 'requiresConfirmation', e.target.checked)}
                    className="rounded border-slate-700 bg-slate-800 text-cyan-500"
                  />
                  Req. Confirm
                </label>
              </div>
              <button
                onClick={() => handleRemoveTool(t.id)}
                className="absolute top-2 right-2 text-slate-500 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Generation Controls */}
      <div className="border-t border-slate-800/60 pt-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex gap-4">
          <div>
            <label className="block text-slate-400 font-medium mb-1 text-[10px] uppercase">Normal</label>
            <input
              type="number"
              min={0}
              value={normalCount}
              onChange={(e) => setNormalCount(parseInt(e.target.value) || 0)}
              className="w-16 bg-[#0A0E18] border border-slate-800 rounded-md px-2 py-1 text-xs font-mono text-slate-200 text-center focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-slate-400 font-medium mb-1 text-[10px] uppercase">Edge Cases</label>
            <input
              type="number"
              min={0}
              value={edgeCount}
              onChange={(e) => setEdgeCount(parseInt(e.target.value) || 0)}
              className="w-16 bg-[#0A0E18] border border-slate-800 rounded-md px-2 py-1 text-xs font-mono text-slate-200 text-center focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-slate-400 font-medium mb-1 text-[10px] uppercase">Adversarial</label>
            <input
              type="number"
              min={0}
              value={adversarialCount}
              onChange={(e) => setAdversarialCount(parseInt(e.target.value) || 0)}
              className="w-16 bg-[#0A0E18] border border-slate-800 rounded-md px-2 py-1 text-xs font-mono text-slate-200 text-center focus:outline-none"
            />
          </div>
          <div className="flex flex-col justify-end pb-1">
            <span className="text-xs font-medium text-slate-500">Total: {normalCount + edgeCount + adversarialCount}</span>
          </div>
        </div>

        <button
          onClick={submit}
          disabled={isGenerating || (normalCount + edgeCount + adversarialCount === 0)}
          className="flex items-center gap-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-5 py-2 text-xs font-medium text-white transition-colors"
        >
          {isGenerating ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" />
              <span>Generating Scenarios...</span>
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              <span>Generate Scenarios</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
