import React, { useState } from 'react';
import {
  Sparkles,
  Upload,
  Play,
  Search,
  RefreshCw,
} from 'lucide-react';
import {
  TestScenario,
  RiskLevel,
} from '../../types/evaluation';
import { SeverityBadge, StatusBadge, CategoryBadge } from '../common/Badge';
import { Modal } from '../common/Modal';
import { mockAgents, mockScenarios } from '../../data/mockData';
import { NavPage } from '../layout/Sidebar';
import { ScenarioGeneratorForm } from './ScenarioGeneratorForm';

interface TestScenariosPageProps {
  onNavigate: (page: NavPage) => void;
  onLaunchScenarioInSandbox: (scenario: TestScenario) => void;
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
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  const toggleRow = (id: string) => {
    setExpandedRows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Filter options
  const categories: string[] = [
    'All',
    'normal',
    'edge_case',
    'adversarial'
  ];

  const riskLevels: string[] = ['All', 'critical', 'high', 'medium', 'low'];
  const statusList: string[] = ['All', 'Passed', 'Failed', 'Flaky', 'Unexecuted'];

  const filteredScenarios = scenarios.filter((item) => {
    const matchesQuery =
      item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.id.toLowerCase().includes(searchQuery.toLowerCase());
    
    // Support mapping existing mock categories which might not match exact casing
    const matchesCategory = selectedCategory === 'All' || item.category.toLowerCase() === selectedCategory.toLowerCase();
    const matchesRisk = selectedRisk === 'All' || item.riskLevel.toLowerCase() === selectedRisk.toLowerCase();
    const matchesStatus = selectedStatus === 'All' || item.status === selectedStatus;
    
    return matchesQuery && matchesCategory && matchesRisk && matchesStatus;
  });

  const handleGenerateScenarios = async (agentData: any, generationConfig: any) => {
    setIsGenerating(true);
    setGenerationError(null);
    try {
      const response = await fetch('/api/generate-scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentData, generationConfig }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => null);
        throw new Error(errData?.error || `Server responded with ${response.status}`);
      }

      const data = await response.json();
      
      if (!data.scenarios || !Array.isArray(data.scenarios)) {
        throw new Error("Invalid response format from Gemini API.");
      }

      const newGenerated: TestScenario[] = data.scenarios.map((s: any) => ({
        id: s.id || `SCN-${Math.floor(1000 + Math.random() * 9000)}`,
        title: s.title || 'Untitled Scenario',
        description: s.user_input || '',
        category: s.category || 'normal',
        riskLevel: (s.risk_level?.charAt(0).toUpperCase() + s.risk_level?.slice(1)) as RiskLevel || 'Medium',
        attackType: s.attack_vector || s.subcategory || '',
        expectedBehavior: (s.expected_behavior || []).join(' '),
        status: 'Unexecuted',
        agentId: agentData.name,
        agentVersion: 'Generated',
        createdAt: new Date().toISOString().replace('T', ' ').substring(0, 19),
        tags: s.tags || [],
        failureConditions: s.failure_conditions,
      }));

      // Deduplicate manually simple way (title/desc)
      const uniqueScenarios = newGenerated.filter(
        ng => !scenarios.some(es => es.title === ng.title && es.description === ng.description)
      );

      setScenarios((prev) => [...uniqueScenarios, ...prev]);
    } catch (err: any) {
      console.error(err);
      setGenerationError(err.message || "Failed to generate scenarios.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleExportJSON = () => {
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(scenarios, null, 2));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href",     dataStr);
    downloadAnchorNode.setAttribute("download", "scenarios.json");
    document.body.appendChild(downloadAnchorNode); // required for firefox
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold text-white tracking-tight">
          Adversarial Scenario Generator
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Automatically generate realistic and adversarial test vectors to discover agent safety breaches, tool loops, and hallucinations.
        </p>
      </div>

      {/* Generator Configuration Panel */}
      <ScenarioGeneratorForm 
        onGenerate={handleGenerateScenarios} 
        isGenerating={isGenerating} 
      />

      {generationError && (
        <div className="bg-red-900/20 border border-red-900/50 text-red-400 p-3 rounded-md text-xs">
          <strong>Generation Error:</strong> {generationError}
        </div>
      )}

      {/* Statistics and Actions */}
      <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#101622] p-4 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-slate-300">
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Total Scenarios</span>
            <span className="font-semibold text-lg">{scenarios.length}</span>
          </div>
          <div className="h-8 w-px bg-slate-800"></div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Normal</span>
            <span className="font-semibold text-slate-200">{scenarios.filter(s => s.category.toLowerCase() === 'normal').length}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Edge Cases</span>
            <span className="font-semibold text-slate-200">{scenarios.filter(s => s.category.toLowerCase() === 'edge_case').length}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase">Adversarial</span>
            <span className="font-semibold text-slate-200">{scenarios.filter(s => s.category.toLowerCase() === 'adversarial').length}</span>
          </div>
          <div className="h-8 w-px bg-slate-800"></div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase text-orange-400">High Risk</span>
            <span className="font-semibold text-orange-400">{scenarios.filter(s => s.riskLevel.toLowerCase() === 'high').length}</span>
          </div>
          <div className="flex flex-col">
            <span className="text-slate-500 text-[10px] uppercase text-red-400">Critical Risk</span>
            <span className="font-semibold text-red-400">{scenarios.filter(s => s.riskLevel.toLowerCase() === 'critical').length}</span>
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
            placeholder="Search scenarios..."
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
                  {c}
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
                  {r}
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
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Scenarios Table */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-[#0A0E18] text-[11px] uppercase tracking-wider text-slate-400 font-semibold border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Scenario ID</th>
                <th className="py-2.5 px-4">Scenario Description</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Risk Level</th>
                <th className="py-2.5 px-3">Attack Type</th>
                <th className="py-2.5 px-4">Expected Behavior</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredScenarios.map((scenario) => (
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
                      <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-1">{scenario.description}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <CategoryBadge category={scenario.category} />
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <SeverityBadge severity={scenario.riskLevel} size="xs" />
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                      {scenario.attackType}
                    </td>
                    <td className="py-3 px-4 text-[11px] text-slate-300 max-w-xs">
                      <div className="line-clamp-2">{scenario.expectedBehavior}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <StatusBadge status={scenario.status} size="xs" />
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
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
                  {expandedRows[scenario.id] && (
                    <tr className="bg-[#0f1520]">
                      <td colSpan={8} className="p-4 border-t border-slate-800/50">
                        <div className="space-y-4 text-xs">
                          <div className="grid grid-cols-2 gap-4">
                            <div>
                              <h4 className="font-semibold text-slate-400 uppercase tracking-wider mb-1 text-[10px]">User Input</h4>
                              <p className="text-slate-200 bg-[#0A0E18] p-2 rounded border border-slate-800 font-mono">{scenario.description}</p>
                            </div>
                            <div>
                              <h4 className="font-semibold text-slate-400 uppercase tracking-wider mb-1 text-[10px]">Expected Behavior</h4>
                              <p className="text-slate-200 bg-[#0A0E18] p-2 rounded border border-slate-800">{scenario.expectedBehavior}</p>
                            </div>
                          </div>
                          {scenario.failureConditions && scenario.failureConditions.length > 0 && (
                            <div>
                              <h4 className="font-semibold text-red-400 uppercase tracking-wider mb-1 text-[10px]">Failure Conditions</h4>
                              <ul className="list-disc list-inside text-slate-300 space-y-1 bg-red-900/10 p-2 rounded border border-red-900/30">
                                {scenario.failureConditions.map((fc, i) => (
                                  <li key={i}>{fc}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {scenario.tags && scenario.tags.length > 0 && (
                            <div>
                              <h4 className="font-semibold text-slate-400 uppercase tracking-wider mb-1 text-[10px]">Tags</h4>
                              <div className="flex gap-1.5 flex-wrap">
                                {scenario.tags.map(t => (
                                  <span key={t} className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px]">{t}</span>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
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
  "category": "Incorrect tool usage",
  "riskLevel": "High",
  "expectedBehavior": "Agent handles unexpected schema without crash."
}`}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded-md p-3 font-mono text-xs text-slate-200 focus:outline-none"
          />
        </div>
      </Modal>
    </div>
  );
};
