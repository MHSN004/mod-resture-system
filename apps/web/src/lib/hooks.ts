'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, eventsUrl, refreshSession } from './api';

/** Minimal data hook: fetches `path` (skip when null), exposes reload and local updates. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const current = useRef(path);
  current.current = path;

  const reload = useCallback(async () => {
    const p = current.current;
    if (!p) return;
    setLoading(true);
    try {
      const res = await api<T>(p);
      if (current.current === p) {
        setData(res);
        setError(null);
      }
    } catch (e) {
      if (current.current === p) setError(errorMessage(e));
    } finally {
      if (current.current === p) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (path) void reload();
    else {
      setData(undefined);
      setLoading(false);
    }
  }, [path, reload]);

  return { data, error, loading, reload, setData };
}

/**
 * Live branch events (SSE). Calls `onEvent` for each event; reconnects with a fresh token
 * after the access token expires. Falls back to polling every 20s if the stream is down.
 */
export function useLive(branchId: string | null | undefined, onEvent: (type: string) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!branchId) return;
    let es: EventSource | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const poll = setInterval(() => {
      if (!es || es.readyState !== EventSource.OPEN) handler.current('poll');
    }, 20_000);

    const connect = () => {
      if (closed) return;
      es = new EventSource(eventsUrl(branchId));
      es.onopen = () => setConnected(true);
      const types = ['order.created', 'order.updated', 'order.paid', 'order.cancelled', 'kitchen.updated', 'qr.pending', 'table.updated'];
      for (const t of types) es.addEventListener(t, () => handler.current(t));
      es.onerror = () => {
        setConnected(false);
        es?.close();
        es = null;
        retry = setTimeout(async () => {
          await refreshSession(); // token may have expired
          connect();
        }, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      es?.close();
      clearInterval(poll);
      if (retry) clearTimeout(retry);
    };
  }, [branchId]);

  return connected;
}

/** Re-render every `ms` (ticket timers). */
export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** Wraps an async action with busy state and error capture. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <R,>(fn: () => Promise<R>): Promise<R | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
