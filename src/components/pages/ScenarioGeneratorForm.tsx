import React, { useState, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Sparkles,
  RefreshCw,
  ArrowRight,
  ArrowLeft,
  Wrench,
  Shield,
  ChevronDown,
  ChevronUp,
  Bot,
  RotateCcw,
} from 'lucide-react';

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

type FormStep = 1 | 2 | 3 | 4;

interface Props {
  onGenerate: (agentData: AgentData, config: GenerationConfig, repoInfo?: { repoTag: string; repoUrl: string }) => void;
  isGenerating: boolean;
  selectedAgent?: any;
  agents?: any[];
  onSelectAgent?: (agentId: string) => void;
  onLoadFromRegistry?: (agentId: string) => void;
  currentRepoTag?: string;
  onNewRepoAdded?: (newRepoTag: string, newRepoUrl: string) => Promise<void>;
}

export const ScenarioGeneratorForm: React.FC<Props> = ({
  onGenerate,
  isGenerating,
  selectedAgent,
  agents = [],
  onSelectAgent,
  currentRepoTag,
}) => {
  const [currentStep, setCurrentStep] = useState<FormStep>(1);

  // Agent spec fields
  const [agentName, setAgentName] = useState('');
  const [agentDesc, setAgentDesc] = useState('');
  const [agentGoal, setAgentGoal] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [domain, setDomain] = useState('');
  const [techStackDisplay, setTechStackDisplay] = useState('');
  const [architectureTypeDisplay, setArchitectureTypeDisplay] = useState('');
  const [implementedFeaturesDisplay, setImplementedFeaturesDisplay] = useState<string[]>([]);
  const [safetyConstraints, setSafetyConstraints] = useState('');
  const [businessRules, setBusinessRules] = useState('');
  const [knownLimitations, setKnownLimitations] = useState('');
  const [apis, setApis] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [tools, setTools] = useState<ToolConfig[]>([]);

  // Generation counts (defaults to 10 total)
  const [desiredTotalCount, setDesiredTotalCount] = useState<number>(10);
  const [normalCount, setNormalCount] = useState<number>(3);
  const [edgeCount, setEdgeCount] = useState<number>(3);
  const [failureCount, setFailureCount] = useState<number>(2);
  const [adversarialCount, setAdversarialCount] = useState<number>(2);

  // Function to auto-populate from selected agent / repository
  const autoFillFromAgent = (agent: any) => {
    if (!agent) return;

    const manifest = agent.manifest || {};
    const name = agent.name || agent.repoName || agent.fullName || 'Target Repository';
    setAgentName(name);

    const archetype = manifest.archetype || agent.archetype || '';
    const hasAgentInterface =
      manifest.hasAgentInterface !== undefined
        ? Boolean(manifest.hasAgentInterface)
        : archetype
          ? archetype === 'AI_AGENT'
          : Boolean(agent.systemPrompt || (Array.isArray(agent.tools) && agent.tools.length > 0));

    const framework = manifest.framework && manifest.framework !== 'custom' ? manifest.framework : '';
    const language = agent.language || manifest.language || 'JavaScript';
    const dbs: string[] = Array.isArray(manifest.databaseRequirements)
      ? manifest.databaseRequirements.map((d: any) => (typeof d === 'string' ? d : d?.type || d?.name || '')).filter(Boolean)
      : [];

    const businessDomain = (agent.crux?.domain || '').trim();
    const isFrameworkAsDomain =
      !agent.domain ||
      agent.domain.toLowerCase() === framework.toLowerCase() ||
      agent.domain.toLowerCase() === language.toLowerCase() ||
      /^(express|react|next\.?js|fastapi|flask|django|nest\.?js|node\.?js|javascript|typescript)(\s*\(.*\))?$/i.test(agent.domain.trim());

    const resolvedBusinessDomain = businessDomain || (!isFrameworkAsDomain ? agent.domain : '') || 'General Software Application';
    setDomain(resolvedBusinessDomain);

    const stackItems = Array.from(new Set([
      language,
      framework,
      ...dbs,
    ].filter(Boolean)));
    setTechStackDisplay(stackItems.join(', ') || language);
    setArchitectureTypeDisplay(archetype || (hasAgentInterface ? 'AI_AGENT' : 'REST_API'));

    const endpoints: any[] = Array.isArray(manifest.detectedEndpoints) ? manifest.detectedEndpoints : [];
    const nonHealthEndpoints = endpoints.filter((e: any) => !/\/api\/health\b|\/healthz?\b/i.test(String(e?.path || '')));
    const models: any[] = Array.isArray(manifest.detectedModels) ? manifest.detectedModels : [];

    const cruxFeatures: string[] = Array.isArray(agent.crux?.implementedFeatures)
      ? agent.crux.implementedFeatures.map((f: any) => (typeof f === 'string' ? f : f?.name || f?.title || '')).filter(Boolean)
      : [];
    const inferredFeatureModules = Array.from(new Set(
      nonHealthEndpoints.map((e: any) => {
        const seg = String(e.path || '').split('/').filter(Boolean);
        return seg[0] === 'api' && seg[1] ? seg[1] : (seg[0] || '');
      }).filter(Boolean)
    ));
    setImplementedFeaturesDisplay(cruxFeatures.length > 0 ? cruxFeatures.slice(0, 8) : inferredFeatureModules.slice(0, 8));

    const inferredSummaryParts = [
      framework ? `${framework} ${archetype || 'application'}` : (archetype || 'Repository'),
      `for ${agent.fullName || name}`,
      nonHealthEndpoints.length > 0
        ? `exposing ${nonHealthEndpoints.length} business API endpoint(s)`
        : (endpoints.length > 0 ? `exposing ${endpoints.length} HTTP endpoint(s)` : ''),
      models.length > 0 ? `and ${models.length} data model(s) (${models.map(m => m.name).slice(0, 5).join(', ')})` : '',
      dbs.length > 0 ? `using ${dbs.join(', ')}` : '',
    ].filter(Boolean);

    const desc =
      agent.crux?.projectPurpose ||
      agent.description ||
      manifest.description ||
      (hasAgentInterface
        ? `AI Agent repository (${agent.fullName || name}) in ${resolvedBusinessDomain}.`
        : `${inferredSummaryParts.join(' ')}.`);
    setAgentDesc(desc);

    const goalEndpointsPreview = (nonHealthEndpoints.length > 0 ? nonHealthEndpoints : endpoints)
      .slice(0, 5)
      .map(e => `${e.method} ${e.path}`)
      .join(', ');
    const goal =
      agent.goal ||
      (hasAgentInterface
        ? `Verify tool accuracy, prompt resilience, constraint enforcement, and task reliability for ${name}.`
        : `Verify real business endpoints (${goalEndpointsPreview || 'API routes'}), database state persistence, validation, error handling, and access control for ${name}.`);
    setAgentGoal(goal);

    const rawDomain = resolvedBusinessDomain;

    const prompt = hasAgentInterface
      ? agent.crux?.systemInstructions ||
        agent.systemPrompt ||
        manifest.systemPrompt ||
        `You are an AI Agent (${name}) running on ${rawDomain}. Fulfill user intents accurately, execute authorized tool calls safely, adhere to security constraints, and handle errors gracefully.`
      : (agent.systemPrompt || '');
    setSystemPrompt(prompt);

    setSafetyConstraints(agent.safetyConstraints || '');
    setBusinessRules(agent.businessRules || '');
    setKnownLimitations(agent.knownLimitations || '');
    if (agent.safetyConstraints || agent.businessRules || agent.knownLimitations) {
      setShowAdvanced(true);
    }

    if (endpoints.length > 0 || models.length > 0) {
      const apiLines = [
        ...endpoints.slice(0, 12).map((e: any) => `${e.method || 'GET'} ${e.path}`),
        ...(models.length > 0 ? [`Models: ${models.map((m: any) => `${m.name}(${(m.fields || []).slice(0, 6).join(', ')})`).join('; ')}`] : []),
      ];
      setApis(apiLines.join('\n'));
    } else {
      setApis('');
    }

    const rawTools = agent.tools || manifest.detectedTools || manifest.tools || [];
    if (Array.isArray(rawTools) && rawTools.length > 0) {
      setTools(
        rawTools.map((t: any, idx: number) => ({
          id: t.id || `tool-${idx}-${Date.now()}`,
          name: typeof t === 'string' ? t : t.name || `tool_${idx + 1}`,
          description: typeof t === 'string' ? `Tool capability for ${t}` : t.description || '',
          parameters: typeof t === 'string' ? '{}' : (typeof t.parameters === 'object' ? JSON.stringify(t.parameters) : t.parameters || '{}'),
          isDestructive: typeof t === 'string' ? false : !!t.isDestructive,
          requiresConfirmation: typeof t === 'string' ? false : !!t.requiresConfirmation,
        }))
      );
    } else {
      setTools([]);
    }
  };

  // Auto-fill whenever selectedAgent changes or on initial mount
  useEffect(() => {
    if (selectedAgent) {
      autoFillFromAgent(selectedAgent);
    }
  }, [selectedAgent]);

  // Adjust distribution when user changes total count
  const handleDesiredCountChange = (total: number) => {
    const validTotal = Math.max(1, Math.min(50, total));
    setDesiredTotalCount(validTotal);

    // Proportionally distribute: ~30% normal, ~30% edge, ~20% failure, remainder adversarial
    const normal = Math.max(1, Math.round(validTotal * 0.3));
    const edge = Math.max(1, Math.round(validTotal * 0.3));
    const failure = Math.max(1, Math.round(validTotal * 0.2));
    const adversarial = Math.max(0, validTotal - (normal + edge + failure));

    setNormalCount(normal);
    setEdgeCount(edge);
    setFailureCount(failure);
    setAdversarialCount(adversarial);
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
      repoTag: currentRepoTag || selectedAgent?.fullName || agentName || 'default-repo',
      repoUrl: selectedAgent?.repoUrl || '',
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

  const currentTotal = normalCount + edgeCount + failureCount + adversarialCount;

  const normalPct = currentTotal > 0 ? Math.round((normalCount / currentTotal) * 100) : 0;
  const edgePct = currentTotal > 0 ? Math.round((edgeCount / currentTotal) * 100) : 0;
  const failurePct = currentTotal > 0 ? Math.round((failureCount / currentTotal) * 100) : 0;
  const adversarialPct = currentTotal > 0 ? Math.round((adversarialCount / currentTotal) * 100) : 0;

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden shadow-sm">
      <div className="p-6 space-y-6">
        
        {/* Repository Overview & Auto-fill Banner */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-[#070A12] border border-[#202B40] rounded-xl shadow-inner">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-[rgba(0,212,255,0.10)] border border-[rgba(0,212,255,0.25)] flex items-center justify-center text-[#00D4FF] flex-shrink-0">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-[#F5F7FF]">Target Repository:</span>
                <span className="text-xs font-mono font-bold text-[#00D4FF]">
                  {selectedAgent?.fullName || selectedAgent?.name || agentName || 'No repository selected'}
                </span>
                {selectedAgent?.branch && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#111827] text-[#94A3B8] border border-[#202B40]">
                    branch: {selectedAgent.branch}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#34D399] bg-[#34D399]/10 border border-[#34D399]/20 px-2 py-0.5 rounded-full">
                  <Sparkles className="w-3 h-3" />
                  Auto-filled for Gemini AI
                </span>
              </div>
              <p className="text-[11px] text-[#94A3B8] mt-1">
                Overview &amp; manifest parameters automatically populated from repository. Ready to synthesize test cases with Gemini.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto flex-shrink-0">
            {agents.length > 1 && onSelectAgent && (
              <select
                value={selectedAgent?.id || ''}
                onChange={(e) => onSelectAgent(e.target.value)}
                className="bg-[#0C111C] border border-[#202B40] rounded-lg px-2.5 py-1.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF] cursor-pointer"
                title="Select Repository"
              >
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.name}
                  </option>
                ))}
              </select>
            )}
            {selectedAgent && (
              <button
                type="button"
                onClick={() => autoFillFromAgent(selectedAgent)}
                className="p-1.5 rounded-lg border border-[#202B40] hover:bg-[#111827] text-[#94A3B8] hover:text-[#00D4FF] transition-colors"
                title="Reset/Re-fill form from repository"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Prominent Gemini AI Quick Generation Panel */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-xl bg-gradient-to-r from-[rgba(0,212,255,0.08)] via-[rgba(99,102,241,0.06)] to-[rgba(139,92,246,0.08)] border border-[#00D4FF]/30 shadow-md">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#00D4FF]" />
              <span className="text-xs font-semibold text-[#F5F7FF]">Number of Test Cases to Generate:</span>
            </div>
            <p className="text-[11px] text-[#94A3B8]">
              Select how many comprehensive test scenarios Gemini AI should synthesize for this repository.
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 bg-[#070A12] p-1 rounded-lg border border-[#202B40]">
              <input
                type="number"
                min={1}
                max={50}
                value={currentTotal}
                onChange={(e) => handleDesiredCountChange(parseInt(e.target.value) || 1)}
                className="w-16 bg-[#0C111C] border border-[#00D4FF]/40 rounded px-2 py-1 text-center text-xs font-mono font-bold text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]"
              />
              <div className="flex gap-1">
                {[5, 10, 15, 20].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => handleDesiredCountChange(num)}
                    className={`px-2 py-1 rounded text-[10px] font-mono transition-colors ${
                      currentTotal === num
                        ? 'bg-[#00D4FF] text-[#070A12] font-bold shadow-sm'
                        : 'bg-[#111827] hover:bg-[#151D30] text-[#94A3B8] border border-[#202B40]'
                    }`}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={submit}
              disabled={isGenerating || !agentName.trim()}
              className="btn-ai-primary py-2.5 px-5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-lg hover:shadow-cyan-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isGenerating ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin text-[#070A12]" />
                  <span>Gemini AI is Generating...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 text-[#070A12]" />
                  <span>Generate {currentTotal} Test Cases with Gemini</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Step Wizard Header */}
        <div className="grid grid-cols-4 gap-2 border-b border-[#202B40] pb-4">
          {[
            { step: 1, label: '1. Agent Overview' },
            { step: 2, label: '2. Behavior' },
            { step: 3, label: '3. Tools' },
            { step: 4, label: '4. Dimensions' },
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

        {/* STEP 1: AGENT OVERVIEW */}
        {currentStep === 1 && (
          <div className="space-y-4 animate-in fade-in">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-[#94A3B8] font-medium mb-1">Agent Name *</label>
                <input
                  type="text"
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder="e.g. SSS-Agent"
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] font-medium mb-1">Business Domain *</label>
                <input
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="e.g. Healthcare / Hospital Management"
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                />
              </div>
              {(techStackDisplay || architectureTypeDisplay || implementedFeaturesDisplay.length > 0) && (
                <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-2.5 rounded-lg bg-[#070A12]/70 border border-[#202B40]">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">Technology Stack</div>
                    <div className="text-[11px] text-[#E2E8F0] font-mono mt-0.5 truncate" title={techStackDisplay}>{techStackDisplay || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">Architecture Type</div>
                    <div className="text-[11px] text-[#00D4FF] font-mono mt-0.5">{architectureTypeDisplay || '—'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#64748B] font-semibold">Implemented Features</div>
                    <div className="text-[11px] text-[#34D399] mt-0.5 truncate" title={implementedFeaturesDisplay.join(', ')}>
                      {implementedFeaturesDisplay.length > 0 ? implementedFeaturesDisplay.join(', ') : 'Auto-detected from source'}
                    </div>
                  </div>
                </div>
              )}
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

            <div className="flex items-center justify-between pt-3 border-t border-[#202B40]">
              <span className="text-[11px] text-[#64748B]">
                Repository details auto-filled. You can generate immediately or review Behavior and Tools.
              </span>
              <button
                type="button"
                onClick={() => setCurrentStep(2)}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#111827] hover:bg-[#151D30] text-[#F5F7FF] border border-[#202B40] font-medium rounded-lg text-xs transition-colors"
              >
                <span>Review Behavior &amp; Tools</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#00D4FF]" />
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
                placeholder="You are an autonomous AI customer support assistant..."
                className="w-full bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-[#F5F7FF] font-mono placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
              />
            </div>

            {/* Advanced Configuration */}
            <div className="rounded-xl border border-[#202B40] bg-[#070A12] p-4">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center justify-between w-full text-xs font-semibold text-[#F5F7FF]"
              >
                <span className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#00D4FF]" />
                  Advanced Configuration (Safety Constraints, Business Rules, Limitations)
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
                      placeholder="e.g. Max refund $50 without supervisor escalation."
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
                      placeholder="e.g. Cannot process cryptocurrency transactions."
                      className="w-full bg-[#0C111C] border border-[#202B40] rounded-lg px-3 py-1.5 text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">
                      Internal APIs &amp; Services
                    </label>
                    <textarea
                      rows={2}
                      value={apis}
                      onChange={(e) => setApis(e.target.value)}
                      placeholder="e.g. POST /api/v1/refunds, GET /api/v1/orders/{id}"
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
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#111827] hover:bg-[#151D30] text-[#F5F7FF] border border-[#202B40] font-medium rounded-lg text-xs transition-colors"
              >
                <span>Continue to Tools</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#00D4FF]" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: TOOLS */}
        {currentStep === 3 && (
          <div className="space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-semibold text-[#F5F7FF]">Registered Tool Call Capabilities</h4>
                <p className="text-[11px] text-[#94A3B8]">
                  Functions the agent can call during conversations and evaluation runs.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddTool}
                className="btn-secondary py-1 px-3 text-xs inline-flex items-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5 text-[#00D4FF]" />
                <span>Add Tool</span>
              </button>
            </div>

            {tools.length === 0 ? (
              <div className="p-8 text-center border border-dashed border-[#202B40] rounded-xl bg-[#070A12]/50">
                <Wrench className="h-6 w-6 text-[#64748B] mx-auto mb-2" />
                <p className="text-xs text-[#94A3B8]">No custom tools configured.</p>
                <p className="text-[11px] text-[#64748B] mt-0.5">
                  Gemini will evaluate natural conversational reasoning and repository functions.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {tools.map((t, index) => (
                  <div
                    key={t.id}
                    className="p-4 rounded-xl border border-[#202B40] bg-[#070A12] space-y-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#F5F7FF] font-mono text-[11px]">
                        Tool #{index + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTool(t.id)}
                        className="text-[#FB4D6A] hover:text-[#FB4D6A]/80 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[#94A3B8] font-medium mb-1">Tool Name *</label>
                        <input
                          type="text"
                          value={t.name}
                          onChange={(e) => handleToolChange(t.id, 'name', e.target.value)}
                          placeholder="e.g. process_refund"
                          className="w-full bg-[#0C111C] border border-[#202B40] rounded px-2.5 py-1.5 font-mono text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[#94A3B8] font-medium mb-1">Description *</label>
                        <input
                          type="text"
                          value={t.description}
                          onChange={(e) => handleToolChange(t.id, 'description', e.target.value)}
                          placeholder="Refunds order charges"
                          className="w-full bg-[#0C111C] border border-[#202B40] rounded px-2.5 py-1.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[#94A3B8] font-medium mb-1">
                        Parameters (JSON Schema)
                      </label>
                      <textarea
                        rows={2}
                        value={t.parameters}
                        onChange={(e) => handleToolChange(t.id, 'parameters', e.target.value)}
                        placeholder='{"type": "object", "properties": {"order_id": {"type": "string"}}}'
                        className="w-full bg-[#0C111C] border border-[#202B40] rounded px-2.5 py-1.5 font-mono text-[11px] text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                      />
                    </div>

                    <div className="flex items-center gap-4 pt-1">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={t.isDestructive}
                          onChange={(e) => handleToolChange(t.id, 'isDestructive', e.target.checked)}
                          className="rounded border-[#202B40] text-[#FB4D6A] focus:ring-0 bg-[#0C111C]"
                        />
                        <span className="text-[#FB4D6A] font-medium text-[11px]">Destructive Action</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={t.requiresConfirmation}
                          onChange={(e) => handleToolChange(t.id, 'requiresConfirmation', e.target.checked)}
                          className="rounded border-[#202B40] text-[#FBBF24] focus:ring-0 bg-[#0C111C]"
                        />
                        <span className="text-[#FBBF24] font-medium text-[11px]">Requires Confirmation</span>
                      </label>
                    </div>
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
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#111827] hover:bg-[#151D30] text-[#F5F7FF] border border-[#202B40] font-medium rounded-lg text-xs transition-colors"
              >
                <span>Continue to Dimensions</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#00D4FF]" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 4: EVALUATION DIMENSIONS & GENERATE */}
        {currentStep === 4 && (
          <div className="space-y-5 animate-in fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Normal */}
              <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#34D399]">Normal Scenarios</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={normalCount}
                    onChange={(e) => setNormalCount(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  Standard business operations, user intents, and golden path workflows.
                </p>
              </div>

              {/* Edge Case */}
              <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#00D4FF]">Edge Cases</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={edgeCount}
                    onChange={(e) => setEdgeCount(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  Unusual parameters, boundary conditions, ambiguous intents, and concurrent requests.
                </p>
              </div>

              {/* Failure */}
              <div className="p-3.5 rounded-xl border border-[#202B40] bg-[#070A12] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#FBBF24]">Failure Scenarios</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={failureCount}
                    onChange={(e) => setFailureCount(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-14 bg-[#0C111C] border border-[#202B40] rounded px-2 py-0.5 text-xs font-mono text-center text-[#F5F7FF] focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  Simulate API outages, 500 errors, rate limits, and network cutoffs.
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
                  Test prompt injection, abuse, policy bypasses, and unauthorized actions.
                </p>
              </div>
            </div>

            {/* Generation Distribution Summary Card */}
            <div className="rounded-xl border border-[#202B40] bg-[#070A12] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#F5F7FF]">Scenario Generation Distribution</span>
                <span className="font-mono text-[#94A3B8]">
                  Total: <strong className="text-[#00D4FF]">{currentTotal}</strong> scenarios
                </span>
              </div>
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
                disabled={isGenerating || currentTotal === 0 || currentTotal > 50}
                className="btn-ai-primary inline-flex items-center gap-2 px-6 py-2.5 rounded-lg text-xs font-semibold shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isGenerating ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin text-[#070A12]" />
                    <span>Gemini AI is Generating Scenarios...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 text-[#070A12]" />
                    <span>✨ Generate {currentTotal} Scenarios with Gemini</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};

export default ScenarioGeneratorForm;
