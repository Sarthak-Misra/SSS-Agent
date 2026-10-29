import React from 'react';
import { LucideIcon } from 'lucide-react';

interface MetricCardProps {
  title: string;
  value: string | number;
  subtext?: string;
  delta?: string;
  deltaType?: 'positive' | 'negative' | 'neutral';
  deltaLabel?: string;
  icon?: LucideIcon;
  iconColor?: string;
  accentGradient?: boolean;
  badgeText?: string;
  className?: string;
  onClick?: () => void;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  subtext,
  delta,
  deltaType = 'neutral',
  deltaLabel,
  icon: Icon,
  iconColor = 'text-[#00D4FF]',
  accentGradient = true,
  badgeText,
  className = '',
  onClick,
}) => {
  const getDeltaStyles = () => {
    switch (deltaType) {
      case 'positive':
        return 'text-[#34D399] bg-[rgba(52,211,153,0.10)] border-[rgba(52,211,153,0.20)]';
      case 'negative':
        return 'text-[#FB4D6A] bg-[rgba(251,77,106,0.10)] border-[rgba(251,77,106,0.20)]';
      default:
        return 'text-[#94A3B8] bg-[#111827] border-[#202B40]';
    }
  };

  return (
    <div
      onClick={onClick}
      className={`group relative overflow-hidden rounded-xl border border-[#202B40] bg-[#0C111C] p-5 shadow-sm transition-all duration-150 hover:bg-[#111827] hover:border-[#202B40] ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">{title}</span>
        <div className="flex items-center gap-2">
          {badgeText && (
            <span className="rounded bg-[#111827] px-1.5 py-0.5 text-[10px] font-medium text-[#94A3B8] border border-[#202B40]">
              {badgeText}
            </span>
          )}
          {Icon && (
            <div className={`flex h-7 w-7 items-center justify-center rounded-lg bg-[#111827] border border-[#202B40] ${iconColor}`}>
              <Icon className="h-3.5 w-3.5" />
            </div>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex items-baseline gap-2">
        <span className="text-2xl font-bold tracking-tight text-[#F5F7FF] font-mono">{value}</span>
        {delta && (
          <span className={`inline-flex items-center rounded px-1.5 py-0.2 text-[10px] font-mono font-medium border ${getDeltaStyles()}`}>
            {delta}
          </span>
        )}
      </div>

      {(subtext || deltaLabel) && (
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
          {subtext && <span>{subtext}</span>}
          {deltaLabel && <span className="text-[#64748B]">· {deltaLabel}</span>}
        </div>
      )}

      {/* Subtle Bottom Accent Gradient (cyan -> violet) with low opacity */}
      {accentGradient && (
        <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-gradient-to-r from-[#00D4FF]/25 via-[#6366F1]/20 to-[#8B5CF6]/25 opacity-70 group-hover:opacity-100 transition-opacity" />
      )}
    </div>
  );
};

export default MetricCard;
