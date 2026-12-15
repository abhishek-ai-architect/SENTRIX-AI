import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { clsx } from 'clsx';
import { ScrollText } from 'lucide-react';
import type { SocLog } from '../soc';

/**
 * The live web-log feed on the Agent Floor (the same stream as /logs), newest first: what the
 * agents are watching. Rows a learned detection fired on are red; red-team records are tagged.
 */
export const LiveLogTail: React.FC<{ logs: SocLog[]; streaming: boolean }> = ({ logs, streaming }) => {
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const rows = useMemo(() => {
    const list = onlyFlagged ? logs.filter((l) => l.detected.length || l.attack) : logs;
    return list.slice(-60).reverse();
  }, [logs, onlyFlagged]);
  const flagged = logs.filter((l) => l.detected.length).length;
  return (
    <section className="rounded-xl border border-white/[0.06] bg-[#0B0E15] p-2.5 flex flex-col min-h-0" aria-label="Live logs">
      <div className="flex items-center gap-2 mb-1.5">
        <ScrollText className="w-4 h-4 text-indigo-300" aria-hidden />
        <h3 className="text-[12px] font-semibold text-neutral-100">Live logs</h3>
        <span className={clsx('w-1.5 h-1.5 rounded-full', streaming ? 'bg-emerald-400 animate-pulse' : 'bg-neutral-600')} aria-hidden />
        <span className="text-[10.5px] text-neutral-500">{streaming ? 'streaming' : 'idle'} · {flagged} flagged</span>
        <label className="ml-auto flex items-center gap-1 text-[10.5px] text-neutral-400 cursor-pointer">
          <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} className="accent-indigo-500" />
          Attacks &amp; detections only
        </label>
        <Link to="/logs" className="text-[10.5px] text-indigo-300/80 hover:text-indigo-200">Full console →</Link>
      </div>
      {rows.length === 0 ? (
        <p className="text-[11px] text-neutral-500 py-3">
          {streaming ? 'Waiting for the next records…' : 'No traffic yet. Turn on live traffic or simulate a threat: records appear here as the agents see them.'}
        </p>
      ) : (
        <ol className="h-[188px] overflow-y-auto font-mono text-[10.5px] leading-[1.55]" data-testid="floor-log-rows">
          {rows.map((l) => {
            const hit = l.detected[0];
            return (
              <li key={l.id} className={clsx('flex gap-2 px-1 rounded', hit ? 'bg-[#ff5f57]/10 text-[#ffb3b0]' : l.status >= 500 ? 'text-[#ff8a85]' : l.status >= 400 ? 'text-[#febc2e]' : 'text-neutral-400')}>
                <span className="text-neutral-600 shrink-0">{l.time.slice(11, 19)}</span>
                <span className="shrink-0 w-10">{l.method}</span>
                <span className="truncate flex-1" title={l.path}>{l.path}</span>
                <span className="shrink-0">{l.status || 'evt'}</span>
                <span className="shrink-0 w-[104px] truncate text-neutral-500">{l.ip}</span>
                {l.attack && <span className="shrink-0 px-1 rounded bg-[#ff4d4f]/20 text-[#ffb3b3]">red team</span>}
                {hit && <span className="shrink-0 truncate max-w-[160px] text-[#ff8a85]" title={`${hit.name} · ${Math.round(hit.confidence * 100)}%`}>⚠ {hit.name}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
};
