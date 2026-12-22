/**
 * Watches the Convex WebSocket from the outside: how long it took to open, why
 * it closed, and whether a handshake is stuck.
 *
 * Browsers run one WebSocket handshake per host at a time, so a handshake that
 * hangs also blocks every later socket to that host. Convex only gives up on one
 * after 60 seconds, and closing the client does not cancel it. This class closes
 * the raw socket instead, which lets the next attempt reach the network.
 */

export interface SyncEvent {
  at: number;
  kind: string;
  detail: string;
}

export interface TrackedSockets {
  WebSocketImpl: typeof WebSocket;
  /** Force-closes this client's sockets, including ones still connecting. */
  abort: (reason: string) => void;
}

const MAX_EVENTS = 200;
/** Give each attempt longer than the last, so a truly slow network still gets in. */
export const SOCKET_DEADLINES_MS = [10_000, 20_000, 40_000];

/** How long sync may be down with no hard failure before we say anything. */
export const SLOW_GRACE_MS = 12_000;
/** Once attempts are clearly failing, say so sooner. */
export const FAILED_GRACE_MS = 6_000;
export const FAILED_ATTEMPTS = 2;
/** "Retry now" stops saying "Reconnecting…" after this long, or after this many failures. */
export const RETRY_WINDOW_MS = 20_000;
export const RETRY_ATTEMPTS = 3;

/** While the banner shows, start over with a fresh connection after these waits. The last one repeats. */
export const AUTO_RETRY_MS = [30_000, 60_000, 120_000];
/** Without live sync, changes from other devices are fetched this often. */
export const PULL_EVERY_MS = 30_000;

export function autoRetryMs(attempt: number): number {
  return AUTO_RETRY_MS[Math.min(attempt, AUTO_RETRY_MS.length - 1)];
}

export function syncGraceMs(failures: number): number {
  return failures >= FAILED_ATTEMPTS ? FAILED_GRACE_MS : SLOW_GRACE_MS;
}

/** Still connecting is not the same as failed: only a long wait or repeated failures count. */
export function isSyncInTrouble(input: { live: boolean; downForMs: number; failures: number }): boolean {
  return !input.live && input.downForMs >= syncGraceMs(input.failures);
}

const CONNECTING = 0;
const OPEN = 1;

interface TrackedSocket {
  id: number;
  startedAt: number;
  ws: { readyState: number; close: () => void };
  sawMessage: boolean;
  /** Closed on purpose by us, so it says nothing about the network. */
  dropped: boolean;
  deadline: ReturnType<typeof setTimeout> | undefined;
}

export class SyncMonitor {
  private events: SyncEvent[] = [];
  private listeners = new Set<() => void>();
  private live = new Set<TrackedSocket>();
  private nextId = 1;
  private startedAt: number;
  private now: () => number;
  private failures = 0;
  private version = 0;
  private firstOpenMs: number | null = null;
  private firstMessageMs: number | null = null;
  private opened = 0;
  private lastClose = '';
  private banner = 'hidden';
  debug = false;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
    this.startedAt = now();
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  /** Attempts in a row that closed before the server sent anything. */
  getFailures = (): number => this.failures;

  getVersion = (): number => this.version;

  record(kind: string, detail: string): void {
    this.events.push({ at: this.now(), kind, detail });
    if (this.events.length > MAX_EVENTS) this.events.shift();
    if (this.debug) console.info(`[beRuang sync] +${this.now() - this.startedAt}ms ${kind}: ${detail}`);
    this.version += 1;
    this.listeners.forEach((cb) => cb());
  }

  recordBanner(shown: boolean, why: string): void {
    const next = `${shown ? 'shown' : 'hidden'} (${why})`;
    if (next === this.banner) return;
    this.banner = next;
    this.record('banner', next);
  }

  /** One of these per Convex client, so a replaced client's sockets can be closed on their own. */
  track(Base: typeof WebSocket): TrackedSockets {
    const own = new Set<TrackedSocket>();
    const onStart = (ws: WebSocket) => this.watch(ws, own);
    class TrackedWebSocket extends Base {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        onStart(this);
      }
    }
    return {
      WebSocketImpl: TrackedWebSocket as typeof WebSocket,
      abort: (reason) => {
        for (const s of [...own]) this.closeRaw(s, reason, true);
      },
    };
  }

  /** The network came back: drop handshakes that started before it did. */
  abortStuckHandshakes(minAgeMs = 1000): void {
    for (const s of [...this.live]) {
      if (s.ws.readyState === CONNECTING && this.now() - s.startedAt >= minAgeMs) {
        this.closeRaw(s, 'network came back', true);
      }
    }
  }

  openSocketCount(): number {
    return this.live.size;
  }

  private watch(ws: WebSocket, own: Set<TrackedSocket>): void {
    const s: TrackedSocket = {
      id: this.nextId++,
      startedAt: this.now(),
      ws,
      sawMessage: false,
      dropped: false,
      deadline: undefined,
    };
    this.live.add(s);
    own.add(s);
    this.record('socket', `#${s.id} connecting (${this.live.size} open in this tab)`);
    this.arm(s, 'handshake');

    ws.addEventListener('open', () => {
      this.opened += 1;
      const took = this.now() - s.startedAt;
      if (this.firstOpenMs === null) this.firstOpenMs = this.now() - this.startedAt;
      this.record('socket', `#${s.id} open after ${took}ms`);
      this.arm(s, 'first message');
    });
    ws.addEventListener('message', () => {
      if (s.sawMessage) return;
      s.sawMessage = true;
      clearTimeout(s.deadline);
      if (this.firstMessageMs === null) this.firstMessageMs = this.now() - this.startedAt;
      this.failures = 0;
      this.record('socket', `#${s.id} first server message after ${this.now() - s.startedAt}ms`);
    });
    ws.addEventListener('close', (event) => {
      clearTimeout(s.deadline);
      this.live.delete(s);
      own.delete(s);
      this.lastClose = `code ${event.code}${event.reason ? ` "${event.reason}"` : ''}`;
      if (!s.sawMessage && !s.dropped) this.failures += 1;
      this.record('socket', `#${s.id} closed, ${this.lastClose}, failures in a row: ${this.failures}`);
    });
  }

  private arm(s: TrackedSocket, waitingFor: string): void {
    clearTimeout(s.deadline);
    const ms = SOCKET_DEADLINES_MS[Math.min(this.failures, SOCKET_DEADLINES_MS.length - 1)];
    s.deadline = setTimeout(() => this.closeRaw(s, `no ${waitingFor} after ${ms}ms`), ms);
  }

  private closeRaw(s: TrackedSocket, reason: string, dropped = false): void {
    clearTimeout(s.deadline);
    if (s.ws.readyState !== CONNECTING && s.ws.readyState !== OPEN) return;
    s.dropped = dropped;
    this.record('socket', `#${s.id} aborted: ${reason}`);
    s.ws.close();
  }

  /** Plain text a tester can paste into a report. Holds no tokens, names or content. */
  summary(): string {
    const nav = typeof navigator === 'undefined' ? undefined : navigator;
    const net = (nav as { connection?: { effectiveType?: string; rtt?: number } } | undefined)?.connection;
    const ms = (v: number | null) => (v === null ? 'never' : `${v}ms`);
    return [
      `beRuang sync report ${new Date(this.now()).toISOString()}`,
      `online: ${nav?.onLine ?? '?'}  network: ${net?.effectiveType ?? '?'} rtt ${net?.rtt ?? '?'}ms`,
      `first connect: ${ms(this.firstOpenMs)}  first data: ${ms(this.firstMessageMs)}`,
      `sockets tried: ${this.nextId - 1}  opened: ${this.opened}  open now: ${this.live.size}  retries: ${Math.max(0, this.nextId - 2)}  failures in a row: ${this.failures}`,
      `last close: ${this.lastClose || 'none'}`,
      `banner: ${this.banner}`,
      '',
      ...this.events.map((e) => `+${((e.at - this.startedAt) / 1000).toFixed(2)}s  ${e.kind}: ${e.detail}`),
    ].join('\n');
  }
}

export const syncMonitor = new SyncMonitor();

const DEBUG_KEY = 'beruang:debug';

/** `?debug=sync` turns diagnostics on for this device, `?debug=off` turns them off. */
export function initSyncDebug(search: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): boolean {
  try {
    const asked = new URLSearchParams(search).get('debug');
    if (asked === 'sync') storage.setItem(DEBUG_KEY, 'sync');
    if (asked === 'off') storage.removeItem(DEBUG_KEY);
    return storage.getItem(DEBUG_KEY) === 'sync';
  } catch {
    return false;
  }
}
