import type { WorkspaceState } from '../types/workspace';

type Kind = keyof WorkspaceState;
type Entry = {
  kind: Kind;
  ids: Set<string>;
  send: () => unknown;
  onUnload?: () => unknown;
  timer?: ReturnType<typeof setTimeout>;
  sent: boolean;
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

// Longer than the message that offers Undo, so the button always works.
export const UNDO_MS = 7000;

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

  /** Returns the undo function. A delay of 0 deletes straight away. */
  schedule(kind: Kind, ids: string[], send: () => unknown, delay = UNDO_MS, onUnload?: () => unknown) {
    const entry: Entry = { kind, ids: new Set(ids), send, onUnload, sent: false };
    this.entries.add(entry);
    if (delay > 0) entry.timer = setTimeout(() => this.commit(entry), delay);
    else this.commit(entry);
    this.notify();
    return () => this.undo(entry);
  }

  private undo(entry: Entry) {
    if (entry.sent || !this.entries.delete(entry)) return;
    clearTimeout(entry.timer);
    this.notify();
  }

  private commit(entry: Entry, unloading = false) {
    if (entry.sent) return;
    entry.sent = true;
    clearTimeout(entry.timer);
    const runner = unloading && entry.onUnload ? entry.onUnload : entry.send;
    // Stay hidden until the saved data has caught up. If the delete failed,
    // the item simply comes back.
    const finish = () => setTimeout(() => {
      if (this.entries.delete(entry)) this.notify();
    }, 500);
    void Promise.resolve(runner()).then(finish, finish);
  }

  restore(kind: Kind, id: string) {
    for (const entry of this.entries) {
      if (entry.kind === kind && entry.ids.has(id)) this.undo(entry);
    }
  }

  flush = (kind?: Kind) => {
    for (const entry of this.entries) {
      if (!kind || entry.kind === kind) this.commit(entry, false);
    }
  };

  flushForUnload = (kind?: Kind) => {
    for (const entry of this.entries) {
      if (!kind || entry.kind === kind) this.commit(entry, true);
    }
  };

  filter(state: WorkspaceState, extraHiddenSpaceIds?: Iterable<string>): WorkspaceState {
    const goneSpaces = new Set<string>(extraHiddenSpaceIds ?? []);
    if (!this.entries.size && !goneSpaces.size) return state;
    const gone = new Set<string>();
    for (const { kind, ids } of this.entries) {
      ids.forEach((id) => (kind === 'spaces' ? goneSpaces : gone).add(id));
    }
    const keep = (item: { id: string; spaceId: string }) =>
      !gone.has(item.id) && !goneSpaces.has(item.spaceId);
    return {
      spaces: state.spaces.filter((space) => !goneSpaces.has(space.id)),
      ...(state.thoughts ? { thoughts: state.thoughts.filter(keep) } : {}),
      notes: state.notes.filter(keep),
      todos: state.todos.filter(keep),
      canvasItems: state.canvasItems.filter(keep),
      drawings: state.drawings.filter(keep),
      commonplace: state.commonplace.filter(keep),
      connections: state.connections.filter((link) =>
        keep(link) && !gone.has(link.fromId) && !gone.has(link.toId)),
    };
  }
}
