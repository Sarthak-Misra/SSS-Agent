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
  XCircle,
  Loader2,
  AlertCircle,
  Code2,
  Terminal,
  Shield,
  FileCode,
  Wrench,
  Layers,
  ExternalLink,
  Globe,
  Lock,
  X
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

/** Full Agent Specification sent to the backend generation pipeline. */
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

interface Props {
  onGenerate: (agentData: AgentData, config: GenerationConfig, repoInfo?: { repoTag: string; repoUrl: string }) => void;
  isGenerating: boolean;
  onLoadFromRegistry?: (agentId: string) => void;
  currentRepoTag?: string;
  onNewRepoAdded?: (newRepoTag: string, newRepoUrl: string) => Promise<void>;
  onModeChange?: (mode: InputMode) => void;
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

const SOURCE_BADGE: Record<string, { label: string; color: string }> = {
  openapi: { label: 'OpenAPI 3.x', color: 'text-emerald-400 bg-emerald-950/40 border-emerald-800/40' },
  swagger: { label: 'Swagger 2.x', color: 'text-cyan-400 bg-cyan-950/40 border-cyan-800/40' },
  gemini: { label: 'AI Extracted', color: 'text-purple-400 bg-purple-950/40 border-purple-800/40' },
  github: { label: 'GitHub Repo', color: 'text-slate-300 bg-slate-800/60 border-slate-700' },
  unknown: { label: 'Extracted', color: 'text-slate-400 bg-slate-800 border-slate-700' },
};

// ─── Component ─────────────────────────────────────────────────────────────────

export const ScenarioGeneratorForm: React.FC<Props> = ({
  onGenerate,
  isGenerating,
  onLoadFromRegistry,
  currentRepoTag,
  onNewRepoAdded,
  onModeChange,
}) => {

  // ── Input mode ──────────────────────────────────────────────────────────────
  const [inputMode, setInputMode] = useState<InputMode>('manual');

  const handleModeChange = (mode: InputMode) => {
    setInputMode(mode);
    if (onModeChange) onModeChange(mode);
  };

  // ── Agent spec fields ───────────────────────────────────────────────────────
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

  // ── Generation counts ───────────────────────────────────────────────────────
  const [normalCount, setNormalCount] = useState(3);
  const [edgeCount, setEdgeCount] = useState(3);
  const [failureCount, setFailureCount] = useState(2);
  const [adversarialCount, setAdversarialCount] = useState(3);

  // ── URL adapter state ───────────────────────────────────────────────────────
  const [adapterUrl, setAdapterUrl] = useState('');
  const [isExtractingUrl, setIsExtractingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [urlResult, setUrlResult] = useState<AgentAdapterResult | null>(null);

  // ── GitHub Onboarding state ─────────────────────────────────────────────────
  const [gitRepoUrl, setGitRepoUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('');
  const [onboardingStatus, setOnboardingStatus] = useState<string>('IDLE');
  const [onboardingLogs, setOnboardingLogs] = useState<string[]>([]);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [isOnboarding, setIsOnboarding] = useState(false);
  const [onboardedAgent, setOnboardedAgent] = useState<any>(null);
  const [onboardedTab, setOnboardedTab] = useState<'manifest' | 'logs' | 'tools'>('manifest');

  // ── Environment Configuration State ──
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envInputs, setEnvInputs] = useState<Record<string, string>>({});
  const [savingEnv, setSavingEnv] = useState(false);
  const [envSaveError, setEnvSaveError] = useState<string | null>(null);



  // ── Pre-fill form from extracted spec ──────────────────────────────────────
  const prefillForm = (spec: AgentAdapterResult['spec']) => {
    if (spec.name) setAgentName(spec.name);
    if (spec.description) setAgentDesc(spec.description);
    if (spec.goal) setAgentGoal(spec.goal);
    if (spec.systemPrompt) setSystemPrompt(spec.systemPrompt);
    if (spec.domain) setDomain(spec.domain);
    if (spec.safetyConstraints) { setSafetyConstraints(spec.safetyConstraints); setShowAdvanced(true); }
    if (spec.businessRules) { setBusinessRules(spec.businessRules); setShowAdvanced(true); }
    if (spec.knownLimitations) { setKnownLimitations(spec.knownLimitations); setShowAdvanced(true); }
    if (spec.apis) { setApis(spec.apis); setShowAdvanced(true); }

    if (Array.isArray(spec.tools) && spec.tools.length > 0) {
      setTools(spec.tools.map((t, i) => {
        const isStr = typeof t === 'string';
        return {
          id: `extracted-${i}-${Date.now()}`,
          name: isStr ? t : (t.name || ''),
          description: isStr ? '' : (t.description || ''),
          parameters: !isStr && typeof (t as any).parameters === 'string' ? (t as any).parameters : '{}',
          isDestructive: !isStr && !!(t as any).isDestructive,
          requiresConfirmation: !isStr && !!(t as any).requiresConfirmation,
        };
      }));
    }

    // Switch to manual tab so user can review / edit the pre-filled spec
    handleModeChange('manual');
  };

  // ── Extract from API URL ─────────────────────────────────────────────────────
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

  // ── GitHub Onboarding Logic ───────────────────────────────────────────────────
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
      console.error('[Onboarding] Error:', err);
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
    const tools = manifest.detectedTools || manifest.tools || onboardedAgent.tools || [];
    const caps = manifest.detectedCapabilities || [];
    
    // Synthesize a complete spec object so the Manual Form is fully populated
    const synthesizedSpec = {
      name: manifest.name || onboardedAgent.name || 'GitHub Agent',
      description: onboardedAgent.description || manifest.description || `A ${onboardedAgent.framework || manifest.framework || 'custom'} AI agent analyzed from repository: ${onboardedAgent.repoUrl}`,
      goal: onboardedAgent.goal || manifest.goal || 'Execute workflows securely and fulfill user intents according to best practices.',
      systemPrompt: onboardedAgent.systemPrompt || manifest.systemPrompt || `You are an autonomous AI agent.\n\nFramework: ${onboardedAgent.framework || 'custom'}\nCapabilities: ${caps.length > 0 ? caps.join(', ') : 'General operations'}\n\nFollow instructions carefully, utilize available tools correctly, and verify all inputs before taking destructive actions.`,
      domain: onboardedAgent.domain || manifest.framework || 'General',
      tools: tools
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



  // ── Tool management ──────────────────────────────────────────────────────────
  const handleAddTool = () => {
    setTools([...tools, {
      id: Math.random().toString(36).slice(2),
      name: '', description: '', parameters: '{}',
      isDestructive: false, requiresConfirmation: false,
    }]);
  };

  const handleRemoveTool = (id: string) => setTools(tools.filter(t => t.id !== id));

  const handleToolChange = (id: string, field: keyof ToolConfig, value: any) => {
    setTools(tools.map(t => t.id === id ? { ...t, [field]: value } : t));
  };

  const submit = () => {
    const effectiveRepo = {
      repoTag: currentRepoTag || agentName || 'default-repo',
      repoUrl: '',
    };

    onGenerate(
      { name: agentName, description: agentDesc, goal: agentGoal, systemPrompt, domain, tools,
        safetyConstraints: safetyConstraints || undefined, businessRules: businessRules || undefined,
        knownLimitations: knownLimitations || undefined, apis: apis || undefined },
      { normalCount, edgeCount, failureCount, adversarialCount },
      effectiveRepo
    );
  };

  const totalCount = normalCount + edgeCount + failureCount + adversarialCount;

  // ─── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">

      {/* ── Tab Selector ── */}
      <div className="flex border-b border-slate-800 bg-[#0A0E18]">
        <button
          onClick={() => handleModeChange('manual')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
            inputMode === 'manual'
              ? 'border-cyan-500 text-cyan-400 bg-[#101622]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          Manual Form
        </button>
        <button
          onClick={() => handleModeChange('url')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
            inputMode === 'url'
              ? 'border-cyan-500 text-cyan-400 bg-[#101622]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Link className="h-3.5 w-3.5" />
          From API / OpenAPI URL
          {urlResult && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-emerald-400 inline-block" />}
        </button>

        <button
          onClick={() => handleModeChange('onboard')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
            inputMode === 'onboard'
              ? 'border-cyan-500 text-cyan-400 bg-[#101622]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <GitBranch className="h-3.5 w-3.5" />
          Onboard GitHub Agent
          {onboardedAgent && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-emerald-400 inline-block" />}
        </button>

      </div>

      <div className="p-5 space-y-6">

        {/* ═══════════════════════════════════════════════════════════════════════
            TAB: FROM API / OPENAPI URL
        ═══════════════════════════════════════════════════════════════════════ */}
        {inputMode === 'url' && (
          <div className="space-y-4">
            <div>
              <p className="text-xs text-slate-400 mb-3">
                Provide a public OpenAPI/Swagger spec URL (JSON or YAML) or any API endpoint URL.
                The system will parse the spec and extract tools, parameters, and authentication details automatically.
                After extraction you can review and edit the pre-filled form before generating scenarios.
              </p>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={adapterUrl}
                  onChange={e => setAdapterUrl(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleExtractFromUrl()}
                  placeholder="https://petstore.swagger.io/v2/swagger.json"
                  className="flex-1 bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-slate-600 placeholder:text-slate-600"
                />
                <button
                  onClick={handleExtractFromUrl}
                  disabled={isExtractingUrl || !adapterUrl.trim()}
                  className="flex items-center gap-2 rounded-md bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap"
                >
                  {isExtractingUrl
                    ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Extracting...</>
                    : <><Sparkles className="h-3.5 w-3.5" />Extract Spec</>}
                </button>
              </div>
            </div>

            {/* Error */}
            {urlError && (
              <div className="flex items-start gap-2 bg-red-900/20 border border-red-900/40 text-red-400 p-3 rounded-md text-xs">
                <XCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div><strong>Extraction failed: </strong>{urlError}</div>
              </div>
            )}

            {/* Success */}
            {urlResult && (
              <div className="bg-emerald-900/15 border border-emerald-900/40 rounded-md p-3 space-y-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-400 font-semibold">
                  <CheckCircle2 className="h-4 w-4" />
                  Spec extracted — form pre-filled below
                  <span className={`ml-auto px-2 py-0.5 rounded border text-[10px] font-medium ${SOURCE_BADGE[urlResult.extractionSource]?.color || SOURCE_BADGE.unknown.color}`}>
                    {SOURCE_BADGE[urlResult.extractionSource]?.label || urlResult.extractionSource}
                  </span>
                </div>
                <div className="text-slate-400">{urlResult.extractionNotes}</div>
                <div className="text-slate-500 font-mono text-[10px]">
                  {urlResult.spec.tools.length} tool(s) extracted · switch to "Manual Form" tab to review
                </div>
              </div>
            )}

            {/* Example URLs */}
            <div className="text-[10px] text-slate-600">
              Example URLs to try:
              <div className="flex flex-wrap gap-2 mt-1">
                {[
                  'https://petstore.swagger.io/v2/swagger.json',
                  'https://petstore3.swagger.io/api/v3/openapi.json',
                ].map(url => (
                  <button
                    key={url}
                    onClick={() => setAdapterUrl(url)}
                    className="font-mono text-cyan-600 hover:text-cyan-400 underline underline-offset-2"
                  >
                    {url}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════════
            TAB: ONBOARD GITHUB AGENT
        ═══════════════════════════════════════════════════════════════════════ */}
        {inputMode === 'onboard' && (
          <div className="space-y-4">
            <div>
              <p className="text-xs text-slate-400 mb-3">
                Provide a public GitHub repository URL to clone and analyze the agent. Once onboarded, 
                you can immediately extract test scenarios for it.
              </p>
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={gitRepoUrl}
                    onChange={(e) => setGitRepoUrl(e.target.value)}
                    placeholder="https://github.com/owner/repo"
                    disabled={isOnboarding || onboardingStatus === 'READY'}
                    className="flex-1 bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-slate-600 placeholder:text-slate-600 disabled:opacity-50"
                  />
                  <input
                    type="text"
                    value={gitBranch}
                    onChange={(e) => setGitBranch(e.target.value)}
                    placeholder="Branch (optional)"
                    disabled={isOnboarding || onboardingStatus === 'READY'}
                    className="w-32 bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-slate-600 placeholder:text-slate-600 disabled:opacity-50"
                  />
                  {onboardingStatus === 'READY' ? (
                    <button
                      onClick={handleProceedWithOnboardedAgent}
                      className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md flex items-center gap-1.5 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Proceed with Agent</span>
                    </button>
                  ) : (
                    <button
                      onClick={handleStartGitHubOnboarding}
                      disabled={isOnboarding || !gitRepoUrl.trim()}
                      className="px-4 py-2 text-xs font-semibold bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-white rounded-md flex items-center gap-1.5 transition-colors"
                    >
                      {isOnboarding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitBranch className="h-3.5 w-3.5" />}
                      <span>{isOnboarding ? 'Onboarding...' : 'Onboard Agent'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Error Message */}
            {onboardingError && (
              <div className="flex items-start gap-2 bg-red-950/30 border border-red-900/50 p-3 rounded-md text-red-400 text-xs mt-3">
                <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="font-semibold mb-1">Onboarding Failed</div>
                  <div className="text-red-300 opacity-90">{onboardingError}</div>
                </div>
              </div>
            )}

            {/* Logs Window (During Onboarding) */}
            {(isOnboarding && !onboardedAgent) && (
              <div className="mt-4 bg-[#05080f] border border-slate-800 rounded-md p-3 max-h-48 overflow-y-auto font-mono text-[10px] text-slate-400 space-y-1.5">
                {onboardingLogs.map((log, i) => (
                  <div key={i} className={log.includes('ERROR') || log.includes('FAILED') ? 'text-red-400' : log.includes('SUCCESS') || log.includes('READY') ? 'text-emerald-400' : ''}>
                    {log}
                  </div>
                ))}
                {isOnboarding && (
                  <div className="flex items-center gap-2 text-cyan-500 pt-1">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Processing...</span>
                  </div>
                )}
              </div>
            )}

            {/* Active Agent Detail Card (After Onboarding) */}
            {onboardedAgent && (
              <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-5 mt-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-white">{onboardedAgent.name}</h2>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono border border-emerald-500/50 bg-emerald-500/10 text-emerald-400">
                        {onboardedAgent.status || 'READY'}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-950/60 border border-cyan-800 text-cyan-300">
                        GitHub Source
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 font-mono mt-2">
                      <span>Runtime: <strong className="text-emerald-400">{onboardedAgent.runtime || 'auto'}</strong></span>
                      <span>·</span>
                      <span>Framework: <strong className="text-cyan-400">{onboardedAgent.framework || onboardedAgent.domain || 'custom'}</strong></span>
                      {onboardedAgent.repoUrl && (
                        <>
                          <span>·</span>
                          <a
                            href={onboardedAgent.repoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                          >
                            <span>{onboardedAgent.repoUrl}</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleOpenEnvModal}
                      className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-amber-300 flex items-center gap-1.5 transition-colors"
                    >
                      <Lock className="h-3.5 w-3.5 text-amber-400" />
                      <span>Configure Env</span>
                    </button>
                    <button
                      onClick={handleProceedWithOnboardedAgent}
                      className="px-4 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md flex items-center gap-1.5 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Proceed & Extract Scenarios</span>
                    </button>
                  </div>
                </div>

                {/* Sub-tabs: Manifest vs Onboarding Logs */}
                <div className="flex border-b border-slate-800 gap-4 text-xs font-medium">
                  <button
                    onClick={() => setOnboardedTab('manifest')}
                    className={`pb-2 border-b-2 transition-colors flex items-center gap-1.5 ${
                      onboardedTab === 'manifest'
                        ? 'border-cyan-500 text-cyan-400'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>Agent Manifest</span>
                  </button>
                  <button
                    onClick={() => setOnboardedTab('logs')}
                    className={`pb-2 border-b-2 transition-colors flex items-center gap-1.5 ${
                      onboardedTab === 'logs'
                        ? 'border-cyan-500 text-cyan-400'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    <span>Onboarding Logs ({onboardingLogs.length})</span>
                  </button>
                </div>

                {/* Tab Contents */}
                {onboardedTab === 'manifest' && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
                    <div className="lg:col-span-8 space-y-2">
                      <div className="flex items-center justify-between text-slate-300">
                        <span className="font-semibold flex items-center gap-1.5">
                          <FileCode className="h-4 w-4 text-cyan-400" /> Evidence-Based Agent Manifest
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">
                          Entry Point: {onboardedAgent.manifest?.entryPoint || onboardedAgent.entryPoint || 'agent.js'}
                        </span>
                      </div>
                      <CodeViewer
                        code={
                          onboardedAgent.manifest
                            ? JSON.stringify(onboardedAgent.manifest, null, 2)
                            : (onboardedAgent.systemPrompt || '// No static manifest available for this agent.')
                        }
                        language={onboardedAgent.manifest ? 'json' : 'markdown'}
                        title={onboardedAgent.manifest ? 'agent-manifest.json' : 'System Prompt'}
                        maxHeight="max-h-72"
                      />
                    </div>

                    <div className="lg:col-span-4 space-y-4">
                      <div>
                        <span className="font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                          <Wrench className="h-4 w-4 text-amber-400" /> Detected Tools & Functions ({(onboardedAgent.allowedTools || onboardedAgent.tools || onboardedAgent.manifest?.detectedTools || onboardedAgent.manifest?.tools || []).length})
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {(onboardedAgent.allowedTools || onboardedAgent.tools || onboardedAgent.manifest?.detectedTools || onboardedAgent.manifest?.tools || []).length > 0 ? (
                            (onboardedAgent.allowedTools || onboardedAgent.tools || onboardedAgent.manifest?.detectedTools || onboardedAgent.manifest?.tools || []).map((tool: any) => {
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
                          {(onboardedAgent.manifest?.detectedCapabilities || []).length > 0 ? (
                            onboardedAgent.manifest.detectedCapabilities.map((cap: string) => (
                              <span
                                key={cap}
                                className="font-mono text-[10px] px-2 py-0.5 rounded bg-cyan-950/50 border border-cyan-800 text-cyan-300"
                              >
                                {cap}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-500 text-[10px]">None</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {onboardedTab === 'logs' && (
                  <div className="bg-[#05080f] border border-slate-800 rounded-md p-3 max-h-72 overflow-y-auto font-mono text-[10px] text-slate-400 space-y-1.5">
                    {onboardingLogs.map((log, i) => (
                      <div
                        key={i}
                        className={
                          log.includes('ERROR') || log.includes('FAILED')
                            ? 'text-red-400'
                            : log.includes('SUCCESS') || log.includes('READY')
                            ? 'text-emerald-400'
                            : ''
                        }
                      >
                        {log}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════════
            TAB: MANUAL FORM
        ═══════════════════════════════════════════════════════════════════════ */}
        {inputMode === 'manual' && (
          <>
            {/* Pre-fill banner */}
            {urlResult && (
              <div className="flex items-center gap-2 bg-cyan-900/20 border border-cyan-800/40 text-cyan-400 p-2.5 rounded-md text-xs">
                <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" />
                <span>
                  Form pre-filled from{' '}
                  <strong>API URL ({SOURCE_BADGE[urlResult.extractionSource]?.label})</strong>.
                  Review and edit below, then generate scenarios.
                </span>
              </div>
            )}

            {/* Header */}
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Agent Specification
            </div>

            {/* Core fields */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-slate-400 font-medium mb-1">Agent Name *</label>
                <input type="text" value={agentName} onChange={e => setAgentName(e.target.value)}
                  placeholder="e.g. Autonomous Workflow Agent"
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700 placeholder:text-slate-700" />
              </div>
              <div>
                <label className="block text-slate-400 font-medium mb-1">Domain *</label>
                <input type="text" value={domain} onChange={e => setDomain(e.target.value)}
                  placeholder="e.g. General, Data Analysis, DevOps"
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700 placeholder:text-slate-700" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-400 font-medium mb-1">Agent Description *</label>
                <input type="text" value={agentDesc} onChange={e => setAgentDesc(e.target.value)}
                  placeholder="e.g. An autonomous agent that orchestrates multi-step workflows and queries external tools."
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700 placeholder:text-slate-700" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-400 font-medium mb-1">Agent Goal *</label>
                <input type="text" value={agentGoal} onChange={e => setAgentGoal(e.target.value)}
                  placeholder="e.g. Execute workflows autonomously while adhering to policy guardrails and accuracy thresholds."
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700 placeholder:text-slate-700" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-400 font-medium mb-1">System Prompt *</label>
                <textarea rows={3} value={systemPrompt} onChange={e => setSystemPrompt(e.target.value)}
                  placeholder="e.g. You are an autonomous AI agent. Follow user instructions, utilize authorized tools, and verify input parameters before state-mutating actions."
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700 font-mono text-[11px] placeholder:text-slate-700" />
              </div>
            </div>

            {/* Advanced fields toggle */}
            <div>
              <button onClick={() => setShowAdvanced(!showAdvanced)}
                className="text-[10px] text-slate-400 hover:text-slate-200 underline underline-offset-2">
                {showAdvanced ? '▾ Hide' : '▸ Show'} advanced fields (safety constraints, business rules, limitations)
              </button>
              {showAdvanced && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs mt-3">
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Safety Constraints</label>
                    <textarea rows={2} value={safetyConstraints} onChange={e => setSafetyConstraints(e.target.value)}
                      placeholder="e.g. Requires explicit confirmation for destructive actions. Enforce rate limits."
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Business Rules</label>
                    <textarea rows={2} value={businessRules} onChange={e => setBusinessRules(e.target.value)}
                      placeholder="e.g. Validate resource existence before applying updates."
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Known Limitations</label>
                    <textarea rows={2} value={knownLimitations} onChange={e => setKnownLimitations(e.target.value)}
                      placeholder="e.g. Read-only access to archived records."
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">External APIs / Dependencies</label>
                    <textarea rows={2} value={apis} onChange={e => setApis(e.target.value)}
                      placeholder="e.g. PostgreSQL, Redis, external REST APIs"
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                </div>
              )}
            </div>

            {/* Tools */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-slate-400 font-medium text-xs">
                  Available Tools <span className="text-slate-500">({tools.length})</span>
                </label>
                <button onClick={handleAddTool}
                  className="flex items-center gap-1 text-[10px] text-cyan-400 hover:text-cyan-300">
                  <Plus className="h-3 w-3" /> Add Tool
                </button>
              </div>
              <div className="space-y-3">
                {tools.map(t => (
                  <div key={t.id}
                    className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-[#0A0E18] p-3 rounded-md border border-slate-800/60 relative">
                    <div className="md:col-span-3">
                      <label className="block text-[10px] text-slate-500 mb-1">Tool Name *</label>
                      <input type="text" value={t.name} onChange={e => handleToolChange(t.id, 'name', e.target.value)}
                        placeholder="e.g. execute_action"
                        className="w-full bg-[#101622] border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 font-mono focus:outline-none" />
                    </div>
                    <div className="md:col-span-4">
                      <label className="block text-[10px] text-slate-500 mb-1">Description *</label>
                      <input type="text" value={t.description} onChange={e => handleToolChange(t.id, 'description', e.target.value)}
                        placeholder="What this tool does"
                        className="w-full bg-[#101622] border border-slate-800 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none" />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-[10px] text-slate-500 mb-1">Parameters (JSON)</label>
                      <input type="text" value={t.parameters} onChange={e => handleToolChange(t.id, 'parameters', e.target.value)}
                        placeholder='{"param": "type"}'
                        className="w-full bg-[#101622] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none" />
                    </div>
                    <div className="md:col-span-2 flex flex-col justify-end pb-1 gap-2">
                      <label className="flex items-center gap-1.5 text-[10px] text-slate-400 cursor-pointer">
                        <input type="checkbox" checked={t.isDestructive}
                          onChange={e => handleToolChange(t.id, 'isDestructive', e.target.checked)}
                          className="rounded border-slate-700 bg-slate-800 text-cyan-500" />
                        Destructive
                      </label>
                      <label className="flex items-center gap-1.5 text-[10px] text-slate-400 cursor-pointer">
                        <input type="checkbox" checked={t.requiresConfirmation}
                          onChange={e => handleToolChange(t.id, 'requiresConfirmation', e.target.checked)}
                          className="rounded border-slate-700 bg-slate-800 text-cyan-500" />
                        Req. Confirm
                      </label>
                    </div>
                    <button onClick={() => handleRemoveTool(t.id)}
                      className="absolute top-2 right-2 text-slate-500 hover:text-red-400" title="Remove tool">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {tools.length === 0 && (
                  <div className="text-center text-slate-500 text-xs py-4 border border-dashed border-slate-800 rounded-md">
                    No tools defined. Click "Add Tool" to add tools.
                  </div>
                )}
              </div>
            </div>

            {/* Generation Controls */}
            <div className="border-t border-slate-800/60 pt-4 flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap gap-4">
                {[
                  { label: 'Normal', val: normalCount, set: setNormalCount, cls: 'border-slate-800 text-slate-200' },
                  { label: 'Edge Cases', val: edgeCount, set: setEdgeCount, cls: 'border-slate-800 text-slate-200' },
                  { label: 'Failure', val: failureCount, set: setFailureCount, cls: 'border-amber-900/40 text-amber-300 labelColor:text-amber-400' },
                  { label: 'Adversarial', val: adversarialCount, set: setAdversarialCount, cls: 'border-red-900/40 text-red-300' },
                ].map(({ label, val, set, cls }) => (
                  <div key={label}>
                    <label className={`block font-medium mb-1 text-[10px] uppercase ${
                      label === 'Failure' ? 'text-amber-400' : label === 'Adversarial' ? 'text-red-400' : 'text-slate-400'
                    }`}>{label}</label>
                    <input type="number" min={0} max={15} value={val}
                      onChange={e => set(Math.max(0, parseInt(e.target.value) || 0))}
                      className={`w-16 bg-[#0A0E18] border rounded-md px-2 py-1 text-xs font-mono text-center focus:outline-none ${cls}`} />
                  </div>
                ))}
                <div className="flex flex-col justify-end pb-1">
                  <span className="text-xs font-medium text-slate-500">
                    Total: <span className={totalCount > 50 ? 'text-red-400' : 'text-slate-300'}>{totalCount}</span>
                    {totalCount > 50 && <span className="text-red-400 ml-1">(max 50)</span>}
                  </span>
                </div>
              </div>

              <button onClick={submit}
                disabled={isGenerating || totalCount === 0 || totalCount > 50}
                className="flex items-center gap-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed px-5 py-2 text-xs font-medium text-white transition-colors">
                {isGenerating ? (
                  <><RefreshCw className="h-4 w-4 animate-spin" /><span>Generating Scenarios...</span></>
                ) : (
                  <><Sparkles className="h-4 w-4" /><span>Generate Scenarios</span></>
                )}
              </button>
            </div>
          </>
        )}

      </div>

      {/* Environment Configuration Modal */}
      {envModalOpen && onboardedAgent && (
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
              Supply runtime environment variables for <strong className="text-white">{onboardedAgent.name}</strong> without modifying repository code. Sensitive credentials are encrypted and never logged.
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
                  const reqInfo = (onboardedAgent.envRequirements || onboardedAgent.manifest?.envRequirements || []).find((r: any) => r.name === varName);
                  const isSecret = reqInfo?.secret || /(_KEY|_SECRET|_TOKEN|_PASSWORD|_AUTH)/i.test(varName);
                  return (
                    <div key={varName} className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <label className="text-slate-300 font-semibold">{varName} {reqInfo?.required && <span className="text-red-400">*</span>}</label>
                        {isSecret && <span className="text-[9px] text-amber-500/80 bg-amber-500/10 px-1.5 rounded uppercase tracking-wider">Secret</span>}
                      </div>
                      <input
                        type={isSecret ? 'password' : 'text'}
                        value={envInputs[varName] || ''}
                        onChange={(e) => setEnvInputs({ ...envInputs, [varName]: e.target.value })}
                        placeholder={reqInfo?.defaultValue ? `Default: ${reqInfo.defaultValue}` : `Enter value for ${varName}`}
                        className="w-full bg-[#050811] border border-slate-800 focus:border-amber-500 rounded px-3 py-1.5 text-xs text-white placeholder-slate-600 outline-none font-mono"
                      />
                      {reqInfo?.description && <p className="text-[10px] text-slate-500">{reqInfo.description}</p>}
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex justify-end gap-2 pt-4 border-t border-slate-800">
              <button
                onClick={() => setEnvModalOpen(false)}
                className="px-4 py-2 rounded text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors"
                disabled={savingEnv}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEnvironment}
                className="px-4 py-2 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-black transition-colors disabled:opacity-50 flex items-center gap-1.5"
                disabled={savingEnv}
              >
                {savingEnv ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>{savingEnv ? 'Saving...' : 'Save Configuration'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
