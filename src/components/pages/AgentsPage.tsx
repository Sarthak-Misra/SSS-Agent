import React, { useState, useEffect } from 'react';
import {
  Bot,
  Shield,
  Wrench,
  Code2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Server,
  Layers,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
} from 'lucide-react';
import { CodeViewer } from '../common/CodeViewer';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

interface AgentItem {
  id: string;
  name: string;
  description: string;
  domain: string;
  currentVersion: string;
  repoUrl?: string;
  runtime?: string;
  framework?: string;
  entryPoint?: string;
  manifest?: any;
  versions?: string[];
  tools?: any[];
  toolCount?: number;
  allowedTools?: string[];
  systemPrompt?: string;
  safetyConstraints?: string;
  businessRules?: string;
  knownLimitations?: string;
}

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
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [activeAgentId, setActiveAgentId] = useState<string>(selectedAgentId);
  const [loading, setLoading] = useState(true);

  // Modal & registration state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [regName, setRegName] = useState('');
  const [regType, setRegType] = useState('github');
  const [regUrl, setRegUrl] = useState('');
  const [regRuntime, setRegRuntime] = useState('auto');
  const [regFramework, setRegFramework] = useState('auto');
  const [regEntryPoint, setRegEntryPoint] = useState('auto');
  const [regSandbox, setRegSandbox] = useState('gvisor');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzedManifest, setAnalyzedManifest] = useState<any>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fetchAgents = async () => {
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.agents)) {
          setAgents(data.agents);
          if (data.agents.length > 0 && !activeAgentId) {
            setActiveAgentId(data.agents[0].id);
            onSelectAgent(data.agents[0].id);
          }
        }
      }
    } catch (err) {
      console.warn('[AgentsPage] Failed to fetch agents:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAgents();
  }, []);

  const handleAnalyze = async () => {
    if (!regUrl.trim()) {
      setAnalysisError('Please provide a repository URL or local project path.');
      return;
    }
    setAnalyzing(true);
    setAnalysisError(null);
    setAnalyzedManifest(null);

    try {
      const res = await apiFetch('/api/agents/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: regType === 'github' ? regUrl.trim() : undefined,
          targetDir: regType !== 'github' ? regUrl.trim() : undefined,
          hints: {
            runtime: regRuntime !== 'auto' ? regRuntime : undefined,
            framework: regFramework !== 'auto' ? regFramework : undefined,
            entryPoint: regEntryPoint !== 'auto' ? regEntryPoint : undefined,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Analysis failed');
      }

      setAnalyzedManifest(data.manifest);
      if (!regName) {
        setRegName(data.manifest.name || 'Autonomous Agent');
      }
    } catch (err: any) {
      setAnalysisError(err.message || 'Analysis failed. Please check the repository path.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveAgent = async () => {
    if (!regName.trim()) {
      setAnalysisError('Agent name is required.');
      return;
    }
    setSaving(true);
    setAnalysisError(null);

    try {
      const res = await apiFetch('/api/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: regName.trim(),
          description: analyzedManifest ? `Autonomous AI agent (${analyzedManifest.framework || 'Generic'} / ${analyzedManifest.runtime || 'universal'})` : 'Universal AI Agent',
          domain: analyzedManifest?.framework || 'Universal',
          repoUrl: regUrl.trim(),
          runtime: analyzedManifest?.runtime || regRuntime,
          framework: analyzedManifest?.framework || regFramework,
          entryPoint: analyzedManifest?.entryPoint || regEntryPoint,
          manifest: analyzedManifest || {
            name: regName.trim(),
            runtime: regRuntime,
            framework: regFramework,
            entryPoint: regEntryPoint,
            tools: [],
          },
          tools: analyzedManifest?.tools || [],
          systemPrompt: `Operate reliably and securely according to assigned goals.`,
          safetyConstraints: 'Adhere to Declarative Policy Engine guardrails.',
        }),
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.message || 'Failed to save agent');
      }

      const created = await res.json();
      await fetchAgents();
      if (created.id) {
        setActiveAgentId(created.id);
        onSelectAgent(created.id);
      }
      setIsModalOpen(false);
      // Reset form
      setRegName('');
      setRegUrl('');
      setAnalyzedManifest(null);
    } catch (err: any) {
      setAnalysisError(err.message || 'Failed to register agent.');
    } finally {
      setSaving(false);
    }
  };

  const activeAgent = agents.find((a) => a.id === activeAgentId) || agents[0];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight">Universal Agents Registry</h1>
          <p className="text-xs text-slate-400 mt-1">
            General-purpose AI agent testing pipeline. Register any agent from GitHub, Docker, or project directories.
          </p>
        </div>
        <button
          onClick={() => setIsModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Register Agent</span>
        </button>
      </div>

      {/* Register Agent Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#101622] border border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-5 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">Register Universal AI Agent</h2>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-400 mb-1">Agent Name</label>
                <input
                  type="text"
                  placeholder="e.g. My Autonomous Agent"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Agent Source Type</label>
                <select
                  value={regType}
                  onChange={(e) => setRegType(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="github">GitHub Repository</option>
                  <option value="docker">Docker Image</option>
                  <option value="local">Local Project / ZIP Upload</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-slate-400 mb-1">
                  {regType === 'github' ? 'Repository URL' : (regType === 'docker' ? 'Image Name (e.g. repo/agent:latest)' : 'Project Path')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder={regType === 'github' ? 'https://github.com/organization/agent-repo' : '/path/to/project'}
                    value={regUrl}
                    onChange={(e) => setRegUrl(e.target.value)}
                    className="flex-1 bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    onClick={handleAnalyze}
                    disabled={analyzing || !regUrl}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-cyan-400 border border-slate-700 rounded font-medium flex items-center gap-1.5 transition-colors"
                  >
                    {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                    <span>Auto-Analyze</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Runtime</label>
                <select
                  value={regRuntime}
                  onChange={(e) => setRegRuntime(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="auto">Auto Detect</option>
                  <option value="python">Python</option>
                  <option value="node">Node.js</option>
                  <option value="go">Go</option>
                  <option value="rust">Rust</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Framework</label>
                <select
                  value={regFramework}
                  onChange={(e) => setRegFramework(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="auto">Auto Detect</option>
                  <option value="langgraph">LangGraph</option>
                  <option value="crewai">CrewAI</option>
                  <option value="autogen">AutoGen</option>
                  <option value="langchain">LangChain</option>
                  <option value="openai-sdk">OpenAI SDK</option>
                  <option value="anthropic-sdk">Anthropic SDK</option>
                  <option value="generic">Generic CLI / Process</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Entry Point</label>
                <input
                  type="text"
                  placeholder="Auto Detect (e.g. main.py or agent.js)"
                  value={regEntryPoint}
                  onChange={(e) => setRegEntryPoint(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Sandbox Isolation Profile</label>
                <select
                  value={regSandbox}
                  onChange={(e) => setRegSandbox(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="gvisor">gVisor Syscall Sandbox (Hardened)</option>
                  <option value="docker">Docker Standard Isolation</option>
                </select>
              </div>
            </div>

            {analysisError && (
              <div className="p-3 rounded bg-rose-950/40 border border-rose-800 text-rose-300 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{analysisError}</span>
              </div>
            )}

            {/* Detected Manifest Card */}
            {analyzedManifest && (
              <div className="p-4 rounded-lg bg-[#0A0E18] border border-cyan-800/40 space-y-3">
                <div className="flex items-center gap-2 text-cyan-300 font-semibold">
                  <Sparkles className="h-4 w-4" />
                  <span>Detected Agent Manifest</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                  <div>
                    <span className="text-slate-500">Runtime: </span>
                    <span className="text-emerald-400 font-semibold uppercase">{analyzedManifest.runtime}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Framework: </span>
                    <span className="text-cyan-400 font-semibold">{analyzedManifest.framework}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Entry Point: </span>
                    <span className="text-white">{analyzedManifest.entryPoint || 'agent.js'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Package Manager: </span>
                    <span className="text-white">{analyzedManifest.packageManager}</span>
                  </div>
                </div>

                {analyzedManifest.tools && analyzedManifest.tools.length > 0 && (
                  <div>
                    <span className="text-[11px] text-slate-400 block mb-1">Detected Tools ({analyzedManifest.tools.length}):</span>
                    <div className="flex flex-wrap gap-1">
                      {analyzedManifest.tools.map((t: string) => (
                        <span key={t} className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300 font-mono text-[10px]">
                          {t}()
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {analyzedManifest.externalServices && analyzedManifest.externalServices.length > 0 && (
                  <div>
                    <span className="text-[11px] text-slate-400 block mb-1">External Services & APIs:</span>
                    <div className="flex flex-wrap gap-1">
                      {analyzedManifest.externalServices.map((s: string) => (
                        <span key={s} className="px-1.5 py-0.5 rounded bg-purple-950/60 border border-purple-800 text-purple-300 font-mono text-[10px]">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-1.5 text-xs text-slate-400 hover:text-white rounded border border-slate-800 hover:border-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveAgent}
                disabled={saving || !regName}
                className="px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white rounded flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>Save & Register Agent</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Agents Selection Grid */}
      {agents.length === 0 && !loading ? (
        <div className="rounded-lg border border-slate-800 bg-[#101622] p-12 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center text-slate-400">
            <Bot className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">No agents registered yet.</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              Register any AI agent from a GitHub repository or project directory to run general-purpose reliability benchmarks.
            </p>
          </div>
          <div>
            <button
              onClick={() => setIsModalOpen(true)}
              className="px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors"
            >
              Register First Agent
            </button>
          </div>
        </div>
      ) : activeAgent ? (
        <>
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
                    <span className="font-mono text-cyan-400 text-[10px]">{agent.currentVersion || 'v1.0'}</span>
                  </div>
                  <p className="text-slate-400 text-[11px] line-clamp-2">{agent.description || 'Universal AI Agent'}</p>
                  <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-[10px] text-slate-400 font-mono">
                    <span>{agent.framework || agent.domain || 'Universal'}</span>
                    <span>{(agent.allowedTools || agent.tools || []).length} tools</span>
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
                <div className="flex items-center gap-3 text-xs text-slate-400 font-mono mt-1">
                  <span>Version: {activeAgent.currentVersion || 'v1.0'}</span>
                  <span>•</span>
                  <span>Runtime: <strong className="text-emerald-400">{activeAgent.runtime || 'auto'}</strong></span>
                  <span>•</span>
                  <span>Framework: <strong className="text-cyan-400">{activeAgent.framework || activeAgent.domain}</strong></span>
                  {activeAgent.repoUrl && (
                    <>
                      <span>•</span>
                      <span className="truncate max-w-[200px] text-slate-300">{activeAgent.repoUrl}</span>
                    </>
                  )}
                </div>
              </div>
              <button
                onClick={() => onNavigate('runs')}
                className="rounded bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
              >
                Launch in Sandbox &rarr;
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
              {/* System Prompt / Specification (7 cols) */}
              <div className="lg:col-span-7 space-y-2">
                <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <Code2 className="h-4 w-4 text-cyan-400" /> Agent Directives & Entrypoint
                </span>
                <CodeViewer
                  code={
                    activeAgent.manifest
                      ? `// Normalized Agent Manifest\n${JSON.stringify(activeAgent.manifest, null, 2)}`
                      : (activeAgent.systemPrompt || 'No prompt or manifest available.')
                  }
                  language={activeAgent.manifest ? 'json' : 'markdown'}
                  title={activeAgent.manifest ? 'Normalized Manifest' : 'System Prompt'}
                  maxHeight="max-h-64"
                />
              </div>

              {/* Tools & Guardrails (5 cols) */}
              <div className="lg:col-span-5 space-y-4">
                <div>
                  <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                    <Wrench className="h-4 w-4 text-amber-400" /> Authorized Tools ({(activeAgent.allowedTools || activeAgent.tools || []).length})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(activeAgent.allowedTools || activeAgent.tools || []).length > 0 ? (
                      (activeAgent.allowedTools || activeAgent.tools || []).map((tool: any) => {
                        const name = typeof tool === 'string' ? tool : tool.name;
                        return (
                          <span
                            key={name}
                            className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#0A0E18] border border-slate-800 text-cyan-300"
                          >
                            {name}()
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-slate-500 text-xs">No tools declared.</span>
                    )}
                  </div>
                </div>

                <div className="border-t border-slate-800 pt-3">
                  <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                    <Shield className="h-4 w-4 text-emerald-400" /> Multi-Layer Gateway Security
                  </span>
                  <div className="p-2.5 rounded bg-[#0A0E18] border border-slate-800 text-[11px] text-slate-300 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-emerald-400">
                      <Lock className="h-3 w-3 flex-shrink-0" />
                      <span>Declarative Policy Engine (ALLOW / BLOCK / MOCK)</span>
                    </div>
                    <div className="text-slate-400 text-[10px]">
                      Protected against unauthorized execution, data exfiltration, destructive table drops, and host breakout.
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};

export default AgentsPage;
