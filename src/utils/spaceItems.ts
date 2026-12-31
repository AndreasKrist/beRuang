import type { CanvasItem, Thought, TodoItem, WorkspaceState } from '../types/workspace';

/*
 * What a space holds. The lists and the number in the sidebar both read from here,
 * so they can't disagree.
 */

export const spaceThoughts = (state: WorkspaceState, spaceId: string): Thought[] =>
  (state.thoughts ?? []).filter((t) => t.spaceId === spaceId);

export const spaceCards = (state: WorkspaceState, spaceId: string): CanvasItem[] =>
  state.canvasItems.filter((c) => c.spaceId === spaceId);

export const spaceTasks = (state: WorkspaceState, spaceId: string): TodoItem[] =>
  state.todos.filter((t) => t.spaceId === spaceId);

/** Sub-tasks without words were saved by an older version. They are left out when read, and gone with the next change. */
export function withoutEmptySteps(todos: TodoItem[]): TodoItem[] {
  const empty = (t: TodoItem) => t.subtasks?.some((s) => !s.title.trim());
  if (!todos.some(empty)) return todos;
  return todos.map((t) => {
    if (!empty(t)) return t;
    const kept = t.subtasks!.filter((s) => s.title.trim());
    return { ...t, subtasks: kept.length ? kept : undefined };
  });
}

/** Thoughts, open tasks and cards. A card that only mirrors a thought is not a second item. */
export function countSpaceItems(state: WorkspaceState, spaceId: string): number {
  return (
    spaceThoughts(state, spaceId).length +
    spaceCards(state, spaceId).filter((c) => c.kind !== 'note_ref').length +
    spaceTasks(state, spaceId).filter((t) => !t.done).length
  );
}
