import React from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { clsx } from 'clsx';
import { KnowledgeDocument, KnowledgeStatus } from '@/types';
import { PIPELINE_STAGES, STATUS_META, stageIndex } from '../knowledgeUi';

export const KnowledgeStatusBadge: React.FC<{ status: KnowledgeStatus; progress?: number }> = ({
  status,
  progress,
}) => {
  const meta = STATUS_META[status] ?? STATUS_META.DRAFT;
  return (
    <span
      title={meta.description}
      className={clsx(
        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono uppercase tracking-wider',
        meta.className
      )}
    >
      {(status === 'PROCESSING' || status === 'QUEUED') && <Loader2 className="w-3 h-3 animate-spin" />}
      {status === 'INDEXED' && <Check className="w-3 h-3" />}
      {status === 'FAILED' && <AlertTriangle className="w-3 h-3" />}
      {meta.label}
      {status === 'PROCESSING' && progress != null ? ` ${progress}%` : ''}
    </span>
  );
};

/** Compact bar used on document cards. */
export const TrainingBar: React.FC<{ doc: KnowledgeDocument }> = ({ doc }) => {
  const stage = PIPELINE_STAGES.find((s) => s.key === doc.training_stage);
  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex justify-between text-[10px] font-mono text-neutral-400">
        <span>{doc.status === 'QUEUED' ? 'Queued for training' : stage ? stage.hint : 'Starting…'}</span>
        <span>{doc.training_progress}%</span>
      </div>
      <div
        className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={doc.training_progress}
        aria-label={`Training ${doc.title}`}
      >
        <motion.div
          className="h-full rounded-full progress-stripes"
          initial={false}
          animate={{ width: `${Math.max(doc.training_progress, doc.status === 'QUEUED' ? 3 : 5)}%` }}
          transition={{ type: 'spring', stiffness: 80, damping: 20 }}
        />
      </div>
    </div>
  );
};

/** Full stage stepper (modal + detail page). */
export const TrainingStepper: React.FC<{ doc: KnowledgeDocument }> = ({ doc }) => {
  const current = stageIndex(doc.training_stage);
  const failed = doc.status === 'FAILED';
  return (
    <div className="space-y-4">
      <ol className="grid grid-cols-5 gap-2" aria-label="Training pipeline stages">
        {PIPELINE_STAGES.map((stage, i) => {
          const done = doc.status === 'INDEXED' || i < current;
          const active = !failed && i === current && doc.status !== 'INDEXED';
          const errored = failed && i === Math.max(current, 0);
          return (
            <li key={stage.key} className="flex flex-col items-center gap-1.5 text-center" title={stage.hint}>
              <span
                className={clsx(
                  'w-8 h-8 rounded-full flex items-center justify-center border text-xs font-mono transition-colors',
                  done && 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300',
                  active && 'bg-indigo-500/20 border-indigo-400 text-indigo-200 shadow-[0_0_12px_rgba(99,102,241,0.5)]',
                  errored && 'bg-red-500/15 border-red-500/50 text-red-300',
                  !done && !active && !errored && 'bg-white/[0.03] border-white/[0.08] text-neutral-500'
                )}
              >
                {done ? (
                  <Check className="w-4 h-4" />
                ) : active ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : errored ? (
                  <AlertTriangle className="w-4 h-4" />
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={clsx(
                  'text-[10px] font-mono uppercase tracking-wider',
                  done ? 'text-emerald-300' : active ? 'text-indigo-200' : 'text-neutral-500'
                )}
              >
                {stage.label}
              </span>
            </li>
          );
        })}
      </ol>
      {doc.status !== 'DRAFT' && <TrainingBar doc={doc} />}
      {failed && doc.training_error && (
        <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5" role="alert">
          {doc.training_error}
        </p>
      )}
    </div>
  );
};
