import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Crosshair,
  ExternalLink,
  FileText,
  Info,
  ListChecks,
  MessageCircleQuestion,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { Markdown } from '@/components/ui/Markdown';
import { DatePicker, DateRangePicker, TimePicker, formatDay, type DateRange } from '@/components/ui/DatePickers';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import type { AssistantBlock, AssistantIncidentRow, AssistantThreatCard, BlockTone } from '@/types';

export interface BlockHandlers {
  /** Ask a follow-up question as the analyst. */
  onPrompt: (text: string) => void;
  /** Answer a question block of message `messageId`. */
  onAnswer: (messageId: string, questionId: string, value: unknown, label: string) => void;
  busy: boolean;
}

const SEV_COLOR: Record<string, string> = { CRITICAL: '#e5484d', HIGH: '#f76b15', MEDIUM: '#ffc53d', LOW: '#3e63dd', INFO: '#8b8d98' };
const TONE: Record<BlockTone, { cls: string; Icon: React.ComponentType<{ className?: string }> }> = {
  info: { cls: 'border-sky-500/30 bg-sky-500/[0.07] text-sky-100', Icon: Info },
  success: { cls: 'border-emerald-500/30 bg-emerald-500/[0.07] text-emerald-100', Icon: CheckCircle2 },
  warning: { cls: 'border-amber-500/35 bg-amber-500/[0.08] text-amber-100', Icon: AlertTriangle },
  danger: { cls: 'border-red-500/35 bg-red-500/[0.08] text-red-100', Icon: ShieldAlert },
};
const toneText: Record<string, string> = { info: 'text-sky-300', success: 'text-emerald-300', warning: 'text-amber-300', danger: 'text-red-300' };

export const utc = (iso?: string | null, withDate = true) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, withDate ? { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false } : { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false }) + ' UTC';
};
export const ago = (iso?: string | null) => {
  if (!iso) return '';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
/** Table cells: timestamps read like the rest of the UI ("15 Dec, 08:24 UTC") and never wrap. */
const cell = (v: unknown) => {
  const t = String(v ?? '');
  if (ISO_RE.test(t)) return <span className="whitespace-nowrap tabular-nums">{utc(/(Z|[+-]\d{2}:?\d{2})$/.test(t) ? t : t + 'Z')}</span>;
  return t;
};

const Section: React.FC<{ title?: string; icon?: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }> = ({ title, icon, children, right }) => (
  <section className="rounded-xl border border-white/[0.07] bg-[#141823] p-3">
    {(title || right) && (
      <div className="flex items-center gap-2 mb-2">
        {icon}
        {title && <h4 className="text-[12px] font-semibold text-white">{title}</h4>}
        <div className="ml-auto">{right}</div>
      </div>
    )}
    {children}
  </section>
);

// ------------------------------------------------------------------------------ charts
const tickStyle = { fill: '#8b8d98', fontSize: 10 };
const tooltipStyle = { background: '#161A24', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, fontSize: 11, color: '#e5e7eb' };

const ChartBlock: React.FC<{ b: Extract<AssistantBlock, { type: 'chart' }> }> = ({ b }) => {
  const data = b.data ?? [];
  const empty = !data.length || (b.metric === 'incidents_over_time' && !b.total);
  const fmtT = (t: string) => {
    const d = new Date(t);
    return (b.bucket_seconds ?? 3600) >= 86400
      ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
      : d.toLocaleString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });
  };
  const range = b.window ? `${formatDay(b.window.from.slice(0, 10))} – ${formatDay(b.window.to.slice(0, 10))}` : '';
  let body: React.ReactNode;
  if (b.error) body = <p className="text-[11.5px] text-red-300">{b.error}</p>;
  else if (empty) body = <p className="text-[11.5px] text-neutral-500 py-6 text-center">No incidents in this period.</p>;
  else if (b.metric === 'incidents_over_time') {
    const series = (b.series ?? ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).filter((s) => data.some((p) => Number(p[s]) > 0));
    const Chart = b.chart === 'line' ? LineChart : b.chart === 'bar' ? BarChart : AreaChart;
    body = (
      <ResponsiveContainer width="100%" height={190}>
        <Chart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
          <XAxis dataKey="t" tickFormatter={fmtT} tick={tickStyle} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis allowDecimals={false} tick={tickStyle} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(t) => utc(String(t))} />
          {series.length > 1 && <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 10.5, color: '#a1a1aa' }} />}
          {series.map((s) =>
            b.chart === 'line' ? <Line key={s} type="monotone" dataKey={s} stroke={SEV_COLOR[s]} strokeWidth={2} dot={false} />
              : b.chart === 'bar' ? <Bar key={s} dataKey={s} stackId="a" fill={SEV_COLOR[s]} radius={[3, 3, 0, 0]} />
                : <Area key={s} type="monotone" dataKey={s} stackId="a" stroke={SEV_COLOR[s]} strokeWidth={2} fill={SEV_COLOR[s]} fillOpacity={0.18} />,
          )}
        </Chart>
      </ResponsiveContainer>
    );
  } else if (b.chart === 'pie') {
    body = (
      <div className="flex items-center gap-3">
        <ResponsiveContainer width="55%" height={170}>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="label" innerRadius={42} outerRadius={70} stroke="#141823" strokeWidth={2}>
              {data.map((d, n) => <Cell key={n} fill={SEV_COLOR[String(d.label)] ?? ['#6e8ff5', '#4cc38a', '#ffc53d', '#e5484d', '#a78bfa'][n % 5]} />)}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} />
          </PieChart>
        </ResponsiveContainer>
        <ul className="space-y-1 text-[11.5px]">
          {data.map((d, n) => (
            <li key={n} className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full" style={{ background: SEV_COLOR[String(d.label)] ?? '#6e8ff5' }} />
              <span className="text-neutral-300">{String(d.label)}</span>
              <span className="text-white font-semibold">{String(d.value)}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  } else {
    body = (
      <ResponsiveContainer width="100%" height={Math.max(120, data.length * 30 + 20)}>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 28, bottom: 0, left: 0 }}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="label" width={170} tick={{ ...tickStyle, fill: '#c4c4cc' }} axisLine={false} tickLine={false}
            tickFormatter={(v: string) => (v.length > 26 ? `${v.slice(0, 25)}…` : v)} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
          <Bar dataKey="value" name={b.metric === 'top_sources' ? 'Events' : 'Incidents'} fill="#6e8ff5" radius={[0, 4, 4, 0]} barSize={14}
            label={{ position: 'right', fill: '#c4c4cc', fontSize: 10.5 }} />
        </BarChart>
      </ResponsiveContainer>
    );
  }
  const title = b.title || { incidents_over_time: 'Incidents over time', incidents_by_severity: 'Incidents by severity', incidents_by_threat: 'Incidents by threat', top_sources: 'Top attacking sources' }[b.metric];
  return (
    <Section title={title} right={<span className="text-[10px] text-neutral-500">{range}{b.metric === 'incidents_over_time' && b.total != null ? ` · ${b.total} total` : ''}</span>}>
      <div aria-label={title} role="img">{body}</div>
    </Section>
  );
};

// ------------------------------------------------------------------------------ live data blocks
const IncidentsBlock: React.FC<{ b: Extract<AssistantBlock, { type: 'incidents' }> }> = ({ b }) => {
  const rows: AssistantIncidentRow[] = b.rows ?? [];
  return (
    <Section title={b.title || 'Incidents'} icon={<ShieldAlert className="w-3.5 h-3.5 text-red-300" />} right={<Link to="/incidents" className="text-[10.5px] text-indigo-300 hover:text-indigo-200">All incidents →</Link>}>
      {b.error ? <p className="text-[11.5px] text-red-300">{b.error}</p> : rows.length === 0 ? (
        <p className="text-[11.5px] text-neutral-500">No incidents match.</p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-[11.5px]" aria-label={b.title || 'Incidents'}>
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wide text-neutral-500">
                <th className="px-1 py-1 font-medium">Incident</th>
                <th className="px-1 py-1 font-medium">Severity</th>
                <th className="px-1 py-1 font-medium">Threat · source</th>
                <th className="px-1 py-1 font-medium text-right">Events</th>
                <th className="px-1 py-1 font-medium">Last seen</th>
                <th className="px-1 py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-white/[0.05] hover:bg-white/[0.02]">
                  <td className="px-1 py-1.5">
                    <Link to={`/incidents/${r.id}`} className="font-mono text-indigo-300 hover:text-indigo-200">{r.id}</Link>
                    <div className="text-[10px] text-neutral-500">{r.status}</div>
                  </td>
                  <td className="px-1 py-1.5"><SeverityBadge severity={r.severity} size="sm" /></td>
                  <td className="px-1 py-1.5 max-w-[240px]">
                    <div className="text-neutral-200 truncate" title={r.title}>{r.threat || r.category}</div>
                    <div className="text-[10px] font-mono text-neutral-500">{r.source_ip ?? '—'}{r.mitre ? ` · ${r.mitre}` : ''}</div>
                  </td>
                  <td className="px-1 py-1.5 text-right text-neutral-200 font-semibold">{r.events}</td>
                  <td className="px-1 py-1.5 whitespace-nowrap">
                    <div className="text-neutral-200">{utc(r.last_seen)}</div>
                    <div className="text-[10px] text-neutral-500">{ago(r.last_seen)}</div>
                  </td>
                  <td className="px-1 py-1.5 text-right">
                    {r.report_id && <Link to={`/reports/${r.report_id}`} className="inline-flex items-center gap-1 text-[10.5px] text-neutral-400 hover:text-white" aria-label={`Report for ${r.id}`}><FileText className="w-3 h-3" /> Report</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
};

const ThreatsBlock: React.FC<{ b: Extract<AssistantBlock, { type: 'threats' }> }> = ({ b }) => {
  const items: AssistantThreatCard[] = b.items ?? [];
  return (
    <Section title={b.title || 'Learned attacks'} icon={<BookOpen className="w-3.5 h-3.5 text-emerald-300" />} right={<Link to="/knowledge/detections?tab=threats" className="text-[10.5px] text-indigo-300 hover:text-indigo-200">Threats & emulations →</Link>}>
      {b.error ? <p className="text-[11.5px] text-red-300">{b.error}</p> : items.length === 0 ? (
        <p className="text-[11.5px] text-neutral-500">SENTRIX has not learned any attacks yet. Train a knowledge document to teach it one.</p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-2">
          {items.map((t) => (
            <article key={t.key} className="rounded-lg border border-white/[0.07] bg-black/20 p-2.5" aria-label={t.name}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-white truncate" title={t.name}>{t.name}</div>
                  <div className="text-[10px] font-mono text-neutral-500">{t.mitre ?? t.category}{t.source === 'LEARNED' ? ' · learned' : ' · built-in'}</div>
                </div>
                <SeverityBadge severity={t.severity} size="sm" />
              </div>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 mt-2 text-[10.5px]">
                <dt className="text-neutral-500">Learned</dt><dd className="text-neutral-200 text-right">{t.learned_at ? formatDay(t.learned_at.slice(0, 10)) : '—'}</dd>
                <dt className="text-neutral-500">Detections</dt><dd className="text-neutral-200 text-right">{t.detections} live · {t.detection_hits} hits</dd>
                <dt className="text-neutral-500">Incidents</dt><dd className="text-neutral-200 text-right">{t.incidents}{t.events ? ` · ${t.events} events` : ''}</dd>
                <dt className="text-neutral-500">Last seen</dt><dd className="text-neutral-200 text-right">{t.last_incident ? utc(t.last_incident) : t.last_detected ? utc(t.last_detected) : 'never'}</dd>
                {t.peak_hour_utc != null && (<><dt className="text-neutral-500">Usually at</dt><dd className="text-amber-200 text-right flex items-center justify-end gap-1"><Clock className="w-3 h-3" />{String(t.peak_hour_utc).padStart(2, '0')}:00 UTC</dd></>)}
              </dl>
              {t.learned_from && <p className="mt-1.5 text-[10px] text-neutral-500 truncate" title={t.learned_from}>from “{t.learned_from}”</p>}
              <div className="mt-2 flex gap-2">
                {t.simulatable && (
                  <Link to="/knowledge/agents" className="inline-flex items-center gap-1 rounded-md border border-[#ff4d4f]/40 bg-[#ff4d4f]/10 px-2 py-0.5 text-[10.5px] text-[#ffb3b3] hover:bg-[#ff4d4f]/20">
                    <Crosshair className="w-3 h-3" /> Simulate
                  </Link>
                )}
                <Link to={`/knowledge/detections?tab=threats&threat=${encodeURIComponent(t.key)}`} className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] px-2 py-0.5 text-[10.5px] text-neutral-300 hover:text-white">
                  Details <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </Section>
  );
};

// ------------------------------------------------------------------------------ questions
const QuestionBlock: React.FC<{
  b: Extract<AssistantBlock, { type: 'question' }>;
  messageId: string;
  answered?: string | null;
  handlers: BlockHandlers;
}> = ({ b, messageId, answered, handlers }) => {
  const [single, setSingle] = useState<string | null>(null);
  const [multi, setMulti] = useState<string[]>([]);
  const [range, setRange] = useState<DateRange>({ from: null, to: null });
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string>('09:00');
  const [text, setText] = useState('');
  const [other, setOther] = useState('');
  const disabled = !!answered || handlers.busy;

  const submit = () => {
    let value: unknown = null;
    let label = '';
    if (b.kind === 'single') {
      value = other.trim() || single;
      label = other.trim() || b.options.find((o) => o.value === single)?.label || '';
    } else if (b.kind === 'multi') {
      const vals = [...multi, ...(other.trim() ? [other.trim()] : [])];
      value = vals;
      label = vals.map((v) => b.options.find((o) => o.value === v)?.label ?? v).join(', ');
    } else if (b.kind === 'date_range') {
      value = { from: range.from, to: range.to ?? range.from };
      label = `${formatDay(range.from)} – ${formatDay(range.to ?? range.from)}`;
    } else if (b.kind === 'date') {
      value = date;
      label = formatDay(date);
    } else if (b.kind === 'time') {
      value = time;
      label = `${time} UTC`;
    } else if (b.kind === 'datetime') {
      value = date ? `${date}T${time}:00Z` : null;
      label = `${formatDay(date)} ${time} UTC`;
    } else {
      value = text.trim();
      label = text.trim();
    }
    if (value == null || value === '' || (Array.isArray(value) && !value.length)) return;
    handlers.onAnswer(messageId, b.id, value, label);
  };
  const ready =
    (b.kind === 'single' && (single || other.trim())) || (b.kind === 'multi' && (multi.length || other.trim())) ||
    (b.kind === 'date_range' && range.from) || (b.kind === 'date' && date) || b.kind === 'time' ||
    (b.kind === 'datetime' && date) || (b.kind === 'text' && text.trim());

  return (
    <section className={clsx('rounded-xl border p-3', answered ? 'border-white/[0.07] bg-[#141823]' : 'border-indigo-500/40 bg-indigo-500/[0.06]')} aria-label={b.prompt}>
      <div className="flex items-start gap-2">
        <MessageCircleQuestion className="w-4 h-4 text-indigo-300 mt-0.5 shrink-0" aria-hidden />
        <p className="text-[12.5px] font-medium text-white">{b.prompt}</p>
      </div>
      {answered ? (
        <p className="mt-2 ml-6 inline-flex items-center gap-1.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 px-2 py-1 text-[11.5px] text-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5" /> {answered}
        </p>
      ) : (
        <div className="mt-2.5 ml-6 space-y-2">
          {(b.kind === 'single' || b.kind === 'multi') && (
            <div className="grid sm:grid-cols-2 gap-1.5" role={b.kind === 'single' ? 'radiogroup' : 'group'} aria-label={b.prompt}>
              {b.options.map((o) => {
                const on = b.kind === 'single' ? single === o.value : multi.includes(o.value);
                return (
                  <button
                    key={o.value}
                    type="button"
                    role={b.kind === 'single' ? 'radio' : 'checkbox'}
                    aria-checked={on}
                    disabled={disabled}
                    onClick={() => (b.kind === 'single' ? setSingle(o.value) : setMulti((m) => (on ? m.filter((x) => x !== o.value) : [...m, o.value])))}
                    className={clsx('text-left rounded-lg border px-2.5 py-2 transition-colors', on ? 'border-indigo-400 bg-indigo-500/20' : 'border-white/[0.1] bg-black/20 hover:border-white/25')}
                  >
                    <div className="flex items-center gap-2">
                      <span className={clsx('w-3.5 h-3.5 shrink-0 border flex items-center justify-center', b.kind === 'single' ? 'rounded-full' : 'rounded', on ? 'border-indigo-300 bg-indigo-500' : 'border-neutral-500')}>
                        {on && <span className={clsx('bg-white', b.kind === 'single' ? 'w-1.5 h-1.5 rounded-full' : 'w-2 h-2 rounded-sm')} />}
                      </span>
                      <span className="text-[12px] text-neutral-100 font-medium">{o.label}</span>
                    </div>
                    {o.description && <p className="mt-0.5 ml-5.5 pl-[22px] text-[10.5px] text-neutral-400 line-clamp-2">{o.description}</p>}
                  </button>
                );
              })}
            </div>
          )}
          {(b.kind === 'single' || b.kind === 'multi') && b.allow_other && (
            <input value={other} onChange={(e) => setOther(e.target.value)} disabled={disabled} placeholder="Something else…" aria-label="Other answer"
              className="w-full bg-black/20 border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[12px] text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50" />
          )}
          {b.kind === 'date_range' && <DateRangePicker value={range} onChange={setRange} placeholder="Choose dates" />}
          {(b.kind === 'date' || b.kind === 'datetime') && <DatePicker value={date} onChange={setDate} />}
          {(b.kind === 'time' || b.kind === 'datetime') && <TimePicker value={time} onChange={setTime} />}
          {b.kind === 'text' && (
            <input value={text} onChange={(e) => setText(e.target.value)} disabled={disabled} placeholder={b.placeholder || 'Type your answer'} aria-label="Answer"
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              className="w-full bg-black/20 border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-[12px] text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50" />
          )}
          <button type="button" onClick={submit} disabled={disabled || !ready} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-40">
            Continue <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </section>
  );
};

// ------------------------------------------------------------------------------ evidence
/** A log line with the spans a learned detection matched highlighted. */
const HighlightedLine: React.FC<{ line: string; spans?: number[][] }> = ({ line, spans }) => {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end] of [...(spans ?? [])].sort((a, b) => a[0] - b[0])) {
    if (start < at || end <= start) continue;
    if (start > at) parts.push(line.slice(at, start));
    parts.push(<mark key={start} className="bg-amber-400/25 text-amber-100 rounded-[3px] px-0.5">{line.slice(start, end)}</mark>);
    at = end;
  }
  parts.push(line.slice(at));
  return <>{parts}</>;
};

const EvidenceBlock: React.FC<{ b: Extract<AssistantBlock, { type: 'evidence' }> }> = ({ b }) => {
  if (b.error) return <p className="text-[11.5px] text-neutral-500">{b.error}</p>;
  const lines = b.lines ?? [];
  const more = Math.max(0, (b.total ?? lines.length) - lines.length);
  return (
    <section className="rounded-xl border border-white/[0.07] bg-[#0B0E15] overflow-hidden" aria-label={`Evidence for ${b.incident}`}>
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/[0.06] text-[11px]">
        <FileText className="w-3.5 h-3.5 text-amber-300" />
        <span className="font-semibold text-neutral-200">Key evidence</span>
        {b.incident && <Link to={`/incidents/${b.incident}`} className="font-mono text-indigo-300 hover:text-white">{b.incident}</Link>}
        {b.detections?.length ? <span className="text-neutral-500 truncate">· {b.detections.join(', ')}</span> : null}
      </div>
      <ol className="px-3 py-2 space-y-1 font-mono text-[11px] leading-relaxed">
        {lines.map((l, i) => (
          <li key={i} className="flex gap-2 min-w-0">
            <span className="text-neutral-600 shrink-0">{l.time ? utc(l.time, false) : '—'}</span>
            <span className="text-neutral-300 break-all"><HighlightedLine line={l.line} spans={l.highlights} /></span>
          </li>
        ))}
      </ol>
      {b.report_id && (
        <Link to={`/reports/${b.report_id}`} className="flex items-center gap-1 px-3 py-1.5 border-t border-white/[0.06] text-[10.5px] text-indigo-300 hover:text-white">
          {more ? `${more} more log line${more === 1 ? '' : 's'} in the attack report` : 'Open the attack report'} <ArrowRight className="w-3 h-3" />
        </Link>
      )}
    </section>
  );
};

// ------------------------------------------------------------------------------ renderer
export const AssistantBlocks: React.FC<{
  blocks: AssistantBlock[];
  messageId: string;
  answers: Record<string, string>;
  handlers: BlockHandlers;
  isLatest: boolean;
}> = ({ blocks, messageId, answers, handlers, isLatest }) => {
  const navigate = useNavigate();
  const sorted = useMemo(() => blocks, [blocks]);
  return (
    <div className="space-y-2.5">
      {sorted.map((b, n) => {
        const key = `${messageId}-${n}`;
        switch (b.type) {
          case 'text':
            return <Markdown key={key} text={b.markdown} />;
          case 'callout': {
            const t = TONE[b.tone] ?? TONE.info;
            return (
              <div key={key} role={b.tone === 'danger' || b.tone === 'warning' ? 'note' : undefined} className={clsx('rounded-xl border px-3 py-2.5 flex gap-2.5', t.cls)}>
                <t.Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="text-[12px] leading-relaxed">
                  {b.title && <div className="font-semibold">{b.title}</div>}
                  {b.text && <div className="opacity-90">{b.text}</div>}
                </div>
              </div>
            );
          }
          case 'stats':
            return (
              <div key={key} className={clsx('grid gap-2', b.items.length >= 4 ? 'grid-cols-2 sm:grid-cols-4' : b.items.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
                {b.items.map((s, i) => (
                  <div key={i} className="rounded-xl border border-white/[0.07] bg-[#141823] px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wide text-neutral-500">{s.label}</div>
                    <div className={clsx('text-[18px] font-semibold leading-tight mt-0.5', s.tone ? toneText[s.tone] : 'text-white')}>{s.value}</div>
                    {s.hint && <div className="text-[10px] text-neutral-500 mt-0.5 truncate">{s.hint}</div>}
                  </div>
                ))}
              </div>
            );
          case 'steps':
            return (
              <Section key={key} title={b.title} icon={<ListChecks className="w-3.5 h-3.5 text-indigo-300" />}>
                <ol className="space-y-2">
                  {b.items.map((s, i) => (
                    <li key={i} className="flex gap-2.5">
                      <span className="w-5 h-5 shrink-0 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-[10.5px] font-semibold text-indigo-200 flex items-center justify-center">{i + 1}</span>
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-white flex items-center gap-2 flex-wrap">
                          {s.title}
                          {s.tag && <span className="text-[9.5px] uppercase tracking-wide px-1.5 py-[1px] rounded bg-white/[0.06] text-neutral-400">{s.tag}</span>}
                        </div>
                        {s.detail && <div className="text-[11.5px] text-neutral-400 leading-relaxed mt-0.5">{s.detail}</div>}
                      </div>
                    </li>
                  ))}
                </ol>
              </Section>
            );
          case 'table':
            return (
              <Section key={key} title={b.title}>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11.5px]">
                    <thead><tr>{b.columns.map((c, i) => <th key={i} className="text-left font-semibold text-neutral-400 px-2 py-1 border-b border-white/[0.07] whitespace-nowrap">{c}</th>)}</tr></thead>
                    <tbody>{b.rows.map((r, i) => <tr key={i} className="border-b border-white/[0.04] last:border-0">{b.columns.map((_, j) => <td key={j} className="px-2 py-1.5 text-neutral-200 align-top">{cell(r[j])}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              </Section>
            );
          case 'chart':
            return <ChartBlock key={key} b={b} />;
          case 'incidents':
            return <IncidentsBlock key={key} b={b} />;
          case 'threats':
            return <ThreatsBlock key={key} b={b} />;
          case 'evidence':
            return <EvidenceBlock key={key} b={b} />;
          case 'question':
            return <QuestionBlock key={key} b={b} messageId={messageId} answered={answers[b.id] ?? (isLatest ? null : 'Skipped')} handlers={handlers} />;
          case 'actions':
            return (
              <div key={key} className="flex flex-wrap gap-1.5" aria-label="Suggested next steps">
                {b.items.map((a, i) =>
                  a.kind === 'link' ? (
                    <button key={i} type="button" onClick={() => navigate(a.value)} className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.03] px-2.5 py-1 text-[11px] text-neutral-200 hover:border-indigo-400/50 hover:text-white">
                      <ExternalLink className="w-3 h-3 text-indigo-300" /> {a.label}
                    </button>
                  ) : (
                    <button key={i} type="button" disabled={handlers.busy} onClick={() => handlers.onPrompt(a.value)} className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/[0.08] px-2.5 py-1 text-[11px] text-indigo-100 hover:bg-indigo-500/20 disabled:opacity-50">
                      <Sparkles className="w-3 h-3 text-indigo-300" /> {a.label}
                    </button>
                  ),
                )}
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
};
