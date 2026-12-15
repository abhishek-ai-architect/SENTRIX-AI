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

/** What each agent says when it is their turn at the stand-up. */
export function standupLine(agent: AgentId, turn: number, f: SocFacts): string {
  const v = Math.floor(turn / AGENT_ORDER.length) % 2;
  switch (agent) {
    case 'analyst':
      if (!f.threats) return 'The board is empty. Train a document and I will pull its attack techniques.';
      return v === 0
        ? `We know ${plural(f.threats, 'threat')} from ${plural(f.documents, 'document')}.${f.newest ? ` Newest: ${f.newest}.` : ''}`
        : 'Logs are quiet. I am mapping our threats to MITRE ATT&CK while we wait.';
    case 'detection':
      if (f.lastAlert) return `Last alert: ${f.lastAlert.name}, ${Math.max(1, Math.round(f.lastAlert.ago / 60))} min ago. ${plural(f.detections, 'detection')} live.`;
      return v === 0 ? `${plural(f.detections, 'detection')} are live on every log line. No alerts right now.` : 'I re-checked thresholds against normal traffic. False positives stay low.';
    case 'engineer':
      if (!f.ready) return 'No emulation is approved yet, so nothing can be simulated.';
      return v === 0 ? `${plural(f.ready, 'emulation')} ready. Hit Simulate and the red team attacks the lab.` : 'Every emulation only writes synthetic lab telemetry. No real traffic leaves the sandbox.';
    case 'judge':
      if (f.approval) return `${plural(f.approval, 'emulation')} wait for your approval. I will not publish without it.`;
      return v === 0 ? 'Every published emulation passed the sandbox, schema and recall checks.' : 'Reminder: responses stay simulated until an analyst approves them.';
  }
}

/** One stand-up turn: the speaker talks, the others listen from their seats at the table. */
export function standupTurn(turn: number, f: SocFacts): { speaker: AgentId; line: string; tasks: Record<AgentId, Task[]> } {
  const speaker = AGENT_ORDER[turn % AGENT_ORDER.length];
  const line = standupLine(speaker, turn, f);
  const tasks = {} as Record<AgentId, Task[]>;
  for (const a of AGENT_ORDER) {
    const at: Task = { kind: 'goto', spot: MEETING_SEAT[a] };
    tasks[a] =
      a === speaker
        ? [at, { kind: 'act', activity: 'talk', duration: 3.6, look: 'meetingN', mood: 'neutral', say: line }]
        : [at, { kind: 'face', target: speaker }, { kind: 'act', activity: (turn + a.length) % 3 === 0 ? 'nod' : 'idle', duration: 3.6, look: speaker, mood: 'focused' }];
  }
  return { speaker, line, tasks };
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
    { kind: 'work', activity: 'type', duration: 2.4, open: false, mood: 'focused' },
  ];
  if (d.outcome === 'FILED') {
    analyst.push(
      { kind: 'effect', effect: screen('analyst', dispatchFooter(d), true) },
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
    { kind: 'effect', effect: screen('judge', 'Reviewing: TLP:AMBER · indicators defanged') },
    { kind: 'act', activity: 'read', duration: 1.8, look: 'screen', mood: 'focused', say: 'Checked: TLP:AMBER, indicators defanged, response marked for approval.' },
    { kind: 'act', activity: 'stamp', duration: 0.9, look: 'down', mood: 'focused' },
    { kind: 'stand' },
    { kind: 'hold', prop: 'envelope' },
    { kind: 'goto', spot: 'outbox', hurry: d.severity === 'CRITICAL' },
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
