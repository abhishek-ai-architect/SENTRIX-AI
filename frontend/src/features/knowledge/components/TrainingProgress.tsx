import React from 'react';
import { AnimatePresence, motion, useReducedMotion, type TargetAndTransition } from 'framer-motion';
import {
  AlertTriangle,
  Binary,
  BrainCircuit,
  Check,
  DatabaseZap,
  Layers,
  Loader2,
  Network,
  ScanSearch,
  Scissors,
  type LucideIcon,
} from 'lucide-react';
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
        <span>
          {doc.status === 'QUEUED'
            ? 'Queued for training'
            : doc.status === 'INDEXED'
              ? 'Training complete'
              : doc.status === 'FAILED'
                ? 'Training failed'
                : stage
                  ? stage.hint
                  : 'Starting…'}
        </span>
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

type StageState = 'done' | 'active' | 'error' | 'pending';

const STAGE_ICONS: Record<string, LucideIcon> = {
  CHUNKING: Scissors,
  EMBEDDING: Binary,
  EXTRACTING: ScanSearch,
  LEARNING: BrainCircuit,
  GRAPH: Network,
  INDEXING: DatabaseZap,
};

/** Each stage's icon gets its own "working" motion while it runs. */
const ICON_MOTION: Record<string, TargetAndTransition> = {
  CHUNKING: { rotate: [0, -18, 0, -18, 0], transition: { duration: 1.1, repeat: Infinity, ease: 'easeInOut' } },
  EMBEDDING: { opacity: [1, 0.45, 1], scale: [1, 0.9, 1], transition: { duration: 0.9, repeat: Infinity } },
  EXTRACTING: { x: [-2, 2, -2], y: [0, -1.5, 0], transition: { duration: 1.4, repeat: Infinity, ease: 'easeInOut' } },
  LEARNING: { scale: [1, 1.14, 1], transition: { duration: 1.2, repeat: Infinity, ease: 'easeInOut' } },
  GRAPH: { rotate: [0, 360], transition: { duration: 4, repeat: Infinity, ease: 'linear' } },
  INDEXING: { y: [0, -2.5, 0], transition: { duration: 0.8, repeat: Infinity, ease: 'easeInOut' } },
};

const NODE_STYLE: Record<StageState, string> = {
  done: 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300 shadow-[0_0_18px_rgba(16,185,129,0.25)]',
  active: 'border-transparent text-indigo-100 shadow-[0_0_22px_rgba(99,102,241,0.55)]',
  error: 'bg-red-500/15 border-red-500/60 text-red-300',
  pending: 'bg-white/[0.03] border-white/[0.08] text-neutral-500',
};

const STATE_TEXT: Record<StageState, string> = {
  done: 'Complete',
  active: 'Running',
  error: 'Failed',
  pending: 'Waiting',
};

/** Connector between stage i and i+1: fills when stage i completes, streams while it runs. */
const StageConnector: React.FC<{ state: StageState; reduce: boolean }> = ({ state, reduce }) => (
  <div
    aria-hidden
    className="absolute top-6 left-[calc(50%+30px)] right-[calc(-50%+30px)] h-[3px] -translate-y-1/2 rounded-full bg-white/[0.07] overflow-hidden"
  >
    <motion.div
      className={clsx(
        'absolute inset-0 origin-left rounded-full',
        state === 'error' ? 'bg-red-500/60' : 'bg-gradient-to-r from-emerald-400 to-emerald-300'
      )}
      initial={false}
      animate={{ scaleX: state === 'done' ? 1 : 0 }}
      transition={{ duration: reduce ? 0 : 0.7, ease: [0.22, 1, 0.36, 1] }}
    />
    {state === 'active' && (
      <>
        <div className="absolute inset-0 bg-gradient-to-r from-indigo-500/50 to-indigo-500/10" />
        {!reduce &&
          [0, 0.5].map((delay) => (
            <motion.span
              key={delay}
              className="absolute top-0 h-full w-8 rounded-full bg-gradient-to-r from-transparent via-indigo-200 to-transparent"
              initial={{ left: '-20%' }}
              animate={{ left: '110%' }}
              transition={{ duration: 1.3, repeat: Infinity, ease: 'easeInOut', delay }}
            />
          ))}
      </>
    )}
    {state === 'done' && !reduce && (
      <motion.span
        key="flash"
        className="absolute top-0 h-full w-10 bg-gradient-to-r from-transparent via-white/80 to-transparent"
        initial={{ left: '-25%' }}
        animate={{ left: '110%' }}
        transition={{ duration: 0.9, delay: 0.3, ease: 'easeOut' }}
      />
    )}
  </div>
);

const StageNode: React.FC<{ stageKey: string; state: StageState; index: number; reduce: boolean }> = ({
  stageKey,
  state,
  index,
  reduce,
}) => {
  const Icon = STAGE_ICONS[stageKey] ?? Layers;
  return (
    <div className="relative w-12 h-12">
      {state === 'active' && !reduce && (
        <>
          {/* pulsing halo */}
          <motion.span
            aria-hidden
            className="absolute inset-0 rounded-full bg-indigo-500/30"
            animate={{ scale: [1, 1.55], opacity: [0.55, 0] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
          />
          {/* spinning gradient ring */}
          <motion.span
            aria-hidden
            className="absolute -inset-[2px] rounded-full"
            style={{ background: 'conic-gradient(from 0deg, #818cf8, #22d3ee, transparent 70%, #818cf8)' }}
            animate={{ rotate: 360 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
          />
        </>
      )}
      {state === 'active' && reduce && <span aria-hidden className="absolute -inset-[2px] rounded-full bg-indigo-400" />}
      <motion.span
        className={clsx(
          'relative w-12 h-12 rounded-full flex items-center justify-center border-2 transition-colors duration-500',
          state === 'active' ? 'bg-[#1b2034]' : '',
          NODE_STYLE[state]
        )}
        initial={false}
        animate={state === 'done' && !reduce ? { scale: [1, 1.15, 1] } : { scale: 1 }}
        transition={{ duration: 0.45 }}
      >
        {state === 'error' ? (
          <AlertTriangle className="w-5 h-5" />
        ) : (
          <motion.span
            className="flex"
            animate={state === 'active' && !reduce ? ICON_MOTION[stageKey] : { rotate: 0, scale: 1, x: 0, y: 0, opacity: 1 }}
          >
            <Icon className="w-5 h-5" strokeWidth={state === 'pending' ? 1.6 : 2} />
          </motion.span>
        )}
      </motion.span>
      {/* completion badge */}
      <AnimatePresence>
        {state === 'done' && (
          <motion.span
            key="check"
            className="absolute -right-1 -bottom-1 w-5 h-5 rounded-full bg-emerald-500 text-[#0b0f17] flex items-center justify-center ring-2 ring-[#151924]"
            initial={reduce ? false : { scale: 0, rotate: -90 }}
            animate={{ scale: 1, rotate: 0 }}
            exit={{ scale: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 18 }}
          >
            <Check className="w-3 h-3" strokeWidth={3} />
          </motion.span>
        )}
      </AnimatePresence>
      {state === 'pending' && (
        <span className="absolute -right-1 -bottom-1 w-5 h-5 rounded-full bg-[#1d2230] border border-white/[0.08] text-[9px] font-mono text-neutral-500 flex items-center justify-center">
          {index + 1}
        </span>
      )}
    </div>
  );
};

/** Full stage stepper (modal + detail page): every stage on one line, joined by live connectors. */
export const TrainingStepper: React.FC<{ doc: KnowledgeDocument }> = ({ doc }) => {
  const reduce = !!useReducedMotion();
  const current = stageIndex(doc.training_stage);
  const failed = doc.status === 'FAILED';
  const indexed = doc.status === 'INDEXED';
  const errorAt = failed ? Math.max(current, 0) : -1;
  const stateOf = (i: number): StageState => {
    if (indexed || i < current) return 'done';
    if (failed && i === errorAt) return 'error';
    if (!failed && i === current) return 'active';
    return 'pending';
  };
  const activeStage = !failed && !indexed && current >= 0 ? PIPELINE_STAGES[current] : undefined;
  const ActiveIcon = activeStage ? STAGE_ICONS[activeStage.key] ?? Layers : undefined;
  const doneCount = indexed ? PIPELINE_STAGES.length : Math.max(current, 0);

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto -mx-1 px-1">
        <ol className="flex items-start min-w-[520px] pt-1" aria-label="Training pipeline stages">
          {PIPELINE_STAGES.map((stage, i) => {
            const state = stateOf(i);
            return (
              <li
                key={stage.key}
                className="relative flex-1 flex flex-col items-center gap-2 text-center"
                title={stage.hint}
                aria-current={state === 'active' ? 'step' : undefined}
                data-state={state}
              >
                {i < PIPELINE_STAGES.length - 1 && <StageConnector state={state} reduce={reduce} />}
                <StageNode stageKey={stage.key} state={state} index={i} reduce={reduce} />
                <div className="flex flex-col items-center gap-0.5">
                  <span
                    className={clsx(
                      'text-[11px] font-mono uppercase tracking-wider transition-colors',
                      state === 'done' && 'text-emerald-300',
                      state === 'active' && 'text-indigo-100',
                      state === 'error' && 'text-red-300',
                      state === 'pending' && 'text-neutral-500'
                    )}
                  >
                    {stage.label}
                  </span>
                  <span
                    className={clsx(
                      'text-[9px] font-mono uppercase tracking-widest',
                      state === 'active' ? 'text-indigo-300/80' : 'text-neutral-600'
                    )}
                  >
                    {STATE_TEXT[state]}
                    {state === 'active' && !reduce && <span className="inline-block w-3 text-left animate-pulse">…</span>}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {activeStage && ActiveIcon ? (
          <motion.div
            key={activeStage.key}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.25 }}
            className="flex items-center gap-3 rounded-xl border border-indigo-500/25 bg-indigo-500/[0.07] px-3.5 py-2.5"
          >
            <ActiveIcon className="w-4 h-4 text-indigo-300 shrink-0" />
            <p className="text-xs text-neutral-300 flex-1 min-w-0">
              <span className="font-mono uppercase tracking-wider text-indigo-200 mr-2">
                Step {current + 1}/{PIPELINE_STAGES.length} · {activeStage.label}
              </span>
              {activeStage.hint}
            </p>
            <span className="text-[10px] font-mono text-neutral-500 shrink-0">{doneCount} done</span>
          </motion.div>
        ) : indexed ? (
          <motion.div
            key="indexed"
            initial={reduce ? false : { opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3.5 py-2.5 text-xs text-emerald-200"
          >
            <Check className="w-4 h-4" /> All {PIPELINE_STAGES.length} stages complete. The document is live for agents.
          </motion.div>
        ) : doc.status === 'QUEUED' ? (
          <motion.div
            key="queued"
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3.5 py-2.5 text-xs text-neutral-400"
          >
            <Loader2 className="w-4 h-4 animate-spin" /> Queued: waiting for a training worker to pick it up…
          </motion.div>
        ) : null}
      </AnimatePresence>

      {doc.status !== 'DRAFT' && <TrainingBar doc={doc} />}
      {failed && doc.training_error && (
        <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5" role="alert">
          {doc.training_error}
        </p>
      )}
    </div>
  );
};
