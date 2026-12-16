import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Database, Loader2, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../api/client';

interface IsolatedDbStatus {
  dbType: string;
  envKey: string;
  originalDbName: string;
  isolatedDbName: string;
  isolationVerified: boolean;
  verifiedAt?: string;
}

interface IsolatedTestDbPanelProps {
  agentId: string;
}

export const IsolatedTestDbPanel: React.FC<IsolatedTestDbPanelProps> = ({ agentId }) => {
  const [detectedDbType, setDetectedDbType] = useState<string | null>(null);
  const [detectedEnvKey, setDetectedEnvKey] = useState<string | null>(null);
  const [isolatedDb, setIsolatedDb] = useState<IsolatedDbStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!agentId) return;
    try {
      const res = await apiFetch(`/api/agents/${agentId}/isolated-test-db`);
      if (!res.ok) return;
      const data = await res.json();
      setDetectedDbType(data.detectedDbType || null);
      setDetectedEnvKey(data.detectedEnvKey || null);
      setIsolatedDb(data.isolatedTestDb || null);
    } catch {
      /* ignore */
    }
  }, [agentId]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleProvision = async () => {
    const confirmed = window.confirm(
      `Automatically create a separate isolated test database (${detectedDbType || 'detected DB'}) for this repository?\n\n` +
        `• No production/patient records will be copied.\n` +
        `• Your original repository configuration and committed .env files remain untouched.\n` +
        `• The isolated database URI is injected only into the SSS Agent sandbox.`
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch(`/api/agents/${agentId}/isolated-test-db`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Could not provision isolated test database.');
      }
      setMessage(data.message || 'Isolated test database created and verified.');
      await loadStatus();
    } catch (err: any) {
      setError(err.message || 'Could not provision isolated test database.');
    } finally {
      setBusy(false);
    }
  };

  if (!detectedDbType && !isolatedDb) {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[#8B5CF6]" />
          <div>
            <h3 className="text-xs font-semibold text-[#F5F7FF]">Isolated Test Database</h3>
            <p className="text-[11px] text-[#94A3B8]">
              {isolatedDb?.isolationVerified
                ? `Active: ${isolatedDb.isolatedDbName} (separate from ${isolatedDb.originalDbName})`
                : `Detected ${detectedDbType?.toUpperCase()} (${detectedEnvKey}). Provision an isolated database before destructive testing.`}
            </p>
          </div>
        </div>
        {isolatedDb?.isolationVerified ? (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#34D399]/15 border border-[#34D399]/30 text-[#34D399] text-[10px] font-semibold">
            <ShieldCheck className="h-3.5 w-3.5" />
            Isolation Verified
          </span>
        ) : (
          <button
            onClick={handleProvision}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#8B5CF6]/90 text-white font-semibold text-[11px] disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Database className="h-3 w-3" />}
            <span>Automatically Create Isolated Test Database</span>
          </button>
        )}
      </div>

      {message && (
        <div className="flex items-center gap-1.5 text-[11px] text-[#34D399]">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{message}</span>
        </div>
      )}
      {error && <div className="text-[11px] text-[#FB4D6A]">{error}</div>}
    </div>
  );
};

export default IsolatedTestDbPanel;
