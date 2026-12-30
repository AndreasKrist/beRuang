import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';

/* What the app gets of each row. A row that can't be read is left out and counted, so one bad row never hides the rest. */

export interface Skipped { count: number }

function each<T, R>(rows: T[], skipped: Skipped, make: (row: T) => R): R[] {
  const out: R[] = [];
  for (const row of rows) {
    try {
      out.push(make(row));
    } catch {
      skipped.count++;
    }
  }
  return out;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const list = (value: string[] | undefined): string[] => (Array.isArray(value) ? value : []);
const known = (row: { clientId: string; spaceId: string }): boolean => typeof row.clientId === 'string' && typeof row.spaceId === 'string';

/** Only for the owner: guests of a space don't have to know which program someone uses. */
const madeByClaude = (row: Pick<Doc<'todos'>, 'ownerId' | 'byClaude'>, userId: string) => (row.ownerId === userId && row.byClaude ? { name: row.byClaude.name, at: row.byClaude.at } : undefined);

/** The address of a stored picture. An item stays readable when one can't be found. */
async function pictureUrl(ctx: QueryCtx, storageId: Doc<'canvasItems'>['storageId'], fallback?: string): Promise<string | undefined> {
  if (!storageId) return fallback;
  return (await ctx.storage.getUrl(storageId).catch(() => null)) ?? fallback;
}

export const spaceRows = (rows: Doc<'spaces'>[], shared: Set<string>, skipped: Skipped) => each(rows, skipped, (s) => ({
  id: s.clientId,
  name: s.name || 'Untitled space',
  accent: s.accent || 'cobalt',
  motif: s.motif || 'arch',
  isShared: shared.has(s.clientId),
  createdAt: s.createdAt || 0,
}));

export async function thoughtRows(ctx: QueryCtx, rows: Doc<'thoughts'>[], shared: Set<string>, skipped: Skipped, userId: string) {
  const readable = rows.filter(known);
  skipped.count += rows.length - readable.length;
  return Promise.all(readable.map(async (th) => ({
    id: th.clientId,
    spaceId: th.spaceId,
    title: text(th.title),
    body: text(th.body),
    passage: th.passage,
    sourceTitle: th.sourceTitle,
    sourceAuthor: th.sourceAuthor,
    sourceUrl: th.sourceUrl,
    sourceThumbnailUrl: th.sourceThumbnailUrl,
    sourceMeta: th.sourceMeta,
    attachments: th.attachments && await Promise.all(th.attachments.map(async (att) => ({
      id: att.id,
      storageId: att.storageId,
      imageUrl: await pictureUrl(ctx, att.storageId, att.imageUrl),
      width: att.width,
      height: att.height,
      caption: att.caption,
    }))),
    tags: list(th.tags),
    pinned: Boolean(th.pinned),
    followUps: Array.isArray(th.followUps) ? th.followUps : undefined,
    needsThought: th.needsThought,
    lastSurfacedAt: th.lastSurfacedAt,
    legacyKind: th.legacyKind,
    addedByName: th.addedByName,
    isFromSharedSpace: shared.has(th.spaceId),
    byClaude: madeByClaude(th, userId),
    promptFor: th.promptFor,
    createdAt: th.createdAt || 0,
    updatedAt: th.updatedAt || 0,
  })));
}

export const noteRows = (rows: Doc<'notes'>[], skipped: Skipped) => each(rows, skipped, (n) => ({
  id: n.clientId,
  spaceId: n.spaceId,
  title: text(n.title),
  body: text(n.body),
  tags: list(n.tags),
  pinned: Boolean(n.pinned),
  updatedAt: n.updatedAt || 0,
}));

export const todoRows = (rows: Doc<'todos'>[], skipped: Skipped, userId: string) => each(rows, skipped, (t) => ({
  id: t.clientId,
  spaceId: t.spaceId,
  title: text(t.title),
  done: Boolean(t.done),
  priority: t.priority || 'medium',
  dueDate: t.dueDate,
  dueTime: t.dueTime,
  repeat: t.repeat,
  note: t.note,
  subtasks: t.subtasks,
  // Notes from Claude are only for the owner of the task.
  claudeNotes: t.ownerId === userId ? t.claudeNotes : undefined,
  byClaude: madeByClaude(t, userId),
  source: t.source,
  linkedNoteId: t.linkedNoteId,
  createdAt: t.createdAt || 0,
}));

export async function cardRows(ctx: QueryCtx, rows: Doc<'canvasItems'>[], skipped: Skipped, userId: string) {
  const readable = rows.filter(known);
  skipped.count += rows.length - readable.length;
  const number = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);
  return Promise.all(readable.map(async (item) => ({
    id: item.clientId,
    spaceId: item.spaceId,
    kind: item.kind,
    x: number(item.x, 0),
    y: number(item.y, 0),
    width: number(item.width, 260),
    height: number(item.height, 180),
    zIndex: number(item.zIndex, 1),
    tone: item.tone || 'paper',
    title: text(item.title),
    content: text(item.content),
    imageUrl: await pictureUrl(ctx, item.storageId, item.imageUrl),
    storageId: item.storageId,
    swatches: item.swatches,
    refNoteId: item.refNoteId,
    linkUrl: item.linkUrl,
    tags: list(item.tags),
    sourceLabel: item.sourceLabel,
    collection: item.collection,
    metaJson: item.metaJson,
    boardOrder: item.boardOrder,
    byClaude: madeByClaude(item, userId),
    updatedAt: number(item.updatedAt, 0),
  })));
}

export const drawingRows = (rows: Doc<'drawings'>[], skipped: Skipped) => each(rows, skipped, (d) => {
  let points: [number, number][] = [];
  try {
    const parsed: unknown = JSON.parse(d.pointsJson);
    if (Array.isArray(parsed)) points = parsed as [number, number][];
  } catch {
    // A stroke without readable points is an empty one.
  }
  return {
    id: d.clientId,
    spaceId: d.spaceId,
    tool: d.tool || 'pen',
    color: d.color || '#16161A',
    size: Number.isFinite(d.size) ? d.size : 4,
    points,
    createdAt: d.createdAt || 0,
  };
});

export const quoteRows = (rows: Doc<'commonplace'>[], skipped: Skipped) => each(rows, skipped, (c) => ({
  id: c.clientId,
  spaceId: c.spaceId,
  kind: c.kind || 'quote',
  content: text(c.content),
  reflection: c.reflection,
  sourceTitle: text(c.sourceTitle),
  sourceAuthor: c.sourceAuthor,
  sourceUrl: c.sourceUrl,
  sourceMeta: c.sourceMeta,
  tags: list(c.tags),
  tone: c.tone || 'paper',
  linkedNoteId: c.linkedNoteId,
  createdAt: c.createdAt || 0,
}));

export const connectionRows = (rows: Doc<'connections'>[], skipped: Skipped) => each(rows, skipped, (c) => ({
  id: c.clientId,
  spaceId: c.spaceId,
  fromId: c.fromId,
  fromType: c.fromType,
  toId: c.toId,
  toType: c.toType,
  label: c.label,
  createdAt: c.createdAt || 0,
}));
