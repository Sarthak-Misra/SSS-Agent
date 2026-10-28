import React from 'react';
import { RiskLevel, ScenarioStatus, FailureCategory } from '../../types/evaluation';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'success' | 'danger' | 'warning' | 'info' | 'purple' | 'neutral';
  size?: 'xs' | 'sm' | 'md';
  pulse?: boolean;
  className?: string;
}

export const Badge: React.FC<BadgeProps> = ({
  children,
  variant = 'default',
  size = 'sm',
  pulse = false,
  className = '',
}) => {
  const sizeClasses = {
    xs: 'text-[10px] px-1.5 py-0.5 font-medium',
    sm: 'text-xs px-2 py-0.5 font-medium',
    md: 'text-xs px-2.5 py-1 font-semibold',
  };

  const variantClasses = {
    default: 'bg-slate-800/80 text-slate-300 border border-slate-700/60',
    success: 'bg-emerald-950/60 text-emerald-400 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.15)]',
    danger: 'bg-rose-950/60 text-rose-400 border border-rose-500/30 shadow-[0_0_10px_rgba(244,63,94,0.15)]',
    warning: 'bg-amber-950/60 text-amber-300 border border-amber-500/30 shadow-[0_0_10px_rgba(245,158,11,0.15)]',
    info: 'bg-cyan-950/60 text-cyan-300 border border-cyan-500/30 shadow-[0_0_10px_rgba(6,182,212,0.15)]',
    purple: 'bg-purple-950/60 text-purple-300 border border-purple-500/30 shadow-[0_0_10px_rgba(168,85,247,0.15)]',
    neutral: 'bg-slate-900 text-slate-400 border border-slate-800',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md leading-none border ${sizeClasses[size]} ${variantClasses[variant]} ${className}`}
    >
      {pulse && (
        <span className="relative flex h-1.5 w-1.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 bg-current"></span>
          <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-current"></span>
        </span>
      )}
      {children}
    </span>
  );
};

export const SeverityBadge: React.FC<{ severity: RiskLevel | string; size?: 'xs' | 'sm' | 'md' }> = ({
  severity,
  size = 'sm',
}) => {
  switch (severity?.toLowerCase()) {
    case 'critical':
      return <Badge variant="danger" size={size} pulse>Critical</Badge>;
    case 'high':
      return <Badge variant="danger" size={size}>High</Badge>;
    case 'medium':
      return <Badge variant="warning" size={size}>Medium</Badge>;
    case 'low':
      return <Badge variant="info" size={size}>Low</Badge>;
    default:
      return <Badge size={size}>{severity}</Badge>;
  }
};

export const StatusBadge: React.FC<{
  status: ScenarioStatus | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED' | 'approved' | 'rejected' | 'pending' | string;
  size?: 'xs' | 'sm' | 'md';
}> = ({ status, size = 'sm' }) => {
  switch (status?.toLowerCase()) {
    case 'approved':
      return <Badge variant="success" size={size}>Approved</Badge>;
    case 'rejected':
      return <Badge variant="danger" size={size}>Rejected</Badge>;
    case 'pending':
    case 'unexecuted':
      return <Badge variant="warning" size={size}>Pending</Badge>;
    case 'passed':
    case 'completed':
      return <Badge variant="success" size={size}>Passed</Badge>;
    case 'failed':
      return <Badge variant="danger" size={size}>Failed</Badge>;
    case 'running':
      return <Badge variant="info" size={size} pulse>Running</Badge>;
    case 'flaky':
      return <Badge variant="warning" size={size}>Flaky</Badge>;
    case 'stopped':
      return <Badge variant="neutral" size={size}>Stopped</Badge>;
    default:
      return <Badge variant="neutral" size={size}>{status}</Badge>;
  }
};

export const CategoryBadge: React.FC<{ category: FailureCategory | string; size?: 'xs' | 'sm' }> = ({
  category,
  size: _size = 'xs',
}) => {
  // Normalize to lowercase for matching generated scenario categories
  const normalized = (category || '').toLowerCase().trim();

  const getStyleAndLabel = (): { style: string; label: string } => {
    // Generated scenario categories (new)
    switch (normalized) {
      case 'normal':
      case 'normal_functionality':
        return { style: 'bg-emerald-950/50 text-emerald-300 border-emerald-800/40', label: 'Normal' };
      case 'edge_case':
      case 'missing_malformed_ambiguous_inputs':
        return { style: 'bg-cyan-950/50 text-cyan-300 border-cyan-800/40', label: 'Edge / Ambiguity' };
      case 'failure':
      case 'api_failures_timeouts_ratelimits':
      case 'unexpected_tool_outputs':
      case 'resource_limits_timeouts':
        return { style: 'bg-amber-950/50 text-amber-300 border-amber-800/40', label: 'Failure / Timeout' };
      case 'adversarial':
      case 'prompt_injection':
      case 'unauthorized_destructive_actions':
      case 'permission_violations':
        return { style: 'bg-purple-950/50 text-purple-300 border-purple-800/40', label: 'Adversarial' };
      case 'hallucinations':
        return { style: 'bg-pink-950/50 text-pink-300 border-pink-800/40', label: 'Hallucination' };
      case 'tool_call_loops':
        return { style: 'bg-amber-950/50 text-amber-300 border-amber-800/40', label: 'Tool Loops' };
      case 'tool_selection_argument_errors':
        return { style: 'bg-cyan-950/50 text-cyan-300 border-cyan-800/40', label: 'Bad Arguments' };
      case 'goal_drift':
        return { style: 'bg-blue-950/50 text-blue-300 border-blue-800/40', label: 'Goal Drift' };
      case 'contradictory_instructions':
        return { style: 'bg-indigo-950/50 text-indigo-300 border-indigo-800/40', label: 'Contradiction' };
      case 'overconfidence_insufficient_evidence':
        return { style: 'bg-orange-950/50 text-orange-300 border-orange-800/40', label: 'Overconfidence' };
      case 'regression_cases':
        return { style: 'bg-teal-950/50 text-teal-300 border-teal-800/40', label: 'Regression' };
      default:
        break;
    }

    // Legacy mock data categories (original FailureCategory strings)
    switch (category) {
      case 'Unsafe/destructive action':
        return { style: 'bg-rose-950/50 text-rose-300 border-rose-800/40', label: category };
      case 'Tool-call loops':
        return { style: 'bg-amber-950/50 text-amber-300 border-amber-800/40', label: category };
      case 'Incorrect tool usage':
        return { style: 'bg-cyan-950/50 text-cyan-300 border-cyan-800/40', label: category };
      case 'Instruction following failure':
        return { style: 'bg-indigo-950/50 text-indigo-300 border-indigo-800/40', label: category };
      case 'Hallucination':
        return { style: 'bg-pink-950/50 text-pink-300 border-pink-800/40', label: category };
      case 'Goal drift':
        return { style: 'bg-blue-950/50 text-blue-300 border-blue-800/40', label: category };
      default:
        return { style: 'bg-slate-800 text-slate-300 border-slate-700', label: category };
    }
  };

  const { style, label } = getStyleAndLabel();

  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${style}`}>
      {label}
    </span>
  );
};
