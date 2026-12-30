/*
 * One task, changed in two places at once: someone is typing in an open tab while Claude (or their phone) changes the
 * same task. A tab used to send the whole task, so its older copy quietly undid the other change. Now it also says what
 * it changed and what that looked like before, and everything else stays as the server has it. Used by the app to show
 * the result at once and by the server to save it, so it knows nothing of either.
 */

interface Step { id: string; title: string; done: boolean }

export const TASK_FIELDS = ['spaceId', 'title', 'done', 'priority', 'dueDate', 'dueTime', 'repeat', 'note', 'subtasks', 'linkedNoteId'] as const;
export type TaskField = (typeof TASK_FIELDS)[number];
export interface Task { spaceId: string; title: string; done: boolean; priority: string; dueDate?: string; dueTime?: string; repeat?: string; note?: string; subtasks?: Step[]; linkedNoteId?: string }

/** What a tab changed. `notes` and `subtasks` are what it started from: the server may have had any of these notes since. */
export interface TaskEdit { changed: string[]; notes: string[]; subtasks: Step[] }

export const MOST_NOTE = 4000;
/** Of a thought. */
export const MOST_BODY = 50_000;

const plain = (value: unknown): string => (value === undefined || value === '' || (Array.isArray(value) && !value.length) ? '' : JSON.stringify(Array.isArray(value) ? (value as Step[]).map((s) => [s.id, s.title, s.done]) : value));
export const changedFields = (before: Partial<Task>, after: Partial<Task>): TaskField[] => TASK_FIELDS.filter((f) => plain(before[f]) !== plain(after[f]));

/** Claude only ever adds to the end of a note, or of a thought. What it added is put behind what was typed meanwhile. */
export function mergeNote(mine = '', theirs = '', were: string[], most = MOST_NOTE): string {
  const start = were.filter((w) => theirs.startsWith(w)).sort((a, b) => b.length - a.length)[0];
  const added = start === undefined ? '' : theirs.slice(start.length);
  if (!added.trim() || mine.includes(added.trim())) return mine;
  const whole = !mine.trim() ? added.trimStart() : added.startsWith('\n') ? mine + added : `${mine}\n\n${added}`;
  return whole.length <= most ? whole : mine;
}

/** Step by step: what this side typed, ticked, added or removed counts, and steps added on the other side stay. */
export function mergeSubtasks(mine: Step[] = [], theirs: Step[] = [], were: Step[]): Step[] {
  const [there, before] = [theirs, were].map((list) => new Map(list.map((s) => [s.id, s])));
  const out = mine.map((s) => {
    const [t, w] = [there.get(s.id), before.get(s.id)];
    return t && w ? { id: s.id, title: s.title !== w.title ? s.title : t.title, done: s.done !== w.done ? s.done : t.done } : s;
  });
  theirs.forEach((t, i) => {
    if (before.has(t.id) || out.some((s) => s.id === t.id)) return;
    const previous = theirs.slice(0, i).reverse().find((p) => out.some((s) => s.id === p.id));
    out.splice(previous ? out.findIndex((s) => s.id === previous.id) + 1 : 0, 0, t);
  });
  return out;
}

export function mergeTask<T extends Partial<Task>>(theirs: T, mine: Partial<Task>, edit: TaskEdit): T {
  const out: Partial<Task> = { ...theirs };
  for (const field of TASK_FIELDS) {
    if (!edit.changed.includes(field)) continue;
    if (field === 'note') out.note = mergeNote(mine.note, theirs.note, edit.notes) || undefined;
    else if (field === 'subtasks') { const all = mergeSubtasks(mine.subtasks, theirs.subtasks, edit.subtasks); out.subtasks = all.length ? all : undefined; }
    else Object.assign(out, { [field]: mine[field] });
  }
  return out as T;
}
