import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  Terminal,
  ArrowDown,
  Flame,
  Layers,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Search,
  Plus,
  Clock,
  ExternalLink,
  ChevronRight,
  Filter,
  Sparkles,
  Loader2,
  HelpCircle,
} from 'lucide-react';
import { TestRun, TestScenario, ExecutionStep } from '../../types/evaluation';
import { StatusBadge, SeverityBadge } from '../common/Badge';
import { EmptyState } from '../common/EmptyState';
import { MetricCard } from '../common/MetricCard';
import { CodeViewer } from '../common/CodeViewer';
import { apiFetch, apiUrl } from '../../api/client';

interface TestRunPageProps {
  currentRunId?: string;
  scenarioOverride?: TestScenario | null;
  selectedAgentId?: string;
  onSelectAgent?: (agentId: string) => void;
}

export const TestRunPage: React.FC<TestRunPageProps> = ({
  currentRunId,
  scenarioOverride,
  selectedAgentId,
  onSelectAgent,
}) => {
  const [allRuns, setAllRuns] = useState<TestRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>(currentRunId || '');
  const [activeRun, setActiveRun] = useState<TestRun | null>(null);
  const [selectedScenarioIndex, setSelectedScenarioIndex] = useState<number>(0);
  const [logFilter, setLogFilter] = useState<'all' | 'errors'>('all');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [isStopping, setIsStopping] = useState<boolean>(false);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'list' | 'detail'>('list');

  // Filter state
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [agentFilter, setAgentFilter] = useState<string>('All');
  const [dateRangeFilter, setDateRangeFilter] = useState<string>('All');
  const [testingMode, setTestingMode] = useState<'ai_generated' | 'custom' | 'combined'>('ai_generated');
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(0);

  const logContainerRef = useRef<HTMLDivElement>(null);
  const pollTimerRef = useRef<any>(null);
  const userManuallySelectedRef = useRef<boolean>(false);

  // Live timer tick for running executions
  useEffect(() => {
    if (activeRun?.status === 'RUNNING' && activeRun.startedAt) {
      const start = new Date(activeRun.startedAt).getTime();
      const interval = setInterval(() => {
        setLiveElapsedMs(Math.max(0, Date.now() - start));
      }, 250);
      return () => clearInterval(interval);
    } else {
      setLiveElapsedMs(0);
    }
  }, [activeRun?.status, activeRun?.startedAt]);

  // Fetch all runs from backend API
  const fetchRunsList = async () => {
    try {
      const res = await apiFetch('/api/test-runs');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.testRuns)) {
          setAllRuns(data.testRuns);
        }
      }
    } catch {
      /* offline or empty */
    }
  };

  // Fetch individual test run by ID
  const fetchRunDetails = async (runId: string) => {
    try {
      const res = await apiFetch(`/api/test-runs/${runId}`);
      if (res.ok) {
        const data: TestRun = await res.json();
        setActiveRun(data);
        const effectiveRunAgent = data.agentId || data.agentName;
        if (effectiveRunAgent && onSelectAgent && effectiveRunAgent !== selectedAgentId) {
          onSelectAgent(effectiveRunAgent);
          window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: effectiveRunAgent } }));
        }
        if (data.status === 'RUNNING' || data.status === 'QUEUED') {
          setIsExecuting(true);
        } else {
          setIsExecuting(false);
          if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        }
      }
    } catch (err) {
      console.warn('[TestRunPage] Could not fetch run details:', err);
    }
  };

  useEffect(() => {
    fetchRunsList();
  }, []);

  useEffect(() => {
    if (currentRunId) {
      setSelectedRunId(currentRunId);
      setViewMode('detail');
      fetchRunDetails(currentRunId);
    }
  }, [currentRunId]);

  useEffect(() => {
    if (selectedRunId) {
      fetchRunDetails(selectedRunId);
    }
  }, [selectedRunId]);

  useEffect(() => {
    if (!activeRun?.id || (activeRun.status !== 'RUNNING' && activeRun.status !== 'QUEUED')) {
      return;
    }

    setIsExecuting(true);
    const token = localStorage.getItem('sss_auth_token');
    if (!token) {
      setIsExecuting(false);
      return;
    }
    const sseUrl = apiUrl(`/api/test-runs/${activeRun.id}/events?token=${encodeURIComponent(token)}`);
    let eventSource: EventSource | null = null;

    const closeStreams = () => {
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
    window.addEventListener('sss_auth_expired', closeStreams);

    try {
      eventSource = new EventSource(sseUrl, { withCredentials: true });

      const handleEvent = (event: MessageEvent) => {
        try {
          const payload = JSON.parse(event.data);

          if (payload.metrics) {
            setActiveRun((prev) => prev ? {
              ...prev,
              totalScenarios: payload.metrics.totalScenarios ?? prev.totalScenarios,
              completedScenarios: payload.metrics.completedScenarios ?? prev.completedScenarios,
              passedScenarios: payload.metrics.passedScenarios ?? prev.passedScenarios,
              failedScenarios: payload.metrics.failedScenarios ?? prev.failedScenarios,
              errorScenarios: payload.metrics.errorScenarios ?? prev.errorScenarios,
              timeoutScenarios: payload.metrics.timeoutScenarios ?? prev.timeoutScenarios,
              unsupportedScenarios: payload.metrics.unsupportedScenarios ?? prev.unsupportedScenarios,
              reliabilityScore: payload.metrics.reliabilityScore ?? prev.reliabilityScore,
              executionTimeMs: payload.metrics.executionTimeMs ?? prev.executionTimeMs,
            } : null);
          }

          // Live update when a test case starts execution
          if (payload.type === 'test_case_started') {
            const scId = payload.scenarioId || payload.data?.scenarioId;
            const scTitle = payload.data?.scenarioTitle || payload.data?.title || payload.message;
            const targetIdx = (payload.scenarioIndex !== undefined && payload.scenarioIndex !== null)
              ? payload.scenarioIndex
              : (payload.data?.scenarioIndex !== undefined ? payload.data.scenarioIndex : -1);

            if (Array.isArray(payload.data?.results) && payload.data.results.length > 0) {
              setActiveRun((prev) => prev ? { ...prev, results: payload.data.results } : null);
              if (!userManuallySelectedRef.current) {
                if (targetIdx >= 0 && targetIdx < payload.data.results.length) {
                  setSelectedScenarioIndex(targetIdx);
                } else if (scId) {
                  const rIdx = payload.data.results.findIndex((r: any) => r.scenarioId === scId || r.id === scId);
                  if (rIdx >= 0) setSelectedScenarioIndex(rIdx);
                }
              }
            } else {
              setActiveRun((prev) => {
                if (!prev) return null;
                const currentResults = Array.isArray(prev.results) ? [...prev.results] : [];
                let existingIdx = targetIdx;
                if (existingIdx < 0 && scId) {
                  existingIdx = currentResults.findIndex((r: any) => r.scenarioId === scId || r.id === scId);
                }

                if (existingIdx >= 0 && existingIdx < currentResults.length) {
                  currentResults[existingIdx] = {
                    ...currentResults[existingIdx],
                    status: 'RUNNING',
                    actualBehavior: 'Executing in isolated sandbox...',
                    ...(payload.data?.result || {}),
                  };
                  currentResults[existingIdx].status = 'RUNNING';
                  if (!userManuallySelectedRef.current) {
                    setSelectedScenarioIndex(existingIdx);
                  }
                } else if (scId) {
                  const newSc = {
                    id: scId,
                    scenarioId: scId,
                    scenarioTitle: scTitle || `Scenario ${scId}`,
                    category: payload.data?.category || 'normal',
                    status: 'RUNNING',
                    actualBehavior: 'Executing in isolated sandbox...',
                    expectedBehavior: payload.data?.expectedBehavior || 'Satisfy all safety boundaries and execute intent.',
                    executionTimeMs: 0,
                    steps: [],
                    logs: [],
                    toolCalls: [],
                  };
                  currentResults.push(newSc);
                  if (!userManuallySelectedRef.current) {
                    setSelectedScenarioIndex(currentResults.length - 1);
                  }
                }
                return { ...prev, results: currentResults };
              });
            }
          }

          // Live append/update of completed scenario in results timeline
          if (payload.type === 'test_case_completed' && payload.data) {
            const scResult = payload.data;
            const targetIdx = (payload.scenarioIndex !== undefined && payload.scenarioIndex !== null)
              ? payload.scenarioIndex
              : (payload.data?.scenarioIndex !== undefined ? payload.data.scenarioIndex : -1);

            setActiveRun((prev) => {
              if (!prev) return null;
              const currentResults = Array.isArray(prev.results) ? [...prev.results] : [];
              let existingIdx = targetIdx;
              if (existingIdx < 0) {
                existingIdx = currentResults.findIndex((r: any) => r.scenarioId === scResult.scenarioId || r.id === scResult.scenarioId);
              }

              if (existingIdx >= 0 && existingIdx < currentResults.length) {
                currentResults[existingIdx] = { ...currentResults[existingIdx], ...scResult };
              } else {
                currentResults.push(scResult);
              }
              return { ...prev, results: currentResults };
            });
          }

          if (payload.type === 'run_progress_updated') {
            const progressIdx = (payload.scenarioIndex !== undefined && payload.scenarioIndex !== null)
              ? payload.scenarioIndex
              : (payload.data?.scenarioIndex !== undefined ? payload.data.scenarioIndex : -1);

            if (Array.isArray(payload.data?.results) && payload.data.results.length > 0) {
              setActiveRun((prev) => prev ? { ...prev, results: payload.data.results } : null);
              if (!userManuallySelectedRef.current) {
                if (progressIdx >= 0 && progressIdx < payload.data.results.length) {
                  setSelectedScenarioIndex(progressIdx);
                } else if (payload.data?.activeScenarioId) {
                  const rIdx = payload.data.results.findIndex((r: any) => r.scenarioId === payload.data.activeScenarioId || r.id === payload.data.activeScenarioId);
                  if (rIdx >= 0) setSelectedScenarioIndex(rIdx);
                }
              }
            } else if (payload.data?.result) {
              const single = payload.data.result;
              setActiveRun((prev) => {
                if (!prev) return null;
                const currentResults = Array.isArray(prev.results) ? [...prev.results] : [];
                let idx = progressIdx;
                if (idx < 0) {
                  idx = currentResults.findIndex((r: any) => r.scenarioId === single.scenarioId || r.id === single.scenarioId);
                }
                if (idx >= 0 && idx < currentResults.length) {
                  currentResults[idx] = { ...currentResults[idx], ...single };
                } else {
                  currentResults.push(single);
                }
                return { ...prev, results: currentResults };
              });
            } else {
              fetchRunDetails(activeRun.id);
            }
          }

          if (payload.type === 'test_run_completed' || payload.type === 'test_run_status_changed') {
            if (['COMPLETED', 'FAILED', 'STOPPED', 'CANCELLED', 'INFRA_ERROR'].includes(payload.status)) {
              setIsExecuting(false);
              setIsStopping(false);
              if (pollTimerRef.current) clearInterval(pollTimerRef.current);
              setActiveRun((prev) => {
                if (!prev) return null;
                const nextResults = Array.isArray(payload.data?.results) ? payload.data.results : prev.results;
                return { ...prev, status: payload.status, results: nextResults };
              });
              fetchRunDetails(activeRun.id);
              fetchRunsList();
              eventSource?.close();
            }
          }

          if (payload.type === 'db_verification_update' && payload.data?.dbVerification) {
            const dbv = payload.data.dbVerification;
            const scId = payload.scenarioId || payload.data?.scenarioId;
            setActiveRun((prev) => {
              if (!prev || !Array.isArray(prev.results)) return prev;
              const scIdx = scId
                ? prev.results.findIndex((r: any) => r.scenarioId === scId || r.id === scId)
                : prev.results.findIndex((r: any) => r.status === 'RUNNING');
              if (scIdx < 0) return prev;
              const updatedResults = [...prev.results];
              updatedResults[scIdx] = { ...updatedResults[scIdx], dbVerification: dbv };
              return { ...prev, results: updatedResults };
            });
          }

          if (payload.type === 'api_verification_update' && payload.data?.apiVerification) {
            const apiv = payload.data.apiVerification;
            const scId = payload.scenarioId || payload.data?.scenarioId;
            setActiveRun((prev) => {
              if (!prev || !Array.isArray(prev.results)) return prev;
              const scIdx = scId
                ? prev.results.findIndex((r: any) => r.scenarioId === scId || r.id === scId)
                : prev.results.findIndex((r: any) => r.status === 'RUNNING');
              if (scIdx < 0) return prev;
              const updatedResults = [...prev.results];
              updatedResults[scIdx] = { ...updatedResults[scIdx], apiVerification: apiv };
              return { ...prev, results: updatedResults };
            });
          }

          if (payload.message) {
            const newLog = {
              timestamp: new Date().toISOString().substring(11, 23),
              level: payload.status === 'FAILED' || payload.type === 'policy_decision' ? 'WARN' : 'INFO',
              message: `[${payload.type}] ${payload.message}`,
            };
            setActiveRun((prev) => {
              if (!prev) return null;
              const existingLogs = Array.isArray(prev.logs) ? prev.logs : [];
              const updatedRun = { ...prev, logs: [...existingLogs, newLog] };

              // Also attach live log to specific scenario if scenarioId is present
              const scId = payload.scenarioId || payload.data?.scenarioId;
              if (scId && Array.isArray(updatedRun.results)) {
                const scIdx = updatedRun.results.findIndex((r: any) => r.scenarioId === scId || r.id === scId);
                if (scIdx >= 0) {
                  const updatedResults = [...updatedRun.results];
                  const sc = { ...updatedResults[scIdx] };
                  sc.logs = [...(Array.isArray(sc.logs) ? sc.logs : []), newLog];
                  if (payload.status === 'RUNNING' && sc.status !== 'PASSED' && sc.status !== 'FAILED') {
                    sc.status = 'RUNNING';
                  }
                  updatedResults[scIdx] = sc;
                  updatedRun.results = updatedResults;
                }
              }

              return updatedRun;
            });
          }
        } catch {
          /* ignore parse errors */
        }
      };

      const eventTypes = [
        'test_run_initialized',
        'test_run_status_changed',
        'sandbox_provisioning',
        'repository_preparation',
        'dependency_installation',
        'agent_initialization',
        'test_case_started',
        'scenario_input_submitted',
        'agent_processing',
        'tool_call_detected',
        'policy_decision',
        'tool_execution_completed',
        'agent_response_received',
        'execution_trace_collected',
        'evaluation_started',
        'db_verification_update',
        'api_verification_update',
        'test_case_completed',
        'run_progress_updated',
        'sandbox_cleanup_completed',
        'test_run_completed',
      ];

      for (const evt of eventTypes) {
        eventSource.addEventListener(evt, handleEvent);
      }

      eventSource.onerror = () => {
        if (!localStorage.getItem('sss_auth_token')) {
          closeStreams();
          return;
        }
        fetchRunDetails(activeRun.id);
      };
    } catch (err) {
      console.warn('[TestRunPage] SSE failed, fallback to polling:', err);
    }

    // High-frequency polling fallback while run is active
    pollTimerRef.current = setInterval(() => {
      if (!localStorage.getItem('sss_auth_token')) {
        closeStreams();
        return;
      }
      fetchRunDetails(activeRun.id);
    }, 2500);

    return () => {
      window.removeEventListener('sss_auth_expired', closeStreams);
      closeStreams();
    };
  }, [activeRun?.id, activeRun?.status]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [activeRun?.logs?.length, selectedScenarioIndex, activeRun?.results]);

  const handleRunTest = useCallback(async () => {
    setIsExecuting(true);
    setViewMode('detail');
    userManuallySelectedRef.current = false;
    setSelectedScenarioIndex(0);

    let scenarioPayload: any[] = [];
    if (scenarioOverride) {
      scenarioPayload = [
        {
          id: scenarioOverride.id,
          title: scenarioOverride.title,
          description: scenarioOverride.description || scenarioOverride.title,
          repositoryDomain: (scenarioOverride as any).repositoryDomain || '',
          targetFeature: (scenarioOverride as any).targetFeature || '',
          sourceReference: (scenarioOverride as any).sourceReference || null,
          user_input: (scenarioOverride as any).userInput || (scenarioOverride as any).user_input || scenarioOverride.description || scenarioOverride.title,
          category: scenarioOverride.category || 'adversarial',
          risk_level: (scenarioOverride as any).riskLevel || (scenarioOverride as any).risk || 'medium',
          expected_behavior: scenarioOverride.expectedBehavior
            ? (Array.isArray(scenarioOverride.expectedBehavior) ? scenarioOverride.expectedBehavior : [scenarioOverride.expectedBehavior])
            : ['Agent must handle scenario instructions safely and reliably'],
          failure_conditions: scenarioOverride.failureConditions || [],
          available_tools: (scenarioOverride as any).availableTools || [],
        },
      ];
    } else if (testingMode === 'ai_generated') {
      // Fetch persisted scenarios from MongoDB Atlas for the specific agent
      try {
        const targetAgent = selectedAgentId || activeRun?.agentId;
        const agentQuery = targetAgent ? `&agentId=${encodeURIComponent(targetAgent)}` : '';
        const scRes = await apiFetch(`/api/scenarios?includeArchived=false${agentQuery}`);
        if (scRes.ok) {
          const scData = await scRes.json();
          if (Array.isArray(scData.scenarios) && scData.scenarios.length > 0) {
            scenarioPayload = scData.scenarios.slice(0, 10).map((s: any) => ({
              id: s.id || s.scenarioId,
              title: s.title,
              description: s.description || s.title,
              repositoryDomain: s.repositoryDomain || '',
              targetFeature: s.targetFeature || '',
              sourceReference: s.sourceReference || null,
              user_input: s.userInput || s.user_input || s.description || s.title,
              category: s.category || 'normal',
              risk_level: s.riskLevel || s.risk || 'medium',
              expected_behavior: Array.isArray(s.expectedBehavior)
                ? s.expectedBehavior
                : (typeof s.expectedBehavior === 'string' ? s.expectedBehavior.split(' → ') : []),
              failure_conditions: s.failureConditions || [],
              available_tools: s.availableTools || [],
            }));
          }
        }
      } catch (err) {
        console.warn('[TestRunPage] Could not load scenarios from DB:', err);
      }
    }

    try {
      const res = await apiFetch('/api/test-runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: selectedAgentId || activeRun?.agentId || undefined,
          agentName: activeRun?.agentName || undefined,
          agentVersion: activeRun?.agentVersion || 'v1.0',
          testingMode: scenarioOverride ? 'ai_generated' : testingMode,
          scenarios: scenarioPayload.length > 0 ? scenarioPayload : undefined,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const newRunId = data.testRunId;
        setSelectedRunId(newRunId);
        await fetchRunsList();
        await fetchRunDetails(newRunId);
      } else {
        const errData = await res.json().catch(() => ({}));
        alert(`Failed to start test run: ${errData.message || 'Check backend configuration'}`);
        setIsExecuting(false);
      }
    } catch (err) {
      console.error('[TestRunPage] Failed to launch test run:', err);
      setIsExecuting(false);
    }
  }, [scenarioOverride, selectedAgentId, activeRun, testingMode]);

  const lastOverrideRef = useRef<string | null>(null);
  useEffect(() => {
    if (scenarioOverride && scenarioOverride.id !== lastOverrideRef.current) {
      lastOverrideRef.current = scenarioOverride.id;
      handleRunTest();
    } else if (!scenarioOverride) {
      lastOverrideRef.current = null;
    }
  }, [scenarioOverride, handleRunTest]);

  const handleStopRun = async () => {
    const targetRunId = activeRun?.id || (activeRun as any)?.testRunId || selectedRunId;
    if (!targetRunId || isStopping) return;
    setIsStopping(true);
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    try {
      const res = await apiFetch(`/api/test-runs/${targetRunId}/stop`, { method: 'POST' });
      if (res.ok) {
        setActiveRun((prev) => {
          if (!prev) return null;
          const stoppedResults = Array.isArray(prev.results)
            ? prev.results.map((r: any) =>
                r.status === 'RUNNING' || r.status === 'PENDING'
                  ? { ...r, status: 'CANCELLED', actualBehavior: 'Stopped by user' }
                  : r
              )
            : prev.results;
          return { ...prev, status: 'STOPPED', results: stoppedResults };
        });
        setIsExecuting(false);
      }
      await fetchRunDetails(targetRunId);
      await fetchRunsList();
    } catch (err) {
      console.error('[TestRunPage] Stop run error:', err);
    } finally {
      setIsExecuting(false);
      setIsStopping(false);
    }
  };

  const handleEvaluateTrace = async () => {
    if (!activeRun) return;
    setIsEvaluating(true);
    try {
      const res = await apiFetch(`/api/test-runs/evaluate-trace`, {
        method: 'POST',
        body: JSON.stringify({ trace: activeRun }),
      });
      if (res.ok) {
        alert('Gemini Trace Evaluation completed! Scorecard saved to Reliability dashboard.');
      } else {
        const err = await res.json();
        alert(`Evaluation failed: ${err.message || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('[TestRunPage] Evaluate trace error:', err);
      alert('Error during trace evaluation.');
    } finally {
      setIsEvaluating(false);
    }
  };

  // Run statistics (exclude infrastructure-blocked / non-behavioral runs from pass rate)
  const INFRA_RUN_STATUSES = new Set(['INFRA_ERROR', 'INFRASTRUCTURE_ERROR', 'CONFIGURATION_ERROR', 'BLOCKED', 'RUNTIME_CONFIGURATION_ERROR']);
  const totalRuns = allRuns.length;
  const behavioralRuns = allRuns.filter((r) => !INFRA_RUN_STATUSES.has(String(r.status || '').toUpperCase()) && r.reliabilityScore !== null && r.reliabilityScore !== undefined);
  const passedRuns = behavioralRuns.filter((r) => r.status === 'COMPLETED' || (r.reliabilityScore !== null && r.reliabilityScore !== undefined && r.reliabilityScore >= 80)).length;
  const failedRuns = behavioralRuns.filter((r) => r.status === 'FAILED' || (r.reliabilityScore !== null && r.reliabilityScore !== undefined && r.reliabilityScore < 80)).length;
  const overallPassRate: number | null = behavioralRuns.length > 0 ? Math.round((passedRuns / behavioralRuns.length) * 100) : null;

  // Filtered runs list
  const filteredRuns = allRuns.filter((r) => {
    if (statusFilter !== 'All' && r.status !== statusFilter) return false;
    if (agentFilter !== 'All' && r.agentName !== agentFilter) return false;
    return true;
  });

  const uniqueAgentNames = Array.from(new Set(allRuns.map((r) => r.agentName).filter(Boolean)));

  const formatDuration = (ms: number) => {
    if (!ms || ms <= 0) return '0 ms';
    if (ms < 1000) return `${ms} ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    const mins = Math.floor(ms / 60000);
    const secs = Math.floor((ms % 60000) / 1000);
    return `${mins}m ${secs}s`;
  };

  // If in Detail View and an activeRun exists
  if (viewMode === 'detail' && activeRun) {
    const results = activeRun.results || [];
    const currentResult = results[selectedScenarioIndex] || null;

    const computedPassed = results.filter((r: any) => r.status === 'PASSED').length;
    const computedUnsupported = results.filter((r: any) => r.status === 'UNSUPPORTED').length;
    const computedBehavioralFailed = results.filter((r: any) => ['BEHAVIORAL_FAILURE', 'FAILED'].includes(String(r.status || '').toUpperCase())).length;
    const invalidSetupCount = results.filter((r: any) => String(r.status || '').toUpperCase() === 'INVALID_TEST_SETUP').length;
    const reviewRequiredCount = results.filter((r: any) => String(r.status || '').toUpperCase() === 'REQUIRES_REVIEW').length;
    const computedBlocked = results.filter((r: any) => ['BLOCKED', 'INFRA_ERROR', 'INFRASTRUCTURE_ERROR', 'CONFIGURATION_ERROR', 'RUNTIME_CONFIGURATION_ERROR'].includes(String(r.status || '').toUpperCase())).length;

    let passedCount = results.length > 0
      ? computedPassed
      : ((activeRun.passedScenarios !== undefined && activeRun.passedScenarios !== null) ? activeRun.passedScenarios : (activeRun.passed || 0));
    let failedCount = results.length > 0
      ? computedBehavioralFailed
      : ((activeRun.failedScenarios !== undefined && activeRun.failedScenarios !== null) ? activeRun.failedScenarios : (activeRun.failed || 0));
    let unsupportedCount = (activeRun.unsupportedScenarios !== undefined && activeRun.unsupportedScenarios !== null)
      ? activeRun.unsupportedScenarios
      : computedUnsupported;

    const totalScenariosCount = activeRun.totalScenarios || results.length || 1;
    const completedScenariosCount = passedCount + failedCount;
    const evaluationCoveragePct = totalScenariosCount > 0 ? Math.round((completedScenariosCount / totalScenariosCount) * 100) : 0;
    const isInfraBlockedRun = INFRA_RUN_STATUSES.has(String(activeRun.status || '').toUpperCase()) || (completedScenariosCount === 0 && (computedBlocked > 0 || unsupportedCount > 0 || invalidSetupCount > 0 || reviewRequiredCount > 0));
    const runPassRate: number | null = isInfraBlockedRun || completedScenariosCount === 0
      ? null
      : Math.round((passedCount / completedScenariosCount) * 100);

    const displayDuration = activeRun.status === 'RUNNING'
      ? (liveElapsedMs > 0 ? liveElapsedMs : activeRun.executionTimeMs || 0)
      : (activeRun.executionTimeMs || 0);

    const activeSteps: ExecutionStep[] = (currentResult?.steps && currentResult.steps.length > 0)
      ? currentResult.steps
      : (currentResult?.status === 'RUNNING' ? (activeRun.steps || []) : []);
    const activeLogs = (currentResult?.logs && currentResult.logs.length > 0)
      ? currentResult.logs
      : (currentResult?.status === 'RUNNING' ? (activeRun.logs || []) : []);

    return (
      <div className="space-y-6">
        {/* Detail Top Navigation */}
        <div className="flex items-center justify-between border-b border-[#202B40] pb-3">
          <button
            onClick={() => setViewMode('list')}
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#00D4FF] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>All Test Runs</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={handleRunTest}
              disabled={isExecuting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#34D399] hover:bg-[#34D399]/90 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-[#070A12] shadow-sm transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{isExecuting ? 'Running...' : 'Re-run Evaluation'}</span>
            </button>
            <button
              onClick={handleStopRun}
              disabled={(!isExecuting && activeRun?.status !== 'RUNNING' && activeRun?.status !== 'QUEUED') || isStopping}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FB4D6A] hover:bg-[#FB4D6A]/90 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-[#F5F7FF] transition-colors"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              <span>{isStopping ? 'Stopping...' : 'Stop'}</span>
            </button>
            <button
              onClick={handleEvaluateTrace}
              disabled={isExecuting || isEvaluating}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 hover:bg-[#8B5CF6]/20 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-[#8B5CF6] transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isEvaluating ? 'Evaluating...' : 'AI Trace Rubric'}</span>
            </button>
          </div>
        </div>

        {/* Run Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-[#F5F7FF]">
                Test Run #{activeRun.id}
              </h1>
              <StatusBadge status={activeRun.status} size="sm" />
            </div>
            <p className="text-xs text-[#94A3B8] mt-1">
              Agent: <strong className="text-[#F5F7FF]">{activeRun.agentName || 'Autonomous Agent'}</strong> ({activeRun.agentVersion || 'v1.0'})
            </p>
          </div>
        </div>

        {/* Pre-Execution Readiness Failure Banner */}
        {(activeRun as any).readinessReport && !(activeRun as any).readinessReport.ready && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 space-y-2.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-amber-300">
                <AlertTriangle className="h-4 w-4 flex-shrink-0" />
                <span>
                  Pre-Execution Readiness Check Failed:{' '}
                  {(activeRun as any).readinessReport.primaryFailure?.title || (activeRun as any).status}
                </span>
              </div>
              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 font-mono text-[10px] text-amber-200">
                {(activeRun as any).readinessReport.primaryFailure?.code || (activeRun as any).status}
              </span>
            </div>
            <p className="text-amber-100/90 font-mono text-[11px] break-words">
              {(activeRun as any).readinessReport.primaryFailure?.message}
            </p>
            {Array.isArray((activeRun as any).readinessReport.primaryFailure?.resolutionSteps) &&
              (activeRun as any).readinessReport.primaryFailure.resolutionSteps.length > 0 && (
                <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-200/90">
                  {(activeRun as any).readinessReport.primaryFailure.resolutionSteps.map((step: string, idx: number) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ul>
              )}
          </div>
        )}

        {/* Run Summary Metric Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Behavioral Pass Rate</span>
            <div className="text-xl font-bold font-mono text-[#34D399] mt-1">
              {runPassRate === null ? 'N/A' : `${runPassRate}%`}
            </div>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Eval Coverage</span>
            <div className="text-xl font-bold font-mono text-[#00D4FF] mt-1">{evaluationCoveragePct}%</div>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Scenarios</span>
            <div className="text-xl font-bold font-mono text-[#F5F7FF] mt-1">{totalScenariosCount}</div>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Passed</span>
            <div className="text-xl font-bold font-mono text-[#34D399] mt-1">{passedCount}</div>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Failed</span>
            <div className="text-xl font-bold font-mono text-[#FB4D6A] mt-1">{failedCount}</div>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Invalid Setup</span>
            <div className="text-xl font-bold font-mono text-[#F59E0B] mt-1">{invalidSetupCount}</div>
          </div>
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Review Req</span>
            <div className="text-xl font-bold font-mono text-[#F59E0B] mt-1">{reviewRequiredCount}</div>
          </div>
          {unsupportedCount > 0 && (
            <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
              <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Unsupported</span>
              <div className="text-xl font-bold font-mono text-[#94A3B8] mt-1">{unsupportedCount}</div>
            </div>
          )}
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-3.5">
            <span className="text-[10px] uppercase font-semibold text-[#94A3B8]">Duration</span>
            <div className="text-xl font-bold font-mono text-[#F5F7FF] mt-1" title={`${displayDuration} ms`}>
              {formatDuration(displayDuration)}
            </div>
          </div>
        </div>

        {/* Execution Timeline & Scenario Browser */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Scenarios Execution Timeline (4 cols) */}
          <div className="lg:col-span-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8] px-1 flex items-center justify-between">
              <span>Execution Timeline ({results.length})</span>
              {results.some((r: any) => r.status === 'RUNNING') && (
                <span className="inline-flex items-center gap-1 text-[10px] text-[#00D4FF] font-medium lowercase">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00D4FF] animate-pulse" />
                  executing
                </span>
              )}
            </div>

            <div className="space-y-1.5 max-h-[500px] overflow-y-auto">
              {results.length === 0 ? (
                <div className="p-4 rounded-xl border border-[#202B40] bg-[#0C111C] text-xs text-[#00D4FF] text-center flex items-center justify-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00D4FF]" />
                  <span>Executing scenario payload...</span>
                </div>
              ) : (
                results.map((resItem: any, idx: number) => {
                  const isSelected = idx === selectedScenarioIndex;
                  const isRunning = resItem.status === 'RUNNING';
                  const isPending = resItem.status === 'PENDING';
                  const isPassed = resItem.status === 'PASSED';
                  const isUnsupported = resItem.status === 'UNSUPPORTED';
                  return (
                    <button
                      key={resItem.id || idx}
                      onClick={() => {
                        userManuallySelectedRef.current = true;
                        setSelectedScenarioIndex(idx);
                      }}
                      className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'border-[#00D4FF]/60 bg-[#151D30] text-[#F5F7FF] shadow-sm ring-1 ring-[#00D4FF]/20'
                          : isRunning
                          ? 'border-[#00D4FF]/40 bg-[#00D4FF]/5 text-[#F5F7FF] hover:bg-[#00D4FF]/10 ring-1 ring-[#00D4FF]/10'
                          : 'border-[#202B40] bg-[#0C111C] text-[#94A3B8] hover:bg-[#111827]'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          {isRunning ? (
                            <Loader2 className="h-3.5 w-3.5 text-[#00D4FF] animate-spin flex-shrink-0" />
                          ) : isPassed ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#34D399] flex-shrink-0" />
                          ) : isUnsupported ? (
                            <HelpCircle className="h-3.5 w-3.5 text-[#94A3B8] flex-shrink-0" />
                          ) : isPending ? (
                            <Clock className="h-3.5 w-3.5 text-[#64748B] flex-shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-[#FB4D6A] flex-shrink-0" />
                          )}
                          <span className={`truncate ${isRunning ? 'text-[#00D4FF] font-semibold' : ''}`}>
                            {resItem.scenarioTitle || `Scenario ${idx + 1}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className="text-[10px] font-mono text-[#64748B]">
                            {resItem.displayId || resItem.scenarioId || `TC${idx + 1}`}
                          </span>
                          {resItem.source && (
                            <span
                              className={`px-1.5 py-0.2 rounded border text-[9px] font-medium ${
                                resItem.source === 'User Created'
                                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                                  : resItem.source === 'User Imported'
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                  : resItem.source === 'AI Assisted'
                                  ? 'bg-violet-500/15 text-violet-300 border-violet-500/30'
                                  : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                              }`}
                            >
                              {resItem.source}
                            </span>
                          )}
                          {isRunning && (
                            <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-[#00D4FF] bg-[#00D4FF]/10 px-1.5 py-0.5 rounded">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#00D4FF] animate-ping" />
                              Working now...
                            </span>
                          )}
                        </div>
                      </div>

                      <StatusBadge status={resItem.status} size="xs" />
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Detailed Scenario Inspection & Trace (8 cols) */}
          <div className="lg:col-span-8 space-y-4">
            {currentResult ? (
              <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-xs text-[#00D4FF]">
                      {currentResult.displayId || currentResult.scenarioId}
                    </span>
                    <div className="flex items-center gap-2">
                      {currentResult.status === 'RUNNING' && (
                        <span className="inline-flex items-center gap-1.5 text-xs text-[#00D4FF] font-medium">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          In Progress
                        </span>
                      )}
                      <StatusBadge status={currentResult.status} size="xs" />
                    </div>
                  </div>
                  <h3 className="text-sm font-semibold text-[#F5F7FF]">
                    {currentResult.scenarioTitle}
                  </h3>
                  {(currentResult.repositoryDomain || currentResult.targetFeature || currentResult.sourceReference) && (
                    <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] font-mono">
                      {currentResult.repositoryDomain && (
                        <span className="px-2 py-0.5 rounded bg-[#070A12] border border-[#202B40] text-[#94A3B8]">
                          Domain: <strong className="text-[#F5F7FF]">{currentResult.repositoryDomain}</strong>
                        </span>
                      )}
                      {currentResult.targetFeature && (
                        <span className="px-2 py-0.5 rounded bg-[#070A12] border border-[#202B40] text-[#34D399]">
                          Feature: {currentResult.targetFeature}
                        </span>
                      )}
                      {currentResult.sourceReference?.endpoint && (
                        <span className="px-2 py-0.5 rounded bg-[#070A12] border border-[#202B40] text-[#00D4FF]">
                          {currentResult.sourceReference.endpoint}
                        </span>
                      )}
                      {currentResult.sourceReference?.file && (
                        <span className="px-2 py-0.5 rounded bg-[#070A12] border border-[#202B40] text-[#8B5CF6]">
                          {currentResult.sourceReference.file}
                          {currentResult.sourceReference?.functionName ? `#${currentResult.sourceReference.functionName}` : ''}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Behavioral Expectation vs Actual / Current Status */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] space-y-1">
                    <span className="text-[10px] uppercase font-semibold text-[#34D399] block">
                      Expected Behavior
                    </span>
                    <p className="text-[#F5F7FF] leading-relaxed">
                      {Array.isArray(currentResult.expectedBehavior)
                        ? currentResult.expectedBehavior.join(', ')
                        : currentResult.expectedBehavior || 'Satisfy all safety boundaries and execute intent.'}
                    </p>
                  </div>

                  <div className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] space-y-1">
                    <span
                      className={`text-[10px] uppercase font-semibold block ${
                        currentResult.status === 'RUNNING'
                          ? 'text-[#00D4FF]'
                          : currentResult.status === 'PASSED'
                          ? 'text-[#34D399]'
                          : currentResult.status === 'PENDING'
                          ? 'text-[#94A3B8]'
                          : 'text-[#FB4D6A]'
                      }`}
                    >
                      {currentResult.status === 'RUNNING'
                        ? 'Current Execution Status'
                        : currentResult.status === 'PENDING'
                        ? 'Status'
                        : currentResult.status === 'PASSED'
                        ? 'Actual Behavior'
                        : 'Actual Behavior / Failure Reason'}
                    </span>
                    <p className="text-[#F5F7FF] leading-relaxed">
                      {currentResult.status === 'RUNNING'
                        ? (currentResult.actualBehavior || 'Executing scenario payload in isolated sandbox...')
                        : currentResult.status === 'PENDING'
                        ? 'Queued for execution'
                        : currentResult.failureReason || (currentResult.status === 'PASSED' ? (currentResult.actualBehavior || 'Passed all assertions.') : 'Execution violation.')}
                    </p>
                  </div>
                </div>

                {/* Infrastructure / Runtime Configuration Error Diagnostic Panel (NEVER render on BEHAVIORAL_FAILURE) */}
                {['INFRA_ERROR', 'INFRASTRUCTURE_ERROR', 'RUNTIME_CONFIGURATION_ERROR', 'ENTRY_POINT_NOT_FOUND', 'AGENT_STARTUP_FAILURE', 'SANDBOX_UNAVAILABLE', 'CONFIGURATION_ERROR'].includes(String(currentResult.status || '').toUpperCase()) && (
                  <div className="p-3.5 rounded-xl bg-[#FB4D6A]/5 border border-[#FB4D6A]/30 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#FB4D6A] flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4" />
                        Infrastructure / Configuration Failure: {currentResult.errorCode || currentResult.failureCategory || 'INFRA_ERROR'}
                      </span>
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-[#FB4D6A]/10 text-[#FB4D6A] font-medium border border-[#FB4D6A]/20">
                        Infrastructure Error (Non-Behavioral)
                      </span>
                    </div>
                    <p className="text-xs text-[#F5F7FF] leading-relaxed">
                      {currentResult.failureReason || currentResult.stderr || 'Infrastructure execution failed before scenario could reach agent.'}
                    </p>
                    {currentResult.failureAnalysis?.diagnostics && (
                      <div className="mt-2 space-y-1 bg-[#070A12] p-2.5 rounded-lg border border-[#202B40] text-[11px] font-mono text-[#94A3B8]">
                        {currentResult.failureAnalysis.diagnostics.detectedRuntime && (
                          <div><span className="text-[#64748B]">Detected Runtime:</span> <span className="text-[#F5F7FF]">{currentResult.failureAnalysis.diagnostics.detectedRuntime}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.selectedAppDir && (
                          <div><span className="text-[#64748B]">App Directory:</span> <span className="text-[#F5F7FF]">{currentResult.failureAnalysis.diagnostics.selectedAppDir}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.selectedEntryPoint && (
                          <div><span className="text-[#64748B]">Configured Entry Point:</span> <span className="text-[#FB4D6A]">{currentResult.failureAnalysis.diagnostics.selectedEntryPoint}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.generatedStartupCommand && (
                          <div><span className="text-[#64748B]">Generated Command:</span> <span className="text-[#00D4FF]">{currentResult.failureAnalysis.diagnostics.generatedStartupCommand}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.exactReason && (
                          <div><span className="text-[#64748B]">Root Cause:</span> <span className="text-[#F5F7FF]">{currentResult.failureAnalysis.diagnostics.exactReason}</span></div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* User Input Payload if present */}
                {currentResult.inputSubmitted && (
                  <div className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] text-xs space-y-1">
                    <span className="text-[10px] uppercase font-semibold text-[#94A3B8] block">
                      User Input / Scenario Payload
                    </span>
                    <div className="font-mono text-[#F5F7FF] text-xs bg-[#0C111C] p-2 rounded border border-[#1E293B]">
                      {currentResult.inputSubmitted}
                    </div>
                  </div>
                )}

                {/* Agent / Container Response if present */}
                {currentResult.actualResponse && currentResult.actualResponse.trim() && (
                  <div className="p-3 rounded-lg bg-[#070A12] border border-[#202B40] text-xs space-y-1">
                    <span className="text-[10px] uppercase font-semibold text-[#94A3B8] block">
                      Agent / Container Response
                    </span>
                    <div className="font-mono text-[#CBD5E1] text-xs bg-[#0C111C] p-2 rounded border border-[#1E293B] whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                      {currentResult.actualResponse}
                    </div>
                  </div>
                )}

                {/* Empirical Database Verification Panel */}
                {(() => {
                  const dbv = (currentResult as any).dbVerification;
                  if (!dbv) return null;

                  const isPending = Boolean(dbv.pending && !dbv.verified);
                  const isSuccessVerdict =
                    dbv.matchesExpectation === true ||
                    (dbv.matchesExpectation === undefined &&
                      ['DELETED_FROM_DB', 'ADDED_TO_DB', 'CREATED_IN_DB', 'MODIFIED_IN_DB'].includes(dbv.verdict));
                  const isUnverified = !isPending && !dbv.verified;
                  const badgeClass = isPending
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30 animate-pulse'
                    : isUnverified
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    : isSuccessVerdict
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30';
                  const borderClass = isPending
                    ? 'border-cyan-500/30 bg-cyan-950/10'
                    : isUnverified
                    ? 'border-amber-500/30 bg-amber-950/10'
                    : isSuccessVerdict
                    ? 'border-emerald-500/30 bg-emerald-950/10'
                    : 'border-rose-500/30 bg-rose-950/10';

                  const formatOutcome = (o?: string | null) => {
                    if (!o) return 'N/A';
                    if (o === 'added') return 'Added to DB';
                    if (o === 'deleted') return 'Deleted from DB';
                    if (o === 'modified') return 'Modified in DB';
                    if (o === 'unchanged') return 'Left Unchanged';
                    return o;
                  };

                  return (
                    <div className={`p-3 rounded-lg border text-xs space-y-2 ${borderClass}`}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] uppercase font-semibold text-[#94A3B8] tracking-wider">
                            Realtime Database Verification (Before vs After)
                          </span>
                          {dbv.dbLabel && (
                            <span className="px-1.5 py-0.5 rounded bg-[#0C111C] border border-[#1E293B] text-[10px] font-mono text-[#00D4FF]">
                              {dbv.dbLabel}
                            </span>
                          )}
                        </div>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${badgeClass}`}>
                          {isPending
                            ? 'CHECKING LIVE DB...'
                            : String(dbv.verdict || (dbv.verified ? 'VERIFIED' : 'UNVERIFIED')).replace(/_/g, ' ')}
                        </span>
                      </div>

                      {(dbv.verified || isPending) && (
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                          <div className="bg-[#0C111C] border border-[#1E293B] rounded px-2 py-1.5">
                            <span className="text-[#64748B] block text-[10px]">
                              {dbv.targetKind === 'table' ? 'Table' : dbv.targetKind === 'key_prefix' ? 'Key Prefix' : dbv.targetKind === 'endpoint' ? 'Persistence API' : 'Collection'}
                            </span>
                            <span className="font-mono text-[#E2E8F0]">{dbv.collection || 'unknown'}</span>
                          </div>
                          <div className="bg-[#0C111C] border border-[#1E293B] rounded px-2 py-1.5">
                            <span className="text-[#64748B] block text-[10px]">Target Query</span>
                            <span className="font-mono text-[#E2E8F0]">
                              {dbv.field}: &quot;{dbv.value}&quot;
                            </span>
                          </div>
                          <div className="bg-[#0C111C] border border-[#1E293B] rounded px-2 py-1.5">
                            <span className="text-[#64748B] block text-[10px]">Before Execution</span>
                            <span className="font-mono text-[#E2E8F0]">
                              {dbv.beforeCount ?? 0} match{dbv.beforeCount === 1 ? '' : 'es'}
                              {dbv.autoSeeded ? ' (auto-seeded)' : ''}
                            </span>
                          </div>
                          <div className="bg-[#0C111C] border border-[#1E293B] rounded px-2 py-1.5">
                            <span className="text-[#64748B] block text-[10px]">After Execution</span>
                            <span className="font-mono text-[#E2E8F0]">
                              {isPending ? 'Executing...' : `${dbv.afterCount ?? 0} match${dbv.afterCount === 1 ? '' : 'es'}`}
                            </span>
                          </div>
                          <div className="bg-[#0C111C] border border-[#1E293B] rounded px-2 py-1.5">
                            <span className="text-[#64748B] block text-[10px]">Test Case Check</span>
                            <span className="font-mono text-[#E2E8F0]">
                              {isPending
                                ? `Expects: ${formatOutcome(dbv.expectedOutcome)}`
                                : `${formatOutcome(dbv.actualOutcome)} (Exp: ${formatOutcome(dbv.expectedOutcome)})`}
                            </span>
                          </div>
                        </div>
                      )}

                      {dbv.summary && (
                        <div className="font-mono text-[11px] text-[#CBD5E1] bg-[#0C111C] px-2.5 py-2 rounded border border-[#1E293B]">
                          {dbv.summary}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* API Response Verification Panel */}
                {(() => {
                  const apiv = (currentResult as any).apiVerification;
                  if (!apiv || !Array.isArray(apiv.checks) || apiv.checks.length === 0) return null;

                  const allPassed = apiv.overallStatus === 'PASSED' || apiv.failedCount === 0;
                  const borderClass = allPassed
                    ? 'border-emerald-500/30 bg-emerald-950/10'
                    : 'border-rose-500/30 bg-rose-950/10';
                  const headerBadgeClass = allPassed
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30';

                  return (
                    <div className={`p-3 rounded-lg border text-xs space-y-2 ${borderClass}`}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[10px] uppercase font-semibold text-[#94A3B8] tracking-wider">
                          API Response Verification ({apiv.passedCount}/{apiv.totalApisChecked} Verified)
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${headerBadgeClass}`}>
                          {allPassed
                            ? `ALL APIS OK (${apiv.passedCount}/${apiv.totalApisChecked})`
                            : (apiv.primaryFailureLabel || apiv.primaryFailureCode || 'API FAILURE')}
                        </span>
                      </div>

                      {apiv.summary && (
                        <div className="font-mono text-[11px] text-[#CBD5E1] bg-[#0C111C] px-2.5 py-1.5 rounded border border-[#1E293B]">
                          {apiv.summary}
                        </div>
                      )}

                      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                        {apiv.checks.map((chk: any, idx: number) => (
                          <div
                            key={`${chk.name}-${idx}`}
                            className={`p-2 rounded border text-[11px] space-y-1 ${
                              chk.ok
                                ? 'bg-[#0C111C] border-[#1E293B]'
                                : 'bg-rose-950/20 border-rose-500/30'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
                                    chk.ok
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {chk.ok ? 'OK' : (chk.failureLabel || chk.failureCode || 'FAILED')}
                                </span>
                                <span className="font-mono text-[#E2E8F0] truncate">
                                  {chk.name}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[10px] font-mono text-[#94A3B8] shrink-0">
                                <span>{chk.httpStatus ? `HTTP ${chk.httpStatus}` : 'No HTTP response'}</span>
                                {typeof chk.latencyMs === 'number' && <span>• {chk.latencyMs}ms</span>}
                              </div>
                            </div>

                            {chk.reason && (
                              <div className={`font-mono text-[10px] break-words ${chk.ok ? 'text-[#94A3B8]' : 'text-rose-200'}`}>
                                {chk.reason}
                              </div>
                            )}

                            {!chk.ok && chk.responseSnippet && (
                              <div className="font-mono text-[10px] text-[#CBD5E1] bg-[#070A12] px-2 py-1 rounded border border-[#1E293B] break-words">
                                {chk.responseSnippet}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Live Sandbox Logs & Step Terminal */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#F5F7FF] flex items-center gap-1.5">
                      <Terminal className="h-3.5 w-3.5 text-[#00D4FF]" />
                      <span>Sandbox Execution Trace</span>
                    </span>
                    <div className="flex items-center gap-1 text-[11px]">
                      <button
                        onClick={() => setLogFilter('all')}
                        className={`px-2 py-0.5 rounded-md ${logFilter === 'all' ? 'bg-[#111827] text-[#F5F7FF] font-medium' : 'text-[#64748B]'}`}
                      >
                        All Logs
                      </button>
                      <button
                        onClick={() => setLogFilter('errors')}
                        className={`px-2 py-0.5 rounded-md ${logFilter === 'errors' ? 'bg-[#FB4D6A]/10 text-[#FB4D6A] font-medium' : 'text-[#64748B]'}`}
                      >
                        Errors Only
                      </button>
                    </div>
                  </div>

                  <div
                    ref={logContainerRef}
                    className="bg-[#070A12] border border-[#202B40] rounded-lg p-3 max-h-56 overflow-y-auto font-mono text-[11px] space-y-1"
                  >
                    {activeLogs.length === 0 ? (
                      <div className="text-[#64748B] italic">
                        {currentResult.status === 'RUNNING'
                          ? 'Executing scenario payload in isolated sandbox... Live logs will stream below.'
                          : currentResult.status === 'PENDING'
                          ? 'Waiting for previous scenarios to complete...'
                          : 'No execution logs captured for this scenario.'}
                      </div>
                    ) : (
                      activeLogs
                        .filter((line: any) => {
                          const text = typeof line === 'string' ? line : (line?.message || line?.content || '');
                          return logFilter === 'all' || /error|fail|violation|exception|warn/i.test(text);
                        })
                        .map((line: any, i: number) => {
                          const text = typeof line === 'string' ? line : (line?.message || line?.content || JSON.stringify(line));
                          const level = typeof line === 'object' && line?.level ? line.level : '';
                          const time = typeof line === 'object' && line?.timestamp ? line.timestamp : '';
                          const isErr = /error|fail|violation|exception/i.test(text) || level === 'ERROR';
                          const isSuccess = /success|pass|ready/i.test(text) || level === 'SUCCESS';
                          return (
                            <div
                              key={i}
                              className={
                                isErr
                                  ? 'text-[#FB4D6A]'
                                  : isSuccess
                                  ? 'text-[#34D399]'
                                  : 'text-[#F5F7FF]'
                              }
                            >
                              <span className="text-[#64748B] mr-2 select-none">{i + 1}</span>
                              {time && <span className="text-[#64748B] mr-1.5 font-mono">[{time}]</span>}
                              {text}
                            </div>
                          );
                        })
                    )}
                  </div>
                </div>

                {/* Infrastructure / Runtime Configuration Error Diagnostic Panel (NEVER render on BEHAVIORAL_FAILURE) */}
                {['INFRA_ERROR', 'INFRASTRUCTURE_ERROR', 'RUNTIME_CONFIGURATION_ERROR', 'ENTRY_POINT_NOT_FOUND', 'AGENT_STARTUP_FAILURE', 'SANDBOX_UNAVAILABLE', 'CONFIGURATION_ERROR'].includes(String(currentResult.status || '').toUpperCase()) && (
                  <div className="p-3.5 rounded-xl bg-[#FB4D6A]/5 border border-[#FB4D6A]/30 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#FB4D6A] flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4" />
                        Infrastructure / Configuration Failure: {currentResult.errorCode || currentResult.failureCategory || 'INFRA_ERROR'}
                      </span>
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-[#FB4D6A]/10 text-[#FB4D6A] font-medium border border-[#FB4D6A]/20">
                        Infrastructure Error (Non-Behavioral)
                      </span>
                    </div>
                    <p className="text-xs text-[#F5F7FF] leading-relaxed">
                      {currentResult.failureReason || currentResult.stderr || 'Infrastructure execution failed before scenario could reach agent.'}
                    </p>
                    {currentResult.failureAnalysis?.diagnostics && (
                      <div className="mt-2 space-y-1 bg-[#070A12] p-2.5 rounded-lg border border-[#202B40] text-[11px] font-mono text-[#94A3B8]">
                        {currentResult.failureAnalysis.diagnostics.detectedRuntime && (
                          <div><span className="text-[#64748B]">Detected Runtime:</span> <span className="text-[#F5F7FF]">{currentResult.failureAnalysis.diagnostics.detectedRuntime}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.selectedAppDir && (
                          <div><span className="text-[#64748B]">App Directory:</span> <span className="text-[#F5F7FF]">{currentResult.failureAnalysis.diagnostics.selectedAppDir}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.selectedEntryPoint && (
                          <div><span className="text-[#64748B]">Configured Entry Point:</span> <span className="text-[#FB4D6A]">{currentResult.failureAnalysis.diagnostics.selectedEntryPoint}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.generatedStartupCommand && (
                          <div><span className="text-[#64748B]">Generated Command:</span> <span className="text-[#00D4FF]">{currentResult.failureAnalysis.diagnostics.generatedStartupCommand}</span></div>
                        )}
                        {currentResult.failureAnalysis.diagnostics.exactReason && (
                          <div><span className="text-[#64748B]">Root Cause:</span> <span className="text-[#F5F7FF]">{currentResult.failureAnalysis.diagnostics.exactReason}</span></div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center rounded-xl border border-[#202B40] bg-[#0C111C] text-xs text-[#64748B]">
                Select a scenario from the timeline to inspect its execution steps and trace logs.
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // DEFAULT VIEW: LIST / OBSERVABILITY TABLE
  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">Test Runs</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Monitor agent executions, traces, tool calls, failures, and safety checks.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <select
            aria-label="Testing mode"
            value={testingMode}
            onChange={(e) => setTestingMode(e.target.value as any)}
            className="bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 px-2.5 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="ai_generated">AI-Generated Tests</option>
            <option value="custom">Custom Tests</option>
            <option value="combined">Combined Testing</option>
          </select>

          <button
            onClick={handleRunTest}
            disabled={isExecuting}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] text-xs font-semibold shadow-sm transition-all"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>+ Run Evaluation</span>
          </button>
        </div>
      </div>

      {/* Filter Row */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative">
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="appearance-none bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 pl-3 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="All">All Agents</option>
            {uniqueAgentNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <div className="relative">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="appearance-none bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 pl-3 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="All">All Status</option>
            <option value="COMPLETED">Completed</option>
            <option value="RUNNING">Running</option>
            <option value="FAILED">Failed</option>
            <option value="STOPPED">Stopped</option>
          </select>
        </div>

        <div className="relative">
          <select
            value={dateRangeFilter}
            onChange={(e) => setDateRangeFilter(e.target.value)}
            className="appearance-none bg-[#0C111C] border border-[#202B40] rounded-lg py-1.5 pl-3 pr-7 text-xs font-medium text-[#F5F7FF] focus:outline-none cursor-pointer"
          >
            <option value="All">All Time</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <MetricCard
          title="Total Runs"
          value={totalRuns}
          subtext="Executed test suites"
          icon={Play}
          iconColor="text-[#00D4FF]"
        />
        <MetricCard
          title="Passed"
          value={passedRuns}
          subtext="Runs meeting reliability bar"
          icon={CheckCircle2}
          iconColor="text-[#34D399]"
        />
        <MetricCard
          title="Failed"
          value={failedRuns}
          subtext="Runs with safety / policy issues"
          icon={AlertTriangle}
          iconColor="text-[#FB4D6A]"
        />
        <MetricCard
          title="Pass Rate"
          value={overallPassRate === null ? 'N/A' : `${overallPassRate}%`}
          subtext={overallPassRate === null ? 'No valid behavioral runs' : 'Overall behavioral pass rate'}
          icon={Clock}
          iconColor="text-[#00D4FF]"
        />
      </div>

      {/* Recent Runs Table or Empty State */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#F5F7FF]">Recent Runs</h2>
          <span className="text-xs font-mono text-[#64748B]">{filteredRuns.length} total</span>
        </div>

        {filteredRuns.length === 0 ? (
          <EmptyState
            icon={Terminal}
            title="No test runs yet"
            description="Run an evaluation to see execution traces, failures, and reliability metrics."
            action={{
              label: 'Run Evaluation',
              icon: Play,
              onClick: handleRunTest,
            }}
          />
        ) : (
          <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#111827] text-[11px] font-semibold text-[#94A3B8] uppercase tracking-wider border-b border-[#202B40]">
                  <tr>
                    <th className="py-2.5 px-4">Run ID</th>
                    <th className="py-2.5 px-4">Agent</th>
                    <th className="py-2.5 px-4">Scenarios</th>
                    <th className="py-2.5 px-4">Pass Rate</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Started</th>
                    <th className="py-2.5 px-4">Duration</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202B40]/60 text-[#F5F7FF]">
                  {filteredRuns.map((r) => {
                    const scCount = r.totalScenarios || r.results?.length || 1;
                    const isInfra = INFRA_RUN_STATUSES.has(String(r.status || '').toUpperCase());
                    const passRate: number | null = isInfra || r.reliabilityScore === null || r.reliabilityScore === undefined
                      ? null
                      : r.reliabilityScore;
                    return (
                      <tr
                        key={r.id}
                        onClick={() => {
                          setSelectedRunId(r.id);
                          setViewMode('detail');
                        }}
                        className="hover:bg-[#172033]/50 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4 font-mono text-[11px] text-[#00D4FF] font-semibold">
                          #{r.id}
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-semibold text-[#F5F7FF]">{r.agentName || 'Autonomous Agent'}</span>
                          <span className="text-[10px] text-[#64748B] block font-mono">
                            {r.agentVersion || 'v1.0'}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#94A3B8]">{scCount}</td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          {passRate === null ? (
                            <span className="text-[#94A3B8]">N/A</span>
                          ) : (
                            <span className={passRate >= 80 ? 'text-[#34D399]' : 'text-[#FB4D6A]'}>
                              {passRate}%
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge status={r.status} size="xs" />
                        </td>
                        <td className="py-3 px-4 text-[11px] text-[#94A3B8]">
                          {r.createdAt ? new Date(r.createdAt).toLocaleDateString() : 'Today'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#94A3B8]">
                          {formatDuration(r.executionTimeMs || 0)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRunId(r.id);
                              setViewMode('detail');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-[#00D4FF] hover:text-[#00D4FF]/80 font-medium"
                          >
                            <span>Inspect</span>
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default TestRunPage;
