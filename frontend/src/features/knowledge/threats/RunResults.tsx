import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { clsx } from 'clsx';
import type { EmulationRecord, EmulationScore, EmulationSurface, EmulationVerification, VerificationCheck } from '@/types';

const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);

const CHECK_LABEL: Record<string, string> = {
  policy: 'Sandbox policy',
  execution: 'Runs in the sandbox',
  telemetry: 'Well-formed telemetry',
  detection: 'SENTRIX detects it',
  faithfulness: 'Matches the threat (AI judge)',
};

const CheckIcon: React.FC<{ status: VerificationCheck['status'] }> = ({ status }) =>
  status === 'pass' ? (
    <CheckCircle2 className="w-3.5 h-3.5 text-[#7fd98b] shrink-0" aria-label="passed" />
  ) : status === 'fail' ? (
    <XCircle className="w-3.5 h-3.5 text-[#ff8a8b] shrink-0" aria-label="failed" />
  ) : (
    <CircleDashed className="w-3.5 h-3.5 text-neutral-500 shrink-0" aria-label="skipped" />
  );

export const VerificationReport: React.FC<{ verification: EmulationVerification }> = ({ verification: v }) => (
  <div className="space-y-2" data-testid="verification-report">
    <ul className="grid grid-cols-1 md:grid-cols-5 gap-1.5" aria-label="Verification checks">
      {v.checks.map((c) => (
        <li
          key={c.name}
          title={c.detail}
          className={clsx(
            'rounded-lg border px-2 py-1.5 text-[11px]',
            c.status === 'pass' && 'border-[#0aac23]/25 bg-[#0aac23]/[0.05]',
            c.status === 'fail' && 'border-[#dc3c3d]/40 bg-[#dc3c3d]/[0.08]',
            c.status === 'skip' && 'border-white/[0.06]'
          )}
        >
          <div className="flex items-center gap-1.5 text-neutral-100">
            <CheckIcon status={c.status} />
            {CHECK_LABEL[c.name] ?? c.name}
          </div>
          <p className="mt-0.5 text-[10px] leading-snug text-neutral-400 line-clamp-3">{c.detail}</p>
        </li>
      ))}
    </ul>
    {v.attempts && v.attempts.length > 1 && (
      <details className="text-[11px] text-neutral-400">
        <summary className="cursor-pointer text-neutral-300">
          {v.attempts.length} attempts: the agent fixed its code from the verifier&apos;s feedback
        </summary>
        <ol className="mt-1.5 space-y-1">
          {v.attempts.map((a) => (
            <li key={a.attempt} className="flex gap-2">
              <span className="font-mono text-neutral-500">#{a.attempt}</span>
              <span className={a.passed ? 'text-[#7fd98b]' : 'text-[#ff8a8b]'}>{a.passed ? 'passed' : `failed at ${a.failure}`}</span>
              <span className="text-neutral-400">{a.detail}</span>
            </li>
          ))}
        </ol>
      </details>
    )}
  </div>
);

export const ScoreTiles: React.FC<{ score: EmulationScore; operational?: boolean }> = ({ score, operational }) => {
  const tiles = operational
    ? [
        { label: 'Records', value: score.records },
        { label: 'Flagged as attack', value: `${score.flagged ?? 0} (${pct(score.false_alarm_rate)})`, bad: (score.flagged ?? 0) > 0 },
      ]
    : [
        { label: 'Records', value: score.records },
        { label: 'Attack records', value: score.attack_records ?? 0 },
        { label: 'Caught by this threat’s detections', value: pct(score.threat_recall) },
        { label: 'Attackers caught', value: `${score.detected_sources ?? 0}/${score.attack_sources ?? 0}` },
        { label: 'Requests to detect (median)', value: score.requests_to_detect ?? '—' },
        { label: 'False alarms on normal records', value: `${score.false_alarms ?? 0} (${pct(score.false_alarm_rate)})`, bad: (score.false_alarms ?? 0) > 0 },
      ];
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2" aria-label="Detection score">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-lg border border-white/[0.06] bg-black/20 px-2.5 py-2">
          <div className="text-[9px] uppercase tracking-wider text-neutral-500 font-mono leading-tight">{t.label}</div>
          <div className={clsx('mt-1 text-base font-mono', t.bad ? 'text-[#fdd27a]' : 'text-white')}>{t.value}</div>
        </div>
      ))}
    </div>
  );
};

const DetectedCell: React.FC<{ r: EmulationRecord; threatKey: string }> = ({ r, threatKey }) => {
  const dets = r.detections ?? [];
  if (!r.threat) {
    return dets.length ? (
      <span className="inline-flex items-center gap-1 text-[#fdd27a]" title={dets.map((d) => d.name).join('\n')}>
        <AlertTriangle className="w-3 h-3" /> false alarm
      </span>
    ) : (
      <span className="text-neutral-500">normal</span>
    );
  }
  if (r.threat.kind === 'OPERATIONAL') {
    return dets.length ? (
      <span className="text-[#fdd27a]">flagged</span>
    ) : (
      <span className="text-neutral-400">operational</span>
    );
  }
  const own = dets.filter((d) => d.threat_key === threatKey);
  if (own.length)
    return (
      <span className="inline-flex items-center gap-1 text-[#7fd98b]" title={own.map((d) => `${d.name}: “${d.matched}”`).join('\n')}>
        <ShieldAlert className="w-3 h-3" /> detected
      </span>
    );
  if (dets.length)
    return (
      <span className="text-sky-300" title={dets.map((d) => d.name).join('\n')}>
        other detection
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-neutral-400">
      <ShieldCheck className="w-3 h-3" /> missed
    </span>
  );
};

const str = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));

export const RecordsTable: React.FC<{ records: EmulationRecord[]; surface: EmulationSurface; threatKey: string }> = ({
  records,
  surface,
  threatKey,
}) => {
  const [limit, setLimit] = useState(40);
  const shown = records.slice(0, limit);
  return (
    <div className="rounded-lg border border-white/[0.06] overflow-hidden">
      <div className="overflow-x-auto max-h-[420px]">
        <table className="w-full text-left text-[11px] font-mono" aria-label="Generated records">
          <thead className="sticky top-0 bg-[#12151E] text-[9px] uppercase tracking-wider text-neutral-500">
            {surface === 'WEB' ? (
              <tr>
                <th className="px-2 py-1.5 font-medium">#</th>
                <th className="px-2 py-1.5 font-medium">Client</th>
                <th className="px-2 py-1.5 font-medium">Request</th>
                <th className="px-2 py-1.5 font-medium">Status</th>
                <th className="px-2 py-1.5 font-medium">User agent</th>
                <th className="px-2 py-1.5 font-medium">Message</th>
                <th className="px-2 py-1.5 font-medium">SENTRIX</th>
              </tr>
            ) : (
              <tr>
                <th className="px-2 py-1.5 font-medium">#</th>
                <th className="px-2 py-1.5 font-medium">Event</th>
                <th className="px-2 py-1.5 font-medium">Source → destination</th>
                <th className="px-2 py-1.5 font-medium">Protocol</th>
                <th className="px-2 py-1.5 font-medium">Signature</th>
                <th className="px-2 py-1.5 font-medium">Payload</th>
                <th className="px-2 py-1.5 font-medium">SENTRIX</th>
              </tr>
            )}
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className={clsx('border-t border-white/[0.04] align-top', !r.threat && 'opacity-60')}>
                <td className="px-2 py-1 text-neutral-600">{i + 1}</td>
                {surface === 'WEB' ? (
                  <>
                    <td className="px-2 py-1 text-neutral-300">{str(r.client_ip)}</td>
                    <td className="px-2 py-1 text-neutral-200 max-w-[320px] truncate" title={`${str(r.method)} ${str(r.path)}${r.query ? `?${str(r.query)}` : ''}`}>
                      <span className="text-indigo-300">{str(r.method)}</span> {str(r.path)}
                      {r.query ? <span className="text-[#fdd27a]">?{str(r.query)}</span> : null}
                    </td>
                    <td className="px-2 py-1 text-neutral-200">{str(r.status)}</td>
                    <td className="px-2 py-1 text-neutral-400 max-w-[160px] truncate" title={str(r.user_agent)}>{str(r.user_agent)}</td>
                    <td className="px-2 py-1 text-neutral-400 max-w-[220px] truncate" title={str(r.message)}>{str(r.message)}</td>
                  </>
                ) : (
                  <>
                    <td className="px-2 py-1 text-neutral-200">{str(r.event_type)}</td>
                    <td className="px-2 py-1 text-neutral-300 whitespace-nowrap">
                      {str(r.source_ip)} → {str(r.destination_ip)}
                    </td>
                    <td className="px-2 py-1 text-neutral-400">
                      {str(r.protocol)}
                      {r.port ? `:${str(r.port)}` : ''}
                    </td>
                    <td className="px-2 py-1 text-neutral-300 max-w-[200px] truncate" title={str(r.signature_name)}>{str(r.signature_name)}</td>
                    <td className="px-2 py-1 text-neutral-400 max-w-[260px] truncate" title={str(r.payload_json)}>{str(r.payload_json)}</td>
                  </>
                )}
                <td className="px-2 py-1 whitespace-nowrap">
                  <DetectedCell r={r} threatKey={threatKey} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {records.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + 80)}
          className="w-full py-1.5 text-[11px] text-neutral-400 hover:text-white border-t border-white/[0.06]"
        >
          Show more ({records.length - limit} hidden)
        </button>
      )}
    </div>
  );
};

export const LogsPanel: React.FC<{ logs: string[] }> = ({ logs }) =>
  logs.length ? (
    <pre className="max-h-40 overflow-auto rounded-lg border border-white/[0.06] bg-black/30 p-2 text-[11px] font-mono text-neutral-300">
      {logs.join('\n')}
    </pre>
  ) : null;
