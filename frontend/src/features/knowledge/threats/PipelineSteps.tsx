import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, Building2, CheckCircle2, Circle, Clock, Loader2, ShieldQuestion } from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '@/services/api/apiClient';
import type { PipelineStep, ThreatPipelineRun } from '@/types';
import { useAuthStore } from '@/stores/authStore';
import { StopTrainingButton } from '../components/StopTrainingButton';

/** The stages a training run goes through, in order. */
export const PIPELINE_STAGES: { key: string; label: string; hint: string }[] = [
  { key: 'READ', label: 'Reading', hint: 'The document is chunked, embedded, mapped into the graph and indexed' },
  { key: 'DISCOVER', label: 'Threat Analyst', hint: 'Finds the attack techniques the document teaches' },
  { key: 'DETECT', label: 'Detections', hint: 'Validated detection logic goes live automatically' },
  { key: 'EMULATE', label: 'Emulation Engineer', hint: 'Writes code that simulates the attack telemetry' },
  { key: 'VERIFY', label: 'Verifier', hint: 'Runs the code in the sandbox and checks the result' },
  { key: 'AWAITING_APPROVAL', label: 'Your approval', hint: 'An administrator reviews the code and its output' },
  { key: 'PUBLISHED', label: 'Published', hint: 'Simulators can run the approved emulation' },
];

const STAGE_INDEX: Record<string, number> = Object.fromEntries(PIPELINE_STAGES.map((s, i) => [s.key, i]));
STAGE_INDEX.APPROVAL = STAGE_INDEX.PUBLISHED;
STAGE_INDEX.FAILED = -1;

const TRIGGER_LABEL: Record<ThreatPipelineRun['trigger'], string> = {
  TRAINING: 'Training',
  REBUILD: 'Rebuild',
  REWRITE: 'AI rewrite',
  EDIT: 'Manual edit',
};

const RUN_STATUS: Record<ThreatPipelineRun['status'], { label: string; tone: string }> = {
  RUNNING: { label: 'Running', tone: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  AWAITING_APPROVAL: { label: 'Awaiting approval', tone: 'text-[#fdd27a] border-[#fbb315]/40 bg-[#fbb315]/10' },
  DONE: { label: 'Done', tone: 'text-[#7fd98b] border-[#0aac23]/40 bg-[#0aac23]/10' },
  FAILED: { label: 'Failed', tone: 'text-[#ff8a8b] border-[#dc3c3d]/40 bg-[#dc3c3d]/10' },
  CANCELLED: { label: 'Stopped · rolled back', tone: 'text-neutral-300 border-white/15 bg-white/[0.04]' },
};

/** Latest status per stage, from the step log. */
function stageStates(steps: PipelineStep[]): Record<string, PipelineStep['status']> {
  const out: Record<string, PipelineStep['status']> = {};
  for (const s of steps) {
    const key = s.stage === 'APPROVAL' ? 'AWAITING_APPROVAL' : s.stage === 'INDEX' ? 'READ' : s.stage;
    out[key] = s.status;
  }
  return out;
}

const StepIcon: React.FC<{ status?: string }> = ({ status }) => {
  if (status === 'done') return <CheckCircle2 className="w-3.5 h-3.5 text-[#7fd98b]" aria-hidden />;
  if (status === 'failed') return <AlertTriangle className="w-3.5 h-3.5 text-[#ff8a8b]" aria-hidden />;
  if (status === 'running') return <Loader2 className="w-3.5 h-3.5 text-sky-300 animate-spin" aria-hidden />;
  if (status === 'waiting') return <ShieldQuestion className="w-3.5 h-3.5 text-[#fdd27a]" aria-hidden />;
  if (status === 'queued') return <Clock className="w-3.5 h-3.5 text-neutral-400" aria-hidden />;
  return <Circle className="w-3.5 h-3.5 text-neutral-600" aria-hidden />;
};

export const PipelineRunCard: React.FC<{ run: ThreatPipelineRun; compact?: boolean }> = ({ run, compact }) => {
  const role = useAuthStore((s) => s.user?.role);
  const canStop = role === 'admin' || role === 'analyst';
  const states = stageStates(run.steps);
  if (run.status === 'DONE' && (run.summary.emulation_ids?.length ?? 0) > 0) states.PUBLISHED = 'done';
  const status = RUN_STATUS[run.status];
  const steps = compact ? run.steps.slice(-4) : run.steps;
  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#0E1118] p-3" data-testid="pipeline-run">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-white">{TRIGGER_LABEL[run.trigger]}</span>
        {run.document_title && run.document_id && (
          <Link to={`/knowledge/${run.document_id}`} className="text-[11px] text-indigo-300 hover:text-indigo-200 truncate max-w-[260px]">
            {run.document_title}
          </Link>
        )}
        {run.threat_key && <span className="text-[10px] font-mono text-neutral-400">{run.threat_key}</span>}
        <span className={clsx('ml-auto px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase', status.tone)}>{status.label}</span>
        <span className="text-[10px] font-mono text-neutral-600">{new Date(run.updated_at).toLocaleString()}</span>
        <Link
          to={`/knowledge/agents?run=${run.id}`}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-indigo-500/30 bg-indigo-500/10 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/20"
        >
          <Building2 className="w-3 h-3" aria-hidden />
          {run.status === 'RUNNING' ? 'Watch live in 3D' : 'Replay in 3D'}
        </Link>
        {run.status === 'RUNNING' && run.trigger === 'TRAINING' && run.document_id && canStop && (
          <StopTrainingButton documentId={run.document_id} title={run.document_title ?? 'this document'} />
        )}
      </div>

      <ol className="mt-3 grid grid-cols-3 md:grid-cols-6 gap-1.5" aria-label="Pipeline stages">
        {PIPELINE_STAGES.map((stage) => {
          const st = states[stage.key];
          return (
            <li
              key={stage.key}
              title={stage.hint}
              className={clsx(
                'flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[10px]',
                st === 'done' && 'border-[#0aac23]/30 bg-[#0aac23]/[0.06] text-neutral-200',
                st === 'failed' && 'border-[#dc3c3d]/40 bg-[#dc3c3d]/[0.08] text-neutral-200',
                st === 'running' && 'border-sky-500/30 bg-sky-500/[0.06] text-neutral-200',
                st === 'waiting' && 'border-[#fbb315]/40 bg-[#fbb315]/[0.08] text-neutral-100',
                (!st || st === 'queued') && 'border-white/[0.06] text-neutral-500'
              )}
            >
              <StepIcon status={st} />
              <span className="truncate">{stage.label}</span>
            </li>
          );
        })}
      </ol>

      {run.summary.new_threats && run.summary.new_threats.length > 0 && (
        <p className="mt-2 text-[11px] text-emerald-300">
          New threat{run.summary.new_threats.length === 1 ? '' : 's'} learned: {run.summary.new_threats.join(', ')}
        </p>
      )}

      {steps.length > 0 && (
        <ul className="mt-2 space-y-1" aria-label="Pipeline log">
          {steps.map((s, i) => (
            <li key={`${s.at}-${i}`} className="flex items-start gap-2 text-[11px] leading-snug">
              {/* Only the newest step of a running pipeline spins; older "running" lines are history. */}
              <StepIcon status={s.status === 'running' && (i < steps.length - 1 || run.status !== 'RUNNING') ? undefined : s.status} />
              <span className="font-mono text-[10px] text-neutral-600 shrink-0 w-[62px]">{new Date(s.at).toLocaleTimeString()}</span>
              <span className="text-neutral-300">
                {s.threat && <span className="font-mono text-[10px] text-indigo-300 mr-1">{s.threat}</span>}
                {s.message}
              </span>
            </li>
          ))}
        </ul>
      )}
      {run.status === 'AWAITING_APPROVAL' && (
        <Link
          to={`/knowledge/detections?tab=threats${run.threat_key ? `&threat=${encodeURIComponent(run.threat_key)}` : '&filter=pending'}`}
          className="mt-2 inline-block text-[11px] font-medium text-[#fdd27a] hover:text-white"
        >
          Review and approve the emulation →
        </Link>
      )}
    </div>
  );
};

/** Pipeline runs, polled quickly while one is still running. */
export function usePipelineRuns(params: { document_id?: string; threat_id?: string; limit?: number }, enabled = true) {
  return useQuery({
    queryKey: ['pipelineRuns', params],
    queryFn: () => api.getPipelineRuns(params),
    enabled,
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => r.status === 'RUNNING') ? 2000 : 15000),
  });
}

/** The threat pipeline of one knowledge document (training → emulation → approval). */
export const DocumentPipeline: React.FC<{ documentId: string }> = ({ documentId }) => {
  const { data: runs = [] } = usePipelineRuns({ document_id: documentId, limit: 3 });
  if (runs.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby="doc-pipeline-title">
      <h3 id="doc-pipeline-title" className="text-sm font-semibold text-white">
        Threat pipeline
      </h3>
      <p className="text-[11px] text-neutral-500">
        What training learned from this document: new threats, live detections, and the attack emulations the AI wrote.
        Emulation code runs in the simulators only after an administrator approves it.
      </p>
      <PipelineRunCard run={runs[0]} />
    </section>
  );
};
