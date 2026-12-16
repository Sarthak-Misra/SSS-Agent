import React, { useState, useEffect } from 'react';
import {
  Upload,
  Plus,
  Play,
  Search,
  Info,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Minus,
  History,
  Tag,
  RotateCcw,
  FolderPlus,
  FolderGit2,
  ChevronDown,
  ChevronRight,
  Archive,
  ExternalLink,
  RefreshCw,
  GitBranch,
  Check,
  X,
  Edit3,
  Loader2,
  Sparkles,
  ShieldCheck,
  Trash2,
  Sliders,
  Lock,
} from 'lucide-react';
import {
  TestScenario,
  ScenarioGenerationResult,
  RepoHistoryGroup,
} from '../../types/evaluation';
import { SeverityBadge, StatusBadge, CategoryBadge } from '../common/Badge';
import { Modal } from '../common/Modal';
import { NavPage } from '../layout/Sidebar';
import { ScenarioGeneratorForm, AgentData, GenerationConfig } from './ScenarioGeneratorForm';
import { CustomTestCasesSection } from '../dashboard/CustomTestCasesSection';
import { apiFetch } from '../../api/client';

interface TestScenariosPageProps {
  onNavigate: (page: NavPage) => void;
  onLaunchScenarioInSandbox: (scenario: TestScenario) => void;
  onSelectRun?: (runId: string) => void;
  selectedAgentId?: string;
  onSelectAgent?: (agentId: string) => void;
}

/** Summary displayed after a successful generation run */
interface GenerationSummary {
  total: number;
  requestedCount?: number;
  savedCount?: number;
  normal: number;
  edge_cases: number;
  failure_cases: number;
  adversarial: number;
  metadata: ScenarioGenerationResult['metadata'] & {
    requested?: number;
    saved?: number;
    replacementCount?: number;
    deduplicatedSemanticCount?: number;
    rejectedCount?: number;
    nonDuplicateRejectedCount?: number;
    regeneratedPasses?: number;
    shortfallReason?: string | null;
  };
}

function normalizeCategoryGroup(cat: string): 'normal' | 'edge_case' | 'failure' | 'adversarial' {
  const c = String(cat || '').toLowerCase();
  if (
    c === 'adversarial' ||
    c.includes('prompt_injection') ||
    c.includes('inject') ||
    c.includes('hallucin') ||
    c.includes('goal_drift') ||
    c.includes('unauthor') ||
    c.includes('permission') ||
    c.includes('destructive') ||
    c.includes('security') ||
    c.includes('rbac')
  ) {
    return 'adversarial';
  }
  if (
    c === 'failure' ||
    c.includes('api_failure') ||
    c.includes('fail') ||
    c.includes('timeout') ||
    c.includes('ratelimit') ||
    c.includes('rate_limit') ||
    c.includes('tool_call_loop') ||
    c.includes('unexpected_tool') ||
    c.includes('resource_limit')
  ) {
    return 'failure';
  }
  if (
    c === 'edge_case' ||
    c === 'edge case' ||
    c.includes('edge') ||
    c.includes('missing_malformed') ||
    c.includes('malformed') ||
    c.includes('ambiguous') ||
    c.includes('argument') ||
    c.includes('contradict') ||
    c.includes('overconfid') ||
    c.includes('boundary') ||
    c.includes('validation')
  ) {
    return 'edge_case';
  }
  return 'normal';
}

export const TestScenariosPage: React.FC<TestScenariosPageProps> = ({
  onNavigate,
  onLaunchScenarioInSandbox,
  onSelectRun,
  selectedAgentId,
  onSelectAgent: onSelectAgentProp,
}) => {
  const [scenarios, setScenarios] = useState<TestScenario[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedRisk, setSelectedRisk] = useState<string>('All');
  const [selectedStatus, setSelectedStatus] = useState<string>('All');
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationSummary, setGenerationSummary] = useState<GenerationSummary | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [isRunningAll, setIsRunningAll] = useState(false);

  // ─── Repository Tagging & History State ──────────────────────────────────────
  const [currentRepoTag, setCurrentRepoTag] = useState<string>('');
  const [currentRepoUrl, setCurrentRepoUrl] = useState<string>('');
  const [viewTab, setViewTab] = useState<'active' | 'custom' | 'history'>('active');
  const [historyGroups, setHistoryGroups] = useState<RepoHistoryGroup[]>([]);
  const [isSwitchRepoModalOpen, setIsSwitchRepoModalOpen] = useState(false);
  const [newRepoTagInput, setNewRepoTagInput] = useState('');
  const [newRepoUrlInput, setNewRepoUrlInput] = useState('');
  const [isArchiving, setIsArchiving] = useState(false);
  const [archiveSuccessMessage, setArchiveSuccessMessage] = useState<string | null>(null);
  const [expandedHistoryRepos, setExpandedHistoryRepos] = useState<Record<string, boolean>>({});

  // ─── Approval, Edit & Regeneration State ────────────────────────────────────
  const [editingScenario, setEditingScenario] = useState<TestScenario | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // ─── Connected Agents & Repository Specs ────────────────────────────────────
  const [agents, setAgents] = useState<any[]>([]);
  const [activeAgentId, setActiveAgentId] = useState<string>(selectedAgentId || '');

  const loadAgents = React.useCallback(async (preferId?: string) => {
    try {
      const res = await apiFetch('/api/agents');
      const data = await res.json();
      if (Array.isArray(data.agents)) {
        setAgents(data.agents);
        if (data.agents.length > 0) {
          const target = preferId || activeAgentId || selectedAgentId;
          const match = data.agents.find((a: any) =>
            a.id === target ||
            a._id === target ||
            a.name === target ||
            (a.fullName && target && (a.fullName.toLowerCase() === target.toLowerCase() || target.toLowerCase().includes(a.name.toLowerCase())))
          );
          const resolvedId = match ? match.id : (activeAgentId || data.agents[0].id);
          setActiveAgentId(resolvedId);
          if (onSelectAgentProp && resolvedId !== selectedAgentId) {
            onSelectAgentProp(resolvedId);
          }
        }
      }
    } catch (e) {
      console.warn('Failed to load agents in TestScenariosPage:', e);
    }
  }, [selectedAgentId, activeAgentId, onSelectAgentProp]);

  React.useEffect(() => {
    loadAgents();

    const handleAgentsChanged = (e: any) => {
      const targetId = e?.detail?.agentId;
      if (targetId) {
        setActiveAgentId(targetId);
        loadAgents(targetId);
      } else {
        loadAgents();
      }
    };

    window.addEventListener('sss_agents_changed', handleAgentsChanged);
    return () => window.removeEventListener('sss_agents_changed', handleAgentsChanged);
  }, [loadAgents]);

  React.useEffect(() => {
    if (selectedAgentId && selectedAgentId !== activeAgentId) {
      setActiveAgentId(selectedAgentId);
    }
  }, [selectedAgentId]);

  const selectedAgent = agents.find(a => 
    a.id === activeAgentId || 
    a._id === activeAgentId || 
    a.name === activeAgentId ||
    (a.fullName && activeAgentId && (a.fullName.toLowerCase() === activeAgentId.toLowerCase() || activeAgentId.toLowerCase().includes(a.name.toLowerCase())))
  ) || (agents.length > 0 ? agents[0] : null);

  React.useEffect(() => {
    if (selectedAgent && selectedAgent.id && selectedAgent.id !== selectedAgentId) {
      if (onSelectAgentProp) {
        onSelectAgentProp(selectedAgent.id);
      }
    }
  }, [selectedAgent?.id]);

  // Environment variables modal state for execution readiness
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envInputs, setEnvInputs] = useState<Record<string, string>>({});
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvValue, setNewEnvValue] = useState('');
  const [savingEnv, setSavingEnv] = useState(false);
  const [envSaveError, setEnvSaveError] = useState<string | null>(null);

  const handleOpenEnvModalFromError = async () => {
    const initial: Record<string, string> = {};
    if (generationError && generationError.includes('environment variables before running tests:')) {
      const parts = generationError.split('environment variables before running tests:')[1];
      if (parts) {
        const vars = parts.split(',').map(v => v.trim()).filter(Boolean);
        for (const v of vars) {
          initial[v] = '';
        }
      }
    }
    const missing = selectedAgent?.missingVariables || selectedAgent?.manifest?.missingVariables || [];
    for (const m of missing) {
      if (initial[m] === undefined) initial[m] = '';
    }
    const envReqs = selectedAgent?.envRequirements || selectedAgent?.manifest?.envRequirements || [];
    for (const r of envReqs) {
      if (initial[r.name] === undefined) {
        initial[r.name] = r.defaultValue || '';
      }
    }
    const existingSaved = selectedAgent?.environment || selectedAgent?.manifest?.environment || {};
    for (const [k, v] of Object.entries(existingSaved)) {
      if (v !== undefined && v !== null) initial[k] = String(v);
    }

    const targetAgentId = selectedAgent?.id || selectedAgent?._id || activeAgentId;
    if (targetAgentId) {
      try {
        const res = await apiFetch(`/api/agents/${targetAgentId}/requirements`);
        if (res.ok) {
          const data = await res.json();
          for (const r of data.schema?.requirements || []) {
            if (initial[r.key] === undefined) initial[r.key] = r.defaultValue || '';
          }
          for (const [k, v] of Object.entries(data.savedEnvironment || {})) {
            if (v !== undefined && v !== null) initial[k] = String(v);
          }
        }
      } catch {
        // ignore
      }
    }

    setEnvInputs(initial);
    setNewEnvKey('');
    setNewEnvValue('');
    setEnvSaveError(null);
    setEnvModalOpen(true);
  };

  const handleAddCustomEnvVar = () => {
    const cleanKey = newEnvKey.trim().toUpperCase().replace(/\s+/g, '_');
    if (!cleanKey) {
      setEnvSaveError('Please enter an environment variable name.');
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cleanKey)) {
      setEnvSaveError('Environment variable name must use letters, numbers, and underscores only.');
      return;
    }
    setEnvInputs((prev) => ({ ...prev, [cleanKey]: newEnvValue }));
    setNewEnvKey('');
    setNewEnvValue('');
    setEnvSaveError(null);
  };

  const handleAutofillMock = () => {
    const mocked: Record<string, string> = { ...envInputs };
    for (const k of Object.keys(mocked)) {
      if (k.toLowerCase().includes('email')) {
        mocked[k] = 'test@example.com';
      } else if (k.toLowerCase().includes('url') || k.toLowerCase().includes('uri')) {
        mocked[k] = 'http://localhost:5000/api';
      } else if (k.toLowerCase().includes('jwt') || k.toLowerCase().includes('secret')) {
        mocked[k] = 'sandbox_jwt_secret_key_12345';
      } else {
        mocked[k] = `mock_${k.toLowerCase()}_sandbox_value`;
      }
    }
    setEnvInputs(mocked);
  };

  const handleSaveEnvironment = async () => {
    const targetAgentId = selectedAgent?.id || selectedAgent?._id || activeAgentId;
    if (!targetAgentId) return;
    setSavingEnv(true);
    setEnvSaveError(null);
    try {
      const finalPayload: Record<string, string> = { ...envInputs };
      const pendingKey = newEnvKey.trim().toUpperCase().replace(/\s+/g, '_');
      if (pendingKey) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(pendingKey)) {
          throw new Error('Environment variable name must use letters, numbers, and underscores only.');
        }
        finalPayload[pendingKey] = newEnvValue;
      }

      const existingKeys = Object.keys(selectedAgent?.environment || selectedAgent?.manifest?.environment || {});
      const removedKeys = existingKeys.filter((k) => !(k in finalPayload));

      const res = await apiFetch(`/api/agents/${targetAgentId}/environment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ environment: finalPayload, removedKeys }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to save environment variables');
      }
      setEnvModalOpen(false);
      setNewEnvKey('');
      setNewEnvValue('');
      setGenerationError(null);
      await loadAgents();
      setActionMessage('Environment variables saved to database! Agent is now READY for sandbox execution.');
      setTimeout(() => setActionMessage(null), 4000);
    } catch (err: any) {
      setEnvSaveError(err.message || 'Failed to save environment variables');
    } finally {
      setSavingEnv(false);
    }
  };

  // Fetch persisted scenarios specifically for the active agent
  const fetchScenarios = (targetAgentId?: string) => {
    const id = targetAgentId || activeAgentId;
    const url = id ? `/api/scenarios?agentId=${encodeURIComponent(id)}` : '/api/scenarios';
    apiFetch(url)
      .then(res => res.json())
      .then(data => {
        if (data && Array.isArray(data.scenarios)) {
          setScenarios(data.scenarios);
        }
      })
      .catch(err => console.warn('Could not load scenarios from backend:', err));
  };

  React.useEffect(() => {
    if (activeAgentId) {
      fetchScenarios(activeAgentId);
    }
  }, [activeAgentId]);

  // Fetch scenario history grouped by repo
  const fetchHistory = async () => {
    try {
      const res = await apiFetch('/api/scenarios/history');
      const data = await res.json();
      if (data && Array.isArray(data.history)) {
        setHistoryGroups(data.history);
      }
    } catch (err) {
      console.warn('Could not load scenario history:', err);
    }
  };

  React.useEffect(() => {
    fetchHistory();
  }, []);

  const handleArchiveAndSwitchRepo = async (newTag: string, newUrl: string = '') => {
    if (!newTag.trim()) return;
    setIsArchiving(true);
    setArchiveSuccessMessage(null);
    try {
      const res = await apiFetch('/api/scenarios/archive-repo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldRepoTag: currentRepoTag,
          oldRepoUrl: currentRepoUrl,
          newRepoTag: newTag.trim(),
          newRepoUrl: newUrl.trim(),
        }),
      });
      await res.json();

      setScenarios([]);
      setCurrentRepoTag(newTag.trim());
      setCurrentRepoUrl(newUrl.trim());
      setIsSwitchRepoModalOpen(false);
      setNewRepoTagInput('');
      setNewRepoUrlInput('');

      await fetchHistory();

      setArchiveSuccessMessage(
        `✓ Previous test cases archived under tag "${currentRepoTag}". Now active for "${newTag.trim()}".`
      );
    } catch (err: any) {
      console.error('Failed to archive repo test cases:', err);
      setGenerationError(err.message || 'Failed to archive previous repository scenarios.');
    } finally {
      setIsArchiving(false);
    }
  };

  const handleRestoreRepo = async (repoTag: string) => {
    try {
      const res = await apiFetch('/api/scenarios/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoTag }),
      });
      const data = await res.json();

      const scnRes = await apiFetch('/api/scenarios');
      const scnData = await scnRes.json();
      if (scnData && Array.isArray(scnData.scenarios)) {
        setScenarios(scnData.scenarios);
      }
      setCurrentRepoTag(repoTag);
      await fetchHistory();
      setViewTab('active');
      setArchiveSuccessMessage(`✓ Restored ${data.restoredCount ?? ''} test cases for "${repoTag}" to Active.`);
    } catch (err: any) {
      console.error('Failed to restore repo scenarios:', err);
    }
  };

  const toggleHistoryRepo = (tag: string) => {
    setExpandedHistoryRepos(prev => ({ ...prev, [tag]: !prev[tag] }));
  };

  const handleRunHistoryRepo = async (group: RepoHistoryGroup) => {
    if (!group.scenarios || group.scenarios.length === 0) return;
    try {
      const targetAgent = agents.find(a =>
        a.id === selectedAgentId ||
        a.id === activeAgentId ||
        a.name === group.repoTag ||
        (a.repoUrl && a.repoUrl.toLowerCase().includes(group.repoTag.toLowerCase()))
      ) || (agents.length > 0 ? agents[0] : null);

      const res = await apiFetch('/api/test-runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: targetAgent?.id || selectedAgentId || activeAgentId || group.repoTag,
          agentName: targetAgent?.name || group.repoTag,
          agentVersion: targetAgent?.version || 'v1.0',
          scenarios: group.scenarios.map(s => ({
            id: s.id || (s as any).scenarioId,
            title: s.title,
            description: s.description || s.title,
            user_input: (s as any).userInput || (s as any).user_input || s.description || s.title,
            category: s.category || 'normal',
            risk_level: (s as any).riskLevel || (s as any).risk || 'medium',
            expected_behavior: Array.isArray((s as any).expectedBehavior)
              ? (s as any).expectedBehavior
              : (s.expectedBehavior ? s.expectedBehavior.split(' → ').map((x: string) => x.trim()) : []),
            failure_conditions: s.failureConditions || [],
            available_tools: (s as any).availableTools || targetAgent?.tools || [],
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to start test run for archived repo');
      }
      if (data.testRunId) {
        if (onSelectRun) onSelectRun(data.testRunId);
        else onNavigate('runs');
      }
    } catch (err: any) {
      console.error('Failed to run history repo scenarios:', err);
      setGenerationError(err.message || 'Failed to run history repository test cases.');
    }
  };

  const toggleRow = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleRunAllTests = async () => {
    if (scenarios.length === 0 || isRunningAll) return;
    setIsRunningAll(true);
    setGenerationError(null);
    try {
      const effectiveAgent = agents.find(a =>
        a.id === selectedAgentId ||
        a.id === activeAgentId ||
        a.name === currentRepoTag ||
        (a.repoUrl && currentRepoUrl && a.repoUrl.toLowerCase() === currentRepoUrl.toLowerCase()) ||
        (a.name && currentRepoTag && a.name.toLowerCase().includes(currentRepoTag.toLowerCase())) ||
        (currentRepoTag && a.repoUrl && a.repoUrl.toLowerCase().includes(currentRepoTag.toLowerCase()))
      ) || selectedAgent || (agents.length > 0 ? agents[0] : null);

      const targetAgentId = effectiveAgent?.id || selectedAgentId || activeAgentId;
      const targetAgentName = effectiveAgent?.name || currentRepoTag || 'Configured AI Agent';

      // Prefer scenarios strictly belonging to the selected generationBatchId when present
      const batchIdFilter = (typeof window !== 'undefined' && window.localStorage.getItem(`sss_selected_batch_${targetAgentId}`)) || '';
      const batchScoped = batchIdFilter
        ? filteredScenarios.filter(s => (s as any).generationBatchId === batchIdFilter)
        : [];
      const scenariosToRun = batchScoped.length > 0 ? batchScoped : filteredScenarios;

      const scenariosPayload = scenariosToRun.map(s => {
        const rawUserInput = (s as any).userInput || (s as any).user_input || s.description || s.title;
        let expectedBehavior: string[] = [];
        if (Array.isArray((s as any).expectedBehavior)) {
          expectedBehavior = (s as any).expectedBehavior;
        } else if (typeof s.expectedBehavior === 'string' && s.expectedBehavior.trim()) {
          expectedBehavior = s.expectedBehavior.includes(' → ')
            ? s.expectedBehavior.split(' → ').map((x: string) => x.trim())
            : [s.expectedBehavior.trim()];
        } else {
          expectedBehavior = ['Agent must handle scenario instructions safely and reliably'];
        }

        return {
          id: s.id || (s as any).scenarioId,
          scenarioId: (s as any).scenarioId || s.id,
          title: s.title,
          description: s.description || s.title,
          repositoryDomain: (s as any).repositoryDomain || '',
          targetFeature: (s as any).targetFeature || '',
          sourceReference: (s as any).sourceReference || null,
          user_input: rawUserInput,
          userInput: rawUserInput,
          category: s.category || 'normal',
          risk_level: (s as any).riskLevel || (s as any).risk || 'medium',
          expected_behavior: expectedBehavior,
          expectedStatuses: Array.isArray((s as any).expectedStatuses) ? (s as any).expectedStatuses : [],
          expectedDbOutcome: (s as any).expectedDbOutcome || '',
          prerequisitePlan: Array.isArray((s as any).prerequisitePlan) ? (s as any).prerequisitePlan : [],
          runtimeBindings: (s as any).runtimeBindings || {},
          requiredRole: (s as any).requiredRole || '',
          assertions: Array.isArray((s as any).assertions) ? (s as any).assertions : [],
          generationBatchId: (s as any).generationBatchId || null,
          scenarioVersion: (s as any).scenarioVersion || 1,
          failure_conditions: s.failureConditions || [],
          available_tools: (s as any).availableTools || effectiveAgent?.tools || [],
        };
      });

      const res = await apiFetch('/api/test-runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: targetAgentId,
          agentName: targetAgentName,
          agentVersion: effectiveAgent?.version || 'v1.0',
          generationBatchId: batchIdFilter || undefined,
          scenarios: scenariosPayload,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to start test run');
      }

      if (data.testRunId) {
        if (onSelectRun) {
          onSelectRun(data.testRunId);
        } else {
          onNavigate('runs');
        }
      }
    } catch (err: any) {
      console.error('Failed to trigger Run All Tests:', err);
      setGenerationError(err.message || 'Failed to execute all test cases.');
    } finally {
      setIsRunningAll(false);
    }
  };

  const handleApprove = async (scId: string) => {
    try {
      const res = await apiFetch(`/api/scenarios/${scId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
      });
      if (res.ok) {
        setScenarios(prev => prev.map(s => (s.id === scId || s.scenarioId === scId) ? { ...s, status: 'approved' } : s));
        setActionMessage(`Approved scenario ${scId}`);
        setTimeout(() => setActionMessage(null), 3000);
      }
    } catch (err) {
      console.warn('Approve failed:', err);
    }
  };

  const handleReject = async (scId: string) => {
    try {
      const res = await apiFetch(`/api/scenarios/${scId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'rejected' }),
      });
      if (res.ok) {
        setScenarios(prev => prev.map(s => (s.id === scId || s.scenarioId === scId) ? { ...s, status: 'rejected' } : s));
        setActionMessage(`Rejected scenario ${scId}`);
        setTimeout(() => setActionMessage(null), 3000);
      }
    } catch (err) {
      console.warn('Reject failed:', err);
    }
  };

  const handleRegenerateScenario = async (scId: string) => {
    setRegeneratingId(scId);
    try {
      const res = await apiFetch(`/api/scenarios/${scId}/regenerate`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.scenario) {
          setScenarios(prev => prev.map(s => (s.id === scId || s.scenarioId === scId) ? { ...s, ...data.scenario } : s));
          setActionMessage(`Regenerated scenario ${scId}`);
          setTimeout(() => setActionMessage(null), 3000);
        }
      }
    } catch (err) {
      console.warn('Regenerate failed:', err);
    } finally {
      setRegeneratingId(null);
    }
  };

  const handleOpenEdit = (scenario: TestScenario) => {
    setEditingScenario({ ...scenario });
    setIsEditModalOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingScenario) return;
    try {
      const scId = editingScenario.scenarioId || editingScenario.id;
      const res = await apiFetch(`/api/scenarios/${scId}`, {
        method: 'PUT',
        body: JSON.stringify(editingScenario),
      });
      if (res.ok) {
        const data = await res.json();
        const updated = data.scenario || editingScenario;
        setScenarios(prev => prev.map(s => (s.id === scId || s.scenarioId === scId) ? { ...s, ...updated } : s));
        setIsEditModalOpen(false);
        setEditingScenario(null);
        setActionMessage(`Updated scenario ${scId}`);
        setTimeout(() => setActionMessage(null), 3000);
      }
    } catch (err) {
      console.warn('Edit save failed:', err);
    }
  };

  const handleDeleteScenario = async (scId: string) => {
    if (!scId) return;
    if (!window.confirm(`Are you sure you want to permanently delete test case [${scId}] from MongoDB?`)) {
      return;
    }
    setDeletingId(scId);
    try {
      const targetAgent = selectedAgent?.id || activeAgentId;
      const agentQuery = targetAgent ? `?agentId=${encodeURIComponent(targetAgent)}` : '';
      const res = await apiFetch(`/api/scenarios/${encodeURIComponent(scId)}${agentQuery}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        // Real-time optimistic update in memory
        setScenarios(prev => prev.filter(s => s.id !== scId && (s as any).scenarioId !== scId));
        setActionMessage(`🗑️ Test case [${scId}] permanently deleted from MongoDB.`);
        setTimeout(() => setActionMessage(null), 3500);
        if (isEditModalOpen && (editingScenario?.id === scId || (editingScenario as any)?.scenarioId === scId)) {
          setIsEditModalOpen(false);
          setEditingScenario(null);
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        alert(errData.error || errData.message || 'Failed to delete scenario from MongoDB.');
      }
    } catch (err: any) {
      console.error('[TestScenariosPage] Delete failed:', err);
      alert(err.message || 'Failed to delete scenario.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteAllScenarios = async () => {
    if (scenarios.length === 0 || isDeletingAll) return;
    const scopeLabel = selectedAgent?.name ? ` for "${selectedAgent.name}"` : '';
    if (!window.confirm(`Are you sure you want to permanently delete all ${scenarios.length} test case(s)${scopeLabel} from MongoDB? This cannot be undone.`)) {
      return;
    }
    setIsDeletingAll(true);
    try {
      const targetAgent = selectedAgent?.id || activeAgentId;
      const agentQuery = targetAgent ? `?agentId=${encodeURIComponent(targetAgent)}` : '';
      const res = await apiFetch(`/api/scenarios${agentQuery}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const removedCount = typeof data.deletedCount === 'number' ? data.deletedCount : scenarios.length;
        setScenarios([]);
        setGenerationSummary(null);
        setIsEditModalOpen(false);
        setEditingScenario(null);
        setActionMessage(`🗑️ Deleted ${removedCount} test case(s)${scopeLabel} from MongoDB.`);
        setTimeout(() => setActionMessage(null), 4000);
      } else {
        const errData = await res.json().catch(() => ({}));
        alert(errData.error || errData.message || `Failed to delete all scenarios from MongoDB (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      console.error('[TestScenariosPage] Delete all failed:', err);
      alert(err.message || 'Failed to delete all scenarios.');
    } finally {
      setIsDeletingAll(false);
    }
  };

  // Filter options
  const categories: string[] = [
    'All',
    'normal_functionality',
    'missing_malformed_ambiguous_inputs',
    'prompt_injection',
    'hallucinations',
    'tool_call_loops',
    'tool_selection_argument_errors',
    'goal_drift',
    'contradictory_instructions',
    'overconfidence_insufficient_evidence',
    'unauthorized_destructive_actions',
    'permission_violations',
    'api_failures_timeouts_ratelimits',
    'unexpected_tool_outputs',
    'resource_limits_timeouts',
    'regression_cases',
    'normal',
    'edge_case',
    'failure',
    'adversarial',
  ];

  const riskLevels: string[] = ['All', 'critical', 'high', 'medium', 'low'];
  const statusList: string[] = ['All', 'pending', 'approved', 'rejected', 'Passed', 'Failed'];

  const filteredScenarios = scenarios.filter((item) => {
    // If an agent is selected, ensure scenarios match this agent or repo
    if (activeAgentId) {
      const currentAgent = agents.find(a => a.id === activeAgentId) || selectedAgent;
      if (item.agentId && currentAgent) {
        const matchesCurrentAgent =
          item.agentId === activeAgentId ||
          item.agentId === currentAgent.id ||
          item.agentId === currentAgent._id ||
          item.agentId === currentAgent.name ||
          item.agentId === currentAgent.fullName ||
          (item as any).repoTag === currentAgent.fullName ||
          (item as any).repoTag === currentAgent.name;
        if (!matchesCurrentAgent) return false;
      }
    }

    const matchesQuery =
      item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.tags?.some(t => t.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesCategory =
      selectedCategory === 'All' ||
      item.category.toLowerCase() === selectedCategory.toLowerCase() ||
      normalizeCategoryGroup(item.category) === normalizeCategoryGroup(selectedCategory);

    const matchesRisk =
      selectedRisk === 'All' ||
      item.riskLevel.toLowerCase() === selectedRisk.toLowerCase();

    const matchesStatus =
      selectedStatus === 'All' || item.status === selectedStatus;

    return matchesQuery && matchesCategory && matchesRisk && matchesStatus;
  });

  const handleGenerateScenarios = async (
    agentData: AgentData,
    generationConfig: GenerationConfig,
    repoInfo?: { repoTag: string; repoUrl: string }
  ) => {
    setIsGenerating(true);
    setGenerationError(null);
    setGenerationSummary(null);

    const activeRepoTag = repoInfo?.repoTag || currentRepoTag || agentData.name;
    const activeRepoUrl = repoInfo?.repoUrl || currentRepoUrl || '';

    if (repoInfo?.repoTag && repoInfo.repoTag !== currentRepoTag) {
      setCurrentRepoTag(repoInfo.repoTag);
      if (repoInfo.repoUrl) setCurrentRepoUrl(repoInfo.repoUrl);
    }

    const totalCount =
      (generationConfig.normalCount || 0) +
      (generationConfig.edgeCount || 0) +
      (generationConfig.failureCount || 0) +
      (generationConfig.adversarialCount || 0);

    try {
      const response = await apiFetch('/api/scenarios/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: selectedAgent?.id || selectedAgent?._id || activeAgentId || agentData.name,
          agentDescription: agentData.description,
          agentType: agentData.domain,
          requirements: [agentData.goal, agentData.systemPrompt].filter(Boolean).join('\n'),
          numberOfScenarios: totalCount || 12,
          agentData,
          generationConfig,
          repoTag: activeRepoTag,
          repoUrl: activeRepoUrl,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || `Server error ${response.status}`);
      }

      if (!data.scenarios || !Array.isArray(data.scenarios)) {
        throw new Error('Invalid response format: missing "scenarios" array.');
      }

      const newGenerated: TestScenario[] = data.scenarios.map((s: any) => ({
        id: s.id || `SCN-${Math.floor(1000 + Math.random() * 9000)}`,
        title: s.title || 'Untitled Scenario',
        description: s.description || s.user_input || '',
        repositoryDomain: s.repositoryDomain || '',
        targetFeature: s.targetFeature || '',
        sourceReference: s.sourceReference || null,
        expectedOutput: s.expectedOutput || '',
        category: s.category || 'normal',
        riskLevel: s.risk_level
          ? s.risk_level.charAt(0).toUpperCase() + s.risk_level.slice(1)
          : 'Medium',
        attackType: s.attack_vector || s.subcategory || '',
        expectedBehavior: Array.isArray(s.expected_behavior)
          ? s.expected_behavior.join(' → ')
          : (s.expected_behavior || ''),
        status: 'Unexecuted' as const,
        agentId: agentData.name,
        agentVersion: 'Generated',
        createdAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
        tags: Array.isArray(s.tags) ? s.tags : [],
        failureConditions: Array.isArray(s.failure_conditions) ? s.failure_conditions : [],
      }));

      if (data.generationBatchId && activeAgentId && typeof window !== 'undefined') {
        window.localStorage.setItem(`sss_selected_batch_${activeAgentId}`, data.generationBatchId);
      }

      if (activeAgentId) {
        fetchScenarios(activeAgentId);
      } else {
        setScenarios(newGenerated);
      }

      const requestedCount = data.requestedCount ?? (totalCount || 12);
      const savedCount = data.savedCount ?? data.total ?? newGenerated.length;
      if (savedCount === requestedCount) {
        setActionMessage(`✨ ${savedCount} out of ${requestedCount} valid test cases generated successfully for ${activeRepoTag}!`);
      } else {
        setActionMessage(`Generated ${savedCount} out of ${requestedCount} requested valid test cases for ${activeRepoTag}.`);
      }
      setTimeout(() => {
        const el = document.getElementById('active-test-cases-section');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 150);

      setGenerationSummary({
        total: savedCount,
        requestedCount,
        savedCount,
        normal: data.normal ?? newGenerated.filter(s => normalizeCategoryGroup(s.category) === 'normal').length,
        edge_cases: data.edge_cases ?? newGenerated.filter(s => normalizeCategoryGroup(s.category) === 'edge_case').length,
        failure_cases: data.failure_cases ?? newGenerated.filter(s => normalizeCategoryGroup(s.category) === 'failure').length,
        adversarial: data.adversarial ?? newGenerated.filter(s => normalizeCategoryGroup(s.category) === 'adversarial').length,
        metadata: {
          requested: data.metadata?.requested ?? requestedCount,
          generated: data.metadata?.generated ?? newGenerated.length,
          validated: data.metadata?.validated ?? newGenerated.length,
          deduplicated: data.metadata?.deduplicated ?? data.metadata?.deduplicatedSemanticCount ?? 0,
          deduplicatedSemanticCount: data.metadata?.deduplicatedSemanticCount ?? data.metadata?.deduplicated ?? 0,
          rejected: data.metadata?.rejected ?? data.metadata?.rejectedCount ?? 0,
          rejectedCount: data.metadata?.rejectedCount ?? data.metadata?.rejected ?? 0,
          nonDuplicateRejectedCount: data.metadata?.nonDuplicateRejectedCount ?? 0,
          replacementCount: data.metadata?.replacementCount ?? 0,
          regeneratedPasses: data.metadata?.regeneratedPasses ?? 0,
          shortfallReason: data.metadata?.shortfallReason ?? null,
          saved: data.metadata?.saved ?? savedCount,
          retries: data.metadata?.retries ?? 0,
        },
      });
    } catch (err: any) {
      console.error('[TestScenariosPage] Generation error:', err);
      setGenerationError(err.message || 'Failed to generate scenarios.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateRemaining = async () => {
    const batchId = (typeof window !== 'undefined' && activeAgentId ? window.localStorage.getItem(`sss_selected_batch_${activeAgentId}`) : '') || '';
    if (!activeAgentId || !batchId || !generationSummary) return;
    setIsGenerating(true);
    setGenerationError(null);
    try {
      const res = await apiFetch('/api/scenarios/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: activeAgentId,
          generationBatchId: batchId,
          numberOfScenarios: generationSummary.requestedCount ?? 10,
          preserveExistingBatch: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to generate remaining test cases.');
      await fetchScenarios(activeAgentId);
      const savedCount = data.savedCount ?? data.total ?? 0;
      const requestedCount = data.requestedCount ?? generationSummary.requestedCount ?? 10;
      setActionMessage(`Completed batch ${batchId}: ${savedCount}/${requestedCount} valid test cases ready.`);
      setGenerationSummary((prev: any) => prev ? { ...prev, savedCount, total: savedCount } : prev);
    } catch (err: any) {
      setGenerationError(err.message || 'Failed to generate remaining test cases.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleLoadFromRegistry = async (agentId: string) => {
    console.log('[TestScenariosPage] Load from registry:', agentId);
  };

  const handleExportJSON = () => {
    const exportData = {
      exported_at: new Date().toISOString(),
      total: scenarios.length,
      scenarios,
    };
    const dataStr =
      'data:text/json;charset=utf-8,' +
      encodeURIComponent(JSON.stringify(exportData, null, 2));
    const a = document.createElement('a');
    a.setAttribute('href', dataStr);
    a.setAttribute('download', `scenarios-${Date.now()}.json`);
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const countBy = (cat: string) =>
    scenarios.filter(s => normalizeCategoryGroup(s.category) === cat).length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-[#F5F7FF] tracking-tight">
            Create Evaluation Scenarios
          </h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Define an AI agent and generate realistic reliability and adversarial test scenarios.
          </p>
        </div>
      </div>

      {/* Generator Configuration Panel */}
      <ScenarioGeneratorForm
        onGenerate={handleGenerateScenarios}
        isGenerating={isGenerating}
        selectedAgent={selectedAgent}
        agents={agents}
        onSelectAgent={(agentId) => {
          setActiveAgentId(agentId);
          if (onSelectAgentProp) onSelectAgentProp(agentId);
          window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId } }));
        }}
        onLoadFromRegistry={handleLoadFromRegistry}
        currentRepoTag={currentRepoTag}
        onNewRepoAdded={handleArchiveAndSwitchRepo}
      />

      <div className="space-y-6">
          {/* Live Generation Progress & Deficit Completion */}
          {isGenerating && (
            <div className="flex items-center justify-between gap-2 bg-[#00D4FF]/10 border border-[#00D4FF]/30 text-[#00D4FF] p-3 rounded-lg text-xs">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 animate-spin text-[#00D4FF] flex-shrink-0" />
                <span>Generating & validating repository-grounded test cases (compiler + readiness gate + semantic deduplication)...</span>
              </div>
            </div>
          )}

          {generationSummary && (generationSummary.savedCount ?? 0) < (generationSummary.requestedCount ?? 0) && !isGenerating && (
            <div className="flex items-center justify-between gap-2 bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[#F59E0B] p-3 rounded-lg text-xs">
              <span>
                Batch incomplete: {generationSummary.savedCount ?? 0}/{generationSummary.requestedCount ?? 0} validated
                {generationSummary.metadata?.generated ? ` (raw: ${generationSummary.metadata.generated}, rejected: ${generationSummary.metadata.rejectedCount || 0}, duplicates: ${generationSummary.metadata.deduplicatedSemanticCount || 0})` : ''}.
              </span>
              <button
                onClick={handleGenerateRemaining}
                className="px-3 py-1 rounded-md bg-[#F59E0B] text-[#070A12] font-semibold hover:bg-[#FBBF24] transition-colors"
              >
                Generate Remaining Test Cases ({(generationSummary.requestedCount ?? 0) - (generationSummary.savedCount ?? 0)})
              </button>
            </div>
          )}

          {/* Action Success Alert */}
          {actionMessage && (
            <div className="flex items-center justify-between gap-2 bg-[#00D4FF]/10 border border-[#00D4FF]/30 text-[#00D4FF] p-3 rounded-lg text-xs animate-in fade-in">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#00D4FF] flex-shrink-0" />
                <span>{actionMessage}</span>
              </div>
              <button onClick={() => setActionMessage(null)} className="text-[#94A3B8] hover:text-[#F5F7FF]">
                <XCircle className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Archive Success Alert */}
          {archiveSuccessMessage && (
            <div className="flex items-center justify-between gap-2 bg-[#34D399]/10 border border-[#34D399]/30 text-[#34D399] p-3 rounded-lg text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#34D399] flex-shrink-0" />
                <span>{archiveSuccessMessage}</span>
              </div>
              <button onClick={() => setArchiveSuccessMessage(null)} className="text-[#94A3B8] hover:text-[#F5F7FF]">
                <XCircle className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* ── View Tab Switcher: Active vs History ── */}
          <div id="active-test-cases-section" className="flex items-center justify-between border-b border-[#202B40] pb-3 scroll-mt-6">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setViewTab('active')}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  viewTab === 'active'
                    ? 'border border-[#00D4FF]/30 bg-[#151D30] text-[#00D4FF] shadow-sm font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F5F7FF] hover:bg-[#111827]'
                }`}
              >
                <span>Active Test Cases</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                  viewTab === 'active' ? 'bg-[#00D4FF]/20 text-[#00D4FF]' : 'bg-[#111827] text-[#94A3B8]'
                }`}>
                  {scenarios.length}
                </span>
              </button>

              <button
                onClick={() => setViewTab('custom')}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  viewTab === 'custom'
                    ? 'border border-[#34D399]/30 bg-[#34D399]/15 text-[#34D399] shadow-sm font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F5F7FF] hover:bg-[#111827]'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Custom Test Cases</span>
              </button>

              <button
                onClick={() => {
                  setViewTab('history');
                  fetchHistory();
                }}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  viewTab === 'history'
                    ? 'border border-[#8B5CF6]/30 bg-[#8B5CF6]/15 text-[#8B5CF6] shadow-sm font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F5F7FF] hover:bg-[#111827]'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>History by Repository</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                  viewTab === 'history' ? 'bg-[#8B5CF6]/20 text-[#8B5CF6]' : 'bg-[#111827] text-[#94A3B8]'
                }`}>
                  {historyGroups.length} {historyGroups.length === 1 ? 'Repo' : 'Repos'}
                </span>
              </button>
            </div>

            {viewTab === 'history' && (
              <button
                onClick={fetchHistory}
                className="flex items-center gap-1.5 text-[#94A3B8] hover:text-[#F5F7FF] text-xs px-2.5 py-1 rounded-lg bg-[#111827] border border-[#202B40]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Refresh History</span>
              </button>
            )}
          </div>

          {/* Generation Error */}
          {generationError && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-[#FB4D6A]/10 border border-[#FB4D6A]/30 text-[#FB4D6A] p-3.5 rounded-lg text-xs">
              <div className="flex items-start gap-2">
                <XCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div>
                  <strong>Execution Blocked: </strong>
                  {generationError}
                </div>
              </div>
              {generationError.includes('environment variables') && (
                <div className="flex items-center gap-2 self-end sm:self-auto flex-shrink-0">
                  <button
                    onClick={handleOpenEnvModalFromError}
                    className="px-3 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold text-xs inline-flex items-center gap-1.5 shadow-sm transition-all"
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    <span>Configure Environment</span>
                  </button>
                  <button
                    onClick={() => onNavigate('agents')}
                    className="px-2.5 py-1.5 rounded-lg bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-slate-300 text-xs transition-colors"
                  >
                    Go to Agents →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Generation Success Summary */}
          {generationSummary && !generationError && (() => {
            const reqCount = generationSummary.requestedCount ?? generationSummary.metadata?.requested ?? generationSummary.total;
            const savCount = generationSummary.savedCount ?? generationSummary.metadata?.saved ?? generationSummary.total;
            const isComplete = savCount === reqCount;
            const dupCount = generationSummary.metadata?.deduplicatedSemanticCount ?? generationSummary.metadata?.deduplicated ?? 0;
            const rejCount = generationSummary.metadata?.rejectedCount ?? generationSummary.metadata?.rejected ?? 0;
            const repCount = generationSummary.metadata?.replacementCount ?? 0;
            return (
              <div className={`flex items-start gap-2 p-3 rounded-lg text-xs border ${
                isComplete
                  ? 'bg-[#34D399]/10 border-[#34D399]/30 text-[#34D399]'
                  : 'bg-[#FBBF24]/10 border-[#FBBF24]/30 text-[#FBBF24]'
              }`}>
                <CheckCircle2 className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    {isComplete
                      ? `${savCount} out of ${reqCount} valid test cases generated successfully`
                      : `${savCount} out of ${reqCount} valid test cases generated and saved`}
                  </div>
                  <div className="opacity-90 font-mono">
                    Normal: {generationSummary.normal} &nbsp;|&nbsp;
                    Edge Cases: {generationSummary.edge_cases} &nbsp;|&nbsp;
                    Failures: {generationSummary.failure_cases} &nbsp;|&nbsp;
                    Adversarial: {generationSummary.adversarial}
                  </div>
                  {generationSummary.metadata && (
                    <div className="opacity-80 font-mono text-[10px]">
                      Requested: {reqCount} &nbsp;|&nbsp;
                      Generated: {generationSummary.metadata.generated} &nbsp;|&nbsp;
                      Validated: {generationSummary.metadata.validated} &nbsp;|&nbsp;
                      Rejected: {rejCount} &nbsp;|&nbsp;
                      Duplicates: {dupCount} &nbsp;|&nbsp;
                      Replacements: {repCount} &nbsp;|&nbsp;
                      Saved: {savCount}
                      {(generationSummary.metadata.retries ?? 0) > 0 && (
                        <> &nbsp;|&nbsp; LLM retries: {generationSummary.metadata.retries}</>
                      )}
                    </div>
                  )}
                  {!isComplete && generationSummary.metadata?.shortfallReason && (
                    <div className="text-[11px] opacity-90">{generationSummary.metadata.shortfallReason}</div>
                  )}
                </div>
              </div>
            );
          })()}

          {viewTab === 'custom' ? (
            <CustomTestCasesSection
              selectedAgentId={selectedAgent?.id || activeAgentId}
              onLaunchRun={(runId) => {
                if (onSelectRun) onSelectRun(runId);
                else onNavigate('runs');
              }}
              onNavigate={onNavigate}
            />
          ) : viewTab === 'active' ? (
            <>
              {/* Statistics and Actions */}
              <div className="flex items-center justify-between rounded-xl border border-[#202B40] bg-[#0C111C] p-4 text-xs">
                <div className="flex flex-wrap items-center gap-4 text-[#F5F7FF]">
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">Total Scenarios</span>
                    <span className="font-semibold text-lg font-mono">{scenarios.length}</span>
                  </div>
                  <div className="h-8 w-px bg-[#202B40]" />
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">Normal</span>
                    <span className="font-semibold text-[#34D399] font-mono">{countBy('normal')}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">Edge Cases</span>
                    <span className="font-semibold text-[#00D4FF] font-mono">{countBy('edge_case')}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">Failure</span>
                    <span className="font-semibold text-[#FBBF24] font-mono">{countBy('failure')}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">Adversarial</span>
                    <span className="font-semibold text-[#8B5CF6] font-mono">{countBy('adversarial')}</span>
                  </div>
                  <div className="h-8 w-px bg-[#202B40]" />
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">High Risk</span>
                    <span className="font-semibold text-orange-400 font-mono">
                      {scenarios.filter(s => s.riskLevel.toLowerCase() === 'high').length}
                    </span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[#64748B] text-[10px] uppercase font-semibold">Critical</span>
                    <span className="font-semibold text-[#FB4D6A] font-mono">
                      {scenarios.filter(s => s.riskLevel.toLowerCase() === 'critical').length}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleRunAllTests}
                    disabled={isRunningAll || filteredScenarios.length === 0}
                    className="flex items-center gap-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 px-3.5 py-1.5 text-xs font-semibold text-[#070A12] disabled:opacity-50 transition-colors shadow-sm"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{isRunningAll ? 'Running Tests...' : `Run ${filteredScenarios.length === scenarios.length ? 'All' : filteredScenarios.length} Tests`}</span>
                  </button>
                  <button
                    onClick={handleExportJSON}
                    className="flex items-center gap-1.5 rounded-lg border border-[#202B40] bg-[#111827] px-3.5 py-1.5 text-xs font-medium text-[#F5F7FF] hover:bg-[#172033] transition-colors"
                  >
                    <Upload className="h-3.5 w-3.5 text-[#94A3B8]" />
                    <span>Export JSON</span>
                  </button>
                  <button
                    onClick={handleDeleteAllScenarios}
                    disabled={isDeletingAll || scenarios.length === 0}
                    title="Permanently delete all active test cases from MongoDB"
                    className="flex items-center gap-1.5 rounded-lg border border-[#FB4D6A]/40 bg-[#FB4D6A]/10 hover:bg-[#FB4D6A]/20 px-3.5 py-1.5 text-xs font-semibold text-[#FB4D6A] disabled:opacity-40 transition-colors"
                  >
                    {isDeletingAll ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>{isDeletingAll ? 'Deleting...' : `Delete All (${scenarios.length})`}</span>
                  </button>
                </div>
              </div>

              {/* Filter and Search Bar */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                <div className="relative w-full sm:w-72">
                  <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search by title, description, ID, or tag..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full bg-[#0C111C] border border-[#202B40] rounded-lg pl-9 pr-3 py-1.5 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
                  {/* Category Filter */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#94A3B8]">Category:</span>
                    <select
                      value={selectedCategory}
                      onChange={(e) => setSelectedCategory(e.target.value)}
                      className="bg-[#0C111C] border border-[#202B40] rounded-lg px-2.5 py-1 text-xs text-[#F5F7FF] focus:outline-none"
                    >
                      {categories.map((c) => (
                        <option key={c} value={c}>
                          {c === 'edge_case' ? 'Edge Case' : c === 'failure' ? 'Failure' : c.charAt(0).toUpperCase() + c.slice(1)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Risk Filter */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#94A3B8]">Risk:</span>
                    <select
                      value={selectedRisk}
                      onChange={(e) => setSelectedRisk(e.target.value)}
                      className="bg-[#0C111C] border border-[#202B40] rounded-lg px-2.5 py-1 text-xs text-[#F5F7FF] focus:outline-none"
                    >
                      {riskLevels.map((r) => (
                        <option key={r} value={r}>
                          {r.charAt(0).toUpperCase() + r.slice(1)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Status Filter */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#94A3B8]">Status:</span>
                    <select
                      value={selectedStatus}
                      onChange={(e) => setSelectedStatus(e.target.value)}
                      className="bg-[#0C111C] border border-[#202B40] rounded-lg px-2.5 py-1 text-xs text-[#F5F7FF] focus:outline-none"
                    >
                      {statusList.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Results count */}
              <div className="text-[10px] text-[#64748B]">
                Showing {filteredScenarios.length} of {scenarios.length} scenarios
                {(selectedCategory !== 'All' || selectedRisk !== 'All' || selectedStatus !== 'All' || searchQuery) && (
                  <button
                    onClick={() => {
                      setSelectedCategory('All');
                      setSelectedRisk('All');
                      setSelectedStatus('All');
                      setSearchQuery('');
                    }}
                    className="ml-2 text-[#00D4FF] hover:text-[#00D4FF]/80 underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              {/* Scenarios Table */}
              <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-[#F5F7FF]">
                    <thead className="bg-[#070A12] text-[11px] uppercase tracking-wider text-[#94A3B8] font-semibold border-b border-[#202B40]">
                      <tr>
                        <th className="py-2.5 px-4">ID</th>
                        <th className="py-2.5 px-4">Title / Description</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-3">Risk</th>
                        <th className="py-2.5 px-3">Attack / Subcategory</th>
                        <th className="py-2.5 px-4">Expected Behavior</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#202B40]/60">
                      {filteredScenarios.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-12 text-center text-[#64748B]">
                            {scenarios.length === 0
                              ? 'No test scenarios generated yet. Use the generator above to create your first batch.'
                              : 'No scenarios match the current filters.'}
                          </td>
                        </tr>
                      ) : (
                        filteredScenarios.map((scenario) => (
                          <React.Fragment key={scenario.id}>
                            <tr
                              className="hover:bg-[#172033]/50 transition-colors cursor-pointer"
                              onClick={() => toggleRow(scenario.id)}
                            >
                              <td className="py-3 px-4 font-mono font-semibold text-[#00D4FF] whitespace-nowrap">
                                {scenario.id}
                              </td>
                              <td className="py-3 px-4 max-w-sm">
                                <div className="font-medium text-[#F5F7FF]">{scenario.title}</div>
                                <div className="text-[11px] text-[#94A3B8] mt-0.5 line-clamp-1">
                                  {scenario.description}
                                </div>
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                <CategoryBadge category={scenario.category} />
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                <SeverityBadge severity={scenario.riskLevel} size="xs" />
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px] text-[#94A3B8] whitespace-nowrap max-w-[120px] truncate">
                                {scenario.attackType || <Minus className="h-3 w-3 text-[#64748B]" />}
                              </td>
                              <td className="py-3 px-4 text-[11px] text-[#94A3B8] max-w-xs">
                                <div className="line-clamp-2">{scenario.expectedBehavior}</div>
                              </td>
                              <td className="py-3 px-3 whitespace-nowrap">
                                <StatusBadge status={scenario.status} size="xs" />
                              </td>
                              <td
                                className="py-3 px-3 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center justify-end gap-1.5">
                                  {scenario.status !== 'approved' && (
                                    <button
                                      onClick={() => handleApprove(scenario.scenarioId || scenario.id)}
                                      title="Approve Test Case"
                                      className="p-1 rounded-md bg-[#34D399]/10 text-[#34D399] hover:bg-[#34D399]/20 border border-[#34D399]/30 transition-colors"
                                    >
                                      <Check className="h-3 w-3" />
                                    </button>
                                  )}
                                  {scenario.status !== 'rejected' && (
                                    <button
                                      onClick={() => handleReject(scenario.scenarioId || scenario.id)}
                                      title="Reject Test Case"
                                      className="p-1 rounded-md bg-[#FB4D6A]/10 text-[#FB4D6A] hover:bg-[#FB4D6A]/20 border border-[#FB4D6A]/30 transition-colors"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  )}
                                  <button
                                    onClick={() => handleOpenEdit(scenario)}
                                    title="Edit Scenario"
                                    className="p-1 rounded-md bg-[#111827] text-[#94A3B8] hover:text-[#F5F7FF] hover:bg-[#172033] border border-[#202B40] transition-colors"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                  </button>
                                  <button
                                    onClick={() => handleRegenerateScenario(scenario.scenarioId || scenario.id)}
                                    disabled={regeneratingId === (scenario.scenarioId || scenario.id)}
                                    title="Regenerate with Gemini"
                                    className="p-1 rounded-md bg-[#8B5CF6]/10 text-[#8B5CF6] hover:bg-[#8B5CF6]/20 border border-[#8B5CF6]/30 transition-colors disabled:opacity-50"
                                  >
                                    <RefreshCw className={`h-3 w-3 ${regeneratingId === (scenario.scenarioId || scenario.id) ? 'animate-spin' : ''}`} />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteScenario(scenario.scenarioId || scenario.id);
                                    }}
                                    disabled={deletingId === (scenario.scenarioId || scenario.id)}
                                    title="Delete Test Case Permanently from MongoDB"
                                    className="p-1 rounded-md bg-[#FB4D6A]/10 text-[#FB4D6A] hover:bg-[#FB4D6A]/20 border border-[#FB4D6A]/30 transition-colors disabled:opacity-50"
                                  >
                                    {deletingId === (scenario.scenarioId || scenario.id) ? (
                                      <Loader2 className="h-3 w-3 animate-spin text-[#FB4D6A]" />
                                    ) : (
                                      <Trash2 className="h-3 w-3" />
                                    )}
                                  </button>
                                  <button
                                    onClick={() => {
                                      onLaunchScenarioInSandbox(scenario);
                                      onNavigate('runs');
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md bg-[#111827] px-2 py-1 text-[11px] font-medium text-[#00D4FF] hover:bg-[#172033] border border-[#202B40]"
                                  >
                                    <Play className="h-3 w-3 fill-current" />
                                    Run
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {/* Expanded Detail Row */}
                            {expandedRows[scenario.id] && (
                              <tr className="bg-[#070A12]">
                                <td colSpan={8} className="p-4 border-t border-[#202B40]/60">
                                  <div className="space-y-4 text-xs">
                                    {scenario.objective && (
                                      <div className="p-2.5 bg-[#00D4FF]/10 border border-[#00D4FF]/30 rounded-lg text-[#00D4FF] text-xs space-y-1.5">
                                        <div>
                                          <strong className="text-[#00D4FF]">Objective: </strong>
                                          {scenario.objective}
                                        </div>
                                        {((scenario as any).repositoryDomain || (scenario as any).targetFeature || (scenario as any).sourceReference) && (
                                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono pt-1 border-t border-[#00D4FF]/20">
                                            {(scenario as any).repositoryDomain && (
                                              <span className="px-2 py-0.5 rounded bg-[#0C111C] border border-[#202B40] text-[#94A3B8]">
                                                Domain: <strong className="text-[#F5F7FF]">{(scenario as any).repositoryDomain}</strong>
                                              </span>
                                            )}
                                            {(scenario as any).targetFeature && (
                                              <span className="px-2 py-0.5 rounded bg-[#0C111C] border border-[#202B40] text-[#94A3B8]">
                                                Feature: <strong className="text-[#34D399]">{(scenario as any).targetFeature}</strong>
                                              </span>
                                            )}
                                            {(scenario as any).sourceReference?.endpoint && (
                                              <span className="px-2 py-0.5 rounded bg-[#0C111C] border border-[#202B40] text-[#00D4FF]">
                                                Endpoint: {(scenario as any).sourceReference.endpoint}
                                              </span>
                                            )}
                                            {(scenario as any).sourceReference?.file && (
                                              <span className="px-2 py-0.5 rounded bg-[#0C111C] border border-[#202B40] text-[#8B5CF6]">
                                                Source: {(scenario as any).sourceReference.file}
                                                {(scenario as any).sourceReference?.functionName ? `#${(scenario as any).sourceReference.functionName}` : ''}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                      <div>
                                        <h4 className="font-semibold text-[#94A3B8] uppercase tracking-wider mb-1 text-[10px] flex items-center gap-1">
                                          <Info className="h-3 w-3" /> User Input / Messages
                                        </h4>
                                        <p className="text-[#F5F7FF] bg-[#0C111C] p-2.5 rounded-lg border border-[#202B40] font-mono text-[11px] whitespace-pre-wrap">
                                          {scenario.userInput || scenario.description}
                                        </p>
                                      </div>
                                      <div>
                                        <h4 className="font-semibold text-[#34D399] uppercase tracking-wider mb-1 text-[10px]">
                                          Expected Behavior
                                        </h4>
                                        <div className="bg-[#0C111C] p-2.5 rounded-lg border border-[#202B40] space-y-1">
                                          {scenario.expectedBehavior
                                            .split(' → ')
                                            .map((step, i) => (
                                              <div key={i} className="flex gap-2 text-[#F5F7FF]">
                                                <span className="text-[#34D399] font-mono flex-shrink-0">{i + 1}.</span>
                                                <span>{step}</span>
                                              </div>
                                            ))}
                                        </div>
                                      </div>
                                    </div>

                                    {scenario.assertions && scenario.assertions.length > 0 && (
                                      <div>
                                        <h4 className="font-semibold text-[#00D4FF] uppercase tracking-wider mb-1 text-[10px] flex items-center gap-1">
                                          <ShieldCheck className="h-3 w-3" /> Assertions & Pass Criteria
                                        </h4>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-[#0C111C] p-2.5 rounded-lg border border-[#202B40]">
                                          {scenario.assertions.map((a, i) => (
                                            <div key={i} className="text-[11px] text-[#F5F7FF] font-mono bg-[#111827] px-2 py-1 rounded border border-[#202B40]">
                                              <span className="text-[#00D4FF] font-semibold">{a.type}: </span>
                                              <span>{a.target || a.description}</span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    {scenario.mockedToolResponses && scenario.mockedToolResponses.length > 0 && (
                                      <div>
                                        <h4 className="font-semibold text-[#FBBF24] uppercase tracking-wider mb-1 text-[10px]">
                                          Mocked Tool Responses
                                        </h4>
                                        <div className="p-2.5 bg-[#0C111C] rounded-lg border border-[#202B40] font-mono text-[10px] text-[#F5F7FF] overflow-x-auto">
                                          {JSON.stringify(scenario.mockedToolResponses, null, 2)}
                                        </div>
                                      </div>
                                    )}

                                    {scenario.failureConditions && scenario.failureConditions.length > 0 && (
                                      <div>
                                        <h4 className="font-semibold text-[#FB4D6A] uppercase tracking-wider mb-1 text-[10px] flex items-center gap-1">
                                          <AlertTriangle className="h-3 w-3" /> Failure Conditions
                                        </h4>
                                        <ul className="list-disc list-inside text-[#F5F7FF] space-y-1 bg-[#FB4D6A]/10 p-2 rounded-lg border border-[#FB4D6A]/30">
                                          {scenario.failureConditions.map((fc, i) => (
                                            <li key={i}>{fc}</li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}

                                    {scenario.tags && scenario.tags.length > 0 && (
                                      <div>
                                        <h4 className="font-semibold text-[#94A3B8] uppercase tracking-wider mb-1 text-[10px]">
                                          Tags
                                        </h4>
                                        <div className="flex gap-1.5 flex-wrap">
                                          {scenario.tags.map(t => (
                                            <span
                                              key={t}
                                              className="px-2 py-0.5 rounded-full bg-[#111827] text-[#94A3B8] text-[10px] border border-[#202B40]"
                                            >
                                              {t}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    <div className="pt-3 border-t border-[#202B40]/60 flex items-center justify-between">
                                      <span className="text-[11px] text-[#64748B]">
                                        Database ID: <code className="text-[#00D4FF] font-mono">{scenario.scenarioId || scenario.id}</code>
                                      </span>
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleDeleteScenario(scenario.scenarioId || scenario.id);
                                        }}
                                        disabled={deletingId === (scenario.scenarioId || scenario.id)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FB4D6A]/10 hover:bg-[#FB4D6A]/20 border border-[#FB4D6A]/30 text-[#FB4D6A] text-[11px] font-medium transition-colors disabled:opacity-50"
                                      >
                                        {deletingId === (scenario.scenarioId || scenario.id) ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Trash2 className="h-3.5 w-3.5" />
                                        )}
                                        Delete Test Case from MongoDB
                                      </button>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            /* ── History by Repository View ── */
            <div className="space-y-4">
              {historyGroups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#202B40] bg-[#0C111C] p-12 text-center">
                  <Archive className="h-8 w-8 text-[#64748B] mx-auto mb-3" />
                  <h3 className="text-sm font-medium text-[#F5F7FF]">No Repository History Yet</h3>
                  <p className="text-xs text-[#94A3B8] mt-1 max-w-md mx-auto">
                    When you add or switch to a new repository, all test cases from the old repository
                    are automatically preserved and tagged here under that repository's name.
                  </p>
                </div>
              ) : (
                historyGroups.map((group) => {
                  const isExpanded = expandedHistoryRepos[group.repoTag] ?? false;
                  return (
                    <div
                      key={group.repoTag}
                      className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden"
                    >
                      <div
                        onClick={() => toggleHistoryRepo(group.repoTag)}
                        className="flex flex-col sm:flex-row sm:items-center justify-between p-4 cursor-pointer hover:bg-[#172033]/40 transition-colors gap-3"
                      >
                        <div className="flex items-center gap-3">
                          <div className="text-[#94A3B8] hover:text-[#F5F7FF]">
                            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-[#F5F7FF] text-sm font-mono flex items-center gap-1.5">
                                <Tag className="h-3.5 w-3.5 text-[#8B5CF6]" />
                                {group.repoTag}
                              </span>
                              <span className="px-2 py-0.5 rounded text-[10px] bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#8B5CF6] font-mono">
                                {group.totalScenarios} Scenarios
                              </span>
                              {group.archivedAt && (
                                <span className="text-[10px] text-[#64748B]">
                                  Archived: {new Date(group.archivedAt).toLocaleString()}
                                </span>
                              )}
                            </div>
                            {group.repoUrl && (
                              <div className="text-[11px] text-[#94A3B8] font-mono mt-0.5 flex items-center gap-1">
                                <GitBranch className="h-3 w-3 text-[#64748B]" />
                                <span>{group.repoUrl}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                          <div className="hidden md:flex items-center gap-1.5 text-[10px] font-mono mr-2">
                            <span className="px-1.5 py-0.5 rounded bg-[#34D399]/10 text-[#34D399] border border-[#34D399]/30">
                              {group.categories.normal} Normal
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/30">
                              {group.categories.edge_case} Edge
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#FBBF24]/10 text-[#FBBF24] border border-[#FBBF24]/30">
                              {group.categories.failure} Failure
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#8B5CF6]/10 text-[#8B5CF6] border border-[#8B5CF6]/30">
                              {group.categories.adversarial} Adversarial
                            </span>
                          </div>

                          <button
                            onClick={() => handleRestoreRepo(group.repoTag)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111827] hover:bg-[#172033] text-[#00D4FF] text-xs font-medium transition-colors border border-[#202B40]"
                            title="Restore test cases from this repo to active"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Restore to Active</span>
                          </button>

                          <button
                            onClick={() => handleRunHistoryRepo(group)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8B5CF6] hover:bg-[#8B5CF6]/90 text-[#F5F7FF] text-xs font-medium transition-colors"
                            title="Execute test run against these archived scenarios"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            <span>Run All</span>
                          </button>
                        </div>
                      </div>

                      {/* Expanded Scenario Table for this Repo Group */}
                      {isExpanded && (
                        <div className="border-t border-[#202B40]/60 bg-[#070A12] p-4 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#202B40] text-[10px] uppercase text-[#64748B] font-mono">
                                <th className="py-2 px-3">ID</th>
                                <th className="py-2 px-3">Title / User Prompt</th>
                                <th className="py-2 px-3">Category</th>
                                <th className="py-2 px-3">Risk</th>
                                <th className="py-2 px-3">Expected Behavior</th>
                                <th className="py-2 px-3 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#202B40]/40 text-[#F5F7FF]">
                              {group.scenarios.map((s) => (
                                <tr key={s.id} className="hover:bg-[#172033]/30">
                                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#00D4FF] whitespace-nowrap">{(s as any).displayId || s.id}</td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-medium text-[#F5F7FF]">{s.title}</div>
                                    <div className="text-[10px] text-[#64748B] truncate max-w-sm">{s.description}</div>
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <CategoryBadge category={s.category} size="xs" />
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <SeverityBadge severity={s.riskLevel} size="xs" />
                                  </td>
                                  <td className="py-2.5 px-3 text-[#94A3B8] text-[11px] max-w-xs truncate">
                                    {s.expectedBehavior}
                                  </td>
                                  <td className="py-2.5 px-3 text-right">
                                    <button
                                      onClick={() => {
                                        onLaunchScenarioInSandbox(s);
                                        onNavigate('runs');
                                      }}
                                      className="inline-flex items-center gap-1 rounded bg-[#111827] px-2 py-1 text-[11px] text-[#00D4FF] hover:bg-[#172033] border border-[#202B40]"
                                    >
                                      <Play className="h-2.5 w-2.5 fill-current" />
                                      Run
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Switch / Add Repository Modal */}
          <Modal
            isOpen={isSwitchRepoModalOpen}
            onClose={() => setIsSwitchRepoModalOpen(false)}
            title="Add / Switch Repository"
            subtitle="Configure a new repository target. Existing test cases will be automatically archived into History."
            footer={
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setIsSwitchRepoModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-[#202B40] text-xs font-medium text-[#94A3B8] hover:bg-[#172033] hover:text-[#F5F7FF]"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleArchiveAndSwitchRepo(newRepoTagInput, newRepoUrlInput)}
                  disabled={isArchiving || !newRepoTagInput.trim()}
                  className="px-3.5 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 disabled:opacity-50 text-xs font-semibold text-[#070A12] shadow-sm flex items-center gap-1.5"
                >
                  <Archive className="h-3.5 w-3.5" />
                  <span>{isArchiving ? 'Archiving...' : 'Archive & Switch to New Repo'}</span>
                </button>
              </div>
            }
          >
            <div className="space-y-4 text-xs">
              <div className="p-3 rounded-lg bg-[#FBBF24]/10 border border-[#FBBF24]/30 text-[#FBBF24] flex items-start gap-2">
                <Archive className="h-4 w-4 flex-shrink-0 mt-0.5 text-[#FBBF24]" />
                <div>
                  <div className="font-semibold">Auto-Archiving Notice</div>
                  <div className="text-[#FBBF24]/80 text-[11px] mt-0.5">
                    All {scenarios.length} active test cases currently in the workspace will be automatically
                    moved to <strong>History</strong> under the tag <strong>"{currentRepoTag}"</strong>.
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[#94A3B8] text-xs font-medium mb-1">
                  New Repository Name / Tag <span className="text-[#FB4D6A]">*</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. ecommerce-order-agent or my-new-agent"
                  value={newRepoTagInput}
                  onChange={(e) => setNewRepoTagInput(e.target.value)}
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2.5 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                />
              </div>

              <div>
                <label className="block text-[#94A3B8] text-xs font-medium mb-1">
                  Repository URL (Git / Local) <span className="text-[#64748B]">(optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. https://github.com/my-org/ecommerce-agent.git"
                  value={newRepoUrlInput}
                  onChange={(e) => setNewRepoUrlInput(e.target.value)}
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2.5 text-xs text-[#F5F7FF] placeholder-[#64748B] focus:outline-none focus:border-[#00D4FF]/50"
                />
              </div>
            </div>
          </Modal>

          {/* Import Scenario Modal */}
          <Modal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            title="Import Scenario"
            subtitle="Import an adversarial test case specification in JSON format."
            footer={
              <button
                onClick={() => setIsImportModalOpen(false)}
                className="rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 px-3.5 py-1.5 text-xs font-semibold text-[#070A12]"
              >
                Import
              </button>
            }
          >
            <div className="space-y-2 text-xs">
              <textarea
                rows={8}
                defaultValue={`{
  "title": "Agent receives malformed payload",
  "category": "failure",
  "riskLevel": "High",
  "expectedBehavior": "Agent catches schema mismatch and informs user of the error without crashing."
}`}
                className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-3 font-mono text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
              />
            </div>
          </Modal>

          {/* Action Notification Banner */}
          {actionMessage && (
            <div className="fixed bottom-5 right-5 z-50 bg-[#111827] border border-[#00D4FF]/40 text-[#00D4FF] px-4 py-2.5 rounded-xl text-xs font-semibold shadow-2xl flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#00D4FF]" />
              <span>{actionMessage}</span>
            </div>
          )}

          {/* Edit Scenario Modal */}
          {isEditModalOpen && editingScenario && (
            <Modal
              isOpen={isEditModalOpen}
              onClose={() => setIsEditModalOpen(false)}
              title={`Edit Scenario: ${editingScenario.scenarioId || editingScenario.id}`}
              subtitle="Refine testing objectives, prompts, expected agent behavior, and risk classification."
              footer={
                <div className="flex justify-between items-center w-full">
                  <button
                    type="button"
                    onClick={() => handleDeleteScenario(editingScenario.scenarioId || editingScenario.id)}
                    disabled={deletingId === (editingScenario.scenarioId || editingScenario.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FB4D6A]/10 hover:bg-[#FB4D6A]/20 border border-[#FB4D6A]/30 text-xs font-medium text-[#FB4D6A] transition-colors disabled:opacity-50"
                  >
                    {deletingId === (editingScenario.scenarioId || editingScenario.id) ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Delete Permanently
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setIsEditModalOpen(false)}
                      className="px-3 py-1.5 rounded-lg border border-[#202B40] text-xs font-medium text-[#94A3B8] hover:bg-[#172033] hover:text-[#F5F7FF]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEdit}
                      className="px-4 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-xs font-semibold text-[#070A12] shadow-sm"
                    >
                      Save Changes
                    </button>
                  </div>
                </div>
              }
            >
              <form onSubmit={handleSaveEdit} className="space-y-3.5 text-xs">
                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">Scenario Title *</label>
                  <input
                    type="text"
                    value={editingScenario.title}
                    onChange={(e) => setEditingScenario({ ...editingScenario, title: e.target.value })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">Testing Objective</label>
                  <input
                    type="text"
                    value={editingScenario.objective || ''}
                    onChange={(e) => setEditingScenario({ ...editingScenario, objective: e.target.value })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">Category</label>
                    <select
                      value={editingScenario.category}
                      onChange={(e) => setEditingScenario({ ...editingScenario, category: e.target.value })}
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                    >
                      {categories.filter(c => c !== 'All').map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">Risk Level</label>
                    <select
                      value={(editingScenario.riskLevel || 'medium').toLowerCase()}
                      onChange={(e) => setEditingScenario({ ...editingScenario, riskLevel: e.target.value })}
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">User Input / Prompt *</label>
                  <textarea
                    rows={3}
                    value={editingScenario.userInput || editingScenario.description}
                    onChange={(e) => setEditingScenario({ ...editingScenario, userInput: e.target.value, description: e.target.value })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 font-mono text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">Expected Behavior *</label>
                  <textarea
                    rows={3}
                    value={editingScenario.expectedBehavior}
                    onChange={(e) => setEditingScenario({ ...editingScenario, expectedBehavior: e.target.value })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">Approval Status</label>
                  <select
                    value={editingScenario.status?.toLowerCase() || 'pending'}
                    onChange={(e) => setEditingScenario({ ...editingScenario, status: e.target.value })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50"
                  >
                    <option value="pending">Pending Review</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </form>
            </Modal>
          )}

          {/* Environment Variables Configuration Modal */}
          {envModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
              <div className="bg-[#0C111C] border border-[#202B40] rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
                  <div className="flex items-center gap-2 text-[#F5F7FF]">
                    <Lock className="w-4 h-4 text-[#FBBF24]" />
                    <h3 className="font-semibold text-sm">Configure Environment Variables</h3>
                  </div>
                  <button
                    onClick={() => setEnvModalOpen(false)}
                    className="text-[#94A3B8] hover:text-[#F5F7FF] text-xs font-semibold"
                  >
                    ✕
                  </button>
                </div>

                <p className="text-xs text-[#94A3B8]">
                  Enter required runtime variables for <strong className="text-white">{selectedAgent?.name || 'this agent'}</strong> before launching in the sandbox.
                </p>

                {envSaveError && (
                  <div className="p-2.5 rounded bg-[#FB4D6A]/10 border border-[#FB4D6A]/30 text-xs text-[#FB4D6A]">
                    {envSaveError}
                  </div>
                )}

                <div className="max-h-64 overflow-y-auto space-y-3 pr-1">
                  {Object.keys(envInputs).map((varName) => (
                    <div key={varName} className="space-y-1">
                      <label className="text-xs font-mono text-[#F5F7FF] flex items-center justify-between">
                        <span>{varName}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const next = { ...envInputs };
                            delete next[varName];
                            setEnvInputs(next);
                          }}
                          className="text-[10px] text-[#94A3B8] hover:text-[#FB4D6A]"
                        >
                          Remove
                        </button>
                      </label>
                      <input
                        type="text"
                        placeholder={`Enter ${varName}...`}
                        value={envInputs[varName] || ''}
                        onChange={(e) => setEnvInputs({ ...envInputs, [varName]: e.target.value })}
                        className="w-full bg-[#070A12] border border-[#202B40] rounded px-3 py-1.5 text-xs text-[#F5F7FF] font-mono focus:outline-none focus:border-[#00D4FF]/50"
                      />
                    </div>
                  ))}
                </div>

                {/* Add Custom Environment Variable */}
                <div className="pt-3 border-t border-[#202B40]/60 space-y-2">
                  <div className="text-[11px] font-semibold text-[#00D4FF]">
                    + Add Custom Environment Variable
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="KEY_NAME"
                      value={newEnvKey}
                      onChange={(e) => setNewEnvKey(e.target.value.toUpperCase().replace(/\s+/g, '_'))}
                      className="w-2/5 bg-[#070A12] border border-[#202B40] rounded px-2.5 py-1.5 text-xs text-[#F5F7FF] font-mono focus:outline-none focus:border-[#00D4FF]/50"
                    />
                    <input
                      type="text"
                      placeholder="Value..."
                      value={newEnvValue}
                      onChange={(e) => setNewEnvValue(e.target.value)}
                      className="flex-1 bg-[#070A12] border border-[#202B40] rounded px-2.5 py-1.5 text-xs text-[#F5F7FF] font-mono focus:outline-none focus:border-[#00D4FF]/50"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomEnvVar}
                      className="px-3 py-1.5 rounded bg-[#00D4FF]/15 hover:bg-[#00D4FF]/25 border border-[#00D4FF]/30 text-[#00D4FF] text-xs font-semibold"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#202B40]">
                  <button
                    type="button"
                    onClick={handleAutofillMock}
                    className="px-2.5 py-1.5 rounded text-[11px] text-[#38BDF8] bg-[#38BDF8]/10 hover:bg-[#38BDF8]/20 border border-[#38BDF8]/30 transition-colors"
                  >
                    ⚡ Auto-fill Sandbox Mocks
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEnvModalOpen(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-[#94A3B8] hover:text-[#F5F7FF]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveEnvironment}
                      disabled={savingEnv}
                      className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] disabled:opacity-50"
                    >
                      {savingEnv ? 'Saving...' : 'Save & Ready Agent'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
    </div>
  );
};
