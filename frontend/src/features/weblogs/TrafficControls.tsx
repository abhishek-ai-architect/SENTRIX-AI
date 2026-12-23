import React, { useEffect, useRef, useState } from 'react';
import { GraduationCap, Zap } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { clsx } from 'clsx';
import type { WebLogScenario, WebLogStatus } from '@/types';

const SEVERITY_CLASS: Record<string, string> = {
  CRITICAL: 'text-[#ff8f8f] border-[#dc3c3d]/50',
  HIGH: 'text-[#f6a57f] border-[#f18a59]/45',
  MEDIUM: 'text-[#fbc94a] border-[#fbb315]/40',
  LOW: 'text-neutral-300 border-white/15',
};

/** Debounce slider changes so dragging sends one control request, not dozens. */
function useDebouncedCallback<T>(fn: (value: T) => void, ms = 250) {
  const timer = useRef<number | null>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => {
    if (timer.current != null) window.clearTimeout(timer.current);
  }, []);
  return (value: T) => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => latest.current(value), ms);
  };
}

export const TrafficControls: React.FC<{
  status: WebLogStatus | null;
  scenarios: WebLogScenario[];
  onRate: (rate: number) => void;
  onScenario: (key: string, intensity: number) => void;
  onBurst: (key: string) => void;
  bursting: string | null;
}> = ({ status, scenarios, onRate, onScenario, onBurst, bursting }) => {
  const [rate, setRate] = useState(status?.rate_per_second ?? 6);
  const [levels, setLevels] = useState<Record<string, number>>({});
  const sendRate = useDebouncedCallback(onRate);
  const sendScenario = useDebouncedCallback<[string, number]>(([k, v]) => onScenario(k, v));
  // ?attack=KEY (from the Agent Floor's "Simulate" link) highlights that attack and scrolls to it
  const [params] = useSearchParams();
  const focusKey = params.get('attack');
  const focusRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (focusKey) focusRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focusKey, scenarios.length]);

  // Follow the server (another analyst may change it) unless the user is mid-drag.
  useEffect(() => {
    if (status) setRate(status.rate_per_second);
  }, [status?.rate_per_second]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (status) setLevels(status.scenarios);
  }, [JSON.stringify(status?.scenarios ?? {})]); // eslint-disable-line react-hooks/exhaustive-deps

  const attacks = scenarios.filter((s) => !s.operational && s.learned);
  const operational = scenarios.filter((s) => s.operational);
  const locked = scenarios.filter((s) => !s.operational && !s.learned).length;

  const row = (s: WebLogScenario) => {
    const value = levels[s.key] ?? 0;
    const on = value > 0;
    return (
      <li
        key={s.key}
        ref={s.key === focusKey ? focusRef : undefined}
        data-focused={s.key === focusKey || undefined}
        className={clsx(
          'rounded-lg border p-2.5 transition-colors',
          on ? 'border-amber-300/30 bg-amber-300/[0.04]' : 'border-white/[0.06] bg-white/[0.015]',
          s.key === focusKey && 'ring-2 ring-emerald-400/60 shadow-[0_0_18px_rgba(52,211,153,0.25)]'
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-white">{s.name}</span>
              {s.key === focusKey && <span className="px-1 rounded bg-emerald-500/20 text-[9px] font-mono text-emerald-200">JUST LEARNED</span>}
              <span className={clsx('px-1 rounded border text-[9px] font-mono', SEVERITY_CLASS[s.severity] ?? SEVERITY_CLASS.LOW)}>
                {s.severity}
              </span>
            </div>
            <p className="text-[10px] text-neutral-500 leading-snug mt-0.5">{s.description}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={s.name}
            onClick={() => {
              const v = on ? 0 : 0.5;
              setLevels((l) => ({ ...l, [s.key]: v }));
              onScenario(s.key, v);
            }}
            className={clsx('relative shrink-0 w-8 h-[18px] rounded-full transition-colors', on ? 'bg-amber-500' : 'bg-white/[0.12]')}
          >
            <span className={clsx('absolute top-[2px] w-[14px] h-[14px] rounded-full bg-on-accent transition-all', on ? 'left-[16px]' : 'left-[2px]')} />
          </button>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(value * 100)}
            aria-label={`${s.name} intensity`}
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              setLevels((l) => ({ ...l, [s.key]: v }));
              sendScenario([s.key, v]);
            }}
            className="flex-1 accent-amber-500"
          />
          <span className="w-16 text-right font-mono text-[10px] text-neutral-400 tabular-nums">
            {on ? `~${(s.max_rate * value).toFixed(1)}/s` : 'off'}
          </span>
          <button
            type="button"
            onClick={() => onBurst(s.key)}
            disabled={bursting === s.key}
            title="Inject 20 records now"
            className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-white/[0.1] text-[10px] text-neutral-300 hover:text-white hover:border-white/25 disabled:opacity-40"
          >
            <Zap className="w-3 h-3" /> Burst
          </button>
        </div>
        {s.mitre && <p className="mt-1 text-[9px] font-mono text-neutral-500">{s.category} · {s.mitre}</p>}
        {!!s.learned_from?.length && (
          <p className="mt-0.5 text-[9px] text-emerald-300/70 truncate" title={s.learned_from.join('\n')}>
            Learned from {s.learned_from[0]}
            {s.learned_from.length > 1 ? ` +${s.learned_from.length - 1}` : ''} · {s.detectable_patterns} pattern
            {s.detectable_patterns === 1 ? '' : 's'}
          </p>
        )}
        {s.emulation_version != null && (
          <Link
            to={`/knowledge/detections?tab=threats&threat=${encodeURIComponent(s.key)}`}
            className="mt-0.5 block text-[9px] text-indigo-300/80 hover:text-indigo-200"
          >
            Emulation v{s.emulation_version}
            {s.source === 'LEARNED' ? ' · AI-written' : ''} · view code
          </Link>
        )}
        {s.error && (
          <p role="alert" className="mt-0.5 text-[9px] text-[#ff8f8f]" title={s.error}>
            Emulation error: {s.error.slice(0, 90)}
          </p>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-4" aria-label="Traffic simulator">
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="wl-rate" className="text-xs font-semibold text-neutral-200">
            Baseline traffic
          </label>
          <span className="font-mono text-xs text-white tabular-nums">{rate} req/s</span>
        </div>
        <p className="text-[10px] text-neutral-500 mb-1.5">Normal browsing, cart, checkout and API calls</p>
        <input
          id="wl-rate"
          type="range"
          min={0}
          max={60}
          step={1}
          value={rate}
          onChange={(e) => {
            const v = Number(e.target.value);
            setRate(v);
            sendRate(v);
          }}
          className="w-full accent-indigo-500"
        />
      </div>

      <div>
        <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-1">Learned attacks</p>
        <p className="text-[10px] text-neutral-500 leading-snug mb-2">
          Only attacks SENTRIX has learned from trained knowledge are listed, so everything injected here can be detected.
        </p>
        {attacks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.1] p-3 text-center" data-testid="no-learned-attacks">
            <GraduationCap className="w-4 h-4 mx-auto text-neutral-500 mb-1" />
            <p className="text-[11px] text-neutral-300">No attacks learned yet</p>
            <p className="text-[10px] text-neutral-500 mt-0.5">Train a threat document to unlock its attack here.</p>
          </div>
        ) : (
          <ul className="space-y-2">{attacks.map(row)}</ul>
        )}
        {locked > 0 && (
          <p className="mt-2 text-[10px] text-neutral-500">
            {locked} more {locked === 1 ? 'attack unlocks' : 'attacks unlock'} once SENTRIX learns {locked === 1 ? 'it' : 'them'}.{' '}
            <Link to="/knowledge" className="text-indigo-300 hover:text-indigo-200">Train knowledge →</Link>
          </p>
        )}
      </div>

      {operational.length > 0 && (
        <div>
          <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-1">Operational conditions</p>
          <p className="text-[10px] text-neutral-500 leading-snug mb-2">Not attacks: SENTRIX should stay quiet on these.</p>
          <ul className="space-y-2">{operational.map(row)}</ul>
        </div>
      )}
    </div>
  );
};
