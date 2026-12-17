import type { WorkspaceState } from '../types/workspace';

type Collection = 'notes' | 'todos' | 'canvasItems';
type Item<K extends Collection> = WorkspaceState[K][number];
type Edit = {
  value: Item<Collection>;
  timer?: ReturnType<typeof setTimeout>;
  send: () => Promise<unknown>;
};

// A draft stays visible until its own write settles. A late response cannot
// discard a newer edit, and deleting an item cancels its unsent write.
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
    this.listeners.forEach((listener) => listener());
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
    const edit: Edit = { value, send };
    edit.timer = setTimeout(() => this.save(key, edit), 400);
    this.pending.set(key, edit);
    this.notify();
  }

  private save(key: string, edit: Edit) {
    if (edit.timer === undefined) return;
    clearTimeout(edit.timer);
    edit.timer = undefined;
    const finish = () => {
      if (this.pending.get(key) !== edit) return;
      this.pending.delete(key);
      this.notify();
    };
    // The provider reports server errors and rolls the view back on failure.
    void edit.send().then(finish, finish);
  }

  flush = () => {
    this.pending.forEach((edit, key) => this.save(key, edit));
  };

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
