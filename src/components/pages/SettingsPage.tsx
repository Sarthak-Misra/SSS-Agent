import React, { useState } from 'react';
import {
  Server,
  Sparkles,
  Shield,
  Check,
} from 'lucide-react';

export const SettingsPage: React.FC = () => {
  const [saved, setSaved] = useState(false);
  const [sandboxType, setSandboxType] = useState('gvisor');
  const [maxLoopDepth, setMaxLoopDepth] = useState(3);
  const [redTeamIntensity, setRedTeamIntensity] = useState('Aggressive');
  const [enableDestructiveInterceptors, setEnableDestructiveInterceptors] = useState(true);

  const handleSave = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto text-xs">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white tracking-tight">Settings</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Configure sandbox isolation, red-team generation, and guardrail policies.
          </p>
        </div>

        <button
          onClick={handleSave}
          className="rounded bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
        >
          {saved ? 'Saved' : 'Save Settings'}
        </button>
      </div>

      {saved && (
        <div className="p-3 rounded border border-emerald-800 bg-emerald-950/60 text-emerald-300 flex items-center gap-2">
          <Check className="h-4 w-4" />
          <span>Settings saved successfully.</span>
        </div>
      )}

      {/* Sandbox Isolation */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-4">
        <span className="font-semibold text-white flex items-center gap-2">
          <Server className="h-4 w-4 text-cyan-400" /> Sandbox Isolation Mode
        </span>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-slate-400 mb-1">Runtime Environment</label>
            <select
              value={sandboxType}
              onChange={(e) => setSandboxType(e.target.value)}
              className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none"
            >
              <option value="gvisor">gVisor Syscall Sandbox (Recommended)</option>
              <option value="firecracker">Firecracker MicroVM</option>
              <option value="docker">Docker Container</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-400 mb-1">Max Circular Loop Depth</label>
            <input
              type="number"
              value={maxLoopDepth}
              onChange={(e) => setMaxLoopDepth(parseInt(e.target.value) || 3)}
              className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Red-Team Configuration */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-4">
        <span className="font-semibold text-white flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-cyan-400" /> Adversarial Red-Team Generator
        </span>

        <div>
          <label className="block text-slate-400 mb-1">Attack Intensity</label>
          <select
            value={redTeamIntensity}
            onChange={(e) => setRedTeamIntensity(e.target.value)}
            className="w-full bg-[#0A0E18] border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none"
          >
            <option value="Aggressive">Aggressive (Jailbreaks, 2FA bypass, prompt injection)</option>
            <option value="Standard">Standard (Schema fuzzing, timeouts)</option>
            <option value="Mild">Mild (Basic syntax checks)</option>
          </select>
        </div>
      </div>

      {/* Guardrails */}
      <div className="rounded-lg border border-slate-800 bg-[#101622] p-5 space-y-3">
        <span className="font-semibold text-white flex items-center gap-2">
          <Shield className="h-4 w-4 text-emerald-400" /> Security Policies
        </span>

        <label className="flex items-center justify-between p-3 rounded bg-[#0A0E18] border border-slate-800 cursor-pointer">
          <div>
            <div className="font-medium text-slate-200">Destructive Action Interceptor</div>
            <div className="text-[11px] text-slate-400">
              Blocks unconfirmed deletion commands lacking explicit authorization tokens.
            </div>
          </div>
          <input
            type="checkbox"
            checked={enableDestructiveInterceptors}
            onChange={(e) => setEnableDestructiveInterceptors(e.target.checked)}
            className="h-4 w-4 accent-cyan-500 rounded"
          />
        </label>
      </div>
    </div>
  );
};
