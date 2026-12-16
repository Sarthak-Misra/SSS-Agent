import React, { useEffect, useState, useCallback } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  GitMerge,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../../api/client';

interface DuplicateAgentItem {
  id: string;
  name: string;
  fullName: string;
  repoUrl: string;
  branch: string;
  userId: string | null;
  isCurrentUser: boolean;
  domain: string;
  status: string;
  commitHash: string;
  endpointsCount: number;
  envKeysCount: number;
  hasMongoUri: boolean;
  hasBrevoKey: boolean;
  hasCloudinary: boolean;
  counts: {
    scenarios: number;
    failed: number;
    custom: number;
    runs: number;
    auditLogs: number;
  };
  createdAt?: string;
  updatedAt?: string;
}

interface DuplicateGroup {
  groupKey: string;
  repoUrl: string;
  branch: string;
  totalRecords: number;
  distinctUsers: number;
  scope: 'same_user_duplicate' | 'cross_account_repo_match';
  hasCurrentUser: boolean;
  recommendedPrimaryId: string | null;
  agents: DuplicateAgentItem[];
}

interface DuplicateAgentsPanelProps {
  onChanged?: () => void;
}

export const DuplicateAgentsPanel: React.FC<DuplicateAgentsPanelProps> = ({ onChanged }) => {
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDuplicates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/agents/duplicates');
      if (!res.ok) return;
      const data = await res.json();
      setGroups(Array.isArray(data.groups) ? data.groups : []);
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDuplicates();
  }, [loadDuplicates]);

  const handleMergeGroup = async (group: DuplicateGroup) => {
    const primaryId = group.recommendedPrimaryId || group.agents[0]?.id;
    if (!primaryId) return;
    const sources = group.agents.filter(a => a.id !== primaryId);
    if (sources.length === 0) return;

    const totalMoves = sources.reduce(
      (acc, s) =>
        acc +
        s.counts.scenarios +
        s.counts.failed +
        s.counts.custom +
        s.counts.runs +
        s.counts.auditLogs,
      0
    );

    const confirmed = window.confirm(
      `Merge ${sources.length} duplicate agent record(s) for ${group.repoUrl} (${group.branch}) into primary agent ${primaryId}?\n\n` +
        `• Missing environment variables from duplicates will be copied to the primary agent.\n` +
        `• ${totalMoves} linked record(s) (scenarios, failed tests, custom tests, runs, audit logs) will be re-associated.\n` +
        `• Duplicate records will be ARCHIVED (not deleted) so no history or audit data is lost.`
    );
    if (!confirmed) return;

    setBusyKey(`merge:${group.groupKey}`);
    setMessage(null);
    setError(null);
    try {
      const res = await apiFetch(`/api/agents/${primaryId}/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceAgentIds: sources.map(s => s.id),
          confirm: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to merge duplicate agents.');
      }
      setMessage(data.message || 'Duplicate agents merged safely.');
      await loadDuplicates();
      window.dispatchEvent(new CustomEvent('sss_agents_changed', { detail: { agentId: primaryId } }));
      if (onChanged) onChanged();
    } catch (err: any) {
      setError(err.message || 'Failed to merge duplicates.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleArchiveOne = async (agent: DuplicateAgentItem) => {
    const confirmed = window.confirm(
      `Archive agent "${agent.name}" (${agent.id})?\n\n` +
        `All associated test cases, execution history, audit logs, and credentials will remain preserved in the database.`
    );
    if (!confirmed) return;

    setBusyKey(`archive:${agent.id}`);
    setMessage(null);
    setError(null);
    try {
      const res = await apiFetch(`/api/agents/${agent.id}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to archive agent.');
      }
      setMessage(data.message || 'Agent archived safely.');
      await loadDuplicates();
      window.dispatchEvent(new CustomEvent('sss_agents_changed'));
      if (onChanged) onChanged();
    } catch (err: any) {
      setError(err.message || 'Failed to archive agent.');
    } finally {
      setBusyKey(null);
    }
  };

  if (groups.length === 0 && !message && !error) {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#FBBF24]/30 bg-[#0C111C] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-[#FBBF24]" />
          <div>
            <h3 className="text-xs font-semibold text-[#F5F7FF]">
              Duplicate Repository Agent Records Detected ({groups.length})
            </h3>
            <p className="text-[11px] text-[#94A3B8]">
              Nothing is deleted automatically. Review credentials and safely merge or archive duplicates.
            </p>
          </div>
        </div>
        <button
          onClick={loadDuplicates}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[11px] text-[#94A3B8] hover:text-[#F5F7FF]"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {message && (
        <div className="flex items-center gap-2 text-xs text-[#34D399] bg-[#34D399]/10 border border-[#34D399]/30 rounded-lg px-3 py-2">
          <CheckCircle2 className="h-3.5 w-3.5 flex-shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="text-xs text-[#FB4D6A] bg-[#FB4D6A]/10 border border-[#FB4D6A]/30 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {groups.map((group) => (
          <div key={group.groupKey} className="rounded-lg border border-[#202B40] bg-[#070A12] p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-[#00D4FF]">{group.repoUrl}</span>
                <span className="px-2 py-0.5 rounded bg-[#111827] border border-[#202B40] text-[10px] font-mono text-[#94A3B8]">
                  branch: {group.branch}
                </span>
                <span className="px-2 py-0.5 rounded bg-[#FBBF24]/15 border border-[#FBBF24]/30 text-[10px] text-[#FBBF24]">
                  {group.scope === 'cross_account_repo_match'
                    ? `${group.distinctUsers} accounts`
                    : 'Same user duplicate'}
                </span>
              </div>
              <button
                onClick={() => handleMergeGroup(group)}
                disabled={busyKey === `merge:${group.groupKey}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold text-[11px] disabled:opacity-50"
              >
                {busyKey === `merge:${group.groupKey}` ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <GitMerge className="h-3 w-3" />
                )}
                <span>Merge into Primary</span>
              </button>
            </div>

            <div className="space-y-1.5">
              {group.agents.map((ag) => {
                const isPrimary = ag.id === group.recommendedPrimaryId;
                return (
                  <div
                    key={ag.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-[11px] ${
                      isPrimary
                        ? 'border-[#34D399]/35 bg-[#34D399]/5'
                        : 'border-[#202B40] bg-[#0C111C]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[#E2E8F0]">{ag.id}</span>
                      {isPrimary && (
                        <span className="px-1.5 py-0.5 rounded bg-[#34D399]/20 text-[#34D399] text-[10px] font-semibold">
                          Primary
                        </span>
                      )}
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${ag.hasMongoUri ? 'bg-[#34D399]/15 text-[#34D399]' : 'bg-[#FB4D6A]/15 text-[#FB4D6A]'}`}>
                        {ag.hasMongoUri ? 'MONGODB_URI' : 'No MONGODB_URI'}
                      </span>
                      {ag.hasBrevoKey && (
                        <span className="px-1.5 py-0.5 rounded bg-[#00D4FF]/15 text-[#00D4FF] text-[10px] font-mono">
                          BREVO
                        </span>
                      )}
                      {ag.hasCloudinary && (
                        <span className="px-1.5 py-0.5 rounded bg-[#8B5CF6]/15 text-[#8B5CF6] text-[10px] font-mono">
                          CLOUDINARY
                        </span>
                      )}
                      <span className="text-[#94A3B8] font-mono text-[10px]">
                        env:{ag.envKeysCount} · sc:{ag.counts.scenarios} · fail:{ag.counts.failed} · custom:{ag.counts.custom} · runs:{ag.counts.runs}
                      </span>
                    </div>
                    {!isPrimary && (
                      <button
                        onClick={() => handleArchiveOne(ag)}
                        disabled={busyKey === `archive:${ag.id}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#94A3B8] hover:text-[#F5F7FF] text-[10px] disabled:opacity-50"
                      >
                        {busyKey === `archive:${ag.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Archive className="h-3 w-3" />
                        )}
                        <span>Archive</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default DuplicateAgentsPanel;
