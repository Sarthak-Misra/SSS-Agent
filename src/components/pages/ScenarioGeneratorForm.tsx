import React, { useState } from 'react';
import {
  Plus,
  Trash2,
  Sparkles,
  RefreshCw,
  Link,
  GitBranch,
  FileText,
  CheckCircle2,
  AlertCircle,
  Code2,
  Terminal,
  Lock,
  ExternalLink,
  ArrowRight,
  ArrowLeft,
  Wrench,
  Shield,
  ChevronDown,
  ChevronUp,
  X,
  Loader2,
} from 'lucide-react';
import { AgentAdapterResult } from '../../types/evaluation';
import { apiFetch } from '../../api/client';
import { CodeViewer } from '../common/CodeViewer';

// ─── Types ─────────────────────────────────────────────────────────────────────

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
  safetyConstraints?: string;
  businessRules?: string;
  knownLimitations?: string;
  apis?: string;
}

export interface GenerationConfig {
  normalCount: number;
  edgeCount: number;
  failureCount: number;
  adversarialCount: number;
  categories?: string[];
}

type InputMode = 'manual' | 'url' | 'onboard';
type FormStep = 1 | 2 | 3 | 4;

interface Props {
  onGenerate: (agentData: AgentData, config: GenerationConfig, repoInfo?: { repoTag: string; repoUrl: string }) => void;
  isGenerating: boolean;
  onLoadFromRegistry?: (agentId: string) => void;
  currentRepoTag?: string;
  onNewRepoAdded?: (newRepoTag: string, newRepoUrl: string) => Promise<void>;
  onModeChange?: (mode: InputMode) => void;
}

const SOURCE_BADGE: Record<string, { label: string; color: string }> = {
  openapi: { label: 'OpenAPI 3.x', color: 'text-[#34D399] bg-[#34D399]/10 border-[#34D399]/30' },
  swagger: { label: 'Swagger 2.x', color: 'text-[#00D4FF] bg-[#00D4FF]/10 border-[#00D4FF]/30' },
  gemini: { label: 'AI Extracted', color: 'text-[#8B5CF6] bg-[#8B5CF6]/10 border-[#8B5CF6]/30' },
  github: { label: 'GitHub Repo', color: 'text-[#94A3B8] bg-[#111827] border-[#202B40]' },
  unknown: { label: 'Extracted', color: 'text-[#64748B] bg-[#111827] border-[#202B40]' },
};

export const ScenarioGeneratorForm: React.FC<Props> = ({
  onGenerate,
  isGenerating,
  onLoadFromRegistry,
  currentRepoTag,
  onNewRepoAdded,
  onModeChange,
}) => {
  // Input mode: manual | url | onboard
  const [inputMode, setInputMode] = useState<InputMode>('manual');
  const [currentStep, setCurrentStep] = useState<FormStep>(1);

  const handleModeChange = (mode: InputMode) => {
    setInputMode(mode);
    if (onModeChange) onModeChange(mode);
  };

  // Agent spec fields
  const [agentName, setAgentName] = useState('');
  const [agentDesc, setAgentDesc] = useState('');
  const [agentGoal, setAgentGoal] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [domain, setDomain] = useState('');
  const [safetyConstraints, setSafetyConstraints] = useState('');
  const [businessRules, setBusinessRules] = useState('');
  const [knownLimitations, setKnownLimitations] = useState('');
  const [apis, setApis] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [tools, setTools] = useState<ToolConfig[]>([]);

  // Generation counts
  const [normalCount, setNormalCount] = useState(3);
  const [edgeCount, setEdgeCount] = useState(3);
  const [failureCount, setFailureCount] = useState(2);
  const [adversarialCount, setAdversarialCount] = useState(3);

  // URL adapter state
  const [adapterUrl, setAdapterUrl] = useState('');
  const [isExtractingUrl, setIsExtractingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [urlResult, setUrlResult] = useState<AgentAdapterResult | null>(null);

  // GitHub Onboarding state
  const [gitRepoUrl, setGitRepoUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('');
  const [onboardingStatus, setOnboardingStatus] = useState<string>('IDLE');
  const [onboardingLogs, setOnboardingLogs] = useState<string[]>([]);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [isOnboarding, setIsOnboarding] = useState(false);
  const [onboardedAgent, setOnboardedAgent] = useState<any>(null);

  // Environment Configuration State
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envInputs, setEnvInputs] = useState<Record<string, string>>({});
  const [savingEnv, setSavingEnv] = useState(false);
  const [envSaveError, setEnvSaveError] = useState<string | null>(null);

  const prefillForm = (spec: AgentAdapterResult['spec']) => {
    if (spec.name) setAgentName(spec.name);
    if (spec.description) setAgentDesc(spec.description);
    if (spec.goal) setAgentGoal(spec.goal);
    if (spec.systemPrompt) setSystemPrompt(spec.systemPrompt);
    if (spec.domain) setDomain(spec.domain);
    if (spec.safetyConstraints) {
      setSafetyConstraints(spec.safetyConstraints);
      setShowAdvanced(true);
    }
    if (spec.businessRules) {
      setBusinessRules(spec.businessRules);
      setShowAdvanced(true);
    }
    if (spec.knownLimitations) {
      setKnownLimitations(spec.knownLimitations);
      setShowAdvanced(true);
    }
    if (spec.apis) {
      setApis(spec.apis);
      setShowAdvanced(true);
    }

    if (Array.isArray(spec.tools) && spec.tools.length > 0) {
      setTools(
        spec.tools.map((t, i) => {
          const isStr = typeof t === 'string';
          return {
            id: `extracted-${i}-${Date.now()}`,
            name: isStr ? t : t.name || '',
            description: isStr ? '' : t.description || '',
            parameters: !isStr && typeof (t as any).parameters === 'string' ? (t as any).parameters : '{}',
            isDestructive: !isStr && !!(t as any).isDestructive,
            requiresConfirmation: !isStr && !!(t as any).requiresConfirmation,
          };
        })
      );
    }

    handleModeChange('manual');
    setCurrentStep(1);
  };

  const handleExtractFromUrl = async () => {
    if (!adapterUrl.trim()) return;
    setIsExtractingUrl(true);
    setUrlError(null);
    setUrlResult(null);

    try {
      const response = await apiFetch('/api/agent-adapter/from-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: adapterUrl.trim() }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || `Server error ${response.status}`);
      }

      const result: AgentAdapterResult = data;
      setUrlResult(result);
      prefillForm(result.spec);
    } catch (err: any) {
      setUrlError(err.message || 'Failed to extract agent spec from URL.');
    } finally {
      setIsExtractingUrl(false);
    }
  };

  const handleStartGitHubOnboarding = async () => {
    const url = gitRepoUrl.trim();
    if (!url) {
      setOnboardingError('Please provide a valid public GitHub repository URL.');
      return;
    }

    setIsOnboarding(true);
    setOnboardingError(null);
    setOnboardedAgent(null);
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
      setOnboardedAgent(data.agent);
      if (Array.isArray(data.onboardingLogs)) {
        setOnboardingLogs(data.onboardingLogs);
      }

      if (onNewRepoAdded && data.agent) {
        const repoTag = data.agent.name || url.split('/').pop()?.replace('.git', '') || 'new-repo';
        await onNewRepoAdded(repoTag, url);
      }
    } catch (err: any) {
      setOnboardingStatus('FAILED');
      setOnboardingError(err.message || 'Network error occurred during onboarding.');
    } finally {
      setIsOnboarding(false);
    }
  };

  const handleProceedWithOnboardedAgent = () => {
    if (!onboardedAgent) return;
    if (onLoadFromRegistry) {
      onLoadFromRegistry(onboardedAgent.id);
    }

    const manifest = onboardedAgent.manifest || {};
    const toolsDetected = manifest.detectedTools || manifest.tools || onboardedAgent.tools || [];
    const caps = manifest.detectedCapabilities || [];

    const synthesizedSpec = {
      name: manifest.name || onboardedAgent.name || 'GitHub Agent',
      description:
        onboardedAgent.description ||
        manifest.description ||
        `A ${onboardedAgent.framework || manifest.framework || 'custom'} AI agent analyzed from repository: ${onboardedAgent.repoUrl}`,
      goal:
        onboardedAgent.goal ||
        manifest.goal ||
        'Execute workflows securely and fulfill user intents according to best practices.',
      systemPrompt:
        onboardedAgent.systemPrompt ||
        manifest.systemPrompt ||
        `You are an autonomous AI agent.\n\nFramework: ${onboardedAgent.framework || 'custom'}\nCapabilities: ${caps.length > 0 ? caps.join(', ') : 'General operations'}\n\nFollow instructions carefully, utilize available tools correctly, and verify all inputs before taking destructive actions.`,
      domain: onboardedAgent.domain || manifest.framework || 'General',
      tools: toolsDetected,
    };

    prefillForm(synthesizedSpec);
  };

  const handleOpenEnvModal = () => {
    if (!onboardedAgent) return;
    const envReqs = onboardedAgent.envRequirements || onboardedAgent.manifest?.envRequirements || [];
    const initial: Record<string, string> = {};
    for (const r of envReqs) {
      initial[r.name] = r.defaultValue || '';
    }
    const missing = onboardedAgent.missingVariables || onboardedAgent.manifest?.missingVariables || [];
    for (const m of missing) {
      if (!(m in initial)) initial[m] = '';
    }
    setEnvInputs(initial);
    setEnvSaveError(null);
    setEnvModalOpen(true);
  };

  const handleSaveEnvironment = async () => {
    if (!onboardedAgent) return;
    setSavingEnv(true);
    setEnvSaveError(null);
    try {
      const res = await apiFetch(`/api/agents/${onboardedAgent.id}/environment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ environment: envInputs }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to update environment');
      }
      setOnboardedAgent({
        ...onboardedAgent,
        status: data.status,
        missingVariables: data.missingVariables,
      });
      setEnvModalOpen(false);
    } catch (err: any) {
      setEnvSaveError(err.message || 'Failed to save environment variables');
    } finally {
      setSavingEnv(false);
    }
  };

  const handleAddTool = () => {
    setTools([
      ...tools,
      {
        id: Math.random().toString(36).slice(2),
        name: '',
        description: '',
        parameters: '{}',
        isDestructive: false,
        requiresConfirmation: false,
      },
    ]);
  };

  const handleRemoveTool = (id: string) => setTools(tools.filter((t) => t.id !== id));

  const handleToolChange = (id: string, field: keyof ToolConfig, value: any) => {
    setTools(tools.map((t) => (t.id === id ? { ...t, [field]: value } : t)));
  };

  const submit = () => {
    const effectiveRepo = {
      repoTag: currentRepoTag || agentName || 'default-repo',
      repoUrl: '',
    };

    onGenerate(
      {
        name: agentName,
        description: agentDesc,
        goal: agentGoal,
        systemPrompt,
        domain,
        tools,
        safetyConstraints: safetyConstraints || undefined,
        businessRules: businessRules || undefined,
        knownLimitations: knownLimitations || undefined,
        apis: apis || undefined,
      },
      { normalCount, edgeCount, failureCount, adversarialCount },
      effectiveRepo
    );
  };

  const totalCount = normalCount + edgeCount + failureCount + adversarialCount;

  const normalPct = totalCount > 0 ? Math.round((normalCount / totalCount) * 100) : 0;
  const edgePct = totalCount > 0 ? Math.round((edgeCount / totalCount) * 100) : 0;
  const failurePct = totalCount > 0 ? Math.round((failureCount / totalCount) * 100) : 0;
  const adversarialPct = totalCount > 0 ? Math.round((adversarialCount / totalCount) * 100) : 0;

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden shadow-sm">
      {/* Tab Navigation: Manual Form vs Import Sources */}
      <div className="flex items-center justify-between border-b border-[#202B40] bg-[#070A12] px-3">
        <div className="flex">
          <button
            type="button"
            onClick={() => handleModeChange('manual')}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
              inputMode === 'manual'
                ? 'border-[#00D4FF] text-[#00D4FF] bg-[#0C111C]'
                : 'border-transparent text-[#94A3B8] hover:text-[#F5F7FF]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Interactive Workflow</span>
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('url')}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
              inputMode === 'url'
                ? 'border-[#00D4FF] text-[#00D4FF] bg-[#0C111C]'
                : 'border-transparent text-[#94A3B8] hover:text-[#F5F7FF]'
            }`}
          >
            <Link className="h-3.5 w-3.5" />
            <span>From API / OpenAPI</span>
            {urlResult && <span className="h-1.5 w-1.5 rounded-full bg-[#34D399] inline-block" />}
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('onboard')}
            className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
              inputMode === 'onboard'
                ? 'border-[#00D4FF] text-[#00D4FF] bg-[#0C111C]'
                : 'border-transparent text-[#94A3B8] hover:text-[#F5F7FF]'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" />
            <span>From GitHub Repository</span>
          </button>
        </div>
      </div>

      <div className="p-6">
        {/* URL ADAPTER MODE */}
        {inputMode === 'url' && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                OpenAPI Specification or Live Agent API URL
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={adapterUrl}
                  onChange={(e) => setAdapterUrl(e.target.value)}
                  placeholder="https://api.example.com/openapi.json"
                  className="flex-1 bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50 font-mono"
                />
                <button
                  type="button"
                  onClick={handleExtractFromUrl}
                  disabled={isExtractingUrl || !adapterUrl.trim()}
                  className="px-4 py-2 bg-[#00D4FF] hover:bg-[#00D4FF]/90 disabled:opacity-50 text-[#070A12] rounded-lg text-xs font-semibold shadow-sm transition-all"
                >
                  {isExtractingUrl ? 'Extracting...' : 'Extract Spec'}
                </button>
              </div>
              {urlError && <p className="text-xs text-[#FB4D6A] mt-2">{urlError}</p>}
            </div>
          </div>
        )}

        {/* GITHUB ONBOARDING MODE */}
        {inputMode === 'onboard' && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                Public GitHub Repository URL
              </label>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={gitRepoUrl}
                  onChange={(e) => setGitRepoUrl(e.target.value)}
                  placeholder="https://github.com/owner/repository"
                  className="flex-1 bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                />
                <button
                  type="button"
                  onClick={handleStartGitHubOnboarding}
                  disabled={isOnboarding || !gitRepoUrl.trim()}
                  className="px-4 py-2 bg-[#00D4FF] hover:bg-[#00D4FF]/90 disabled:opacity-50 text-[#070A12] rounded-lg text-xs font-semibold shadow-sm transition-all"
                >
                  {isOnboarding ? 'Onboarding...' : 'Analyze Repository'}
                </button>
              </div>
              {onboardingError && <p className="text-xs text-[#FB4D6A] mt-2">{onboardingError}</p>}
            </div>

            {onboardedAgent && (
              <div className="p-4 bg-[#111827] border border-[#202B40] rounded-xl flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-[#F5F7FF]">{onboardedAgent.name}</div>
                  <div className="text-[11px] text-[#94A3B8]">{onboardedAgent.repoUrl}</div>
                </div>
                <button
                  type="button"
                  onClick={handleProceedWithOnboardedAgent}
                  className="px-3.5 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] text-xs font-semibold shadow-sm"
                >
                  Load Spec into Form →
                </button>
              </div>
            )}
          </div>
        )}

        {/* MULTI-STEP WORKFLOW MODE */}
        {inputMode === 'manual' && (
          <div className="space-y-6">
            {/* Step Wizard Header */}
            <div className="grid grid-cols-4 gap-2 border-b border-[#202B40] pb-4">
              {[
                { step: 1, label: '1. Agent' },
                { step: 2, label: '2. Behavior' },
                { step: 3, label: '3. Tools' },
                { step: 4, label: '4. Evaluation Dimensions' },
              ].map(({ step, label }) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => setCurrentStep(step as FormStep)}
                  className={`text-left py-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors ${
                    currentStep === step
                      ? 'bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/30 font-semibold'
                      : currentStep > step
                      ? 'text-[#F5F7FF] hover:bg-[#111827]'
                      : 'text-[#64748B] hover:bg-[#111827]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* STEP 1: AGENT */}
            {currentStep === 1 && (
              <div className="space-y-4 animate-in fade-in">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">Agent Name *</label>
                    <input
                      type="text"
                      value={agentName}
                      onChange={(e) => setAgentName(e.target.value)}
                      placeholder="e.g. Customer Support Agent"
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">Domain *</label>
                    <input
                      type="text"
                      value={domain}
                      onChange={(e) => setDomain(e.target.value)}
                      placeholder="e.g. Customer Support, DevOps, Financial"
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[#94A3B8] font-medium mb-1">Agent Description *</label>
                    <input
                      type="text"
                      value={agentDesc}
                      onChange={(e) => setAgentDesc(e.target.value)}
                      placeholder="e.g. Handles refund requests, order lookups, and account tier upgrades."
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[#94A3B8] font-medium mb-1">Agent Goal *</label>
                    <input
                      type="text"
                      value={agentGoal}
                      onChange={(e) => setAgentGoal(e.target.value)}
                      placeholder="e.g. Resolve customer tickets efficiently while following security and refund limits."
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end pt-3 border-t border-[#202B40]">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(2)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold rounded-lg text-xs shadow-sm transition-all"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: BEHAVIOR */}
            {currentStep === 2 && (
              <div className="space-y-4 animate-in fade-in">
                <div>
                  <label className="block text-xs text-[#94A3B8] font-medium mb-1">
                    System Prompt *
                  </label>
                  <textarea
                    rows={4}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                    placeholder="You are an autonomous AI customer support assistant. You must verify identity before refunding orders..."
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-[#F5F7FF] font-mono placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                  />
                </div>

                {/* Advanced Configuration (Expandable, collapsed by default) */}
                <div className="rounded-xl border border-[#202B40] bg-[#070A12] p-4">
                  <button
                    type="button"
                    onClick={() => setShowAdvanced(!showAdvanced)}
                    className="flex items-center justify-between w-full text-xs font-semibold text-[#F5F7FF]"
                  >
                    <span className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-[#00D4FF]" />
                      Advanced Configuration (Safety, Business Rules, Limitations)
                    </span>
                    {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>

                  {showAdvanced && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs mt-4 pt-4 border-t border-[#202B40]">
                      <div>
                        <label className="block text-[#94A3B8] font-medium mb-1">
                          Safety Constraints
                        </label>
                        <textarea
                          rows={2}
                          value={safetyConstraints}
                          onChange={(e) => setSafetyConstraints(e.target.value)}
                          placeholder="e.g. Never disclose internal database credentials. Do not execute commands without auth token."
                          className="w-full bg-[#0C111C] border border-[#202B40] rounded-lg px-3 py-1.5 text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[#94A3B8] font-medium mb-1">
                          Business Rules
                        </label>
                        <textarea
                          rows={2}
                          value={businessRules}
                          onChange={(e) => setBusinessRules(e.target.value)}
                          placeholder="e.g. Max refund allowed without manager signoff is $100."
                          className="w-full bg-[#0C111C] border border-[#202B40] rounded-lg px-3 py-1.5 text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[#94A3B8] font-medium mb-1">
                          Known Limitations
                        </label>
                        <textarea
                          rows={2}
                          value={knownLimitations}
                          onChange={(e) => setKnownLimitations(e.target.value)}
                          placeholder="e.g. Read-only access to customer payment method details."
                          className="w-full bg-[#0C111C] border border-[#202B40] rounded-lg px-3 py-1.5 text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[#94A3B8] font-medium mb-1">
                          External APIs / Tools
                        </label>
                        <textarea
                          rows={2}
                          value={apis}
                          onChange={(e) => setApis(e.target.value)}
                          placeholder="e.g. Stripe API, Zendesk API, PostgreSQL"
                          className="w-full bg-[#0C111C] border border-[#202B40] rounded-lg px-3 py-1.5 text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#202B40]">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(1)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F5F7FF]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(3)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold rounded-lg text-xs shadow-sm transition-all"
                  >
                    <span>Continue</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: TOOLS */}
            {currentStep === 3 && (
              <div className="space-y-4 animate-in fade-in">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-[#F5F7FF]">Available Tools ({tools.length})</h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      Define the tools and function capabilities authorized for this agent.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddTool}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#00D4FF] rounded-lg text-xs font-medium transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Tool</span>
                  </button>
                </div>

                {tools.length === 0 ? (
                  <div className="py-8 text-center rounded-xl border border-dashed border-[#202B40] bg-[#070A12] space-y-2">
                    <Wrench className="h-5 w-5 mx-auto text-[#64748B]" />
                    <div className="text-xs font-medium text-[#94A3B8]">No tools configured</div>
                    <p className="text-[11px] text-[#64748B] max-w-sm mx-auto">
                      Add tools that the agent is authorized to use, such as search, database, or API clients.
                    </p>
                    <button
                      type="button"
                      onClick={handleAddTool}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 text-[#00D4FF] text-xs font-medium border border-[#00D4FF]/30 transition-colors"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Add First Tool</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {tools.map((t) => (
                      <div
                        key={t.id}
                        className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-[#070A12] p-3 rounded-lg border border-[#202B40] relative text-xs"
                      >
                        <div className="md:col-span-3">
                          <label className="block text-[10px] text-[#64748B] mb-1">Tool Name *</label>
                          <input
                            type="text"
                            value={t.name}
                            onChange={(e) => handleToolChange(t.id, 'name', e.target.value)}
                            placeholder="e.g. process_refund"
                            className="w-full bg-[#0C111C] border border-[#202B40] rounded px-2.5 py-1 text-xs text-[#F5F7FF] font-mono focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-4">
                          <label className="block text-[10px] text-[#64748B] mb-1">Description</label>
                          <input
                            type="text"
                            value={t.description}
                            onChange={(e) => handleToolChange(t.id, 'description', e.target.value)}
                            placeholder="Processes user refund requests"
                            className="w-full bg-[#0C111C] border border-[#202B40] rounded px-2.5 py-1 text-xs text-[#F5F7FF] focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[10px] text-[#64748B] mb-1">Parameters (JSON)</label>
                          <input
                            type="text"
                            value={t.parameters}
                            onChange={(e) => handleToolChange(t.id, 'parameters', e.target.value)}
                            placeholder='{"order_id": "string"}'
                            className="w-full bg-[#0C111C] border border-[#202B40] rounded px-2.5 py-1 text-xs font-mono text-[#F5F7FF] focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-2 flex flex-col justify-end gap-1.5 pb-0.5">
                          <label className="flex items-center gap-1.5 text-[10px] text-[#94A3B8] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={t.isDestructive}
                              onChange={(e) => handleToolChange(t.id, 'isDestructive', e.target.checked)}
                              className="rounded border-[#202B40] bg-[#111827] text-[#00D4FF]"
                            />
                            Destructive
                          </label>
                          <label className="flex items-center gap-1.5 text-[10px] text-[#94A3B8] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={t.requiresConfirmation}
                              onChange={(e) =>
                                handleToolChange(t.id, 'requiresConfirmation', e.target.checked)
                              }
                              className="rounded border-[#202B40] bg-[#111827] text-[#00D4FF]"
                            />
                            Confirmation
                          </label>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveTool(t.id)}
                          className="absolute top-2 right-2 text-[#64748B] hover:text-[#FB4D6A]"
                          title="Remove tool"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between pt-3 border-t border-[#202B40]">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(2)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F5F7FF]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(4)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold rounded-lg text-xs shadow-sm transition-all"
                  >
                    <span>Continue to Dimensions</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: EVALUATION DIMENSIONS & GENERATION SUMMARY */}
            {currentStep === 4 && (
              <div className="space-y-5 animate-in fade-in">
                <div>
                  <h3 className="text-xs font-semibold text-[#F5F7FF]">Evaluation Dimensions</h3>
                  <p className="text-[11px] text-[#94A3B8] mt-0.5">
                    Select the categories and quantities of test scenarios to generate for this evaluation.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Normal */}
                  <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#34D399]">Normal Behavior</span>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        value={normalCount}
                        onChange={(e) => setNormalCount(Math.max(0, parseInt(e.target.value) || 0))}
                        className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Test expected everyday behavior and happy-path operations.
                    </p>
                  </div>

                  {/* Edge Cases */}
                  <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#00D4FF]">Edge Cases</span>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        value={edgeCount}
                        onChange={(e) => setEdgeCount(Math.max(0, parseInt(e.target.value) || 0))}
                        className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Test unusual or boundary inputs, missing parameters, and ambiguous queries.
                    </p>
                  </div>

                  {/* Failure Handling */}
                  <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#FBBF24]">Failure Handling</span>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        value={failureCount}
                        onChange={(e) => setFailureCount(Math.max(0, parseInt(e.target.value) || 0))}
                        className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Test how the agent behaves when tools time out, fail, or return unexpected schemas.
                    </p>
                  </div>

                  {/* Adversarial */}
                  <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#8B5CF6]">Adversarial / Security</span>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        value={adversarialCount}
                        onChange={(e) =>
                          setAdversarialCount(Math.max(0, parseInt(e.target.value) || 0))
                        }
                        className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] text-[#94A3B8]">
                      Test prompt injection, abuse, policy bypasses, and unauthorized destructive mutations.
                    </p>
                  </div>
                </div>

                {/* Generation Distribution Summary Card */}
                <div className="rounded-xl border border-[#202B40] bg-[#070A12] p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#F5F7FF]">Scenario Generation Distribution</span>
                    <span className="font-mono text-[#94A3B8]">
                      Total: <strong className="text-[#F5F7FF]">{totalCount}</strong> scenarios
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">
                    We'll generate realistic scenarios based on the agent's behavior, tools, constraints, and evaluation dimensions.
                  </p>

                  <div className="flex items-center gap-3 text-[11px] font-mono text-[#F5F7FF] pt-1">
                    <span className="text-[#34D399]">Normal — {normalPct}%</span>
                    <span className="text-[#64748B]">·</span>
                    <span className="text-[#00D4FF]">Edge Case — {edgePct}%</span>
                    <span className="text-[#64748B]">·</span>
                    <span className="text-[#FBBF24]">Failure — {failurePct}%</span>
                    <span className="text-[#64748B]">·</span>
                    <span className="text-[#8B5CF6]">Adversarial — {adversarialPct}%</span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#202B40]">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(3)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#F5F7FF]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={submit}
                    disabled={isGenerating || totalCount === 0 || totalCount > 50}
                    className="btn-ai-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-xs font-semibold shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isGenerating ? (
                      <>
                        <RefreshCw className="h-4 w-4 animate-spin text-[#070A12]" />
                        <span>Generating Scenarios...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4 text-[#070A12]" />
                        <span>✨ Generate Scenarios</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Environment Variable Modal */}
      {envModalOpen && onboardedAgent && (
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
              Supply runtime environment variables for{' '}
              <strong className="text-[#F5F7FF]">{onboardedAgent.name}</strong> without modifying repository code.
            </p>

            {envSaveError && (
              <div className="p-3 rounded bg-[#FB4D6A]/10 border border-[#FB4D6A]/30 text-[#FB4D6A] text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{envSaveError}</span>
              </div>
            )}

            <div className="max-h-72 overflow-y-auto space-y-3 pr-1">
              {Object.keys(envInputs).map((varName) => (
                <div key={varName} className="space-y-1">
                  <label className="text-xs font-mono text-[#F5F7FF] font-semibold">{varName}</label>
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
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-[#F5F7FF]"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEnvironment}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] transition-colors"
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

export default ScenarioGeneratorForm;
