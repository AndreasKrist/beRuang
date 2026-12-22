import type { WorkspaceState } from '../types/workspace';
import { removeItems, removeSpaces } from './removeItems.ts';

type Kind = keyof WorkspaceState;
type Entry = {
  kind: Kind;
  ids: Set<string>;
  send: () => unknown;
  onUnload?: () => unknown;
  timer?: ReturnType<typeof setTimeout>;
  sent: boolean;
  done?: Promise<unknown>;
};

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PendingSpaceDeleteRecord {
  id: string;
  userId?: string;
  createdAt: number;
}

export const PENDING_SPACE_DELETES_KEY = 'beruang_pending_space_deletes_v1';
const TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readRawTombstones(storage: StorageLike | null = defaultStorage(), now = Date.now()): PendingSpaceDeleteRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PENDING_SPACE_DELETES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingSpaceDeleteRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as PendingSpaceDeleteRecord).id === 'string' &&
        typeof (item as PendingSpaceDeleteRecord).createdAt === 'number' &&
        now - (item as PendingSpaceDeleteRecord).createdAt < TOMBSTONE_TTL_MS
    );
  } catch {
    return [];
  }
}

function writeRawTombstones(records: PendingSpaceDeleteRecord[], storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    if (records.length === 0) storage.removeItem(PENDING_SPACE_DELETES_KEY);
    else storage.setItem(PENDING_SPACE_DELETES_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

/** Reads durable space-delete tombstones left by an unload/reload so deleted spaces never resurrect. */
export function readPendingSpaceDeletes(
  userId?: string,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now()
): string[] {
  const records = readRawTombstones(storage, now);
  return records
    .filter((r) => !userId || !r.userId || r.userId === userId)
    .map((r) => r.id);
}

export function addPendingSpaceDelete(
  id: string,
  userId?: string,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now()
): void {
  const records = readRawTombstones(storage, now).filter((r) => r.id !== id);
  records.push({ id, ...(userId ? { userId } : {}), createdAt: now });
  writeRawTombstones(records, storage);
}

export function removePendingSpaceDelete(
  id: string,
  storage: StorageLike | null = defaultStorage()
): void {
  const records = readRawTombstones(storage).filter((r) => r.id !== id);
  writeRawTombstones(records, storage);
}

export interface PendingItemDelete {
  kind: Exclude<Kind, 'spaces'>;
  id: string;
  userId?: string;
  createdAt: number;
}

export const PENDING_ITEM_DELETES_KEY = 'beruang_pending_item_deletes_v1';

function readItemRecords(storage: StorageLike | null, now: number): PendingItemDelete[] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PENDING_ITEM_DELETES_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return (parsed as Partial<PendingItemDelete>[]).filter((r): r is PendingItemDelete =>
      Boolean(r) && typeof r.id === 'string' && typeof r.kind === 'string' && typeof r.createdAt === 'number'
        && now - r.createdAt < TOMBSTONE_TTL_MS);
  } catch {
    return [];
  }
}

function writeItemRecords(records: PendingItemDelete[], storage: StorageLike | null): void {
  if (!storage) return;
  try {
    if (records.length) storage.setItem(PENDING_ITEM_DELETES_KEY, JSON.stringify(records));
    else storage.removeItem(PENDING_ITEM_DELETES_KEY);
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

/** Deletes that were started on this device but not confirmed by the server yet. */
export function readPendingItemDeletes(
  userId?: string,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now()
): PendingItemDelete[] {
  return readItemRecords(storage, now).filter((r) => !userId || !r.userId || r.userId === userId);
}

export function addPendingItemDeletes(
  kind: PendingItemDelete['kind'],
  ids: string[],
  userId?: string,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now()
): void {
  const fresh = new Set(ids);
  const rest = readItemRecords(storage, now).filter((r) => r.kind !== kind || !fresh.has(r.id));
  writeItemRecords([...rest, ...ids.map((id) => ({ kind, id, ...(userId ? { userId } : {}), createdAt: now }))], storage);
}

export function removePendingItemDeletes(
  kind: PendingItemDelete['kind'],
  ids: string[],
  storage: StorageLike | null = defaultStorage(),
  now = Date.now()
): void {
  const done = new Set(ids);
  writeItemRecords(readItemRecords(storage, now).filter((r) => r.kind !== kind || !done.has(r.id)), storage);
}

// Longer than the message that offers Undo, so the button always works.
export const UNDO_MS = 7000;
// A confirmed delete stays hidden this long, so an answer the server sent before it can't show the item again.
export const SETTLE_MS = 60_000;

// Deleting hides an item at once but only really deletes it a few seconds
// later. Undo just shows it again, with its links and photo untouched.
export class PendingDeletes {
  private entries = new Set<Entry>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.version;

  private notify() {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }

  has(kind: Kind, id: string): boolean {
    for (const entry of this.entries) {
      if (entry.kind === kind && entry.ids.has(id)) return true;
    }
    return false;
  }

  /** Something outside changed what should be hidden, like another tab undoing a delete. */
  refresh = () => this.notify();

  /** Returns the undo function. A delay of 0 deletes straight away. */
  schedule(kind: Kind, ids: string[], send: () => unknown, delay = UNDO_MS, onUnload?: () => unknown) {
    const entry: Entry = { kind, ids: new Set(ids), send, onUnload, sent: false };
    this.entries.add(entry);
    if (delay > 0) entry.timer = setTimeout(() => this.commit(entry), delay);
    else this.commit(entry);
    this.notify();
    return () => this.undo(entry);
  }

  /** Whether there was still something to undo. */
  private undo(entry: Entry): boolean {
    if (entry.sent || !this.entries.delete(entry)) return false;
    clearTimeout(entry.timer);
    this.notify();
    return true;
  }

  private commit(entry: Entry, unloading = false): Promise<unknown> {
    if (entry.sent) return entry.done ?? Promise.resolve();
    entry.sent = true;
    clearTimeout(entry.timer);
    const runner = unloading && entry.onUnload ? entry.onUnload : entry.send;
    // Stay hidden until the saved data has caught up. If the delete failed
    // (`false`, or an error), the item simply comes back.
    const finish = (delay: number) => setTimeout(() => {
      if (this.entries.delete(entry)) this.notify();
    }, delay);
    entry.done = Promise.resolve(runner()).then(
      (ok) => { finish(ok === false ? 500 : SETTLE_MS); },
      () => { finish(500); }
    );
    return entry.done;
  }

  restore(kind: Kind, id: string) {
    for (const entry of this.entries) {
      if (entry.kind === kind && entry.ids.has(id)) this.undo(entry);
    }
  }

  /** Sends everything that is still waiting. Resolves when the server has answered. */
  flush = (kind?: Kind): Promise<unknown> => this.commitAll(false, kind);

  flushForUnload = (kind?: Kind): Promise<unknown> => this.commitAll(true, kind);

  private commitAll(unloading: boolean, kind?: Kind): Promise<unknown> {
    return Promise.all([...this.entries].filter((e) => !kind || e.kind === kind).map((e) => this.commit(e, unloading)));
  }

  /** Stops hiding confirmed deletes: a restored backup may bring the same items back. */
  forgetSent = () => {
    for (const entry of this.entries) if (entry.sent) this.entries.delete(entry);
    this.notify();
  };

  filter(
    state: WorkspaceState,
    extraHiddenSpaceIds?: Iterable<string>,
    extraHiddenIds?: Iterable<string>
  ): WorkspaceState {
    const goneSpaces = new Set<string>(extraHiddenSpaceIds ?? []);
    const gone = new Set<string>(extraHiddenIds ?? []);
    for (const { kind, ids } of this.entries) {
      ids.forEach((id) => (kind === 'spaces' ? goneSpaces : gone).add(id));
    }
    return removeSpaces(removeItems(state, gone), goneSpaces);
  }
}
