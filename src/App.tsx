import React, { useState } from 'react';
import { Sidebar, NavPage } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { CommandPalette } from './components/common/CommandPalette';
import { OverviewPage } from './components/pages/OverviewPage';
import { TestScenariosPage } from './components/pages/TestScenariosPage';
import { TestRunPage } from './components/pages/TestRunPage';
import { AgentsPage } from './components/pages/AgentsPage';
import { FailureAnalysisPage } from './components/pages/FailureAnalysisPage';
import { ReliabilityPage } from './components/pages/ReliabilityPage';
import { RegressionPage } from './components/pages/RegressionPage';
import { ReportsPage } from './components/pages/ReportsPage';
import { SettingsPage } from './components/pages/SettingsPage';
import { TestScenario } from './types/evaluation';
import { mockScenarios } from './data/mockData';

export function App() {
  const [currentPage, setCurrentPage] = useState<NavPage>('overview');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('agent_support_bot');
  const [selectedVersion, setSelectedVersion] = useState<string>('v1.5 (Release Candidate)');
  const [currentRunId, setCurrentRunId] = useState<string>('RUN-8492');
  const [scenarioOverride, setScenarioOverride] = useState<TestScenario | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);

  const handleLaunchScenario = (scenario: TestScenario) => {
    setScenarioOverride(scenario);
    setCurrentPage('runs');
  };

  const handleSelectRun = (runId: string) => {
    setCurrentRunId(runId);
    setCurrentPage('runs');
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#0B0F17] text-slate-200 font-sans">
      {/* Left Sidebar */}
      <Sidebar
        currentPage={currentPage}
        onSelectPage={(page) => setCurrentPage(page)}
        failureCount={12}
      />

      {/* Main Right Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        {/* Topbar */}
        <Topbar
          selectedAgentId={selectedAgentId}
          onSelectAgent={setSelectedAgentId}
          selectedVersion={selectedVersion}
          onSelectVersion={setSelectedVersion}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        {/* Scrollable Page Body */}
        <main className="flex-1 overflow-y-auto p-6">
          {currentPage === 'overview' && (
            <OverviewPage
              onNavigate={setCurrentPage}
              onSelectRun={handleSelectRun}
            />
          )}

          {currentPage === 'scenarios' && (
            <TestScenariosPage
              onNavigate={setCurrentPage}
              onLaunchScenarioInSandbox={handleLaunchScenario}
            />
          )}

          {currentPage === 'runs' && (
            <TestRunPage
              currentRunId={currentRunId}
              scenarioOverride={scenarioOverride}
            />
          )}

          {currentPage === 'agents' && (
            <AgentsPage
              onNavigate={setCurrentPage}
              selectedAgentId={selectedAgentId}
              onSelectAgent={setSelectedAgentId}
            />
          )}

          {currentPage === 'failures' && (
            <FailureAnalysisPage
              onNavigate={setCurrentPage}
              onOpenTestRun={(scId) => {
                const sc = mockScenarios.find((s) => s.id === scId);
                if (sc) setScenarioOverride(sc);
                setCurrentPage('runs');
              }}
            />
          )}

          {currentPage === 'reliability' && (
            <ReliabilityPage onNavigate={setCurrentPage} />
          )}

          {currentPage === 'regression' && (
            <RegressionPage
              onNavigate={setCurrentPage}
              onSelectScenario={(scId) => {
                const sc = mockScenarios.find((s) => s.id === scId);
                if (sc) setScenarioOverride(sc);
                setCurrentPage('runs');
              }}
            />
          )}

          {currentPage === 'reports' && (
            <ReportsPage onNavigate={setCurrentPage} />
          )}

          {currentPage === 'settings' && <SettingsPage />}
        </main>
      </div>

      {/* Global Command Palette (Ctrl+K / Cmd+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onNavigate={(page) => setCurrentPage(page)}
        onSelectScenario={(scId) => {
          const sc = mockScenarios.find((s) => s.id === scId);
          if (sc) setScenarioOverride(sc);
        }}
      />
    </div>
  );
}

export default App;
