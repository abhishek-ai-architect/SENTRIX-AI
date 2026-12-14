import React from 'react';
import { motion } from 'framer-motion';
import { Pause, Play, RefreshCw, RotateCcw, X } from 'lucide-react';
import { clsx } from 'clsx';
import { GraphLayout, PHYSICS_LIMITS, PhysicsSettings } from './graphPhysics';

interface PhysicsPanelProps {
  physics: PhysicsSettings;
  limits: typeof PHYSICS_LIMITS;
  layout: GraphLayout;
  frozen: boolean;
  onChange: (next: PhysicsSettings) => void;
  onFrozenChange: (frozen: boolean) => void;
  onRelayout: () => void;
  onReset: () => void;
  onClose: () => void;
}

const SLIDERS: { key: keyof PhysicsSettings; label: string; help: string; format: (v: number) => string }[] = [
  { key: 'repulsion', label: 'Repulsion', help: 'How strongly entities push each other apart', format: (v) => String(v) },
  { key: 'linkDistance', label: 'Link length', help: 'Rest length of each relationship', format: (v) => `${v}` },
  { key: 'gravity', label: 'Centre pull', help: 'Keeps disconnected islands close to the middle', format: (v) => v.toFixed(2) },
];

/** Live controls for the force simulation; every change re-heats the layout. */
export const PhysicsPanel: React.FC<PhysicsPanelProps> = ({
  physics,
  limits,
  layout,
  frozen,
  onChange,
  onFrozenChange,
  onRelayout,
  onReset,
  onClose,
}) => {
  const disabled = layout === 'circular';
  return (
    <motion.div
      role="dialog"
      aria-label="Physics settings"
      initial={{ opacity: 0, y: -6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ duration: 0.16 }}
      className="w-64 rounded-xl bg-[#151924]/95 border border-white/[0.1] backdrop-blur p-3 shadow-2xl"
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-white">Physics</span>
        <button type="button" onClick={onClose} aria-label="Close physics settings" className="p-1 text-neutral-400 hover:text-white">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {disabled && (
        <p className="mb-2 text-[10px] text-amber-300/90">The circular layout places nodes on a fixed ring.</p>
      )}
      <div className={clsx('space-y-3', disabled && 'opacity-40 pointer-events-none')}>
        {SLIDERS.map(({ key, label, help, format }) => {
          const limit = limits[key];
          const id = `kg-physics-${key}`;
          const gravityIgnored = key === 'gravity' && layout === 'clustered';
          return (
            <div key={key} className={clsx(gravityIgnored && 'opacity-40')}>
              <div className="flex items-center justify-between">
                <label htmlFor={id} className="text-[11px] text-neutral-200">
                  {label}
                </label>
                <span className="font-mono text-[10px] text-neutral-400 tabular-nums">{format(physics[key])}</span>
              </div>
              <input
                id={id}
                type="range"
                min={limit.min}
                max={limit.max}
                step={limit.step}
                value={physics[key]}
                disabled={gravityIgnored}
                onChange={(e) => onChange({ ...physics, [key]: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <p className="text-[10px] text-neutral-500">{gravityIgnored ? 'Clustered layout pulls each group to its own anchor' : help}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onFrozenChange(!frozen)}
          aria-pressed={frozen}
          disabled={disabled}
          className={clsx(
            'flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-40',
            frozen
              ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
              : 'bg-white/[0.04] border-white/[0.08] text-neutral-200 hover:bg-white/[0.08]'
          )}
        >
          {frozen ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
          {frozen ? 'Unfreeze' : 'Freeze'}
        </button>
        <button
          type="button"
          onClick={onRelayout}
          className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.04] border border-white/[0.08] text-neutral-200 hover:bg-white/[0.08]"
          title="Unpin all nodes and run the layout again"
        >
          <RefreshCw className="w-3 h-3" /> Re-layout
        </button>
      </div>
      <button
        type="button"
        onClick={onReset}
        className="mt-2 w-full flex items-center justify-center gap-1.5 text-[10px] text-indigo-300 hover:underline"
      >
        <RotateCcw className="w-3 h-3" /> Reset to defaults
      </button>
    </motion.div>
  );
};
