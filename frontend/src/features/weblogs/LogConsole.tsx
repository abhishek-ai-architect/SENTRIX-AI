import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertOctagon, AlertTriangle, ArrowDownToLine, Info, Pause, Play, Search, ShieldAlert, X, XCircle } from 'lucide-react';
import { clsx } from 'clsx';
import type { WebLogLevel, WebLogRecord } from '@/types';
import {
  LEVELS,
  LEVEL_META,
  LogFilter,
  METHOD_CLASS,
  STATUS_CLASSES,
  STATUS_CLASS_META,
  StatusClass,
  formatTime,
  matchesFilter,
  statusClass,
  statusTextClass,
} from './logEncoding';

/** Rows rendered at once; older matches stay in memory and are reachable by filtering. */
export const MAX_ROWS = 600;

const LEVEL_ICON: Record<WebLogLevel, React.ElementType> = {
  INFO: Info,
  WARN: AlertTriangle,
  ERROR: XCircle,
  CRITICAL: AlertOctagon,
};

export const LevelBadge: React.FC<{ level: WebLogLevel }> = ({ level }) => {
  const Icon = LEVEL_ICON[level];
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 px-1.5 rounded border text-[10px] font-semibold leading-[18px] w-[74px]',
        LEVEL_META[level].badge
      )}
    >
      <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      {level}
    </span>
  );
};

export const LogConsole: React.FC<{
  records: WebLogRecord[];
  paused: boolean;
  pending: number;
  onTogglePause: () => void;
  selectedId: string | null;
  onSelect: (record: WebLogRecord | null) => void;
}> = ({ records, paused, pending, onTogglePause, selectedId, onSelect }) => {
  const [levels, setLevels] = useState<Set<WebLogLevel>>(new Set(LEVELS));
  const [classes, setClasses] = useState<Set<StatusClass>>(new Set(STATUS_CLASSES));
  const [threatsOnly, setThreatsOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [follow, setFollow] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const programmatic = useRef(false);

  const filter: LogFilter = useMemo(() => ({ levels, classes, threatsOnly, search }), [levels, classes, threatsOnly, search]);
  const matching = useMemo(() => records.filter((r) => matchesFilter(r, filter)), [records, filter]);
  const visible = matching.length > MAX_ROWS ? matching.slice(matching.length - MAX_ROWS) : matching;
  const counts = useMemo(() => {
    const lv: Record<string, number> = {};
    const sc: Record<string, number> = {};
    for (const r of records) {
      lv[r.level] = (lv[r.level] ?? 0) + 1;
      const c = statusClass(r.status);
      sc[c] = (sc[c] ?? 0) + 1;
    }
    return { lv, sc };
  }, [records]);

  // Follow the tail: keep the newest line in view unless the analyst scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !follow) return;
    programmatic.current = true;
    el.scrollTop = el.scrollHeight;
  }, [visible, follow]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    if (programmatic.current) {
      programmatic.current = false;
      return;
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    setFollow(atBottom);
  };

  useEffect(() => {
    if (search) setFollow(true);
  }, [search]);

  const toggle = <T,>(set: Set<T>, value: T, update: (s: Set<T>) => void) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    update(next);
  };

  return (
    <div className="h-full flex flex-col min-h-0" aria-label="Live log console">
      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-white/[0.06]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter: path, IP, status, UA, signature…"
            aria-label="Filter logs"
            className="w-64 bg-[#0B0D12] border border-white/[0.08] rounded-md pl-8 pr-7 py-1.5 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-indigo-500"
          />
          {search && (
            <button type="button" aria-label="Clear filter" onClick={() => setSearch('')} className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-neutral-500 hover:text-white">
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <div className="flex gap-1" role="group" aria-label="Levels">
          {LEVELS.map((lv) => (
            <button
              key={lv}
              type="button"
              aria-pressed={levels.has(lv)}
              onClick={() => toggle(levels, lv, setLevels)}
              className={clsx(
                'flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] transition-colors',
                levels.has(lv) ? 'border-white/[0.14] text-neutral-100 bg-white/[0.04]' : 'border-transparent text-neutral-500 line-through'
              )}
            >
              <span className="w-2 h-2 rounded-full" style={{ background: LEVEL_META[lv].color }} aria-hidden="true" />
              {LEVEL_META[lv].label}
              <span className="font-mono text-[10px] text-neutral-500 tabular-nums">{counts.lv[lv] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="flex gap-1" role="group" aria-label="Status classes">
          {STATUS_CLASSES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={classes.has(c)}
              title={STATUS_CLASS_META[c].label}
              onClick={() => toggle(classes, c, setClasses)}
              className={clsx(
                'flex items-center gap-1.5 px-2 py-1 rounded-md border font-mono text-[11px] transition-colors',
                classes.has(c) ? 'border-white/[0.14] text-neutral-100 bg-white/[0.04]' : 'border-transparent text-neutral-500 line-through'
              )}
            >
              <span className="w-2 h-2 rounded-sm" style={{ background: STATUS_CLASS_META[c].color }} aria-hidden="true" />
              {c}
              <span className="text-[10px] text-neutral-500 tabular-nums">{counts.sc[c] ?? 0}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={threatsOnly}
          onClick={() => setThreatsOnly((v) => !v)}
          className={clsx(
            'flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] transition-colors',
            threatsOnly ? 'border-[#dc3c3d]/60 bg-[#dc3c3d]/15 text-white' : 'border-white/[0.08] text-neutral-300 hover:text-white'
          )}
        >
          <ShieldAlert className="w-3.5 h-3.5" /> Detected only
        </button>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] font-mono text-neutral-500 tabular-nums">
            {visible.length < matching.length ? `latest ${visible.length} of ` : ''}
            {matching.length} / {records.length} lines
          </span>
          <button
            type="button"
            onClick={onTogglePause}
            aria-pressed={paused}
            className={clsx(
              'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors',
              paused ? 'bg-amber-400/15 text-amber-200 border border-amber-300/40' : 'bg-white/[0.06] text-neutral-200 hover:bg-white/[0.1] border border-white/[0.08]'
            )}
            title={paused ? 'Resume the live view' : 'Freeze the view (logs keep arriving)'}
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {paused ? `Resume${pending ? ` (${pending} new)` : ''}` : 'Pause view'}
          </button>
        </div>
      </div>

      {/* Column header */}
      <div className="grid grid-cols-[96px_80px_48px_56px_minmax(0,1fr)_70px_110px_minmax(0,0.75fr)] gap-2 px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-500 border-b border-white/[0.06] bg-[#0E1118]" role="row">
        <span role="columnheader">Time</span>
        <span role="columnheader">Level</span>
        <span role="columnheader">Status</span>
        <span role="columnheader">Method</span>
        <span role="columnheader">Path</span>
        <span role="columnheader" className="text-right">Latency</span>
        <span role="columnheader">Client</span>
        <span role="columnheader">Signal</span>
      </div>

      {/* Rows */}
      <div className="relative flex-1 min-h-0">
        <div ref={scroller} onScroll={onScroll} className="absolute inset-0 overflow-y-auto font-mono text-[11.5px]" role="rowgroup" data-testid="log-rows">
          {visible.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-neutral-500 font-sans">
              {records.length ? 'No lines match these filters.' : 'Waiting for traffic. Start the generator to stream logs.'}
            </div>
          ) : (
            visible.map((r) => (
              <button
                key={r.id}
                type="button"
                role="row"
                data-level={r.level}
                onClick={() => onSelect(selectedId === r.id ? null : r)}
                className={clsx(
                  'w-full grid grid-cols-[96px_80px_48px_56px_minmax(0,1fr)_70px_110px_minmax(0,0.75fr)] gap-2 items-center px-3 h-[26px] text-left border-l-2 border-b border-b-white/[0.025] hover:bg-white/[0.04]',
                  LEVEL_META[r.level].row,
                  selectedId === r.id && 'outline outline-1 outline-indigo-400/70 bg-indigo-500/10'
                )}
              >
                <span className="text-neutral-500 tabular-nums">{formatTime(r.timestamp)}</span>
                <LevelBadge level={r.level} />
                <span className={clsx('font-semibold tabular-nums', statusTextClass(r.status))}>{r.status}</span>
                <span className={METHOD_CLASS[r.method] ?? 'text-neutral-300'}>{r.method}</span>
                <span className="truncate text-neutral-100" title={r.query ? `${r.path}?${r.query}` : r.path}>
                  {r.path}
                  {r.query && <span className={r.detections?.length ? 'text-[#ff8f8f]' : 'text-neutral-500'}>?{r.query}</span>}
                </span>
                <span className={clsx('text-right tabular-nums', r.latency_ms >= 1000 ? 'text-[#f18a59]' : 'text-neutral-400')}>
                  {r.latency_ms >= 1000 ? `${(r.latency_ms / 1000).toFixed(1)}s` : `${Math.round(r.latency_ms)}ms`}
                </span>
                <span className={clsx('truncate tabular-nums', r.detections?.length ? 'text-amber-200' : 'text-neutral-400')}>{r.client_ip}</span>
                <span className="truncate font-sans text-[11px]">
                  {r.detections?.length ? (
                    <span className="text-neutral-100" data-detected="true">
                      <span className="text-[#ff8f8f]">⚑</span> {r.detections[0].name}
                      {r.detections.length > 1 && <span className="ml-1 text-neutral-500">+{r.detections.length - 1}</span>}
                      {r.event_id && <span className="ml-1.5 px-1 rounded bg-indigo-500/25 text-indigo-200 text-[9px] font-mono">EVENT</span>}
                    </span>
                  ) : r.threat && r.threat.scenario !== 'ERROR_STORM' ? (
                    <span className="text-[#fdd27a]/80" title="The simulator injected an attack here but no learned pattern caught it">
                      ○ undetected · {r.threat.signature}
                    </span>
                  ) : (
                    <span className="text-neutral-500">{r.message}</span>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
        {!follow && visible.length > 0 && (
          <button
            type="button"
            onClick={() => setFollow(true)}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-indigo-600 text-white text-xs font-semibold shadow-lg hover:bg-indigo-500"
          >
            <ArrowDownToLine className="w-3.5 h-3.5" /> Jump to latest
          </button>
        )}
      </div>
    </div>
  );
};
