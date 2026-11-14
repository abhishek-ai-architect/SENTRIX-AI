import React from 'react';
import { AlertCircle, AlertTriangle, Info, ShieldAlert, Zap } from 'lucide-react';
import { SeverityLevel } from '@/types';

interface SeverityBadgeProps {
  severity: SeverityLevel | string;
  size?: 'sm' | 'md';
}

export const SeverityBadge: React.FC<SeverityBadgeProps> = ({ severity, size = 'md' }) => {
  const norm = severity.toUpperCase() as SeverityLevel;

  const config = {
    CRITICAL: {
      label: 'Critical',
      bg: 'bg-red-500/10 text-red-400 border-red-500/30',
      dot: 'bg-red-500',
      icon: ShieldAlert,
    },
    HIGH: {
      label: 'High',
      bg: 'bg-orange-500/10 text-orange-400 border-orange-500/30',
      dot: 'bg-orange-500',
      icon: AlertTriangle,
    },
    MEDIUM: {
      label: 'Medium',
      bg: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
      dot: 'bg-amber-500',
      icon: Zap,
    },
    LOW: {
      label: 'Low',
      bg: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
      dot: 'bg-blue-500',
      icon: Info,
    },
    INFO: {
      label: 'Info',
      bg: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/30',
      dot: 'bg-neutral-500',
      icon: AlertCircle,
    },
  }[norm] || {
    label: severity,
    bg: 'bg-neutral-500/10 text-neutral-400 border-neutral-500/30',
    dot: 'bg-neutral-500',
    icon: Info,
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

