import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { AGENT_ORDER, AGENTS, type AgentId } from '../agents';
import { severityHex } from '../soc';
import type { AgentSnapshot, SocSnapshot } from '../engine/world';
import type { NextUp } from '../handover';
import type { Beat, BoardState, BoardThreat } from '../storyboard';
import { AgentAvatar } from './AgentAvatar';

const SOC_TITLE: Record<string, { label: string; tone: string; text: string; next: string }> = {
  monitoring: {
    label: 'Monitoring live traffic',
    tone: 'text-sky-300 border-sky-500/30 bg-sky-500/10',
    text: 'Every agent watches the live web-log stream from their own desk. Each request runs through the detections SENTRIX learned.',
    next: 'When a learned detection fires, the Detection Engineer raises the alert and the Threat Analyst walks over to triage it.',
  },
  standup: {
    label: 'Stand-up',
    tone: 'text-violet-300 border-violet-500/30 bg-violet-500/10',
    text: 'No traffic is flowing, so the team meets at the table and briefs each other on what they learned.',
    next: 'Turn on live traffic or simulate a threat below and the team goes back to their desks to monitor.',
  },
  waiting: {
    label: 'Waiting for your approval',
    tone: 'text-[#fdd27a] border-[#fbb315]/30 bg-[#fbb315]/10',
    text: 'A verified emulation is on the approval tray. The Judge guards it: nothing is published without a human.',
    next: 'Review it with “Review & approve” below. Approve to publish it, or reject it.',
  },
};

/** Each agent's live status, with the one doing the current step marked. */
function TeamNow({ agents, lead }: { agents: Record<AgentId, AgentSnapshot> | null; lead: AgentId | null }) {
  if (!agents) return null;
  return (
    <ul className="space-y-1" aria-label="Team right now">
      {AGENT_ORDER.map((id) => (
        <li key={id} className={clsx('flex items-center gap-2 rounded-md px-1.5 py-1', lead === id ? 'bg-white/[0.06]' : '')}>
          <AgentAvatar id={id} size={18} />
          <span className="text-[10.5px] font-medium w-[104px] shrink-0 truncate" style={{ color: AGENTS[id].css }}>{AGENTS[id].name}</span>
          <span className="text-[10.5px] text-neutral-300 truncate">{agents[id].status}</span>
          {lead === id && <span className="ml-auto text-[8.5px] font-mono uppercase text-sky-300">now</span>}
        </li>
      ))}
    </ul>
  );
}

function UpNext({ next }: { next: NextUp }) {
  return (
    <div className="rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 py-1.5" aria-label="Up next">
      <div className="text-[9px] font-mono uppercase tracking-wider text-neutral-500 mb-0.5">Up next{next.agent ? ' · takes over' : next.human ? ' · you' : ''}</div>
      <div className="flex items-center gap-1.5">
        {next.agent ? <AgentAvatar id={next.agent} size={18} /> : <span className="w-[18px] h-[18px] rounded-full bg-white/10 grid place-items-center text-[10px]">👤</span>}
        <p className="text-[11px] text-neutral-200 leading-snug">
          {next.agent && <span className="font-semibold" style={{ color: AGENTS[next.agent].css }}>{AGENTS[next.agent].name}: </span>}
          {next.text}
        </p>
      </div>
    </div>
  );
}

const pct = (v: number | null | undefined) => (v == null ? '–' : `${Math.round(v * 100)}%`);

function Details({ beat }: { beat: Beat }) {
  const d = beat.data;
  const tags = d.phase ? (d.phase === 'extract' ? d.sample : d.phase === 'chunk' ? d.headings : undefined) : undefined;
  const stats: [string, string | number][] = d.phase
    ? ([
        ['Pages', d.pages],
        ['Chunks', d.chunks],
        ['Tokens', d.tokens?.toLocaleString()],
        ['Entities', d.entities],
        ['Relations', d.relations],
        ['Patterns', d.patterns],
      ].filter(([, v]) => v != null && v !== '') as [string, string | number][])
    : [];
  return (
    <div className="space-y-2">
      {stats.length > 0 && (
        <div className="grid grid-cols-3 gap-1.5">
          {stats.map(([k, v]) => (
            <div key={k} className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1">
              <div className="text-[9px] uppercase text-neutral-500">{k}</div>
              <div className="text-[13px] font-semibold text-white">{v}</div>
            </div>
          ))}
        </div>
      )}
      {tags?.length ? (
        <ul className="flex flex-wrap gap-1" aria-label={d.phase === 'extract' ? 'Entities found' : 'Sections'}>
          {tags.map((t) => (
            <li key={t} className="px-1.5 py-0.5 rounded border border-[#e5484d]/30 bg-[#e5484d]/10 text-[10px] text-[#ffb3b5] truncate max-w-[180px]">{t}</li>
          ))}
        </ul>
      ) : null}
      {d.model && <p className="text-[10px] font-mono text-neutral-500 truncate">model: {d.model}</p>}
      {(d.newThreats?.length || d.knownThreats?.length) ? (
        <ul className="flex flex-wrap gap-1">
          {(d.newThreats ?? []).map((k) => (
            <li key={k} className="px-1.5 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-200">NEW · {d.names?.[k] ?? k}</li>
          ))}
          {(d.knownThreats ?? []).map((k) => (
            <li key={k} className="px-1.5 py-0.5 rounded border border-indigo-500/30 bg-indigo-500/10 text-[10px] text-indigo-200">KNOWN · {d.names?.[k] ?? k}</li>
          ))}
        </ul>
      ) : null}
      {d.detections?.length ? (
        <ul className="space-y-0.5">
          {d.detections.map((x) => (
            <li key={x.key} className="flex justify-between text-[11px] text-neutral-300 font-mono">
              <span>{x.key}</span>
              <span className="text-emerald-300">{x.count} live</span>
            </li>
          ))}
        </ul>
      ) : null}
      {d.instruction && (
        <blockquote className="border-l-2 border-[#fbb315] pl-2 text-[11px] text-[#fde7b0] italic">“{d.instruction}”{d.by ? <span className="not-italic text-neutral-500"> · {d.by}</span> : null}</blockquote>
      )}
      {d.codePreview && (
        <pre className="max-h-40 overflow-auto rounded-lg bg-[#0a0d16] border border-white/[0.06] p-2 text-[10px] leading-snug text-sky-100 font-mono whitespace-pre">{d.codePreview}</pre>
      )}
      {d.checks?.length ? (
        <ul className="space-y-1" aria-label="Verification checks">
          {d.checks.map((c) => (
            <li key={c.name} className="flex items-start gap-2 text-[11px]">
              <span className={clsx('font-mono font-bold w-3', c.status === 'pass' ? 'text-emerald-300' : c.status === 'fail' ? 'text-[#ff8a8b]' : 'text-neutral-500')}>
                {c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'}
              </span>
              <span className="text-neutral-200 w-20 shrink-0">{c.name}</span>
              {c.detail && <span className="text-neutral-500 truncate">{c.detail}</span>}
            </li>
          ))}
        </ul>
      ) : null}
      {(d.recall != null || d.faithfulness != null) && (
        <div className="grid grid-cols-3 gap-1.5">
          {[
            ['Recall', pct(d.recall)],
            ['False alarms', pct(d.falseAlarmRate)],
            ['Judge', d.faithfulness == null ? '–' : d.faithfulness.toFixed(2)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1">
              <div className="text-[9px] uppercase text-neutral-500">{k}</div>
              <div className="text-[13px] font-semibold text-white">{v}</div>
            </div>
          ))}
        </div>
      )}
      {d.ruleNames?.length ? (
        <ul className="space-y-0.5">
          {d.ruleNames.map((n) => (
            <li key={n} className="text-[11px] text-emerald-200 truncate">+ {n}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Explains the beat being acted out, in plain language, with the real data behind it. */
export const NarrationPanel: React.FC<{
  beat: Beat | null;
  board: BoardState | null;
  ended: boolean;
  approvalLink: string | null;
  /** This run's threats and where they stand now (from the live catalogue). */
  outcomes?: BoardThreat[];
  /** Live state from the 3D office. */
  agents?: Record<AgentId, AgentSnapshot> | null;
  lead?: AgentId | null;
  next?: NextUp | null;
  soc?: SocSnapshot | null;
  /** Review and approve a threat's emulation here (instead of leaving the page). */
  onReview?: (threatKey: string) => void;
  /** Launch a learned threat from the floor. */
  onSimulate?: (threatKey: string, name: string) => void;
}> = ({ beat, board, ended, approvalLink, outcomes = [], agents = null, lead = null, next = null, soc = null, onReview, onSimulate }) => {
  const agent = beat?.agent ? AGENTS[beat.agent] : null;
  const socMode = soc && soc.context !== 'pipeline';
  const socInfo = socMode ? SOC_TITLE[soc.context] ?? SOC_TITLE.monitoring : null;
  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      <section className="flex-1 rounded-xl border border-white/[0.06] bg-[#0E1118] p-3 min-h-0 overflow-y-auto space-y-2.5" aria-label="What is happening">
        <h3 className="text-[10px] font-mono uppercase tracking-wider text-neutral-500">What is happening{socMode ? ' · live SOC' : ''}</h3>
        {socMode && socInfo && (
          <div className="space-y-2">
            <span className={clsx('inline-block px-1.5 py-0.5 rounded border text-[10px] font-mono uppercase', socInfo.tone)}>{socInfo.label}</span>
            {soc.attack && (
              <div className="rounded-lg border border-[#ff4d4f]/40 bg-[#ff4d4f]/10 px-2 py-1.5 text-[11px] text-[#ffd0d0]" role="status">
                <span className="font-semibold">Red team attacking the lab:</span> {soc.attack.name}. Synthetic records are streaming into the log feed.
              </div>
            )}
            {soc.alert && (
              <div className="rounded-lg border border-[#ff5f57]/60 bg-[#ff5f57]/15 px-2 py-1.5 text-[11px] text-white animate-pulse" role="alert">
                <div className="font-bold text-[#ff8a85]">⚠ Threat detected: {soc.alert.name}</div>
                <div className="text-neutral-200">{soc.alert.count} record{soc.alert.count === 1 ? '' : 's'} from {soc.alert.ip} · confidence {Math.round(soc.alert.confidence * 100)}% · {soc.alert.simulated ? 'lab simulation' : 'live traffic'}</div>
              </div>
            )}
            {soc.dispatch && (
              <div className="rounded-lg border px-2 py-1.5 text-[11px] text-white" role="status" aria-label="Attack report dispatch"
                style={{ borderColor: `${severityHex(soc.dispatch.severity)}99`, background: `${severityHex(soc.dispatch.severity)}1f` }}>
                <div className="font-bold" style={{ color: severityHex(soc.dispatch.severity) }}>
                  {soc.dispatch.outcome === 'FILED' ? '🗂' : '✉'} {soc.dispatch.severity} {soc.dispatch.kind === 'REPEAT_ALERT' ? 'repeated-activity report' : 'attack report'}: {soc.dispatch.threat}
                </div>
                <div className="text-neutral-200">
                  {soc.dispatch.outcome === 'SENT'
                    ? `The Threat Analyst writes the report; the Judge reviews it and posts it at the outbox. Emailed to ${soc.dispatch.recipients} recipient${soc.dispatch.recipients === 1 ? '' : 's'} (TLP:AMBER).`
                    : soc.dispatch.outcome === 'FAILED'
                      ? `The mail server refused it${soc.dispatch.errorKind ? ` (${soc.dispatch.errorKind.toLowerCase().replace('_', ' ')})` : ''}. SENTRIX retries up to 3 times; check Settings > Email Notifications.`
                      : 'Email is not set up, so the report is filed in SENTRIX (Reports). Configure email in Settings to have it sent.'}
                  {soc.dispatch.kind === 'REPEAT_ALERT' && soc.dispatch.detections ? ` ${soc.dispatch.detections} detections in the window.` : ''}
                </div>
              </div>
            )}
            <p className="text-[12px] leading-relaxed text-neutral-300">
              {soc.context === 'standup' && soc.standupSpeaker ? <><span style={{ color: AGENTS[soc.standupSpeaker].css }} className="font-semibold">{AGENTS[soc.standupSpeaker].name}</span> has the floor. </> : null}
              {socInfo.text}
            </p>
            <TeamNow agents={agents} lead={soc.alert ? 'detection' : soc.standupSpeaker} />
            <UpNext next={{ agent: soc.alert ? 'analyst' : null, text: soc.alert ? 'Threat Analyst triages the alert: severity, MITRE mapping, incident draft. Any response still needs your approval.' : socInfo.next }} />
          </div>
        )}
        {socMode && beat && <h4 className="pt-1 text-[10px] font-mono uppercase tracking-wider text-neutral-500 border-t border-white/[0.06]">{ended ? 'How the last run ended' : 'Last step'}</h4>}
        <AnimatePresence mode="wait">
          {beat ? (
            <motion.div key={beat.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }} className="space-y-2.5">
              <div className="flex items-center gap-2">
                {beat.agent ? <AgentAvatar id={beat.agent} size={30} /> : <span className="w-[30px] h-[30px] rounded-full bg-white/10 grid place-items-center text-[11px]">👤</span>}
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-white leading-tight">{beat.title}</div>
                  <div className="text-[10px]" style={{ color: agent?.css ?? '#a1a1aa' }}>{agent?.name ?? 'Administrator'}{beat.threat ? ` · ${beat.threat}` : ''}</div>
                </div>
              </div>
              {!socMode && lead && agents?.[lead] && (
                <p className="text-[11px] text-neutral-200 rounded-md bg-white/[0.04] px-2 py-1">
                  <span className="font-semibold" style={{ color: AGENTS[lead].css }}>{AGENTS[lead].name}</span> is {agents[lead].status.charAt(0).toLowerCase() + agents[lead].status.slice(1)}
                </p>
              )}
              <p className="text-[12px] leading-relaxed text-neutral-300">{beat.narration}</p>
              {!socMode && next && <UpNext next={next} />}
              {!socMode && <TeamNow agents={agents} lead={lead} />}
              <Details beat={beat} />
              {beat.kind === 'awaiting' && onReview && (beat.threat || outcomes.some((t) => t.status === 'approval')) && (
                <button
                  type="button"
                  onClick={() => onReview(beat.threat ?? outcomes.find((t) => t.status === 'approval')!.key)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#fbb315]/15 border border-[#fbb315]/40 px-2.5 py-1.5 text-[11px] font-medium text-[#fdd27a] hover:bg-[#fbb315]/25"
                >
                  Review &amp; approve here
                </button>
              )}
              {beat.kind === 'awaiting' && !onReview && approvalLink && (
                <Link to={approvalLink} className="inline-flex items-center gap-1 rounded-lg bg-[#fbb315]/15 border border-[#fbb315]/40 px-2.5 py-1.5 text-[11px] font-medium text-[#fdd27a] hover:bg-[#fbb315]/25">
                  Review the code and its output →
                </Link>
              )}
            </motion.div>
          ) : socMode ? null : (
            <motion.p key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-[12px] text-neutral-400 leading-relaxed">
              The agents are between jobs. Upload and train a knowledge document and they will read it, write detections, build an attack emulation, verify it in the sandbox, and bring it to you for approval.
            </motion.p>
          )}
        </AnimatePresence>
      </section>

      {ended && outcomes.length > 0 && (
        <section className="shrink-0 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 space-y-2" aria-label="Next step">
          <h3 className="text-[10px] font-mono uppercase tracking-wider text-emerald-300/80">Next step</h3>
          <ul className="space-y-1.5 max-h-[150px] overflow-y-auto pr-1">
            {outcomes.map((t) => (
              <li key={t.key} className="flex items-center gap-2 text-[11.5px]">
                <span className="text-neutral-200 truncate flex-1">{t.name}</span>
                {t.status === 'ready' ? (
                  onSimulate ? (
                    <button type="button" onClick={() => onSimulate(t.key, t.name)} className="shrink-0 rounded-md bg-[#ff4d4f]/15 border border-[#ff4d4f]/40 px-2 py-0.5 text-[10.5px] font-semibold text-[#ffb3b3] hover:bg-[#ff4d4f]/25">
                      Simulate here
                    </button>
                  ) : (
                    <Link to={`/logs?attack=${encodeURIComponent(t.key)}`} className="shrink-0 rounded-md bg-emerald-500/15 border border-emerald-500/40 px-2 py-0.5 text-[10.5px] font-medium text-emerald-200 hover:bg-emerald-500/25">
                      Simulate in Logs → Traffic
                    </Link>
                  )
                ) : t.status === 'approval' && onReview ? (
                  <button type="button" onClick={() => onReview(t.key)} className="shrink-0 rounded-md bg-[#fbb315]/15 border border-[#fbb315]/40 px-2 py-0.5 text-[10.5px] font-medium text-[#fdd27a] hover:bg-[#fbb315]/25">
                    Review &amp; approve
                  </button>
                ) : t.status === 'approval' && approvalLink ? (
                  <Link to={approvalLink} className="shrink-0 rounded-md bg-[#fbb315]/15 border border-[#fbb315]/40 px-2 py-0.5 text-[10.5px] font-medium text-[#fdd27a] hover:bg-[#fbb315]/25">
                    Approve to simulate
                  </Link>
                ) : (
                  <span className="shrink-0 text-[10.5px] text-neutral-500">Detections live · no approved emulation yet</span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[10.5px] text-neutral-500 leading-snug">Approve a threat to publish its emulation, then simulate it here: the red team runs it in the lab and the agents detect it with the patterns they learned.</p>
        </section>
      )}

      {board && !socMode && (
        <section className="shrink-0 grid grid-cols-2 gap-1.5" aria-label="Run counters">
          {[
            ['Threats found this run', board.stickies.length, '#ff6b6e'],
            ['Detections live', board.detectionsLive, '#4cc38a'],
            ['Emulation attempts', board.attempts, '#6e8ff5'],
            ['Last recall', pct(board.lastRecall), '#ffc53d'],
          ].map(([label, value, color]) => (
            <div key={label as string} className="rounded-lg border border-white/[0.06] bg-[#0E1118] px-2.5 py-1.5">
              <div className="text-[9.5px] text-neutral-500">{label}</div>
              <motion.div key={String(value)} initial={{ scale: 1.2, opacity: 0.4 }} animate={{ scale: 1, opacity: 1 }} className="text-[16px] font-semibold" style={{ color: color as string }}>
                {value}
              </motion.div>
            </div>
          ))}
        </section>
      )}

    </div>
  );
};
