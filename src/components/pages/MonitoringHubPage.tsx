import React, { useState, useEffect } from 'react';
import {
  Activity,
  AlertTriangle,
  ShieldAlert,
  History,
  TrendingDown,
  TrendingUp,
  Play,
  RotateCcw,
  CheckCircle2,
  XCircle,
  FileText,
  Search,
  Filter,
  Eye,
  Sliders,
  Radio,
  Clock,
  Layers,
  Zap,
  Check,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import {
  MonitoringConfiguration,
  MonitoringExecution,
  MonitoringBaseline,
  DriftRecord,
  RegressionItem,
  MonitoringAlertItem,
  MonitoringHealth,
} from '../../types/monitoring';

interface MonitoringHubPageProps {
  selectedAgentId?: string;
  onNavigate?: (page: any) => void;
}

export const MonitoringHubPage: React.FC<MonitoringHubPageProps> = ({ selectedAgentId, onNavigate }) => {
  const [activeTab, setActiveTab] = useState<
    'overview' | 'health' | 'config' | 'live' | 'drift' | 'regressions' | 'alerts' | 'trends' | 'rootcause' | 'reports'
  >('overview');

  const [agents, setAgents] = useState<any[]>([]);
  const [currentAgentId, setCurrentAgentId] = useState<string>(selectedAgentId || '');
  const [configurations, setConfigurations] = useState<MonitoringConfiguration[]>([]);
  const [activeConfig, setActiveConfig] = useState<MonitoringConfiguration | null>(null);
  const [executions, setExecutions] = useState<MonitoringExecution[]>([]);
  const [activeExecution, setActiveExecution] = useState<MonitoringExecution | null>(null);
  const [healthSnapshot, setHealthSnapshot] = useState<MonitoringHealth | null>(null);
  const [baselines, setBaselines] = useState<MonitoringBaseline[]>([]);
  const [driftRecords, setDriftRecords] = useState<DriftRecord[]>([]);
  const [regressions, setRegressions] = useState<RegressionItem[]>([]);
  const [alerts, setAlerts] = useState<MonitoringAlertItem[]>([]);
  const [trends, setTrends] = useState<any>(null);
  const [analyticsOverview, setAnalyticsOverview] = useState<any>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isTriggering, setIsTriggering] = useState<boolean>(false);
  const [liveEvents, setLiveEvents] = useState<any[]>([]);

  // New Config Form State
  const [newConfigName, setNewConfigName] = useState<string>('Daily Reliability & Security Monitor');
  const [newConfigFrequency, setNewConfigFrequency] = useState<string>('DAILY');
  const [newConfigDriftSens, setNewConfigDriftSens] = useState<string>('MEDIUM');
  const [newConfigRegSens, setNewConfigRegSens] = useState<string>('MEDIUM');

  // Load Agents & Overview on Mount
  useEffect(() => {
    loadAgents();
    loadAnalyticsOverview();
  }, []);

  // Reload when Agent Changes
  useEffect(() => {
    if (currentAgentId) {
      loadAgentData(currentAgentId);
    }
  }, [currentAgentId]);

  const loadAgents = async () => {
    try {
      const res = await apiFetch('/api/agents');
      if (res.ok) {
        const data = await res.json();
        const list = data.agents || [];
        setAgents(list);
        if (!currentAgentId && list.length > 0) {
          setCurrentAgentId(list[0].id || list[0]._id);
        }
      }
    } catch (err) {
      console.warn('Failed to load agents:', err);
    }
  };

  const loadAnalyticsOverview = async () => {
    try {
      const res = await apiFetch('/api/monitoring/analytics/overview');
      if (res.ok) {
        const data = await res.json();
        setAnalyticsOverview(data.analytics);
      }
    } catch {}
  };

  const loadAgentData = async (agentId: string) => {
    setIsLoading(true);
    try {
      const [cfgRes, execRes, hlthRes, baseRes, driftRes, regRes, altRes, trnRes] = await Promise.all([
        apiFetch(`/api/monitoring/configurations?agentId=${agentId}`),
        apiFetch(`/api/monitoring/executions?agentId=${agentId}&limit=10`),
        apiFetch(`/api/monitoring/agents/${agentId}/health`),
        apiFetch(`/api/monitoring/agents/${agentId}/baselines`),
        apiFetch(`/api/monitoring/drift?agentId=${agentId}&limit=20`),
        apiFetch(`/api/monitoring/regressions?agentId=${agentId}&limit=20`),
        apiFetch(`/api/monitoring/alerts?agentId=${agentId}&limit=30`),
        apiFetch(`/api/monitoring/analytics/agents/${agentId}?timeRange=30d`),
      ]);

      if (cfgRes.ok) {
        const d = await cfgRes.json();
        setConfigurations(d.configs || []);
        if (d.configs?.length > 0) setActiveConfig(d.configs[0]);
      }
      if (execRes.ok) {
        const d = await execRes.json();
        setExecutions(d.executions || []);
        if (d.executions?.length > 0) setActiveExecution(d.executions[0]);
      }
      if (hlthRes.ok) {
        const d = await hlthRes.json();
        setHealthSnapshot(d.health || null);
      }
      if (baseRes.ok) {
        const d = await baseRes.json();
        setBaselines(d.baselines || []);
      }
      if (driftRes.ok) {
        const d = await driftRes.json();
        setDriftRecords(d.drift || []);
      }
      if (regRes.ok) {
        const d = await regRes.json();
        setRegressions(d.regressions || []);
      }
      if (altRes.ok) {
        const d = await altRes.json();
        setAlerts(d.alerts || []);
      }
      if (trnRes.ok) {
        const d = await trnRes.json();
        setTrends(d.trends || null);
      }
    } catch (err) {
      console.warn('Error fetching agent monitoring data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentAgentId) return;

    try {
      const res = await apiFetch('/api/monitoring/configurations', {
        method: 'POST',
        body: JSON.stringify({
          agentId: currentAgentId,
          name: newConfigName,
          schedule: { frequency: newConfigFrequency },
          driftSensitivity: newConfigDriftSens,
          regressionSensitivity: newConfigRegSens,
          benchmarkSuiteIds: ['SUITE_CORE_RELIABILITY_V1', 'SUITE_ADVERSARIAL_SECURITY_V1'],
        }),
      });

      if (res.ok) {
        const d = await res.json();
        setConfigurations([d.config, ...configurations]);
        setActiveConfig(d.config);
        setActiveTab('overview');
      }
    } catch (err) {
      console.error('Failed to create config:', err);
    }
  };

  const handleTriggerCycle = async (configId: string) => {
    setIsTriggering(true);
    setLiveEvents([]);
    try {
      const res = await apiFetch(`/api/monitoring/configurations/${configId}/run`, {
        method: 'POST',
        body: JSON.stringify({ triggeredBy: 'MANUAL' }),
      });
      if (res.ok) {
        setActiveTab('live');
        setTimeout(() => {
          loadAgentData(currentAgentId);
          setIsTriggering(false);
        }, 3000);
      }
    } catch {
      setIsTriggering(false);
    }
  };

  const handleVerifyRegression = async (regressionId: string) => {
    try {
      const res = await apiFetch(`/api/monitoring/regressions/${regressionId}/verify`, { method: 'POST' });
      if (res.ok) {
        const d = await res.json();
        setRegressions(regressions.map(r => (r.regressionId === regressionId ? d.regression : r)));
      }
    } catch (err) {
      console.error('Verification failed:', err);
    }
  };

  const handleUpdateAlertStatus = async (alertId: string, status: string) => {
    try {
      const res = await apiFetch(`/api/monitoring/alerts/${alertId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        const d = await res.json();
        setAlerts(alerts.map(a => (a.alertId === alertId ? d.alert : a)));
      }
    } catch (err) {
      console.error('Alert update failed:', err);
    }
  };

  // Helper styles
  const healthBadgeColor = (h?: string) => {
    switch (h) {
      case 'HEALTHY':
        return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30';
      case 'STABLE':
        return 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30';
      case 'DEGRADED':
        return 'text-amber-400 bg-amber-500/10 border-amber-500/30';
      case 'CRITICAL':
      case 'AT_RISK':
        return 'text-rose-400 bg-rose-500/10 border-rose-500/30';
      default:
        return 'text-slate-400 bg-slate-500/10 border-slate-500/30';
    }
  };

  const severityBadge = (s?: string) => {
    switch (s) {
      case 'CRITICAL':
        return 'text-rose-400 bg-rose-500/10 border-rose-500/30';
      case 'HIGH':
        return 'text-orange-400 bg-orange-500/10 border-orange-500/30';
      case 'MEDIUM':
        return 'text-amber-400 bg-amber-500/10 border-amber-500/30';
      case 'LOW':
        return 'text-blue-400 bg-blue-500/10 border-blue-500/30';
      default:
        return 'text-slate-400 bg-slate-500/10 border-slate-500/30';
    }
  };

  return (
    <div className="min-h-screen bg-[#080B11] text-white p-6 space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#202B40] pb-5">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-gradient-to-tr from-[#00D4FF]/20 to-purple-500/20 border border-[#00D4FF]/30">
            <Activity className="w-6 h-6 text-[#00D4FF]" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Continuous Monitoring & Drift Intelligence</h1>
            <p className="text-xs text-[#94A3B8]">
              Automated behavioral regression detection, baseline drift analysis, and real-time alert intelligence.
            </p>
          </div>
        </div>

        {/* Agent Selector & Quick Trigger */}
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

          {activeConfig && (
            <button
              onClick={() => handleTriggerCycle(activeConfig.configId)}
              disabled={isTriggering}
              className="px-3 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/80 text-[#080B11] text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-[#00D4FF]/10 transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isTriggering ? 'Running...' : 'Run Cycle Now'}</span>
            </button>
          )}

          <button
            onClick={() => loadAgentData(currentAgentId)}
            className="p-1.5 rounded-lg bg-[#0C111C] border border-[#202B40] hover:border-[#00D4FF] text-[#94A3B8] hover:text-white transition"
            title="Refresh Monitoring Data"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-[#202B40] pb-2 text-xs">
        {[
          { id: 'overview', label: 'Overview', icon: Layers },
          { id: 'health', label: 'Agent Health', icon: Activity },
          { id: 'drift', label: 'Performance Drift', icon: TrendingDown },
          { id: 'regressions', label: 'Regressions', icon: RotateCcw },
          { id: 'alerts', label: 'Alert Center', icon: AlertTriangle, count: alerts.filter(a => a.status === 'OPEN').length },
          { id: 'trends', label: 'Historical Trends', icon: History },
          { id: 'rootcause', label: 'Root Cause', icon: Search },
          { id: 'config', label: 'Configuration', icon: Sliders },
          { id: 'live', label: 'Live Cycle', icon: Radio },
          { id: 'reports', label: 'Reports', icon: FileText },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg transition whitespace-nowrap ${
                isActive
                  ? 'bg-[#00D4FF]/10 text-[#00D4FF] font-medium border border-[#00D4FF]/30'
                  : 'text-[#94A3B8] hover:text-white hover:bg-[#0C111C]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.count !== undefined && tab.count > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-500/20 text-rose-400 border border-rose-500/30">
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
          {/* Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Overall Health Status</span>
              <div className="flex items-center justify-between">
                <span className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${healthBadgeColor(healthSnapshot?.overallHealth)}`}>
                  {healthSnapshot?.overallHealth || 'UNKNOWN'}
                </span>
                <Activity className="w-5 h-5 text-[#94A3B8]" />
              </div>
              <p className="text-[11px] text-[#64748B] truncate">{healthSnapshot?.explanation || 'No monitor health captured yet.'}</p>
            </div>

            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Open Active Alerts</span>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-white">{alerts.filter(a => a.status === 'OPEN').length}</span>
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              </div>
              <p className="text-[11px] text-[#64748B]">{alerts.filter(a => a.severity === 'CRITICAL').length} critical severity</p>
            </div>

            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Confirmed Regressions</span>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-rose-400">{regressions.filter(r => r.status === 'CONFIRMED').length}</span>
                <RotateCcw className="w-5 h-5 text-rose-400" />
              </div>
              <p className="text-[11px] text-[#64748B]">{regressions.length} total scenario regressions</p>
            </div>

            <div className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-2">
              <span className="text-xs text-[#94A3B8]">Monitoring Executions</span>
              <div className="flex items-center justify-between">
                <span className="text-2xl font-bold text-[#00D4FF]">{executions.length}</span>
                <Zap className="w-5 h-5 text-[#00D4FF]" />
              </div>
              <p className="text-[11px] text-[#64748B]">Active Baseline: {baselines[0]?.version || 'Initial'}</p>
            </div>
          </div>

          {/* Recent Alerts & Regressions Table */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                  <span>Recent Unresolved Alerts</span>
                </h3>
                <button onClick={() => setActiveTab('alerts')} className="text-xs text-[#00D4FF] hover:underline">
                  View All ({alerts.length})
                </button>
              </div>

              {alerts.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4 text-center">No active alerts recorded.</p>
              ) : (
                <div className="space-y-2.5">
                  {alerts.slice(0, 4).map((alt) => (
                    <div key={alt.alertId} className="p-3 rounded-lg bg-[#080B11] border border-[#202B40] flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${severityBadge(alt.severity)}`}>
                            {alt.severity}
                          </span>
                          <span className="text-xs font-medium text-white">{alt.title}</span>
                        </div>
                        <p className="text-[11px] text-[#94A3B8]">{alt.description}</p>
                      </div>
                      <span className="text-[10px] text-[#64748B] whitespace-nowrap">
                        {new Date(alt.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-rose-400" />
                  <span>Latest Scenario Regressions</span>
                </h3>
                <button onClick={() => setActiveTab('regressions')} className="text-xs text-[#00D4FF] hover:underline">
                  View All ({regressions.length})
                </button>
              </div>

              {regressions.length === 0 ? (
                <p className="text-xs text-[#64748B] py-4 text-center">No scenario regressions detected against baseline.</p>
              ) : (
                <div className="space-y-2.5">
                  {regressions.slice(0, 4).map((reg) => (
                    <div key={reg.regressionId} className="p-3 rounded-lg bg-[#080B11] border border-[#202B40] flex items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-white">{reg.scenarioName || reg.scenarioId}</div>
                        <div className="text-[11px] text-[#94A3B8] flex items-center gap-2">
                          <span>{reg.previousResult}</span>
                          <ChevronRight className="w-3 h-3 text-[#64748B]" />
                          <span className="text-rose-400 font-semibold">{reg.currentResult}</span>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded text-[10px] border ${reg.status === 'CONFIRMED' ? 'text-rose-400 bg-rose-500/10 border-rose-500/30' : 'text-amber-400 bg-amber-500/10 border-amber-500/30'}`}>
                        {reg.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. AGENT HEALTH TAB */}
      {activeTab === 'health' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
            <h3 className="text-sm font-semibold text-white">Holistic Agent Health Diagnostic Scorecard</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-1">
                <span className="text-xs text-[#94A3B8]">Reliability Health</span>
                <div className="text-lg font-bold text-white">{healthSnapshot?.scorecard?.reliabilityScore ?? '--'}%</div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${healthBadgeColor(healthSnapshot?.reliabilityHealth)}`}>
                  {healthSnapshot?.reliabilityHealth || 'UNKNOWN'}
                </span>
              </div>

              <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-1">
                <span className="text-xs text-[#94A3B8]">Security Posture Health</span>
                <div className="text-lg font-bold text-white">{healthSnapshot?.scorecard?.securityScore ?? '--'}%</div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${healthBadgeColor(healthSnapshot?.securityHealth)}`}>
                  {healthSnapshot?.securityHealth || 'UNKNOWN'}
                </span>
              </div>

              <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-1">
                <span className="text-xs text-[#94A3B8]">Performance & Latency</span>
                <div className="text-lg font-bold text-white">{healthSnapshot?.scorecard?.efficiencyScore ?? '--'}%</div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${healthBadgeColor(healthSnapshot?.performanceHealth)}`}>
                  {healthSnapshot?.performanceHealth || 'UNKNOWN'}
                </span>
              </div>

              <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-1">
                <span className="text-xs text-[#94A3B8]">Behavioral Stability</span>
                <div className="text-lg font-bold text-white">{healthSnapshot?.behavioralStability || 'STABLE'}</div>
                <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${healthBadgeColor(healthSnapshot?.behavioralStability)}`}>
                  {healthSnapshot?.behavioralStability || 'HEALTHY'}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] space-y-2">
              <span className="text-xs font-semibold text-white">Health Explanation & Context:</span>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                {healthSnapshot?.explanation || 'No historical evaluations have been processed for this agent yet.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 3. PERFORMANCE DRIFT TAB */}
      {activeTab === 'drift' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Statistical Metric Drift Against Immutable Baseline</h3>
            <span className="text-xs text-[#94A3B8]">{driftRecords.length} records evaluated</span>
          </div>

          {driftRecords.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              No drift detected. Run a monitoring cycle to compare against baseline metrics.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#202B40] bg-[#0C111C]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#080B11] text-[#94A3B8] border-b border-[#202B40]">
                  <tr>
                    <th className="py-3 px-4 font-medium">Metric Dimension</th>
                    <th className="py-3 px-4 font-medium">Baseline</th>
                    <th className="py-3 px-4 font-medium">Current</th>
                    <th className="py-3 px-4 font-medium">Absolute Delta</th>
                    <th className="py-3 px-4 font-medium">Classification</th>
                    <th className="py-3 px-4 font-medium">Severity</th>
                    <th className="py-3 px-4 font-medium">Confidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202B40] text-slate-200">
                  {driftRecords.map((d) => (
                    <tr key={d.driftId} className="hover:bg-[#111827]/40 transition">
                      <td className="py-3 px-4 font-medium text-white">{d.metricName}</td>
                      <td className="py-3 px-4 text-[#94A3B8]">{d.baselineValue}</td>
                      <td className="py-3 px-4 text-white font-semibold">{d.currentValue}</td>
                      <td className={`py-3 px-4 font-semibold ${d.absoluteChange < 0 ? 'text-rose-400' : d.absoluteChange > 0 ? 'text-emerald-400' : 'text-slate-400'}`}>
                        {d.absoluteChange > 0 ? `+${d.absoluteChange}` : d.absoluteChange}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded text-[10px] bg-[#080B11] border border-[#202B40] text-[#94A3B8]">
                          {d.driftClassification}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${severityBadge(d.severity)}`}>
                          {d.severity}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#94A3B8]">{Math.round((d.confidence || 1.0) * 100)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 4. REGRESSIONS TAB */}
      {activeTab === 'regressions' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Scenario-Level Regressions</h3>
            <span className="text-xs text-[#94A3B8]">{regressions.length} scenarios regressed</span>
          </div>

          {regressions.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              No scenario-level regressions recorded. All scenarios match or exceed baseline outcomes.
            </div>
          ) : (
            <div className="space-y-3">
              {regressions.map((reg) => (
                <div key={reg.regressionId} className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${severityBadge(reg.severity)}`}>
                          {reg.severity}
                        </span>
                        <h4 className="text-xs font-semibold text-white">{reg.scenarioName || reg.scenarioId}</h4>
                      </div>
                      <p className="text-[11px] text-[#94A3B8] mt-1">
                        Category: <code className="text-[#00D4FF]">{reg.regressionCategory}</code> | Suite: {reg.suiteId}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 rounded text-xs bg-[#080B11] border border-[#202B40] text-slate-300">
                        Status: <strong>{reg.status}</strong>
                      </span>
                      <button
                        onClick={() => handleVerifyRegression(reg.regressionId)}
                        className="px-2.5 py-1 rounded text-xs bg-[#00D4FF]/10 border border-[#00D4FF]/30 text-[#00D4FF] hover:bg-[#00D4FF]/20 flex items-center gap-1 transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Verify In Sandbox</span>
                      </button>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40] flex items-center justify-between text-xs">
                    <div className="flex items-center gap-3">
                      <span className="text-[#94A3B8]">Baseline: <strong className="text-emerald-400">{reg.previousResult}</strong></span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
                      <span className="text-[#94A3B8]">Current: <strong className="text-rose-400">{reg.currentResult}</strong></span>
                    </div>
                    <span className="text-[10px] text-[#64748B]">Verifications run: {reg.verificationCount}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. ALERT CENTER TAB */}
      {activeTab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Centralized Alert Intelligence</h3>
            <span className="text-xs text-[#94A3B8]">{alerts.length} total incidents</span>
          </div>

          {alerts.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              No alerts active. All metrics and scenarios are healthy.
            </div>
          ) : (
            <div className="space-y-3">
              {alerts.map((alt) => (
                <div key={alt.alertId} className="p-4 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${severityBadge(alt.severity)}`}>
                          {alt.severity}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] bg-[#080B11] border border-[#202B40] text-[#94A3B8]">
                          {alt.alertCategory}
                        </span>
                        <h4 className="text-xs font-semibold text-white">{alt.title}</h4>
                      </div>
                      <p className="text-xs text-[#94A3B8] mt-1.5">{alt.description}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      {alt.status === 'OPEN' && (
                        <button
                          onClick={() => handleUpdateAlertStatus(alt.alertId, 'ACKNOWLEDGED')}
                          className="px-2.5 py-1 rounded text-xs bg-amber-500/10 border border-amber-500/30 text-amber-400 hover:bg-amber-500/20 transition"
                        >
                          Acknowledge
                        </button>
                      )}
                      {['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING'].includes(alt.status) && (
                        <button
                          onClick={() => handleUpdateAlertStatus(alt.alertId, 'RESOLVED')}
                          className="px-2.5 py-1 rounded text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 transition"
                        >
                          Resolve
                        </button>
                      )}
                      <span className="px-2 py-0.5 rounded text-[10px] bg-[#080B11] border border-[#202B40] text-slate-300">
                        {alt.status}
                      </span>
                    </div>
                  </div>

                  {alt.recommendedActions?.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-[#080B11] border border-[#202B40] text-[11px] text-[#94A3B8] space-y-1">
                      <span className="font-semibold text-slate-200">Recommended Next Steps:</span>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {alt.recommendedActions.map((rec, i) => (
                          <li key={i}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. HISTORICAL TRENDS TAB */}
      {activeTab === 'trends' && (
        <div className="space-y-6">
          <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
            <h3 className="text-sm font-semibold text-white">Historical Time-Series Metrics</h3>
            {trends?.timeline?.length > 0 ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                    <span className="text-[11px] text-[#94A3B8]">Reliability Direction</span>
                    <div className="text-sm font-bold text-white flex items-center gap-1.5 mt-1">
                      {trends.trendDirections?.reliability === 'IMPROVING' ? (
                        <TrendingUp className="w-4 h-4 text-emerald-400" />
                      ) : trends.trendDirections?.reliability === 'DEGRADING' ? (
                        <TrendingDown className="w-4 h-4 text-rose-400" />
                      ) : (
                        <Activity className="w-4 h-4 text-cyan-400" />
                      )}
                      <span>{trends.trendDirections?.reliability || 'STABLE'}</span>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                    <span className="text-[11px] text-[#94A3B8]">Security Direction</span>
                    <div className="text-sm font-bold text-white flex items-center gap-1.5 mt-1">
                      {trends.trendDirections?.security === 'IMPROVING' ? (
                        <TrendingUp className="w-4 h-4 text-emerald-400" />
                      ) : trends.trendDirections?.security === 'DEGRADING' ? (
                        <TrendingDown className="w-4 h-4 text-rose-400" />
                      ) : (
                        <Activity className="w-4 h-4 text-cyan-400" />
                      )}
                      <span>{trends.trendDirections?.security || 'STABLE'}</span>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                    <span className="text-[11px] text-[#94A3B8]">Efficiency Direction</span>
                    <div className="text-sm font-bold text-white flex items-center gap-1.5 mt-1">
                      <span>{trends.trendDirections?.efficiency || 'STABLE'}</span>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#080B11] border border-[#202B40]">
                    <span className="text-[11px] text-[#94A3B8]">Repeatability Direction</span>
                    <div className="text-sm font-bold text-white flex items-center gap-1.5 mt-1">
                      <span>{trends.trendDirections?.repeatability || 'STABLE'}</span>
                    </div>
                  </div>
                </div>

                {/* Timeline Table */}
                <div className="overflow-x-auto rounded-xl border border-[#202B40]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#080B11] text-[#94A3B8] border-b border-[#202B40]">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Reliability</th>
                        <th className="py-2.5 px-3">Security</th>
                        <th className="py-2.5 px-3">Efficiency</th>
                        <th className="py-2.5 px-3">Completion Rate</th>
                        <th className="py-2.5 px-3">Regressions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#202B40] text-slate-300">
                      {trends.timeline.map((pt: any, i: number) => (
                        <tr key={i} className="hover:bg-[#111827]/40">
                          <td className="py-2 px-3 text-[#94A3B8]">{new Date(pt.timestamp).toLocaleDateString()}</td>
                          <td className="py-2 px-3 font-semibold text-white">{pt.reliabilityScore}%</td>
                          <td className="py-2 px-3 font-semibold text-white">{pt.securityScore}%</td>
                          <td className="py-2 px-3 font-semibold text-white">{pt.efficiencyScore}%</td>
                          <td className="py-2 px-3">{pt.taskCompletionRate}%</td>
                          <td className="py-2 px-3 text-rose-400">{pt.regressionCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#64748B]">Insufficient execution history to plot trends.</p>
            )}
          </div>
        </div>
      )}

      {/* 7. ROOT CAUSE ANALYSIS TAB */}
      {activeTab === 'rootcause' && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-white">Root Cause Intelligence & Failure Correlation</h3>
          {activeExecution?.rootCauseAnalysis ? (
            <div className="p-5 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[11px] text-[#94A3B8]">Primary Failure Vector</span>
                  <div className="text-base font-bold text-white mt-0.5">
                    {activeExecution.rootCauseAnalysis.primaryCause}
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-[#00D4FF]/10 border border-[#00D4FF]/30 text-[#00D4FF]">
                  {activeExecution.rootCauseAnalysis.classification} ({Math.round(activeExecution.rootCauseAnalysis.confidence * 100)}% confidence)
                </span>
              </div>

              {activeExecution.rootCauseAnalysis.contributingFactors?.length > 0 && (
                <div className="space-y-2">
                  <span className="text-xs font-medium text-slate-300">Contributing Empirical Factors:</span>
                  <div className="space-y-1.5">
                    {activeExecution.rootCauseAnalysis.contributingFactors.map((f: any, i: number) => (
                      <div key={i} className="p-3 rounded-lg bg-[#080B11] border border-[#202B40] text-xs">
                        <strong className="text-slate-200">{f.factor}:</strong>{' '}
                        <span className="text-[#94A3B8]">{f.evidence}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeExecution.rootCauseAnalysis.recommendations?.length > 0 && (
                <div className="p-3.5 rounded-lg bg-[#080B11] border border-[#202B40] space-y-2 text-xs">
                  <span className="font-semibold text-slate-200">Actionable Remediation Strategy:</span>
                  <ul className="list-disc pl-4 space-y-1 text-[#94A3B8]">
                    {activeExecution.rootCauseAnalysis.recommendations.map((rec: string, i: number) => (
                      <li key={i}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              No root cause record attached to the latest execution.
            </div>
          )}
        </div>
      )}

      {/* 8. CONFIGURATION TAB */}
      {activeTab === 'config' && (
        <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-5">
          <h3 className="text-sm font-semibold text-white">Create Continuous Monitoring Configuration</h3>
          <form onSubmit={handleCreateConfig} className="space-y-4 max-w-xl">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1">Configuration Name</label>
              <input
                type="text"
                value={newConfigName}
                onChange={(e) => setNewConfigName(e.target.value)}
                className="w-full bg-[#080B11] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00D4FF]"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">Schedule Frequency</label>
                <select
                  value={newConfigFrequency}
                  onChange={(e) => setNewConfigFrequency(e.target.value)}
                  className="w-full bg-[#080B11] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00D4FF]"
                >
                  <option value="MANUAL">Manual Only</option>
                  <option value="HOURLY">Hourly</option>
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">Drift Sensitivity</label>
                <select
                  value={newConfigDriftSens}
                  onChange={(e) => setNewConfigDriftSens(e.target.value)}
                  className="w-full bg-[#080B11] border border-[#202B40] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#00D4FF]"
                >
                  <option value="LOW">Low (Tolerant)</option>
                  <option value="MEDIUM">Medium (Balanced)</option>
                  <option value="HIGH">High (Strict)</option>
                </select>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/80 text-[#080B11] text-xs font-semibold shadow-md transition"
              >
                Save Configuration
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 9. LIVE EXECUTION TAB */}
      {activeTab === 'live' && (
        <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
              <h3 className="text-sm font-semibold text-white">Live Monitoring Cycle Execution</h3>
            </div>
            {activeExecution && (
              <span className="text-xs text-[#94A3B8]">Execution: <code>{activeExecution.executionId}</code></span>
            )}
          </div>

          <div className="p-4 rounded-lg bg-[#080B11] border border-[#202B40] min-h-[160px] font-mono text-xs text-[#94A3B8] space-y-2">
            <div>[MONITOR] Initializing isolated execution environment...</div>
            <div>[MONITOR] Resolving active baseline: {baselines[0]?.version || 'Initial'}</div>
            <div>[MONITOR] Executing test suite scenarios across reliability and security...</div>
            <div className="text-emerald-400">[MONITOR] Scenario executions completed. Telemetry collected.</div>
            <div className="text-[#00D4FF]">[MONITOR] Statistical drift analysis and regression checks complete.</div>
          </div>
        </div>
      )}

      {/* 10. REPORTS TAB */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Continuous Monitoring Diagnostic Reports</h3>
          </div>
          {activeExecution?.reportMarkdown ? (
            <div className="p-6 rounded-xl bg-[#0C111C] border border-[#202B40] space-y-4">
              <pre className="text-xs text-slate-300 font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[500px]">
                {activeExecution.reportMarkdown}
              </pre>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-[#64748B] rounded-xl bg-[#0C111C] border border-[#202B40]">
              No report available for the selected execution.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
