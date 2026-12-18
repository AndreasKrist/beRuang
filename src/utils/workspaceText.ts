import type { CanvasItem, CommonplaceEntry, EntityKind, WorkspaceState } from '../types/workspace';
import { notePreview } from './noteBlocks.ts';

const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
};

export const quoteLabel = (entry: CommonplaceEntry) =>
  entry.sourceTitle || shorten(entry.content, 60) || 'Quote';

export const cardLabel = (card: CanvasItem) =>
  card.title || shorten(captionOf(card), 60) || (card.kind === 'image' ? 'Photo' : 'Untitled card');

// Earlier versions wrote file details into the caption. Never show those.
const AUTO_CAPTION = /^(Compressed WebP \(\d+ KB\)|External image link \(0 KB stored\)|Saved image URL)$/;
export const captionOf = (card: CanvasItem) => (AUTO_CAPTION.test(card.content) ? '' : card.content);

export interface Found {
  id: string;
  kind: EntityKind;
  spaceId: string;
  title: string;
  detail: string;
  time: number;
  done?: boolean;
}

function everything(state: WorkspaceState): (Found & { text: string })[] {
  return [
    ...state.notes.map((n) => {
      const body = notePreview(n.body).text;
      return {
        id: n.id, kind: 'note' as const, spaceId: n.spaceId, time: n.updatedAt,
        title: n.title || shorten(body, 60) || 'Untitled note', detail: body,
        text: `${body} ${n.tags.join(' ')}`,
      };
    }),
    ...state.todos.map((t) => ({
      id: t.id, kind: 'todo' as const, spaceId: t.spaceId, time: t.createdAt,
      title: t.title, detail: '', done: t.done, text: '',
    })),
    ...state.commonplace.map((c) => ({
      id: c.id, kind: 'commonplace' as const, spaceId: c.spaceId, time: c.createdAt,
      title: shorten(c.content, 90), detail: [c.sourceTitle, c.sourceAuthor].filter(Boolean).join(', '),
      text: `${c.content} ${c.reflection ?? ''} ${c.sourceTitle} ${c.sourceAuthor ?? ''} ${c.tags.join(' ')}`,
    })),
    // Note and task cards only mirror items that are already listed.
    ...state.canvasItems.filter((c) => c.kind !== 'note_ref' && c.kind !== 'todo_list').map((c) => ({
      id: c.id, kind: 'canvas_item' as const, spaceId: c.spaceId, time: c.updatedAt,
      title: cardLabel(c), detail: c.title ? captionOf(c) : '',
      text: `${captionOf(c)} ${c.linkUrl ?? ''} ${c.sourceLabel ?? ''} ${(c.tags ?? []).join(' ')}`,
    })),
  ];
}

/** Every word must appear somewhere. Title matches come first, then newest. */
export function searchWorkspace(state: WorkspaceState, query: string, limit = 30): Found[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const score = (title: string) => words.filter((w) => title.toLowerCase().includes(w)).length;
  return everything(state)
    .filter((item) => {
      const hay = `${item.title} ${item.text}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => score(b.title) - score(a.title) || b.time - a.time)
    .slice(0, limit)
    .map(({ text: _text, ...found }) => ({ ...found, detail: shorten(found.detail, 110) }));
}

/** Reads a backup file, or explains why it can't be used. */
export function parseBackup(text: string): WorkspaceState {
  let data: Partial<WorkspaceState> | null = null;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (!data || !Array.isArray(data.spaces) || !data.spaces.length) {
    throw new Error('That isn’t a beRuang backup. Choose the .json file you saved with Back up.');
  }
  const list = <T,>(value: T[] | undefined) => (Array.isArray(value) ? value : []);
  return {
    spaces: data.spaces,
    notes: list(data.notes),
    todos: list(data.todos),
    canvasItems: list(data.canvasItems),
    drawings: list(data.drawings),
    commonplace: list(data.commonplace),
    connections: list(data.connections),
  };
}
