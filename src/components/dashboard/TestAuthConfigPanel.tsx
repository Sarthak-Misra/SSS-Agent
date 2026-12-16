import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../../api/client';

interface DetectedAuthEndpoint {
  method: string;
  path: string;
  role: string;
  credentialFields: string[];
}

interface ConfiguredAuthAccount {
  role: string;
  loginEndpoint: string;
  credentialKeys: string[];
  configured: boolean;
}

interface TestAuthConfigPanelProps {
  agentId: string;
}

export const TestAuthConfigPanel: React.FC<TestAuthConfigPanelProps> = ({ agentId }) => {
  const [detected, setDetected] = useState<DetectedAuthEndpoint[]>([]);
  const [configured, setConfigured] = useState<ConfiguredAuthAccount[]>([]);
  const [role, setRole] = useState('default');
  const [loginEndpoint, setLoginEndpoint] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    if (!agentId) return;
    try {
      const res = await apiFetch(`/api/agents/${agentId}/auth-config`);
      if (!res.ok) return;
      const data = await res.json();
      const eps: DetectedAuthEndpoint[] = Array.isArray(data.detectedEndpoints) ? data.detectedEndpoints : [];
      setDetected(eps);
      setConfigured(Array.isArray(data.accounts) ? data.accounts : []);
      if (eps.length > 0 && !loginEndpoint) {
        setRole(eps[0].role);
        setLoginEndpoint(eps[0].path);
      }
    } catch {
      /* ignore */
    }
  }, [agentId]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError('Enter both synthetic account identifier (email/username) and password.');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const useUsername = role === 'admin' && !identifier.includes('@');
      const credentials = useUsername
        ? { username: identifier.trim(), password }
        : { email: identifier.trim(), password };
      const res = await apiFetch(`/api/agents/${agentId}/auth-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accounts: [
            {
              role,
              loginEndpoint: loginEndpoint.trim(),
              credentials,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Failed to save test auth account.');
      setMessage(`Saved synthetic "${role}" test account. Cached tokens invalidated.`);
      setPassword('');
      await loadConfig();
    } catch (err: any) {
      setError(err.message || 'Failed to save test auth account.');
    } finally {
      setSaving(false);
    }
  };

  if (detected.length === 0 && configured.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#202B40] bg-[#0C111C] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[#00D4FF]" />
          <div>
            <h3 className="text-xs font-semibold text-[#F5F7FF]">Test Authentication (Synthetic Accounts)</h3>
            <p className="text-[11px] text-[#94A3B8]">
              Detected {detected.length} login endpoint(s). Configure authorized synthetic credentials for protected routes.
            </p>
          </div>
        </div>
        {configured.length > 0 && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#34D399]/15 text-[#34D399] text-[10px] font-semibold">
            <ShieldCheck className="h-3 w-3" />
            {configured.length} configured
          </span>
        )}
      </div>

      {configured.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {configured.map((acc) => (
            <span
              key={`${acc.role}-${acc.loginEndpoint}`}
              className="px-2 py-0.5 rounded bg-[#111827] border border-[#202B40] text-[10px] font-mono text-[#34D399]"
            >
              {acc.role} ({acc.credentialKeys.join(', ')})
            </span>
          ))}
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
        <select
          value={loginEndpoint}
          onChange={(e) => {
            const ep = detected.find((d) => d.path === e.target.value);
            setLoginEndpoint(e.target.value);
            if (ep) setRole(ep.role);
          }}
          className="bg-[#070A12] border border-[#202B40] rounded-lg px-2.5 py-1.5 text-[#F5F7FF] font-mono text-[11px]"
        >
          {detected.map((ep) => (
            <option key={ep.path} value={ep.path}>
              {ep.role}: {ep.path}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          placeholder={role === 'admin' ? 'username or email' : 'synthetic email'}
          className="bg-[#070A12] border border-[#202B40] rounded-lg px-2.5 py-1.5 text-[#F5F7FF] placeholder-[#64748B] text-[11px]"
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="synthetic password"
          className="bg-[#070A12] border border-[#202B40] rounded-lg px-2.5 py-1.5 text-[#F5F7FF] placeholder-[#64748B] text-[11px]"
        />
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 text-[#070A12] font-semibold text-[11px] disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          <span>Save Test Account</span>
        </button>
      </form>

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

export default TestAuthConfigPanel;
