import React, { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight, FileText, Filter, RefreshCw, Sparkles, X } from 'lucide-react';
import { DateRangePicker } from '@/components/ui/DatePickers';
import { SearchInput } from '@/components/ui/SearchInput';
import { SeverityBadge } from '@/components/ui/SeverityBadge';
import { SkeletonLoader } from '@/components/ui/SkeletonLoader';
import { api } from '@/services/api/apiClient';
import { ago, utc } from '@/features/assistant/AssistantBlocks';

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const PAGE_SIZES = [10, 20, 50];

const statusTone = (code: string) => (code.startsWith('5') ? 'text-red-300 bg-red-500/10' : code.startsWith('4') ? 'text-amber-200 bg-amber-500/10' : 'text-emerald-200 bg-emerald-500/10');

/** Attack reports SENTRIX writes for every incident, with date, text, threat and severity filters. */
export const ReportsPage: React.FC = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => ({
    from: params.get('from') ?? undefined,
    to: params.get('to') ?? undefined,
    q: params.get('q') ?? undefined,
    threat: params.get('threat') ?? undefined,
    severity: params.get('severity')?.split(',').filter(Boolean) ?? [],
    page: Number(params.get('page') ?? 1) || 1,
    page_size: Number(params.get('size') ?? 20) || 20,
  }), [params]);
  const update = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    if (resetPage) next.delete('page');
    setParams(next, { replace: true });
  };

  const apiFilters = {
    ...filters,
    from: filters.from ? `${filters.from}T00:00:00Z` : undefined,
    to: filters.to ? `${filters.to}T23:59:59Z` : undefined,
  };
  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ['reports', apiFilters],
    queryFn: () => api.getReports(apiFilters),
    placeholderData: keepPreviousData,
    refetchInterval: 20_000,
  });
  const { data: threats = [] } = useQuery({ queryKey: ['reportThreats'], queryFn: () => api.getReportThreats(), refetchInterval: 60_000 });
  const active = !!(filters.from || filters.q || filters.threat || filters.severity.length);
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const first = total ? (filters.page - 1) * filters.page_size + 1 : 0;
  const last = Math.min(total, filters.page * filters.page_size);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-400" />
            <h2 className="text-lg font-bold text-white">Attack reports</h2>
          </div>
          <p className="text-xs text-neutral-400 mt-0.5 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-indigo-300" /> Written automatically for every detected incident, and kept up to date as more events arrive.
          </p>
        </div>
        <button type="button" onClick={() => refetch()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-neutral-300 hover:text-white">
          <RefreshCw className={clsx('w-3.5 h-3.5', isFetching && 'animate-spin')} /> Refresh
        </button>
      </div>

      <section className="rounded-xl border border-white/[0.07] bg-[#12151E] p-3 flex flex-wrap items-center gap-2" aria-label="Report filters">
        <div className="w-full sm:w-[300px]">
          <SearchInput value={filters.q ?? ''} onChange={(v) => update({ q: v || null })} placeholder="Search IP, incident, threat, path, log text…" />
        </div>
        <DateRangePicker
          value={{ from: filters.from ?? null, to: filters.to ?? null }}
          onChange={(r) => update({ from: r.from, to: r.to })}
          placeholder="Any date"
          label="Attack date range"
        />
        <label className="sr-only" htmlFor="report-threat">Threat</label>
        <select
          id="report-threat"
          value={filters.threat ?? ''}
          onChange={(e) => update({ threat: e.target.value || null })}
          className="rounded-lg border border-white/[0.1] bg-[#12151E] px-2.5 py-1.5 text-[12px] text-neutral-200 max-w-[240px]"
        >
          <option value="">All threats</option>
          {threats.map((t) => <option key={t.key} value={t.key}>{t.name} ({t.reports})</option>)}
        </select>
        <div className="flex items-center gap-1" role="group" aria-label="Severity">
          {SEVERITIES.map((s) => {
            const on = filters.severity.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => update({ severity: (on ? filters.severity.filter((x) => x !== s) : [...filters.severity, s]).join(',') || null })}
                className={clsx('rounded-md border px-2 py-1 text-[10.5px] font-medium', on ? 'border-indigo-400 bg-indigo-500/20 text-indigo-100' : 'border-white/[0.08] text-neutral-400 hover:text-white')}
              >
                {s}
              </button>
            );
          })}
        </div>
        {active && (
          <button type="button" onClick={() => setParams(new URLSearchParams(), { replace: true })} className="inline-flex items-center gap-1 text-[11.5px] text-neutral-400 hover:text-white">
            <X className="w-3.5 h-3.5" /> Clear filters
          </button>
        )}
        <span className="ml-auto text-[11px] text-neutral-500 flex items-center gap-1"><Filter className="w-3 h-3" /> {total} report{total === 1 ? '' : 's'}</span>
      </section>

      {error ? (
        <div role="alert" className="text-[12px] text-red-300">{(error as Error).message}</div>
      ) : isLoading ? (
        <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <SkeletonLoader key={i} className="h-14 w-full" />)}</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-white/[0.07] bg-[#12151E] p-10 text-center">
          <FileText className="w-8 h-8 text-neutral-600 mx-auto" />
          <p className="mt-3 text-[13px] text-neutral-300">{active ? 'No reports match these filters.' : 'No attack reports yet.'}</p>
          <p className="text-[11.5px] text-neutral-500 mt-1">{active ? 'Widen the date range or clear the filters.' : 'A report appears here seconds after SENTRIX detects an incident. Simulate a learned threat to see one.'}</p>
        </div>
      ) : (
        <div className="rounded-xl border border-white/[0.07] bg-[#12151E] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]" aria-label="Attack reports">
              <thead className="bg-white/[0.02]">
                <tr className="text-left text-[10px] uppercase tracking-wide text-neutral-500">
                  <th className="px-3 py-2 font-medium">Attack window (UTC)</th>
                  <th className="px-3 py-2 font-medium">Severity</th>
                  <th className="px-3 py-2 font-medium">Threat · incident</th>
                  <th className="px-3 py-2 font-medium">Source IPs</th>
                  <th className="px-3 py-2 font-medium text-right">Events</th>
                  <th className="px-3 py-2 font-medium">Status codes</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id} onClick={() => navigate(`/reports/${r.id}`)} className="border-t border-white/[0.05] hover:bg-white/[0.025] cursor-pointer align-top">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="text-neutral-100">{utc(r.first_seen ?? r.created_at)}</div>
                      <div className="text-[10.5px] text-neutral-500">to {utc(r.last_seen ?? r.created_at, false)} · {ago(r.last_seen ?? r.created_at)}</div>
                    </td>
                    <td className="px-3 py-2.5">{r.severity ? <SeverityBadge severity={r.severity} size="sm" /> : <span className="text-neutral-500">—</span>}</td>
                    <td className="px-3 py-2.5 max-w-[340px]">
                      <Link to={`/reports/${r.id}`} onClick={(e) => e.stopPropagation()} className="text-neutral-100 hover:text-indigo-200 font-medium line-clamp-1">{r.threat_name ?? r.title}</Link>
                      <div className="text-[10.5px] text-neutral-500 font-mono">{r.incident_id ?? '—'}{r.source === 'MANUAL' ? ' · manual' : ''}</div>
                      {r.summary && <div className="text-[11px] text-neutral-400 line-clamp-1 mt-0.5" title={r.summary}>{r.summary}</div>}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-neutral-300">
                      {(r.source_ips ?? []).slice(0, 2).map((ip) => <div key={ip}>{ip}</div>)}
                      {(r.source_ips?.length ?? 0) > 2 && <div className="text-neutral-500">+{(r.source_ips?.length ?? 0) - 2} more</div>}
                    </td>
                    <td className="px-3 py-2.5 text-right text-neutral-100 font-semibold">{r.event_count}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1 max-w-[150px]">
                        {Object.entries(r.status_codes ?? {}).slice(0, 4).map(([code, n]) => (
                          <span key={code} className={clsx('px-1.5 py-[1px] rounded font-mono text-[10.5px]', statusTone(code))}>{code}×{n}</span>
                        ))}
                        {!Object.keys(r.status_codes ?? {}).length && <span className="text-neutral-600">—</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-neutral-300">{r.status ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.06] px-3 py-2 text-[11.5px] text-neutral-400" aria-label="Pagination">
            <span>{first}–{last} of {total}</span>
            <label className="flex items-center gap-1.5">
              Rows
              <select value={filters.page_size} onChange={(e) => update({ size: e.target.value })} className="rounded-md border border-white/[0.1] bg-[#12151E] px-1.5 py-0.5 text-neutral-200" aria-label="Rows per page">
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <div className="ml-auto flex items-center gap-1">
              <button type="button" disabled={filters.page <= 1} onClick={() => update({ page: String(filters.page - 1) }, false)} className="p-1 rounded-md border border-white/[0.1] disabled:opacity-30 hover:text-white" aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
              <span className="px-2">Page {filters.page} of {data?.pages ?? 1}</span>
              <button type="button" disabled={filters.page >= (data?.pages ?? 1)} onClick={() => update({ page: String(filters.page + 1) }, false)} className="p-1 rounded-md border border-white/[0.1] disabled:opacity-30 hover:text-white" aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
