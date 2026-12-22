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

/** Thoughts, open tasks and cards. A card that only mirrors a thought is not a second item. */
export function countSpaceItems(state: WorkspaceState, spaceId: string): number {
  return (
    spaceThoughts(state, spaceId).length +
    spaceCards(state, spaceId).filter((c) => c.kind !== 'note_ref').length +
    spaceTasks(state, spaceId).filter((t) => !t.done).length
  );
}
