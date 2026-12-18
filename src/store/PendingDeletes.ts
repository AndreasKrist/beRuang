import type { WorkspaceState } from '../types/workspace';

type Kind = keyof WorkspaceState;
type Entry = {
  kind: Kind;
  ids: Set<string>;
  send: () => unknown;
  timer?: ReturnType<typeof setTimeout>;
  sent: boolean;
};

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

  /** Returns the undo function. A delay of 0 deletes straight away. */
  schedule(kind: Kind, ids: string[], send: () => unknown, delay = UNDO_MS) {
    const entry: Entry = { kind, ids: new Set(ids), send, sent: false };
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

  private commit(entry: Entry) {
    if (entry.sent) return;
    entry.sent = true;
    clearTimeout(entry.timer);
    // Stay hidden until the saved data has caught up. If the delete failed,
    // the item simply comes back.
    const finish = () => setTimeout(() => {
      if (this.entries.delete(entry)) this.notify();
    }, 500);
    void Promise.resolve(entry.send()).then(finish, finish);
  }

  restore(kind: Kind, id: string) {
    for (const entry of this.entries) {
      if (entry.kind === kind && entry.ids.has(id)) this.undo(entry);
    }
  }

  flush = (kind?: Kind) => {
    for (const entry of this.entries) {
      if (!kind || entry.kind === kind) this.commit(entry);
    }
  };

  filter(state: WorkspaceState): WorkspaceState {
    if (!this.entries.size) return state;
    const gone = new Set<string>();
    const goneSpaces = new Set<string>();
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
