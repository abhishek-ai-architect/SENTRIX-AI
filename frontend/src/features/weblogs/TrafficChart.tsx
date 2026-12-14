import React, { useState } from 'react';
import type { WebLogStats } from '@/types';
import { STATUS_CLASSES, STATUS_CLASS_META } from './logEncoding';

const HEIGHT = 120;
const GAP = 2;

/** Requests per second over the stats window, stacked by status class (newest on the right). */
export const TrafficChart: React.FC<{ series: WebLogStats['series'] }> = ({ series }) => {
  const [hover, setHover] = useState<number | null>(null);
  const totals = series.map((s) => s['2xx'] + s['3xx'] + s['4xx'] + s['5xx']);
  const max = Math.max(4, ...totals);
  const n = series.length || 1;
  const width = 600;
  const barW = width / n - GAP;
  const ticks = [0, Math.round(max / 2), max];
  const h = hover != null ? series[hover] : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${HEIGHT + 16}`}
        className="w-full h-[136px]"
        role="img"
        aria-label="Requests per second by status class over the last minute"
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((t) => {
          const y = HEIGHT - (t / max) * HEIGHT;
          return (
            <g key={t}>
              <line x1={0} x2={width} y1={y} y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth={1} />
              <text x={width} y={y - 3} textAnchor="end" className="fill-neutral-500" fontSize={9}>
                {t}/s
              </text>
            </g>
          );
        })}
        {series.map((s, i) => {
          let y = HEIGHT;
          const x = i * (barW + GAP);
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={x - GAP / 2} y={0} width={barW + GAP} height={HEIGHT} fill="transparent" />
              {STATUS_CLASSES.map((c, ci) => {
                const v = s[c];
                if (!v) return null;
                const bh = Math.max(1.5, (v / max) * HEIGHT - (ci > 0 ? 1 : 0));
                y -= bh;
                const rect = (
                  <rect
                    key={c}
                    x={x}
                    y={y}
                    width={barW}
                    height={bh}
                    rx={1}
                    fill={STATUS_CLASS_META[c].color}
                    opacity={hover == null || hover === i ? 0.95 : 0.45}
                  />
                );
                y -= 1; // surface gap between stacked segments
                return rect;
              })}
            </g>
          );
        })}
        <text x={0} y={HEIGHT + 13} className="fill-neutral-500" fontSize={9}>
          -{n}s
        </text>
        <text x={width} y={HEIGHT + 13} textAnchor="end" className="fill-neutral-500" fontSize={9}>
          now
        </text>
      </svg>
      {h && hover != null && (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-md border border-white/[0.1] bg-[#151924]/95 px-2.5 py-1.5 text-[11px] shadow-lg backdrop-blur"
          style={{ left: `min(calc(${((hover + 0.5) / n) * 100}% + 8px), calc(100% - 140px))` }}
          role="tooltip"
        >
          <div className="text-neutral-400 mb-0.5">{h.t === 0 ? 'this second' : `${-h.t}s ago`}</div>
          {STATUS_CLASSES.map((c) => (
            <div key={c} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-neutral-300">
                <span className="w-2 h-2 rounded-sm" style={{ background: STATUS_CLASS_META[c].color }} />
                {c}
              </span>
              <span className="font-mono text-white tabular-nums">{h[c]}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-neutral-400" aria-label="Legend">
        {STATUS_CLASSES.map((c) => (
          <span key={c} className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: STATUS_CLASS_META[c].color }} />
            {c} {STATUS_CLASS_META[c].label.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
};
