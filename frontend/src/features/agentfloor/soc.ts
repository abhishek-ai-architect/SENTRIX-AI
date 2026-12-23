/**
 * SOC mode: what the team does when no training pipeline is being acted out.
 *
 * The office follows the live web-log stream (/logs) the way a security operations team would:
 *
 *   logs flowing      ──► everyone monitors from their own desk (screens show the live stream)
 *   logs idle         ──► stand-up at the meeting table: a round-robin briefing on what was learned
 *   attack simulated  ──► the red-team attacker types on their laptop, the stream fills with attack records
 *   learned pattern fires ──► Detection Engineer raises the alert, the Threat Analyst triages at their desk,
 *                         the Emulation Engineer confirms the lab signature, the Judge files it for a human
 *
 * Everything here is pure (tasks, lines, effects) and deterministic, so tests can check it and the
 * office never wanders at random.
 */
import { AGENT_ORDER, type AgentId } from './agents';
import { HOME, type SpotId } from './layout';
import type { LogLine, Mood, Task, WorldEffect } from './planner';

/** One web-log record as the office sees it. */
export interface SocLog {
  id: string;
  time: string;
  method: string;
  path: string;
  status: number;
  ip: string;
  /** Simulator ground truth: the attack that produced this record. */
  attack: { key: string; name: string } | null;
  /** Learned detections that fired on this record. */
  detected: { key: string; name: string; confidence: number }[];
}

/** A recent incident, for the stand-up recap. */
export interface SocIncident {
  id: string;
  threat: string;
  ip: string | null;
  severity: string;
  status: string;
  technique?: string | null;
  events: number;
  /** Minutes since it was last updated. */
  agoMin: number;
  /** What happened to its alert email (unknown when it is older than the notification window). */
  email: 'sent' | 'failed' | 'sending' | 'off' | 'none' | 'unknown';
}

/** A threat learned recently, for the stand-up. */
export interface SocLearned {
  name: string;
  /** Hours since it was learned. */
  agoHours: number;
  source?: string | null;
  detections: number;
  simulatable: boolean;
  technique?: string | null;
}

/** What the team knows, for the stand-up briefing. */
export interface SocFacts {
  threats: number;
  ready: number;
  approval: number;
  learning: number;
  detections: number;
  documents: number;
  newest?: string;
  lastAlert?: { name: string; ago: number } | null;
  /** Incidents from the last 24 h, newest first. */
  incidents?: SocIncident[];
  /** Threats learned in the last 7 days, newest first. */
  learned?: SocLearned[];
}

export type SocContext = 'monitoring' | 'standup' | 'between' | 'waiting';

export const MEETING_SEAT: Record<AgentId, SpotId> = {
  analyst: 'meetingW',
  detection: 'meetingN',
  engineer: 'meetingE',
  judge: 'meetingS',
};

const MONITOR: Record<AgentId, { label: string; activity: 'read' | 'type' | 'inspect' }> = {
  analyst: { label: 'Watching live traffic for unknown techniques', activity: 'read' },
  detection: { label: 'Watching learned detections fire on live logs', activity: 'inspect' },
  engineer: { label: 'Checking simulated attack telemetry in the stream', activity: 'type' },
  judge: { label: 'Auditing alerts for false positives', activity: 'read' },
};

/** What a free agent does: always a standing duty at a fixed place, never a random walk. */
export function socRoutine(agent: AgentId, ctx: SocContext, waitingFor?: string): { label: string; tasks: Task[] } {
  const seat = HOME[agent].seat;
  if (ctx === 'waiting' && agent === 'judge') {
    return {
      label: 'Guarding the approval tray: nothing ships without a human',
      tasks: [
        { kind: 'goto', spot: 'tray' },
        { kind: 'act', activity: 'lookAround', duration: 6, look: 'tray', mood: 'focused' },
      ],
    };
  }
  if (ctx === 'between') {
    return {
      label: waitingFor ? `At the desk, ready for ${waitingFor}` : 'At the desk, following the pipeline',
      tasks: [
        { kind: 'goto', spot: seat, sit: true },
        { kind: 'work', activity: MONITOR[agent].activity, duration: 8, open: false, mood: 'focused' },
      ],
    };
  }
  const m = MONITOR[agent];
  return {
    label: m.label,
    tasks: [
      { kind: 'goto', spot: seat, sit: true },
      { kind: 'work', activity: m.activity, duration: 9, open: false, mood: 'focused' },
    ],
  };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

const ago = (min: number) => (min < 1 ? 'just now' : min < 60 ? `${Math.round(min)} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`);
const agoH = (h: number) => ago(h * 60);
const STATUS_WORDS: Record<string, string> = {
  NEW: 'still new, waiting for an analyst',
  OPEN: 'open, waiting for an analyst',
  INVESTIGATING: 'under investigation',
  CONTAINED: 'contained: an analyst approved the response',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
};

export interface StandupLine {
  speaker: AgentId;
  line: string;
}

/**
 * The stand-up agenda: a short conversation about what actually happened. It recaps the latest
 * incidents (what fired, how it was triaged, whether the email went out), then what the team learned
 * recently (from which document, its detections, whether it can be replayed), then the approval queue.
 * Generic lines only fill in when there is nothing new, and they rotate with `round` so the meeting
 * does not repeat itself.
 */
export function standupAgenda(f: SocFacts, round = 0): StandupLine[] {
  const out: StandupLine[] = [];
  const say = (speaker: AgentId, line: string) => out.push({ speaker, line });
  const incidents = f.incidents ?? [];
  const learned = f.learned ?? [];

  if (incidents.length) {
    // rotate which incident leads the recap, newest first
    const inc = incidents[round % Math.min(incidents.length, 3)];
    say('detection', `Recap: ${inc.id}, ${inc.threat}${inc.ip ? ` from ${inc.ip}` : ''}, ${plural(inc.events, 'event')}, ${ago(inc.agoMin)}.`);
    say('analyst', `I triaged it as ${inc.severity}${inc.technique ? `, MITRE ${inc.technique}` : ''}. It is ${STATUS_WORDS[inc.status] ?? inc.status.toLowerCase()}.`);
    const mail: Record<SocIncident['email'], string | null> = {
      sent: `The ${inc.severity} alert email for it went out after my review.`,
      failed: 'Its alert email bounced. Someone should check Settings > Email.',
      sending: 'Its alert email is on its way.',
      off: 'Email alerts are off, so its report is filed in Reports.',
      none: `No email for it: our rules do not send ${inc.severity} alerts right away.`,
      unknown: null,
    };
    if (mail[inc.email]) say('judge', mail[inc.email]!);
    else if (inc.status === 'NEW' || inc.status === 'OPEN' || inc.status === 'INVESTIGATING') say('judge', `Its response plan stays simulated until an analyst approves it.`);
    if (incidents.length > 1 && round % 2 === 0) {
      const counts = new Map<string, number>();
      for (const i of incidents) counts.set(i.threat, (counts.get(i.threat) ?? 0) + 1);
      const kinds = [...counts].slice(0, 3).map(([t, n]) => (n > 1 ? `${n}× ${t}` : t));
      say('engineer', `${plural(incidents.length, 'incident')} in the last day: ${kinds.join(', ')}.`);
    } else if (f.ready) {
      say('engineer', `${plural(f.ready, 'emulation')} ready if you want to replay any of these in the lab.`);
    }
  } else if (f.lastAlert) {
    say('detection', `Last alert: ${f.lastAlert.name}, ${ago(f.lastAlert.ago / 60)}. ${plural(f.detections, 'detection')} live.`);
  }

  if (learned.length) {
    const t = learned[round % Math.min(learned.length, 3)];
    say('analyst', `New ${agoH(t.agoHours)}: we learned ${t.name}${t.source ? ` from "${t.source}"` : ''}${t.technique ? ` (${t.technique})` : ''}.`);
    say('detection', t.detections ? `${t.name} has ${plural(t.detections, 'detection')} live on every request.` : `${t.name} has no live detection yet. I am on it.`);
    say('engineer', t.simulatable ? `Its emulation is approved, so the red team can replay ${t.name} any time.` : `Its emulation is not approved yet, so we cannot replay it.`);
  }

  const approvals = f.approval ? `${plural(f.approval, 'emulation')} wait for your approval. I will not publish without it.` : null;

  if (!out.length) {
    // nothing new: the standing items, rotated so the meeting does not repeat itself
    const v = round % 3;
    if (!f.threats) say('analyst', 'The board is empty. Train a document and I will pull its attack techniques.');
    else say('analyst', [
      `We know ${plural(f.threats, 'threat')} from ${plural(f.documents, 'document')}.${f.newest ? ` Newest: ${f.newest}.` : ''}`,
      'Logs are quiet. I am mapping our threats to MITRE ATT&CK while we wait.',
      'No incidents today. I am reading the threat research for gaps.',
    ][v]);
    say('detection', [
      `${plural(f.detections, 'detection')} are live on every log line. No alerts right now.`,
      'I re-checked thresholds against normal traffic. False positives stay low.',
      'Every analyst verdict tunes our detections. Keep them coming.',
    ][v]);
    say('engineer', f.ready ? [
      `${plural(f.ready, 'emulation')} ready. Hit Simulate and the red team attacks the lab.`,
      'Every emulation only writes synthetic lab telemetry. No real traffic leaves the sandbox.',
      'Try Live attack mode for random attacks, like a real production day.',
    ][v] : 'No emulation is approved yet, so nothing can be simulated.');
    if (!approvals) say('judge', [
      'Every published emulation passed the sandbox, schema and recall checks.',
      'Reminder: responses stay simulated until an analyst approves them.',
      'Alert emails go out only after I review the report.',
    ][v]);
  }
  if (approvals) say('judge', approvals);
  return out;
}

/** Kept for callers that ask for one agent's line. */
export function standupLine(agent: AgentId, turn: number, f: SocFacts): string {
  const agenda = standupAgenda(f, Math.floor(turn / AGENT_ORDER.length));
  return agenda.find((l) => l.speaker === agent)?.line ?? agenda[0].line;
}

/** One stand-up turn: the speaker talks, the others listen from their seats at the table. */
export function standupTurn(turn: number, f: SocFacts, round = 0): { speaker: AgentId; line: string; tasks: Record<AgentId, Task[]>; agendaLength: number } {
  const agenda = standupAgenda(f, round);
  const { speaker, line } = agenda[turn % agenda.length];
  const tasks = {} as Record<AgentId, Task[]>;
  const talk = Math.min(5.5, Math.max(3.4, line.length / 18));
  for (const a of AGENT_ORDER) {
    const at: Task = { kind: 'goto', spot: MEETING_SEAT[a] };
    tasks[a] =
      a === speaker
        ? [at, { kind: 'act', activity: 'talk', duration: talk, look: 'meetingN', mood: 'neutral', say: line }]
        : [at, { kind: 'face', target: speaker }, { kind: 'act', activity: (turn + a.length) % 3 === 0 ? 'nod' : 'idle', duration: talk, look: speaker, mood: 'focused' }];
  }
  return { speaker, line, tasks, agendaLength: agenda.length };
}

/** Slow a routine down (or speed it up) while the camera films it: scales every duration and timeout. */
export function paced(tasks: Task[], k: number): Task[] {
  if (k === 1) return tasks;
  return tasks.map((t) => {
    if ('duration' in t && typeof t.duration === 'number') return { ...t, duration: t.duration * k } as Task;
    if ('timeout' in t && typeof t.timeout === 'number') return { ...t, timeout: t.timeout * k } as Task;
    return t;
  });
}

export interface AlertInfo {
  key: string;
  name: string;
  ip: string;
  count: number;
  confidence: number;
  /** Raised by a red-team simulation (the lab), not real traffic. */
  simulated: boolean;
}

/** The team's reaction to a learned detection firing. */
export function alertPlan(a: AlertInfo): { tasks: Partial<Record<AgentId, Task[]>>; effects: WorldEffect[] } {
  const sig = `alert:${a.key}:${a.ip}`;
  const detail = `${a.count} record${a.count === 1 ? '' : 's'} matched · confidence ${Math.round(a.confidence * 100)}%`;
  const effects: WorldEffect[] = [
    { type: 'screen', screen: 'detection', content: { mode: 'alert', threat: a.name, detail, ip: a.ip, count: a.count } },
    { type: 'rack', state: 'alert' },
  ];
  const surprised: Mood = 'surprised';
  return {
    effects,
    tasks: {
      detection: [
        { kind: 'goto', spot: HOME.detection.seat, sit: true },
        { kind: 'act', activity: 'inspect', duration: 1.2, look: 'screen', mood: surprised },
        { kind: 'say', text: `Alert! ${a.name} from ${a.ip}.`, duration: 3, mood: 'worried' },
        { kind: 'signal', name: sig },
        { kind: 'act', activity: 'point', duration: 1.6, look: 'screen', mood: 'focused' },
        { kind: 'work', activity: 'type', duration: 3, open: false, mood: 'focused' },
      ],
      analyst: [
        { kind: 'await', name: sig, timeout: 6 },
        { kind: 'goto', spot: 'detectionDesk', hurry: true },
        { kind: 'act', activity: 'inspect', duration: 2.4, look: 'detection', mood: 'focused', say: 'Triaging: severity, MITRE mapping, incident draft.' },
        {
          kind: 'effect',
          effect: { type: 'screen', screen: 'analyst', content: { mode: 'alert', threat: a.name, detail: `Triage: ${a.simulated ? 'lab simulation' : 'live traffic'} · ${detail}`, ip: a.ip, count: a.count } },
        },
        { kind: 'goto', spot: HOME.analyst.seat, sit: true },
        { kind: 'work', activity: 'type', duration: 3, open: false, mood: 'focused' },
      ],
      engineer: [
        { kind: 'await', name: sig, timeout: 6 },
        { kind: 'stand' },
        { kind: 'face', target: 'detection' },
        { kind: 'act', activity: 'talk', duration: 2.2, look: 'detection', mood: 'focused', say: a.simulated ? 'That is our red-team emulation. Detection works.' : 'Not one of ours. This is live traffic.' },
        { kind: 'goto', spot: HOME.engineer.seat, sit: true },
      ],
      judge: [
        { kind: 'await', name: sig, timeout: 6 },
        { kind: 'act', activity: 'nod', duration: 1.4, look: 'detection', mood: 'focused', say: 'Logged for analyst review. No automatic response.' },
      ],
    },
  };
}

/** A web-log record as one line on an agent's screen. */
export function logLine(r: SocLog): LogLine {
  const t = r.time.slice(11, 19);
  const base = `${t} ${r.method} ${r.path.slice(0, 26)} ${r.status} ${r.ip}`;
  if (r.detected.length) return { text: `⚠ ${base} · ${r.detected[0].name}`, tone: 'hit' };
  if (r.status >= 500) return { text: base, tone: 'bad' };
  if (r.status >= 400) return { text: base, tone: 'warn' };
  return { text: base, tone: 'ok' };
}

/** Lines the attacker types for a simulated attack: synthetic lab telemetry only. */
export function attackScript(name: string, key: string): string[] {
  return [
    `$ sentrix-lab emulate ${key}`,
    `[*] loading approved emulation: ${name}`,
    '[*] sandbox: isolated · synthetic telemetry only',
    '[*] target: lab web tier (simulated)',
    '[+] generating attack records…',
    '[+] records streaming into the SOC log feed',
  ];
}

/** Turn API log records into what the office needs (keeps the 3D layer API-agnostic). */
export function toSocLog(r: {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  client_ip: string;
  threat: { scenario: string; signature?: string; kind?: string } | null;
  detections?: { threat_key?: string | null; name: string; confidence: number }[];
}, names: Record<string, string> = {}): SocLog {
  const attack = r.threat && r.threat.kind !== 'OPERATIONAL' ? { key: r.threat.scenario, name: names[r.threat.scenario] ?? r.threat.signature ?? r.threat.scenario } : null;
  return {
    id: r.id,
    time: r.timestamp,
    method: r.method,
    path: r.path,
    status: r.status,
    ip: r.client_ip,
    attack,
    detected: (r.detections ?? []).map((d) => {
      const key = d.threat_key ?? attack?.key ?? d.name;
      return { key, name: names[key] ?? d.name, confidence: d.confidence };
    }),
  };
}

// ------------------------------------------------------------------------------ report & email dispatch
/** An attack report the notification service prepared, and what happened to its email. */
export interface DispatchInfo {
  id: string;
  kind: 'INCIDENT_ALERT' | 'REPEAT_ALERT' | 'REPORT';
  severity: string;
  threat: string;
  incident: string;
  /** SENT and FAILED: an email went to the outbox. FILED: email is off, the report is filed in SENTRIX. */
  outcome: 'SENT' | 'FAILED' | 'FILED';
  recipients: number;
  detections?: number | null;
  errorKind?: string | null;
  source?: string | null;
  /** When it happened (ISO), for ordering. */
  at?: string;
}

export const SEVERITY_HEX: Record<string, string> = { CRITICAL: '#ff4d4f', HIGH: '#ff8a3d', MEDIUM: '#ffb224', LOW: '#3e9bff' };
export const severityHex = (s: string) => SEVERITY_HEX[s] ?? SEVERITY_HEX.HIGH;

/** The lines the Threat Analyst types into the report on screen (the email's own structure). */
export function reportLines(d: DispatchInfo): string[] {
  const head = d.kind === 'REPEAT_ALERT' ? `Repeated activity: ${d.detections ?? 'several'} detections` : `Incident ${d.incident}`;
  return [
    head,
    `Bottom line: ${d.severity} ${d.threat}${d.source ? ` from ${d.source.replace(/\.(\d+)$/, '[.]$1')}` : ''}`,
    'Timing: first seen · last seen · duration',
    'Indicators: source IPs, paths, user agents (defanged)',
    'Evidence: highlighted log lines + status codes',
    'Impact assessment from HTTP responses',
    'Recommended response (needs analyst approval)',
  ];
}

function dispatchFooter(d: DispatchInfo): string {
  if (d.outcome === 'SENT') return `✓ Emailed to ${d.recipients} recipient${d.recipients === 1 ? '' : 's'} · TLP:AMBER`;
  if (d.outcome === 'FAILED') return `✗ Mail server refused it${d.errorKind ? `: ${d.errorKind.toLowerCase().replace('_', ' ')}` : ''} · will retry`;
  return 'Filed in SENTRIX · email is not set up';
}

/**
 * The report-and-email routine. The Threat Analyst writes the report on screen; the Judge (whose desk
 * is beside the outbox) reviews it, stamps it, folds it into an envelope and posts it. The envelope
 * flies off, or bounces back when the mail server refuses it. Without email the Threat Analyst files
 * the report on the library shelf instead.
 */
export function dispatchPlan(d: DispatchInfo): { tasks: Partial<Record<AgentId, Task[]>>; effects: WorldEffect[]; label: string } {
  const lines = reportLines(d);
  const title = d.kind === 'REPEAT_ALERT' ? `${d.threat}: repeated` : d.threat;
  const screen = (who: 'analyst' | 'judge', footer: string, done = false): WorldEffect => ({
    type: 'screen', screen: who, content: { mode: 'report', title, severity: d.severity, lines, footer, done },
  });
  const intro =
    d.kind === 'REPEAT_ALERT'
      ? `${d.threat} keeps firing: ${d.detections ?? 'several'} detections. Writing a summary.`
      : `Writing the ${d.severity} report: ${d.threat}.`;
  const sig = `dispatch:${d.id}`;
  const ready = `${sig}:ready`;
  const analyst: Task[] = [
    { kind: 'goto', spot: HOME.analyst.seat, sit: true },
    { kind: 'effect', effect: screen('analyst', 'Writing the attack report…') },
    { kind: 'say', text: intro, duration: 2.4, mood: 'focused' },
    { kind: 'work', activity: 'type', duration: 3.2, open: false, mood: 'focused' },
  ];
  if (d.outcome === 'FILED') {
    analyst.push(
      { kind: 'effect', effect: screen('analyst', dispatchFooter(d), true) },
      { kind: 'signal', name: `${sig}:ready` },
      { kind: 'stand' },
      { kind: 'hold', prop: 'folder' },
      { kind: 'goto', spot: 'bookshelf' },
      { kind: 'act', activity: 'putdown', duration: 1.2, look: 'bookshelf', mood: 'neutral' },
      { kind: 'hold', prop: null },
      { kind: 'say', text: 'Report filed. Email is not set up, so it stays in SENTRIX.', duration: 3, mood: 'neutral' },
      { kind: 'signal', name: sig },
      { kind: 'goto', spot: HOME.analyst.seat, sit: true },
    );
    return {
      label: `Filing the ${d.severity} attack report`,
      effects: [],
      tasks: {
        analyst,
        judge: [
          { kind: 'await', name: sig, timeout: 30 },
          { kind: 'act', activity: 'nod', duration: 1.4, look: 'analyst', mood: 'focused', say: 'Logged. The response still needs a human.' },
        ],
      },
    };
  }
  const ok = d.outcome === 'SENT';
  analyst.push(
    { kind: 'effect', effect: screen('analyst', 'Report ready · with the Judge for review', true) },
    { kind: 'signal', name: ready },
    { kind: 'say', text: 'Report ready. Judge, review it and send it out.', duration: 2.4, mood: 'focused' },
    { kind: 'await', name: sig, timeout: 30 },
    { kind: 'effect', effect: screen('analyst', dispatchFooter(d), true) },
  );
  const judge: Task[] = [
    { kind: 'await', name: ready, timeout: 25 },
    { kind: 'goto', spot: HOME.judge.seat, sit: true },
    // the world gives the go when the camera is on the Judge's desk (at once when nobody films)
    { kind: 'await', name: `${sig}:review`, timeout: 12 },
    { kind: 'effect', effect: screen('judge', 'Reviewing: TLP:AMBER · indicators defanged') },
    { kind: 'act', activity: 'read', duration: 2.6, look: 'screen', mood: 'focused', say: 'TLP:AMBER marked. Indicators defanged. Response marked for analyst approval.' },
    { kind: 'act', activity: 'stamp', duration: 1.1, look: 'down', mood: 'focused' },
    { kind: 'effect', effect: screen('judge', '✓ Approved by the Judge · sending', true) },
    { kind: 'signal', name: `${sig}:stamped` },
    { kind: 'say', text: 'Approved. Sending it out.', duration: 1.6, mood: 'happy' },
    { kind: 'stand' },
    { kind: 'hold', prop: 'envelope' },
    { kind: 'goto', spot: 'outbox', hurry: d.severity === 'CRITICAL' },
    { kind: 'await', name: `${sig}:post`, timeout: 8 },
    { kind: 'act', activity: 'insert', duration: 1.1, look: 'outbox', mood: 'focused' },
    { kind: 'hold', prop: null },
    { kind: 'effect', effect: { type: 'mail', severity: d.severity, outcome: ok ? 'sent' : 'failed' } },
    { kind: 'effect', effect: screen('judge', dispatchFooter(d), true) },
    { kind: 'signal', name: sig },
    ok
      ? { kind: 'act', activity: 'nod', duration: 1.8, look: 'outbox', mood: 'happy', say: `Sent to ${d.recipients} recipient${d.recipients === 1 ? '' : 's'}.` }
      : { kind: 'act', activity: 'frustrated', duration: 2.2, look: 'outbox', mood: 'worried', say: `Bounced${d.errorKind ? ` (${d.errorKind.toLowerCase().replace('_', ' ')})` : ''}. Check Settings > Email.` },
    { kind: 'goto', spot: HOME.judge.seat, sit: true },
  ];
  return { label: `Emailing the ${d.severity} attack report`, effects: [], tasks: { analyst, judge } };
}
