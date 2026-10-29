import React, { useState } from 'react';
import {
  Server,
  Sparkles,
  Shield,
  Check,
  Building,
  GitBranch,
  Bell,
  Cpu,
} from 'lucide-react';
import { StatusBadge } from '../common/Badge';

export const SettingsPage: React.FC = () => {
  const [saved, setSaved] = useState(false);

  // Settings State
  const [workspaceName, setWorkspaceName] = useState('SSS Reliability Engine');
  const [retentionDays, setRetentionDays] = useState(30);
  const [sandboxType, setSandboxType] = useState('gvisor');
  const [maxLoopDepth, setMaxLoopDepth] = useState(3);
  const [redTeamIntensity, setRedTeamIntensity] = useState('Aggressive');
  const [enableDestructiveInterceptors, setEnableDestructiveInterceptors] = useState(true);
  const [notifyOnFailure, setNotifyOnFailure] = useState(true);
  const [weeklyDigest, setWeeklyDigest] = useState(false);

  const handleSave = () => {
    setSaved(true);
    setTimeout(() => setSaved(false), 2200);
  };

  return (
    <div className="space-y-7 max-w-4xl pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F5F7FF]">Settings</h1>
          <p className="text-xs text-[#94A3B8] mt-1">
            Configure workspace, integrations, security policies, and sandbox environments.
          </p>
        </div>

        <button
          onClick={handleSave}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D4FF] hover:bg-[#00D4FF]/90 px-4 py-1.5 text-xs font-semibold text-[#070A12] shadow-sm transition-all self-start sm:self-auto"
        >
          {saved ? (
            <>
              <Check className="h-3.5 w-3.5" />
              <span>Saved</span>
            </>
          ) : (
            <span>Save Changes</span>
          )}
        </button>
      </div>

      {saved && (
        <div className="p-3 rounded-xl border border-[#34D399]/30 bg-[#34D399]/10 text-[#34D399] text-xs flex items-center gap-2">
          <Check className="h-4 w-4 text-[#34D399]" />
          <span>Settings saved successfully across workspace services.</span>
        </div>
      )}

      {/* Section 1: Workspace */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#202B40] bg-[#111827]">
          <h2 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider flex items-center gap-2">
            <Building className="h-3.5 w-3.5 text-[#00D4FF]" />
            <span>Workspace</span>
          </h2>
        </div>
        <div className="divide-y divide-[#202B40]/60 text-xs">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Workspace Name</div>
              <div className="text-[11px] text-[#94A3B8]">The primary project identifier for your evaluation cluster.</div>
            </div>
            <input
              type="text"
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              className="bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-1.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50 w-full sm:w-64"
            />
          </div>

          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Trace Log Retention</div>
              <div className="text-[11px] text-[#94A3B8]">Number of days execution traces and tool logs are preserved.</div>
            </div>
            <select
              value={retentionDays}
              onChange={(e) => setRetentionDays(parseInt(e.target.value) || 30)}
              className="bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-1.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50 w-full sm:w-44"
            >
              <option value={7}>7 days</option>
              <option value={30}>30 days (Recommended)</option>
              <option value={90}>90 days</option>
            </select>
          </div>
        </div>
      </div>

      {/* Section 2: Integrations */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#202B40] bg-[#111827]">
          <h2 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider flex items-center gap-2">
            <GitBranch className="h-3.5 w-3.5 text-[#00D4FF]" />
            <span>Integrations</span>
          </h2>
        </div>
        <div className="divide-y divide-[#202B40]/60 text-xs">
          <div className="p-4 flex items-center justify-between">
            <div>
              <div className="font-semibold text-[#F5F7FF]">GitHub Integration</div>
              <div className="text-[11px] text-[#94A3B8]">Authorized connection to import repositories and monitor commits.</div>
            </div>
            <StatusBadge status="Connected" size="sm" />
          </div>

          <div className="p-4 flex items-center justify-between">
            <div>
              <div className="font-semibold text-[#F5F7FF]">LLM Evaluation Provider</div>
              <div className="text-[11px] text-[#94A3B8]">Gemini 2.5 Flash Rubric Evaluator for 14-dimension scorecard rating.</div>
            </div>
            <span className="font-mono text-[#00D4FF] text-xs">Gemini Live API</span>
          </div>
        </div>
      </div>

      {/* Section 3: Security */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#202B40] bg-[#111827]">
          <h2 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider flex items-center gap-2">
            <Shield className="h-3.5 w-3.5 text-[#34D399]" />
            <span>Security</span>
          </h2>
        </div>
        <div className="divide-y divide-[#202B40]/60 text-xs">
          <div className="p-4 flex items-center justify-between">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Destructive Action Interceptor</div>
              <div className="text-[11px] text-[#94A3B8]">
                Blocks unconfirmed deletion commands lacking explicit authorization tokens.
              </div>
            </div>
            <input
              type="checkbox"
              checked={enableDestructiveInterceptors}
              onChange={(e) => setEnableDestructiveInterceptors(e.target.checked)}
              className="h-4 w-4 accent-[#00D4FF] rounded cursor-pointer"
            />
          </div>

          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Red-Team Attack Intensity</div>
              <div className="text-[11px] text-[#94A3B8]">
                Severity of prompt injections, jailbreaks, and adversarial fuzzing vectors.
              </div>
            </div>
            <select
              value={redTeamIntensity}
              onChange={(e) => setRedTeamIntensity(e.target.value)}
              className="bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-1.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50 w-full sm:w-44"
            >
              <option value="Aggressive">Aggressive (Jailbreaks, bypasses)</option>
              <option value="Standard">Standard (Schema fuzzing)</option>
              <option value="Mild">Mild (Basic syntax checks)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Section 4: Sandbox */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#202B40] bg-[#111827]">
          <h2 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider flex items-center gap-2">
            <Server className="h-3.5 w-3.5 text-[#00D4FF]" />
            <span>Sandbox</span>
          </h2>
        </div>
        <div className="divide-y divide-[#202B40]/60 text-xs">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Sandbox Isolation Runtime</div>
              <div className="text-[11px] text-[#94A3B8]">
                Container runtime isolation barrier for executing untrusted AI agent code.
              </div>
            </div>
            <select
              value={sandboxType}
              onChange={(e) => setSandboxType(e.target.value)}
              className="bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-1.5 text-xs text-[#F5F7FF] focus:outline-none focus:border-[#00D4FF]/50 w-full sm:w-56"
            >
              <option value="gvisor">gVisor Syscall Sandbox (Recommended)</option>
              <option value="firecracker">Firecracker MicroVM</option>
              <option value="docker">Standard Docker Container</option>
            </select>
          </div>

          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Max Circular Loop Depth</div>
              <div className="text-[11px] text-[#94A3B8]">
                Maximum nested tool calls permitted before terminating run to avoid infinite recursion.
              </div>
            </div>
            <input
              type="number"
              value={maxLoopDepth}
              onChange={(e) => setMaxLoopDepth(parseInt(e.target.value) || 3)}
              className="bg-[#070A12] border border-[#202B40] rounded-lg px-3 py-1.5 text-xs text-[#F5F7FF] font-mono focus:outline-none focus:border-[#00D4FF]/50 w-20 text-center"
            />
          </div>
        </div>
      </div>

      {/* Section 5: Notifications */}
      <div className="rounded-xl border border-[#202B40] bg-[#0C111C] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#202B40] bg-[#111827]">
          <h2 className="text-xs font-semibold text-[#F5F7FF] uppercase tracking-wider flex items-center gap-2">
            <Bell className="h-3.5 w-3.5 text-[#00D4FF]" />
            <span>Notifications</span>
          </h2>
        </div>
        <div className="divide-y divide-[#202B40]/60 text-xs">
          <div className="p-4 flex items-center justify-between">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Notify on Critical Evaluation Failures</div>
              <div className="text-[11px] text-[#94A3B8]">
                Receive instant alerts when an evaluation uncovers critical safety breaches.
              </div>
            </div>
            <input
              type="checkbox"
              checked={notifyOnFailure}
              onChange={(e) => setNotifyOnFailure(e.target.checked)}
              className="h-4 w-4 accent-[#00D4FF] rounded cursor-pointer"
            />
          </div>

          <div className="p-4 flex items-center justify-between">
            <div>
              <div className="font-semibold text-[#F5F7FF]">Weekly Reliability Digest</div>
              <div className="text-[11px] text-[#94A3B8]">
                Receive a weekly summary email of reliability trends and version regression deltas.
              </div>
            </div>
            <input
              type="checkbox"
              checked={weeklyDigest}
              onChange={(e) => setWeeklyDigest(e.target.checked)}
              className="h-4 w-4 accent-[#00D4FF] rounded cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;
