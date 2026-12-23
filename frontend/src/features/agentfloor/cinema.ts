/**
 * Cinematography for the Agent Floor's "Follow" camera.
 *
 * Attacks are filmed as one continuous shot, from the hacker launching it to the alert email leaving
 * the outbox:
 *
 *   attack ─► logs ─► detect ─► alert ─► triage ─► report ─► review ─► email ─► wrap
 *   red-team  server   detection  engineer  analyst   analyst   Judge     outbox    whole
 *   monitor   log      monitor    calls it  triages   writes    approves  posts     office
 *
 * The camera leads and the office follows: the world holds each reaction back until the camera has
 * arrived on the screen or agent that shows it (the detection monitor turns red while we look at it,
 * the report is written while we read it), and every hold counts from the camera's arrival, so each
 * screen stays up long enough to read. Each step waits for the real event that drives it (a learned
 * detection firing, the notification service preparing the report, the Judge's stamp, the mail
 * leaving) and gives up after a timeout, so a missed event never strands the camera.
 *
 * Training runs are followed too (`trainingShot`): each pipeline beat frames the agent and screen that
 * act it out.
 *
 * Pure and unit-tested: the world feeds events and time, and frames whatever `shotFor` says.
 */
import type { AgentId } from './agents';
import type { Beat, BeatKind } from './storyboard';

export type CineStep = 'attack' | 'logs' | 'detect' | 'alert' | 'triage' | 'report' | 'review' | 'email' | 'wrap';

export const CINE_STEPS: CineStep[] = ['attack', 'logs', 'detect', 'alert', 'triage', 'report', 'review', 'email', 'wrap'];

/** Short names for the step tracker under the shot. */
export const CINE_LABELS: Record<CineStep, string> = {
  attack: 'Attack',
  logs: 'Server logs',
  detect: 'Detection',
  alert: 'Alert',
  triage: 'Triage',
  report: 'Report',
  review: 'Judge review',
  email: 'Email',
  wrap: 'Done',
};

/** The attack report the notification service prepared, as the camera needs it. */
export interface CineDispatch {
  outcome: 'SENT' | 'FAILED' | 'FILED';
  severity: string;
  incident?: string;
  recipients?: number;
  errorKind?: string | null;
}

export type CineEvent =
  | { type: 'attack'; threat: string; key?: string }
  | { type: 'alert'; threat: string; ip: string; count?: number; confidence?: number }
  /** The notification service prepared a report (the world acts it out when the camera is ready). */
  | ({ type: 'dispatch' } & CineDispatch)
  /** The Threat Analyst finished writing the report. */
  | { type: 'reportReady' }
  /** The Judge approved the report (stamped it). */
  | { type: 'stamped' }
  /** The envelope went into the outbox (or the report was filed). */
  | { type: 'mailed' }
  /** The camera reached the current step's shot. */
  | { type: 'arrived' }
  | { type: 'stop' };

export interface CineState {
  step: CineStep | null;
  /** World time the current step started. */
  since: number;
  /** World time the camera arrived on the current step's shot (holds count from here). */
  arrivedAt: number | null;
  /** World time the sequence started and the detection fired (for "detected 6 s after launch"). */
  startedAt: number;
  detectedAt: number | null;
  threat: string;
  key: string;
  ip: string | null;
  alert: { count: number; confidence: number } | null;
  dispatch: CineDispatch | null;
  reportReady: boolean;
  stamped: boolean;
  stampedAt: number | null;
  mailed: boolean;
  mailedAt: number | null;
  /** Why the sequence ended early, for the last caption. */
  ending: 'done' | 'undetected' | 'no-email' | null;
}

export const IDLE: CineState = {
  step: null, since: 0, arrivedAt: null, startedAt: 0, detectedAt: null, threat: '', key: '', ip: null, alert: null,
  dispatch: null, reportReady: false, stamped: false, stampedAt: null, mailed: false, mailedAt: null, ending: null,
};

/**
 * Seconds a step holds once the camera has arrived (min), and when it gives up waiting (max). If the
 * camera never reports arriving, holds count from `travel` seconds after the step started.
 */
export const TIMING = {
  travel: 4.5,
  attack: 5,
  logsMin: 7,
  logsMax: 22,
  detect: 6,
  alert: 5.5,
  triageMin: 6,
  triageMax: 25,
  reportMin: 7,
  reportMax: 26,
  reviewMin: 5,
  /** After the stamp the Judge gets up for the outbox: the camera goes ahead to film the posting. */
  afterStamp: 1.5,
  reviewMax: 24,
  emailMin: 6,
  emailAfterMail: 3.5,
  emailMax: 26,
  wrap: 5.5,
};

const at = (s: CineState, step: CineStep | null, now: number, extra: Partial<CineState> = {}): CineState => ({ ...s, ...extra, step, since: now, arrivedAt: null });

/** Seconds the current shot has been on screen (negative while the camera is still moving). */
export function held(s: CineState, now: number): number {
  return now - (s.arrivedAt ?? s.since + TIMING.travel);
}

/** Apply one event. Events that arrive early are remembered and acted on when their step comes. */
export function cineEvent(s: CineState, e: CineEvent, now: number): CineState {
  if (e.type === 'stop') return IDLE;
  if (e.type === 'attack') {
    // a new attack only starts a new sequence when the camera is free (live mode attacks every few seconds)
    return s.step === null ? { ...IDLE, step: 'attack', since: now, startedAt: now, threat: e.threat, key: e.key ?? '' } : s;
  }
  if (s.step === null) return s;
  switch (e.type) {
    case 'arrived':
      return s.arrivedAt === null ? { ...s, arrivedAt: now } : s;
    case 'alert':
      return s.alert ? s : { ...s, alert: { count: e.count ?? 1, confidence: e.confidence ?? 0 }, ip: e.ip, threat: s.threat || e.threat, detectedAt: now };
    case 'dispatch':
      return s.dispatch ? s : { ...s, dispatch: { outcome: e.outcome, severity: e.severity, incident: e.incident, recipients: e.recipients, errorKind: e.errorKind } };
    case 'reportReady':
      return { ...s, reportReady: true };
    case 'stamped':
      return s.stamped ? s : { ...s, stamped: true, stampedAt: now };
    case 'mailed':
      return s.mailed ? s : { ...s, mailed: true, mailedAt: now };
    default:
      return s;
  }
}

/** Advance by time: move on when the shot has held long enough and its event arrived. */
export function cineTick(s: CineState, now: number): CineState {
  if (s.step === null) return s;
  const t = held(s, now);
  if (t < 0) return s;
  switch (s.step) {
    case 'attack':
      return t >= TIMING.attack ? at(s, 'logs', now) : s;
    case 'logs':
      if (s.alert && t >= TIMING.logsMin) return at(s, 'detect', now);
      return t >= TIMING.logsMax ? at(s, 'wrap', now, { ending: 'undetected' }) : s;
    case 'detect':
      return t >= TIMING.detect ? at(s, 'alert', now) : s;
    case 'alert':
      return t >= TIMING.alert ? at(s, 'triage', now) : s;
    case 'triage':
      if (s.dispatch && t >= TIMING.triageMin) return at(s, 'report', now);
      return t >= TIMING.triageMax ? at(s, 'wrap', now, { ending: 'no-email' }) : s;
    case 'report':
      if (t < TIMING.reportMin) return s;
      if (s.reportReady || t >= TIMING.reportMax) return at(s, s.dispatch?.outcome === 'FILED' ? 'email' : 'review', now);
      return s;
    case 'review':
      if (s.stamped && s.stampedAt !== null && t >= TIMING.reviewMin && now - s.stampedAt >= TIMING.afterStamp) return at(s, 'email', now);
      return t >= TIMING.reviewMax ? at(s, 'email', now) : s;
    case 'email':
      if ((s.mailedAt !== null && t >= TIMING.emailMin && now - s.mailedAt >= TIMING.emailAfterMail) || t >= TIMING.emailMax) return at(s, 'wrap', now, { ending: 'done' });
      return s;
    case 'wrap':
      return t >= TIMING.wrap ? IDLE : s;
  }
}

/** The headline under the shot: what is happening, in plain words. */
export function cineCaption(s: CineState): string {
  const threat = s.threat || 'the attack';
  switch (s.step) {
    case 'attack':
      return `The red team launches ${threat} against the lab`;
    case 'logs':
      return s.alert ? 'The web server logs every attack request' : 'The web server logs every attack request · watching for a detection';
    case 'detect':
      return `A learned detection fires on the Detection Engineer's screen: ${threat}`;
    case 'alert':
      return 'The Detection Engineer raises the alert';
    case 'triage':
      return 'The Threat Analyst triages it: severity, MITRE technique, incident';
    case 'report':
      return s.dispatch?.outcome === 'FILED' ? 'The Threat Analyst writes the attack report' : `The Threat Analyst writes the ${s.dispatch?.severity ?? ''} alert email`.replace('  ', ' ');
    case 'review':
      return s.stamped ? 'The Judge approves the report' : 'The Judge reviews the report before it goes out';
    case 'email':
      return s.dispatch?.outcome === 'FILED'
        ? 'Email alerts are off, so the report is filed'
        : s.dispatch?.outcome === 'FAILED'
          ? 'The alert email bounced'
          : s.mailed ? 'The alert email is sent' : 'The Judge posts the alert email';
    case 'wrap':
      return s.ending === 'undetected'
        ? `${threat} was not detected this time`
        : s.ending === 'no-email'
          ? 'Detected and triaged · no alert email for this one under the notification rules'
          : 'Done: detected, triaged and reported, with a human still in charge of the response';
    default:
      return '';
  }
}

/** Live facts the world knows, for the "on screen" line. */
export interface CineLive {
  /** Attack requests in the current burst, and how many a learned detection flagged. */
  requests: number;
  flagged: number;
  /** The newest attack request, as "GET /path → 500 from 1.2.3.4". */
  last?: string;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const recipients = (n?: number) => `${n ?? 0} recipient${n === 1 ? '' : 's'}`;

/** What the shot shows, with live data: the second line of the label. */
export function cineDetail(s: CineState, live: CineLive): string {
  const threat = s.threat || 'the attack';
  const d = s.dispatch;
  switch (s.step) {
    case 'attack':
      return `Red-team screen: "sentrix-lab emulate ${s.key || threat}" · approved emulation · synthetic lab telemetry only`;
    case 'logs':
      return live.requests
        ? `Server access log: ${live.requests} attack request${live.requests === 1 ? '' : 's'} · ${live.flagged} flagged${live.last ? ` · last ${live.last}` : ''}`
        : 'Server access log: waiting for the first attack request…';
    case 'detect':
      return s.alert
        ? `Detection screen: THREAT DETECTED · ${threat} · ${s.alert.count} matching record${s.alert.count === 1 ? '' : 's'} · confidence ${pct(s.alert.confidence)}${s.ip ? ` · source ${s.ip}` : ''}`
        : 'Detection screen: learned detections checking every request';
    case 'alert':
      return `Detection Engineer: "Alert! ${threat}${s.ip ? ` from ${s.ip}` : ''}." The Threat Analyst comes over to triage.`;
    case 'triage':
      return d
        ? `${d.severity} incident ${d.incident ?? ''} opened · notification rules: ${d.outcome === 'FILED' ? 'email is off, file the report' : 'send the alert email'}`.replace('  ', ' ')
        : 'Analyst screen: triage of the detection · incident opens · waiting for the notification rules to decide on an email…';
    case 'report':
      return `Analyst screen: ${d?.severity ?? ''} report${d?.incident ? ` for ${d.incident}` : ''} · bottom line, timing, defanged indicators, evidence, impact, recommended response`.replace('  ', ' ');
    case 'review':
      return s.stamped
        ? 'Judge: approved · stamped and folded into an envelope for the outbox'
        : 'Judge screen: TLP:AMBER marking · indicators defanged · response marked "needs analyst approval"';
    case 'email':
      if (d?.outcome === 'FILED') return 'The report goes on the Reports shelf · set up email in Settings > Email to send alerts';
      if (d?.outcome === 'FAILED') return `Outbox: the mail server refused it${d.errorKind ? ` (${d.errorKind.toLowerCase().replace('_', ' ')})` : ''} · SENTRIX retries`;
      return s.mailed ? `Outbox: sent to ${recipients(d?.recipients)} · TLP:AMBER` : `The Judge carries the envelope to the outbox · ${recipients(d?.recipients)}`;
    case 'wrap': {
      if (s.ending === 'undetected') return `${live.requests} attack requests reached the server and no learned detection matched them`;
      const took = s.detectedAt !== null ? `detected ${Math.max(1, Math.round(s.detectedAt - s.startedAt))} s after launch` : 'detected';
      const mail = d ? (d.outcome === 'SENT' ? `emailed to ${recipients(d.recipients)}` : d.outcome === 'FAILED' ? 'email bounced' : 'report filed') : 'no email';
      return `${threat}${s.ip ? ` from ${s.ip}` : ''}: ${took} → ${d ? `${d.severity} incident ${d.incident ?? ''}`.trim() : 'incident opened'} → ${d ? mail : 'no alert email under the notification rules'}`;
    }
    default:
      return '';
  }
}

/** 1-based position of the step, for "3 / 9". */
export function cineIndex(step: CineStep): number {
  return CINE_STEPS.indexOf(step) + 1;
}

export interface TrackerStep {
  key: string;
  label: string;
  state: 'done' | 'current' | 'todo';
}

/** The step tracker: every step, with the ones already shown marked done. */
export function cineTracker(s: CineState): TrackerStep[] {
  const i = s.step ? CINE_STEPS.indexOf(s.step) : -1;
  return CINE_STEPS.map((k, n) => ({ key: k, label: CINE_LABELS[k], state: n < i ? 'done' : n === i ? 'current' : 'todo' }));
}

export type Vec3 = [number, number, number];

/** Where the camera is and what it looks at. `track` shots follow an agent as it moves. */
export type Shot =
  | { kind: 'fixed'; pos: Vec3; target: Vec3 }
  | { kind: 'track'; agent: AgentId; offset: Vec3; lookUp: number };

const fixed = (pos: Vec3, target: Vec3): Shot => ({ kind: 'fixed', pos, target });

/** Readable close-ups of the office's screens and places (checked frame by frame in a browser). */
export const SHOTS = {
  redteam: fixed([-3.0, 1.65, 5.6], [-3.55, 1.3, 3.9]),
  serverLog: fixed([4.55, 1.62, -2.3], [4.45, 1.5, -3.7]),
  detection: fixed([-1.9, 2.25, -0.3], [-3.0, 1.05, -4.3]),
  alertRoom: fixed([-0.9, 2.45, -0.2], [-2.9, 1.0, -3.4]),
  analyst: fixed([-3.0, 1.95, 2.45], [-5.8, 1.3, 1.0]),
  engineer: fixed([0.8, 2.0, -1.35], [0.0, 1.32, -4.2]),
  judge: fixed([5.85, 2.2, 1.0], [4.4, 1.1, -1.3]),
  outbox: fixed([3.3, 2.1, 3.95], [5.3, 1.0, 1.2]),
  board: fixed([-3.3, 1.9, -0.8], [-5.95, 1.4, -2.0]),
  library: fixed([-2.55, 1.55, 3.3], [-5.75, 1.2, 3.2]),
  sandbox: fixed([5.3, 2.2, -0.9], [4.95, 1.2, -4.1]),
  approval: fixed([2.65, 1.85, -1.5], [2.6, 1.2, -4.3]),
  intake: fixed([2.2, 2.0, 4.6], [4.4, 0.8, 3.0]),
  overview: fixed([9.4, 9.2, 11.4], [-0.2, 0.0, 0.1]),
};

const track = (agent: AgentId): Shot => ({ kind: 'track', agent, offset: [2.2, 1.65, 2.6], lookUp: 0.95 });

/** Framing per attack step. */
export function shotFor(s: CineState): Shot | null {
  switch (s.step) {
    case 'attack':
      return SHOTS.redteam;
    case 'logs':
      return SHOTS.serverLog;
    case 'detect':
      return SHOTS.detection;
    case 'alert':
      return SHOTS.alertRoom;
    case 'triage':
      return track('analyst');
    case 'report':
      return SHOTS.analyst;
    case 'review':
      return SHOTS.judge;
    case 'email':
      return s.dispatch?.outcome === 'FILED' ? track('analyst') : SHOTS.outbox;
    case 'wrap':
      return SHOTS.overview;
    default:
      return null;
  }
}

// ------------------------------------------------------------------------------ training runs
/** The pipeline stages, for the training step tracker. */
export const TRAINING_STAGES: { key: string; label: string; kinds: BeatKind[] }[] = [
  { key: 'read', label: 'Read', kinds: ['intake', 'read'] },
  { key: 'discover', label: 'Threats', kinds: ['discover_start', 'discover_done'] },
  { key: 'detect', label: 'Detections', kinds: ['detect_done', 'refine_start', 'refine_done', 'refine_failed'] },
  { key: 'emulate', label: 'Emulation', kinds: ['handoff', 'request', 'emulate_start', 'emulate_done', 'emulate_failed'] },
  { key: 'verify', label: 'Sandbox check', kinds: ['verify_start', 'verify_pass', 'verify_fail', 'gave_up'] },
  { key: 'approve', label: 'Approval', kinds: ['awaiting', 'approval', 'published'] },
];

/** Which screen or agent shows a pipeline beat. */
export function trainingShot(beat: Pick<Beat, 'kind' | 'agent' | 'data'>): Shot {
  switch (beat.kind) {
    case 'intake':
      return SHOTS.intake;
    case 'read':
      return beat.data.phase === 'graph' ? SHOTS.library : SHOTS.analyst;
    case 'discover_start':
      return SHOTS.analyst;
    case 'discover_done':
      return SHOTS.board;
    case 'detect_done':
    case 'refine_start':
    case 'refine_done':
    case 'refine_failed':
      return SHOTS.detection;
    case 'handoff':
    case 'request':
      return track(beat.agent ?? 'analyst');
    case 'emulate_start':
    case 'emulate_done':
    case 'emulate_failed':
      return SHOTS.engineer;
    case 'verify_start':
      return SHOTS.sandbox;
    case 'verify_pass':
    case 'verify_fail':
    case 'gave_up':
      return SHOTS.judge;
    case 'awaiting':
    case 'approval':
    case 'published':
      return SHOTS.approval;
    default:
      return beat.agent ? track(beat.agent) : SHOTS.overview;
  }
}

export const trainingStage = (kind: BeatKind) => TRAINING_STAGES.findIndex((st) => st.kinds.includes(kind));

/**
 * The training step tracker for the beat being acted out. `reached` is the furthest stage the run has
 * shown so far, so a late bookkeeping beat (the knowledge graph is saved after threats are found) does
 * not make finished stages look undone.
 */
export function trainingTracker(kind: BeatKind, reached = -1): TrackerStep[] {
  const i = trainingStage(kind);
  const top = Math.max(i, reached);
  return TRAINING_STAGES.map((st, n) => ({ key: st.key, label: st.label, state: n === i ? 'current' : n <= top && i >= 0 ? 'done' : 'todo' }));
}

/** The finale label when a training run is published: what the run taught SENTRIX. */
export function trainingSummary(beats: Pick<Beat, 'kind' | 'data'>[]): { caption: string; detail: string } {
  const learned = new Set<string>();
  let detections = 0;
  let approved = 0;
  let rejected = 0;
  for (const b of beats) {
    if (b.kind === 'discover_done') for (const k of b.data.newThreats ?? []) learned.add(k);
    if (b.kind === 'detect_done') detections += (b.data.detections ?? []).reduce((n, x) => n + (x.count || 0), 0);
    if (b.kind === 'approval') {
      if (b.data.decision === 'rejected') rejected += 1;
      else approved += 1;
    }
  }
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const parts = [
    learned.size ? `${plural(learned.size, 'new threat')} learned` : 'no new threat (known techniques only)',
    `${plural(detections, 'detection')} live`,
    approved ? `${plural(approved, 'emulation')} approved, ready in Simulate attacks` : 'no emulation to approve',
  ];
  if (rejected) parts.push(`${rejected} rejected`);
  return { caption: 'Training completed successfully', detail: parts.join(' · ') };
}

/** Ease in and out (cubic), so moves start and land softly. */
export function ease(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** How long a move takes: short hops are quick, crossing the office takes longer. */
export function moveSeconds(distance: number): number {
  return Math.min(3.8, Math.max(1.4, 0.9 + distance * 0.24));
}
