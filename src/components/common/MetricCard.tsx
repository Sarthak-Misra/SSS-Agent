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
  trend?: number[];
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
  iconColor = 'text-cyan-400',
  badgeText,
  className = '',
  onClick,
}) => {
  const getDeltaStyles = () => {
    switch (deltaType) {
      case 'positive':
        return 'text-emerald-400 bg-emerald-950/60 border-emerald-500/20';
      case 'negative':
        return 'text-rose-400 bg-rose-950/60 border-rose-500/20';
      default:
        return 'text-slate-400 bg-slate-900 border-slate-800';
    }
  };

  return (
    <div
      onClick={onClick}
      className={`relative overflow-hidden rounded-xl border border-slate-800/80 bg-[#0B0F17]/90 p-5 shadow-sm transition-all duration-200 hover:border-slate-700/80 hover:bg-[#0E1420] ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {/* Background radial glow */}
      <div className="absolute -right-8 -top-8 h-28 w-28 rounded-full bg-slate-800/20 blur-2xl pointer-events-none" />

      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">{title}</span>
        <div className="flex items-center gap-2">
          {badgeText && (
            <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 border border-slate-700/50">
              {badgeText}
            </span>
          )}
          {Icon && (
            <div className={`flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 border border-slate-800 ${iconColor}`}>
              <Icon className="h-4 w-4" />
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-baseline gap-2.5">
        <span className="text-3xl font-semibold tracking-tight text-white">{value}</span>
        {delta && (
          <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium border ${getDeltaStyles()}`}>
            {delta}
          </span>
        )}
      </div>

      {(subtext || deltaLabel) && (
        <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
          <span>{subtext}</span>
          {deltaLabel && <span className="text-[11px] text-slate-500">{deltaLabel}</span>}
        </div>
      )}
    </div>
  );
};
