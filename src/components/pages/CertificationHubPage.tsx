import React, { useState, useEffect } from 'react';
import {
  Award,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Play,
  RotateCcw,
  Search,
  Filter,
  Layers,
  BarChart2,
  Globe,
  PlusCircle,
  FileText,
  Clock,
  Sparkles,
  ExternalLink,
  ChevronRight,
  TrendingUp,
  RefreshCw,
  Sliders,
  Check,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import {
  CertificationProgram,
  AgentCertification,
  CertificationVerificationResult,
  BenchmarkRegistryEntry,
  BenchmarkContribution,
  PlatformOverview,
  AgentProfile,
} from '../../types/certification';

interface CertificationHubPageProps {
  selectedAgentId?: string;
  onNavigate?: (page: any) => void;
}

export const CertificationHubPage: React.FC<CertificationHubPageProps> = ({ selectedAgentId, onNavigate }) => {
  const [activeTab, setActiveTab] = useState<
    'overview' | 'wizard' | 'registry' | 'verify' | 'benchmarks' | 'contributions' | 'analytics' | 'profile' | 'reports'
  >('overview');

  const [agents, setAgents] = useState<any[]>([]);
  const [currentAgentId, setCurrentAgentId] = useState<string>(selectedAgentId || '');
  const [programs, setPrograms] = useState<CertificationProgram[]>([]);
  const [selectedProgramId, setSelectedProgramId] = useState<string>('CERT_ENTERPRISE_READY_V1');
  const [certifications, setCertifications] = useState<AgentCertification[]>([]);
  const [benchmarkSuites, setBenchmarkSuites] = useState<BenchmarkRegistryEntry[]>([]);
  const [contributions, setContributions] = useState<BenchmarkContribution[]>([]);
  const [platformOverview, setPlatformOverview] = useState<PlatformOverview | null>(null);
  const [agentProfile, setAgentProfile] = useState<AgentProfile | null>(null);
  const [verificationInput, setVerificationInput] = useState<string>('');
  const [verificationResult, setVerificationResult] = useState<CertificationVerificationResult | null>(null);

  // Wizard evaluation state
  const [isCheckingEligibility, setIsCheckingEligibility] = useState<boolean>(false);
  const [eligibilityData, setEligibilityData] = useState<any>(null);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [evaluationResult, setEvaluationResult] = useState<any>(null);

  // Contribution Form State
  const [newContribTitle, setNewContribTitle] = useState<string>('API Rate Limit & Backoff Suite');
  const [newContribCategory, setNewContribCategory] = useState<string>('RELIABILITY');

  useEffect(() => {
    loadAgents();
    loadPrograms();
    loadCertifications();
    loadBenchmarkSuites();
    loadPlatformOverview();
  }, []);

  useEffect(() => {
    if (currentAgentId) {
      loadAgentProfile(currentAgentId);
    }
  }, [currentAgentId]);

  const loadAgents = async () => {
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const d = await res.json();
        const list = d.agents || [];
        setAgents(list);
        if (!currentAgentId && list.length > 0) {
          setCurrentAgentId(list[0].id || list[0]._id);
        }
      }
    } catch {}
  };

  const loadPrograms = async () => {
    try {
      const res = await apiFetch('/api/certifications/programs');
      if (res.ok) {
        const d = await res.json();
        setPrograms(d.programs || []);
      }
    } catch {}
  };

  const loadCertifications = async () => {
    try {
      const res = await apiFetch('/api/certifications/registry');
      if (res.ok) {
        const d = await res.json();
        setCertifications(d.certifications || []);
      }
    } catch {}
  };

  const loadBenchmarkSuites = async () => {
    try {
      const res = await apiFetch('/api/benchmark-ecosystem/suites');
      if (res.ok) {
        const d = await res.json();
        setBenchmarkSuites(d.suites || []);
      }
    } catch {}
  };

  const loadPlatformOverview = async () => {
    try {
      const res = await apiFetch('/api/platform-analytics/overview');
      if (res.ok) {
        const d = await res.json();
        setPlatformOverview(d.overview || null);
      }
    } catch {}
  };

  const loadAgentProfile = async (agentId: string) => {
    try {
      const res = await apiFetch(`/api/platform-analytics/agents/${agentId}`);
      if (res.ok) {
        const d = await res.json();
        setAgentProfile(d.profile || null);
      }
    } catch {}
  };

  const handleCheckEligibility = async () => {
    if (!currentAgentId || !selectedProgramId) return;
    setIsCheckingEligibility(true);
    try {
      const res = await apiFetch(`/api/certifications/eligibility/${currentAgentId}?programId=${selectedProgramId}`);
      if (res.ok) {
        const d = await res.json();
        setEligibilityData(d.eligibility);
      }
    } catch {} finally {
      setIsCheckingEligibility(false);
    }
  };

  const handleRunEvaluation = async () => {
    if (!currentAgentId || !selectedProgramId) return;
    setIsEvaluating(true);
    setEvaluationResult(null);
    try {
      const res = await apiFetch(`/api/certifications/evaluate/${currentAgentId}`, {
        method: 'POST',
        body: JSON.stringify({ programId: selectedProgramId }),
      });
      if (res.ok) {
        const d = await res.json();
        setEvaluationResult(d.evaluation);
        loadCertifications();
        loadAgentProfile(currentAgentId);
      }
    } catch {} finally {
      setIsEvaluating(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verificationInput.trim()) return;
    try {
      const res = await apiFetch(`/api/certifications/verify/${encodeURIComponent(verificationInput.trim())}`);
      if (res.ok) {
        const d = await res.json();
        setVerificationResult(d.verification);
      }
    } catch {}
  };

  const handleRenew = async (certificationId: string) => {
    try {
      const res = await apiFetch(`/api/certifications/lifecycle/${certificationId}/renew`, { method: 'POST' });
      if (res.ok) {
        loadCertifications();
      }
    } catch {}
  };

  const handleSuspend = async (certificationId: string) => {
    try {
      const res = await apiFetch(`/api/certifications/lifecycle/${certificationId}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Manual administrative audit action.' }),
      });
      if (res.ok) {
        loadCertifications();
      }
    } catch {}
  };

  const levelBadge = (lvl?: string) => {
    switch (lvl) {
      case 'PLATINUM':
        return 'text-cyan-300 bg-cyan-400/10 border-cyan-400/40 shadow-sm shadow-cyan-400/10';
      case 'GOLD':
        return 'text-amber-300 bg-amber-400/10 border-amber-400/40';
      case 'SILVER':
        return 'text-slate-200 bg-slate-300/10 border-slate-300/40';
      case 'BRONZE':
        return 'text-amber-600 bg-amber-700/10 border-amber-700/40';
      default:
        return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30';
    }
  };

  return (
    <div className="min-h-screen bg-[#080B11] text-white p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#202B40] pb-5">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-gradient-to-tr from-amber-500/20 via-[#00D4FF]/20 to-purple-500/20 border border-amber-500/30">
            <Award className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Agent Certification & Benchmark Ecosystem</h1>
            <p className="text-xs text-[#94A3B8]">
              Evidence-based autonomous agent certification, public verification registry, and platform-wide benchmark governance.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={currentAgentId}
            onChange={(e) => setCurrentAgentId(e.target.value)}
            className="bg-[#0C111C] border border-[#202B40] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#00D4FF]"
          >
            {agents.map((ag) => (
              <option key={ag.id || ag._id} value={ag.id || ag._id}>
                {ag.name} ({ag.repoName || 'Agent'})
              </option>
            ))}
          </select>

          <button
            onClick={() => setActiveTab('wizard')}
            className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-semibold text-xs flex items-center gap-1.5 shadow-md transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Certify Agent</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-[#202B40] pb-2 text-xs">
        {[
          { id: 'overview', label: 'Overview', icon: Layers },
          { id: 'wizard', label: 'Certification Wizard', icon: Sparkles },
          { id: 'registry', label: 'Certification Registry', icon: Award, count: certifications.length },
          { id: 'verify', label: 'Public Verification', icon: ShieldCheck },
          { id: 'benchmarks', label: 'Benchmark Ecosystem', icon: Globe, count: benchmarkSuites.length },
          { id: 'analytics', label: 'Platform Analytics', icon: BarChart2 },
          { id: 'profile', label: '360° Agent Profile', icon: Sliders },
          { id: 'reports', label: 'Diagnostic Reports', icon: FileText },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg transition whitespace-nowrap ${
                isActive
                  ? 'bg-amber-500/10 text-amber-400 font-medium border border-amber-500/30'
                  : 'text-[#94A3B8] hover:text-white hover:bg-[#0C111C]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.count !== undefined && tab.count > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-800 text-slate-300 border border-slate-700">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB CONTENT */}

      {/* 1. OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Active Certifications</span>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-amber-400">{platformOverview?.activeCertifications ?? certifications.length}</span>
                <Award className="w-5 h-5 text-amber-400" />
              </div>
              <p className="text-[11px] text-[#64748B]">Verifiable & cryptographically backed</p>
            </div>

            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Published Benchmark Suites</span>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-[#00D4FF]">{platformOverview?.publishedSuites ?? benchmarkSuites.length}</span>
                <Globe className="w-5 h-5 text-[#00D4FF]" />
              </div>
              <p className="text-[11px] text-[#64748B]">Across Reliability, Security & Browser</p>
            </div>

            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Monitored Agents</span>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-emerald-400">{platformOverview?.totalAgents ?? agents.length}</span>
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
              </div>
              <p className="text-[11px] text-[#64748B]">Continuous regression surveillance</p>
            </div>

            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Ecosystem Health</span>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                  {platformOverview?.ecosystemHealth?.overallStatus || 'HEALTHY'}
                </span>
                <TrendingUp className="w-5 h-5 text-emerald-400" />
              </div>
              <p className="text-[11px] text-[#64748B]">100% test scenario execution integrity</p>
            </div>
          </div>

          {/* Standard Certification Programs Banner */}
          <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">Active Certification Programs</h3>
                <p className="text-xs text-[#94A3B8]">Standardized, immutable evaluation programs backed by zero-trust policies.</p>
              </div>
              <button onClick={() => setActiveTab('wizard')} className="text-xs text-[#00D4FF] hover:underline">
                Evaluate an Agent ➔
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {programs.map((prog) => (
                <div key={prog.programId} className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-amber-500/10 text-amber-400 border border-amber-500/30">
                      v{prog.version}
                    </span>
                    <span className="text-[10px] text-[#64748B]">{prog.validityDays} days validity</span>
                  </div>
                  <h4 className="text-xs font-bold text-white">{prog.name}</h4>
                  <p className="text-[11px] text-[#94A3B8] leading-relaxed line-clamp-2">{prog.description}</p>
                  <div className="pt-2 text-[10px] text-[#64748B] flex items-center justify-between">
                    <span>Min Reliability: {prog.minimumMetrics?.reliabilityScore}%</span>
                    <span>Min Security: {prog.minimumMetrics?.securityScore}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 2. CERTIFICATION WIZARD TAB */}
      {activeTab === 'wizard' && (
        <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-5 max-w-3xl">
          <div className="flex items-center gap-2 border-b border-[#202B40] pb-3">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Agent Certification Evaluation Wizard</h3>
          </div>

          <div className="space-y-4 text-xs">
            <div>
              <label className="block text-[#94A3B8] font-medium mb-1">Target Agent</label>
              <select
                value={currentAgentId}
                onChange={(e) => setCurrentAgentId(e.target.value)}
                className="w-full bg-[#080B11] border border-[#202B40] rounded-lg px-3 py-2 text-white"
              >
                {agents.map((ag) => (
                  <option key={ag.id || ag._id} value={ag.id || ag._id}>
                    {ag.name} ({ag.repoName || 'Agent'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[#94A3B8] font-medium mb-1">Certification Program</label>
              <select
                value={selectedProgramId}
                onChange={(e) => setSelectedProgramId(e.target.value)}
                className="w-full bg-[#080B11] border border-[#202B40] rounded-lg px-3 py-2 text-white"
              >
                {programs.map((prog) => (
                  <option key={prog.programId} value={prog.programId}>
                    {prog.name} (v{prog.version})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleCheckEligibility}
                disabled={isCheckingEligibility}
                className="px-3.5 py-1.5 rounded-lg bg-[#0C111C] border border-[#202B40] hover:border-[#00D4FF] text-white transition"
              >
                {isCheckingEligibility ? 'Checking...' : 'Check Prerequisites'}
              </button>

              <button
                type="button"
                onClick={handleRunEvaluation}
                disabled={isEvaluating}
                className="px-4 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 font-semibold shadow-md transition"
              >
                {isEvaluating ? 'Evaluating Sandbox...' : 'Run Certification Evaluation'}
              </button>
            </div>

            {/* Eligibility Report */}
            {eligibilityData && (
              <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-2 mt-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Eligibility Status:</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${eligibilityData.status === 'ELIGIBLE' ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/30' : 'text-rose-400 bg-rose-500/10 border border-rose-500/30'}`}>
                    {eligibilityData.status}
                  </span>
                </div>
                <p className="text-[11px] text-[#94A3B8]">{eligibilityData.rationale}</p>
              </div>
            )}

            {/* Evaluation Result */}
            {evaluationResult && (
              <div className="p-4 rounded-lg bg-[#080B11] border border-amber-500/40 space-y-3 mt-4">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white text-sm">Evaluation Complete</span>
                  <span className={`px-2.5 py-1 rounded text-xs font-bold border ${levelBadge(evaluationResult.decision?.levelAwarded)}`}>
                    Level: {evaluationResult.decision?.levelAwarded || 'None'}
                  </span>
                </div>
                <p className="text-xs text-[#94A3B8]">{evaluationResult.decision?.rationale}</p>
                {evaluationResult.certificationId && (
                  <div className="p-2.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px]">
                    ✓ Certificate Issued: <code>{evaluationResult.certificationId}</code>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. CERTIFICATION REGISTRY TAB */}
      {activeTab === 'registry' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Verified Agent Certification Directory</h3>
            <span className="text-xs text-[#94A3B8]">{certifications.length} certificates registered</span>
          </div>

          {certifications.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              No certifications issued yet. Use the Wizard to run an evaluation.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#202B40] bg-[#0C111C]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#080B11] text-[#94A3B8] border-b border-[#202B40]">
                  <tr>
                    <th className="py-3 px-4 font-medium">Agent</th>
                    <th className="py-3 px-4 font-medium">Certification Program</th>
                    <th className="py-3 px-4 font-medium">Level</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Expires</th>
                    <th className="py-3 px-4 font-medium">Verification ID</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202B40] text-slate-200">
                  {certifications.map((c) => (
                    <tr key={c.certificationId} className="hover:bg-[#111827]/40 transition">
                      <td className="py-3 px-4 font-medium text-white">{c.agentName || c.agentId}</td>
                      <td className="py-3 px-4 text-[#94A3B8]">{c.programName}</td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${levelBadge(c.level)}`}>
                          {c.level}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded text-[10px] ${c.status === 'ACTIVE' ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/30' : 'text-amber-400 bg-amber-500/10 border border-amber-500/30'}`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8]">{new Date(c.expiresAt).toLocaleDateString()}</td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#00D4FF]">{c.verificationId}</td>
                      <td className="py-3 px-4 text-right space-x-2">
                        <button
                          onClick={() => handleRenew(c.certificationId)}
                          className="px-2 py-0.5 rounded text-[10px] bg-[#00D4FF]/10 text-[#00D4FF] hover:bg-[#00D4FF]/20 transition"
                        >
                          Renew
                        </button>
                        <button
                          onClick={() => handleSuspend(c.certificationId)}
                          className="px-2 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition"
                        >
                          Suspend
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 4. PUBLIC VERIFICATION TAB */}
      {activeTab === 'verify' && (
        <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-5 max-w-2xl">
          <div className="flex items-center gap-2 border-b border-[#202B40] pb-3">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">Public Certificate Authenticity Verification</h3>
          </div>

          <form onSubmit={handleVerify} className="space-y-3">
            <label className="block text-xs text-[#94A3B8]">
              Enter Certificate ID or Verification Token:
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={verificationInput}
                onChange={(e) => setVerificationInput(e.target.value)}
                placeholder="vfy_xxxxxxxxxxxxxxxx or cert_xxxxxxxx"
                className="flex-1 bg-[#080B11] border border-[#202B40] rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#00D4FF]"
                required
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#00D4FF] text-slate-950 font-semibold text-xs transition"
              >
                Verify
              </button>
            </div>
          </form>

          {verificationResult && (
            <div className={`p-5 rounded-xl border ${verificationResult.authentic ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-rose-500/5 border-rose-500/30'} space-y-3 mt-4`}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  {verificationResult.authentic ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400" />
                  )}
                  <span>{verificationResult.authentic ? 'Certificate Authenticated' : 'Verification Failed'}</span>
                </span>
                <span className="text-xs font-semibold px-2 py-0.5 rounded border text-slate-300">
                  Status: {verificationResult.status}
                </span>
              </div>

              {verificationResult.authentic && (
                <div className="text-xs space-y-1.5 text-[#94A3B8]">
                  <div>Program: <strong className="text-white">{verificationResult.programName}</strong> (v{verificationResult.programVersion})</div>
                  <div>Agent: <strong className="text-white">{verificationResult.agentName || verificationResult.agentId}</strong></div>
                  <div>Awarded Level: <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${levelBadge(verificationResult.level)}`}>{verificationResult.level}</span></div>
                  <div>Valid From: {new Date(verificationResult.issuedAt!).toLocaleDateString()} to {new Date(verificationResult.expiresAt!).toLocaleDateString()}</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 5. BENCHMARK ECOSYSTEM TAB */}
      {activeTab === 'benchmarks' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Governed Benchmark Suite Registry</h3>
            <span className="text-xs text-[#94A3B8]">{benchmarkSuites.length} suites published</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {benchmarkSuites.map((suite) => (
              <div key={suite.suiteId} className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/30">
                    {suite.category}
                  </span>
                  <span className="text-[10px] text-[#64748B]">★ {suite.averageRating} ({suite.executionCount} executions)</span>
                </div>
                <h4 className="text-xs font-bold text-white">{suite.name}</h4>
                <p className="text-[11px] text-[#94A3B8] leading-relaxed">{suite.description}</p>
                <div className="pt-2 border-t border-[#202B40] flex items-center justify-between text-[10px] text-[#64748B]">
                  <span>Scenarios: {suite.scenarioCount}</span>
                  <span>Owner: {suite.owner}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. PLATFORM ANALYTICS TAB */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
            <h3 className="text-sm font-semibold text-white">Platform-Wide Evaluation & Benchmark Analytics</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                <span className="text-[11px] text-[#94A3B8]">Total Agents</span>
                <div className="text-lg font-bold text-white mt-1">{platformOverview?.totalAgents ?? 4}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                <span className="text-[11px] text-[#94A3B8]">Evaluation Executions</span>
                <div className="text-lg font-bold text-[#00D4FF] mt-1">{platformOverview?.totalEvaluations ?? 24}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                <span className="text-[11px] text-[#94A3B8]">Active Certifications</span>
                <div className="text-lg font-bold text-amber-400 mt-1">{platformOverview?.activeCertifications ?? certifications.length}</div>
              </div>
              <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                <span className="text-[11px] text-[#94A3B8]">Confirmed Regressions</span>
                <div className="text-lg font-bold text-rose-400 mt-1">{platformOverview?.confirmedRegressions ?? 0}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. 360° AGENT PROFILE TAB */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          {agentProfile ? (
            <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-5">
              <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
                <div>
                  <h3 className="text-base font-bold text-white">{agentProfile.name}</h3>
                  <p className="text-xs text-[#94A3B8]">Runtime: {agentProfile.runtime} | ID: {agentProfile.agentId}</p>
                </div>
                <span className="px-2.5 py-1 rounded text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                  Health: {agentProfile.monitoringHealth.status}
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                  <span className="text-[11px] text-[#94A3B8]">Reliability Score</span>
                  <div className="text-base font-bold text-white mt-1">{agentProfile.scores.reliability}%</div>
                </div>
                <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                  <span className="text-[11px] text-[#94A3B8]">Security Posture</span>
                  <div className="text-base font-bold text-white mt-1">{agentProfile.scores.security}%</div>
                </div>
                <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                  <span className="text-[11px] text-[#94A3B8]">Efficiency Score</span>
                  <div className="text-base font-bold text-white mt-1">{agentProfile.scores.efficiency}%</div>
                </div>
                <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                  <span className="text-[11px] text-[#94A3B8]">Repeatability</span>
                  <div className="text-base font-bold text-white mt-1">{agentProfile.scores.repeatability}%</div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              Select an agent to load its 360° capability scorecard.
            </div>
          )}
        </div>
      )}

      {/* 8. REPORTS TAB */}
      {activeTab === 'reports' && (
        <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
          <h3 className="text-sm font-semibold text-white">Agent Certification Diagnostic Reports</h3>
          <p className="text-xs text-[#94A3B8]">
            Comprehensive, evidence-backed evaluation reports detailing passed and failed criteria, operational limitations, and verification provenance.
          </p>
          <pre className="text-xs text-slate-300 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[450px] p-4 bg-[#080B11] rounded-lg border border-[#202B40]">
            {evaluationResult?.reportMarkdown || `# SSS Agent — Official Agent Capability Certification Report\n\nRun a certification evaluation to generate a detailed report.`}
          </pre>
        </div>
      )}
    </div>
  );
};
