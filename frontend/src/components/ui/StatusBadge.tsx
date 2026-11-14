import React from 'react';
import { CheckCircle2, Clock, Eye, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { IncidentStatus } from '@/types';

interface StatusBadgeProps {
  status: IncidentStatus | string;
  size?: 'sm' | 'md';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'md' }) => {
  const norm = status.toUpperCase() as IncidentStatus;

  const config = {
    NEW: {
      label: 'New',
      bg: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
      icon: Clock,
    },
    TRIAGED: {
      label: 'Triaged',
      bg: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
      icon: Sparkles,
    },
    INVESTIGATING: {
      label: 'Investigating',
      bg: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30 animate-pulse',
      icon: Eye,
    },
    CONTAINED: {
      label: 'Contained',
      bg: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
      icon: Lock,
    },
    RESOLVED: {
      label: 'Resolved',
      bg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
      icon: CheckCircle2,
    },
    CLOSED: {
      label: 'Closed',
      bg: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/30',
      icon: ShieldCheck,
    },
  }[norm] || {
    label: status,
    bg: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/30',
    icon: Clock,
  };

  const Icon = config.icon;
  const sizeClasses = size === 'sm' ? 'text-[11px] px-1.5 py-0.5 gap-1' : 'text-xs px-2 py-0.5 gap-1.5';

  return (
    <span
      className={`inline-flex items-center font-medium rounded-md border ${config.bg} ${sizeClasses} select-none`}
    >
      <Icon className={size === 'sm' ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
      <span>{config.label}</span>
    </span>
  );
};

