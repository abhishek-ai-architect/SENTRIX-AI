import React, { useEffect, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';

/** Dates are plain 'YYYY-MM-DD' strings (UTC calendar days) so filters and answers stay unambiguous. */
export interface DateRange {
  from: string | null;
  to: string | null;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null);
export const todayYmd = () => ymd(new Date());
export const daysAgo = (n: number) => ymd(new Date(Date.now() - n * 86400000));
export const formatDay = (s: string | null | undefined) => {
  const d = parse(s);
  return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
};

export const RANGE_PRESETS: { label: string; range: () => DateRange }[] = [
  { label: 'Today', range: () => ({ from: todayYmd(), to: todayYmd() }) },
  { label: 'Last 24 hours', range: () => ({ from: daysAgo(1), to: todayYmd() }) },
  { label: 'Last 7 days', range: () => ({ from: daysAgo(6), to: todayYmd() }) },
  { label: 'Last 30 days', range: () => ({ from: daysAgo(29), to: todayYmd() }) },
  { label: 'Last 90 days', range: () => ({ from: daysAgo(89), to: todayYmd() }) },
];

/** A month grid. In range mode the first click sets the start, the second the end. */
export const Calendar: React.FC<{
  mode: 'single' | 'range';
  value: DateRange;
  onChange: (v: DateRange) => void;
  max?: string;
}> = ({ mode, value, onChange, max }) => {
  const anchor = parse(value.to) ?? parse(value.from) ?? new Date();
  const [month, setMonth] = useState(() => new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1)));
  const [hover, setHover] = useState<string | null>(null);
  const days = useMemo(() => {
    const first = new Date(month);
    const offset = (first.getUTCDay() + 6) % 7;
    const start = new Date(first.getTime() - offset * 86400000);
    return Array.from({ length: 42 }, (_, n) => new Date(start.getTime() + n * 86400000));
  }, [month]);
  const pick = (d: string) => {
    if (mode === 'single') return onChange({ from: d, to: d });
    if (!value.from || (value.from && value.to)) return onChange({ from: d, to: null });
    return d < value.from ? onChange({ from: d, to: value.from }) : onChange({ from: value.from, to: d });
  };
  const end = value.to ?? (mode === 'range' && value.from ? hover : null);
  const lo = value.from && end ? (value.from < end ? value.from : end) : value.from;
  const hi = value.from && end ? (value.from < end ? end : value.from) : value.from;
  const step = (n: number) => setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + n, 1)));
  return (
    <div className="w-[252px] select-none" role="grid" aria-label="Calendar">
      <div className="flex items-center justify-between mb-2">
        <button type="button" onClick={() => step(-1)} className="p-1 rounded hover:bg-white/[0.08] text-neutral-300" aria-label="Previous month"><ChevronLeft className="w-4 h-4" /></button>
        <div className="text-[12px] font-semibold text-white" aria-live="polite">
          {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </div>
        <button type="button" onClick={() => step(1)} className="p-1 rounded hover:bg-white/[0.08] text-neutral-300" aria-label="Next month"><ChevronRight className="w-4 h-4" /></button>
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {WEEKDAYS.map((w) => <div key={w} className="text-[10px] text-neutral-500 py-1">{w}</div>)}
        {days.map((d) => {
          const s = ymd(d);
          const outside = d.getUTCMonth() !== month.getUTCMonth();
          const disabled = !!max && s > max;
          const edge = s === lo || s === hi;
          const inside = !!lo && !!hi && s > lo && s < hi;
          return (
            <button
              key={s}
              type="button"
              disabled={disabled}
              onClick={() => pick(s)}
              onMouseEnter={() => setHover(s)}
              aria-label={formatDay(s)}
              aria-pressed={edge}
              className={clsx(
                'h-8 text-[11.5px] transition-colors',
                edge ? 'bg-indigo-600 text-white rounded-md font-semibold' : inside ? 'bg-indigo-500/20 text-indigo-100' : 'rounded-md hover:bg-white/[0.08]',
                outside && !edge && !inside ? 'text-neutral-600' : !edge && !inside ? 'text-neutral-200' : '',
                s === todayYmd() && !edge ? 'ring-1 ring-inset ring-indigo-400/50' : '',
                disabled && 'opacity-30 cursor-not-allowed hover:bg-transparent',
              )}
            >
              {d.getUTCDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
};

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const triggerCls = 'inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#12151E] px-3 py-1.5 text-[12px] text-neutral-200 hover:border-indigo-500/40';
const popCls = 'absolute z-50 mt-1.5 rounded-xl border border-white/[0.1] bg-[#161A24] p-3 shadow-2xl';

/** Button + popover with presets and a range calendar. */
export const DateRangePicker: React.FC<{
  value: DateRange;
  onChange: (v: DateRange) => void;
  placeholder?: string;
  align?: 'left' | 'right';
  label?: string;
}> = ({ value, onChange, placeholder = 'Any date', align = 'left', label = 'Date range' }) => {
  const { open, setOpen, ref } = usePopover();
  const [draft, setDraft] = useState<DateRange>(value);
  useEffect(() => setDraft(value), [value, open]);
  const text = value.from ? (value.to && value.to !== value.from ? `${formatDay(value.from)} – ${formatDay(value.to)}` : formatDay(value.from)) : placeholder;
  return (
    <div className="relative" ref={ref}>
      <button type="button" className={triggerCls} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${text}`}>
        <CalendarDays className="w-3.5 h-3.5 text-indigo-300" aria-hidden />
        <span className={value.from ? '' : 'text-neutral-500'}>{text}</span>
        {value.from && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear dates"
            onClick={(e) => {
              e.stopPropagation();
              onChange({ from: null, to: null });
            }}
            onKeyDown={(e) => e.key === 'Enter' && onChange({ from: null, to: null })}
            className="ml-1 text-neutral-500 hover:text-white"
          >
            <X className="w-3 h-3" />
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label={label} className={clsx(popCls, 'flex gap-3', align === 'right' ? 'right-0' : 'left-0')}>
          <div className="flex flex-col gap-1 w-[118px] border-r border-white/[0.06] pr-3">
            {RANGE_PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => { onChange(p.range()); setOpen(false); }} className="text-left text-[11.5px] px-2 py-1.5 rounded-md text-neutral-300 hover:bg-white/[0.06] hover:text-white">
                {p.label}
              </button>
            ))}
          </div>
          <div>
            <Calendar mode="range" value={draft} onChange={setDraft} max={todayYmd()} />
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-white/[0.06]">
              <span className="text-[10.5px] text-neutral-500">{draft.from ? `${formatDay(draft.from)} – ${draft.to ? formatDay(draft.to) : 'pick an end'}` : 'Pick a start day'} · UTC</span>
              <button
                type="button"
                disabled={!draft.from}
                onClick={() => { onChange({ from: draft.from, to: draft.to ?? draft.from }); setOpen(false); }}
                className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const DatePicker: React.FC<{ value: string | null; onChange: (v: string | null) => void; label?: string; placeholder?: string }> = ({
  value, onChange, label = 'Date', placeholder = 'Pick a date',
}) => {
  const { open, setOpen, ref } = usePopover();
  return (
    <div className="relative" ref={ref}>
      <button type="button" className={triggerCls} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value ? formatDay(value) : placeholder}`}>
        <CalendarDays className="w-3.5 h-3.5 text-indigo-300" aria-hidden />
        <span className={value ? '' : 'text-neutral-500'}>{value ? formatDay(value) : placeholder}</span>
      </button>
      {open && (
        <div role="dialog" aria-label={label} className={clsx(popCls, 'left-0')}>
          <Calendar mode="single" value={{ from: value, to: value }} onChange={(v) => { onChange(v.from); setOpen(false); }} />
        </div>
      )}
    </div>
  );
};

/** Hour and minute selects (24 h, UTC). */
export const TimePicker: React.FC<{ value: string | null; onChange: (v: string) => void; label?: string }> = ({ value, onChange, label = 'Time' }) => {
  const [h, m] = (value ?? '09:00').split(':');
  const sel = 'bg-[#12151E] border border-white/[0.1] rounded-md px-2 py-1.5 text-[12px] text-neutral-200';
  return (
    <div className="inline-flex items-center gap-1.5" role="group" aria-label={label}>
      <Clock className="w-3.5 h-3.5 text-indigo-300" aria-hidden />
      <select aria-label="Hour" className={sel} value={h} onChange={(e) => onChange(`${e.target.value}:${m}`)}>
        {Array.from({ length: 24 }, (_, n) => <option key={n} value={pad(n)}>{pad(n)}</option>)}
      </select>
      <span className="text-neutral-500">:</span>
      <select aria-label="Minute" className={sel} value={m} onChange={(e) => onChange(`${h}:${e.target.value}`)}>
        {Array.from({ length: 12 }, (_, n) => <option key={n} value={pad(n * 5)}>{pad(n * 5)}</option>)}
      </select>
      <span className="text-[10.5px] text-neutral-500">UTC</span>
    </div>
  );
};
