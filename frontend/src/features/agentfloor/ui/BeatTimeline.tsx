import React, { useEffect, useRef } from 'react';
import { clsx } from 'clsx';
import { AlertTriangle, CheckCircle2, Loader2, ShieldQuestion, UserCheck } from 'lucide-react';
import { AGENTS } from '../agents';
import type { Beat } from '../storyboard';

const FAIL = new Set(['verify_fail', 'emulate_failed', 'refine_failed', 'failed', 'gave_up']);

function Icon({ beat }: { beat: Beat }) {
  if (beat.live) return <Loader2 className="w-3 h-3 animate-spin text-sky-300" aria-hidden />;
  if (FAIL.has(beat.kind) || (beat.kind === 'approval' && beat.data.decision === 'rejected')) return <AlertTriangle className="w-3 h-3 text-[#ff8a8b]" aria-hidden />;
  if (beat.kind === 'awaiting') return <ShieldQuestion className="w-3 h-3 text-[#fdd27a]" aria-hidden />;
  if (beat.kind === 'approval') return <UserCheck className="w-3 h-3 text-[#7fd98b]" aria-hidden />;
  return <CheckCircle2 className="w-3 h-3 text-neutral-500" aria-hidden />;
}

/** Every beat of the run, in order. The current one is highlighted; click one to replay from there. */
export const BeatTimeline: React.FC<{ beats: Beat[]; cursor: number; onPick: (index: number) => void }> = ({ beats, cursor, onPick }) => {
  const listRef = useRef<HTMLOListElement>(null);
  // keep the current step in view by scrolling the strip sideways only: scrollIntoView would also
  // scroll the page down to the timeline every time a new step arrives
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-index="${Math.min(cursor, beats.length - 1)}"]`);
    if (!list || !el || typeof list.scrollTo !== 'function') return;
    const left = el.offsetLeft - list.clientWidth / 2 + el.clientWidth / 2;
    list.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
  }, [cursor, beats.length]);

  if (beats.length === 0) {
    return <p className="text-[11px] text-neutral-500 px-1">No steps yet. Train a knowledge document to watch the agents work.</p>;
  }
  return (
    <ol ref={listRef} className="relative flex gap-1.5 overflow-x-auto pb-1.5 scroll-smooth" aria-label="Pipeline timeline">
      {beats.map((b, i) => {
        const agent = b.agent ? AGENTS[b.agent] : null;
        const current = i === cursor;
        const past = i < cursor;
        return (
          <li key={b.id} data-index={i} className="shrink-0">
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={current ? 'step' : undefined}
              title={b.narration}
              className={clsx(
                'group flex flex-col gap-1 w-[150px] rounded-lg border px-2 py-1.5 text-left transition-colors',
                current ? 'bg-white/[0.07] border-white/20' : 'bg-[#0E1118] border-white/[0.06] hover:border-white/15',
                !current && !past && 'opacity-70',
              )}
            >
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: agent?.css ?? '#a1a1aa' }} />
                <span className="text-[9.5px] font-mono uppercase text-neutral-500 truncate">{agent?.name ?? 'Administrator'}</span>
                <span className="ml-auto"><Icon beat={b} /></span>
              </div>
              <span className="text-[11px] font-medium text-neutral-200 leading-tight line-clamp-2">{b.title}</span>
              <span className="text-[9.5px] font-mono text-neutral-600">{new Date(b.at).toLocaleTimeString()}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
};
