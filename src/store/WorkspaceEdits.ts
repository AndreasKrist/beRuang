import type { WorkspaceState } from '../types/workspace';

type Collection = 'thoughts' | 'notes' | 'todos' | 'canvasItems';
type Item<K extends Collection> = NonNullable<WorkspaceState[K]>[number];
type Edit = {
  collection: Collection;
  value: Item<Collection>;
  timer?: ReturnType<typeof setTimeout>;
  send: () => Promise<unknown>;
  failed?: boolean;
};

const UNSAVED_STORAGE_KEY = 'beruang_unsaved_edits_v1';

// A draft stays visible until its own write settles. A late response cannot
// discard a newer edit, deleting an item cancels its unsent write, and if a
// write fails (e.g. offline), the draft stays on this device until retried.
export class WorkspaceEdits {
  private pending = new Map<string, Edit>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.version;

  private notify() {
    this.version++;
    this.persistFailed();
    this.listeners.forEach((listener) => listener());
  }

  private persistFailed() {
    try {
      if (typeof localStorage === 'undefined') return;
      const failed: Array<{ key: string; collection: Collection; value: Item<Collection> }> = [];
      this.pending.forEach((edit, key) => {
        if (edit.failed) failed.push({ key, collection: edit.collection, value: edit.value });
      });
      if (failed.length) {
        localStorage.setItem(UNSAVED_STORAGE_KEY, JSON.stringify(failed));
      } else {
        localStorage.removeItem(UNSAVED_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures in private browsing or tests without localStorage.
    }
  }

  get failedCount(): number {
    let count = 0;
    this.pending.forEach((edit) => {
      if (edit.failed) count++;
    });
    return count;
  }

  overlay<K extends Collection>(collection: K, items: Item<K>[]): Item<K>[] {
    if (!this.pending.size) return items;
    return items.map((item) =>
      (this.pending.get(`${collection}:${item.id}`)?.value as Item<K> | undefined) ?? item
    );
  }

  queue<K extends Collection>(collection: K, value: Item<K>, send: () => Promise<unknown>) {
    const key = `${collection}:${value.id}`;
    clearTimeout(this.pending.get(key)?.timer);
    const edit: Edit = { collection, value, send, failed: false };
    edit.timer = setTimeout(() => this.save(key, edit), 400);
    this.pending.set(key, edit);
    this.notify();
  }

  private save(key: string, edit: Edit): Promise<void> {
    if (edit.timer === undefined && !edit.failed) return Promise.resolve();
    clearTimeout(edit.timer);
    edit.timer = undefined;
    edit.failed = false;
    const succeed = () => {
      if (this.pending.get(key) !== edit) return;
      this.pending.delete(key);
      this.notify();
    };
    const fail = () => {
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
    if (this.pending.delete(key)) this.notify();
  }

  cancelSpace(spaceId: string) {
    this.pending.forEach((edit, key) => {
      if (edit.value.spaceId === spaceId) {
        clearTimeout(edit.timer);
        this.pending.delete(key);
      }
    });
    this.notify();
  }
}
