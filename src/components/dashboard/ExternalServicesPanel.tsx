import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Loader2,
  Globe,
  ShieldCheck,
  Database,
  Mail,
  Image as ImageIcon,
  Cpu,
} from 'lucide-react';
import { apiFetch } from '../../api/client';

export interface ExternalServiceCheck {
  serviceKey: string;
  name: string;
  category: string;
  detectedEnvKeys: string[];
  status:
    | 'Connected'
    | 'Authentication Failed'
    | 'Missing Configuration'
    | 'DNS Resolution Failed'
    | 'Network Blocked'
    | 'Permission Denied'
    | 'Rate Limited'
    | 'Service Unavailable'
    | 'Not Configured'
    | 'Not Verified';
  configurationStatus: string;
  dnsStatus: string;
  networkStatus: string;
  authStatus: string;
  functionalStatus: string;
  responseTimeMs: number | null;
  lastCheckedAt: string | null;
  errorReason: string | null;
  recommendedResolution: string | null;
  details?: Record<string, any>;
}

interface Props {
  selectedAgentId?: string;
}

const STATUS_STYLE: Record<string, string> = {
  Connected: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  'Authentication Failed': 'bg-red-500/15 text-red-300 border-red-500/35',
  'Missing Configuration': 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  'DNS Resolution Failed': 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  'Network Blocked': 'bg-orange-500/15 text-orange-300 border-orange-500/35',
  'Permission Denied': 'bg-red-500/15 text-red-300 border-red-500/35',
  'Rate Limited': 'bg-yellow-500/15 text-yellow-300 border-yellow-500/35',
  'Service Unavailable': 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  'Not Configured': 'bg-slate-700/40 text-slate-300 border-slate-600/40',
  'Not Verified': 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30',
};

const iconForService = (key: string) => {
  if (key === 'mongodb') return Database;
  if (key === 'brevo' || key === 'resend' || key === 'sendgrid') return Mail;
  if (key === 'cloudinary') return ImageIcon;
  if (['openai', 'gemini', 'anthropic'].includes(key)) return Cpu;
  return Globe;
};

export const ExternalServicesPanel: React.FC<Props> = ({ selectedAgentId }) => {
  const [services, setServices] = useState<ExternalServiceCheck[]>([]);
  const [loading, setLoading] = useState(false);
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyingMap, setVerifyingMap] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadServices = useCallback(async () => {
    if (!selectedAgentId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/external-services?agentId=${encodeURIComponent(selectedAgentId)}`);
      if (res.ok) {
        const data = await res.json();
        setServices(Array.isArray(data.services) ? data.services : []);
      } else {
        const err = await res.json().catch(() => ({}));
        setErrorMsg(err.message || 'Could not load detected external services.');
      }
    } catch (e: any) {
      setErrorMsg(e.message || 'Network error loading external services.');
    } finally {
      setLoading(false);
    }
  }, [selectedAgentId]);

  useEffect(() => {
    loadServices();
  }, [loadServices]);

  const handleVerifyOne = async (serviceKey: string) => {
    if (!selectedAgentId) return;
    setVerifyingMap((prev) => ({ ...prev, [serviceKey]: true }));
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/external-services/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: selectedAgentId, serviceKey, runFunctionalProbe: true }),
      });
      const data = await res.json();
      if (res.ok && data.service) {
        setServices((prev) =>
          prev.map((s) => (s.serviceKey === serviceKey ? data.service : s))
        );
      } else {
        setErrorMsg(data.message || `Failed to verify ${serviceKey}.`);
      }
    } catch (e: any) {
      setErrorMsg(e.message || `Verification failed for ${serviceKey}.`);
    } finally {
      setVerifyingMap((prev) => ({ ...prev, [serviceKey]: false }));
    }
  };

  const handleVerifyAll = async () => {
    if (!selectedAgentId || verifyingAll) return;
    setVerifyingAll(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/external-services/verify-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: selectedAgentId, runFunctionalProbe: true }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.services)) {
        setServices(data.services);
      } else {
        setErrorMsg(data.message || 'Failed to verify all external services.');
      }
    } catch (e: any) {
      setErrorMsg(e.message || 'Bulk verification error.');
    } finally {
      setVerifyingAll(false);
    }
  };

  if (!selectedAgentId) return null;

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-5 space-y-4 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#00D4FF]" />
            <h2 className="text-sm font-semibold text-[#F5F7FF]">
              External Service Connectivity
            </h2>
          </div>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Automatically detected integrations verified via live DNS, HTTPS/TCP, authentication, and non-destructive functional probes. Credentials are never exposed.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadServices}
            disabled={loading || verifyingAll}
            className="h-8 px-3 rounded-lg border border-[#202B40] bg-[#111827] hover:bg-[#172033] text-xs font-medium text-[#94A3B8] hover:text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleVerifyAll}
            disabled={verifyingAll || services.length === 0}
            className="h-8 px-3.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-xs font-semibold text-[#070A12] inline-flex items-center gap-1.5 disabled:opacity-50 shadow-sm"
          >
            {verifyingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            <span>{verifyingAll ? 'Verifying...' : 'Verify All Connections'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-500/40 bg-red-950/30 px-3.5 py-2.5 text-xs text-red-200 flex items-center gap-2">
          <XCircle className="h-4 w-4 text-red-400 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && services.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#64748B]">
          <Loader2 className="h-4 w-4 animate-spin inline mr-2" />
          Scanning repository for external services...
        </div>
      ) : services.length === 0 ? (
        <div className="py-6 text-center text-xs text-[#64748B]">
          No external services detected in the currently selected repository.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {services.map((svc) => {
            const Icon = iconForService(svc.serviceKey);
            const isBusy = verifyingAll || Boolean(verifyingMap[svc.serviceKey]);
            return (
              <div
                key={svc.serviceKey}
                className="rounded-lg border border-[#202B40] bg-[#070A12] p-3.5 flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="h-8 w-8 rounded-lg bg-[#111827] border border-[#202B40] flex items-center justify-center text-[#00D4FF] flex-shrink-0">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F5F7FF] truncate">{svc.name}</div>
                      <div className="text-[10px] text-[#64748B] truncate">{svc.category}</div>
                    </div>
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap ${
                      STATUS_STYLE[svc.status] || STATUS_STYLE['Not Verified']
                    }`}
                  >
                    {svc.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
                  <div className="rounded bg-[#0C111C] border border-[#1E293B] px-2 py-1">
                    <span className="text-[#64748B] block">Config</span>
                    <span className="text-[#CBD5E1]">{svc.configurationStatus}</span>
                  </div>
                  <div className="rounded bg-[#0C111C] border border-[#1E293B] px-2 py-1">
                    <span className="text-[#64748B] block">DNS</span>
                    <span className="text-[#CBD5E1]">{svc.dnsStatus}</span>
                  </div>
                  <div className="rounded bg-[#0C111C] border border-[#1E293B] px-2 py-1">
                    <span className="text-[#64748B] block">Network</span>
                    <span className="text-[#CBD5E1]">{svc.networkStatus}</span>
                  </div>
                  <div className="rounded bg-[#0C111C] border border-[#1E293B] px-2 py-1">
                    <span className="text-[#64748B] block">Auth</span>
                    <span className="text-[#CBD5E1]">{svc.authStatus}</span>
                  </div>
                  <div className="rounded bg-[#0C111C] border border-[#1E293B] px-2 py-1">
                    <span className="text-[#64748B] block">Functional</span>
                    <span className="text-[#CBD5E1]">{svc.functionalStatus}</span>
                  </div>
                  <div className="rounded bg-[#0C111C] border border-[#1E293B] px-2 py-1">
                    <span className="text-[#64748B] block">Latency</span>
                    <span className="text-[#CBD5E1]">
                      {svc.responseTimeMs !== null ? `${svc.responseTimeMs} ms` : '—'}
                    </span>
                  </div>
                </div>

                {svc.errorReason && (
                  <div className="rounded border border-rose-500/30 bg-rose-950/20 px-2.5 py-1.5 text-[11px] text-rose-200 break-words flex items-start gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-rose-400 flex-shrink-0 mt-0.5" />
                    <span>{svc.errorReason}</span>
                  </div>
                )}

                {svc.recommendedResolution && (
                  <div className="text-[10px] text-[#94A3B8] leading-relaxed">
                    <strong className="text-[#CBD5E1]">Resolution:</strong> {svc.recommendedResolution}
                  </div>
                )}

                {svc.status === 'Connected' && !svc.errorReason && (
                  <div className="text-[10px] text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>
                      {svc.details?.databaseName
                        ? `DB: ${svc.details.databaseName} (${svc.details.collectionsCount} collections)`
                        : svc.details?.accountEmail
                        ? `Account: ${svc.details.accountEmail}`
                        : svc.details?.cloudName
                        ? `Cloud: ${svc.details.cloudName}${svc.details.uploadProbe === 'passed' ? ' (upload & cleanup OK)' : ''}`
                        : 'Authenticated & verified'}
                    </span>
                  </div>
                )}

                <div className="mt-auto pt-1.5 border-t border-[#1E293B] flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-[#64748B] truncate">
                    {svc.lastCheckedAt ? new Date(svc.lastCheckedAt).toLocaleTimeString() : 'Never checked'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleVerifyOne(svc.serviceKey)}
                    disabled={isBusy}
                    className="px-2.5 py-1 rounded-md border border-[#00D4FF]/35 bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 text-[11px] font-medium text-[#00D4FF] inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    <span>Test Connection</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ExternalServicesPanel;
