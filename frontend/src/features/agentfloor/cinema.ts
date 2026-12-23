/**
 * Attack cinematography: when an attack is simulated, the camera follows it through the office in one
 * continuous shot, from the hacker launching it to the alert email leaving the outbox:
 *
 *   attack ─► logs ─► detect ─► alert ─► triage ─► report ─► review ─► email ─► wrap
 *   hacker    server   detection  engineer   analyst   analyst   judge     outbox   whole
 *   close-up  racks    monitor    raises it  walks over writes   reviews   posts    office
 *
 * Each step waits for the real event that drives it (a learned detection firing, the report being
 * dispatched, the mail being posted) and gives up after a timeout, so a missed event never strands the
 * camera. Pure and unit-tested: the world feeds it events and time, and frames whatever `shotFor` says.
 */

export type CineStep = 'attack' | 'logs' | 'detect' | 'alert' | 'triage' | 'report' | 'review' | 'email' | 'wrap';

export const CINE_STEPS: CineStep[] = ['attack', 'logs', 'detect', 'alert', 'triage', 'report', 'review', 'email', 'wrap'];

export type CineEvent =
  | { type: 'attack'; threat: string }
  | { type: 'alert'; threat: string; ip: string }
  /** The report the notification service prepared starts being acted out. */
  | { type: 'dispatch'; outcome: 'SENT' | 'FAILED' | 'FILED'; severity: string }
  /** The analyst handed the report to the Judge. */
  | { type: 'reportReady' }
  /** The envelope went into the outbox (or the report was filed). */
  | { type: 'mailed' }
  | { type: 'stop' };

export interface CineState {
  step: CineStep | null;
  /** World time the current step started. */
  since: number;
  threat: string;
  ip: string | null;
  alerted: boolean;
  dispatch: { outcome: 'SENT' | 'FAILED' | 'FILED'; severity: string } | null;
  reportReady: boolean;
  mailed: boolean;
  /** Why the sequence ended early, for the last caption. */
  ending: 'done' | 'undetected' | 'no-email' | null;
}

export const IDLE: CineState = { step: null, since: 0, threat: '', ip: null, alerted: false, dispatch: null, reportReady: false, mailed: false, ending: null };

/** Seconds: how long each step holds at least, and when it gives up waiting. */
export const TIMING = {
  attack: 3.5,
  logsMin: 3,
  logsMax: 16,
  detect: 3.2,
  alert: 3.5,
  triageMin: 5,
  triageMax: 50,
  reportMin: 4,
  reportMax: 14,
  review: 4.2,
  emailMin: 3,
  emailMax: 15,
  wrap: 3.5,
};

const at = (s: CineState, step: CineStep | null, now: number, extra: Partial<CineState> = {}): CineState => ({ ...s, ...extra, step, since: now });

/** Apply one event. Events that arrive early are remembered and acted on when their step comes. */
export function cineEvent(s: CineState, e: CineEvent, now: number): CineState {
  if (e.type === 'stop') return IDLE;
  if (e.type === 'attack') {
    // a new attack only starts a new sequence when the camera is free (live mode attacks every few seconds)
    return s.step === null ? { ...IDLE, step: 'attack', since: now, threat: e.threat } : s;
  }
  if (s.step === null) return s;
  if (e.type === 'alert') return s.alerted ? s : { ...s, alerted: true, ip: e.ip, threat: s.threat || e.threat };
  if (e.type === 'dispatch') return s.dispatch ? s : { ...s, dispatch: { outcome: e.outcome, severity: e.severity } };
  if (e.type === 'reportReady') return { ...s, reportReady: true };
  if (e.type === 'mailed') return { ...s, mailed: true };
  return s;
}

/** Advance by time: move to the next step when this one has held long enough and its event arrived. */
export function cineTick(s: CineState, now: number): CineState {
  if (s.step === null) return s;
  const t = now - s.since;
  switch (s.step) {
    case 'attack':
      return t >= TIMING.attack ? at(s, 'logs', now) : s;
    case 'logs':
      if (s.alerted && t >= TIMING.logsMin) return at(s, 'detect', now);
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
      if (s.dispatch?.outcome === 'FILED') return t >= TIMING.reportMin + 2 ? at(s, 'email', now) : s;
      return s.reportReady || t >= TIMING.reportMax ? at(s, 'review', now) : s;
    case 'review':
      return t >= TIMING.review ? at(s, 'email', now) : s;
    case 'email':
      if ((s.mailed && t >= TIMING.emailMin) || t >= TIMING.emailMax) return at(s, 'wrap', now, { ending: 'done' });
      return s;
    case 'wrap':
      return t >= TIMING.wrap ? IDLE : s;
  }
}

/** The caption under the shot, in plain words. */
export function cineCaption(s: CineState): string {
  const threat = s.threat || 'the attack';
  switch (s.step) {
    case 'attack':
      return `Red team launches ${threat} against the lab`;
    case 'logs':
      return s.alerted ? 'The web server logs every attack request' : 'The web server logs every attack request · watching for a detection';
    case 'detect':
      return `A learned detection fires: ${threat}${s.ip ? ` from ${s.ip}` : ''}`;
    case 'alert':
      return 'The Detection Engineer raises the alert';
    case 'triage':
      return s.dispatch ? 'The Threat Analyst triages it: severity, MITRE technique, incident' : 'The Threat Analyst triages it · the incident opens and the alert email is prepared';
    case 'report':
      return `The Threat Analyst writes the ${s.dispatch?.severity ?? ''} attack report`.replace('  ', ' ');
    case 'review':
      return 'The Judge reviews the report before it goes out';
    case 'email':
      return s.dispatch?.outcome === 'FILED'
        ? 'Email alerts are off, so the report is filed in Reports'
        : s.dispatch?.outcome === 'FAILED'
          ? 'The alert email bounced: check Settings > Email'
          : 'The alert email goes out';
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

/** 1-based position of the step, for "3 / 9". */
export function cineIndex(step: CineStep): number {
  return CINE_STEPS.indexOf(step) + 1;
}

export type Vec3 = [number, number, number];

/** Where the camera is and what it looks at for a step. `track` shots follow an agent as it moves. */
export type Shot =
  | { kind: 'fixed'; pos: Vec3; target: Vec3 }
  | { kind: 'track'; agent: 'analyst' | 'judge'; offset: Vec3; lookUp: number };

/**
 * Framing per step. Every shot stays on the open side of the cut-away office (the orbit limits), so
 * handing the camera back to the user never jumps.
 */
export function shotFor(s: CineState): Shot | null {
  switch (s.step) {
    case 'attack':
      return { kind: 'fixed', pos: [-1.15, 2.05, 6.0], target: [-2.75, 1.0, 3.4] };
    case 'logs':
      return { kind: 'fixed', pos: [4.55, 1.95, -1.6], target: [4.6, 1.4, -3.75] };
    case 'detect':
      return { kind: 'fixed', pos: [-2.6, 2.4, -1.3], target: [-3.0, 1.35, -4.3] };
    case 'alert':
      return { kind: 'fixed', pos: [-0.7, 2.6, -0.1], target: [-3.0, 1.0, -3.4] };
    case 'triage':
      return { kind: 'track', agent: 'analyst', offset: [2.3, 1.7, 2.7], lookUp: 0.9 };
    case 'report':
      return { kind: 'fixed', pos: [-3.1, 1.95, 2.2], target: [-5.8, 1.15, 0.9] };
    case 'review':
      return { kind: 'fixed', pos: [5.0, 2.05, 0.75], target: [4.55, 1.05, -1.45] };
    case 'email':
      return s.dispatch?.outcome === 'FILED'
        ? { kind: 'track', agent: 'analyst', offset: [2.4, 1.8, 2.6], lookUp: 0.9 }
        : { kind: 'fixed', pos: [4.7, 1.95, 4.5], target: [5.15, 0.95, 1.4] };
    case 'wrap':
      return { kind: 'fixed', pos: [9.4, 9.2, 11.4], target: [-0.2, 0.0, 0.1] };
    default:
      return null;
  }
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
