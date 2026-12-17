import type { WorkspaceState } from '../src/types/workspace';

/** What a brand-new account opens to. Every item teaches one thing by being used. */
export function starterContent(now: number): WorkspaceState {
  const spaceId = 'space-start';
  return {
    spaces: [
      { id: spaceId, name: 'Start here', accent: 'marigold', motif: 'arch', createdAt: now - 2000 },
      { id: 'space-mine', name: 'My space', accent: 'cobalt', motif: 'blocks', createdAt: now - 1000 },
    ],
    notes: [
      {
        id: 'note-shopping',
        spaceId,
        title: 'Example: weekend shopping',
        body: 'Tick a box when it’s in the basket. Press Enter in the list to add an item.\n[ ] Rice\n[ ] Eggs\n[x] Coffee',
        tags: ['example'],
        pinned: false,
        updatedAt: now - 5000,
      },
    ],
    todos: [
      {
        id: 'todo-own', spaceId, title: 'Add a task of your own',
        done: false, priority: 'medium', createdAt: now - 3000,
      },
      {
        id: 'todo-tick', spaceId, title: 'Tick this box',
        done: false, priority: 'medium', createdAt: now - 2000,
      },
    ],
    canvasItems: [
      {
        id: 'ci-welcome', spaceId, kind: 'sticky', x: 40, y: 72, width: 300, height: 200, zIndex: 1,
        tone: 'marigold', title: 'Welcome to beRuang',
        content: 'This is your canvas. Put anything here and drag it where you like. Double-click empty paper to add a card.',
        updatedAt: now - 5000,
      },
      {
        id: 'ci-todos', spaceId, kind: 'todo_list', x: 400, y: 72, width: 310, height: 220, zIndex: 2,
        tone: 'mint', title: 'Things to try', content: '', updatedAt: now - 4000,
      },
      {
        id: 'ci-note', spaceId, kind: 'note_ref', x: 40, y: 340, width: 300, height: 200, zIndex: 3,
        tone: 'cobalt', title: 'Example: weekend shopping', content: '',
        refNoteId: 'note-shopping', updatedAt: now - 3000,
      },
      {
        id: 'ci-delete', spaceId, kind: 'sticky', x: 400, y: 360, width: 310, height: 180, zIndex: 4,
        tone: 'paper', title: 'Done looking around?',
        content: 'Delete these examples whenever you like, or open “My space” to start fresh.',
        updatedAt: now - 2000,
      },
    ],
    drawings: [],
    commonplace: [
      {
        id: 'cp-1', spaceId, kind: 'quote', content: 'Less, but better.', sourceTitle: '',
        sourceAuthor: 'Dieter Rams', tags: ['example'], tone: 'marigold', createdAt: now - 1000,
      },
    ],
    connections: [],
  };
}
