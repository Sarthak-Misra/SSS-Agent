import React, { useState } from 'react';
import {
  Upload,
  Play,
  Search,
  Info,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Minus,
} from 'lucide-react';
import {
  TestScenario,
  ScenarioGenerationResult,
} from '../../types/evaluation';
import { SeverityBadge, StatusBadge, CategoryBadge } from '../common/Badge';
import { Modal } from '../common/Modal';
import { mockScenarios } from '../../data/mockData';
import { NavPage } from '../layout/Sidebar';
import { ScenarioGeneratorForm, AgentData, GenerationConfig } from './ScenarioGeneratorForm';

interface TestScenariosPageProps {
  onNavigate: (page: NavPage) => void;
  onLaunchScenarioInSandbox: (scenario: TestScenario) => void;
}

/** Summary displayed after a successful generation run */
interface GenerationSummary {
  total: number;
  normal: number;
  edge_cases: number;
  failure_cases: number;
  adversarial: number;
  metadata: ScenarioGenerationResult['metadata'];
}

export const TestScenariosPage: React.FC<TestScenariosPageProps> = ({
  onNavigate,
  onLaunchScenarioInSandbox,
}) => {
  const [scenarios, setScenarios] = useState<TestScenario[]>(mockScenarios);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedRisk, setSelectedRisk] = useState<string>('All');
  const [selectedStatus, setSelectedStatus] = useState<string>('All');
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationSummary, setGenerationSummary] = useState<GenerationSummary | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  const toggleRow = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Filter options — includes all 4 generated categories + existing mock categories
  const categories: string[] = [
    'All',
    'normal',
    'edge_case',
    'failure',
    'adversarial',
  ];

  const riskLevels: string[] = ['All', 'critical', 'high', 'medium', 'low'];
  const statusList: string[] = ['All', 'Passed', 'Failed', 'Flaky', 'Unexecuted'];

  const filteredScenarios = scenarios.filter((item) => {
    const matchesQuery =
      item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.tags?.some(t => t.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesCategory =
      selectedCategory === 'All' ||
      item.category.toLowerCase() === selectedCategory.toLowerCase();

    const matchesRisk =
      selectedRisk === 'All' ||
      item.riskLevel.toLowerCase() === selectedRisk.toLowerCase();

    const matchesStatus =
      selectedStatus === 'All' || item.status === selectedStatus;

    return matchesQuery && matchesCategory && matchesRisk && matchesStatus;
  });

  const handleGenerateScenarios = async (agentData: AgentData, generationConfig: GenerationConfig) => {
    setIsGenerating(true);
    setGenerationError(null);
    setGenerationSummary(null);

    try {
      const response = await fetch('/api/generate-scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Send as agentSpec (new field name) but server also accepts agentData for backwards compat
          agentSpec: agentData,
          generationConfig,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        // Server returns { error: string, message: string } for all error cases
        throw new Error(data.message || data.error || `Server error ${response.status}`);
      }

      if (!data.scenarios || !Array.isArray(data.scenarios)) {
        throw new Error('Invalid response format: missing "scenarios" array.');
      }

      // Map the backend GeneratedScenario schema → frontend TestScenario schema
      const newGenerated: TestScenario[] = data.scenarios.map((s: any) => ({
        id: s.id || `SCN-${Math.floor(1000 + Math.random() * 9000)}`,
        title: s.title || 'Untitled Scenario',
        description: s.user_input || '',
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

      // The backend has already performed semantic deduplication.
      // Do a final exact-match guard on the frontend against existing scenarios.
      const existingTitles = new Set(scenarios.map(s => s.title.toLowerCase().trim()));
      const uniqueNew = newGenerated.filter(
        s => !existingTitles.has(s.title.toLowerCase().trim())
      );

      // Prepend new (AI-generated) scenarios so they appear at the top
      setScenarios(prev => [...uniqueNew, ...prev]);

      // Store generation summary for display
      setGenerationSummary({
        total: data.total ?? uniqueNew.length,
        normal: data.normal ?? 0,
        edge_cases: data.edge_cases ?? 0,
        failure_cases: data.failure_cases ?? 0,
        adversarial: data.adversarial ?? 0,
        metadata: data.metadata ?? {
          generated: newGenerated.length,
          validated: newGenerated.length,
          deduplicated: 0,
          rejected: 0,
          retries: 0,
        },
      });
    } catch (err: any) {
      console.error('[TestScenariosPage] Generation error:', err);
      setGenerationError(err.message || 'Failed to generate scenarios.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleLoadFromRegistry = async (agentId: string) => {
    // This is a no-op visual hook; the form will be pre-filled via its own state.
    // In a future enhancement, fetch from /api/agent-spec/:agentId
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

  // Computed counts for the stats bar
  const countBy = (cat: string) =>
    scenarios.filter(s => s.category.toLowerCase() === cat).length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">
          Adversarial Scenario Generator
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Automatically generate realistic, validated, and deduplicated test scenarios across Normal,
          Edge Case, Failure, and Adversarial/Security dimensions.
        </p>
      </div>

      {/* Generator Configuration Panel */}
      <ScenarioGeneratorForm
        onGenerate={handleGenerateScenarios}
        isGenerating={isGenerating}
        onLoadFromRegistry={handleLoadFromRegistry}
      />

      {/* Generation Error */}
      {generationError && (
        <div className="flex items-start gap-2 bg-red-900/20 border border-red-900/50 text-red-400 p-3 rounded-md text-xs">
          <XCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
          <div>
            <strong>Generation Error: </strong>
            {generationError}
          </div>
        </div>
      )}

      {/* Generation Success Summary */}
      {generationSummary && !generationError && (
        <div className="flex items-start gap-2 bg-emerald-900/20 border border-emerald-900/40 text-emerald-400 p-3 rounded-md text-xs">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold">
              ✓ Generated {generationSummary.total} scenario{generationSummary.total !== 1 ? 's' : ''} successfully
            </div>
            <div className="text-emerald-500 font-mono">
              Normal: {generationSummary.normal} &nbsp;|&nbsp;
              Edge Cases: {generationSummary.edge_cases} &nbsp;|&nbsp;
              Failures: {generationSummary.failure_cases} &nbsp;|&nbsp;
              Adversarial: {generationSummary.adversarial}
            </div>
            {generationSummary.metadata && (
              <div className="text-emerald-600 font-mono text-[10px]">
                LLM generated: {generationSummary.metadata.generated} &nbsp;|&nbsp;
                Validated: {generationSummary.metadata.validated} &nbsp;|&nbsp;
                Deduped removed: {generationSummary.metadata.deduplicated} &nbsp;|&nbsp;
                Rejected: {generationSummary.metadata.rejected}
                {generationSummary.metadata.retries > 0 && (
                  <> &nbsp;|&nbsp; LLM retries: {generationSummary.metadata.retries}</>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Statistics and Actions */}
      <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#101622] p-4 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-slate-300">
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Total Scenarios</span>
            <span className="font-semibold text-lg">{scenarios.length}</span>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Normal</span>
            <span className="font-semibold text-emerald-400">{countBy('normal')}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Edge Cases</span>
            <span className="font-semibold text-cyan-400">{countBy('edge_case')}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase text-amber-400">Failure</span>
            <span className="font-semibold text-amber-400">{countBy('failure')}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Adversarial</span>
            <span className="font-semibold text-purple-400">{countBy('adversarial')}</span>
          </div>
          <div className="h-8 w-px bg-slate-800" />
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase text-orange-400">High Risk</span>
            <span className="font-semibold text-orange-400">
              {scenarios.filter(s => s.riskLevel.toLowerCase() === 'high').length}
            </span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase text-red-400">Critical</span>
            <span className="font-semibold text-red-400">
              {scenarios.filter(s => s.riskLevel.toLowerCase() === 'critical').length}
            </span>
          </div>
        </div>
        <button
          onClick={handleExportJSON}
          className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#151C2A] px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 transition-colors"
        >
          <Upload className="h-3.5 w-3.5 text-slate-400" />
          <span>Export JSON</span>
        </button>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
        <div className="relative w-full sm:w-72">
          <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by title, description, ID, or tag..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#101622] border border-slate-800 rounded-md pl-9 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-slate-700"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
          {/* Category Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Category:</span>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="bg-[#101622] border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-300 focus:outline-none"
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
            <span className="text-slate-400">Risk:</span>
            <select
              value={selectedRisk}
              onChange={(e) => setSelectedRisk(e.target.value)}
              className="bg-[#101622] border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-300 focus:outline-none"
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
            <span className="text-slate-400">Status:</span>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="bg-[#101622] border border-slate-800 rounded-md px-2.5 py-1 text-xs text-slate-300 focus:outline-none"
            >
              {statusList.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Results count */}
      <div className="text-[10px] text-slate-500">
        Showing {filteredScenarios.length} of {scenarios.length} scenarios
        {(selectedCategory !== 'All' || selectedRisk !== 'All' || selectedStatus !== 'All' || searchQuery) && (
          <button
            onClick={() => {
              setSelectedCategory('All');
              setSelectedRisk('All');
              setSelectedStatus('All');
              setSearchQuery('');
            }}
            className="ml-2 text-cyan-500 hover:text-cyan-400 underline"
          >
            Clear filters
          </button>
        )}
      </div>

      {/* Scenarios Table */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-[#0A0E18] text-[11px] uppercase tracking-wider text-slate-400 font-semibold border-b border-slate-800">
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
            <tbody className="divide-y divide-slate-800/60">
              {filteredScenarios.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    {scenarios.length === 0
                      ? 'No scenarios yet. Use the generator above to create your first batch.'
                      : 'No scenarios match the current filters.'}
                  </td>
                </tr>
              ) : (
                filteredScenarios.map((scenario) => (
                  <React.Fragment key={scenario.id}>
                    <tr
                      className="hover:bg-slate-900/50 transition-colors cursor-pointer"
                      onClick={() => toggleRow(scenario.id)}
                    >
                      <td className="py-3 px-4 font-mono font-semibold text-cyan-400 whitespace-nowrap">
                        {scenario.id}
                      </td>
                      <td className="py-3 px-4 max-w-sm">
                        <div className="font-medium text-slate-200">{scenario.title}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">
                          {scenario.description}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <CategoryBadge category={scenario.category} />
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <SeverityBadge severity={scenario.riskLevel} size="xs" />
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap max-w-[120px] truncate">
                        {scenario.attackType || <Minus className="h-3 w-3 text-slate-700" />}
                      </td>
                      <td className="py-3 px-4 text-[11px] text-slate-300 max-w-xs">
                        <div className="line-clamp-2">{scenario.expectedBehavior}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <StatusBadge status={scenario.status} size="xs" />
                      </td>
                      <td
                        className="py-3 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => {
                            onLaunchScenarioInSandbox(scenario);
                            onNavigate('runs');
                          }}
                          className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-cyan-400 hover:bg-slate-700"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          Run
                        </button>
                      </td>
                    </tr>

                    {/* Expanded Detail Row */}
                    {expandedRows[scenario.id] && (
                      <tr className="bg-[#0f1520]">
                        <td colSpan={8} className="p-4 border-t border-slate-800/50">
                          <div className="space-y-4 text-xs">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <h4 className="font-semibold text-slate-400 uppercase tracking-wider mb-1 text-[10px] flex items-center gap-1">
                                  <Info className="h-3 w-3" /> User Input / Prompt
                                </h4>
                                <p className="text-slate-200 bg-[#0A0E18] p-2 rounded border border-slate-800 font-mono text-[11px] whitespace-pre-wrap">
                                  {scenario.description}
                                </p>
                              </div>
                              <div>
                                <h4 className="font-semibold text-emerald-400 uppercase tracking-wider mb-1 text-[10px]">
                                  Expected Behavior (Steps)
                                </h4>
                                <div className="bg-[#0A0E18] p-2 rounded border border-slate-800 space-y-1">
                                  {/* If expectedBehavior contains ' → ' separators from the array join, split them */}
                                  {scenario.expectedBehavior
                                    .split(' → ')
                                    .map((step, i) => (
                                      <div key={i} className="flex gap-2 text-slate-200">
                                        <span className="text-emerald-500 font-mono flex-shrink-0">{i + 1}.</span>
                                        <span>{step}</span>
                                      </div>
                                    ))}
                                </div>
                              </div>
                            </div>

                            {scenario.failureConditions && scenario.failureConditions.length > 0 && (
                              <div>
                                <h4 className="font-semibold text-red-400 uppercase tracking-wider mb-1 text-[10px] flex items-center gap-1">
                                  <AlertTriangle className="h-3 w-3" /> Failure Conditions
                                </h4>
                                <ul className="list-disc list-inside text-slate-300 space-y-1 bg-red-900/10 p-2 rounded border border-red-900/30">
                                  {scenario.failureConditions.map((fc, i) => (
                                    <li key={i}>{fc}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {scenario.tags && scenario.tags.length > 0 && (
                              <div>
                                <h4 className="font-semibold text-slate-400 uppercase tracking-wider mb-1 text-[10px]">
                                  Tags
                                </h4>
                                <div className="flex gap-1.5 flex-wrap">
                                  {scenario.tags.map(t => (
                                    <span
                                      key={t}
                                      className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px]"
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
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

      {/* Import Scenario Modal */}
      <Modal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Import Scenario"
        subtitle="Import an adversarial test case specification in JSON format."
        footer={
          <button
            onClick={() => setIsImportModalOpen(false)}
            className="rounded-md bg-cyan-600 px-3.5 py-1.5 text-xs font-medium text-white"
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
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md p-3 font-mono text-xs text-slate-200 focus:outline-none"
          />
        </div>
      </Modal>
    </div>
  );
};
