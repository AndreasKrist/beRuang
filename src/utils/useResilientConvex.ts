import { useCallback, useEffect, useRef, useState } from 'react';
import { useAction, useConvexConnectionState, useMutation, useQuery } from 'convex/react';
import type { FunctionReference } from 'convex/server';
import {
  actionConvexOverHttp,
  cleanConvexArgs,
  mutateConvexOverHttp,
  queryConvexOverHttp,
} from './convexHttpFallback';

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error(`${label} timed out.`)),
      ms
    );
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Resilient Convex query hook: uses live WebSocket `useQuery` when connected,
 * and falls back seamlessly to plain HTTPS `/api/query` when the WebSocket is
 * disconnected or stalled. Never leaves UI sections permanently blank.
 */
export function useResilientQuery<T>(
  fnRef: FunctionReference<'query'>,
  path: string,
  args: Record<string, unknown> | 'skip',
  opts: { fallbackDelayMs?: number } = {}
): {
  data: T | undefined;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
} {
  const conn = useConvexConnectionState();
  const live = useQuery(fnRef, args === 'skip' ? 'skip' : args) as T | undefined;
  const [httpData, setHttpData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const argsKey = args === 'skip' ? 'skip' : JSON.stringify(cleanConvexArgs(args));
  const argsRef = useRef(args);
  argsRef.current = args;

  const fetchHttp = useCallback(async () => {
    if (argsRef.current === 'skip') return;
    const res = await queryConvexOverHttp<T>(path, cleanConvexArgs(argsRef.current));
    if (res.ok) {
      setHttpData(res.value);
      setError(null);
    } else {
      setError(res.error ?? 'Could not load data');
    }
  }, [path]);

  useEffect(() => {
    if (argsKey === 'skip') {
      setHttpData(undefined);
      setError(null);
      return;
    }
    if (live !== undefined) {
      setHttpData(undefined);
      setError(null);
      return;
    }
    let cancelled = false;
    const delay = !conn.isWebSocketConnected ? 80 : (opts.fallbackDelayMs ?? 2200);
    const timer = window.setTimeout(async () => {
      if (cancelled || argsRef.current === 'skip') return;
      const res = await queryConvexOverHttp<T>(path, cleanConvexArgs(argsRef.current));
      if (cancelled) return;
      if (res.ok) {
        setHttpData(res.value);
        setError(null);
      } else {
        setError(res.error ?? 'Could not load data');
      }
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [live, argsKey, conn.isWebSocketConnected, path, opts.fallbackDelayMs]);

  const data = live !== undefined ? live : httpData;
  return {
    data,
    loading: args !== 'skip' && data === undefined && !error,
    error,
    refetch: fetchHttp,
  };
}

/**
 * Resilient Convex mutation hook: sends via WebSocket when connected, or via
 * plain HTTPS `/api/mutation` immediately when WebSocket is disconnected (or if
 * the WebSocket mutation stalls >4s). Guarantees calls never hang forever.
 */
export function useResilientMutation<R = unknown>(
  fnRef: FunctionReference<'mutation'>,
  path: string
): (args: Record<string, unknown>) => Promise<R> {
  const conn = useConvexConnectionState();
  const wsMut = useMutation(fnRef);

  return useCallback(
    async (args: Record<string, unknown>): Promise<R> => {
      const cleaned = cleanConvexArgs(args);
      if (conn.isWebSocketConnected) {
        try {
          return (await withTimeout(wsMut(cleaned) as Promise<R>, 5000, path)) as R;
        } catch (err) {
          // If it was a real application/validation error, rethrow immediately.
          if (!(err instanceof Error && err.message.endsWith('timed out.'))) {
            throw err;
          }
        }
      }
      const res = await mutateConvexOverHttp<R>(path, cleaned, 12000);
      if (!res.ok) {
        throw new Error(res.error || 'Could not save right now.');
      }
      return res.value as R;
    },
    [conn.isWebSocketConnected, wsMut, path]
  );
}

/**
 * Resilient Convex action hook: runs via WebSocket when connected, or via
 * plain HTTPS `/api/action` when WebSocket is disconnected.
 */
export function useResilientAction<R = unknown>(
  fnRef: FunctionReference<'action'>,
  path: string
): (args: Record<string, unknown>) => Promise<R> {
  const conn = useConvexConnectionState();
  const wsAct = useAction(fnRef);

  return useCallback(
    async (args: Record<string, unknown>): Promise<R> => {
      const cleaned = cleanConvexArgs(args);
      if (conn.isWebSocketConnected) {
        try {
          return (await withTimeout(wsAct(cleaned) as Promise<R>, 25000, path)) as R;
        } catch (err) {
          if (!(err instanceof Error && err.message.endsWith('timed out.'))) {
            throw err;
          }
        }
      }
      const res = await actionConvexOverHttp<R>(path, cleaned, 25000);
      if (!res.ok) {
        throw new Error(res.error || 'Could not reach server right now.');
      }
      return res.value as R;
    },
    [conn.isWebSocketConnected, wsAct, path]
  );
}
