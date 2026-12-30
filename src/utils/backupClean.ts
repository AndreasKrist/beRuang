import type {
  CanvasItem,
  CommonplaceEntry,
  Connection,
  DrawingStroke,
  Note,
  RestoreKind,
  SkippedItem,
  SkipReason,
  Space,
  Thought,
  ThoughtAttachment,
  ThoughtFollowUp,
  TodoItem,
  WorkspaceState,
} from '../types/workspace';
import { cleanRepeat, isTime } from './repeat.ts';

/*
 * A backup is a file: it can be old, edited by hand or cut short. Every item is checked on its
 * own. Small faults (an unknown colour, a bad link) are repaired; an item that can't be saved is
 * left out and listed, so it never stops the others.
 */

type Raw = Record<string, unknown>;

const ACCENTS = ['cobalt', 'vermilion', 'marigold', 'mint', 'orchid'] as const;
const MOTIFS = ['arch', 'circle', 'blocks', 'wave'] as const;
const TONES = ['paper', ...ACCENTS] as const;
const CARD_KINDS = [
  'sticky', 'image', 'swatch', 'note_ref', 'todo_list', 'link', 'font_pair',
  'ui_snippet', 'before_after', 'gradient', 'icon', 'motion', 'design',
] as const;
const QUOTE_KINDS = ['quote', 'thought', 'excerpt', 'reference'] as const;
const ENTITY_KINDS = ['canvas_item', 'thought', 'note', 'todo', 'commonplace', 'design'] as const;

const isRaw = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const maybeText = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const maybeNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const one = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;
const goodId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
const tags = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []);

/** The server refuses an item with a broken link; losing the link is better than losing the item. */
function link(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim() || v.length > 2048) return undefined;
  try {
    return /^https?:$/.test(new URL(v.trim()).protocol) ? v.trim() : undefined;
  } catch {
    return undefined;
  }
}

const picture = (v: unknown): string | undefined =>
  typeof v === 'string' && (v.startsWith('data:image/') || /^\/posters\/[a-z0-9-]+\.svg$/.test(v)) ? v : link(v);

const drop = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function readSpace(r: Raw): Space {
  return drop({
    id: r.id as string,
    name: text(r.name).trim() || 'Untitled space',
    accent: one(r.accent, ACCENTS, 'cobalt'),
    motif: one(r.motif, MOTIFS, 'arch'),
    isShared: r.isShared === true ? true : undefined,
    createdAt: num(r.createdAt, Date.now()),
  });
}

function readThought(r: Raw): Thought | null {
  if (r.body !== undefined && r.body !== null && typeof r.body !== 'string') return null;
  const attachments = Array.isArray(r.attachments)
    ? r.attachments.filter(isRaw).filter((a) => goodId(a.id)).map((a): ThoughtAttachment => drop({
        id: a.id as string,
        storageId: maybeText(a.storageId),
        imageUrl: picture(a.imageUrl),
        width: maybeNum(a.width),
        height: maybeNum(a.height),
        caption: maybeText(a.caption),
      }))
    : undefined;
  const followUps = Array.isArray(r.followUps)
    ? r.followUps.filter(isRaw).filter((f) => goodId(f.id) && typeof f.text === 'string').map((f): ThoughtFollowUp => ({
        id: f.id as string, text: f.text as string, createdAt: num(f.createdAt, Date.now()),
      }))
    : undefined;
  const updatedAt = num(r.updatedAt, num(r.createdAt, Date.now()));
  return drop<Thought>({
    id: r.id as string,
    spaceId: r.spaceId as string,
    title: text(r.title),
    body: text(r.body),
    passage: maybeText(r.passage),
    sourceTitle: maybeText(r.sourceTitle),
    sourceAuthor: maybeText(r.sourceAuthor),
    sourceUrl: link(r.sourceUrl),
    sourceThumbnailUrl: picture(r.sourceThumbnailUrl),
    sourceMeta: maybeText(r.sourceMeta),
    attachments,
    tags: tags(r.tags),
    pinned: r.pinned === true,
    followUps,
    needsThought: typeof r.needsThought === 'boolean' ? r.needsThought : undefined,
    lastSurfacedAt: maybeNum(r.lastSurfacedAt),
    legacyKind: r.legacyKind === 'note' || r.legacyKind === 'commonplace' ? r.legacyKind : undefined,
    addedByName: maybeText(r.addedByName),
    createdAt: num(r.createdAt, updatedAt),
    updatedAt,
  });
}

function readNote(r: Raw): Note | null {
  if (typeof r.title !== 'string' && typeof r.body !== 'string') return null;
  return {
    id: r.id as string,
    spaceId: r.spaceId as string,
    title: text(r.title),
    body: text(r.body),
    tags: tags(r.tags),
    pinned: r.pinned === true,
    updatedAt: num(r.updatedAt, Date.now()),
  };
}

function readTodo(r: Raw): TodoItem | null {
  if (typeof r.title !== 'string') return null;
  return drop({
    id: r.id as string,
    spaceId: r.spaceId as string,
    title: r.title,
    done: r.done === true,
    priority: one(r.priority, ['low', 'medium', 'high'] as const, 'medium'),
    dueDate: maybeText(r.dueDate),
    dueTime: isTime(r.dueTime) ? r.dueTime : undefined,
    repeat: cleanRepeat(r.repeat) ?? undefined,
    note: maybeText(r.note),
    subtasks: Array.isArray(r.subtasks) && r.subtasks.length
      ? (r.subtasks as Raw[]).filter((s) => s && goodId(s.id) && typeof s.title === 'string').map((s) => ({ id: s.id as string, title: s.title as string, done: s.done === true }))
      : undefined,
    linkedNoteId: goodId(r.linkedNoteId) ? r.linkedNoteId : undefined,
    createdAt: num(r.createdAt, Date.now()),
  });
}

function readCard(r: Raw): CanvasItem | null {
  if (!(CARD_KINDS as readonly unknown[]).includes(r.kind)) return null;
  return drop({
    id: r.id as string,
    spaceId: r.spaceId as string,
    kind: r.kind as CanvasItem['kind'],
    x: num(r.x, 0),
    y: num(r.y, 0),
    width: num(r.width, 260),
    height: num(r.height, 180),
    zIndex: num(r.zIndex, 1),
    tone: one(r.tone, TONES, 'paper'),
    title: text(r.title),
    content: text(r.content),
    imageUrl: picture(r.imageUrl),
    storageId: maybeText(r.storageId),
    originalSizeBytes: maybeNum(r.originalSizeBytes),
    fileName: maybeText(r.fileName),
    swatches: Array.isArray(r.swatches) ? tags(r.swatches) : undefined,
    refNoteId: goodId(r.refNoteId) ? r.refNoteId : undefined,
    linkUrl: link(r.linkUrl),
    tags: Array.isArray(r.tags) ? tags(r.tags) : undefined,
    sourceLabel: maybeText(r.sourceLabel),
    collection: maybeText(r.collection),
    boardOrder: maybeNum(r.boardOrder),
    metaJson: maybeText(r.metaJson),
    updatedAt: num(r.updatedAt, Date.now()),
  });
}

function readDrawing(r: Raw): DrawingStroke | null {
  const points = Array.isArray(r.points)
    ? r.points.filter((p): p is [number, number] =>
        Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    : [];
  if (!points.length || points.length > 2000) return null;
  return {
    id: r.id as string,
    spaceId: r.spaceId as string,
    tool: one(r.tool, ['pen', 'highlighter'] as const, 'pen'),
    color: typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : '#16161A',
    size: num(r.size, 4),
    points,
    createdAt: num(r.createdAt, Date.now()),
  };
}

function readQuote(r: Raw): CommonplaceEntry | null {
  if (typeof r.content !== 'string') return null;
  return drop({
    id: r.id as string,
    spaceId: r.spaceId as string,
    kind: one(r.kind, QUOTE_KINDS, 'quote'),
    content: r.content,
    reflection: maybeText(r.reflection),
    sourceTitle: text(r.sourceTitle),
    sourceAuthor: maybeText(r.sourceAuthor),
    sourceUrl: link(r.sourceUrl),
    sourceMeta: maybeText(r.sourceMeta),
    tags: tags(r.tags),
    tone: one(r.tone, TONES, 'paper'),
    linkedNoteId: goodId(r.linkedNoteId) ? r.linkedNoteId : undefined,
    createdAt: num(r.createdAt, Date.now()),
  });
}

function readConnection(r: Raw): Connection | null {
  const kinds: readonly unknown[] = ENTITY_KINDS;
  if (!goodId(r.fromId) || !goodId(r.toId) || r.fromId === r.toId) return null;
  if (!kinds.includes(r.fromType) || !kinds.includes(r.toType)) return null;
  return drop({
    id: r.id as string,
    spaceId: r.spaceId as string,
    fromId: r.fromId,
    fromType: r.fromType as Connection['fromType'],
    toId: r.toId,
    toType: r.toType as Connection['toType'],
    label: maybeText(r.label),
    createdAt: num(r.createdAt, Date.now()),
  });
}

const labelOf = (r: unknown): string => {
  if (!isRaw(r)) return '';
  const found = [r.title, r.name, r.body, r.content, r.id].find((v) => typeof v === 'string' && v.trim());
  return typeof found === 'string' ? found.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
};

export const skip = (kind: RestoreKind, item: unknown, reason: SkipReason): SkippedItem => ({ kind, label: labelOf(item), reason });

/** Reads the lists of a backup item by item. `skipped` says what was left out and why. */
export function cleanLists(data: Partial<Record<keyof WorkspaceState, unknown>>): { state: Required<WorkspaceState>; skipped: SkippedItem[] } {
  const skipped: SkippedItem[] = [];
  const read = <T extends { id: string }>(raw: unknown, kind: RestoreKind, make: (r: Raw) => T | null): T[] => {
    const out = new Map<string, T>();
    for (const row of Array.isArray(raw) ? raw : []) {
      const item = isRaw(row) && goodId(row.id) && (kind === 'space' || goodId(row.spaceId)) ? make(row) : null;
      if (!item) skipped.push(skip(kind, row, 'broken'));
      else if (!out.has(item.id)) out.set(item.id, item);
    }
    return [...out.values()];
  };
  const state = {
    spaces: read(data.spaces, 'space', readSpace),
    thoughts: read(data.thoughts, 'thought', readThought),
    notes: read(data.notes, 'note', readNote),
    todos: read(data.todos, 'task', readTodo),
    canvasItems: read(data.canvasItems, 'card', readCard),
    drawings: read(data.drawings, 'drawing', readDrawing),
    commonplace: read(data.commonplace, 'quote', readQuote),
    connections: read(data.connections, 'link', readConnection),
  };
  return { state, skipped };
}

/**
 * Leaves out what has nowhere to go: items of a space that is neither in the backup nor in the
 * account, cards of a missing thought, and spaces a friend shares (those live in the friend's account).
 */
export function fitToWorkspace(
  backup: Required<WorkspaceState>,
  current: Pick<WorkspaceState, 'spaces' | 'thoughts'>
): { state: Required<WorkspaceState>; skipped: SkippedItem[] } {
  const skipped: SkippedItem[] = [];
  const friends = new Set(current.spaces.filter((s) => s.isShared).map((s) => s.id));
  const spaces = backup.spaces.filter((s) => {
    if (!friends.has(s.id)) return true;
    skipped.push(skip('space', s, 'shared'));
    return false;
  });
  const homes = new Set([...current.spaces.filter((s) => !s.isShared), ...spaces].map((s) => s.id));
  const keep = <T extends { spaceId: string }>(rows: T[], kind: RestoreKind): T[] => rows.filter((row) => {
    if (homes.has(row.spaceId)) return true;
    // The shared space itself is already listed, so its items aren't listed one by one.
    if (!friends.has(row.spaceId)) skipped.push(skip(kind, row, 'no-space'));
    return false;
  });
  const thoughts = keep(backup.thoughts, 'thought');
  const known = new Set([...(current.thoughts ?? []), ...thoughts].map((t) => t.id));
  return {
    state: {
      spaces,
      thoughts,
      notes: keep(backup.notes, 'note'),
      todos: keep(backup.todos, 'task'),
      canvasItems: keep(backup.canvasItems, 'card').filter((c) => {
        if (c.kind !== 'note_ref' || (c.refNoteId && known.has(c.refNoteId))) return true;
        skipped.push(skip('card', c, 'no-thought'));
        return false;
      }),
      drawings: keep(backup.drawings, 'drawing'),
      commonplace: keep(backup.commonplace, 'quote'),
      connections: keep(backup.connections, 'link'),
    },
    skipped,
  };
}
