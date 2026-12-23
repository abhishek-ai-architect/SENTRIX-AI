import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { clsx } from 'clsx';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowLeft, Copy, Download, FileSpreadsheet, FileText, Loader2, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import { ErrorState } from '@/components/ui/ErrorState';
import { Markdown } from '@/components/ui/Markdown';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { ago, utc } from '@/features/assistant/AssistantBlocks';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';
import type { AttackReportData, AttackReportLog } from '@/types';

const human = (s: number) => (s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 86400)} days`);
const statusTone = (code: number | string | null) => {
  const c = String(code ?? '');
  return c.startsWith('5') ? 'text-red-300 bg-red-500/10 border-red-500/25' : c.startsWith('4') ? 'text-amber-200 bg-amber-500/10 border-amber-500/25' : c ? 'text-emerald-200 bg-emerald-500/10 border-emerald-500/25' : 'text-neutral-500 border-white/[0.08]';
};

/** A log line with the matched indicator text highlighted. */
export const HighlightedLine: React.FC<{ log: Pick<AttackReportLog, 'line' | 'highlights'> }> = ({ log }) => {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [s, e] of log.highlights ?? []) {
    if (s > at) parts.push(log.line.slice(at, s));
    parts.push(<mark key={s} className="bg-red-500/25 text-red-100 rounded px-0.5">{log.line.slice(s, e)}</mark>);
    at = e;
  }
  if (at < log.line.length) parts.push(log.line.slice(at));
  return <code className="font-mono text-[11px] text-neutral-200 break-all">{parts}</code>;
};

const Card: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode; className?: string }> = ({ title, children, right, className }) => (
  <section className={clsx('rounded-xl border border-white/[0.07] bg-panel p-4', className)} aria-label={title}>
    <div className="flex items-center mb-3">
      <h3 className="text-[12.5px] font-semibold text-white">{title}</h3>
      <div className="ml-auto">{right}</div>
    </div>
    {children}
  </section>
);

const AttackReport: React.FC<{ d: AttackReportData }> = ({ d }) => {
  const [logFilter, setLogFilter] = useState<'all' | 'matched' | 'errors'>('all');
  const logs = useMemo(() => {
    const all = [...d.logs].reverse();
    if (logFilter === 'matched') return all.filter((l) => l.matched.length);
    if (logFilter === 'errors') return all.filter((l) => (l.status ?? 0) >= 400);
    return all;
  }, [d.logs, logFilter]);
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/[0.06] p-4 flex gap-3">
        <Sparkles className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
        <p className="text-[12.5px] text-neutral-100 leading-relaxed">{d.summary}</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
        {[
          ['First seen', utc(d.window.first_seen)],
          ['Last seen', utc(d.window.last_seen)],
          ['Duration', d.window.duration_seconds ? human(d.window.duration_seconds) : 'single burst'],
          ['Events', `${d.counts.events}`],
          ['Sources → targets', `${d.counts.sources} → ${d.counts.targets}`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-white/[0.07] bg-panel px-3 py-2">
            <div className="text-[10px] uppercase tracking-wide text-neutral-500">{k}</div>
            <div className="text-[14px] font-semibold text-white mt-0.5">{v}</div>
          </div>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Card title="Activity over time" className="lg:col-span-2" right={<span className="text-[10px] text-neutral-500">per {human(d.window.bucket_seconds)} · UTC</span>}>
          {d.timeline.length > 1 ? (
            <div role="img" aria-label="Events over time">
              <ResponsiveContainer width="100%" height={170}>
                <AreaChart data={d.timeline} margin={{ top: 4, right: 6, bottom: 0, left: -20 }}>
                  <CartesianGrid stroke="var(--sx-grid)" vertical={false} />
                  <XAxis dataKey="t" tickFormatter={(t) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })} tick={{ fill: 'var(--sx-axis)', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fill: 'var(--sx-axis)', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: 'var(--sx-tooltip)', border: '1px solid var(--sx-tooltip-border)', borderRadius: 8, fontSize: 11, color: 'var(--sx-ink)' }} labelFormatter={(t) => utc(String(t))} />
                  <Area type="linear" dataKey="count" name="Events" stroke="#e5484d" strokeWidth={2} fill="#e5484d" fillOpacity={0.18} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-[11.5px] text-neutral-500 py-8 text-center">All {d.counts.events} event{d.counts.events === 1 ? '' : 's'} arrived in one burst at {utc(d.window.first_seen)}.</p>
          )}
        </Card>
        <Card title="HTTP status codes">
          {Object.keys(d.status_codes).length ? (
            <ul className="space-y-1.5">
              {Object.entries(d.status_codes).map(([code, n]) => {
                const max = Math.max(...Object.values(d.status_codes));
                return (
                  <li key={code} className="flex items-center gap-2 text-[11.5px]">
                    <span className={clsx('w-12 text-center font-mono rounded border px-1', statusTone(code))}>{code}</span>
                    <div className="flex-1 h-2 rounded bg-white/[0.05] overflow-hidden"><div className="h-full rounded bg-indigo-400/70" style={{ width: `${(n / max) * 100}%` }} /></div>
                    <span className="w-8 text-right text-neutral-200">{n}</span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-[11.5px] text-neutral-500">Host or network telemetry: no HTTP status codes.</p>}
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Attacking sources">
          <table className="w-full text-[11.5px]">
            <thead><tr className="text-left text-[10px] uppercase text-neutral-500"><th className="pb-1">Source IP</th><th className="pb-1 pr-4 text-right">Events</th><th className="pb-1 pr-3">First → last seen</th><th className="pb-1">Codes</th></tr></thead>
            <tbody>
              {d.sources.map((s) => (
                <tr key={s.ip} className="border-t border-white/[0.05]">
                  <td className="py-1.5 font-mono text-neutral-100">{s.ip}</td>
                  <td className="py-1.5 pr-4 text-right text-neutral-100 font-semibold tabular-nums">{s.events}</td>
                  <td className="py-1.5 pr-3 text-neutral-400 whitespace-nowrap">{utc(s.first_seen, false)} → {utc(s.last_seen, false)}</td>
                  <td className="py-1.5"><div className="flex flex-wrap gap-1">{Object.entries(s.status_codes).map(([c, n]) => <span key={c} className={clsx('px-1 rounded border font-mono text-[10px]', statusTone(c))}>{c}×{n}</span>)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.targets.length > 0 && <p className="mt-2 text-[10.5px] text-neutral-500">Targets: {d.targets.map((t) => `${t.target} (${t.events})`).join(', ')}</p>}
        </Card>
        <Card title="Detections that fired" right={d.threat.key ? <Link to={`/knowledge/detections?tab=threats&threat=${encodeURIComponent(d.threat.key)}`} className="text-[10.5px] text-indigo-300 hover:text-indigo-200">{d.threat.name} →</Link> : null}>
          {d.detections.length ? (
            <ul className="space-y-2">
              {d.detections.map((x) => (
                <li key={x.name} className="text-[11.5px]">
                  <div className="flex items-center gap-2">
                    <span className="text-neutral-100 truncate flex-1" title={x.name}>{x.name}</span>
                    <span className="text-[10px] text-neutral-500">{x.kind}</span>
                    <span className="text-neutral-200 font-semibold">{x.hits} hit{x.hits === 1 ? '' : 's'}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded bg-white/[0.05] overflow-hidden" title={`Confidence ${Math.round(x.confidence * 100)}%`}><div className="h-full bg-emerald-400/70" style={{ width: `${Math.round(x.confidence * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          ) : <p className="text-[11.5px] text-neutral-500">Detected by a correlation rule (no learned pattern details).</p>}
          {d.threat.learned_at && <p className="mt-3 text-[10.5px] text-neutral-500">{d.threat.name} was learned {utc(d.threat.learned_at)}{d.threat.source === 'LEARNED' ? ' from the knowledge base' : ''}.</p>}
        </Card>
      </div>

      <Card
        title={`Highlighted log lines (${logs.length})`}
        right={
          <div className="flex gap-1" role="group" aria-label="Log filter">
            {(['all', 'matched', 'errors'] as const).map((f) => (
              <button key={f} type="button" aria-pressed={logFilter === f} onClick={() => setLogFilter(f)} className={clsx('rounded-md px-2 py-0.5 text-[10.5px] border', logFilter === f ? 'border-indigo-400 bg-indigo-500/20 text-indigo-100' : 'border-white/[0.08] text-neutral-400')}>
                {f === 'all' ? 'All' : f === 'matched' ? 'Matched' : '4xx/5xx'}
              </button>
            ))}
          </div>
        }
      >
        <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
          <table className="w-full text-[11.5px]" aria-label="Log lines">
            <thead className="sticky top-0 bg-panel"><tr className="text-left text-[10px] uppercase text-neutral-500"><th className="py-1 pr-2">Time (UTC)</th><th className="py-1 pr-2">Source</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Log line</th><th className="py-1">Matched detection</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className={clsx('border-t border-white/[0.04] align-top', l.matched.length && 'bg-red-500/[0.03]')}>
                  <td className="py-1.5 pr-2 whitespace-nowrap font-mono text-neutral-400">{l.time ? new Date(l.time).toISOString().slice(11, 19) : '—'}<div className="text-[9.5px] text-neutral-600">{l.time?.slice(0, 10)}</div></td>
                  <td className="py-1.5 pr-2 font-mono text-neutral-200 whitespace-nowrap">{l.source_ip}</td>
                  <td className="py-1.5 pr-2"><span className={clsx('px-1.5 rounded border font-mono text-[10.5px]', statusTone(l.status))}>{l.status ?? l.event_type?.slice(0, 10)}</span></td>
                  <td className="py-1.5 pr-2 min-w-[320px]"><HighlightedLine log={l} /></td>
                  <td className="py-1.5 text-[10.5px] text-red-200">{l.matched.join(', ') || <span className="text-neutral-600">—</span>}</td>
                </tr>
              ))}
              {logs.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-neutral-500">No log lines for this filter.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Recommended response" right={<span className="text-[10.5px] text-amber-200/80">Simulated · requires analyst approval</span>}>
        <ol className="space-y-2">
          {d.recommendations.map((r, i) => (
            <li key={i} className="flex gap-2.5 text-[12px]">
              <span className="w-5 h-5 shrink-0 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-[10.5px] font-semibold text-indigo-200 flex items-center justify-center">{i + 1}</span>
              <div>
                <span className="text-[10px] uppercase tracking-wide text-neutral-500 mr-2">{r.phase}</span>
                <span className="text-neutral-100">{r.description || r.action}</span>
                {r.target && <code className="ml-1.5 text-[11px] text-indigo-200">{r.target}</code>}
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
};

export const ReportDetailPage: React.FC = () => {
  const { reportId } = useParams<{ reportId: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { addToast } = useNotificationStore();
  const { data: report, isLoading, error } = useQuery({
    queryKey: ['reportDetail', reportId],
    queryFn: () => api.getReport(reportId!),
    enabled: !!reportId,
    refetchInterval: 30_000,
  });
  const regenerate = useMutation({
    mutationFn: () => api.generateReport(report!.incident_id!),
    onSuccess: (r) => { qc.setQueryData(['reportDetail', reportId], r); addToast({ type: 'success', title: 'Report refreshed', message: 'Rebuilt from the latest incident data.' }); },
    onError: (e: Error) => addToast({ type: 'error', title: 'Could not refresh', message: e.message }),
  });

  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const exportAs = async (format: 'pdf' | 'xlsx') => {
    if (!report) return;
    setExporting(format);
    try {
      await api.downloadReport(report.id, format);
    } catch (e) {
      addToast({ type: 'error', title: 'Export failed', message: (e as Error).message });
    } finally {
      setExporting(null);
    }
  };

  const download = () => {
    if (!report) return;
    const blob = new Blob([report.markdown_content], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) return <div className="space-y-4"><SkeletonLoader className="h-8 w-64" /><SkeletonLoader className="h-24 w-full" /><SkeletonLoader className="h-64 w-full" /></div>;
  if (error || !report) return <ErrorState title="Report not found" message={`Report ${reportId} could not be retrieved.`} onRetry={() => navigate('/reports')} />;

  const d = report.data_json;
  return (
    <div className="space-y-5 print:space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <button type="button" onClick={() => navigate('/reports')} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] text-neutral-400 hover:text-white print:hidden"><ArrowLeft className="w-4 h-4" /> Reports</button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            {report.severity && <SeverityBadge severity={report.severity} />}
            <h2 className="text-[16px] font-bold text-white">{report.title}</h2>
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 flex flex-wrap gap-x-3">
            <span className="font-mono">{report.id}</span>
            {report.incident_id && <Link to={`/incidents/${report.incident_id}`} className="text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1"><ShieldAlert className="w-3 h-3" />{report.incident_id}</Link>}
            {report.status && <span>Status {report.status}</span>}
            <span>{report.source === 'AUTO' ? 'Written automatically' : 'Generated'} {ago(report.updated_at ?? report.created_at)}</span>
          </div>
        </div>
        <div className="flex gap-1.5 print:hidden">
          {report.incident_id && (
            <button type="button" onClick={() => regenerate.mutate()} disabled={regenerate.isPending} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-[11.5px] text-neutral-300 hover:text-white">
              <RefreshCw className={clsx('w-3.5 h-3.5', regenerate.isPending && 'animate-spin')} /> Refresh
            </button>
          )}
          <button type="button" onClick={() => { navigator.clipboard.writeText(report.markdown_content); addToast({ type: 'success', title: 'Copied', message: 'Report copied as markdown.' }); }} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-[11.5px] text-neutral-300 hover:text-white"><Copy className="w-3.5 h-3.5" /> Copy</button>
          <button type="button" onClick={download} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-[11.5px] text-neutral-300 hover:text-white"><Download className="w-3.5 h-3.5" /> Markdown</button>
          <button type="button" onClick={() => exportAs('xlsx')} disabled={!!exporting} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-[11.5px] text-neutral-300 hover:text-white disabled:opacity-60">{exporting === 'xlsx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />} Excel</button>
          <button type="button" onClick={() => exportAs('pdf')} disabled={!!exporting} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-[11.5px] font-semibold text-on-accent disabled:opacity-60">{exporting === 'pdf' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} PDF</button>
        </div>
      </div>
      {d ? <AttackReport d={d} /> : (
        <section className="rounded-xl border border-white/[0.07] bg-panel p-6">
          <div className="flex items-center gap-2 mb-3 text-[11px] text-neutral-500"><FileText className="w-3.5 h-3.5" /> Report document</div>
          <Markdown text={report.markdown_content} />
        </section>
      )}
    </div>
  );
};
