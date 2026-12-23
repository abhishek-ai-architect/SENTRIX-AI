/**
 * The training pipeline as six plain steps for the stepper at the top of the Agent Floor:
 * Read → Learn → Detect → Simulate → Approve → Ready. Pure, so the page and tests share it.
 */
import type { ThreatPipelineRun } from '@/types';

export type StepState = 'todo' | 'active' | 'done' | 'waiting' | 'failed' | 'skipped';

export interface PipelineStage {
  key: 'read' | 'learn' | 'detect' | 'simulate' | 'approve' | 'ready';
  label: string;
  /** What happens in this step, for the tooltip and screen readers. */
  hint: string;
  state: StepState;
  /** Latest message of the step, in the pipeline's own words. */
  detail: string | null;
}

const STAGES: { key: PipelineStage['key']; label: string; hint: string; stages: string[] }[] = [
  { key: 'read', label: 'Read', hint: 'The Threat Analyst reads the document: chunks, embeddings, entities', stages: ['READ', 'INTAKE'] },
  { key: 'learn', label: 'Learn', hint: 'Attack techniques found in the document become threats', stages: ['DISCOVER', 'INDEX'] },
  { key: 'detect', label: 'Detect', hint: 'Detections are written, tested on normal traffic, and go live', stages: ['DETECT', 'REFINE'] },
  { key: 'simulate', label: 'Simulate', hint: 'A simulation is built from the detections and checked in the sandbox', stages: ['EMULATE', 'VERIFY'] },
  { key: 'approve', label: 'Approve', hint: 'An administrator approves the simulation before it can run', stages: ['AWAITING_APPROVAL', 'APPROVAL'] },
  { key: 'ready', label: 'Ready', hint: 'The threat can be simulated, and the team detects it live', stages: ['PUBLISHED'] },
];

export function pipelineStages(run: ThreatPipelineRun | null): PipelineStage[] {
  if (!run) return STAGES.map((s) => ({ key: s.key, label: s.label, hint: s.hint, state: 'todo', detail: null }));
  const steps = run.steps ?? [];
  const groupOf = (stage: string) => STAGES.findIndex((s) => s.stages.includes(stage));
  const lastIdx = steps.length ? groupOf(steps[steps.length - 1].stage) : -1;
  const reached = Math.max(-1, ...steps.map((s) => groupOf(s.stage)));
  const approved = steps.some((s) => s.stage === 'APPROVAL' && /approved/i.test(s.message));
  const rejected = steps.some((s) => s.stage === 'APPROVAL' && /rejected/i.test(s.message));
  const training = run.trigger === 'TRAINING';

  return STAGES.map((s, i) => {
    const own = steps.filter((x) => s.stages.includes(x.stage));
    const last = own[own.length - 1] ?? null;
    let state: StepState = 'todo';
    if (!training && i < 3) state = 'skipped';
    else if (s.key === 'ready') {
      state = approved || (run.status === 'DONE' && own.length > 0) ? 'done' : 'todo';
    } else if (s.key === 'approve') {
      if (approved) state = 'done';
      else if (rejected) state = 'failed';
      else if (run.status === 'AWAITING_APPROVAL' || last?.status === 'waiting') state = 'waiting';
    } else if (own.length) {
      const running = run.status === 'RUNNING' && i === lastIdx;
      if (running) state = 'active';
      else if (run.status === 'FAILED' && i === reached && last?.status === 'failed') state = 'failed';
      else state = 'done';
    } else if (i < reached) {
      state = 'done'; // a later step already ran (e.g. reading logged no step of its own)
    }
    return { key: s.key, label: s.label, hint: s.hint, state, detail: last?.message ?? null };
  });
}

/** "12 s", "1 min 4 s": how long the run has taken (to now while it runs). */
export function runDuration(run: ThreatPipelineRun | null, now = Date.now()): string | null {
  if (!run) return null;
  const start = Date.parse(run.created_at);
  const steps = run.steps ?? [];
  // the approval wait is the administrator's time, not the pipeline's
  const work = steps.filter((s) => s.stage !== 'APPROVAL');
  const end = run.status === 'RUNNING' ? now : Date.parse(work[work.length - 1]?.at ?? run.updated_at);
  const secs = Math.max(0, Math.round((end - start) / 1000));
  if (!Number.isFinite(secs)) return null;
  return secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`;
}
