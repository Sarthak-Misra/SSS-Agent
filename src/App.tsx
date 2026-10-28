import React, { useState, useEffect } from 'react';
import { Sidebar, NavPage } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { CommandPalette } from './components/common/CommandPalette';
import { OverviewPage } from './components/pages/OverviewPage';
import { GitHubReposPage } from './components/pages/GitHubReposPage';
import { TestScenariosPage } from './components/pages/TestScenariosPage';
import { TestRunPage } from './components/pages/TestRunPage';
import { AgentsPage } from './components/pages/AgentsPage';
import { FailureAnalysisPage } from './components/pages/FailureAnalysisPage';
import { ReliabilityPage } from './components/pages/ReliabilityPage';
import { RegressionPage } from './components/pages/RegressionPage';
import { ReportsPage } from './components/pages/ReportsPage';
import { SettingsPage } from './components/pages/SettingsPage';
import { LoginPage } from './components/pages/LoginPage';
import { authService } from './api/authService';
import { TestScenario } from './types/evaluation';
import { apiFetch } from './api/client';

export function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => authService.isAuthenticated());
  
  // Existing states
  const [currentPage, setCurrentPage] = useState<NavPage>('overview');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [selectedVersion, setSelectedVersion] = useState<string>('v1.0');
  const [currentRunId, setCurrentRunId] = useState<string>('');
  const [failureCount, setFailureCount] = useState<number>(0);
  const [scenarioOverride, setScenarioOverride] = useState<TestScenario | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState<boolean>(false);

  // Handle browser URL based routing for /login and OAuth callbacks
  React.useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get('code')) {
      setCurrentPage('repositories');
    }

    if (!isAuthenticated && window.location.pathname !== '/login') {
      window.history.replaceState(null, '', '/login');
    } else if (isAuthenticated && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/' + window.location.search);
    }
  }, [isAuthenticated]);

  // Fetch failure count for the sidebar badge
  useEffect(() => {
    if (!isAuthenticated) return;
    
    apiFetch('/api/dashboard')
      .then(res => res.json())
      .then(data => {
        if (data && data.stats) {
          // Use failedTests or criticalFailures as the badge number
          setFailureCount(data.stats.failedTests || 0);
        }
      })
      .catch(() => {});
  }, [isAuthenticated, currentPage]); // Re-fetch when page changes to keep it fresh

  if (!isAuthenticated) {
    return <LoginPage onLoginSuccess={() => setIsAuthenticated(true)} />;
  }

  const handleLaunchScenario = (scenario: TestScenario) => {
    setScenarioOverride(scenario);
    setCurrentPage('runs');
  };

  const handleSelectRun = (runId: string) => {
    setCurrentRunId(runId);
    setCurrentPage('runs');
  };

  const handleSelectScenarioById = async (scId: string) => {
    try {
      const res = await apiFetch('/api/scenarios');
      if (res.ok) {
        const data = await res.json();
        const found = data.scenarios?.find((s: any) => s.id === scId);
        if (found) setScenarioOverride(found);
      }
    } catch { /* ignore */ }
    setCurrentPage('runs');
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#0B0F17] text-slate-200 font-sans">
      {/* Left Sidebar */}
      <Sidebar
        currentPage={currentPage}
        onSelectPage={(page) => setCurrentPage(page)}
        failureCount={failureCount}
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

          {currentPage === 'repositories' && (
            <GitHubReposPage
              onNavigate={setCurrentPage}
              onSelectProject={(projId) => {
                setSelectedAgentId(projId);
              }}
            />
          )}

          {currentPage === 'scenarios' && (
            <TestScenariosPage
              onNavigate={setCurrentPage}
              onLaunchScenarioInSandbox={handleLaunchScenario}
              selectedAgentId={selectedAgentId}
            />
          )}

          {currentPage === 'runs' && (
            <TestRunPage
              currentRunId={currentRunId}
              scenarioOverride={scenarioOverride}
              selectedAgentId={selectedAgentId}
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
              onOpenTestRun={handleSelectScenarioById}
            />
          )}

          {currentPage === 'reliability' && (
            <ReliabilityPage onNavigate={setCurrentPage} />
          )}

          {currentPage === 'regression' && (
            <RegressionPage
              onNavigate={setCurrentPage}
              onSelectScenario={handleSelectScenarioById}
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
        onSelectScenario={handleSelectScenarioById}
      />
    </div>
  );
}

export default App;
