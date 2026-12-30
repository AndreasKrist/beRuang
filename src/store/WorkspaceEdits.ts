import type { WorkspaceState } from '../types/workspace';

type Collection = 'thoughts' | 'notes' | 'todos' | 'canvasItems';
type Item<K extends Collection> = NonNullable<WorkspaceState[K]>[number];
type Any = Item<Collection>;
type Edit = {
  collection: Collection;
  value: Any;
  /** When the saved copy this change started from was written, to notice changes made elsewhere. */
  base?: number;
  timer?: ReturnType<typeof setTimeout>;
  send: () => Promise<unknown>;
  failed?: boolean;
};
/** A change as it is kept on this device until the server has it. */
export interface Draft { key: string; tab: string; userId?: string; at: number; collection: Collection; value: Any; base?: number; created?: boolean }
type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const DRAFTS_KEY = 'beruang_unsaved_edits_v1';
/** Long enough to finish a sentence: every save makes the server read and write. */
export const PAUSE_MS = 1500;
const KEEP_AFTER_MS = 400;
/** Another tab still looks after its own drafts for this long. */
export const OTHER_TAB_MS = 30_000;
const LEFT = 'left:';

/** The same content, whatever the order of the fields. When it was changed doesn't count, nor does a field that is empty. */
export function sameContent(a: object | undefined, b: object | undefined): boolean {
  const plain = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(plain);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).filter(([k, v]) => k !== 'updatedAt' && v !== undefined && !(Array.isArray(v) && !v.length)).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [k, plain(v)]));
  };
  return Boolean(a && b) && JSON.stringify(plain(a)) === JSON.stringify(plain(b));
}

// A draft stays visible until its own write settles. A late response cannot
// discard a newer edit, deleting an item cancels its unsent write, and what
// isn't saved yet is also kept on this device: closing the tab or losing the
// connection never loses it, the next visit sends it.
export class WorkspaceEdits {
  private pending = new Map<string, Edit>();
  /** New items whose first save hasn't been answered yet. */
  private created = new Map<string, { collection: Collection; value: Any }>();
  private inFlight = new Map<string, number>();
  private listeners = new Set<() => void>();
  private version = 0;
  private keepTimer?: ReturnType<typeof setTimeout>;
  private userId?: string;
  private storage: Keep | null;
  private tab: string;
  /** The item as the server has it, to skip a save that changes nothing. */
  known: (collection: Collection, id: string) => Any | undefined = () => undefined;

  constructor(options: { storage?: Keep | null; tab?: string } = {}) {
    this.storage = options.storage !== undefined ? options.storage : browserStorage();
    this.tab = options.tab ?? tabId();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.version;

  private notify(soon = false) {
    this.version++;
    if (soon) this.keepTimer ??= setTimeout(this.keep, KEEP_AFTER_MS);
    else this.keep();
    this.listeners.forEach((listener) => listener());
  }

  /** Writes down everything that isn't saved yet, next to what other tabs wrote. */
  keep = () => this.write(this.tab);

  /** The page is closing: whoever opens the app next may take over at once. */
  leave = () => this.write(LEFT + this.tab);

  private write(tab: string) {
    clearTimeout(this.keepTimer);
    this.keepTimer = undefined;
    if (!this.storage) return;
    try {
      const others = readDrafts(this.storage).filter((d) => d.tab !== this.tab && d.tab !== LEFT + this.tab);
      const mine: Draft[] = [
        ...[...this.pending].map(([key, e]) => ({ key, collection: e.collection, value: e.value, base: e.base, ...(this.created.has(key) ? { created: true } : {}) })),
        ...[...this.created].filter(([key]) => !this.pending.has(key)).map(([key, c]) => ({ key, ...c, created: true })),
      ].map((d) => ({ ...d, tab, userId: this.userId, at: Date.now() }));
      const all = [...others, ...mine];
      if (all.length) this.storage.setItem(DRAFTS_KEY, JSON.stringify(all));
      else this.storage.removeItem(DRAFTS_KEY);
    } catch {
      // Storage can be full or blocked. Then the draft lives as long as the tab.
    }
  }

  /** Takes over what earlier visits of this person left unsent. Each draft comes back once. */
  takeDrafts(userId: string, now = Date.now()): Draft[] {
    this.userId = userId;
    if (!this.storage) return [];
    const all = readDrafts(this.storage);
    const mine = all.filter((d) => d.userId === userId && (d.tab === this.tab || d.tab.startsWith(LEFT) || now - d.at > OTHER_TAB_MS) && !this.pending.has(d.key) && !this.created.has(d.key));
    try {
      const rest = all.filter((d) => !mine.includes(d));
      if (mine.length) this.storage.setItem(DRAFTS_KEY, JSON.stringify(rest));
    } catch {
      // They are offered again next time, and saving the same thing twice changes nothing.
    }
    return mine;
  }

  get failedCount(): number {
    let count = 0;
    this.pending.forEach((edit) => {
      if (edit.failed) count++;
    });
    return count;
  }

  /** Whether something about this item still has to reach the server. */
  isPending = (id: string): boolean => {
    for (const edit of this.pending.values()) if (edit.value.id === id) return true;
    for (const made of this.created.values()) if (made.value.id === id) return true;
    return false;
  };

  overlay<K extends Collection>(collection: K, items: Item<K>[]): Item<K>[] {
    const mine = (all: Iterable<{ collection: Collection; value: Any }>) => [...all].filter((e) => e.collection === collection).map((e) => e.value as Item<K>);
    const fresh = mine(this.created.values()).filter((item) => !items.some((row) => row.id === item.id));
    if (!fresh.length && !mine(this.pending.values()).length) return items;
    const change = (item: Item<K>) => (this.pending.get(`${collection}:${item.id}`)?.value as Item<K> | undefined) ?? item;
    return (collection === 'canvasItems' ? [...items, ...fresh] : [...fresh, ...items]).map(change);
  }

  queue<K extends Collection>(collection: K, value: Item<K>, send: () => Promise<unknown>) {
    const key = `${collection}:${value.id}`;
    const last = this.pending.get(key);
    clearTimeout(last?.timer);
    const saved = this.known(collection, value.id) as { updatedAt?: number } | undefined;
    const edit: Edit = { collection, value, send, failed: false, base: this.created.has(key) ? undefined : last?.base ?? saved?.updatedAt };
    edit.timer = setTimeout(() => this.save(key, edit), PAUSE_MS);
    this.pending.set(key, edit);
    this.notify(true);
  }

  /** Keeps a new item on this device until the server has it. */
  remember<K extends Collection>(collection: K, value: Item<K>) {
    this.created.set(`${collection}:${value.id}`, { collection, value });
    this.notify(true);
  }

  arrived(collection: Collection, id: string) {
    if (this.created.delete(`${collection}:${id}`)) this.notify();
  }

  private save(key: string, edit: Edit): Promise<void> {
    if (edit.timer === undefined && !edit.failed) return Promise.resolve();
    clearTimeout(edit.timer);
    edit.timer = undefined;
    edit.failed = false;
    // Typed and taken back again: there is nothing to save. While an older save is on its way we can't tell.
    if (!this.inFlight.has(key) && !this.created.has(key) && sameContent(this.known(edit.collection, edit.value.id), edit.value)) {
      this.pending.delete(key);
      this.notify();
      return Promise.resolve();
    }
    this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1);
    const landed = () => {
      const left = (this.inFlight.get(key) ?? 1) - 1;
      if (left) this.inFlight.set(key, left);
      else this.inFlight.delete(key);
    };
    const succeed = () => {
      landed();
      this.created.delete(key);
      if (this.pending.get(key) !== edit) {
        // What was typed since then starts from this save.
        const newer = this.pending.get(key);
        if (newer) newer.base = undefined;
        this.notify();
        return;
      }
      this.pending.delete(key);
      this.notify();
    };
    const fail = () => {
      landed();
      if (this.pending.get(key) !== edit) return;
      // Keep the user's unsaved work visible on the device until retry succeeds.
      edit.failed = true;
      this.notify();
    };
    return edit.send().then(succeed, fail);
  }

  retryFailed = () => {
    this.pending.forEach((edit, key) => {
      if (edit.failed) void this.save(key, edit);
    });
  };

  /** Sends what is still waiting. Resolves when each save has been answered. */
  flush = (): Promise<unknown> =>
    Promise.all([...this.pending].filter(([, edit]) => edit.timer !== undefined).map(([key, edit]) => this.save(key, edit)));

  cancel(collection: Collection, id: string) {
    const key = `${collection}:${id}`;
    clearTimeout(this.pending.get(key)?.timer);
    const made = this.created.delete(key);
    if (this.pending.delete(key) || made) this.notify();
  }

  cancelSpace(spaceId: string) {
    this.pending.forEach((edit, key) => {
      if (edit.value.spaceId === spaceId) {
        clearTimeout(edit.timer);
        this.pending.delete(key);
      }
    });
    this.created.forEach((made, key) => { if (made.value.spaceId === spaceId) this.created.delete(key); });
    this.notify();
  }
}

function readDrafts(storage: Keep): Draft[] {
  try {
    const kept: unknown = JSON.parse(storage.getItem(DRAFTS_KEY) ?? '[]');
    return Array.isArray(kept) ? (kept as Draft[]).filter((d) => d && typeof d.key === 'string' && typeof d.tab === 'string' && Boolean(d.value?.id)) : [];
  } catch {
    return [];
  }
}

function browserStorage(): Keep | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The same after a reload, different in every tab. */
function tabId(): string {
  const fresh = Math.random().toString(36).slice(2, 10);
  try {
    const kept = sessionStorage.getItem('beruang_tab');
    if (kept) return kept;
    sessionStorage.setItem('beruang_tab', fresh);
  } catch {
    // Then a reload counts as another tab, which waits a little longer.
  }
  return fresh;
}

/** What to do with a draft from an earlier visit, given what the server has now. */
export function draftPlan(draft: Draft, server: Any | undefined): 'send' | 'drop' | 'copy' {
  if (!server) return draft.created ? 'send' : 'drop';
  if (sameContent(server, draft.value)) return 'drop';
  const changed = (server as { updatedAt?: number }).updatedAt;
  // Nothing newer on the server, or no way to tell: the last one to type wins, as it does while the tab is open.
  if (changed === undefined || draft.base === undefined || changed <= draft.base) return 'send';
  // Changed on another device since. Words are never thrown away; a card's place is.
  return draft.collection === 'thoughts' || draft.collection === 'notes' ? 'copy' : 'drop';
}
