import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/services/api/apiClient';
import type { WebLogStatus, WebLogStreamEvent } from '@/types';
import { toSocLog, type SocLog } from '../soc';

/**
 * Follows the live web-log stream (the same feed as /logs) for the Agent Floor: new records go to
 * `onLogs`, and `streaming` says whether traffic is flowing (the generator is on, or records
 * arrived in the last 12 seconds, e.g. a simulated attack burst).
 */
export function useSocFeed(onLogs: (logs: SocLog[]) => void, names: Record<string, string>) {
  const [status, setStatus] = useState<WebLogStatus | null>(null);
  const [lastAt, setLastAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  // the newest records, for the log tail on the floor (re-rendered at most twice a second)
  const [logs, setLogs] = useState<SocLog[]>([]);
  const buffer = useRef<SocLog[]>([]);
  const dirty = useRef(false);
  const cb = useRef(onLogs);
  cb.current = onLogs;
  const namesRef = useRef(names);
  namesRef.current = names;

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let controller: AbortController | null = null;
    let retry: number | null = null;
    const onEvent = (e: WebLogStreamEvent) => {
      attempt = 0;
      if (e.type === 'snapshot' || e.type === 'ping') {
        setStatus(e.status);
        // recent history fills the log tail only: the office reacts to new records, not old ones
        if (e.type === 'snapshot' && e.records.length) {
          buffer.current = e.records.map((r) => toSocLog(r, namesRef.current)).slice(-120);
          dirty.current = true;
        }
        return;
      }
      if (e.type === 'campaign') {
        setStatus((s) => (s ? { ...s, campaign: e.campaign } : s));
        return;
      }
      if (e.type === 'batch' && e.records.length) {
        setLastAt(Date.now());
        const batch = e.records.map((r) => toSocLog(r, namesRef.current));
        buffer.current = buffer.current.concat(batch).slice(-120);
        dirty.current = true;
        cb.current(batch);
      }
    };
    const connect = async () => {
      controller = new AbortController();
      try {
        await api.streamWebLogs(onEvent, controller.signal, 60);
      } catch {
        if (stopped || controller.signal.aborted) return;
      }
      if (stopped) return;
      attempt += 1;
      retry = window.setTimeout(connect, Math.min(15_000, 800 * 2 ** Math.min(attempt, 4)));
    };
    connect();
    const tick = window.setInterval(() => setNow(Date.now()), 3000);
    const flush = window.setInterval(() => {
      if (!dirty.current) return;
      dirty.current = false;
      setLogs(buffer.current.slice());
    }, 500);
    return () => {
      stopped = true;
      controller?.abort();
      if (retry != null) window.clearTimeout(retry);
      window.clearInterval(tick);
      window.clearInterval(flush);
    };
  }, []);

  /** Adds records that did not come through the web-log stream (event-surface attack bursts). */
  const inject = useCallback((batch: SocLog[]) => {
    if (!batch.length) return;
    setLastAt(Date.now());
    buffer.current = buffer.current.concat(batch).slice(-120);
    dirty.current = true;
    cb.current(batch);
  }, []);

  const streaming = !!status?.running || now - lastAt < 12_000;
  return { status, setStatus, streaming, logs, inject };
}
