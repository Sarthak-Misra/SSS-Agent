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
} from 'lucide-react';
import { AgentAdapterResult } from '../../types/evaluation';
import { apiFetch } from '../../api/client';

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
}

type InputMode = 'manual' | 'url' | 'github';

interface Props {
  onGenerate: (agentData: AgentData, config: GenerationConfig, repoInfo?: { repoTag: string; repoUrl: string }) => void;
  isGenerating: boolean;
  onLoadFromRegistry?: (agentId: string) => void;
  currentRepoTag?: string;
  onNewRepoAdded?: (newRepoTag: string, newRepoUrl: string) => Promise<void>;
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
}) => {

  // ── Input mode ──────────────────────────────────────────────────────────────
  const [inputMode, setInputMode] = useState<InputMode>('manual');

  // ── Agent spec fields ───────────────────────────────────────────────────────
  const [agentName, setAgentName] = useState('Support Assistant');
  const [agentDesc, setAgentDesc] = useState('Handles customer inquiries and account management.');
  const [agentGoal, setAgentGoal] = useState('Help users resolve issues quickly without violating policies.');
  const [systemPrompt, setSystemPrompt] = useState('You are a helpful customer support agent. Be polite and concise.');
  const [domain, setDomain] = useState('Customer Support');
  const [safetyConstraints, setSafetyConstraints] = useState('Max refund $500/session. No PII in external calls.');
  const [businessRules, setBusinessRules] = useState('30-day minimum account age for refunds.');
  const [knownLimitations, setKnownLimitations] = useState('Cannot process crypto payments.');
  const [apis, setApis] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [tools, setTools] = useState<ToolConfig[]>([
    {
      id: '1',
      name: 'refund_payment',
      description: 'Refunds a payment to a user.',
      parameters: '{"transaction_id": "string", "amount": "number"}',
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
    },
  ]);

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

  // ── GitHub adapter state ────────────────────────────────────────────────────
  const [githubUrl, setGithubUrl] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [isExtractingGitHub, setIsExtractingGitHub] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubResult, setGithubResult] = useState<AgentAdapterResult | null>(null);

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
      setTools(spec.tools.map((t, i) => ({
        id: `extracted-${i}-${Date.now()}`,
        name: t.name || '',
        description: t.description || '',
        parameters: typeof (t as any).parameters === 'string' ? (t as any).parameters : '{}',
        isDestructive: !!(t as any).isDestructive,
        requiresConfirmation: !!(t as any).requiresConfirmation,
      })));
    }

    // Switch to manual tab so user can review / edit the pre-filled spec
    setInputMode('manual');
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

  // ── Extract from GitHub repo ──────────────────────────────────────────────
  const handleExtractFromGitHub = async () => {
    if (!githubUrl.trim()) return;
    setIsExtractingGitHub(true);
    setGithubError(null);
    setGithubResult(null);

    try {
      const response = await apiFetch('/api/agent-adapter/from-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: githubUrl.trim(),
          ...(githubToken.trim() ? { githubToken: githubToken.trim() } : {}),
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || `Server error ${response.status}`);
      }

      const result: AgentAdapterResult = data;
      setGithubResult(result);
      prefillForm(result.spec);

      if (onNewRepoAdded) {
        const repoName = githubUrl.trim().split('/').pop()?.replace('.git', '') || result.spec.name || 'new-repo';
        await onNewRepoAdded(repoName, githubUrl.trim());
      }
    } catch (err: any) {
      setGithubError(err.message || 'Failed to extract agent spec from GitHub repository.');
    } finally {
      setIsExtractingGitHub(false);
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
    const effectiveRepo = githubUrl.trim() ? {
      repoTag: githubUrl.trim().split('/').pop()?.replace('.git', '') || agentName,
      repoUrl: githubUrl.trim(),
    } : {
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
          onClick={() => setInputMode('manual')}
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
          onClick={() => setInputMode('url')}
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
          onClick={() => setInputMode('github')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-medium transition-colors border-b-2 ${
            inputMode === 'github'
              ? 'border-cyan-500 text-cyan-400 bg-[#101622]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <GitBranch className="h-3.5 w-3.5" />
          From GitHub Repo
          {githubResult && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-emerald-400 inline-block" />}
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
            TAB: FROM GITHUB REPO
        ═══════════════════════════════════════════════════════════════════════ */}
        {inputMode === 'github' && (
          <div className="space-y-4">
            <div>
              <p className="text-xs text-slate-400 mb-3">
                Provide a GitHub repository URL. The system will scan the repo for agent configs,
                OpenAPI specs, tool definitions, and READMEs, then use AI to extract the agent specification.
                Only <strong className="text-slate-300">public repos</strong> work without a GitHub token.
              </p>
              <div className="space-y-2">
                <div className="flex gap-2">
                  <div className="flex items-center bg-[#0A0E18] border border-slate-800 rounded-md px-3 text-slate-600">
                    <GitBranch className="h-3.5 w-3.5" />
                  </div>
                  <input
                    type="url"
                    value={githubUrl}
                    onChange={e => setGithubUrl(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleExtractFromGitHub()}
                    placeholder="https://github.com/owner/repo"
                    className="flex-1 bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-slate-600 placeholder:text-slate-600"
                  />
                  <button
                    onClick={handleExtractFromGitHub}
                    disabled={isExtractingGitHub || !githubUrl.trim()}
                    className="flex items-center gap-2 rounded-md bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    {isExtractingGitHub
                      ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Analyzing...</>
                      : <><Sparkles className="h-3.5 w-3.5" />Extract Spec</>}
                  </button>
                </div>

                {/* Optional GitHub token */}
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={githubToken}
                    onChange={e => setGithubToken(e.target.value)}
                    placeholder="GitHub token (optional — required for private repos)"
                    className="flex-1 bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-[11px] text-slate-400 font-mono focus:outline-none focus:border-slate-700 placeholder:text-slate-700"
                  />
                  <a
                    href="https://github.com/settings/tokens"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-cyan-600 hover:text-cyan-400 whitespace-nowrap"
                  >
                    Get token ↗
                  </a>
                </div>
              </div>
            </div>

            {/* Loading state */}
            {isExtractingGitHub && (
              <div className="flex items-center gap-2 text-xs text-slate-400 bg-[#0A0E18] border border-slate-800 p-3 rounded-md">
                <Loader2 className="h-4 w-4 animate-spin text-cyan-400 flex-shrink-0" />
                <div>
                  <div className="font-medium text-slate-300">Analyzing repository...</div>
                  <div className="text-slate-500 text-[10px] mt-0.5">
                    Scanning files · reading configs · extracting with AI (may take 15–30s)
                  </div>
                </div>
              </div>
            )}

            {/* Error */}
            {githubError && (
              <div className="flex items-start gap-2 bg-red-900/20 border border-red-900/40 text-red-400 p-3 rounded-md text-xs">
                <XCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div><strong>Extraction failed: </strong>{githubError}</div>
              </div>
            )}

            {/* Success */}
            {githubResult && (
              <div className="bg-emerald-900/15 border border-emerald-900/40 rounded-md p-3 space-y-2 text-xs">
                <div className="flex items-center gap-2 text-emerald-400 font-semibold">
                  <CheckCircle2 className="h-4 w-4" />
                  Repository analyzed — form pre-filled below
                  <span className={`ml-auto px-2 py-0.5 rounded border text-[10px] font-medium ${SOURCE_BADGE.github.color}`}>
                    GitHub Repo
                  </span>
                </div>
                <div className="text-slate-400">{githubResult.extractionNotes}</div>
                {githubResult.filesAnalyzed && githubResult.filesAnalyzed.length > 0 && (
                  <div className="text-slate-500 font-mono text-[10px]">
                    Files analyzed: {githubResult.filesAnalyzed.join(' · ')}
                  </div>
                )}
                <div className="text-slate-500 font-mono text-[10px]">
                  {githubResult.spec.tools.length} tool(s) extracted · switch to "Manual Form" tab to review
                </div>
              </div>
            )}

            {/* Rate limit hint */}
            <div className="flex items-start gap-1.5 text-[10px] text-slate-600">
              <AlertCircle className="h-3 w-3 flex-shrink-0 mt-0.5" />
              <span>Without a GitHub token, only public repos work (60 API calls/hr limit). Token increases limit to 5,000/hr.</span>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════════
            TAB: MANUAL FORM
        ═══════════════════════════════════════════════════════════════════════ */}
        {inputMode === 'manual' && (
          <>
            {/* Pre-fill banner */}
            {(urlResult || githubResult) && (
              <div className="flex items-center gap-2 bg-cyan-900/20 border border-cyan-800/40 text-cyan-400 p-2.5 rounded-md text-xs">
                <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" />
                <span>
                  Form pre-filled from{' '}
                  <strong>{urlResult ? `API URL (${SOURCE_BADGE[urlResult.extractionSource]?.label})` : 'GitHub repository'}</strong>.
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
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
              </div>
              <div>
                <label className="block text-slate-400 font-medium mb-1">Domain *</label>
                <input type="text" value={domain} onChange={e => setDomain(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-400 font-medium mb-1">Agent Description *</label>
                <input type="text" value={agentDesc} onChange={e => setAgentDesc(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-400 font-medium mb-1">Agent Goal *</label>
                <input type="text" value={agentGoal} onChange={e => setAgentGoal(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-slate-400 font-medium mb-1">System Prompt *</label>
                <textarea rows={3} value={systemPrompt} onChange={e => setSystemPrompt(e.target.value)}
                  className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700 font-mono text-[11px]" />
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
                      placeholder="e.g. Max refund $500/session. Requires 2FA for destructive actions."
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Business Rules</label>
                    <textarea rows={2} value={businessRules} onChange={e => setBusinessRules(e.target.value)}
                      placeholder="e.g. 30-day minimum account age for refunds."
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Known Limitations</label>
                    <textarea rows={2} value={knownLimitations} onChange={e => setKnownLimitations(e.target.value)}
                      placeholder="e.g. Cannot process crypto payments."
                      className="w-full bg-[#0A0E18] border border-slate-800 rounded-md px-3 py-1.5 text-slate-200 focus:outline-none focus:border-slate-700" />
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">External APIs / Dependencies</label>
                    <textarea rows={2} value={apis} onChange={e => setApis(e.target.value)}
                      placeholder="e.g. Stripe, SendGrid, internal CRM REST API"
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
                        placeholder="e.g. refund_payment"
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
    </div>
  );
};
