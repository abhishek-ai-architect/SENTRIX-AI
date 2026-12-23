import React, { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { Check, Hourglass, Loader2, Minus, X } from 'lucide-react';
import type { ThreatPipelineRun } from '@/types';
import { pipelineStages, runDuration, type StepState } from '../stepper';

const TRIGGER: Record<ThreatPipelineRun['trigger'], string> = {
  TRAINING: 'Training', REBUILD: 'Rebuild with AI', REWRITE: 'AI rewrite', EDIT: 'Manual edit',
};

const DOT: Record<StepState, string> = {
  todo: 'border-white/15 bg-panel text-neutral-500',
  skipped: 'border-white/10 bg-panel text-neutral-600 border-dashed',
  active: 'border-indigo-400 bg-panel text-indigo-300 ring-4 ring-indigo-500/15',
  done: 'border-emerald-500 bg-emerald-500 text-on-accent',
  waiting: 'border-amber-400 bg-panel text-amber-300 ring-4 ring-amber-500/15',
  failed: 'border-red-500 bg-panel text-red-300',
};

const STATE_WORD: Record<StepState, string> = {
  todo: 'not started', skipped: 'not part of this run', active: 'in progress', done: 'done', waiting: 'waiting for you', failed: 'failed',
};

function Icon({ state, n }: { state: StepState; n: number }) {
  if (state === 'done') return <Check className="w-4 h-4" strokeWidth={3} aria-hidden />;
  if (state === 'active') return <Loader2 className="w-4 h-4 animate-spin" aria-hidden />;
  if (state === 'waiting') return <Hourglass className="w-3.5 h-3.5" aria-hidden />;
  if (state === 'failed') return <X className="w-4 h-4" strokeWidth={3} aria-hidden />;
  if (state === 'skipped') return <Minus className="w-3.5 h-3.5" aria-hidden />;
  return <span className="text-[12px] font-semibold">{n}</span>;
}

/** Where the latest training run is: six plain steps, with the run's name and how long it took. */
export const PipelineStepper: React.FC<{ run: ThreatPipelineRun | null }> = ({ run }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (run?.status !== 'RUNNING') return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [run?.status]);
  const stages = pipelineStages(run);
  const duration = runDuration(run, now);
  const title = run ? `${TRIGGER[run.trigger]} · ${run.document_title ?? run.threat_key ?? 'threat'}` : 'No training yet';

  return (
    <section aria-label="Training progress" className="rounded-2xl border border-white/[0.07] bg-panel px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-4">
        <h3 className="text-[13px] font-semibold text-white truncate">{title}</h3>
        <span className="text-[12px] text-neutral-400">
          {run ? (run.status === 'RUNNING' ? `Running · ${duration}` : `${run.status === 'FAILED' ? 'Failed after' : 'Took'} ${duration}`) : 'Upload a document in Knowledge Base to start'}
        </span>
      </div>
      <ol className="flex items-start" aria-label="Pipeline steps">
        {stages.map((s, i) => (
          <li key={s.key} className="flex-1 min-w-0 flex flex-col items-center relative" title={s.detail ? `${s.hint}\n\nLatest: ${s.detail}` : s.hint}>
            {i > 0 && (
              <span
                aria-hidden
                className={clsx('absolute top-4 right-1/2 w-full h-0.5 -translate-y-1/2', stages[i - 1].state === 'done' ? 'bg-emerald-500/70' : 'bg-white/10')}
              />
            )}
            <span className={clsx('relative z-10 grid place-items-center w-8 h-8 rounded-full border-2', DOT[s.state])}>
              <Icon state={s.state} n={i + 1} />
            </span>
            <span className={clsx('mt-2 text-[12px] font-medium', s.state === 'todo' || s.state === 'skipped' ? 'text-neutral-500' : 'text-neutral-100')}>
              {s.label}
            </span>
            <span className="sr-only">: {STATE_WORD[s.state]}</span>
          </li>
        ))}
      </ol>
    </section>
  );
};
