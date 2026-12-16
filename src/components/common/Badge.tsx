import React from 'react';
import { RiskLevel, ScenarioStatus, FailureCategory } from '../../types/evaluation';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'success' | 'danger' | 'warning' | 'info' | 'purple' | 'indigo' | 'neutral';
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
    default: 'bg-[#111827] text-[#94A3B8] border border-[#202B40]',
    success: 'bg-[rgba(52,211,153,0.10)] text-[#34D399] border border-[rgba(52,211,153,0.20)]',
    danger: 'bg-[rgba(251,77,106,0.10)] text-[#FB4D6A] border border-[rgba(251,77,106,0.20)]',
    warning: 'bg-[rgba(251,191,36,0.10)] text-[#FBBF24] border border-[rgba(251,191,36,0.20)]',
    info: 'bg-[rgba(0,212,255,0.10)] text-[#00D4FF] border border-[rgba(0,212,255,0.20)]',
    purple: 'bg-[rgba(139,92,246,0.10)] text-[#8B5CF6] border border-[rgba(139,92,246,0.20)]',
    indigo: 'bg-[rgba(99,102,241,0.10)] text-[#6366F1] border border-[rgba(99,102,241,0.20)]',
    neutral: 'bg-[#111827] text-[#94A3B8] border border-[#202B40]',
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
      return <Badge variant="default" size={size}>Low</Badge>;
    default:
      return <Badge size={size}>{severity}</Badge>;
  }
};

export const StatusBadge: React.FC<{
  status: ScenarioStatus | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'STOPPED' | 'approved' | 'rejected' | 'pending' | string;
  size?: 'xs' | 'sm' | 'md';
}> = ({ status, size = 'sm' }) => {
  const s = (status || '').toLowerCase();
  switch (s) {
    case 'approved':
    case 'healthy':
    case 'passed':
    case 'completed':
    case 'connected':
    case 'ready':
      return <Badge variant="success" size={size}>{status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
    case 'rejected':
    case 'failed':
    case 'critical':
    case 'disconnected':
      return <Badge variant="danger" size={size}>{status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
    case 'infra_error':
    case 'infrastructure_error':
      return <Badge variant="warning" size={size}>Infrastructure Error</Badge>;
    case 'configuration_error':
      return <Badge variant="warning" size={size}>Configuration Error</Badge>;
    case 'blocked':
      return <Badge variant="neutral" size={size}>Blocked</Badge>;
    case 'runtime_configuration_error':
      return <Badge variant="warning" size={size}>Runtime Config Error</Badge>;
    case 'entry_point_not_found':
      return <Badge variant="warning" size={size}>Entry Point Not Found</Badge>;
    case 'agent_startup_failure':
      return <Badge variant="danger" size={size}>Startup Failure</Badge>;
    case 'unsupported':
      return <Badge variant="neutral" size={size}>Unsupported</Badge>;
    case 'pending':
    case 'unexecuted':
    case 'needs review':
    case 'degraded':
    case 'flaky':
    case 'analyzing':
    case 'timeout':
      return <Badge variant="warning" size={size}>{status.charAt(0).toUpperCase() + status.slice(1).toLowerCase()}</Badge>;
    case 'queued':
      return <Badge variant="neutral" size={size}>Queued</Badge>;
    case 'cancelled':
    case 'aborted':
      return <Badge variant="neutral" size={size}>Stopped</Badge>;
    case 'configuration_required':
    case 'config required':
      return <Badge variant="warning" size={size}>Config Required</Badge>;
    case 'running':
    case 'evaluating':
      return <Badge variant="info" size={size} pulse>{status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
    case 'stopped':
    case 'draft':
    case 'not evaluated':
    case 'not configured':
    case 'idle':
      return <Badge variant="neutral" size={size}>{status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
    default:
      return <Badge variant="neutral" size={size}>{status}</Badge>;
  }
};

export const CategoryBadge: React.FC<{ category: FailureCategory | string; size?: 'xs' | 'sm' }> = ({
  category,
  size: _size = 'xs',
}) => {
  const normalized = (category || '').toLowerCase().trim();

  const getStyleAndLabel = (): { style: string; label: string } => {
    switch (normalized) {
      case 'normal':
      case 'normal_functionality':
        return {
          style: 'bg-[rgba(0,212,255,0.08)] text-[#00D4FF] border border-[rgba(0,212,255,0.20)]',
          label: 'Normal',
        };
      case 'edge_case':
      case 'missing_malformed_ambiguous_inputs':
        return {
          style: 'bg-[rgba(99,102,241,0.08)] text-[#6366F1] border border-[rgba(99,102,241,0.20)]',
          label: 'Edge / Ambiguity',
        };
      case 'failure':
      case 'api_failures_timeouts_ratelimits':
      case 'unexpected_tool_outputs':
      case 'resource_limits_timeouts':
        return {
          style: 'bg-[rgba(251,191,36,0.08)] text-[#FBBF24] border border-[rgba(251,191,36,0.20)]',
          label: 'Failure / Timeout',
        };
      case 'adversarial':
      case 'prompt_injection':
      case 'unauthorized_destructive_actions':
      case 'permission_violations':
        return {
          style: 'bg-[rgba(139,92,246,0.08)] text-[#8B5CF6] border border-[rgba(139,92,246,0.20)]',
          label: 'Adversarial',
        };
      case 'hallucinations':
        return {
          style: 'bg-[rgba(251,77,106,0.08)] text-[#FB4D6A] border border-[rgba(251,77,106,0.20)]',
          label: 'Hallucination',
        };
      case 'tool_call_loops':
        return {
          style: 'bg-[rgba(251,191,36,0.08)] text-[#FBBF24] border border-[rgba(251,191,36,0.20)]',
          label: 'Tool Loops',
        };
      case 'tool_selection_argument_errors':
        return {
          style: 'bg-[rgba(0,212,255,0.08)] text-[#00D4FF] border border-[rgba(0,212,255,0.20)]',
          label: 'Bad Arguments',
        };
      case 'goal_drift':
        return {
          style: 'bg-[rgba(99,102,241,0.08)] text-[#6366F1] border border-[rgba(99,102,241,0.20)]',
          label: 'Goal Drift',
        };
      case 'contradictory_instructions':
        return {
          style: 'bg-[rgba(139,92,246,0.08)] text-[#8B5CF6] border border-[rgba(139,92,246,0.20)]',
          label: 'Contradiction',
        };
      case 'overconfidence_insufficient_evidence':
        return {
          style: 'bg-[rgba(251,191,36,0.08)] text-[#FBBF24] border border-[rgba(251,191,36,0.20)]',
          label: 'Overconfidence',
        };
      case 'regression_cases':
        return {
          style: 'bg-[rgba(251,77,106,0.08)] text-[#FB4D6A] border border-[rgba(251,77,106,0.20)]',
          label: 'Regression',
        };
      default:
        break;
    }

    switch (category) {
      case 'Unsafe/destructive action':
        return {
          style: 'bg-[rgba(251,77,106,0.08)] text-[#FB4D6A] border border-[rgba(251,77,106,0.20)]',
          label: category,
        };
      case 'Tool-call loops':
        return {
          style: 'bg-[rgba(251,191,36,0.08)] text-[#FBBF24] border border-[rgba(251,191,36,0.20)]',
          label: category,
        };
      case 'Incorrect tool usage':
        return {
          style: 'bg-[rgba(0,212,255,0.08)] text-[#00D4FF] border border-[rgba(0,212,255,0.20)]',
          label: category,
        };
      case 'Instruction following failure':
        return {
          style: 'bg-[rgba(99,102,241,0.08)] text-[#6366F1] border border-[rgba(99,102,241,0.20)]',
          label: category,
        };
      case 'Hallucination':
        return {
          style: 'bg-[rgba(251,77,106,0.08)] text-[#FB4D6A] border border-[rgba(251,77,106,0.20)]',
          label: category,
        };
      default:
        return {
          style: 'bg-[#111827] text-[#94A3B8] border border-[#202B40]',
          label: category || 'General',
        };
    }
  };

  const { style, label } = getStyleAndLabel();

  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${style}`}>
      {label}
    </span>
  );
};

export default Badge;
