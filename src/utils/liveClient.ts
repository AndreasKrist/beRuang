import type { ConvexReactClient } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { cleanConvexArgs, queryConvexOverHttp } from './convexHttpFallback';

/* Live queries for code that isn't a React component. Falls back to asking now and then where WebSockets don't get through. */

let client: ConvexReactClient | null = null;
const waiting = new Set<() => void>();
/** The app replaces its client after a broken connection; everything that listens moves along. */
export function setLiveClient(next: ConvexReactClient | null): void {
  if (client === next) return;
  client = next;
  waiting.forEach((renew) => renew());
}

const POLL_MS = 2_500;

export function watchLive<T>(path: string, args: Record<string, unknown>, onData: (data: T) => void, onError: (error: Error) => void): () => void {
  const clean = cleanConvexArgs(args);
  let stop: () => void = () => {};
  let heard = 0;
  let ended = false;
  const renew = () => {
    stop();
    stop = () => {};
    if (!client) return;
    const watch = client.watchQuery(makeFunctionReference<'query'>(path), clean as never);
    const read = () => {
      try {
        const data = watch.localQueryResult() as T | undefined;
        if (data === undefined) return;
        heard = Date.now();
        onData(data);
      } catch (e) { onError(e instanceof Error ? e : new Error(String(e))); }
    };
    stop = watch.onUpdate(read);
    read();
  };
  renew();
  waiting.add(renew);
  let asking = false;
  const poll = window.setInterval(() => {
    const live = client?.connectionState().isWebSocketConnected && heard;
    if (live || asking || !navigator.onLine || document.visibilityState === 'hidden') return;
    asking = true;
    void queryConvexOverHttp<T>(path, clean, 8_000).then((r) => {
      if (ended) return;
      if (r.ok) onData(r.value as T);
      else if (/UNAUTHORIZED/.test(r.error ?? '')) onError(new Error(r.error));
    }).finally(() => { asking = false; });
  }, POLL_MS);
  return () => { ended = true; stop(); waiting.delete(renew); window.clearInterval(poll); };
}
