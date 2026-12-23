import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/services/api/apiClient';
import type { WebLogRecord, WebLogStatus, WebLogStreamEvent } from '@/types';

export const MAX_RECORDS = 3000;
/** Render cadence: records arrive every 250 ms; the list re-renders at most this often. */
export const FLUSH_MS = 200;

export type StreamState = 'connecting' | 'live' | 'reconnecting' | 'error';

/**
 * Live tail of the web-log stream. Keeps up to MAX_RECORDS in memory, reconnects with backoff,
 * and while `paused` keeps collecting but holds the visible list still (`pending` counts what
 * arrived meanwhile).
 */
export function useWebLogStream(paused: boolean) {
  const [records, setRecords] = useState<WebLogRecord[]>([]);
  const [status, setStatus] = useState<WebLogStatus | null>(null);
  const [state, setState] = useState<StreamState>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const store = useRef<WebLogRecord[]>([]);
  const dirty = useRef(false);
  const pausedRef = useRef(paused);
  const pendingRef = useRef(0);

  const flush = useCallback(() => {
    if (!dirty.current) return;
    dirty.current = false;
    if (pausedRef.current) {
      setPending(pendingRef.current);
      return;
    }
    pendingRef.current = 0;
    setPending(0);
    setRecords(store.current.slice());
  }, []);

  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) {
      dirty.current = true;
      flush();
    }
  }, [paused, flush]);

  useEffect(() => {
    const timer = window.setInterval(flush, FLUSH_MS);
    return () => window.clearInterval(timer);
  }, [flush]);

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let controller: AbortController | null = null;
    let retry: number | null = null;

    const onEvent = (event: WebLogStreamEvent) => {
      attempt = 0;
      if (event.type === 'snapshot') {
        store.current = event.records.slice(-MAX_RECORDS);
        setStatus(event.status);
        setState('live');
        setError(null);
        pendingRef.current = 0;
        setRecords(store.current.slice());
        return;
      }
      if (event.type === 'ping') {
        setStatus(event.status);
        return;
      }
      if (event.type === 'campaign') {
        setStatus((s) => (s ? { ...s, campaign: event.campaign } : s));
        return;
      }
      if (event.type === 'cleared') {
        store.current = [];
        pendingRef.current = 0;
        setRecords([]);
        setPending(0);
        return;
      }
      const next = store.current.concat(event.records);
      store.current = next.length > MAX_RECORDS ? next.slice(next.length - MAX_RECORDS) : next;
      if (pausedRef.current) pendingRef.current += event.records.length;
      dirty.current = true;
    };

    const connect = async () => {
      controller = new AbortController();
      setState(attempt === 0 ? 'connecting' : 'reconnecting');
      try {
        await api.streamWebLogs(onEvent, controller.signal);
        if (stopped) return;
        // Server closed the stream (deploy, restart): reconnect.
        attempt += 1;
      } catch (err) {
        if (stopped || controller.signal.aborted) return;
        attempt += 1;
        setError(err instanceof Error ? err.message : 'Stream failed');
        if (attempt > 2) setState('error');
      }
      if (stopped) return;
      setState((s) => (s === 'error' ? s : 'reconnecting'));
      retry = window.setTimeout(connect, Math.min(10_000, 600 * 2 ** Math.min(attempt, 4)));
    };
    connect();
    return () => {
      stopped = true;
      controller?.abort();
      if (retry != null) window.clearTimeout(retry);
    };
  }, []);

  return { records, status, setStatus, state, error, pending };
}
