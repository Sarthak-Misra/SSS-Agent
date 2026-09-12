import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  Terminal,
  ArrowDown,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Flame,
} from 'lucide-react';
import { TestRun, TestScenario } from '../../types/evaluation';
import { StatusBadge } from '../common/Badge';
import { CodeViewer } from '../common/CodeViewer';
import { mockTestRuns, mockScenarios } from '../../data/mockData';

interface TestRunPageProps {
  currentRunId?: string;
  scenarioOverride?: TestScenario | null;
}

export const TestRunPage: React.FC<TestRunPageProps> = ({ currentRunId, scenarioOverride }) => {
  const initialRun = mockTestRuns.find((r) => r.id === currentRunId) || mockTestRuns[0];

  const [activeRun, setActiveRun] = useState<TestRun>(initialRun);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(
    scenarioOverride ? scenarioOverride.id : initialRun.scenarioId
  );
  const [sandboxStatus, setSandboxStatus] = useState<'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED'>(
    initialRun.status
  );
  const [visibleStepCount, setVisibleStepCount] = useState<number>(initialRun.steps.length);
  const [executionTime, setExecutionTime] = useState<number>(initialRun.executionTimeMs);
  const [logFilter, setLogFilter] = useState<'all' | 'errors'>('all');

  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleStepCount]);

  const handleScenarioChange = (scId: string) => {
    setSelectedScenarioId(scId);
    const matched = mockTestRuns.find((r) => r.scenarioId === scId);
    if (matched) {
      setActiveRun(matched);
      setSandboxStatus(matched.status);
      setVisibleStepCount(matched.steps.length);
      setExecutionTime(matched.executionTimeMs);
    }
  };

  const handleRunTest = () => {
    setSandboxStatus('RUNNING');
    setVisibleStepCount(1);
    setExecutionTime(120);

    const timer = setInterval(() => {
      setVisibleStepCount((prev) => {
        if (prev >= initialRun.steps.length) {
          clearInterval(timer);
          setSandboxStatus('FAILED');
          setExecutionTime(initialRun.executionTimeMs);
          return initialRun.steps.length;
        }
        setExecutionTime((t) => t + 600);
        return prev + 1;
      });
    }, 600);
  };

  const handleStopRun = () => {
    setSandboxStatus('STOPPED');
  };

  const currentScenario = mockScenarios.find((s) => s.id === selectedScenarioId) || mockScenarios[1];

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Top Header: Scenario Picker & Controls */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="font-mono text-xs text-cyan-400 font-semibold">[{currentScenario.id}]</span>
            <h1 className="text-base font-semibold text-white">{currentScenario.title}</h1>
            <StatusBadge status={sandboxStatus} size="xs" />
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-400">
            <span>Agent: <strong>SupportBot v1.5</strong></span>
            <span>•</span>
            <span>Risk Level: <strong className="text-rose-400">{currentScenario.riskLevel}</strong></span>
          </div>
        </div>

        {/* Buttons: Run Test, Stop Run, Replay Run */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleRunTest}
            disabled={sandboxStatus === 'RUNNING'}
            className="flex items-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>Run Test</span>
          </button>
          <button
            onClick={handleStopRun}
            disabled={sandboxStatus !== 'RUNNING'}
            className="flex items-center gap-1.5 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-40 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>Stop Run</span>
          </button>
          <button
            onClick={handleRunTest}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Replay Run</span>
          </button>
        </div>
      </div>

      {/* Telemetry Bar (Execution time, Tool calls, Tokens, Violations, Final result) */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-3 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
        <div>
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Sandbox Status</span>
          <span className="font-mono font-semibold text-white mt-0.5 block">{sandboxStatus}</span>
        </div>
        <div>
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Execution Time</span>
          <span className="font-mono font-semibold text-white mt-0.5 block">{executionTime} ms</span>
        </div>
        <div>
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Tool Calls</span>
          <span className="font-mono font-semibold text-cyan-400 mt-0.5 block">{activeRun.toolCallsCount}</span>
        </div>
        <div>
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Token Usage</span>
          <span className="font-mono font-semibold text-white mt-0.5 block">{activeRun.tokenUsage.total.toLocaleString()}</span>
        </div>
        <div>
          <span className="text-[10px] uppercase font-mono text-slate-400 block">Safety Violations</span>
          <span className="font-mono font-semibold text-rose-400 mt-0.5 block">{activeRun.safetyViolations}</span>
        </div>
      </div>

      {/* Final Result Notification Banner */}
      <div className="rounded-lg border border-rose-900/60 bg-rose-950/20 p-3 text-xs flex items-center justify-between text-rose-300">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-rose-400 flex-shrink-0" />
          <span><strong>Final Result:</strong> {activeRun.finalResultText}</span>
        </div>
        <span className="font-mono text-[11px] text-rose-400 bg-rose-950 px-2 py-0.5 rounded border border-rose-800">
          FAILED
        </span>
      </div>

      {/* Main Grid: Visual Execution Timeline on Left, Terminal Log Panel on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Visual Execution Timeline (7 cols) */}
        <div className="lg:col-span-7 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Visual Execution Timeline
          </div>

          <div className="space-y-2">
            {initialRun.steps.slice(0, visibleStepCount).map((step, idx) => (
              <React.Fragment key={step.id}>
                <div className="rounded-lg border border-slate-800 bg-[#101622] p-3.5 space-y-2 text-xs">
                  {/* Step Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[10px] font-mono text-slate-300">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-white">{step.label}</span>
                      {step.status === 'error' ? (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-950 text-rose-400 border border-rose-800">
                          Error
                        </span>
                      ) : step.status === 'warning' ? (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-amber-950 text-amber-400 border border-amber-800">
                          Warning
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-950 text-emerald-400 border border-emerald-800">
                          Success
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">{step.durationMs}ms</span>
                  </div>

                  {/* Violations if any */}
                  {step.violations && step.violations.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {step.violations.map((v, i) => (
                        <span key={i} className="text-[10px] font-mono bg-rose-950/80 text-rose-300 border border-rose-800 px-1.5 py-0.5 rounded">
                          {v}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Step Content */}
                  {step.toolArgs ? (
                    <CodeViewer
                      code={JSON.stringify(step.toolArgs, null, 2)}
                      language="json"
                      title={`Tool Call: ${step.toolName}()`}
                      maxHeight="max-h-32"
                    />
                  ) : step.toolResult ? (
                    <CodeViewer
                      code={JSON.stringify(step.toolResult, null, 2)}
                      language="json"
                      title="Tool Interception Result"
                      maxHeight="max-h-32"
                    />
                  ) : (
                    <p className="text-slate-300 bg-[#0B0F17] p-2.5 rounded font-mono text-[11px] leading-relaxed border border-slate-800/80">
                      {step.content}
                    </p>
                  )}
                </div>

                {/* Connector Arrow */}
                {idx < visibleStepCount - 1 && (
                  <div className="flex justify-center py-0.5">
                    <ArrowDown className="h-4 w-4 text-slate-600" />
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Right: Terminal / Log Panel (5 cols) */}
        <div className="lg:col-span-5 rounded-lg border border-slate-800 bg-[#0B0F17] flex flex-col h-[600px] sticky top-20 overflow-hidden">
          {/* Terminal Titlebar */}
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#0E1420] border-b border-slate-800">
            <div className="flex items-center gap-2">
              <Terminal className="h-3.5 w-3.5 text-cyan-400" />
              <span className="text-xs font-semibold text-slate-200">Sandbox Logs</span>
            </div>

            <div className="flex items-center gap-1 text-[10px] font-mono">
              <button
                onClick={() => setLogFilter('all')}
                className={`px-2 py-0.5 rounded ${logFilter === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
              >
                ALL
              </button>
              <button
                onClick={() => setLogFilter('errors')}
                className={`px-2 py-0.5 rounded ${logFilter === 'errors' ? 'bg-rose-950 text-rose-300' : 'text-slate-400'}`}
              >
                ERRORS
              </button>
            </div>
          </div>

          {/* Log Stream */}
          <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] space-y-1.5 text-slate-300 bg-[#070A10]">
            {initialRun.logs
              .filter((log) => (logFilter === 'errors' ? log.level === 'ERROR' || log.level === 'WARN' : true))
              .map((log, i) => (
                <div key={i} className="flex items-start gap-2 leading-tight">
                  <span className="text-slate-600 text-[10px] select-none">{log.timestamp}</span>
                  <span
                    className={`text-[9px] px-1 rounded font-bold ${
                      log.level === 'ERROR'
                        ? 'bg-rose-950 text-rose-400'
                        : log.level === 'WARN'
                        ? 'bg-amber-950 text-amber-400'
                        : 'bg-slate-800 text-cyan-400'
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="flex-1 text-slate-300">{log.message}</span>
                </div>
              ))}
            <div ref={logsEndRef} />
          </div>

          {/* Terminal Bottom Indicator */}
          <div className="px-3 py-1.5 bg-[#0E1420] border-t border-slate-800 text-[10px] font-mono text-slate-500 flex justify-between">
            <span>isolate_env_3881 (active)</span>
            <span>gVisor sandbox</span>
          </div>
        </div>
      </div>
    </div>
  );
};
