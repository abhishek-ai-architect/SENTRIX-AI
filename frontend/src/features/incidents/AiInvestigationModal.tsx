import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Crosshair,
  Fingerprint,
  Globe2,
  ListChecks,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Wrench,
} from 'lucide-react';
import { PremiumModal } from '@/components/ui/PremiumModal';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { api } from '@/services/api/apiClient';
import type { InvestigationReport, InvestigationStepInfo, ReportResponseStep } from '@/types';

type StepState = 'pending' | 'active' | 'done';
interface Thought {
  step: string;
  text: string;
  key: number;
}

const DEFAULT_STEPS: InvestigationStepInfo[] = [
  { id: 'context', title: 'Gathering the attack context' },
  { id: 'triage', title: 'Triage Agent: classifying the attack' },
  { id: 'knowledge', title: 'Searching the knowledge base' },
  { id: 'investigate', title: 'Investigation Agent: testing hypotheses' },
  { id: 'response', title: 'Response Agent: drafting the mitigation plan' },
  { id: 'report', title: 'Writing the incident report' },
];

/** The SOC agent "thinking" mark: a core that breathes, orbiting rings and a scanning arc. */
export const AgentThinking: React.FC<{ done?: boolean }> = ({ done }) => (
  <div className="relative w-40 h-40 mx-auto" aria-hidden>
    <div className="absolute inset-6 rounded-full bg-indigo-500/20 blur-2xl sx-breathe" />
    <svg viewBox="0 0 160 160" className="relative w-full h-full">
      <defs>
        <linearGradient id="sxCore" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
        <linearGradient id="sxArc" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      {/* outer dashed ring */}
      <g className={done ? '' : 'sx-orbit-slow'} style={{ transformOrigin: '80px 80px' }}>
        <circle cx="80" cy="80" r="72" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1" strokeDasharray="2 6" className="text-indigo-400" />
        <circle cx="80" cy="8" r="3" fill="#818cf8" />
        <circle cx="152" cy="80" r="2" fill="#22d3ee" />
      </g>
      {/* scanning arc */}
      {!done && (
        <g className="sx-orbit" style={{ transformOrigin: '80px 80px' }}>
          <path d="M 80 20 A 60 60 0 0 1 140 80" fill="none" stroke="url(#sxArc)" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )}
      {/* inner ring with nodes (the agents) */}
      <g className={done ? '' : 'sx-orbit-rev'} style={{ transformOrigin: '80px 80px' }}>
        <circle cx="80" cy="80" r="46" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1" className="text-cyan-400" />
        {[0, 90, 180, 270].map((a) => {
          const r = (a * Math.PI) / 180;
          return <circle key={a} cx={80 + 46 * Math.cos(r)} cy={80 + 46 * Math.sin(r)} r="4" fill="url(#sxCore)" />;
        })}
      </g>
      {/* core */}
      <circle cx="80" cy="80" r="26" fill="url(#sxCore)" className={done ? '' : 'sx-breathe'} style={{ transformOrigin: '80px 80px' }} />
      <circle cx="80" cy="80" r="26" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="1" />
      {done ? (
        <path d="M 69 80 l 8 8 l 15 -16" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <g fill="#fff">
          <circle cx="71" cy="80" r="2.6" className="sx-blink" style={{ animationDelay: '0s' }} />
          <circle cx="80" cy="80" r="2.6" className="sx-blink" style={{ animationDelay: '0.2s' }} />
          <circle cx="89" cy="80" r="2.6" className="sx-blink" style={{ animationDelay: '0.4s' }} />
        </g>
      )}
    </svg>
  </div>
);

const pct = (n?: number | null) => (n == null ? '' : `${Math.round(Number(n) * 100)}%`);
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

const Section: React.FC<{ icon: React.ReactNode; title: string; children: React.ReactNode }> = ({ icon, title, children }) => (
  <section className="space-y-2">
    <h4 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
      {icon}
      {title}
    </h4>
    {children}
  </section>
);

/** An action identifier (BLOCK_SOURCE_IP_AT_EDGE) that may wrap after each underscore instead of overflowing. */
export const ActionName: React.FC<{ name: string }> = ({ name }) => (
  <>
    {name.split('_').map((part, i, all) => (
      <React.Fragment key={i}>
        {part}
        {i < all.length - 1 && (
          <>
            _<wbr />
          </>
        )}
      </React.Fragment>
    ))}
  </>
);

const StepList: React.FC<{ title: string; steps: ReportResponseStep[]; tone: string }> = ({ title, steps, tone }) =>
  steps.length ? (
    <div className="min-w-0 rounded-xl border border-white/[0.07] bg-sunken/60 p-3">
      <div className={`text-xs font-semibold mb-2 ${tone}`}>{title}</div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="min-w-0 text-xs text-neutral-300 leading-relaxed [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="max-w-full font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-neutral-200 break-words">
                <ActionName name={s.action ?? 'STEP'} />
              </span>
              {s.target && <span className="max-w-full font-mono text-[11px] text-neutral-400 break-words">{s.target}</span>}
              {s.risk_level && <span className="text-[10px] text-neutral-500">risk {s.risk_level.toLowerCase()}</span>}
            </div>
            {s.description && <p className="mt-0.5">{s.description}</p>}
          </li>
        ))}
      </ol>
    </div>
  ) : null;

export const InvestigationReportView: React.FC<{ report: InvestigationReport; durationMs?: number }> = ({ report, durationMs }) => {
  const a = report.attacker;
  const g = a.geo;
  const place = [...new Set([g?.city, g?.region, g?.country].filter(Boolean))].join(', ');
  return (
    <div className="space-y-6" aria-label="Investigation report">
      <div className="rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-indigo-500/10 to-cyan-500/5 p-4">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <SeverityBadge severity={report.severity} size="sm" />
          {report.mitre_technique && (
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white/[0.06] text-neutral-200">MITRE {report.mitre_technique}</span>
          )}
          {report.category && <span className="text-[11px] text-neutral-400">{report.category.replace(/_/g, ' ').toLowerCase()}</span>}
          <span className="ml-auto text-[11px] text-neutral-400">confidence {pct(report.confidence)}</span>
        </div>
        <p className="text-sm text-white leading-relaxed">{report.executive_summary}</p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-neutral-500">
          <span className="inline-flex items-center gap-1">
            <Sparkles className="w-3 h-3" />
            {report.engine === 'ai' ? `Written by ${report.model}` : `Offline engine (${report.model || 'no AI model configured'})`}
          </span>
          {durationMs != null && (
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {(durationMs / 1000).toFixed(1)} s
            </span>
          )}
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-5">
        <Section icon={<Crosshair className="w-3.5 h-3.5" />} title="What happened">
          <p className="text-[13px] text-neutral-300 leading-relaxed">{report.attack_narrative}</p>
        </Section>
        <Section icon={<Globe2 className="w-3.5 h-3.5" />} title="Attacker">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-neutral-500">Source</dt>
            <dd className="font-mono text-white break-all">{a.attacker_ip ?? 'unknown'}</dd>
            {place && (
              <>
                <dt className="text-neutral-500">Location</dt>
                <dd className="text-neutral-200">{place}{g?.simulated ? ' (simulated)' : ''}</dd>
              </>
            )}
            {g?.org && (
              <>
                <dt className="text-neutral-500">Network</dt>
                <dd className="text-neutral-200">{[g.asn, g.org].filter(Boolean).join(' · ')}</dd>
              </>
            )}
            {g?.reputation && (
              <>
                <dt className="text-neutral-500">Reputation</dt>
                <dd className="text-neutral-200">{g.reputation.verdict} ({g.reputation.score}/100)</dd>
              </>
            )}
            <dt className="text-neutral-500">Target</dt>
            <dd className="font-mono text-neutral-200">{a.target ?? '—'}</dd>
            <dt className="text-neutral-500">Volume</dt>
            <dd className="text-neutral-200">{a.records} flagged requests in {a.events} events</dd>
            <dt className="text-neutral-500">Window</dt>
            <dd className="text-neutral-200">{when(a.first_seen)} → {when(a.last_seen)}</dd>
          </dl>
        </Section>
      </div>

      <div className="grid md:grid-cols-2 gap-5">
        <Section icon={<AlertTriangle className="w-3.5 h-3.5" />} title="Impact">
          <p className="text-[13px] text-neutral-300 leading-relaxed">{report.impact}</p>
        </Section>
        <Section icon={<Target className="w-3.5 h-3.5" />} title="Root cause">
          <p className="text-[13px] text-neutral-300 leading-relaxed">{report.root_cause}</p>
        </Section>
      </div>

      {report.indicators.length > 0 && (
        <Section icon={<Fingerprint className="w-3.5 h-3.5" />} title="Indicators of compromise">
          <div className="rounded-xl border border-white/[0.07] divide-y divide-white/[0.06]">
            {report.indicators.map((i, n) => (
              <div key={n} className="grid grid-cols-[7rem_1fr] gap-3 px-3 py-2 text-xs">
                <span className="text-neutral-500">{i.type}</span>
                <div className="min-w-0">
                  <div className="font-mono text-neutral-100 break-all">{i.value}</div>
                  {i.note && <div className="text-[11px] text-neutral-500">{i.note}</div>}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {report.timeline.length > 0 && (
        <Section icon={<Clock className="w-3.5 h-3.5" />} title="Timeline">
          <ol className="relative border-l border-white/[0.1] ml-1.5 space-y-2.5">
            {report.timeline.map((t, n) => (
              <li key={n} className="pl-4 relative text-xs">
                <span className="absolute -left-[5px] top-1 w-2.5 h-2.5 rounded-full bg-indigo-400 ring-2 ring-[var(--sx-panel)]" />
                <div className="text-[11px] text-neutral-500">{when(t.time)}</div>
                <div className="text-neutral-200 break-words">{t.what}</div>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {report.hypotheses.length > 0 && (
        <Section icon={<Sparkles className="w-3.5 h-3.5" />} title="Hypotheses">
          <div className="space-y-2">
            {report.hypotheses.map((h, n) => (
              <div key={n} className="rounded-xl border border-white/[0.07] p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="text-[13px] font-medium text-white">{h.title}</div>
                  {h.confidence != null && <span className="shrink-0 text-[11px] text-neutral-400">{pct(h.confidence)}</span>}
                </div>
                {!!h.supporting_evidence?.length && (
                  <ul className="mt-1.5 list-disc pl-4 text-xs text-neutral-400 space-y-0.5">
                    {h.supporting_evidence.slice(0, 4).map((e, i) => <li key={i}>{e}</li>)}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section icon={<ShieldCheck className="w-3.5 h-3.5" />} title="Response plan (simulated, needs your approval)">
        <div className="grid lg:grid-cols-3 gap-3">
          <StepList title="Contain" steps={report.response.containment_steps} tone="text-red-400" />
          <StepList title="Eradicate" steps={report.response.eradication_steps} tone="text-amber-400" />
          <StepList title="Recover" steps={report.response.recovery_steps} tone="text-emerald-400" />
        </div>
        {report.response.overall_impact_assessment && (
          <p className="text-xs text-neutral-400">{report.response.overall_impact_assessment}</p>
        )}
      </Section>

      <Section icon={<Wrench className="w-3.5 h-3.5" />} title="Recommendations">
        <ul className="space-y-1.5">
          {report.recommendations.map((r, n) => (
            <li key={n} className="flex gap-2 text-[13px] text-neutral-300">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <span>{r}</span>
            </li>
          ))}
        </ul>
      </Section>

      {(report.learned_detections.length > 0 || report.citations.length > 0 || report.gaps.length > 0) && (
        <div className="grid md:grid-cols-2 gap-5">
          {report.learned_detections.length > 0 && (
            <Section icon={<ListChecks className="w-3.5 h-3.5" />} title="Detections that fired">
              <ul className="space-y-1 text-xs text-neutral-300">
                {report.learned_detections.map((d, n) => (
                  <li key={n}>
                    {d.name} <span className="text-neutral-500">· {d.events} event(s){d.confidence != null ? ` · ${pct(d.confidence)}` : ''}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {(report.citations.length > 0 || report.gaps.length > 0) && (
            <Section icon={<BookOpen className="w-3.5 h-3.5" />} title="Sources and gaps">
              <ul className="space-y-1 text-xs text-neutral-300">
                {report.citations.map((c, n) => <li key={`c${n}`}>{c.title}</li>)}
                {report.gaps.map((gap, n) => <li key={`g${n}`} className="text-amber-500">Gap: {gap}</li>)}
              </ul>
            </Section>
          )}
        </div>
      )}
    </div>
  );
};

interface Props {
  incidentId: string;
  open: boolean;
  onClose: () => void;
  /** Called once the findings are saved, so the page can refresh. */
  onFinished?: () => void;
}

export const AiInvestigationModal: React.FC<Props> = ({ incidentId, open, onClose, onFinished }) => {
  const [steps, setSteps] = useState<InvestigationStepInfo[]>(DEFAULT_STEPS);
  const [state, setState] = useState<Record<string, StepState>>({});
  const [details, setDetails] = useState<Record<string, string>>({});
  const [thoughts, setThoughts] = useState<Thought[]>([]);
  const [model, setModel] = useState('');
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [duration, setDuration] = useState<number | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const counter = useRef(0);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    if (!open) return;
    const ctl = new AbortController();
    setSteps(DEFAULT_STEPS);
    setState({});
    setDetails({});
    setThoughts([]);
    setReport(null);
    setError(null);
    setDuration(undefined);
    api
      .streamInvestigation(
        incidentId,
        (ev) => {
          if (ev.type === 'start') {
            setModel(ev.model);
            if (ev.steps?.length) setSteps(ev.steps);
          } else if (ev.type === 'step') {
            setState((s) => ({ ...s, [ev.id]: ev.status }));
            if (ev.detail) setDetails((d) => ({ ...d, [ev.id]: ev.detail! }));
          } else if (ev.type === 'thought') {
            counter.current += 1;
            const key = counter.current;
            setThoughts((t) => [...t, { step: ev.step, text: ev.text, key }]);
          } else if (ev.type === 'report') {
            setReport(ev.report);
            setDuration(ev.duration_ms);
            finished.current?.();
          } else if (ev.type === 'error') {
            setError(ev.message);
          }
        },
        ctl.signal,
      )
      .catch((e: Error) => {
        if (!ctl.signal.aborted) setError(e.message || 'The investigation stream was interrupted.');
      });
    return () => ctl.abort();
  }, [open, incidentId, attempt]);

  const running = !report && !error;
  const doneCount = steps.filter((s) => state[s.id] === 'done').length;

  return (
    <PremiumModal
      isOpen={open}
      onClose={onClose}
      maxWidth="4xl"
      title={report ? 'AI investigation report' : 'AI investigation'}
      description={`${incidentId}${model ? ` · model: ${model}` : ''}`}
    >
      <AnimatePresence mode="wait">
        {!report ? (
          <motion.div
            key="thinking"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, y: -8 }}
            className="grid md:grid-cols-[13rem_1fr] gap-6 items-start"
          >
            <div className="text-center space-y-3">
              <AgentThinking />
              <div role="status" aria-live="polite" className="text-sm font-medium text-white">
                {error ? 'Investigation stopped' : 'SENTRIX agents are thinking…'}
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400"
                  animate={{ width: `${Math.max(4, (doneCount / steps.length) * 100)}%` }}
                  transition={{ duration: 0.5 }}
                />
              </div>
              <div className="text-[11px] text-neutral-500">
                {doneCount} of {steps.length} stages
              </div>
            </div>

            <ol className="space-y-3" aria-label="Reasoning steps">
              {steps.map((s) => {
                const st = state[s.id] ?? 'pending';
                const lines = thoughts.filter((t) => t.step === s.id);
                return (
                  <li key={s.id} className={`rounded-xl border px-3 py-2.5 transition-colors ${
                    st === 'active' ? 'border-indigo-500/40 bg-indigo-500/[0.07]' : 'border-white/[0.06]'}`}>
                    <div className="flex items-center gap-2.5">
                      {st === 'done' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : st === 'active' ? (
                        <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                      ) : (
                        <span className="w-4 h-4 rounded-full border border-white/[0.18] shrink-0" />
                      )}
                      <span className={`text-[13px] ${st === 'pending' ? 'text-neutral-500' : 'text-white'}`}>{s.title}</span>
                      {details[s.id] && <span className="ml-auto text-[11px] text-neutral-400 text-right">{details[s.id]}</span>}
                    </div>
                    <AnimatePresence initial={false}>
                      {lines.map((t) => (
                        <motion.p
                          key={t.key}
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          className="pl-[26px] mt-1 text-xs text-neutral-400 leading-relaxed break-words"
                        >
                          {t.text}
                        </motion.p>
                      ))}
                    </AnimatePresence>
                  </li>
                );
              })}
              {error && (
                <li className="rounded-xl border border-red-500/30 bg-red-500/[0.06] px-3 py-2.5 text-xs text-red-400 flex items-center justify-between gap-3">
                  <span>{error}</span>
                  <PremiumButton size="sm" variant="secondary" leftIcon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </PremiumButton>
                </li>
              )}
            </ol>
          </motion.div>
        ) : (
          <motion.div key="report" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
            <InvestigationReportView report={report} durationMs={duration} />
            <div className="mt-6 pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-end gap-2">
              <span className="mr-auto text-[11px] text-neutral-500">Saved to the incident. Approve or reject the response plan on the incident page.</span>
              <Link to={`/incidents/${incidentId}/investigation`}>
                <PremiumButton size="sm" variant="secondary">Open investigation canvas</PremiumButton>
              </Link>
              <PremiumButton size="sm" variant="primary" onClick={onClose}>Done</PremiumButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {running && <span className="sr-only">Investigation in progress</span>}
    </PremiumModal>
  );
};
