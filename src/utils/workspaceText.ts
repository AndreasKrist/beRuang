import type { CanvasItem, CommonplaceEntry, EntityKind, WorkspaceState } from '../types/workspace';
import { notePreview } from './noteBlocks.ts';
import { mergeLegacyToThoughts, normalizeSearchTokens, thoughtHeadline } from './thoughtsMigration.ts';
import { stripWikiBrackets } from './wikiLinks.ts';

const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
};

export const quoteLabel = (entry: CommonplaceEntry) =>
  entry.sourceTitle || shorten(entry.content, 60) || 'Quote';

export const cardLabel = (card: CanvasItem, photoFallback = 'Photo', untitledFallback = 'Untitled card') =>
  card.title || shorten(captionOf(card), 60) || (card.kind === 'image' ? photoFallback : untitledFallback);

// Earlier versions wrote file details into the caption. Never show those.
const AUTO_CAPTION = /^(Compressed WebP \(\d+ KB\)|External image link \(0 KB stored\)|Saved image URL)$/;
export const captionOf = (card: CanvasItem) => (AUTO_CAPTION.test(card.content) ? '' : card.content);

export interface Found {
  id: string;
  kind: EntityKind;
  cardKind?: CanvasItem['kind'];
  spaceId: string;
  title: string;
  detail: string;
  time: number;
  done?: boolean;
}

const CARD_KIND_KEYWORDS: Record<CanvasItem['kind'], string> = {
  sticky: 'sticky note card',
  image: 'photo image picture board',
  swatch: 'color palette swatch board',
  note_ref: 'thought note',
  todo_list: 'tasks checklist todo',
  link: 'link url bookmark board',
  font_pair: 'design font pair typography type library board',
  design: 'design live card frame poster',
  ui_snippet: 'design ui snippet interface screenshot library board',
  before_after: 'design before after compare redesign library board',
  gradient: 'design gradient color css library board',
  icon: 'design icon symbol library board',
  motion: 'design motion gif animation library board',
};

function metaSearchText(metaJson?: string): string {
  if (!metaJson) return '';
  try {
    const parsed = JSON.parse(metaJson) as Record<string, unknown>;
    return Object.values(parsed)
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .filter((v): v is string => typeof v === 'string')
      .join(' ');
  } catch {
    return '';
  }
}

function everything(state: WorkspaceState): (Found & { text: string })[] {
  const hasThoughts = Array.isArray(state.thoughts) && state.thoughts.length > 0;
  const thoughtEntries: (Found & { text: string })[] = hasThoughts
    ? state.thoughts!.map((th) => {
        const body = stripWikiBrackets(notePreview(th.body || '').text);
        const source = [th.sourceTitle, th.sourceAuthor].filter(Boolean).join(', ');
        const detail = th.title?.trim()
          ? body || th.passage || source
          : source || th.passage || '';
        return {
          id: th.id,
          kind: 'thought' as const,
          spaceId: th.spaceId,
          time: th.updatedAt,
          title: thoughtHeadline(th),
          detail,
          text: `${th.title ?? ''} ${body} ${th.passage ?? ''} ${th.sourceTitle ?? ''} ${th.sourceAuthor ?? ''} ${th.sourceUrl ?? ''} ${th.tags.join(' ')} ${(th.followUps ?? []).map((f) => f.text).join(' ')}`,
        };
      })
    : [
        ...state.notes.map((n) => {
          const body = notePreview(n.body).text;
          return {
            id: n.id, kind: 'note' as const, spaceId: n.spaceId, time: n.updatedAt,
            title: n.title || shorten(body, 60) || 'Untitled note', detail: body,
            text: `${body} ${n.tags.join(' ')}`,
          };
        }),
        ...state.commonplace.map((c) => ({
          id: c.id, kind: 'commonplace' as const, spaceId: c.spaceId, time: c.createdAt,
          title: shorten(c.content, 90), detail: [c.sourceTitle, c.sourceAuthor].filter(Boolean).join(', '),
          text: `${c.content} ${c.reflection ?? ''} ${c.sourceTitle} ${c.sourceAuthor ?? ''} ${c.tags.join(' ')}`,
        })),
      ];

  return [
    ...thoughtEntries,
    ...state.todos.map((t) => ({
      id: t.id, kind: 'todo' as const, spaceId: t.spaceId, time: t.createdAt,
      title: t.title, detail: '', done: t.done, text: '',
    })),
    // Note and task cards only mirror items that are already listed.
    ...state.canvasItems.filter((c) => c.kind !== 'note_ref' && c.kind !== 'todo_list').map((c) => ({
      id: c.id, kind: 'canvas_item' as const, cardKind: c.kind, spaceId: c.spaceId, time: c.updatedAt,
      title: stripWikiBrackets(cardLabel(c)),
      detail: stripWikiBrackets(
        (c.title ? captionOf(c) : '') || c.collection || c.sourceLabel || ''
      ),
      text: `${captionOf(c)} ${c.collection ?? ''} ${c.linkUrl ?? ''} ${c.sourceLabel ?? ''} ${CARD_KIND_KEYWORDS[c.kind] ?? ''} ${metaSearchText(c.metaJson)} ${(c.tags ?? []).join(' ')}`,
    })),
  ];
}

/** Every word must appear somewhere (#groceries and groceries both match). Title matches come first, then newest. */
export function searchWorkspace(state: WorkspaceState, query: string, limit = 30): Found[] {
  const words = normalizeSearchTokens(query);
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

/** Reads a backup file (including older backups without `thoughts`), or explains why it can't be used. */
export function parseBackup(text: string): WorkspaceState {
  let data: Partial<WorkspaceState> | null = null;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (!data || !Array.isArray(data.spaces) || !data.spaces.length) {
    throw new Error('That isn’t a beRuang backup. Choose the .json file you saved with Back up.');
  }
  const list = <T,>(value: T[] | undefined) => (Array.isArray(value) ? value : []);
  const notes = list(data.notes);
  const commonplace = list(data.commonplace);
  const connections = list(data.connections);
  const rawThoughts = Array.isArray(data.thoughts) ? data.thoughts : [];
  const merged = mergeLegacyToThoughts(notes, commonplace, rawThoughts, connections);
  return {
    spaces: data.spaces,
    thoughts: merged.thoughts,
    notes,
    todos: list(data.todos),
    canvasItems: list(data.canvasItems),
    drawings: list(data.drawings),
    commonplace,
    connections: [...connections, ...merged.newConnections],
  };
}
