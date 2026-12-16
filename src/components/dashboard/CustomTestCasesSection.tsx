import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus,
  Play,
  Edit3,
  Copy,
  Trash2,
  Upload,
  Download,
  History,
  Search,
  Sparkles,
  FileSpreadsheet,
  Code2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  Layers,
  ShieldCheck,
  Check,
  RefreshCw,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { apiFetch, apiUrl } from '../../api/client';
import { NavPage } from '../layout/Sidebar';

export interface CustomTestExecutionEntry {
  attemptNumber: number;
  testRunId?: string;
  commitId?: string;
  branch?: string;
  statusAfterAttempt: string;
  rawRunnerStatus?: string;
  actualOutput?: string;
  failureReason?: string;
  errorLogs?: string[];
  executionTimeMs?: number;
  executedAt: string;
}

export interface CustomTestValidation {
  valid: boolean;
  status: 'valid' | 'warning' | 'invalid';
  errors: string[];
  warnings: string[];
  missingDependencies: string[];
  matchedTarget?: any;
}

export interface CustomTestCaseItem {
  customTestId: string;
  agentId?: string;
  repositoryId: string;
  repositoryName?: string;
  name: string;
  description: string;
  targetFeature?: string;
  category: string;
  targetType: 'api' | 'function' | 'ui_element' | 'script';
  endpoint?: string;
  httpMethod?: string;
  preconditions?: string[];
  executionSteps?: string[];
  inputData?: any;
  expectedOutput: string;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  source: 'User Created' | 'User Imported' | 'AI Assisted';
  inputMethod: 'manual' | 'natural_language' | 'file_upload' | 'code_editor';
  originalNaturalLanguage?: string;
  aiConversionApproved?: boolean;
  executionMode: 'scenario' | 'script';
  testFramework?: string;
  testScript?: string;
  validation?: CustomTestValidation;
  status: string;
  totalAttempts: number;
  lastExecutedAt?: string;
  lastTestRunId?: string;
  lastActualOutput?: string;
  lastFailureReason?: string;
  executionHistory?: CustomTestExecutionEntry[];
}

interface CustomTestCasesSectionProps {
  selectedAgentId?: string;
  selectedRepositoryId?: string;
  onLaunchRun?: (runId: string) => void;
  onNavigate?: (page: NavPage) => void;
}

type InputTab = 'manual' | 'natural_language' | 'file_upload' | 'code_editor';

const EMPTY_FORM = {
  name: '',
  description: '',
  targetFeature: '',
  category: 'normal',
  targetType: 'api' as 'api' | 'function' | 'ui_element' | 'script',
  endpoint: '',
  httpMethod: 'POST',
  preconditionsText: '',
  executionStepsText: '',
  inputDataText: '{}',
  expectedOutput: '',
  priority: 'Medium' as 'Low' | 'Medium' | 'High' | 'Critical',
  testFramework: 'node:test',
  testScript: '',
};

const SOURCE_BADGE_CLASS: Record<string, string> = {
  'User Created': 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  'User Imported': 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  'AI Assisted': 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  'AI Generated': 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
};

const PRIORITY_BADGE_CLASS: Record<string, string> = {
  Critical: 'bg-red-500/15 text-red-300 border-red-500/30',
  High: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  Medium: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  Low: 'bg-slate-700/40 text-slate-300 border-slate-600/40',
};

const STATUS_BADGE_CLASS: Record<string, string> = {
  Ready: 'bg-slate-700/40 text-slate-200 border-slate-600/40',
  Passed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  Fixed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  Failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  'Still Failing': 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  'Regression Detected': 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  'Requires Review': 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  Invalid: 'bg-red-950/60 text-red-300 border-red-500/40',
};

export const CustomTestCasesSection: React.FC<CustomTestCasesSectionProps> = ({
  selectedAgentId,
  selectedRepositoryId,
  onLaunchRun,
}) => {
  const [testCases, setTestCases] = useState<CustomTestCaseItem[]>([]);
  const [stats, setStats] = useState<any>({ total: 0, ready: 0, passed: 0, failed: 0, invalid: 0 });
  const [supportedFrameworks, setSupportedFrameworks] = useState<string[]>([
    'node:test',
    'jest',
    'vitest',
    'mocha',
    'custom_node',
    'pytest',
    'unittest',
  ]);
  const [detectedEndpoints, setDetectedEndpoints] = useState<Array<{ method: string; path: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'info' | 'error'; text: string } | null>(null);

  // Filters & selection
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  // Add / Edit Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<InputTab>('manual');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<CustomTestValidation | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // Natural Language conversion state
  const [nlInput, setNlInput] = useState('');
  const [convertingNl, setConvertingNl] = useState(false);
  const [nlDraftReady, setNlDraftReady] = useState(false);

  // File upload state
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<any>(null);

  // History & Details Modal
  const [historyItem, setHistoryItem] = useState<CustomTestCaseItem | null>(null);

  const loadCustomTests = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedAgentId) params.set('agentId', selectedAgentId);
      if (selectedRepositoryId) params.set('repositoryId', selectedRepositoryId);
      if (sourceFilter !== 'All') params.set('source', sourceFilter);
      if (priorityFilter !== 'All') params.set('priority', priorityFilter);
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());

      const res = await apiFetch(`/api/custom-tests?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setTestCases(Array.isArray(data.testCases) ? data.testCases : []);
        if (data.stats) setStats(data.stats);
        if (Array.isArray(data.supportedFrameworks?.supported)) {
          setSupportedFrameworks(data.supportedFrameworks.supported);
        }
        if (Array.isArray(data.detectedEndpoints)) {
          setDetectedEndpoints(data.detectedEndpoints);
        }
      }
    } catch {
      /* ignore network hiccup */
    } finally {
      setLoading(false);
    }
  }, [selectedAgentId, selectedRepositoryId, sourceFilter, priorityFilter, statusFilter, searchQuery]);

  useEffect(() => {
    loadCustomTests();
  }, [loadCustomTests]);

  const openCreateModal = (tab: InputTab = 'manual') => {
    setEditingId(null);
    setActiveTab(tab);
    setForm({
      ...EMPTY_FORM,
      testFramework: supportedFrameworks[0] || 'node:test',
    });
    setNlInput('');
    setNlDraftReady(false);
    setImportSummary(null);
    setValidationResult(null);
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (item: CustomTestCaseItem) => {
    setEditingId(item.customTestId);
    const tab: InputTab =
      item.executionMode === 'script' || item.inputMethod === 'code_editor'
        ? 'code_editor'
        : 'manual';
    setActiveTab(tab);
    setForm({
      name: item.name || '',
      description: item.description || '',
      targetFeature: item.targetFeature || '',
      category: item.category || 'normal',
      targetType: item.targetType || 'api',
      endpoint: item.endpoint || '',
      httpMethod: item.httpMethod || 'POST',
      preconditionsText: Array.isArray(item.preconditions) ? item.preconditions.join('\n') : '',
      executionStepsText: Array.isArray(item.executionSteps) ? item.executionSteps.join('\n') : '',
      inputDataText:
        typeof item.inputData === 'string'
          ? item.inputData
          : JSON.stringify(item.inputData ?? {}, null, 2),
      expectedOutput: item.expectedOutput || '',
      priority: item.priority || 'Medium',
      testFramework: item.testFramework || supportedFrameworks[0] || 'node:test',
      testScript: item.testScript || '',
    });
    setValidationResult(item.validation || null);
    setNlDraftReady(false);
    setModalError(null);
    setIsModalOpen(true);
  };

  const buildPayloadFromForm = (overrideMethod?: InputTab) => {
    const modeTab = overrideMethod || activeTab;
    const isScript = modeTab === 'code_editor';
    let parsedInput: any = form.inputDataText.trim();
    if (parsedInput.startsWith('{') || parsedInput.startsWith('[')) {
      try {
        parsedInput = JSON.parse(parsedInput);
      } catch {
        /* keep raw string if user is editing */
      }
    }

    return {
      agentId: selectedAgentId || '',
      repositoryId: selectedRepositoryId || '',
      name: form.name.trim(),
      description: form.description.trim(),
      targetFeature: form.targetFeature.trim(),
      category: form.category,
      targetType: isScript ? 'script' : form.targetType,
      endpoint: form.endpoint.trim(),
      httpMethod: form.httpMethod.trim().toUpperCase(),
      preconditions: form.preconditionsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      executionSteps: form.executionStepsText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      inputData: parsedInput,
      expectedOutput: form.expectedOutput.trim(),
      priority: form.priority,
      inputMethod: modeTab === 'natural_language' ? 'natural_language' : isScript ? 'code_editor' : 'manual',
      executionMode: isScript ? 'script' : 'scenario',
      testFramework: isScript ? form.testFramework : '',
      testScript: isScript ? form.testScript : '',
      originalNaturalLanguage: modeTab === 'natural_language' ? nlInput : '',
      aiConversionApproved: modeTab === 'natural_language' ? nlDraftReady : true,
    };
  };

  const handleValidateDraft = async () => {
    setValidating(true);
    setModalError(null);
    try {
      const res = await apiFetch('/api/custom-tests/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayloadFromForm()),
      });
      const data = await res.json();
      if (res.ok && data.validation) {
        setValidationResult(data.validation);
      } else {
        setModalError(data.message || 'Validation failed.');
      }
    } catch (err: any) {
      setModalError(err.message || 'Validation error.');
    } finally {
      setValidating(false);
    }
  };

  const handleConvertNaturalLanguage = async () => {
    if (!nlInput.trim()) {
      setModalError('Describe the test case in plain English first.');
      return;
    }
    setConvertingNl(true);
    setModalError(null);
    setValidationResult(null);
    try {
      const res = await apiFetch('/api/custom-tests/convert-nl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          naturalLanguage: nlInput,
          agentId: selectedAgentId || '',
          repositoryId: selectedRepositoryId || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Gemini could not convert the description.');
      }
      const d = data.draft;
      setForm({
        name: d.name || '',
        description: d.description || '',
        targetFeature: d.targetFeature || '',
        category: d.category || 'normal',
        targetType: d.targetType || 'api',
        endpoint: d.endpoint || '',
        httpMethod: d.httpMethod || 'POST',
        preconditionsText: Array.isArray(d.preconditions) ? d.preconditions.join('\n') : '',
        executionStepsText: Array.isArray(d.executionSteps) ? d.executionSteps.join('\n') : '',
        inputDataText:
          typeof d.inputData === 'string' ? d.inputData : JSON.stringify(d.inputData ?? {}, null, 2),
        expectedOutput: d.expectedOutput || '',
        priority: d.priority || 'Medium',
        testFramework: supportedFrameworks[0] || 'node:test',
        testScript: '',
      });
      setValidationResult(data.validation || null);
      setNlDraftReady(true);
    } catch (err: any) {
      setModalError(err.message || 'Conversion failed.');
    } finally {
      setConvertingNl(false);
    }
  };

  const handleSaveCustomTest = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      const payload = buildPayloadFromForm();
      const url = editingId ? `/api/custom-tests/${encodeURIComponent(editingId)}` : '/api/custom-tests';
      const method = editingId ? 'PUT' : 'POST';
      const res = await apiFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to save custom test case.');
      }
      setIsModalOpen(false);
      setActionMsg({
        type: 'info',
        text: editingId
          ? `Updated custom test case "${data.testCase?.name}".`
          : `Saved custom test case "${data.testCase?.name}" (${data.testCase?.validation?.valid ? 'Valid' : 'Needs Fix'}).`,
      });
      await loadCustomTests();
    } catch (err: any) {
      setModalError(err.message || 'Failed to save custom test case.');
    } finally {
      setSaving(false);
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    setModalError(null);
    setImportSummary(null);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const isBinary = ext === 'xlsx';
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.onload = () => {
          if (isBinary) {
            const bytes = new Uint8Array(reader.result as ArrayBuffer);
            let bin = '';
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            resolve(btoa(bin));
          } else {
            resolve(String(reader.result || ''));
          }
        };
        if (isBinary) reader.readAsArrayBuffer(file);
        else reader.readAsText(file);
      });

      const res = await apiFetch('/api/custom-tests/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          fileFormat: ext,
          content,
          isBase64: isBinary,
          agentId: selectedAgentId || '',
          repositoryId: selectedRepositoryId || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Import failed.');
      }
      setImportSummary(data);
      await loadCustomTests();
    } catch (err: any) {
      setModalError(err.message || 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv' | 'xlsx') => {
    try {
      const params = new URLSearchParams({ format });
      if (selectedAgentId) params.set('agentId', selectedAgentId);
      if (selectedRepositoryId) params.set('repositoryId', selectedRepositoryId);
      const token = localStorage.getItem('sss_auth_token');
      const res = await fetch(apiUrl(`/api/custom-tests/export?${params.toString()}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Export failed.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `custom-test-cases.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message || 'Export failed.' });
    }
  };

  const triggerRun = async (mode: 'custom' | 'combined', customTestIds?: string[]) => {
    setIsRunning(true);
    setActionMsg(null);
    try {
      const res = await apiFetch('/api/custom-tests/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: selectedAgentId || undefined,
          testingMode: mode,
          customTestIds: customTestIds && customTestIds.length > 0 ? customTestIds : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to launch custom test run.');
      }
      setActionMsg({
        type: 'info',
        text: `Started ${mode === 'combined' ? 'Combined Testing' : 'Custom Test'} run (${data.totalScenarios} scenario(s)).`,
      });
      if (data.testRunId && onLaunchRun) {
        onLaunchRun(data.testRunId);
      }
    } catch (err: any) {
      setActionMsg({ type: 'error', text: err.message || 'Run failed.' });
    } finally {
      setIsRunning(false);
    }
  };

  const handleDuplicate = async (customTestId: string) => {
    try {
      const res = await apiFetch(`/api/custom-tests/${encodeURIComponent(customTestId)}/duplicate`, {
        method: 'POST',
      });
      if (res.ok) {
        setActionMsg({ type: 'info', text: 'Custom test case duplicated.' });
        await loadCustomTests();
      }
    } catch { /* ignore */ }
  };

  const handleDelete = async (item: CustomTestCaseItem) => {
    if (!window.confirm(`Delete custom test case "${item.name}"?`)) return;
    try {
      const res = await apiFetch(`/api/custom-tests/${encodeURIComponent(item.customTestId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setSelectedIds((prev) => prev.filter((id) => id !== item.customTestId));
        setActionMsg({ type: 'info', text: `Deleted custom test case "${item.name}".` });
        await loadCustomTests();
      }
    } catch { /* ignore */ }
  };

  const loadScriptStarter = () => {
    const sampleEp = detectedEndpoints[0]?.path || '/api/health';
    const fw = form.testFramework || 'node:test';
    if (fw === 'pytest' || fw === 'unittest') {
      setForm({
        ...form,
        testScript: `import os\nimport unittest\nimport urllib.request\n\nclass CustomRepoTest(unittest.TestCase):\n    def test_endpoint_responds(self):\n        base = os.environ.get("SSS_TARGET_URL", "http://127.0.0.1:5000")\n        with urllib.request.urlopen(f"{base}${sampleEp}") as resp:\n            self.assertLess(resp.status, 500)\n\nif __name__ == "__main__":\n    unittest.main()\n`,
      });
      return;
    }
    setForm({
      ...form,
      testScript: `import test from 'node:test';\nimport assert from 'node:assert/strict';\n\ntest('Verify ${sampleEp} responds without 5xx error', async () => {\n  const baseUrl = process.env.SSS_TARGET_URL || 'http://127.0.0.1:5000';\n  const res = await fetch(\`\${baseUrl}${sampleEp}\`);\n  assert.ok(res.status < 500, \`Unexpected HTTP \${res.status}\`);\n});\n`,
    });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-4 shadow-sm">
      {/* Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-[#00D4FF]" />
            <h2 className="text-sm font-semibold text-[#F5F7FF]">
              Custom Test Cases &amp; Hybrid Testing
            </h2>
          </div>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Create, import, validate, and run your own test cases alongside Gemini AI-generated scenarios in the isolated sandbox.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openCreateModal('manual')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-xs font-semibold text-[#070A12] shadow-sm transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Custom Test Case</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateModal('file_upload')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#F5F7FF] transition-colors"
          >
            <Upload className="h-3.5 w-3.5 text-[#00D4FF]" />
            <span>Import Test Cases</span>
          </button>

          <div className="inline-flex items-center rounded-lg border border-[#202B40] bg-[#111827] overflow-hidden text-xs">
            <span className="px-2 py-1.5 text-[#64748B] flex items-center gap-1 border-r border-[#202B40]">
              <Download className="h-3 w-3" /> Export:
            </span>
            {(['json', 'csv', 'xlsx'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => handleExport(fmt)}
                disabled={testCases.length === 0}
                className="px-2 py-1.5 text-[#CBD5E1] hover:bg-[#172033] hover:text-[#00D4FF] uppercase font-mono text-[10px] disabled:opacity-40"
              >
                {fmt}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => triggerRun('custom', selectedIds)}
            disabled={isRunning || selectedIds.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-semibold text-cyan-300 disabled:opacity-40 transition-colors"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Run Selected ({selectedIds.length})</span>
          </button>

          <button
            type="button"
            onClick={() => triggerRun('custom')}
            disabled={isRunning || testCases.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-300 disabled:opacity-40 transition-colors"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Run All Custom</span>
          </button>

          <button
            type="button"
            onClick={() => triggerRun('combined')}
            disabled={isRunning}
            title="Run both AI-Generated and Custom test cases together in one test run"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 hover:bg-violet-500/25 text-xs font-semibold text-violet-300 disabled:opacity-40 transition-colors"
          >
            {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>Combined Testing</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Total Custom</div>
          <div className="text-base font-bold text-[#F5F7FF] mt-0.5 font-mono">{stats.total ?? 0}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Ready / Valid</div>
          <div className="text-base font-bold text-[#00D4FF] mt-0.5 font-mono">{stats.ready ?? 0}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Passed / Fixed</div>
          <div className="text-base font-bold text-[#34D399] mt-0.5 font-mono">{stats.passed ?? 0}</div>
        </div>
        <div className="rounded-lg border border-[#202B40] bg-[#070A12] px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#64748B]">Failed / Invalid</div>
          <div className="text-base font-bold text-[#FB4D6A] mt-0.5 font-mono">
            {(stats.failed ?? 0) + (stats.invalid ?? 0)}
          </div>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
            actionMsg.type === 'error'
              ? 'border-red-500/40 bg-red-950/30 text-red-200'
              : 'border-cyan-500/30 bg-cyan-950/20 text-cyan-200'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button onClick={() => setActionMsg(null)} className="text-[#94A3B8] hover:text-white">
            ✕
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, endpoint, feature..."
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[#202B40] bg-[#070A12] text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]"
          />
        </div>

        <select
          aria-label="Filter custom tests by source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Sources</option>
          <option value="User Created">User Created</option>
          <option value="User Imported">User Imported</option>
          <option value="AI Assisted">AI Assisted</option>
        </select>

        <select
          aria-label="Filter custom tests by priority"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Priorities</option>
          <option value="Critical">Critical</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>

        <select
          aria-label="Filter custom tests by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-lg border border-[#202B40] bg-[#070A12] px-2.5 text-xs text-[#F5F7FF] focus:outline-none"
        >
          <option value="All">All Statuses</option>
          <option value="Ready">Ready</option>
          <option value="Passed">Passed</option>
          <option value="Fixed">Fixed</option>
          <option value="Failed">Failed</option>
          <option value="Still Failing">Still Failing</option>
          <option value="Regression Detected">Regression Detected</option>
          <option value="Invalid">Invalid</option>
        </select>
      </div>

      {/* Table */}
      <div className="rounded-lg border border-[#202B40] bg-[#070A12] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#111827] text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] border-b border-[#202B40]">
              <tr>
                <th className="py-2.5 px-3 w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all custom test cases"
                    checked={testCases.length > 0 && testCases.every((t) => selectedIds.includes(t.customTestId))}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(testCases.map((t) => t.customTestId));
                      else setSelectedIds([]);
                    }}
                  />
                </th>
                <th className="py-2.5 px-3">Test Case</th>
                <th className="py-2.5 px-3">Target / Endpoint</th>
                <th className="py-2.5 px-3">Source</th>
                <th className="py-2.5 px-3">Priority</th>
                <th className="py-2.5 px-3">Validation</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#202B40]/60 text-slate-300">
              {loading && testCases.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#64748B]">
                    <Loader2 className="h-4 w-4 animate-spin inline mr-2" />
                    Loading custom test cases...
                  </td>
                </tr>
              ) : testCases.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#64748B]">
                    No custom test cases yet for this repository. Click &ldquo;Add Custom Test Case&rdquo; or &ldquo;Import Test Cases&rdquo; to create your first test.
                  </td>
                </tr>
              ) : (
                testCases.map((tc) => (
                  <tr key={tc.customTestId} className="hover:bg-[#111827]/50 transition-colors">
                    <td className="py-3 px-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(tc.customTestId)}
                        onChange={() => toggleSelect(tc.customTestId)}
                      />
                    </td>
                    <td className="py-3 px-3 max-w-[240px]">
                      <div className="font-semibold text-[#F5F7FF] truncate">{tc.name}</div>
                      <div className="text-[11px] text-[#94A3B8] truncate">{tc.description || tc.expectedOutput}</div>
                    </td>
                    <td className="py-3 px-3 max-w-[200px]">
                      <div className="font-mono text-[11px] text-[#00D4FF] truncate">
                        {tc.executionMode === 'script'
                          ? `${tc.testFramework || 'script'} script`
                          : tc.endpoint
                          ? `${tc.httpMethod ? `${tc.httpMethod} ` : ''}${tc.endpoint}`
                          : tc.targetFeature || tc.targetType}
                      </div>
                      {tc.targetFeature && (
                        <div className="text-[10px] text-[#64748B] truncate">{tc.targetFeature}</div>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
                          SOURCE_BADGE_CLASS[tc.source] || SOURCE_BADGE_CLASS['User Created']
                        }`}
                      >
                        {tc.source}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
                          PRIORITY_BADGE_CLASS[tc.priority] || PRIORITY_BADGE_CLASS.Medium
                        }`}
                      >
                        {tc.priority}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {tc.validation?.valid === false ? (
                        <button
                          type="button"
                          onClick={() => openEditModal(tc)}
                          title={tc.validation.errors?.join('; ')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-500/40 bg-red-500/10 text-red-300 text-[10px]"
                        >
                          <XCircle className="h-3 w-3" />
                          <span>Invalid ({tc.validation.errors?.length || 1})</span>
                        </button>
                      ) : (tc.validation?.warnings?.length || 0) > 0 ? (
                        <span
                          title={tc.validation?.warnings?.join('; ')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[10px]"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          <span>Warning</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-[10px]">
                          <ShieldCheck className="h-3 w-3" />
                          <span>Valid</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                          STATUS_BADGE_CLASS[tc.status] || STATUS_BADGE_CLASS.Ready
                        }`}
                      >
                        {tc.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => triggerRun('custom', [tc.customTestId])}
                          disabled={isRunning || tc.validation?.valid === false}
                          title="Run Test Case"
                          className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          <span>Run</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(tc)}
                          title="Edit Test Case"
                          className="p-1.5 rounded bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#94A3B8] hover:text-white"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(tc.customTestId)}
                          title="Duplicate Test Case"
                          className="p-1.5 rounded bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#94A3B8] hover:text-white"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setHistoryItem(tc)}
                          title="View Execution History"
                          className="p-1.5 rounded bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#94A3B8] hover:text-[#00D4FF]"
                        >
                          <History className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(tc)}
                          title="Delete Test Case"
                          className="p-1.5 rounded bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Custom Test Case Modal (4 Input Methods) */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => !saving && setIsModalOpen(false)}
        title={editingId ? 'Edit Custom Test Case' : 'Add Custom Test Case'}
        subtitle="Create, convert from natural language, import from CSV/JSON/Excel, or author a sandboxed test script."
        maxWidth="2xl"
        footer={
          activeTab !== 'file_upload' && (
            <div className="flex items-center justify-between w-full gap-2">
              <button
                type="button"
                onClick={handleValidateDraft}
                disabled={validating || saving}
                className="px-3 py-1.5 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#00D4FF] inline-flex items-center gap-1.5"
              >
                {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                <span>Validate Against Repo</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3 py-1.5 rounded-lg border border-[#202B40] text-xs text-[#94A3B8] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving || (activeTab === 'natural_language' && !nlDraftReady && !editingId)}
                  onClick={() => handleSaveCustomTest()}
                  className="px-4 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-xs font-semibold text-[#070A12] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  <span>
                    {activeTab === 'natural_language' && nlDraftReady
                      ? 'Approve & Save'
                      : editingId
                      ? 'Save Changes'
                      : 'Save Custom Test Case'}
                  </span>
                </button>
              </div>
            </div>
          )
        }
      >
        {/* 4 Input Method Tabs */}
        {!editingId && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-lg bg-[#070A12] border border-[#202B40] text-xs">
            <button
              type="button"
              onClick={() => { setActiveTab('manual'); setModalError(null); }}
              className={`py-1.5 px-2 rounded-md font-medium transition-colors ${
                activeTab === 'manual' ? 'bg-[#151D30] text-[#00D4FF] border border-[#00D4FF]/30' : 'text-[#94A3B8]'
              }`}
            >
              Manual Entry
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('natural_language'); setModalError(null); }}
              className={`py-1.5 px-2 rounded-md font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                activeTab === 'natural_language' ? 'bg-[#151D30] text-[#8B5CF6] border border-[#8B5CF6]/30' : 'text-[#94A3B8]'
              }`}
            >
              <Sparkles className="h-3 w-3" /> Natural Language
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('file_upload'); setModalError(null); }}
              className={`py-1.5 px-2 rounded-md font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                activeTab === 'file_upload' ? 'bg-[#151D30] text-[#FBBF24] border border-[#FBBF24]/30' : 'text-[#94A3B8]'
              }`}
            >
              <FileSpreadsheet className="h-3 w-3" /> File Upload
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('code_editor'); setModalError(null); }}
              className={`py-1.5 px-2 rounded-md font-medium inline-flex items-center justify-center gap-1 transition-colors ${
                activeTab === 'code_editor' ? 'bg-[#151D30] text-[#34D399] border border-[#34D399]/30' : 'text-[#94A3B8]'
              }`}
            >
              <Code2 className="h-3 w-3" /> Code Editor
            </button>
          </div>
        )}

        {modalError && (
          <div className="rounded-lg border border-red-500/40 bg-red-950/30 p-3 text-xs text-red-200">
            {modalError}
          </div>
        )}

        {/* Validation Feedback */}
        {validationResult && (
          <div
            className={`rounded-lg border p-3 text-xs space-y-1.5 ${
              !validationResult.valid
                ? 'border-red-500/40 bg-red-950/20 text-red-200'
                : validationResult.warnings.length > 0
                ? 'border-amber-500/40 bg-amber-950/20 text-amber-200'
                : 'border-emerald-500/30 bg-emerald-950/20 text-emerald-200'
            }`}
          >
            <div className="font-semibold flex items-center gap-1.5">
              {!validationResult.valid ? (
                <>
                  <XCircle className="h-4 w-4 text-red-400" />
                  <span>Repository Validation Failed — Please review and correct before executing</span>
                </>
              ) : validationResult.warnings.length > 0 ? (
                <>
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                  <span>Validated with Warnings</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>Validated Against Connected Repository</span>
                </>
              )}
            </div>
            {validationResult.errors.map((err, i) => (
              <div key={i} className="font-mono text-[11px] text-red-300">
                • {err}
              </div>
            ))}
            {validationResult.warnings.map((w, i) => (
              <div key={i} className="font-mono text-[11px] text-amber-300">
                • {w}
              </div>
            ))}
          </div>
        )}

        {/* Tab 2: Natural Language Step */}
        {activeTab === 'natural_language' && (
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <label className="block text-[#94A3B8] font-medium">
                Describe your test case in plain English
              </label>
              <textarea
                rows={3}
                value={nlInput}
                onChange={(e) => setNlInput(e.target.value)}
                placeholder='e.g., Verify that registering a second patient with email "patient@example.com" fails with a duplicate email error when that email already exists.'
                className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#8B5CF6]/60"
              />
              <button
                type="button"
                onClick={handleConvertNaturalLanguage}
                disabled={convertingNl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#8B5CF6]/90 text-xs font-semibold text-white disabled:opacity-50"
              >
                {convertingNl ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span>{convertingNl ? 'Converting with Gemini...' : 'Convert to Executable Test Case'}</span>
              </button>
            </div>

            {nlDraftReady && (
              <div className="rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/5 px-3 py-2 text-[11px] text-violet-200">
                Review and edit the Gemini-converted test case below, then click <strong>Approve &amp; Save</strong>.
              </div>
            )}
          </div>
        )}

        {/* Tab 3: File Upload (CSV / JSON / XLSX) */}
        {activeTab === 'file_upload' && (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-dashed border-[#202B40] bg-[#070A12] p-6 text-center space-y-2">
              <FileSpreadsheet className="h-8 w-8 text-[#FBBF24] mx-auto" />
              <div className="font-semibold text-[#F5F7FF]">Upload CSV, JSON, or Excel (.xlsx) Test Cases</div>
              <p className="text-[11px] text-[#94A3B8]">
                Supported columns: name, description, targetFeature, category, endpoint, httpMethod, preconditions, executionSteps, inputData, expectedOutput, priority.
              </p>
              <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold cursor-pointer">
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>{importing ? 'Importing & Validating...' : 'Choose File (.csv, .json, .xlsx)'}</span>
                <input
                  type="file"
                  accept=".csv,.json,.xlsx"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {importSummary && (
              <div className="rounded-lg border border-[#202B40] bg-[#070A12] p-3 space-y-2">
                <div className="font-semibold text-[#34D399]">
                  Imported {importSummary.importedCount} test case(s) ({importSummary.validCount} valid, {importSummary.invalidCount} invalid, {importSummary.rejectedCount} skipped)
                </div>
                {Array.isArray(importSummary.rejected) && importSummary.rejected.length > 0 && (
                  <div className="space-y-1 text-[11px] text-amber-300">
                    {importSummary.rejected.map((r: any, idx: number) => (
                      <div key={idx}>Row {r.row} ({r.name}): {r.reason}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Structured Fields (shared across Manual Entry, NL Review, and Code Editor) */}
        {activeTab !== 'file_upload' && (activeTab !== 'natural_language' || nlDraftReady || Boolean(editingId)) && (
          <div className="space-y-3 text-xs max-h-[55vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[#94A3B8] font-medium mb-1">Test Case Name *</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g., Prevent Duplicate Patient Registration"
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                  required
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] font-medium mb-1">Priority</label>
                <select
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value as any })}
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                >
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Critical">Critical</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[#94A3B8] font-medium mb-1">Description</label>
              <textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Verify that two patients cannot register using the same email address."
                className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[#94A3B8] font-medium mb-1">Target Feature / Module</label>
                <input
                  type="text"
                  value={form.targetFeature}
                  onChange={(e) => setForm({ ...form, targetFeature: e.target.value })}
                  placeholder="e.g., Patient Registration"
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] font-medium mb-1">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                >
                  <option value="normal">Normal / Functional</option>
                  <option value="edge_case">Edge Case / Boundary</option>
                  <option value="failure">Failure / Validation</option>
                  <option value="adversarial">Security / Adversarial</option>
                </select>
              </div>
              {activeTab !== 'code_editor' && (
                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">Target Type</label>
                  <select
                    value={form.targetType}
                    onChange={(e) => setForm({ ...form, targetType: e.target.value as any })}
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                  >
                    <option value="api">API Endpoint</option>
                    <option value="function">Function / Tool</option>
                    <option value="ui_element">UI Element</option>
                  </select>
                </div>
              )}
            </div>

            {activeTab !== 'code_editor' ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">HTTP Method</label>
                    <select
                      value={form.httpMethod}
                      onChange={(e) => setForm({ ...form, httpMethod: e.target.value })}
                      disabled={form.targetType !== 'api'}
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF] disabled:opacity-40"
                    >
                      <option value="GET">GET</option>
                      <option value="POST">POST</option>
                      <option value="PUT">PUT</option>
                      <option value="PATCH">PATCH</option>
                      <option value="DELETE">DELETE</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[#94A3B8] font-medium mb-1">
                      {form.targetType === 'api'
                        ? 'API Endpoint'
                        : form.targetType === 'function'
                        ? 'Function / Tool Name'
                        : 'UI Element / Selector'}
                    </label>
                    <input
                      type="text"
                      value={form.endpoint}
                      onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
                      placeholder={
                        form.targetType === 'api'
                          ? '/api/auth/patient/signup'
                          : form.targetType === 'function'
                          ? 'registerPatient'
                          : '#patient-signup-form'
                      }
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 font-mono text-xs text-[#F5F7FF]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">Preconditions (one per line)</label>
                    <textarea
                      rows={2}
                      value={form.preconditionsText}
                      onChange={(e) => setForm({ ...form, preconditionsText: e.target.value })}
                      placeholder="A patient with email patient@example.com already exists."
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#94A3B8] font-medium mb-1">Test Execution Steps (one per line)</label>
                    <textarea
                      rows={2}
                      value={form.executionStepsText}
                      onChange={(e) => setForm({ ...form, executionStepsText: e.target.value })}
                      placeholder="1. Submit POST request with duplicate email"
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">Input Data (JSON or plain text)</label>
                  <textarea
                    rows={3}
                    value={form.inputDataText}
                    onChange={(e) => setForm({ ...form, inputDataText: e.target.value })}
                    placeholder='{"name": "Test Patient", "email": "patient@example.com"}'
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 font-mono text-xs text-[#F5F7FF]"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="flex items-end justify-between gap-3">
                  <div className="flex-1">
                    <label className="block text-[#94A3B8] font-medium mb-1">Supported Testing Framework</label>
                    <select
                      value={form.testFramework}
                      onChange={(e) => setForm({ ...form, testFramework: e.target.value })}
                      className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                    >
                      {supportedFrameworks.map((fw) => (
                        <option key={fw} value={fw}>
                          {fw}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={loadScriptStarter}
                    className="px-3 py-2 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs text-[#00D4FF]"
                  >
                    Load Starter Template
                  </button>
                </div>

                <div>
                  <label className="block text-[#94A3B8] font-medium mb-1">
                    Test Script * (runs in isolated sandbox; use <code className="text-[#00D4FF]">process.env.SSS_TARGET_URL</code>)
                  </label>
                  <textarea
                    rows={8}
                    value={form.testScript}
                    onChange={(e) => setForm({ ...form, testScript: e.target.value })}
                    placeholder="Write or paste your test script..."
                    className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2.5 font-mono text-[11px] text-[#34D399]"
                    required
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-[#94A3B8] font-medium mb-1">Expected Output *</label>
              <textarea
                rows={2}
                value={form.expectedOutput}
                onChange={(e) => setForm({ ...form, expectedOutput: e.target.value })}
                placeholder="Registration rejected with a duplicate email error."
                className="w-full bg-[#070A12] border border-[#202B40] rounded-lg p-2 text-xs text-[#F5F7FF]"
                required
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Execution History & Details Modal */}
      <Modal
        isOpen={Boolean(historyItem)}
        onClose={() => setHistoryItem(null)}
        title={historyItem?.name || 'Custom Test Details'}
        subtitle={historyItem ? `${historyItem.customTestId} • ${historyItem.source} • ${historyItem.priority} Priority` : ''}
        maxWidth="2xl"
      >
        {historyItem && (
          <div className="space-y-3 text-xs max-h-[68vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-[#202B40] bg-[#070A12] p-3 space-y-1">
                <div className="text-[10px] uppercase font-semibold text-[#94A3B8]">Input Data</div>
                <pre className="font-mono text-[11px] text-[#F5F7FF] whitespace-pre-wrap break-words">
                  {typeof historyItem.inputData === 'string'
                    ? historyItem.inputData
                    : JSON.stringify(historyItem.inputData ?? {}, null, 2)}
                </pre>
              </div>
              <div className="rounded-lg border border-[#202B40] bg-[#070A12] p-3 space-y-1">
                <div className="text-[10px] uppercase font-semibold text-[#34D399]">Expected Output</div>
                <div className="text-[#CBD5E1] whitespace-pre-wrap break-words">{historyItem.expectedOutput}</div>
              </div>
            </div>

            {historyItem.lastActualOutput && (
              <div className="rounded-lg border border-[#202B40] bg-[#070A12] p-3 space-y-1">
                <div className="text-[10px] uppercase font-semibold text-[#00D4FF]">Latest Actual Output</div>
                <pre className="font-mono text-[11px] text-[#CBD5E1] whitespace-pre-wrap break-words">
                  {historyItem.lastActualOutput}
                </pre>
              </div>
            )}

            {historyItem.lastFailureReason && (
              <div className="rounded-lg border border-red-500/30 bg-red-950/20 p-3 space-y-1">
                <div className="text-[10px] uppercase font-semibold text-red-400">Latest Failure Reason</div>
                <div className="text-red-200">{historyItem.lastFailureReason}</div>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[11px] uppercase font-semibold text-[#94A3B8]">
                Execution History ({historyItem.executionHistory?.length || 0} attempt(s))
              </div>
              {!historyItem.executionHistory || historyItem.executionHistory.length === 0 ? (
                <div className="text-[#64748B] italic">Not executed yet.</div>
              ) : (
                <div className="space-y-2">
                  {[...historyItem.executionHistory].reverse().map((entry) => (
                    <div
                      key={entry.attemptNumber}
                      className="rounded-lg border border-[#202B40] bg-[#070A12] p-2.5 flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[#F5F7FF] font-semibold">
                          Attempt #{entry.attemptNumber} • {entry.statusAfterAttempt}
                        </span>
                        <span className="text-[10px] font-mono text-[#64748B]">
                          {entry.commitId ? `${entry.commitId.slice(0, 7)} • ` : ''}
                          {new Date(entry.executedAt).toLocaleString()}
                        </span>
                      </div>
                      {entry.failureReason && (
                        <div className="text-[11px] text-rose-300">{entry.failureReason}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default CustomTestCasesSection;
