import type { WorkspaceState } from '../types/workspace';

/** Takes items out of a workspace with everything that only makes sense next to them: links, and the canvas cards that show a deleted thought. */
export function removeItems<T extends WorkspaceState>(state: T, ids: Iterable<string>): T {
  const gone = new Set(ids);
  if (!gone.size) return state;
  for (const card of state.canvasItems) {
    if (card.kind === 'note_ref' && card.refNoteId && gone.has(card.refNoteId)) gone.add(card.id);
  }
  const keep = (item: { id: string }) => !gone.has(item.id);
  return {
    ...state,
    ...(state.thoughts ? { thoughts: state.thoughts.filter(keep) } : {}),
    notes: state.notes.filter(keep),
    todos: state.todos.filter(keep),
    canvasItems: state.canvasItems.filter(keep),
    drawings: state.drawings.filter(keep),
    commonplace: state.commonplace.filter(keep),
    connections: state.connections.filter((c) => keep(c) && !gone.has(c.fromId) && !gone.has(c.toId)),
  };
}

export function removeSpaces<T extends WorkspaceState>(state: T, ids: Iterable<string>): T {
  const gone = new Set(ids);
  if (!gone.size) return state;
  const keep = (item: { spaceId: string }) => !gone.has(item.spaceId);
  return {
    ...state,
    spaces: state.spaces.filter((s) => !gone.has(s.id)),
    ...(state.thoughts ? { thoughts: state.thoughts.filter(keep) } : {}),
    notes: state.notes.filter(keep),
    todos: state.todos.filter(keep),
    canvasItems: state.canvasItems.filter(keep),
    drawings: state.drawings.filter(keep),
    commonplace: state.commonplace.filter(keep),
    connections: state.connections.filter(keep),
  };
}
