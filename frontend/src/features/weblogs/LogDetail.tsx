import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, ExternalLink, ShieldAlert, X } from 'lucide-react';
import type { WebLogRecord } from '@/types';
import { LevelBadge } from './LogConsole';
import { combinedLogLine, formatBytes, statusTextClass } from './logEncoding';

const Field: React.FC<{ label: string; children: React.ReactNode; mono?: boolean }> = ({ label, children, mono }) => (
  <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2 py-1 text-xs">
    <span className="text-neutral-500">{label}</span>
    <span className={mono ? 'font-mono text-neutral-100 break-all' : 'text-neutral-100 break-words'}>{children}</span>
  </div>
);

export const LogDetail: React.FC<{ record: WebLogRecord; onClose: () => void }> = ({ record: r, onClose }) => {
  const [copied, setCopied] = useState(false);
  const line = combinedLogLine(r);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="h-full flex flex-col" aria-label="Log record detail">
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
        <div className="flex items-center gap-2 min-w-0">
          <LevelBadge level={r.level} />
          <span className={`font-mono font-semibold ${statusTextClass(r.status)}`}>{r.status}</span>
          <span className="font-mono text-xs text-neutral-300 truncate">{r.method} {r.path}</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close detail" className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.06]">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {!!r.detections?.length && (
          <section className="rounded-lg border border-[#dc3c3d]/40 bg-[#dc3c3d]/[0.07] p-3" aria-label="SENTRIX detection">
            <div className="text-[10px] uppercase tracking-wider font-mono text-[#ff8f8f]">SENTRIX detection · learned patterns</div>
            <ul className="mt-2 space-y-2">
              {r.detections.map((d) => (
                <li key={d.pattern_id} className="text-[11px]">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#ff8f8f]" aria-hidden /> {d.name}
                  </div>
                  <div className="mt-0.5 font-mono text-neutral-400">
                    {d.kind} · {d.severity} · {d.mitre_technique ?? 'n/a'} · confidence {Math.round(d.confidence * 100)}% · matched “{d.matched}”
                  </div>
                </li>
              ))}
            </ul>
            <Link to="/knowledge/detections" className="mt-2 inline-block text-[10px] text-neutral-400 hover:text-neutral-200 hover:underline">
              Where these patterns were learned
            </Link>
            {r.event_id ? (
              <Link to={`/events/${r.event_id}`} className="mt-2.5 inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:underline">
                Escalated to security event <ExternalLink className="w-3 h-3" />
              </Link>
            ) : (
              <p className="mt-2.5 text-[10px] text-neutral-500">
                Correlated under an earlier escalation for this client (one event per pattern and client every 10 s).
              </p>
            )}
          </section>
        )}
        {r.threat && (
          <section className="rounded-lg border border-white/[0.08] bg-white/[0.02] p-3" aria-label="Simulator ground truth">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider font-mono text-neutral-500">Simulator ground truth</span>
              <span className={r.detections?.length ? 'text-[10px] font-mono text-[#7fd98b]' : 'text-[10px] font-mono text-[#fdd27a]'}>
                {r.detections?.length ? '✓ detected' : r.threat.scenario === 'ERROR_STORM' ? 'operational, not an attack' : '○ missed'}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
              <span className="text-neutral-400">Injected</span>
              <span className="text-neutral-100">{r.threat.signature}</span>
              <span className="text-neutral-400">Scenario</span>
              <span className="font-mono text-neutral-100">{r.threat.scenario}</span>
              <span className="text-neutral-400">MITRE</span>
              <span className="font-mono text-neutral-100">{r.threat.mitre ?? '—'}</span>
            </div>
            {!r.detections?.length && r.threat.scenario !== 'ERROR_STORM' && (
              <p className="mt-2 text-[10px] text-neutral-500">
                No learned pattern covers this yet. Train a document describing it and SENTRIX will learn to flag it.
              </p>
            )}
          </section>
        )}
        <section>
          <Field label="Time" mono>{new Date(r.timestamp).toISOString()}</Field>
          <Field label="Message">{r.message}</Field>
          <Field label="Host" mono>{r.host}</Field>
          <Field label="Request" mono>{r.method} {r.path}</Field>
          {r.query && <Field label="Query" mono>{r.query}</Field>}
          <Field label="Status" mono>{r.status}</Field>
          <Field label="Latency" mono>{r.latency_ms} ms</Field>
          <Field label="Size" mono>{formatBytes(r.bytes)}</Field>
          <Field label="Client" mono>{r.client_ip}</Field>
          <Field label="User agent" mono>{r.user_agent}</Field>
          <Field label="Referer" mono>{r.referer}</Field>
          <Field label="Log ID" mono>{r.id}</Field>
        </section>
        <section>
          <div className="flex items-center justify-between mb-1">
            <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-500">Combined log format</span>
            <button type="button" onClick={copy} className="flex items-center gap-1 text-[10px] text-neutral-400 hover:text-white">
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="text-[10.5px] leading-snug font-mono text-neutral-300 bg-[#0B0D12] border border-white/[0.06] rounded-md p-2 whitespace-pre-wrap break-all">
            {line}
          </pre>
        </section>
      </div>
    </div>
  );
};
