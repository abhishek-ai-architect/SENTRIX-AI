import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, CircleDashed, Radar, TriangleAlert } from 'lucide-react';
import type { DetectionCoverage as Coverage, WebLogScenario } from '@/types';

const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);

/** How well SENTRIX's learned patterns catch the attacks the simulator is injecting (last 60 s). */
export const DetectionCoverage: React.FC<{ coverage?: Coverage; scenarios?: WebLogScenario[] }> = ({ coverage, scenarios }) => {
  const label = (key: string) => scenarios?.find((s) => s.key === key)?.name ?? key.replace(/_/g, ' ').toLowerCase();
  const rows = Object.entries(coverage?.by_scenario ?? {});
  return (
    <section className="rounded-xl bg-[#12151E] border border-white/[0.06] p-3" aria-label="Detection coverage">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-neutral-200">
          <Radar className="w-3.5 h-3.5 text-emerald-400" aria-hidden /> Learned detection coverage
          <span className="font-normal text-neutral-500">· last 60 s, scored against the simulator’s ground truth</span>
        </h3>
        <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-xs">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-neutral-500">Attackers caught</dt>
            <dd className="font-mono text-white tabular-nums">
              {coverage ? `${coverage.detected_sources}/${coverage.attack_sources}` : '—'}
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5" title="Share of attack requests a learned pattern flagged">
            <dt className="text-neutral-500">Request recall</dt>
            <dd className="font-mono text-white tabular-nums">{pct(coverage?.recall)}</dd>
          </div>
          <div className="flex items-baseline gap-1.5" title="Share of flagged requests that were real attacks">
            <dt className="text-neutral-500">Precision</dt>
            <dd className="font-mono text-white tabular-nums">{pct(coverage?.precision)}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-neutral-500">False alarms</dt>
            <dd className="font-mono text-white tabular-nums">{coverage?.false_alarms ?? '—'}</dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt className="text-neutral-500">Patterns live</dt>
            <dd className="font-mono tabular-nums">
              <Link to="/knowledge/detections" className="text-emerald-300 hover:underline">
                {coverage?.learned_patterns ?? '—'}
              </Link>
            </dd>
          </div>
        </dl>
      </div>
      {coverage && coverage.learned_patterns === 0 && (
        <p className="mt-2 text-[11px] text-[#fdd27a]">
          No learned detections are active, so nothing is being flagged. Train knowledge documents on the Knowledge page
          and SENTRIX will learn what to watch for.
        </p>
      )}
      {rows.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-2">
          {rows.map(([key, row]) => {
            const sources = row.sources ?? 0;
            const caught = row.detected_sources ?? 0;
            const state = caught === 0 ? 'missed' : caught < sources ? 'partial' : 'caught';
            const Icon = state === 'caught' ? CheckCircle2 : state === 'partial' ? TriangleAlert : CircleDashed;
            const tone =
              state === 'caught'
                ? 'border-[#0aac23]/40 bg-[#0aac23]/10 text-[#9be3a5]'
                : state === 'partial'
                  ? 'border-[#fbb315]/40 bg-[#fbb315]/10 text-[#fde3a1]'
                  : 'border-[#dc3c3d]/40 bg-[#dc3c3d]/10 text-[#ffb3b3]';
            return (
              <li
                key={key}
                className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${tone}`}
                data-state={state}
                title={
                  state === 'missed'
                    ? row.learned
                      ? 'SENTRIX has patterns for this attack, but none fired yet (for example a rate threshold not reached).'
                      : 'Nothing in the trained knowledge describes this attack. Train a document about it and SENTRIX will learn to flag it.'
                    : undefined
                }
              >
                <Icon className="w-3.5 h-3.5" aria-hidden />
                <span className="text-neutral-100">{label(key)}</span>
                <span className="font-mono">
                  {state === 'missed'
                    ? row.learned
                      ? 'missed: learned patterns not triggered'
                      : 'missed: not learned yet'
                    : `${caught}/${sources} caught${row.requests_to_detect ? ` · after ${row.requests_to_detect} req` : ''}`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
