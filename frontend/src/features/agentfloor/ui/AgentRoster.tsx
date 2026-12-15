import React from 'react';
import { clsx } from 'clsx';
import { motion } from 'framer-motion';
import { AGENT_ORDER, AGENTS, type AgentId } from '../agents';
import type { AgentSnapshot } from '../engine/world';
import { AgentAvatar } from './AgentAvatar';

const STATE_CHIP: Record<string, { label: string; tone: string }> = {
  working: { label: 'Working', tone: 'text-sky-300 bg-sky-500/10 border-sky-500/30' },
  walking: { label: 'Moving', tone: 'text-violet-300 bg-violet-500/10 border-violet-500/30' },
  acting: { label: 'Acting', tone: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30' },
  waiting: { label: 'Waiting', tone: 'text-[#fdd27a] bg-[#fbb315]/10 border-[#fbb315]/30' },
  idle: { label: 'Idle', tone: 'text-neutral-400 bg-white/[0.03] border-white/[0.08]' },
  free: { label: 'On duty', tone: 'text-neutral-400 bg-white/[0.03] border-white/[0.08]' },
};

/** The four agents: what each one is doing right now. Click a card to follow that agent. */
export const AgentRoster: React.FC<{
  agents: Record<AgentId, AgentSnapshot> | null;
  lead: AgentId | null;
  selected: AgentId | null;
  onSelect: (id: AgentId | null) => void;
}> = ({ agents, lead, selected, onSelect }) => (
  <ul className="grid grid-cols-2 lg:grid-cols-4 gap-2" aria-label="Agents">
    {AGENT_ORDER.map((id) => {
      const a = AGENTS[id];
      const snap = agents?.[id];
      const chip = STATE_CHIP[snap?.ambient ? 'free' : (snap?.state ?? 'idle')] ?? STATE_CHIP.idle;
      const isLead = lead === id;
      return (
        <li key={id}>
          <button
            type="button"
            onClick={() => onSelect(selected === id ? null : id)}
            aria-pressed={selected === id}
            className={clsx(
              'relative w-full text-left rounded-xl border p-2.5 transition-colors overflow-hidden',
              selected === id ? 'bg-white/[0.06]' : 'bg-[#0E1118] hover:bg-white/[0.03]',
              isLead ? 'border-transparent' : 'border-white/[0.06]',
            )}
            style={isLead ? { boxShadow: `inset 0 0 0 1.5px ${a.css}` } : undefined}
          >
            {isLead && (
              <motion.span
                layoutId="lead-glow"
                className="absolute inset-0 pointer-events-none"
                style={{ background: `radial-gradient(120% 80% at 0% 0%, ${a.css}22, transparent 60%)` }}
              />
            )}
            <div className="relative flex items-center gap-2.5">
              <AgentAvatar id={id} size={38} mood={snap?.state === 'working' ? 'focused' : snap?.bubble ? 'happy' : 'neutral'} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-white truncate">{a.name}</span>
                  {isLead && <span className="text-[9px] font-mono uppercase tracking-wider" style={{ color: a.css }}>on it</span>}
                </div>
                <p className="text-[10px] text-neutral-500 truncate">{a.role}</p>
              </div>
              <span className={clsx('px-1.5 py-0.5 rounded border text-[9px] font-mono uppercase shrink-0', chip.tone)}>{chip.label}</span>
            </div>
            <p className="relative mt-2 text-[11px] leading-snug text-neutral-300 line-clamp-2 min-h-[2.4em]" aria-live="polite">
              {snap?.bubble ? <span className="text-white">“{snap.bubble}”</span> : snap?.status ?? 'Starting up…'}
            </p>
          </button>
        </li>
      );
    })}
  </ul>
);
