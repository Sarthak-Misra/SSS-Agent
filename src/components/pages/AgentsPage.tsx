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
  GitBranch,
  Terminal,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Play,
  Layers,
  FileCode,
  Globe,
  ExternalLink,
  Cpu,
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
  branch?: string;
  workspaceId?: string;
  workspaceDir?: string;
  source?: string;
  status?: string;
  runtime?: string;
  framework?: string;
  entryPoint?: string;
  buildCommand?: string;
  startCommand?: string;
  manifest?: any;
  versions?: string[];
  tools?: any[];
  toolCount?: number;
  allowedTools?: string[];
  systemPrompt?: string;
  safetyConstraints?: string;
  businessRules?: string;
  knownLimitations?: string;
  onboardingLogs?: string[];
  isTrustedFixture?: boolean;
  missingVariables?: string[];
  envRequirements?: Array<{
    name: string;
    required: boolean;
    optional: boolean;
    secret: boolean;
    defaultable: boolean;
    defaultValue: string | null;
    sources: string[];
  }>;
}

interface AgentsPageProps {
  onNavigate: (page: NavPage) => void;
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
}

const ONBOARDING_STEPS = [
  { key: 'REGISTERED', label: 'Registered' },
  { key: 'CLONING', label: 'Cloning' },
  { key: 'CLONED', label: 'Cloned' },
  { key: 'ANALYZING', label: 'Analyzing' },
  { key: 'ANALYZED', label: 'Analyzed' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'READY', label: 'Ready' },
];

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
  const [modalMode, setModalMode] = useState<'github' | 'manual'>('github');
  
  // GitHub onboarding state
  const [gitRepoUrl, setGitRepoUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('');
  const [onboardingStatus, setOnboardingStatus] = useState<string>('IDLE');
  const [onboardingLogs, setOnboardingLogs] = useState<string[]>([]);
  const [onboardedResult, setOnboardedResult] = useState<any>(null);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [isOnboarding, setIsOnboarding] = useState(false);

  // Manual registration state
  const [regName, setRegName] = useState('');
  const [regRuntime, setRegRuntime] = useState('auto');
  const [regFramework, setRegFramework] = useState('auto');
  const [regEntryPoint, setRegEntryPoint] = useState('auto');
  const [savingManual, setSavingManual] = useState(false);

  // Active agent detail tab
  const [activeTab, setActiveTab] = useState<'manifest' | 'logs' | 'tools'>('manifest');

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

  const handleStartGitHubOnboarding = async () => {
    const url = gitRepoUrl.trim();
    if (!url) {
      setOnboardingError('Please provide a valid public GitHub repository URL.');
      return;
    }

    setIsOnboarding(true);
    setOnboardingError(null);
    setOnboardedResult(null);
    setOnboardingStatus('REGISTERED');
    setOnboardingLogs([
      `[Platform] Initiating onboarding for repository: ${url}`,
      `[Platform] Branch: ${gitBranch.trim() || 'default (HEAD)'}`,
    ]);

    try {
      setOnboardingStatus('CLONING');
      setOnboardingLogs((prev) => [...prev, `[GitHub] Cloning repository into isolated sandbox workspace...`]);

      const res = await apiFetch('/api/agents/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: url,
          branch: gitBranch.trim() || undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setOnboardingStatus('FAILED');
        const errMsg = data.message || data.error || 'Repository onboarding failed';
        setOnboardingError(errMsg);
        if (Array.isArray(data.onboardingLogs) && data.onboardingLogs.length > 0) {
          setOnboardingLogs(data.onboardingLogs);
        } else {
          setOnboardingLogs((prev) => [...prev, `[Platform] Error: ${errMsg}`]);
        }
        return;
      }

      setOnboardingStatus('READY');
      setOnboardedResult(data);
      if (Array.isArray(data.onboardingLogs)) {
        setOnboardingLogs(data.onboardingLogs);
      } else {
        setOnboardingLogs((prev) => [...prev, `[Platform] Agent ready for scenario execution!`]);
      }

      // Refresh agent list
      await fetchAgents();
      if (data.agentId) {
        setActiveAgentId(data.agentId);
        onSelectAgent(data.agentId);
      }
    } catch (err: any) {
      setOnboardingStatus('FAILED');
      setOnboardingError(err.message || 'Network error during GitHub onboarding.');
      setOnboardingLogs((prev) => [...prev, `[Platform] Unexpected error: ${err.message}`]);
    } finally {
      setIsOnboarding(false);
    }
  };

  const handleSaveManualAgent = async () => {
    if (!regName.trim()) {
      setOnboardingError('Agent name is required.');
      return;
    }
    setSavingManual(true);
    setOnboardingError(null);

    try {
      const res = await apiFetch('/api/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: regName.trim(),
          description: `Autonomous AI agent (${regFramework} / ${regRuntime})`,
          domain: regFramework,
          runtime: regRuntime,
          framework: regFramework,
          entryPoint: regEntryPoint,
          manifest: {
            name: regName.trim(),
            runtime: regRuntime,
            framework: regFramework,
            entryPoint: regEntryPoint,
            tools: [],
          },
          tools: [],
          systemPrompt: `Operate reliably and securely according to assigned goals.`,
          safetyConstraints: 'Adhere to Declarative Policy Engine guardrails.',
        }),
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.message || 'Failed to register agent');
      }

      const created = await res.json();
      await fetchAgents();
      if (created.id) {
        setActiveAgentId(created.id);
        onSelectAgent(created.id);
      }
      setIsModalOpen(false);
      setRegName('');
    } catch (err: any) {
      setOnboardingError(err.message || 'Failed to register agent.');
    } finally {
      setSavingManual(false);
    }
  };

  const activeAgent = agents.find((a) => a.id === activeAgentId) || agents[0];

  // Environment Configuration State
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envInputs, setEnvInputs] = useState<Record<string, string>>({});
  const [savingEnv, setSavingEnv] = useState(false);
  const [envSaveError, setEnvSaveError] = useState<string | null>(null);

  const handleOpenEnvModal = (agent: AgentItem) => {
    const initial: Record<string, string> = {};
    const missing = agent.missingVariables || agent.manifest?.missingVariables || [];
    for (const v of missing) {
      initial[v] = '';
    }
    const envReqs = agent.envRequirements || agent.manifest?.envRequirements || [];
    for (const r of envReqs) {
      if (initial[r.name] === undefined) {
        initial[r.name] = '';
      }
    }
    setEnvInputs(initial);
    setEnvSaveError(null);
    setEnvModalOpen(true);
  };

  const handleSaveEnvironment = async () => {
    if (!activeAgent) return;
    setSavingEnv(true);
    setEnvSaveError(null);
    try {
      const res = await apiFetch(`/api/agents/${activeAgent.id}/environment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ environment: envInputs }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to update environment');
      }
      setAgents((prev) =>
        prev.map((a) =>
          a.id === activeAgent.id
            ? { ...a, status: data.status, missingVariables: data.missingVariables }
            : a
        )
      );
      setEnvModalOpen(false);
    } catch (err: any) {
      setEnvSaveError(err.message || 'Failed to save environment variables');
    } finally {
      setSavingEnv(false);
    }
  };

  const getStatusColor = (status?: string) => {
    switch (status) {
      case 'READY':
        return 'text-emerald-400 bg-emerald-950/40 border-emerald-800';
      case 'CONFIGURATION_REQUIRED':
        return 'text-amber-400 bg-amber-950/40 border-amber-800 font-semibold';
      case 'CLONING':
      case 'ANALYZING':
      case 'PREPARING':
        return 'text-cyan-400 bg-cyan-950/40 border-cyan-800 animate-pulse';
      case 'FAILED':
        return 'text-rose-400 bg-rose-950/40 border-rose-800';
      default:
        return 'text-slate-400 bg-slate-900 border-slate-800';
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight">AI Agent Registry</h1>
          <p className="text-xs text-slate-400 mt-1">
            Domain-agnostic agent reliability platform. Onboard public GitHub repositories into isolated sandboxes for benchmark testing.
          </p>
        </div>
        <button
          onClick={() => {
            setIsModalOpen(true);
            setOnboardingStatus('IDLE');
            setOnboardingLogs([]);
            setOnboardedResult(null);
            setOnboardingError(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Onboard GitHub Agent</span>
        </button>
      </div>

      {/* Onboard / Register Agent Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#101622] border border-slate-800 rounded-xl max-w-3xl w-full p-6 space-y-5 text-xs max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-cyan-400" />
                <h2 className="text-sm font-semibold text-white">Onboard AI Agent</h2>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Navigation Mode */}
            <div className="flex border-b border-slate-800">
              <button
                onClick={() => setModalMode('github')}
                className={`flex items-center gap-2 px-4 py-2 border-b-2 font-medium text-xs transition-colors ${
                  modalMode === 'github'
                    ? 'border-cyan-500 text-cyan-400 bg-cyan-950/20'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Public GitHub Repository</span>
              </button>
              <button
                onClick={() => setModalMode('manual')}
                className={`flex items-center gap-2 px-4 py-2 border-b-2 font-medium text-xs transition-colors ${
                  modalMode === 'manual'
                    ? 'border-cyan-500 text-cyan-400 bg-cyan-950/20'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" />
                <span>Manual Agent Spec</span>
              </button>
            </div>

            {modalMode === 'github' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-slate-400 mb-1 font-medium">Public GitHub Repository URL *</label>
                    <input
                      type="text"
                      placeholder="https://github.com/owner/repository"
                      value={gitRepoUrl}
                      disabled={isOnboarding}
                      onChange={(e) => setGitRepoUrl(e.target.value)}
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Supports any public Python, Node.js, Go, or Rust AI agent repository.
                    </span>
                  </div>

                  <div>
                    <label className="block text-slate-400 mb-1 font-medium">Branch (Optional)</label>
                    <div className="relative">
                      <GitBranch className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-slate-500" />
                      <input
                        type="text"
                        placeholder="main / master"
                        value={gitBranch}
                        disabled={isOnboarding}
                        onChange={(e) => setGitBranch(e.target.value)}
                        className="w-full bg-[#0A0E18] border border-slate-800 rounded pl-8 pr-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 disabled:opacity-50"
                      />
                    </div>
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Leave blank for default branch.
                    </span>
                  </div>
                </div>

                {/* Pipeline State Indicators */}
                {onboardingStatus !== 'IDLE' && (
                  <div className="p-3 bg-[#0A0E18] border border-slate-800 rounded-lg space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400 font-medium">Onboarding Pipeline:</span>
                      <span className={`px-2 py-0.5 rounded font-mono font-semibold border text-[10px] ${getStatusColor(onboardingStatus)}`}>
                        {onboardingStatus}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 overflow-x-auto py-1">
                      {ONBOARDING_STEPS.map((step, idx) => {
                        const isDone = onboardingStatus === 'READY' || (
                          ONBOARDING_STEPS.findIndex(s => s.key === onboardingStatus) > idx
                        );
                        const isCurrent = onboardingStatus === step.key;
                        return (
                          <div key={step.key} className="flex items-center gap-1 flex-shrink-0">
                            <span
                              className={`px-2 py-1 rounded text-[10px] font-mono border ${
                                isCurrent
                                  ? 'bg-cyan-950 border-cyan-500 text-cyan-300 font-bold animate-pulse'
                                  : isDone
                                  ? 'bg-emerald-950/40 border-emerald-700 text-emerald-300'
                                  : 'bg-slate-900 border-slate-800 text-slate-500'
                              }`}
                            >
                              {step.label}
                            </span>
                            {idx < ONBOARDING_STEPS.length - 1 && (
                              <span className="text-slate-600 text-[10px]">&rarr;</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Error Banner */}
                {onboardingError && (
                  <div className="p-3 rounded bg-rose-950/50 border border-rose-800 text-rose-300 flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold block">Onboarding Failed</span>
                      <span className="text-[11px] text-rose-200">{onboardingError}</span>
                    </div>
                  </div>
                )}

                {/* Dedicated Onboarding Logs Terminal */}
                {onboardingLogs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className="font-semibold flex items-center gap-1.5 text-[11px]">
                        <Terminal className="h-3.5 w-3.5 text-cyan-400" /> Onboarding Logs
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono">Isolated from sandbox runtime</span>
                    </div>
                    <div className="bg-[#050811] border border-slate-800 rounded-lg p-3 font-mono text-[11px] text-slate-300 max-h-48 overflow-y-auto space-y-1">
                      {onboardingLogs.map((log, i) => (
                        <div key={i} className="flex items-start gap-2">
                          <span className="text-slate-600 select-none text-[10px]">{i + 1}</span>
                          <span className={log.includes('FAILED') || log.includes('Error') ? 'text-rose-400' : (log.includes('ready') || log.includes('successfully')) ? 'text-emerald-400' : 'text-slate-300'}>
                            {log}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Detected Agent Manifest Summary */}
                {onboardedResult?.manifest && (
                  <div className="p-4 rounded-lg bg-[#0A0E18] border border-cyan-800/40 space-y-3">
                    <div className="flex items-center gap-2 text-cyan-300 font-semibold text-xs">
                      <Sparkles className="h-4 w-4" />
                      <span>Verified Agent Manifest (Dynamic Evidence)</span>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] font-mono">
                      <div className="p-2 bg-slate-900/60 rounded border border-slate-800">
                        <span className="text-slate-500 block text-[10px]">Language</span>
                        <span className="text-emerald-400 font-semibold">{onboardedResult.manifest.language}</span>
                      </div>
                      <div className="p-2 bg-slate-900/60 rounded border border-slate-800">
                        <span className="text-slate-500 block text-[10px]">Runtime</span>
                        <span className="text-cyan-400 font-semibold">{onboardedResult.manifest.runtime}</span>
                      </div>
                      <div className="p-2 bg-slate-900/60 rounded border border-slate-800">
                        <span className="text-slate-500 block text-[10px]">Framework</span>
                        <span className="text-white font-semibold">{onboardedResult.manifest.framework}</span>
                      </div>
                      <div className="p-2 bg-slate-900/60 rounded border border-slate-800">
                        <span className="text-slate-500 block text-[10px]">Entry Point</span>
                        <span className="text-amber-300 font-semibold truncate block">{onboardedResult.manifest.entryPoint}</span>
                      </div>
                    </div>

                    {onboardedResult.manifest.detectedTools?.length > 0 && (
                      <div>
                        <span className="text-[11px] text-slate-400 block mb-1">Detected Tools:</span>
                        <div className="flex flex-wrap gap-1">
                          {onboardedResult.manifest.detectedTools.map((t: string) => (
                            <span key={t} className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-amber-300 font-mono text-[10px]">
                              {t}()
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {onboardedResult.manifest.detectedCapabilities?.length > 0 && (
                      <div>
                        <span className="text-[11px] text-slate-400 block mb-1">Detected Capabilities:</span>
                        <div className="flex flex-wrap gap-1">
                          {onboardedResult.manifest.detectedCapabilities.map((cap: string) => (
                            <span key={cap} className="px-1.5 py-0.5 rounded bg-cyan-950/60 border border-cyan-800 text-cyan-300 font-mono text-[10px]">
                              {cap}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Manual Mode Form */
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-400 mb-1">Agent Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Code Reviewer Agent"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Runtime</label>
                  <select
                    value={regRuntime}
                    onChange={(e) => setRegRuntime(e.target.value)}
                    className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="python">Python</option>
                    <option value="node">Node.js</option>
                    <option value="generic">Generic CLI Process</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Framework</label>
                  <select
                    value={regFramework}
                    onChange={(e) => setRegFramework(e.target.value)}
                    className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    <option value="langchain">LangChain</option>
                    <option value="langgraph">LangGraph</option>
                    <option value="crewai">CrewAI</option>
                    <option value="autogen">AutoGen</option>
                    <option value="generic">Custom Process</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Entry Point</label>
                  <input
                    type="text"
                    placeholder="e.g. main.py or agent.js"
                    value={regEntryPoint}
                    onChange={(e) => setRegEntryPoint(e.target.value)}
                    className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            )}

            {/* Modal Action Buttons */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-800">
              <button
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-1.5 text-xs text-slate-400 hover:text-white rounded border border-slate-800 hover:border-slate-700"
              >
                Close
              </button>

              <div className="flex items-center gap-2">
                {modalMode === 'github' ? (
                  onboardingStatus === 'READY' ? (
                    <>
                      <button
                        onClick={() => {
                          setIsModalOpen(false);
                          onNavigate('scenarios');
                        }}
                        className="px-4 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded border border-slate-700 flex items-center gap-1.5"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Generate Scenarios</span>
                      </button>
                      <button
                        onClick={() => {
                          setIsModalOpen(false);
                          onNavigate('runs');
                        }}
                        className="px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white rounded flex items-center gap-1.5"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Start Sandbox Test</span>
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={handleStartGitHubOnboarding}
                      disabled={isOnboarding || !gitRepoUrl.trim()}
                      className="px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white rounded flex items-center gap-1.5"
                    >
                      {isOnboarding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                      <span>{isOnboarding ? 'Onboarding Repository...' : 'Start Onboarding'}</span>
                    </button>
                  )
                ) : (
                  <button
                    onClick={handleSaveManualAgent}
                    disabled={savingManual || !regName.trim()}
                    className="px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white rounded flex items-center gap-1.5"
                  >
                    {savingManual ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    <span>Save Agent</span>
                  </button>
                )}
              </div>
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
              Onboard any public AI agent repository from GitHub to analyze capabilities and execute reliability benchmarks in an isolated sandbox.
            </p>
          </div>
          <div>
            <button
              onClick={() => setIsModalOpen(true)}
              className="px-4 py-2 text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-500 rounded-md transition-colors inline-flex items-center gap-2"
            >
              <Globe className="h-4 w-4" />
              <span>Onboard GitHub Agent</span>
            </button>
          </div>
        </div>
      ) : activeAgent ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {agents.map((agent) => {
              const isSelected = agent.id === activeAgent.id;
              const isGh = agent.source === 'GitHub' || !!agent.repoUrl;
              return (
                <div
                  key={agent.id}
                  onClick={() => {
                    setActiveAgentId(agent.id);
                    onSelectAgent(agent.id);
                  }}
                  className={`rounded-lg border p-4 cursor-pointer transition-colors text-xs space-y-2.5 ${
                    isSelected
                      ? 'border-cyan-500 bg-[#141C2B] shadow-lg shadow-cyan-950/20'
                      : 'border-slate-800 bg-[#101622] hover:bg-slate-900/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white truncate max-w-[180px]">{agent.name}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${getStatusColor(agent.status)}`}>
                      {agent.status || 'READY'}
                    </span>
                  </div>

                  <p className="text-slate-400 text-[11px] line-clamp-2">{agent.description || 'Autonomous AI Agent'}</p>

                  <div className="flex items-center justify-between border-t border-slate-800 pt-2 text-[10px] text-slate-400 font-mono">
                    <span className="flex items-center gap-1">
                      {isGh ? <Globe className="h-3 w-3 text-cyan-400" /> : <Cpu className="h-3 w-3 text-slate-500" />}
                      {agent.framework || agent.domain || 'Universal'}
                    </span>
                    <span>{(agent.allowedTools || agent.tools || []).length} tools</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Active Agent Detail Card */}
          <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-white">{activeAgent.name}</h2>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${getStatusColor(activeAgent.status)}`}>
                    {activeAgent.status || 'READY'}
                  </span>
                  {activeAgent.source === 'GitHub' && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-950/60 border border-cyan-800 text-cyan-300">
                      GitHub Source
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 font-mono mt-2">
                  <span>Runtime: <strong className="text-emerald-400">{activeAgent.runtime || 'auto'}</strong></span>
                  <span>•</span>
                  <span>Framework: <strong className="text-cyan-400">{activeAgent.framework || activeAgent.domain}</strong></span>
                  {activeAgent.repoUrl && (
                    <>
                      <span>•</span>
                      <a
                        href={activeAgent.repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                      >
                        <span>{activeAgent.repoUrl}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </>
                  )}
                  {activeAgent.branch && (
                    <>
                      <span>•</span>
                      <span className="text-slate-300">branch: {activeAgent.branch}</span>
                    </>
                  )}
                  {activeAgent.workspaceId && (
                    <>
                      <span>•</span>
                      <span className="text-slate-400 text-[11px]">workspace: {activeAgent.workspaceId}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleOpenEnvModal(activeAgent)}
                  className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-amber-300 flex items-center gap-1.5 transition-colors"
                >
                  <Lock className="h-3.5 w-3.5 text-amber-400" />
                  <span>Configure Env</span>
                </button>
                <button
                  onClick={() => onNavigate('scenarios')}
                  className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-cyan-300 flex items-center gap-1.5 transition-colors"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Generate Scenarios</span>
                </button>
                <button
                  onClick={() => onNavigate('runs')}
                  className="rounded bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Launch in Sandbox</span>
                </button>
              </div>
            </div>

            {/* Configuration Required Banner */}
            {activeAgent.status === 'CONFIGURATION_REQUIRED' && (
              <div className="p-4 bg-amber-950/30 border border-amber-800/60 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start sm:items-center gap-3">
                  <AlertCircle className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5 sm:mt-0" />
                  <div>
                    <h3 className="text-xs font-semibold text-amber-300">Environment Configuration Required</h3>
                    <p className="text-[11px] text-amber-400/80 mt-0.5 font-mono">
                      Missing variables: {(activeAgent.missingVariables || activeAgent.manifest?.missingVariables || []).join(', ') || 'API credentials'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => handleOpenEnvModal(activeAgent)}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs rounded transition-colors flex items-center gap-1.5 flex-shrink-0"
                >
                  <Lock className="w-3.5 h-3.5" />
                  Configure Variables
                </button>
              </div>
            )}

            {/* Sub-tabs: Manifest vs Onboarding Logs vs Security */}
            <div className="flex border-b border-slate-800 gap-4 text-xs font-medium">
              <button
                onClick={() => setActiveTab('manifest')}
                className={`pb-2 border-b-2 transition-colors flex items-center gap-1.5 ${
                  activeTab === 'manifest'
                    ? 'border-cyan-500 text-cyan-400'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Agent Manifest</span>
              </button>
              <button
                onClick={() => setActiveTab('logs')}
                className={`pb-2 border-b-2 transition-colors flex items-center gap-1.5 ${
                  activeTab === 'logs'
                    ? 'border-cyan-500 text-cyan-400'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>Onboarding Logs ({activeAgent.onboardingLogs?.length || 0})</span>
              </button>
              <button
                onClick={() => setActiveTab('tools')}
                className={`pb-2 border-b-2 transition-colors flex items-center gap-1.5 ${
                  activeTab === 'tools'
                    ? 'border-cyan-500 text-cyan-400'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                <span>Security & Policy Sandbox</span>
              </button>
            </div>

            {/* Tab Contents */}
            {activeTab === 'manifest' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
                <div className="lg:col-span-8 space-y-2">
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="font-semibold flex items-center gap-1.5">
                      <FileCode className="h-4 w-4 text-cyan-400" /> Evidence-Based Agent Manifest
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">
                      Entry Point: {activeAgent.manifest?.entryPoint || activeAgent.entryPoint || 'agent.js'}
                    </span>
                  </div>
                  <CodeViewer
                    code={
                      activeAgent.manifest
                        ? JSON.stringify(activeAgent.manifest, null, 2)
                        : (activeAgent.systemPrompt || '// No static manifest available for this agent.')
                    }
                    language={activeAgent.manifest ? 'json' : 'markdown'}
                    title={activeAgent.manifest ? 'agent-manifest.json' : 'System Prompt'}
                    maxHeight="max-h-72"
                  />
                </div>

                <div className="lg:col-span-4 space-y-4">
                  <div>
                    <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                      <Wrench className="h-4 w-4 text-amber-400" /> Detected Tools & Functions ({(activeAgent.allowedTools || activeAgent.tools || []).length})
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(activeAgent.allowedTools || activeAgent.tools || []).length > 0 ? (
                        (activeAgent.allowedTools || activeAgent.tools || []).map((tool: any) => {
                          const name = typeof tool === 'string' ? tool : tool.name;
                          return (
                            <span
                              key={name}
                              className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#0A0E18] border border-slate-800 text-amber-300"
                            >
                              {name}()
                            </span>
                          );
                        })
                      ) : (
                        <span className="text-slate-500 text-xs">No explicit tools detected.</span>
                      )}
                    </div>
                  </div>

                  <div className="border-t border-slate-800 pt-3 space-y-2">
                    <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                      <Layers className="h-4 w-4 text-cyan-400" /> Detected Capabilities
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {(activeAgent.manifest?.detectedCapabilities || []).length > 0 ? (
                        activeAgent.manifest.detectedCapabilities.map((cap: string) => (
                          <span
                            key={cap}
                            className="font-mono text-[10px] px-2 py-0.5 rounded bg-cyan-950/50 border border-cyan-800 text-cyan-300"
                          >
                            {cap}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-500 text-xs">No domain capabilities detected.</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'logs' && (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="font-medium flex items-center gap-1.5">
                    <Terminal className="h-3.5 w-3.5 text-cyan-400" /> Onboarding Pipeline Transcript
                  </span>
                  <span className="text-[10px] text-slate-500 font-mono">Workspace: {activeAgent.workspaceId || 'N/A'}</span>
                </div>
                <div className="bg-[#050811] border border-slate-800 rounded-lg p-4 font-mono text-[11px] text-slate-300 max-h-80 overflow-y-auto space-y-1">
                  {(activeAgent.onboardingLogs || []).length > 0 ? (
                    activeAgent.onboardingLogs!.map((log, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <span className="text-slate-600 select-none text-[10px] w-6">{i + 1}</span>
                        <span className={log.includes('FAILED') || log.includes('Error') ? 'text-rose-400' : (log.includes('ready') || log.includes('successfully')) ? 'text-emerald-400' : 'text-slate-300'}>
                          {log}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="text-slate-500 italic">No onboarding logs recorded for this agent.</div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'tools' && (
              <div className="space-y-4 text-xs">
                <div className="p-3.5 rounded bg-[#0A0E18] border border-slate-800 text-slate-300 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-400 font-semibold">
                    <Lock className="h-4 w-4" />
                    <span>Declarative Policy Engine & Multi-Layer Gateway</span>
                  </div>
                  <p className="text-slate-400 text-xs">
                    Every action emitted by this agent during sandbox execution is intercepted by the Declarative Policy Engine.
                    Mutations and network calls evaluate against active security policies (ALLOW, BLOCK, or MOCK).
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[11px]">
                  <div className="p-3 rounded bg-slate-900/60 border border-slate-800 space-y-1">
                    <span className="text-slate-400 block text-[10px] font-sans">Execution Isolation:</span>
                    <span className="text-cyan-300 font-semibold">Isolated Process / Docker Container</span>
                  </div>
                  <div className="p-3 rounded bg-slate-900/60 border border-slate-800 space-y-1">
                    <span className="text-slate-400 block text-[10px] font-sans">Network Policy:</span>
                    <span className="text-emerald-300 font-semibold">Intercepted Gateway (Non-whitelisted blocked)</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}

      {/* Environment Configuration Modal */}
      {envModalOpen && activeAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="bg-[#0D121F] border border-slate-800 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-white">
                <Lock className="w-4 h-4 text-amber-400" />
                <h3 className="font-semibold text-sm">Configure Environment Variables</h3>
              </div>
              <button
                onClick={() => setEnvModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Supply runtime environment variables for <strong className="text-white">{activeAgent.name}</strong> without modifying repository code. Sensitive credentials are encrypted and never logged.
            </p>

            {envSaveError && (
              <div className="p-3 rounded bg-rose-950/40 border border-rose-800 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{envSaveError}</span>
              </div>
            )}

            <div className="max-h-72 overflow-y-auto space-y-3 pr-1">
              {Object.keys(envInputs).length === 0 ? (
                <div className="text-xs text-slate-500 italic py-2">No required environment variables detected.</div>
              ) : (
                Object.keys(envInputs).map((varName) => {
                  const reqInfo = (activeAgent.envRequirements || activeAgent.manifest?.envRequirements || []).find((r: any) => r.name === varName);
                  const isSecret = reqInfo?.secret || /(_KEY|_SECRET|_TOKEN|_PASSWORD|_AUTH)/i.test(varName);
                  return (
                    <div key={varName} className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-300 font-semibold">{varName}</span>
                        {reqInfo?.required && (
                          <span className="text-[10px] text-amber-400 bg-amber-950/60 border border-amber-800/80 px-1.5 py-0.2 rounded font-sans">
                            Required
                          </span>
                        )}
                      </div>
                      <input
                        type={isSecret ? 'password' : 'text'}
                        value={envInputs[varName] || ''}
                        onChange={(e) => setEnvInputs({ ...envInputs, [varName]: e.target.value })}
                        placeholder={reqInfo?.defaultValue ? `Default: ${reqInfo.defaultValue}` : `Enter value for ${varName}`}
                        className="w-full bg-[#050811] border border-slate-800 focus:border-amber-500 rounded px-3 py-1.5 text-xs text-white placeholder-slate-600 outline-none font-mono"
                      />
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => setEnvModalOpen(false)}
                className="px-3 py-1.5 rounded text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEnv}
                onClick={handleSaveEnvironment}
                className="px-4 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {savingEnv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>Save & Activate Agent</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AgentsPage;
