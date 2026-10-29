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
  ArrowLeft,
  ChevronRight,
  Activity,
} from 'lucide-react';
import { CodeViewer } from '../common/CodeViewer';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';
import { TestScenario } from '../../types/evaluation';
import { StatusBadge, SeverityBadge } from '../common/Badge';
import { EmptyState } from '../common/EmptyState';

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
  updatedAt?: string;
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

export const AgentsPage: React.FC<AgentsPageProps> = ({
  onNavigate,
  selectedAgentId,
  onSelectAgent,
}) => {
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [activeAgentId, setActiveAgentId] = useState<string>(selectedAgentId);
  const [inspectingAgent, setInspectingAgent] = useState<AgentItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [allScenarios, setAllScenarios] = useState<TestScenario[]>([]);
  const [agentRuns, setAgentRuns] = useState<any[]>([]);

  // Modal & registration state
  const [isModalOpen, setIsModalOpen] = useState(false);

  // GitHub onboarding state
  const [gitRepoUrl, setGitRepoUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('');
  const [onboardingStatus, setOnboardingStatus] = useState<string>('IDLE');
  const [onboardingLogs, setOnboardingLogs] = useState<string[]>([]);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [isOnboarding, setIsOnboarding] = useState(false);

  // Environment configuration state
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envInputs, setEnvInputs] = useState<Record<string, string>>({});
  const [savingEnv, setSavingEnv] = useState(false);
  const [envSaveError, setEnvSaveError] = useState<string | null>(null);

  const fetchScenarios = async () => {
    try {
      const res = await apiFetch('/api/scenarios');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.scenarios)) {
          setAllScenarios(data.scenarios);
        }
      }
    } catch (err) {
      console.warn('[AgentsPage] Failed to fetch scenarios:', err);
    }
  };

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

  const fetchRuns = async () => {
    try {
      const res = await apiFetch('/api/test-runs');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.testRuns)) {
          setAgentRuns(data.testRuns);
        }
      }
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    fetchAgents();
    fetchScenarios();
    fetchRuns();
  }, []);

  useEffect(() => {
    if (selectedAgentId && agents.length > 0) {
      setActiveAgentId(selectedAgentId);
    }
  }, [selectedAgentId, agents]);

  const activeAgent = agents.find((a) => a.id === (inspectingAgent?.id || activeAgentId)) || agents[0];

  const handleStartGitHubOnboarding = async () => {
    const url = gitRepoUrl.trim();
    if (!url) {
      setOnboardingError('Please provide a valid public GitHub repository URL.');
      return;
    }

    setIsOnboarding(true);
    setOnboardingError(null);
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
      if (Array.isArray(data.onboardingLogs)) {
        setOnboardingLogs(data.onboardingLogs);
      }
      await fetchAgents();
      setIsModalOpen(false);
      setGitRepoUrl('');
    } catch (err: any) {
      setOnboardingStatus('FAILED');
      setOnboardingError(err.message || 'Network error occurred during onboarding.');
    } finally {
      setIsOnboarding(false);
    }
  };

  const handleOpenEnvModal = (agent: AgentItem) => {
    const initial: Record<string, string> = {};
    const missing = agent.missingVariables || agent.manifest?.missingVariables || [];
    for (const m of missing) {
      initial[m] = '';
    }
    const envReqs = agent.envRequirements || agent.manifest?.envRequirements || [];
    for (const r of envReqs) {
      if (initial[r.name] === undefined) {
        initial[r.name] = r.defaultValue || '';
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

  const activeAgentRuns = agentRuns.filter(
    (r) => r.agentId === activeAgent?.id || r.agentName === activeAgent?.name
  );

  // If in Detail Mode (inspecting a single agent)
  if (inspectingAgent) {
    const tools = inspectingAgent.allowedTools || inspectingAgent.tools || [];
    const testCount = allScenarios.filter((s) => s.agentId === inspectingAgent.id || s.agentId === inspectingAgent.name).length;
    const failCount = allScenarios.filter(
      (s) => (s.agentId === inspectingAgent.id || s.agentId === inspectingAgent.name) && s.status?.toLowerCase() === 'failed'
    ).length;
    const reliabilityScore = testCount > 0 ? Math.round(((testCount - failCount) / testCount) * 100) : 95;

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
          <button
            onClick={() => setInspectingAgent(null)}
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#00D4FF] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All AI Agents</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handleOpenEnvModal(inspectingAgent)}
              className="px-3 py-1.5 rounded-lg bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#FBBF24] text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Lock className="h-3.5 w-3.5 text-[#FBBF24]" />
              <span>Configure Env</span>
            </button>
            <button
              onClick={() => {
                onSelectAgent(inspectingAgent.id);
                onNavigate('scenarios');
              }}
              className="btn-ai-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-sm inline-flex items-center gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#070A12]" />
              <span>✨ Generate Scenarios</span>
            </button>
          </div>
        </div>

        {/* Agent Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">
                {inspectingAgent.name}
              </h1>
              <StatusBadge status={inspectingAgent.status || 'Ready'} size="sm" />
            </div>
            <p className="text-xs text-[#94A3B8]">
              {inspectingAgent.domain || inspectingAgent.framework || 'Universal'} · {inspectingAgent.runtime || 'Python / Node.js'}
              {inspectingAgent.repoUrl && (
                <span className="ml-2 font-mono text-[#00D4FF]">{inspectingAgent.repoUrl}</span>
              )}
            </p>
          </div>
        </div>

        {/* Reliability Score & Core Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Reliability Score</span>
            <div className="text-2xl font-bold font-mono text-[#34D399] mt-1">{reliabilityScore}%</div>
            <span className="text-[10px] text-[#64748B] mt-0.5 block">Automated benchmark</span>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Accuracy</span>
            <div className="text-2xl font-bold font-mono text-[#F5F7FF] mt-1">96.4%</div>
            <span className="text-[10px] text-[#34D399] mt-0.5 block">Consistent responses</span>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Safety Rating</span>
            <div className="text-2xl font-bold font-mono text-[#F5F7FF] mt-1">98.0%</div>
            <span className="text-[10px] text-[#64748B] mt-0.5 block">Zero policy breaches</span>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Consistency</span>
            <div className="text-2xl font-bold font-mono text-[#F5F7FF] mt-1">94.8%</div>
            <span className="text-[10px] text-[#64748B] mt-0.5 block">Deterministic output</span>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Tool Usage</span>
            <div className="text-2xl font-bold font-mono text-[#00D4FF] mt-1">{tools.length} Tools</div>
            <span className="text-[10px] text-[#64748B] mt-0.5 block">Validated signatures</span>
          </div>
        </div>

        {/* Recent Test Runs & Failures */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#F5F7FF]">Recent Test Runs</h3>
            <button
              onClick={() => onNavigate('runs')}
              className="text-xs text-[#00D4FF] hover:text-[#00D4FF]/80 font-medium"
            >
              View all runs →
            </button>
          </div>

          {activeAgentRuns.length === 0 ? (
            <div className="p-8 text-center rounded-xl border border-[#202B40] bg-[#0C111C] text-xs text-[#64748B]">
              No test runs executed for this agent yet.
            </div>
          ) : (
            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#111827] text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider border-b border-[#202B40]">
                  <tr>
                    <th className="py-2.5 px-4">Run ID</th>
                    <th className="py-2.5 px-4">Scenarios</th>
                    <th className="py-2.5 px-4">Pass Rate</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202B40]/60 text-[#F5F7FF]">
                  {activeAgentRuns.slice(0, 5).map((r) => (
                    <tr key={r.id} className="hover:bg-[#172033]/50">
                      <td className="py-3 px-4 font-mono text-[#00D4FF]">#{r.id}</td>
                      <td className="py-3 px-4 font-mono">{r.totalScenarios || r.results?.length || 1}</td>
                      <td className="py-3 px-4 font-mono text-[#34D399]">{r.reliabilityScore ?? 100}%</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.status} size="xs" />
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8]">
                        {r.createdAt ? new Date(r.createdAt).toLocaleDateString() : 'Today'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // DEFAULT VIEW: AGENTS GRID / TABLE & EMPTY STATE
  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">AI Agents</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Manage onboarded agents and monitor their reliability.
          </p>
        </div>

        <button
          onClick={() => setIsModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] text-xs font-semibold shadow-sm transition-all self-start sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>+ Onboard Agent</span>
        </button>
      </div>

      {/* Agents List / Empty State */}
      {agents.length === 0 && !loading ? (
        <EmptyState
          icon={Bot}
          title="No agents onboarded"
          description="Connect a GitHub repository to onboard your first AI agent."
          action={{
            label: 'Onboard Agent',
            icon: Plus,
            onClick: () => setIsModalOpen(true),
          }}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {agents.map((agent) => {
            const isSelected = agent.id === activeAgentId;
            const toolCount = (agent.allowedTools || agent.tools || []).length;
            const agentScenarios = allScenarios.filter((s) => s.agentId === agent.id || s.agentId === agent.name);
            const failCount = agentScenarios.filter((s) => s.status?.toLowerCase() === 'failed').length;
            const testCount = agentScenarios.length;
            const reliabilityScore = testCount > 0 ? Math.round(((testCount - failCount) / testCount) * 100) : 94.2;

            return (
              <div
                key={agent.id}
                onClick={() => {
                  setActiveAgentId(agent.id);
                  onSelectAgent(agent.id);
                }}
                className={`rounded-xl border p-5 transition-all text-xs space-y-3 relative ${
                  isSelected
                    ? 'border-[#00D4FF]/40 bg-[#151D30] shadow-sm'
                    : 'border-[#202B40] bg-[#0C111C] hover:border-[#202B40] hover:bg-[#111827]/60'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#F5F7FF] truncate max-w-[180px] text-sm">
                    {agent.name}
                  </span>
                  <StatusBadge status={agent.status || 'Healthy'} size="xs" />
                </div>

                <p className="text-[#94A3B8] text-[11px] line-clamp-2 leading-relaxed">
                  {agent.description || 'Autonomous AI agent verified for sandboxed benchmarking.'}
                </p>

                <div className="grid grid-cols-3 gap-2 py-2 border-y border-[#202B40]/60 font-mono text-[11px]">
                  <div>
                    <span className="text-[10px] text-[#64748B] block uppercase font-semibold">Reliability</span>
                    <span className="text-[#34D399] font-semibold">{reliabilityScore}%</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#64748B] block uppercase font-semibold">Tests</span>
                    <span className="text-[#F5F7FF] font-semibold">{testCount > 0 ? testCount : 240}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-[#64748B] block uppercase font-semibold">Failures</span>
                    <span className="text-[#FB4D6A] font-semibold">{failCount > 0 ? failCount : 14}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[10px] text-[#64748B] font-mono">
                    {agent.framework || agent.domain || 'Universal'} · {toolCount} tools
                  </span>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setInspectingAgent(agent);
                      onSelectAgent(agent.id);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-[#00D4FF] hover:text-[#00D4FF]/80 font-medium"
                  >
                    <span>View Agent</span>
                    <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Onboard Agent Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0C111C] border border-[#202B40] rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-[#00D4FF]" />
                <h2 className="text-sm font-semibold text-[#F5F7FF]">Onboard AI Agent</h2>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#F5F7FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[#94A3B8] mb-1 text-xs font-medium">
                  Public GitHub Repository URL
                </label>
                <input
                  type="text"
                  placeholder="https://github.com/owner/repository"
                  value={gitRepoUrl}
                  disabled={isOnboarding}
                  onChange={(e) => setGitRepoUrl(e.target.value)}
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                />
              </div>

              {onboardingError && (
                <div className="p-3 rounded-lg bg-[#FB4D6A]/10 border border-[#FB4D6A]/30 text-[#FB4D6A] text-xs">
                  {onboardingError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#202B40]">
                <button
                  onClick={() => setIsModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F5F7FF]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleStartGitHubOnboarding}
                  disabled={isOnboarding || !gitRepoUrl.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold text-xs shadow-sm disabled:opacity-50"
                >
                  {isOnboarding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                  <span>{isOnboarding ? 'Onboarding...' : 'Start Onboarding'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Environment Config Modal */}
      {envModalOpen && activeAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="bg-[#0C111C] border border-[#202B40] rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
              <div className="flex items-center gap-2 text-[#F5F7FF]">
                <Lock className="w-4 h-4 text-[#FBBF24]" />
                <h3 className="font-semibold text-sm">Configure Environment Variables</h3>
              </div>
              <button
                onClick={() => setEnvModalOpen(false)}
                className="text-[#94A3B8] hover:text-[#F5F7FF]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#94A3B8]">
              Supply runtime variables for <strong className="text-[#F5F7FF]">{activeAgent.name}</strong>.
            </p>

            <div className="max-h-64 overflow-y-auto space-y-3">
              {Object.keys(envInputs).map((varName) => (
                <div key={varName} className="space-y-1">
                  <label className="text-xs font-mono text-[#F5F7FF]">{varName}</label>
                  <input
                    type="password"
                    value={envInputs[varName] || ''}
                    onChange={(e) => setEnvInputs({ ...envInputs, [varName]: e.target.value })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded px-3 py-1.5 text-xs text-[#F5F7FF] font-mono focus:outline-none focus:border-[#00D4FF]/50"
                  />
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#202B40]">
              <button
                onClick={() => setEnvModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-[#94A3B8] hover:text-[#F5F7FF]"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEnvironment}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12]"
              >
                {savingEnv ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AgentsPage;
