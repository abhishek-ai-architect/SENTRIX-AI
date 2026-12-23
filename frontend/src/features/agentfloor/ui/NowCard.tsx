import React from 'react';
import { clsx } from 'clsx';
import { Crosshair, Mail, Radar, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { AGENTS, type AgentId } from '../agents';
import type { SocSnapshot } from '../engine/world';
import type { Beat } from '../storyboard';
import { AgentAvatar } from './AgentAvatar';

export interface NowState {
  tone: 'attack' | 'detect' | 'mail' | 'work' | 'approve' | 'idle';
  agent: AgentId | null;
  title: string;
  text: string;
  /** Short label above the title. */
  label: string;
}


/** One plain sentence about what is happening right now, by priority. Pure, for tests. */
export function nowState(input: {
  soc: SocSnapshot | null;
  beat: Beat | null;
  mode: 'live' | 'replay' | 'rest';
  running: boolean;
  waitingForDoc: boolean;
  pending: { key: string; name: string }[];
  ready: number;
}): NowState {
  const { soc, beat, mode, running, waitingForDoc, pending, ready } = input;
  if (waitingForDoc) {
    return { tone: 'work', agent: 'analyst', label: 'Starting', title: 'Waiting for a training worker', text: 'The agents start as soon as the document is picked up.' };
  }
  if (soc?.dispatch) {
    const d = soc.dispatch;
    const sent = d.outcome === 'SENT' ? `Emailing the ${d.severity} ${d.threat} report` : d.outcome === 'FAILED' ? `The ${d.threat} alert email bounced` : `Filing the ${d.threat} report`;
    return { tone: 'mail', agent: 'analyst', label: 'Alert', title: sent, text: d.outcome === 'FILED' ? 'Email alerts are off, so the report is filed in Reports.' : `Incident ${d.incident}. The Judge reviews the report before it goes out.` };
  }
  if (soc?.alert) {
    const a = soc.alert;
    return {
      tone: 'detect', agent: 'detection', label: a.simulated ? 'Detected · simulation' : 'Detected',
      title: `${a.name} detected`,
      text: `${a.count} request${a.count === 1 ? '' : 's'} from ${a.ip} matched learned detections (${Math.round(a.confidence * 100)}% confidence). An incident opens and the alert email follows.`,
    };
  }
  if (soc?.attack) {
    return { tone: 'attack', agent: null, label: 'Red team', title: `Running ${soc.attack.name}`, text: 'Synthetic attack traffic is streaming into the lab. Watch the team catch it.' };
  }
  if ((running || mode === 'replay') && beat) {
    return { tone: 'work', agent: beat.agent, label: mode === 'replay' ? 'Replay' : 'Training', title: beat.title, text: beat.narration };
  }
  if (pending.length) {
    return {
      tone: 'approve', agent: 'judge', label: 'Your turn',
      title: pending.length === 1 ? `Approve the ${pending[0].name} simulation` : `${pending.length} simulations need your approval`,
      text: 'They passed their checks in the sandbox. Nothing runs until you approve it.',
    };
  }
  return {
    tone: 'idle', agent: null, label: soc?.streaming ? 'Monitoring' : 'All quiet',
    title: soc?.streaming ? 'Watching live traffic' : ready ? `${ready} threat${ready === 1 ? '' : 's'} ready to simulate` : 'Nothing learned yet',
    text: ready
      ? 'Simulate one from the list below and the team detects it with what it learned.'
      : 'Train a knowledge document about an attack, then approve its simulation.',
  };
}

const TONE: Record<NowState['tone'], { ring: string; chip: string; icon: React.ReactNode }> = {
  attack: { ring: 'border-red-500/40', chip: 'text-red-300 bg-red-500/10', icon: <Crosshair className="w-5 h-5 text-red-300" aria-hidden /> },
  detect: { ring: 'border-orange-500/40', chip: 'text-orange-300 bg-orange-500/10', icon: <Radar className="w-5 h-5 text-orange-300" aria-hidden /> },
  mail: { ring: 'border-sky-500/40', chip: 'text-sky-300 bg-sky-500/10', icon: <Mail className="w-5 h-5 text-sky-300" aria-hidden /> },
  work: { ring: 'border-indigo-500/40', chip: 'text-indigo-300 bg-indigo-500/10', icon: null },
  approve: { ring: 'border-amber-500/40', chip: 'text-amber-300 bg-amber-500/10', icon: <ShieldQuestion className="w-5 h-5 text-amber-300" aria-hidden /> },
  idle: { ring: 'border-white/[0.07]', chip: 'text-neutral-300 bg-white/[0.05]', icon: <ShieldCheck className="w-5 h-5 text-emerald-300" aria-hidden /> },
};

export const NowCard: React.FC<{ now: NowState; onReview?: () => void }> = ({ now, onReview }) => {
  const t = TONE[now.tone];
  return (
    <section aria-label="Now" aria-live="polite" className={clsx('rounded-2xl border bg-panel p-5', t.ring)}>
      <div className="flex items-center gap-2 mb-3">
        <span className={clsx('px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wide', t.chip)}>{now.label}</span>
        {now.agent && <span className="text-[12px] font-medium" style={{ color: AGENTS[now.agent].css }}>{AGENTS[now.agent].name}</span>}
      </div>
      <div className="flex items-start gap-3">
        {now.agent ? <AgentAvatar id={now.agent} size={40} mood={now.tone === 'idle' ? 'happy' : 'focused'} /> : t.icon && <span className="mt-0.5">{t.icon}</span>}
        <div className="min-w-0">
          <p className="text-[16px] font-semibold text-white leading-snug">{now.title}</p>
          <p className="mt-1.5 text-[13px] text-neutral-400 leading-relaxed">{now.text}</p>
        </div>
      </div>
      {now.tone === 'approve' && onReview && (
        <button type="button" onClick={onReview} className="mt-4 w-full rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-2 text-[13px] font-semibold text-on-accent">
          Review & approve
        </button>
      )}
    </section>
  );
};
