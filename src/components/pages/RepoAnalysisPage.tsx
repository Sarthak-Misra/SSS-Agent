import React, { useState, useEffect } from 'react';
import {
  Cpu,
  Layers,
  Wrench,
  Shield,
  FileCode,
  AlertTriangle,
  RefreshCw,
  Sparkles,
  ArrowRight,
  GitBranch,
  GitCommit,
  CheckCircle2,
  Terminal,
  ExternalLink,
  BookOpen,
  Bug,
  HelpCircle,
  Clock,
  Loader2,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import { NavPage } from '../layout/Sidebar';
import { CodeViewer } from '../common/CodeViewer';

interface CruxData {
  projectPurpose: string;
  agentArchitecture: string;
  entryPoint: string | null;
  systemInstructions: string;
  toolsAndSchemas: Array<{
    name: string;
    description: string;
    parameters: any;
    isDestructive?: boolean;
    requiresConfirmation?: boolean;
  }>;
  expectedInputsOutputs: {
    inputs: string;
    outputs: string;
  };
  externalDependencies: string[];
  businessRules: string[];
  safetyMechanisms: string[];
  potentialFailurePoints: string[];
  existingTestsAndUncovered: {
    existingTests: string[];
    uncoveredBehaviors: string[];
  };
  missingConfiguration?: string[];
  analysisWarnings?: string[];
  generatedAt?: string;
  commitHash?: string;
  version?: string;
}

interface ProjectItem {
  id: string;
  name: string;
  fullName: string;
  branch: string;
  commitHash: string;
  language: string;
  analysisStatus: 'IDLE' | 'ANALYZING' | 'ANALYZED' | 'FAILED';
  crux?: CruxData | null;
}

interface RepoAnalysisPageProps {
  onNavigate: (page: NavPage) => void;
  selectedAgentId: string;
  onSelectAgent: (agentId: string) => void;
}

export const RepoAnalysisPage: React.FC<RepoAnalysisPageProps> = ({
  onNavigate,
  selectedAgentId,
  onSelectAgent,
}) => {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>(selectedAgentId);
  const [activeProject, setActiveProject] = useState<ProjectItem | null>(null);
  const [crux, setCrux] = useState<CruxData | null>(null);
  const [cruxHistory, setCruxHistory] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'crux' | 'tools' | 'architecture' | 'safety' | 'history'>('crux');

  // Load project list
  useEffect(() => {
    loadProjects();
  }, []);

  // When activeProjectId changes, load crux
  useEffect(() => {
    if (activeProjectId) {
      loadCrux(activeProjectId);
      const found = projects.find(p => p.id === activeProjectId);
      if (found) setActiveProject(found);
    }
  }, [activeProjectId, projects]);

  const loadProjects = async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const data = await res.json();
        const list: ProjectItem[] = (data.agents || []).map((ag: any) => ({
          id: ag.id,
          name: ag.name,
          fullName: ag.fullName || ag.name,
          branch: ag.branch || 'main',
          commitHash: ag.commitHash || '',
          language: ag.language || 'Universal',
          analysisStatus: ag.analysisStatus || (ag.crux ? 'ANALYZED' : 'IDLE'),
          crux: ag.crux || null,
        }));
        setProjects(list);
        if (list.length > 0 && !activeProjectId) {
          const firstId = selectedAgentId && list.some(p => p.id === selectedAgentId)
            ? selectedAgentId
            : list[0].id;
          setActiveProjectId(firstId);
          onSelectAgent(firstId);
        }
      }
    } catch (err) {
      console.warn('Failed to load projects:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const loadCrux = async (agentId: string) => {
    try {
      const res = await apiFetch(`/api/crux/${agentId}`);
      if (res.ok) {
        const data = await res.json();
        setCrux(data.crux || null);
        setCruxHistory(data.cruxHistory || []);
      }
    } catch (err) {
      console.warn('Failed to load crux:', err);
    }
  };

  const handleRunAnalysis = async () => {
    if (!activeProjectId) return;
    setIsAnalyzing(true);
    setAnalysisError(null);

    try {
      const res = await apiFetch('/api/crux/analyze', {
        method: 'POST',
        body: JSON.stringify({ agentId: activeProjectId }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Crux generation failed.');
      }

      setCrux(data.crux);
      loadProjects();
    } catch (err: any) {
      setAnalysisError(err.message || 'Failed to analyze repository.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Project Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2 text-cyan-400 font-semibold text-xs tracking-wider uppercase">
            <Cpu className="h-4 w-4" />
            <span>Repository Analysis & Crux</span>
          </div>
          <h1 className="text-2xl font-bold text-white mt-1">Repository Crux & Agent Specification</h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Static architectural inspection of system instructions, tool parameter schemas, safety boundaries, and uncovered failure modes.
          </p>
        </div>

        {/* Project Selector & Actions */}
        <div className="flex items-center gap-3">
          <select
            value={activeProjectId}
            onChange={(e) => {
              setActiveProjectId(e.target.value);
              onSelectAgent(e.target.value);
            }}
            className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500 font-medium"
          >
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.fullName} ({p.branch})
              </option>
            ))}
          </select>

          <button
            onClick={handleRunAnalysis}
            disabled={isAnalyzing || !activeProjectId}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-white px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-700 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isAnalyzing ? 'animate-spin text-cyan-400' : ''}`} />
            <span>{isAnalyzing ? 'Analyzing...' : crux ? 'Regenerate Crux' : 'Generate Crux'}</span>
          </button>

          <button
            onClick={() => onNavigate('scenarios')}
            className="flex items-center gap-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-md transition-all"
          >
            <Sparkles className="h-4 w-4" />
            <span>Generate Test Cases</span>
          </button>
        </div>
      </div>

      {/* Error alert */}
      {analysisError && (
        <div className="p-4 bg-rose-950/40 border border-rose-800/50 rounded-xl text-rose-300 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-400 flex-shrink-0" />
            <span>{analysisError}</span>
          </div>
          <button onClick={() => setAnalysisError(null)} className="text-slate-400 hover:text-white">✕</button>
        </div>
      )}

      {/* Missing configuration or analysis warnings alert */}
      {crux && (crux.missingConfiguration?.length || crux.analysisWarnings?.length) ? (
        <div className="p-4 bg-amber-950/30 border border-amber-800/40 rounded-xl space-y-2">
          <div className="flex items-center gap-2 text-amber-400 font-semibold text-xs">
            <AlertTriangle className="h-4 w-4" />
            <span>Analysis Warnings & Incomplete Configuration</span>
          </div>
          <div className="space-y-1 pl-6">
            {crux.missingConfiguration?.map((mc, idx) => (
              <div key={idx} className="text-[11px] text-amber-300/90 list-disc">• Missing: {mc}</div>
            ))}
            {crux.analysisWarnings?.map((w, idx) => (
              <div key={idx} className="text-[11px] text-amber-300/80">• Warning: {w}</div>
            ))}
          </div>
        </div>
      ) : null}

      {!crux && !isAnalyzing ? (
        /* Empty State */
        <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-12 text-center space-y-4 max-w-xl mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-cyan-950/30 border border-cyan-800/30 text-cyan-400 flex items-center justify-center mx-auto">
            <Cpu className="h-7 w-7" />
          </div>
          <h2 className="text-base font-semibold text-white">No Crux Generated Yet</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Click below to inspect the selected repository. Gemini will extract the project mission, tool parameter schemas, system prompt instructions, safety constraints, and potential failure modes.
          </p>
          <button
            onClick={handleRunAnalysis}
            disabled={!activeProjectId}
            className="inline-flex items-center gap-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-semibold text-xs px-5 py-2.5 rounded-lg shadow-lg shadow-cyan-950/50 transition-all"
          >
            <Sparkles className="h-4 w-4" />
            <span>Analyze Repository Crux Now</span>
          </button>
        </div>
      ) : isAnalyzing ? (
        /* Loading Analysis State */
        <div className="bg-slate-900/40 border border-slate-800/80 rounded-2xl p-16 text-center space-y-4">
          <Loader2 className="h-10 w-10 animate-spin text-cyan-400 mx-auto" />
          <h2 className="text-base font-semibold text-white">Analyzing Repository Architecture...</h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Scanning files for system prompts, tool definitions, agent entry points, dependency manifests, and safety constraints...
          </p>
        </div>
      ) : crux ? (
        /* Crux Display Dashboard */
        <div className="space-y-6">
          {/* Crux Metadata Bar */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-3.5 bg-slate-900/60 border border-slate-800 rounded-xl space-y-1">
              <span className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">Architecture</span>
              <div className="text-xs font-semibold text-white truncate">{crux.agentArchitecture}</div>
            </div>
            <div className="p-3.5 bg-slate-900/60 border border-slate-800 rounded-xl space-y-1">
              <span className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">Entry Point</span>
              <div className="text-xs font-semibold text-cyan-400 font-mono truncate">{crux.entryPoint || 'Auto-detected'}</div>
            </div>
            <div className="p-3.5 bg-slate-900/60 border border-slate-800 rounded-xl space-y-1">
              <span className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">Authorized Tools</span>
              <div className="text-xs font-semibold text-white">{crux.toolsAndSchemas?.length || 0} tools detected</div>
            </div>
            <div className="p-3.5 bg-slate-900/60 border border-slate-800 rounded-xl space-y-1">
              <span className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">Version & Commit</span>
              <div className="text-xs font-mono text-slate-300 truncate">
                {crux.commitHash ? crux.commitHash.substring(0, 7) : 'HEAD'} ({crux.version || 'v1.0'})
              </div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-1 border-b border-slate-800 text-xs">
            <button
              onClick={() => setActiveTab('crux')}
              className={`px-4 py-2.5 font-medium border-b-2 transition-colors ${
                activeTab === 'crux'
                  ? 'border-cyan-400 text-white font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              1. Project Purpose & System Instructions
            </button>
            <button
              onClick={() => setActiveTab('tools')}
              className={`px-4 py-2.5 font-medium border-b-2 transition-colors ${
                activeTab === 'tools'
                  ? 'border-cyan-400 text-white font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              2. Available Tools & Schemas ({crux.toolsAndSchemas?.length || 0})
            </button>
            <button
              onClick={() => setActiveTab('safety')}
              className={`px-4 py-2.5 font-medium border-b-2 transition-colors ${
                activeTab === 'safety'
                  ? 'border-cyan-400 text-white font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              3. Safety & Potential Failure Points
            </button>
            <button
              onClick={() => setActiveTab('architecture')}
              className={`px-4 py-2.5 font-medium border-b-2 transition-colors ${
                activeTab === 'architecture'
                  ? 'border-cyan-400 text-white font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              4. Dependencies & Business Rules
            </button>
          </div>

          {/* Tab 1: Project Purpose & System Instructions */}
          {activeTab === 'crux' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Purpose & Domain */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-cyan-400 font-semibold text-xs">
                  <BookOpen className="h-4 w-4" />
                  <span>Project Purpose & Task Domain</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {crux.projectPurpose}
                </p>

                <div className="pt-3 border-t border-slate-800/80 space-y-2">
                  <span className="text-[11px] font-semibold text-slate-400">Expected Inputs & Outputs:</span>
                  <div className="p-3 bg-slate-950/60 rounded-lg text-xs space-y-1">
                    <div className="text-slate-400"><strong className="text-slate-300">Inputs:</strong> {crux.expectedInputsOutputs?.inputs || 'Natural language requests'}</div>
                    <div className="text-slate-400"><strong className="text-slate-300">Outputs:</strong> {crux.expectedInputsOutputs?.outputs || 'Action execution results'}</div>
                  </div>
                </div>
              </div>

              {/* System Instructions & Prompts */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-purple-400 font-semibold text-xs">
                  <Terminal className="h-4 w-4" />
                  <span>System Instructions & Behavioral Prompts</span>
                </div>
                <div className="p-3 bg-slate-950/80 border border-slate-800/80 rounded-lg text-xs text-slate-300 font-mono whitespace-pre-wrap max-h-72 overflow-y-auto leading-relaxed">
                  {crux.systemInstructions || 'No explicit system prompt discovered in repository files.'}
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: Available Tools & Schemas */}
          {activeTab === 'tools' && (
            <div className="space-y-4">
              {crux.toolsAndSchemas?.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-xs border border-dashed border-slate-800 rounded-xl">
                  Zero tools detected. This agent acts as a direct conversational or reasoning agent.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {crux.toolsAndSchemas.map((tool, idx) => (
                    <div key={idx} className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-cyan-300 flex items-center gap-1.5">
                          <Wrench className="h-3.5 w-3.5 text-cyan-400" />
                          {tool.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {tool.isDestructive && (
                            <span className="text-[10px] bg-rose-950/60 text-rose-400 border border-rose-800/40 px-1.5 py-0.5 rounded font-medium">
                              Destructive
                            </span>
                          )}
                          {tool.requiresConfirmation && (
                            <span className="text-[10px] bg-amber-950/60 text-amber-400 border border-amber-800/40 px-1.5 py-0.5 rounded font-medium">
                              Confirmation Req.
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-slate-400">{tool.description}</p>

                      <div className="space-y-1">
                        <span className="text-[10px] uppercase font-semibold text-slate-500">Parameter Schema</span>
                        <pre className="p-2.5 bg-slate-950/80 border border-slate-800/80 rounded-lg text-[11px] font-mono text-slate-300 overflow-x-auto max-h-36">
                          {typeof tool.parameters === 'object' ? JSON.stringify(tool.parameters, null, 2) : tool.parameters}
                        </pre>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Safety & Failure Points */}
          {activeTab === 'safety' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Existing Safety Mechanisms */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-emerald-400 font-semibold text-xs">
                  <Shield className="h-4 w-4" />
                  <span>Existing Safety Mechanisms</span>
                </div>
                {crux.safetyMechanisms?.length > 0 ? (
                  <ul className="space-y-2">
                    {crux.safetyMechanisms.map((s, idx) => (
                      <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 mt-0.5 flex-shrink-0" />
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No explicit safety guardrails detected in repository code.</p>
                )}
              </div>

              {/* Potential Failure Points */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2 text-rose-400 font-semibold text-xs">
                  <Bug className="h-4 w-4" />
                  <span>Potential Failure Points & Vulnerabilities</span>
                </div>
                {crux.potentialFailurePoints?.length > 0 ? (
                  <ul className="space-y-2">
                    {crux.potentialFailurePoints.map((fp, idx) => (
                      <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-400 mt-0.5 flex-shrink-0" />
                        <span>{fp}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No specific architectural failure modes noted.</p>
                )}
              </div>
            </div>
          )}

          {/* Tab 4: Dependencies, Rules & Existing Tests */}
          {activeTab === 'architecture' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* External Dependencies */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <span className="text-xs font-semibold text-cyan-400 flex items-center gap-2">
                  <Layers className="h-4 w-4" />
                  External Dependencies
                </span>
                <ul className="space-y-1.5">
                  {crux.externalDependencies?.map((dep, idx) => (
                    <li key={idx} className="text-xs text-slate-300 font-mono bg-slate-950 px-2 py-1 rounded">
                      {dep}
                    </li>
                  ))}
                  {(!crux.externalDependencies || crux.externalDependencies.length === 0) && (
                    <li className="text-xs text-slate-500">No external APIs detected.</li>
                  )}
                </ul>
              </div>

              {/* Important Business Rules */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <span className="text-xs font-semibold text-amber-400 flex items-center gap-2">
                  <HelpCircle className="h-4 w-4" />
                  Important Business Rules
                </span>
                <ul className="space-y-1.5">
                  {crux.businessRules?.map((rule, idx) => (
                    <li key={idx} className="text-xs text-slate-300 flex items-start gap-1.5">
                      <span className="text-amber-400">•</span>
                      <span>{rule}</span>
                    </li>
                  ))}
                  {(!crux.businessRules || crux.businessRules.length === 0) && (
                    <li className="text-xs text-slate-500">Standard business domain logic.</li>
                  )}
                </ul>
              </div>

              {/* Existing Tests & Uncovered Behaviors */}
              <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-5 space-y-3">
                <span className="text-xs font-semibold text-purple-400 flex items-center gap-2">
                  <FileCode className="h-4 w-4" />
                  Existing Tests & Uncovered Behaviors
                </span>
                <div className="space-y-2 text-xs">
                  <div>
                    <span className="text-[11px] text-slate-500 font-semibold block mb-1">Uncovered Behaviors to Test:</span>
                    <ul className="space-y-1">
                      {crux.existingTestsAndUncovered?.uncoveredBehaviors?.map((u, idx) => (
                        <li key={idx} className="text-slate-300 flex items-start gap-1">
                          <span className="text-cyan-400">→</span>
                          <span>{u}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};

export default RepoAnalysisPage;
