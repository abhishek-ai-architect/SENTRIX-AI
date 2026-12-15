/**
 * Storyboard: turns a pipeline run's step log into "beats", one per thing an agent actually did.
 *
 * Beats are pure data. The 3D director animates them, the timeline lists them, and the narration
 * explains them. `deriveBoard` computes the office's visible facts (sticky notes, live detections,
 * verdicts, the approval tray) for any point in the story, so a replay can jump anywhere.
 */
import type { PipelineStep, ThreatPipelineRun, ThreatSummary } from '@/types';
import type { AgentId } from './agents';

export type BeatKind =
  | 'intake'
  | 'read'
  | 'discover_start'
  | 'discover_done'
  | 'detect_done'
  | 'handoff'
  | 'request'
  | 'emulate_start'
  | 'emulate_done'
  | 'emulate_failed'
  | 'verify_start'
  | 'verify_pass'
  | 'verify_fail'
  | 'gave_up'
  | 'refine_start'
  | 'refine_done'
  | 'refine_failed'
  | 'awaiting'
  | 'approval'
  | 'published'
  | 'failed'
  | 'note';

export interface Check {
  name: string;
  status: 'pass' | 'fail' | 'skip' | string;
  detail?: string;
}

export type ReadPhase = 'open' | 'chunk' | 'embed' | 'extract' | 'graph' | 'index';

export interface BeatData {
  document?: string;
  /** Document reading (READ / INDEX steps). */
  phase?: ReadPhase;
  pages?: number;
  chunks?: number;
  tokens?: number;
  headings?: string[];
  model?: string;
  entities?: number;
  relations?: number;
  patterns?: number;
  method?: string;
  sample?: string[];
  newThreats?: string[];
  knownThreats?: string[];
  names?: Record<string, string>;
  detections?: { key: string; count: number }[];
  targets?: number;
  attempt?: number;
  mode?: 'build' | 'rewrite' | 'verify' | string;
  surface?: string;
  instruction?: string;
  by?: string;
  codePreview?: string;
  lines?: number;
  summary?: string;
  checks?: Check[];
  failure?: string | null;
  recall?: number | null;
  falseAlarmRate?: number | null;
  records?: number | null;
  faithfulness?: number | null;
  missed?: number;
  added?: number;
  rejected?: number;
  ruleNames?: string[];
  decision?: 'approved' | 'rejected' | string;
  version?: number;
  emulationName?: string;
  detail?: string;
}

export interface Beat {
  id: string;
  index: number;
  kind: BeatKind;
  /** The agent who performs the beat (null: the office as a whole, e.g. a human decision). */
  agent: AgentId | null;
  threat: string | null;
  at: string;
  status: PipelineStep['status'];
  /** Short title for the timeline. */
  title: string;
  /** Plain-language explanation of what is happening and why. */
  narration: string;
  data: BeatData;
  /** The beat is still in progress (the newest step of a running pipeline). */
  live: boolean;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const strs = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

function attemptOf(step: PipelineStep): number | undefined {
  return num(step.data?.attempt) ?? (Number(/Attempt (\d+)/.exec(step.message)?.[1]) || undefined);
}

/** Older runs have no structured data: recover what we can from the message. */
function parseChecks(step: PipelineStep): Check[] | undefined {
  const raw = step.data?.checks;
  if (Array.isArray(raw)) {
    return raw
      .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
      .map((c) => ({ name: String(c.name ?? ''), status: String(c.status ?? ''), detail: str(c.detail) }));
  }
  const m = /^Verified: (.*)$/.exec(step.message);
  if (m) {
    return m[1].split(';').map((part) => {
      const [name, status] = part.trim().split(/\s+/);
      return { name, status: status ?? 'pass' };
    });
  }
  return undefined;
}

function scoreOf(step: PipelineStep, key: string): number | null {
  const score = step.data?.score as Record<string, unknown> | undefined;
  return num(score?.[key]) ?? null;
}

const pct = (v: number | null | undefined) => (v == null ? '' : `${Math.round(v * 100)}%`);

function threatList(keys: string[] | undefined, names?: Record<string, string>): string {
  if (!keys || keys.length === 0) return '';
  return keys.map((k) => names?.[k] ?? k).join(', ');
}

function readData(phase: ReadPhase, d: Record<string, unknown>, title?: string | null): BeatData {
  return {
    phase,
    document: str(d.document) ?? title ?? undefined,
    pages: num(d.pages),
    chunks: num(d.chunks),
    tokens: num(d.tokens),
    headings: strs(d.headings),
    model: str(d.model),
    entities: num(d.entities),
    relations: num(d.relations),
    patterns: num(d.patterns),
    method: str(d.method),
    sample: strs(d.sample),
  };
}

function readBeat(phase: ReadPhase, d: Record<string, unknown>, title: string | null | undefined, message: string): { title: string; narration: string } {
  const n = (k: string) => num(d[k]) ?? 0;
  switch (phase) {
    case 'open':
      return {
        title: 'Opening the document',
        narration: `The Threat Analyst opens ${title ? `"${title}"` : 'the document'}${num(d.pages) ? ` (${d.pages} pages)` : ''} and starts reading it for the knowledge base.`,
      };
    case 'chunk':
      return {
        title: `Split into ${n('chunks')} chunks`,
        narration: `The document is cut into ${n('chunks')} passages (${n('tokens').toLocaleString()} tokens), following its headings, so each idea can be found and cited on its own.`,
      };
    case 'embed':
      return {
        title: `Embedded ${n('chunks')} chunks`,
        narration: `Each passage is turned into a vector with the local embedding model${str(d.model) ? ` (${d.model})` : ''}, so agents can search the document by meaning.`,
      };
    case 'extract':
      return {
        title: `${n('entities')} entities · ${n('relations')} links`,
        narration: `The analyst marks up the entities (techniques, tools, indicators, assets) and how they relate: ${n('entities')} entities and ${n('relations')} relationships.`,
      };
    case 'graph':
      return {
        title: 'Knowledge graph updated',
        narration: `The findings are merged into the knowledge graph: ${n('entities')} nodes, ${n('relations')} edges and ${n('patterns')} detection patterns.`,
      };
    case 'index':
      return {
        title: 'Filed in the knowledge base',
        narration: 'The document is indexed: every agent and the SOC Assistant can now retrieve and cite it.',
      };
    default:
      return { title: 'Reading', narration: message };
  }
}

/** One beat per meaningful step; some steps (generic "running" markers) are folded away. */
export function buildStoryboard(run: ThreatPipelineRun | null | undefined): Beat[] {
  if (!run) return [];
  const beats: Beat[] = [];
  const steps = run.steps ?? [];
  const push = (b: Omit<Beat, 'id' | 'index' | 'live'>) => {
    beats.push({ ...b, id: `${beats.length}-${b.kind}-${b.at}`, index: beats.length, live: false });
  };

  if (run.trigger === 'TRAINING') {
    push({
      kind: 'intake',
      agent: 'analyst',
      threat: null,
      at: run.created_at,
      status: 'done',
      title: 'Document arrives',
      narration: `A training document${run.document_title ? ` ("${run.document_title}")` : ''} lands in the intake tray. The Threat Analyst collects it.`,
      data: { document: run.document_title ?? undefined },
    });
  }

  steps.forEach((step, i) => {
    const d = step.data ?? {};
    const base = { threat: step.threat, at: step.at, status: step.status };
    const failed = step.status === 'failed';
    switch (step.stage) {
      case 'READ':
      case 'INDEX': {
        const phase = (str(d.phase) ?? (step.stage === 'INDEX' ? 'index' : 'open')) as ReadPhase;
        push({ ...base, kind: 'read', agent: 'analyst', ...readBeat(phase, d, run.document_title, step.message), data: readData(phase, d, run.document_title) });
        break;
      }
      case 'DISCOVER': {
        if (step.status === 'running') {
          push({
            ...base,
            kind: 'discover_start',
            agent: 'analyst',
            title: 'Reading the document',
            narration:
              'The Threat Analyst reads the document and looks for attack techniques: how the attack works, what it looks like in logs, and which MITRE technique it maps to.',
            data: { document: run.document_title ?? undefined },
          });
        } else {
          const newThreats = strs(d.new) ?? run.summary.new_threats ?? [];
          const knownThreats = strs(d.known) ?? run.summary.known_threats ?? [];
          const names = (d.names && typeof d.names === 'object' ? d.names : undefined) as Record<string, string> | undefined;
          const found = newThreats.length + knownThreats.length;
          push({
            ...base,
            kind: 'discover_done',
            agent: 'analyst',
            title: newThreats.length ? `Learned ${threatList(newThreats, names)}` : found ? 'Known threats described' : 'No attacks found',
            narration: newThreats.length
              ? `New threat${newThreats.length > 1 ? 's' : ''} learned: ${threatList(newThreats, names)}. The analyst pins each one on the threat board so the team can start on it.`
              : found
                ? `The document describes threats SENTRIX already knows (${threatList(knownThreats, names)}). Their profiles are enriched with the new evidence.`
                : 'The analyst found no attack technique in this document, so there is nothing new to detect or emulate.',
            data: { newThreats, knownThreats, names, detail: step.message },
          });
        }
        break;
      }
      case 'DETECT': {
        let detections = Array.isArray(d.threats)
          ? (d.threats as { key: string; count: number }[])
          : [...step.message.matchAll(/([A-Z0-9_]+) \((\d+)\)/g)].map((m) => ({ key: m[1], count: Number(m[2]) }));
        detections = detections.filter((x) => x && x.key);
        const total = detections.reduce((n, x) => n + (x.count || 0), 0);
        push({
          ...base,
          kind: 'detect_done',
          agent: 'detection',
          title: `${total} detection${total === 1 ? '' : 's'} live`,
          narration: total
            ? `The Detection Engineer turns the threats into detection logic (log signatures, indicators, thresholds). Each one is tested against normal traffic first; ${total} passed and are now live on every log and event.`
            : 'No detection survived validation against normal traffic, so nothing new went live.',
          data: { detections },
        });
        break;
      }
      case 'EMULATE': {
        const mode = str(d.mode) ?? (step.status === 'queued' && /asked the AI/.test(step.message) ? 'rewrite' : undefined);
        if (step.status === 'queued') {
          const instruction = str(d.instruction) ?? /asked the AI: (.*)$/.exec(step.message)?.[1];
          push({
            ...base,
            kind: 'request',
            agent: 'engineer',
            title: mode === 'rewrite' ? 'Rewrite requested' : 'Rebuild requested',
            narration:
              mode === 'rewrite'
                ? `An administrator asked the AI to rewrite the emulation: "${instruction ?? ''}". The Emulation Engineer gathers the threat profile, detections, current code and last results itself.`
                : 'An administrator asked for the emulation to be rebuilt from scratch.',
            data: { mode: mode ?? 'build', instruction, by: str(d.by) },
          });
        } else if (!step.threat) {
          const targets = Number(/^(\d+) emulation/.exec(step.message)?.[1] ?? 0);
          push({
            ...base,
            kind: failed ? 'failed' : targets ? 'handoff' : 'note',
            agent: failed ? null : 'analyst',
            title: failed ? 'Build could not start' : targets ? `${targets} emulation${targets > 1 ? 's' : ''} to build` : 'Nothing to emulate',
            narration: failed
              ? step.message
              : targets
                ? 'The analyst hands each new threat over to the Emulation Engineer, who will write code that simulates its telemetry.'
                : 'Every threat in this document already has an emulation, so no new code is needed.',
            data: { targets, detail: step.message },
          });
        } else if (step.status === 'running') {
          const attempt = attemptOf(step);
          const rewrite = mode === 'rewrite';
          const edited = mode === 'verify' && attempt === 1;
          push({
            ...base,
            kind: 'emulate_start',
            agent: edited ? 'judge' : 'engineer',
            title: edited ? 'Admin edit received' : `${rewrite ? 'Rewriting' : 'Writing'} code · attempt ${attempt ?? 1}`,
            narration: edited
              ? "An administrator edited the code by hand. It is verified once, as written; the AI does not change it."
              : rewrite
                ? `The Emulation Engineer rewrites the code from the admin's short instruction${d.has_feedback ? ", using the Judge's feedback from the last attempt" : ''}.`
                : d.has_feedback || (attempt ?? 1) > 1
                  ? `Attempt ${attempt}: the Emulation Engineer fixes the code using the Judge's feedback.`
                  : 'The Emulation Engineer writes a generate(ctx) module. It may only produce synthetic lab telemetry through the SDK; it never sends real traffic.',
            data: { attempt, mode, surface: str(d.surface), instruction: str(d.instruction) },
          });
        } else if (step.status === 'done') {
          push({
            ...base,
            kind: 'emulate_done',
            agent: 'engineer',
            title: `Code ready · ${num(d.lines) ?? '?'} lines`,
            narration: 'The code is written. The engineer carries it to the Judge for a sandbox run.',
            data: {
              attempt: attemptOf(step),
              mode,
              codePreview: str(d.code_preview),
              lines: num(d.lines),
              summary: str(d.summary),
            },
          });
        } else if (failed) {
          push({
            ...base,
            kind: 'emulate_failed',
            agent: 'engineer',
            title: 'Could not write code',
            narration: `The engineer could not produce code: ${step.message.replace(/^Attempt \d+: /, '')}`,
            data: { attempt: attemptOf(step), detail: step.message },
          });
        }
        break;
      }
      case 'VERIFY': {
        if (step.status === 'queued') {
          push({
            ...base,
            kind: 'request',
            agent: 'judge',
            title: 'Edited code submitted',
            narration: 'An administrator saved hand-edited code. The Judge verifies it in the sandbox once, exactly as written.',
            data: { mode: 'verify' },
          });
        } else if (step.status === 'running') {
          push({
            ...base,
            kind: 'verify_start',
            agent: 'judge',
            title: `Sandbox run · attempt ${attemptOf(step) ?? 1}`,
            narration:
              'The Judge runs the code in the isolated sandbox (no network, no files, strict CPU and memory limits) and replays its telemetry through the live detections.',
            data: { attempt: attemptOf(step), surface: str(d.surface) },
          });
        } else {
          const checks = parseChecks(step);
          const gaveUp = failed && !checks && /did not pass verification/.test(step.message);
          const recall = scoreOf(step, 'threat_recall');
          const failure = (d.failure as string | null | undefined) ?? /rejected at (\w+)/.exec(step.message)?.[1] ?? null;
          if (gaveUp) {
            push({
              ...base,
              kind: 'gave_up',
              agent: 'judge',
              title: 'Best attempt saved',
              narration:
                'No attempt passed every check. The best one is saved for an administrator, who can edit it or ask the AI to rewrite it.',
              data: { detail: step.message },
            });
          } else {
            push({
              ...base,
              kind: failed ? 'verify_fail' : 'verify_pass',
              agent: 'judge',
              title: failed ? `Rejected at ${failure ?? 'a check'}` : `All checks passed${recall != null ? ` · recall ${pct(recall)}` : ''}`,
              narration: failed
                ? `The Judge rejects attempt ${attemptOf(step) ?? ''} at the ${failure ?? 'verification'} check: ${(step.message.split(': ').slice(1).join(': ') || step.message).slice(0, 220)}`
                : `Every check passed: policy, execution, telemetry, detection${recall != null ? ` (the live detections caught ${pct(recall)} of the attack)` : ''} and faithfulness to the threat profile.`,
              data: {
                attempt: attemptOf(step),
                checks,
                failure,
                recall,
                falseAlarmRate: scoreOf(step, 'false_alarm_rate'),
                records: scoreOf(step, 'records'),
                faithfulness: num(d.faithfulness) ?? null,
                detail: step.message,
              },
            });
          }
        }
        break;
      }
      case 'REFINE': {
        if (step.status === 'running') {
          push({
            ...base,
            kind: 'refine_start',
            agent: 'detection',
            title: 'Studying missed attacks',
            narration: `The emulation is faithful but the detections missed it${num(d.missed) ? ` (${d.missed} attack records slipped through)` : ''}. The Detection Engineer studies the missed records and writes new detections.`,
            data: { missed: num(d.missed) },
          });
        } else {
          const added = num(d.added) ?? Number(/^(\d+) new detection/.exec(step.message)?.[1] ?? 0);
          push({
            ...base,
            kind: failed ? 'refine_failed' : 'refine_done',
            agent: 'detection',
            title: failed ? 'Refinement failed' : `+${added} detection${added === 1 ? '' : 's'}`,
            narration: failed
              ? `The new detections could not be written (${step.message.replace(/^Could not refine detections: /, '')}). The team carries on with another attempt.`
              : `${added} new detection${added === 1 ? '' : 's'} passed validation and went live. ${num(d.rejected) ? `${d.rejected} were rejected for flagging normal traffic.` : ''}`,
            data: { added, rejected: num(d.rejected), ruleNames: strs(d.names) },
          });
        }
        break;
      }
      case 'AWAITING_APPROVAL':
        push({
          ...base,
          kind: 'awaiting',
          agent: 'judge',
          title: 'Waiting for your approval',
          narration:
            'The verified emulation goes to the approval tray. Simulators only run emulation code that an administrator has approved.',
          data: { version: num(d.version), emulationName: str(d.name) },
        });
        break;
      case 'APPROVAL': {
        const decision = str(d.decision) ?? (/ rejected by /.test(step.message) ? 'rejected' : 'approved');
        push({
          ...base,
          kind: 'approval',
          agent: null,
          title: decision === 'approved' ? 'Approved by an administrator' : 'Rejected by an administrator',
          narration:
            decision === 'approved'
              ? 'An administrator approved the emulation. It replaces the previous version in the simulators.'
              : 'An administrator rejected the emulation. It will not run in the simulators.',
          data: { decision, by: str(d.by), detail: step.message },
        });
        break;
      }
      case 'PUBLISHED':
        push({
          ...base,
          kind: 'published',
          agent: null,
          title: 'Published',
          narration: step.message,
          data: { detail: step.message },
        });
        break;
      case 'FAILED':
        push({ ...base, kind: 'failed', agent: null, title: 'Pipeline failed', narration: step.message, data: { detail: step.message } });
        break;
      default:
        push({ ...base, kind: 'note', agent: null, title: step.stage, narration: step.message, data: { detail: step.message } });
    }
    void i;
  });

  if (run.status === 'RUNNING' && beats.length > 0) {
    const last = beats[beats.length - 1];
    if (last.status === 'running' || last.status === 'queued') last.live = true;
  }
  return beats;
}

/** What is visible in the office after the first `upto` beats (exclusive). */
export interface BoardState {
  stickies: { key: string; name: string; isNew: boolean }[];
  /** Document reading progress (chunks, entities...) for the status wall. */
  reading: { chunks: number; entities: number; relations: number; indexed: boolean };
  detectionsLive: number;
  attempts: number;
  lastRecall: number | null;
  verdict: 'none' | 'pass' | 'fail';
  tray: 'empty' | 'waiting' | 'approved' | 'rejected' | 'review';
  outcome: 'running' | 'published' | 'failed' | 'idle';
  stage: string;
}

export function deriveBoard(beats: Beat[], upto: number): BoardState {
  const b: BoardState = {
    stickies: [],
    reading: { chunks: 0, entities: 0, relations: 0, indexed: false },
    detectionsLive: 0,
    attempts: 0,
    lastRecall: null,
    verdict: 'none',
    tray: 'empty',
    outcome: beats.length ? 'running' : 'idle',
    stage: beats.some((x) => x.kind === 'read') ? 'READ' : 'DISCOVER',
  };
  for (const beat of beats.slice(0, Math.max(0, upto))) {
    const d = beat.data;
    switch (beat.kind) {
      case 'read':
        b.stage = 'READ';
        if (d.chunks) b.reading = { ...b.reading, chunks: d.chunks };
        if (d.phase === 'extract' || d.phase === 'graph') b.reading = { ...b.reading, entities: d.entities ?? 0, relations: d.relations ?? 0 };
        if (d.phase === 'index') b.reading = { ...b.reading, indexed: true };
        break;
      case 'discover_done':
        b.stage = 'DISCOVER';
        for (const k of d.newThreats ?? []) b.stickies.push({ key: k, name: d.names?.[k] ?? k, isNew: true });
        for (const k of d.knownThreats ?? []) b.stickies.push({ key: k, name: d.names?.[k] ?? k, isNew: false });
        break;
      case 'detect_done':
        b.detectionsLive += (d.detections ?? []).reduce((n, x) => n + (x.count || 0), 0);
        b.stage = 'DETECT';
        break;
      case 'emulate_start':
        b.attempts = Math.max(b.attempts, d.attempt ?? 1);
        b.verdict = 'none';
        b.stage = 'EMULATE';
        if (b.tray !== 'waiting') b.tray = 'empty';
        break;
      case 'request':
        b.tray = 'empty';
        b.outcome = 'running';
        break;
      case 'verify_start':
        b.stage = 'VERIFY';
        break;
      case 'verify_pass':
      case 'verify_fail':
        b.verdict = beat.kind === 'verify_pass' ? 'pass' : 'fail';
        if (d.recall != null) b.lastRecall = d.recall;
        break;
      case 'refine_done':
        b.detectionsLive += d.added ?? 0;
        b.stage = 'REFINE';
        break;
      case 'gave_up':
        b.tray = 'review';
        break;
      case 'awaiting':
        b.tray = 'waiting';
        b.stage = 'AWAITING_APPROVAL';
        break;
      case 'approval':
        b.tray = d.decision === 'approved' ? 'approved' : 'rejected';
        b.stage = 'PUBLISHED';
        break;
      case 'published':
        b.outcome = 'published';
        b.stage = 'PUBLISHED';
        break;
      case 'failed':
        b.outcome = 'failed';
        break;
      default:
        if (beat.kind === 'discover_start' || beat.kind === 'intake') b.stage = 'DISCOVER';
    }
  }
  return b;
}

/** A threat SENTRIX has learned, as the threat board shows it. */
export interface BoardThreat {
  key: string;
  name: string;
  /** ready: approved emulation + live detections, so it can be simulated in Logs → Traffic. */
  status: 'ready' | 'approval' | 'learning';
}

export const BOARD_TAG: Record<BoardThreat['status'], string> = {
  ready: 'READY TO SIMULATE',
  approval: 'NEEDS APPROVAL',
  learning: 'LEARNING',
};

/** The threats SENTRIX has learned from documents (the ones the simulators can offer). */
export function boardThreats(threats: ThreatSummary[] | undefined): BoardThreat[] {
  return (threats ?? [])
    .filter((t) => t.detectable_patterns > 0 || t.source === 'LEARNED')
    .map((t) => {
      const approved = Object.values(t.emulations ?? {}).some((e) => e && e.approved != null);
      const status: BoardThreat['status'] = t.pending_approval > 0 ? 'approval' : approved && t.detectable_patterns > 0 ? 'ready' : 'learning';
      return { key: t.key, name: t.name, status };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
