import React from 'react';
import { LucideIcon, Sparkles } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon | React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: {
    label: string;
    onClick: () => void;
    icon?: LucideIcon | React.ComponentType<{ className?: string }>;
    variant?: 'primary' | 'secondary' | 'ai';
  };
  secondaryAction?: {
    label: string;
    onClick: () => void;
    icon?: LucideIcon | React.ComponentType<{ className?: string }>;
  };
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  action,
  secondaryAction,
  className = '',
}) => {
  const isAiAction =
    action?.variant === 'ai' ||
    (action?.label && /generate|ai|scenario|rubric/i.test(action.label));

  return (
    <div
      className={`rounded-xl border border-[#202B40] bg-[#0C111C] py-10 px-6 text-center shadow-sm max-w-lg mx-auto ${className}`}
    >
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-[#111827] border border-[#202B40] text-[#64748B] mb-3.5">
        <Icon className="h-5 w-5 text-[#94A3B8]" />
      </div>
      <h3 className="text-sm font-semibold text-[#F5F7FF] tracking-tight">{title}</h3>
      <p className="mt-1.5 text-xs text-[#94A3B8] leading-relaxed max-w-sm mx-auto">
        {description}
      </p>

      {(action || secondaryAction) && (
        <div className="mt-5 flex items-center justify-center gap-2.5">
          {action && (
            <button
              type="button"
              onClick={action.onClick}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-all ${
                isAiAction
                  ? 'btn-ai-primary'
                  : action.variant === 'secondary'
                  ? 'bg-[#111827] hover:bg-[#172033] border border-[#202B40] text-[#F5F7FF]'
                  : 'btn-primary'
              }`}
            >
              {isAiAction && !action.icon ? (
                <Sparkles className="h-3.5 w-3.5" />
              ) : (
                action.icon && <action.icon className="h-3.5 w-3.5" />
              )}
              <span>{action.label}</span>
            </button>
          )}

          {secondaryAction && (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium bg-transparent hover:bg-[#111827] text-[#94A3B8] hover:text-[#F5F7FF] transition-all"
            >
              {secondaryAction.icon && <secondaryAction.icon className="h-3.5 w-3.5" />}
              <span>{secondaryAction.label}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default EmptyState;
