import { ConvexError, v, type ObjectType, type PropertyValidators } from 'convex/values';
import { parseDesignTarget } from '../src/design/model/workspaceLinks';
import { plainTitle } from '../src/utils/plainTitle';
import { dayPlus, isDay } from '../src/utils/repeat';
import { clockIn } from '../src/utils/zones';
import type { Doc, Id } from './_generated/dataModel';
import { internalQuery, type QueryCtx } from './_generated/server';
import { contextOf } from './claudeContext';
import { planForClaude } from './dayPlans';
import { requireMcpUser, zoneOf, type McpUser } from './mcpAuth';
import { READ } from './oauthRules';
import { livingNotes } from './taskNotes';

/*
 * What Claude can read (docs/claude-connector.md). Each question checks the token again, only looks under the id of its
 * owner, and reads in short stretches: lists carry the start of a text, and one item is asked for by its own id.
 */

const EXCERPT = 200;
/** Lists stop here even when they aren't full, and say where to go on. */
const READ_CHARS = 90_000;
const READ_ROWS = 300;
const STEP = 10;

/** One question from Claude: who asks is looked up first, and a missing item is an answer, not an error. */
const reads = <A extends PropertyValidators, R>(args: A, handler: (ctx: QueryCtx, who: McpUser, args: ObjectType<A>) => Promise<R>) =>
  internalQuery({
    args: { tokenHash: v.string(), args: v.object(args) },
    handler: async (ctx, all): Promise<R> => handler(ctx, await requireMcpUser(ctx, all.tokenHash as string, READ), all.args as ObjectType<A>),
  });

const gone = (what: string) => ({ missing: `There is no ${what} with this id. Use an id from one of the lists or from search.` });

/* Pieces of text */

export function cut(text: string | undefined, most: number): string | undefined {
  const clean = text?.trim();
  if (!clean) return undefined;
  return clean.length > most ? `${clean.slice(0, most - 1).trimEnd()}…` : clean;
}
const excerpt = (...texts: (string | undefined)[]) => cut(texts.map((t) => t?.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · '), EXCERPT);

/** Halves the longest texts until an answer fits, so that nothing Claude gets is ever too long to read. */
export function fit<T>(answer: T, most: number): T {
  const copy = structuredClone(answer);
  for (let i = 0; i < 400 && JSON.stringify(copy).length > most; i++) {
    let best: { at: Record<string, unknown>; key: string; size: number } | null = null;
    const look = (at: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(at)) {
        if (typeof value === 'string' && value.length > (best?.size ?? 60)) best = { at, key, size: value.length };
        else if (value && typeof value === 'object') look(value as Record<string, unknown>);
      }
    };
    look(copy as Record<string, unknown>);
    const longest = best as { at: Record<string, unknown>; key: string; size: number } | null;
    if (!longest) break;
    longest.at[longest.key] = `${(longest.at[longest.key] as string).slice(0, Math.floor(longest.size / 2))}… (cut)`;
  }
  return copy;
}

const iso = (at: number) => new Date(at).toISOString();
const nameOfThought = (t: Doc<'thoughts'>): string =>
  plainTitle(t.title) || cut(plainTitle(t.body.trim().split('\n')[0]), 90) || cut(plainTitle(t.passage), 90) || t.sourceTitle || 'Untitled thought';

/* Links */

interface Link { url: string; title?: string; author?: string; description?: string; from?: string; video_note?: string }
/** Said with every link to a place full of videos, so that Claude doesn't act as if it had seen one. */
const VIDEO_NOTE = 'The video itself can’t be watched. What there is: the title, author and caption saved here, as far as they were found.';
const VIDEO_HOSTS = ['instagram.com', 'tiktok.com', 'youtube.com', 'youtu.be'];
function videoNote(url: string | undefined): string | undefined {
  try {
    const host = new URL(url ?? '').hostname;
    return VIDEO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) ? VIDEO_NOTE : undefined;
  } catch {
    return undefined;
  }
}
const URLS = /https?:\/\/[^\s<>"'`)\]]+/g;
const urlsIn = (text: string | undefined): string[] => [...new Set((text ?? '').match(URLS) ?? [])].map((u) => u.replace(/[.,;:!?]+$/, ''));

function metaOf(card: Doc<'canvasItems'>): string | undefined {
  if (!card.metaJson) return undefined;
  try {
    const meta = JSON.parse(card.metaJson) as Record<string, unknown>;
    const words = card.kind === 'link' ? [meta.description] : Object.entries(meta).filter(([k, x]) => typeof x === 'string' && !/url|svg|css/i.test(k)).map(([, x]) => x);
    return cut(words.filter((x): x is string => typeof x === 'string').join(' · '), 1000);
  } catch {
    return undefined;
  }
}

/** What was saved about a link when it was added: Claude usually can't open a post or a video itself. */
const linkOfThought = (t: Doc<'thoughts'>): Link | undefined =>
  t.sourceUrl ? { url: t.sourceUrl, title: t.sourceTitle, author: t.sourceAuthor, description: cut(t.sourceMeta, 1000), video_note: videoNote(t.sourceUrl) } : undefined;
const linkOfCard = (c: Doc<'canvasItems'>): Link | undefined =>
  c.linkUrl ? { url: c.linkUrl, title: c.title || undefined, author: c.sourceLabel, description: metaOf(c), video_note: videoNote(c.linkUrl) } : undefined;

/* Files */

interface FileInfo { id: string; name: string; type: string; bytes: number; caption?: string }
async function fileInfo(ctx: QueryCtx, ownerId: string, storageId: Id<'_storage'>, caption?: string): Promise<FileInfo | null> {
  const file = await ctx.db.query('userFiles').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).first();
  // A photo someone else put in a shared space stays theirs.
  if (!file || file.ownerId !== ownerId) return null;
  return { id: String(storageId), name: file.fileName ?? 'image', type: file.contentType, bytes: file.sizeBytes, caption: caption || undefined };
}
const filesOfThought = async (ctx: QueryCtx, t: Doc<'thoughts'>): Promise<FileInfo[]> =>
  (await Promise.all((t.attachments ?? []).slice(0, 12).map((a) => (a.storageId ? fileInfo(ctx, t.ownerId, a.storageId, a.caption) : null)))).filter((f) => f !== null);

/* Going through a list a little at a time */

type Place = [value: string | number | null, at: number];
interface Stretch<D> { read: (after: Place | null, n: number) => Promise<D[]>; placeOf: (doc: D) => Place }

const pack = (part: number, place: Place | null): string => btoa(JSON.stringify([part, ...(place ?? [])])).replace(/=+$/, '');
function unpack(cursor: string | undefined, parts: number): { part: number; place: Place | null } {
  if (!cursor) return { part: 0, place: null };
  try {
    const [part, value, at] = JSON.parse(atob(cursor)) as [number, Place[0]?, number?];
    if (Number.isInteger(part) && part >= 0 && part < parts) {
      if (value === undefined) return { part, place: null };
      if ((value === null || typeof value === 'string' || typeof value === 'number') && typeof at === 'number') return { part, place: [value, at] };
    }
  } catch { /* answered below */ }
  throw new ConvexError('BAD_CURSOR');
}

/**
 * Reads one stretch after the other until there are enough rows that fit, or enough was read. What the indexes can't
 * choose (`keep`) is chosen here, so a page can be short and still have a next one.
 */
async function pageOf<D>(stretches: Stretch<D>[], cursor: string | undefined, limit: number, keep?: (doc: D) => boolean, step = STEP): Promise<{ docs: D[]; next?: string }> {
  let { part, place } = unpack(cursor, stretches.length);
  const docs: D[] = [];
  let rows = 0;
  let chars = 0;
  for (; part < stretches.length; part++, place = null) {
    for (;;) {
      // Without anything to choose here, not one row more than needed.
      const n = keep ? step : Math.min(step, limit + 1 - docs.length);
      const batch = await stretches[part].read(place, n);
      for (const doc of batch) {
        if (!keep || keep(doc)) {
          // One more than asked for: there is a next page, and it starts here.
          if (docs.length === limit) return { docs, next: pack(part, place) };
          docs.push(doc);
        }
        place = stretches[part].placeOf(doc);
        chars += JSON.stringify(doc).length;
      }
      rows += batch.length;
      if (batch.length < n) break;
      if (rows >= READ_ROWS || chars >= READ_CHARS) return { docs, next: pack(part, place) };
    }
  }
  return { docs };
}

/* Tasks */

type Todo = Doc<'todos'>;
type DueRange = { from: string; to: string } | 'none';
/** After every day that can be written. */
const LAST_DAY = '~';

function tasksIn(ctx: QueryCtx, ownerId: string, spaceId: string | undefined, done: boolean, due: DueRange): Stretch<Todo> {
  const order = done ? 'desc' as const : 'asc' as const;
  /** Tasks of exactly this day (or without one), from a moment on. */
  const ofDay = (day: string | undefined, at: number | null, n: number, dir: 'asc' | 'desc') => {
    const [low, high] = at === null ? [-Infinity, Infinity] : dir === 'asc' ? [at, Infinity] : [-Infinity, at];
    return (spaceId
      ? ctx.db.query('todos').withIndex('by_owner_space_done_due', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId).eq('done', done).eq('dueDate', day).gt('_creationTime', low).lt('_creationTime', high))
      : ctx.db.query('todos').withIndex('by_owner_done_due', (q) => q.eq('ownerId', ownerId).eq('done', done).eq('dueDate', day).gt('_creationTime', low).lt('_creationTime', high))
    ).order(dir).take(n);
  };
  const between = (from: string, to: string, n: number) => (spaceId
    ? ctx.db.query('todos').withIndex('by_owner_space_done_due', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId).eq('done', done).gt('dueDate', from).lt('dueDate', to))
    : ctx.db.query('todos').withIndex('by_owner_done_due', (q) => q.eq('ownerId', ownerId).eq('done', done).gt('dueDate', from).lt('dueDate', to))
  ).order(order).take(n);
  return {
    placeOf: (t) => [t.dueDate ?? null, t._creationTime],
    read: async (after, n) => {
      if (due === 'none') return ofDay(undefined, after && after[1], n, 'desc');
      if (!after) return between(due.from, due.to, n);
      const day = String(after[0]);
      const same = await ofDay(day, after[1], n, order);
      if (same.length === n) return same;
      return [...same, ...(done ? await between(due.from, day, n - same.length) : await between(day, due.to, n - same.length))];
    },
  };
}

const spacesOf = async (ctx: QueryCtx, ownerId: string) =>
  ctx.db.query('spaces').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).take(100);
const spaceNames = async (ctx: QueryCtx, ownerId: string) => namesOf(await spacesOf(ctx, ownerId));
const namesOf = (spaces: Doc<'spaces'>[]) => new Map(spaces.map((s) => [s.clientId, s.name]));
const hasBrief = (space: Doc<'spaces'> | null) => (space?.brief ? true : undefined);

const PRIORITY: Record<string, string> = { high: 'important', low: 'can wait' };
const taskLine = (t: Todo, names: Map<string, string>) => ({
  id: t.clientId,
  title: plainTitle(t.title) || 'Untitled task',
  space: names.get(t.spaceId),
  space_id: t.spaceId,
  status: t.done ? 'done' : 'open',
  due_date: t.dueDate,
  due_time: t.dueTime,
  repeats: t.repeat,
  priority: PRIORITY[t.priority] ?? 'normal',
  subtasks: t.subtasks?.length ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length} done` : undefined,
  note_excerpt: excerpt(t.note),
  notes_from_claude: t.claudeNotes,
  made_by_claude: t.byClaude ? true : undefined,
});
const inOrderOfDay = (a: Todo, b: Todo) =>
  (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') || Number(b.priority === 'high') - Number(a.priority === 'high');

const thoughtLine = (t: Doc<'thoughts'>, names: Map<string, string>) => ({
  id: t.clientId,
  title: nameOfThought(t),
  space: names.get(t.spaceId),
  space_id: t.spaceId,
  excerpt: excerpt(t.body, t.passage),
  tags: t.tags.length ? t.tags : undefined,
  pinned: t.pinned || undefined,
  source: t.sourceUrl || t.sourceTitle ? { title: t.sourceTitle, url: t.sourceUrl } : undefined,
  made_by_claude: t.byClaude ? true : undefined,
  updated_at: iso(t.updatedAt),
});

const thoughtsIn = (ctx: QueryCtx, ownerId: string, spaceId: string | undefined): Stretch<Doc<'thoughts'>> => {
  const upTo = (updated: number | null, at: number, n: number) => (spaceId
    ? ctx.db.query('thoughts').withIndex('by_owner_space_updatedAt', (q) => { const i = q.eq('ownerId', ownerId).eq('spaceId', spaceId); return updated === null ? i.lt('updatedAt', at) : i.eq('updatedAt', updated).lt('_creationTime', at); })
    : ctx.db.query('thoughts').withIndex('by_owner_updatedAt', (q) => { const i = q.eq('ownerId', ownerId); return updated === null ? i.lt('updatedAt', at) : i.eq('updatedAt', updated).lt('_creationTime', at); })
  ).order('desc').take(n);
  return {
    placeOf: (t) => [t.updatedAt, t._creationTime],
    read: async (after, n) => {
      if (!after) return upTo(null, Infinity, n);
      const same = await upTo(Number(after[0]), after[1], n);
      return same.length === n ? same : [...same, ...(await upTo(null, Number(after[0]), n - same.length))];
    },
  };
};

/* What hangs together */

interface Item { type: string; id: string; title: string; excerpt?: string; link?: Link; files: FileInfo[]; urls: string[] }

async function itemAt(ctx: QueryCtx, ownerId: string, kind: string, id: string): Promise<Item | null> {
  if (kind === 'todo') {
    const t = await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first();
    return t && { type: 'task', id, title: plainTitle(t.title), excerpt: excerpt(t.note), files: [], urls: urlsIn(t.note) };
  }
  if (kind === 'canvas_item') {
    const c = await ctx.db.query('canvasItems').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first();
    const file = c?.storageId ? await fileInfo(ctx, ownerId, c.storageId, c.title) : null;
    return c && { type: 'card', id, title: plainTitle(c.title) || excerpt(c.content) || 'Card', excerpt: excerpt(c.content), link: linkOfCard(c), files: file ? [file] : [], urls: urlsIn(c.content) };
  }
  if (kind === 'design') {
    const { designId } = parseDesignTarget(id);
    const d = await ctx.db.query('designs').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', designId)).first();
    return d && { type: 'design', id, title: d.name, files: [], urls: [] };
  }
  // Notes and quotes from before Thoughts kept their ids.
  const t = await ctx.db.query('thoughts').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first();
  return t && { type: 'thought', id, title: nameOfThought(t), excerpt: excerpt(t.body, t.passage), link: linkOfThought(t), files: await filesOfThought(ctx, t), urls: urlsIn(t.body) };
}

async function connected(ctx: QueryCtx, ownerId: string, id: string): Promise<{ items: (Item & { label?: string })[]; more: boolean }> {
  const MOST = 20;
  const [from, to] = await Promise.all([
    ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', ownerId).eq('fromId', id)).take(MOST + 1),
    ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', ownerId).eq('toId', id)).take(MOST + 1),
  ]);
  const ends = [...from.map((c) => ({ kind: c.toType, id: c.toId, label: c.label })), ...to.map((c) => ({ kind: c.fromType, id: c.fromId, label: c.label }))];
  const items = await Promise.all(ends.slice(0, MOST).map(async (e) => { const item = await itemAt(ctx, ownerId, e.kind, e.id); return item && { ...item, label: e.label }; }));
  return { items: items.filter((i) => i !== null), more: ends.length > MOST };
}
const connectionLine = ({ type, id, title, label, excerpt: words, link }: Item & { label?: string }) => ({ type, id, title, label: label === 'linked' ? undefined : label, excerpt: words, url: link?.url });

/** Each address once, with what was saved about it. */
function allLinks(known: (Link | undefined)[], bare: { url: string; from: string }[]): Link[] {
  const out = new Map<string, Link>();
  for (const link of known) if (link && !out.has(link.url)) out.set(link.url, link);
  for (const link of bare) if (!out.has(link.url)) out.set(link.url, { ...link, video_note: videoNote(link.url) });
  return [...out.values()].slice(0, 30);
}
const once = (files: FileInfo[]) => [...new Map(files.map((f) => [f.id, f])).values()].slice(0, 30);

/* The questions */

const list = { limit: v.optional(v.number()), cursor: v.optional(v.string()) };
const paged = <T>(items: T[], next: string | undefined) => ({ count: items.length, next_cursor: next, items });

export const listSpaces = reads({}, async (ctx, { ownerId }) => {
  const rows = await spacesOf(ctx, ownerId);
  return { spaces: rows.sort((a, b) => a.createdAt - b.createdAt).map((s) => ({ id: s.clientId, name: s.name, has_brief: hasBrief(s) })) };
});

export const getToday = reads({}, async (ctx, who) => {
  const { ownerId } = who;
  const zone = await zoneOf(ctx, who);
  const { day, minutes } = clockIn(zone, Date.now());
  const tomorrow = dayPlus(day, 1);
  const LATE = 30;
  const open = (from: string, to: string) => ctx.db.query('todos').withIndex('by_owner_done_due', (q) => q.eq('ownerId', ownerId).eq('done', false).gte('dueDate', from).lte('dueDate', to));
  const [spaces, late, today, next, thoughts] = await Promise.all([
    spacesOf(ctx, ownerId),
    open('0', dayPlus(day, -1)).order('desc').take(LATE + 1),
    open(day, day).take(50),
    open(tomorrow, tomorrow).take(30),
    ctx.db.query('thoughts').withIndex('by_owner_updatedAt', (q) => q.eq('ownerId', ownerId)).order('desc').take(5),
  ]);
  const names = namesOf(spaces);
  const lines = (rows: Todo[]) => rows.sort(inOrderOfDay).map((t) => taskLine(t, names));
  return {
    today: day,
    time_now: `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
    time_zone: zone,
    overdue: lines(late.slice(0, LATE)),
    more_overdue: late.length > LATE || undefined,
    due_today: lines(today),
    due_tomorrow: lines(next),
    recent_thoughts: thoughts.map((t) => thoughtLine(t, names)),
    spaces_with_brief: spaces.filter(hasBrief).map((s) => ({ id: s.clientId, name: s.name, has_brief: true })),
  };
});

export const listTasks = reads({
  ...list, space_id: v.optional(v.string()), status: v.optional(v.string()), due: v.optional(v.string()), important: v.optional(v.boolean()),
}, async (ctx, who, a) => {
  const { day } = clockIn(await zoneOf(ctx, who), Date.now());
  const dated: DueRange = { from: '', to: LAST_DAY };
  const ranges: DueRange[] = a.due === 'overdue' ? [{ from: '', to: day }]
    : a.due === 'today' ? [{ from: `${dayPlus(day, -1)}~`, to: `${day}~` }]
      : a.due === 'upcoming' ? [{ from: `${day}~`, to: LAST_DAY }]
        : a.due === 'none' ? ['none'] : [dated, 'none'];
  const states = a.status === 'done' ? [true] : a.status === 'all' ? [false, true] : [false];
  const stretches = states.flatMap((done) => ranges.map((range) => tasksIn(ctx, who.ownerId, a.space_id, done, range)));
  const { docs, next } = await pageOf(stretches, a.cursor, a.limit ?? 25, a.important === undefined ? undefined : (t) => (t.priority === 'high') === a.important);
  const names = await spaceNames(ctx, who.ownerId);
  return { today: day, ...paged(docs.map((t) => taskLine(t, names)), next) };
});

export const getTask = reads({ task_id: v.string() }, async (ctx, { ownerId }, a) => {
  const t = await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.task_id)).first();
  if (!t) return gone('task');
  const [space, linked, around, notes] = await Promise.all([
    ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', t.spaceId)).first(),
    t.linkedNoteId ? ctx.db.query('thoughts').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', t.linkedNoteId!)).first() : null,
    connected(ctx, ownerId, t.clientId),
    t.claudeNotes ? livingNotes(ctx, ownerId, t.clientId) : [],
  ]);
  const linkedFiles = linked ? await filesOfThought(ctx, linked) : [];
  let room = 6000;
  const noteOf = (n: Doc<'taskNotes'>) => {
    const body = cut(n.body, Math.max(200, room))!;
    room -= body.length;
    return { id: String(n._id), kind: n.kind, title: n.title, created_at: iso(n.createdAt), body };
  };
  // Where the work stands comes first, so that a new chat knows it at once. The notes are newest first.
  const progress = notes.find((n) => n.kind === 'progress');
  const lastProgress = progress && noteOf(progress);
  const task = {
    ...taskLine(t, new Map(space ? [[space.clientId, space.name]] : [])),
    has_brief: hasBrief(space),
    note_excerpt: undefined,
    note: t.note,
    subtasks: t.subtasks?.map((s) => ({ id: s.id, title: s.title, done: s.done })),
    source: t.source,
    created_at: iso(t.createdAt),
  };
  return {
    task,
    last_progress: lastProgress,
    linked_thought: linked ? { id: linked.clientId, title: nameOfThought(linked), body: cut(linked.body, 4000), quote: cut(linked.passage, 2000) } : undefined,
    connections: around.items.map(connectionLine),
    more_connections: around.more || undefined,
    links: allLinks(
      [linked ? linkOfThought(linked) : undefined, ...around.items.map((i) => i.link)],
      [...(t.source?.url ? [{ url: t.source.url, from: 'where the task came from' }] : []), ...urlsIn(t.note).map((url) => ({ url, from: 'task note' })), ...urlsIn(linked?.body).map((url) => ({ url, from: 'linked thought' })), ...around.items.flatMap((i) => i.urls.map((url) => ({ url, from: `${i.type}: ${i.title}` })))],
    ),
    files: once([...linkedFiles, ...around.items.flatMap((i) => i.files)]),
    notes_from_claude: notes.filter((n) => n !== progress).slice(0, 10).map(noteOf),
  };
});

export const listThoughts = reads({
  ...list, space_id: v.optional(v.string()), tag: v.optional(v.string()), pinned: v.optional(v.boolean()),
}, async (ctx, { ownerId }, a) => {
  const tag = a.tag?.trim().toLowerCase().replace(/^#/, '');
  const { docs, next } = await pageOf([thoughtsIn(ctx, ownerId, a.space_id)], a.cursor, a.limit ?? 25,
    tag || a.pinned !== undefined ? (t) => (!tag || t.tags.includes(tag)) && (a.pinned === undefined || t.pinned === a.pinned) : undefined);
  const names = await spaceNames(ctx, ownerId);
  return paged(docs.map((t) => thoughtLine(t, names)), next);
});

/** Prompts are thoughts with the tag `prompt`, changed last first. They can be long, so they are read a few at a time. */
export const listPrompts = reads({ ...list, space_id: v.optional(v.string()), for: v.optional(v.string()) }, async (ctx, { ownerId }, a) => {
  const { docs, next } = await pageOf<Doc<'thoughts'>>([{
    placeOf: (t) => [t.updatedAt, t._creationTime],
    read: async (after, n) => {
      const upTo = (updated: number | null, at: number, most: number) => ctx.db.query('thoughts').withIndex('by_owner_prompt', (q) => {
        const i = q.eq('ownerId', ownerId).eq('isPrompt', true);
        return updated === null ? i.lt('updatedAt', at) : i.eq('updatedAt', updated).lt('_creationTime', at);
      }).order('desc').take(most);
      if (!after) return upTo(null, Infinity, n);
      const same = await upTo(Number(after[0]), after[1], n);
      return same.length === n ? same : [...same, ...(await upTo(null, Number(after[0]), n - same.length))];
    },
  }], a.cursor, a.limit ?? 15, a.space_id || a.for ? (t) => (!a.space_id || t.spaceId === a.space_id) && (!a.for || (t.promptFor ?? 'other') === a.for) : undefined, 3);
  const names = await spaceNames(ctx, ownerId);
  return paged(docs.map((t) => ({ id: t.clientId, title: nameOfThought(t), for: t.promptFor ?? 'other', space: names.get(t.spaceId), space_id: t.spaceId, excerpt: excerpt(t.body), characters: t.body.length, updated_at: iso(t.updatedAt) })), next);
});

const MOST_THOUGHT = 30_000;
export const getThought = reads({ thought_id: v.string() }, async (ctx, { ownerId }, a) => {
  const t = await ctx.db.query('thoughts').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.thought_id)).first();
  if (!t) return gone('thought');
  const [space, around, files] = await Promise.all([
    ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', t.spaceId)).first(),
    connected(ctx, ownerId, t.clientId),
    filesOfThought(ctx, t),
  ]);
  return {
    id: t.clientId,
    title: nameOfThought(t),
    space: space?.name,
    space_id: t.spaceId,
    body: t.body.slice(0, MOST_THOUGHT),
    body_was_cut: t.body.length > MOST_THOUGHT || undefined,
    quote: t.passage,
    source: t.sourceUrl || t.sourceTitle || t.sourceAuthor ? { title: t.sourceTitle, author: t.sourceAuthor, url: t.sourceUrl, description: cut(t.sourceMeta, 1000), video_note: videoNote(t.sourceUrl) } : undefined,
    follow_ups: t.followUps?.map((f) => ({ text: f.text, created_at: iso(f.createdAt) })),
    files,
    connections: around.items.map(connectionLine),
    more_connections: around.more || undefined,
    tags: t.tags,
    pinned: t.pinned,
    prompt_for: t.isPrompt ? t.promptFor ?? 'other' : undefined,
    made_by_claude: t.byClaude ? true : undefined,
    created_at: iso(t.createdAt),
    updated_at: iso(t.updatedAt),
  };
});

/** What the Board shows. The other cards belong to the canvas. */
const BOARD_KINDS = new Set(['image', 'swatch', 'link', 'font_pair', 'ui_snippet', 'before_after', 'gradient', 'icon', 'motion']);
const cardLine = (c: Doc<'canvasItems'>) => ({
  id: c.clientId,
  kind: c.kind,
  title: plainTitle(c.title) || undefined,
  text: c.content === c.linkUrl ? undefined : excerpt(c.content),
  link: c.linkUrl ? { url: c.linkUrl, author: c.sourceLabel, description: cut(metaOf(c), 300), video_note: videoNote(c.linkUrl) } : undefined,
  details: c.linkUrl ? undefined : cut(metaOf(c), 300),
  colors: c.swatches?.length ? c.swatches : undefined,
  collection: c.collection,
  tags: c.tags?.length ? c.tags : undefined,
  file_id: c.storageId ? String(c.storageId) : undefined,
  made_by_claude: c.byClaude ? true : undefined,
});

export const listBoard = reads({ ...list, space_id: v.string() }, async (ctx, { ownerId }, a) => {
  const space = await ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.space_id)).first();
  if (!space) return gone('space');
  const { docs, next } = await pageOf<Doc<'canvasItems'>>([{
    placeOf: (c) => [null, c._creationTime],
    read: (after, n) => ctx.db.query('canvasItems')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', a.space_id).lt('_creationTime', after ? after[1] : Infinity)).order('desc').take(n),
  }], a.cursor, a.limit ?? 25, (c) => BOARD_KINDS.has(c.kind));
  return { space: space.name, space_id: a.space_id, ...paged(docs.map(cardLine), next) };
});

/** The part of a text where the words are. */
function near(texts: (string | undefined)[], words: string[]): string | undefined {
  const text = texts.map((t) => t?.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
  const low = text.toLowerCase();
  const at = Math.min(...words.map((w) => { const i = low.indexOf(w); return i < 0 ? Infinity : i; }));
  if (!Number.isFinite(at) || at < EXCERPT / 2) return cut(text, EXCERPT);
  return `…${cut(text.slice(at - EXCERPT / 4), EXCERPT)}`;
}

export const search = reads({ query: v.string(), space_id: v.optional(v.string()), limit: v.optional(v.number()) }, async (ctx, { ownerId }, a) => {
  // Convex takes 16 words at most.
  const words = a.query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 16);
  if (!words.length) return { query: a.query, count: 0, items: [] };
  const said = words.join(' ');
  const EACH = 8;
  const inSpace = <Q extends { eq: (field: 'spaceId', value: string) => unknown }>(q: Q): Q => (a.space_id ? q.eq('spaceId', a.space_id) as Q : q);
  const [names, titles, bodies, quotes, tasks, cardTitles, cardTexts] = await Promise.all([
    spaceNames(ctx, ownerId),
    ctx.db.query('thoughts').withSearchIndex('search_title', (q) => inSpace(q.search('title', said).eq('ownerId', ownerId))).take(EACH),
    ctx.db.query('thoughts').withSearchIndex('search_body', (q) => inSpace(q.search('body', said).eq('ownerId', ownerId))).take(EACH),
    ctx.db.query('thoughts').withSearchIndex('search_passage', (q) => inSpace(q.search('passage', said).eq('ownerId', ownerId))).take(EACH),
    ctx.db.query('todos').withSearchIndex('search_title', (q) => inSpace(q.search('title', said).eq('ownerId', ownerId))).take(EACH),
    ctx.db.query('canvasItems').withSearchIndex('search_title', (q) => inSpace(q.search('title', said).eq('ownerId', ownerId))).take(EACH),
    ctx.db.query('canvasItems').withSearchIndex('search_content', (q) => inSpace(q.search('content', said).eq('ownerId', ownerId))).take(EACH),
  ]);
  const place = (spaceId: string) => ({ space: names.get(spaceId), space_id: spaceId });
  const thought = (t: Doc<'thoughts'>) => ({ type: 'thought', id: t.clientId, title: nameOfThought(t), ...place(t.spaceId), excerpt: near([t.body, t.passage], words) });
  const task = (t: Todo) => ({ type: 'task', id: t.clientId, title: plainTitle(t.title), ...place(t.spaceId), excerpt: [t.done ? 'done' : 'open', t.dueDate, t.dueTime, excerpt(t.note)].filter(Boolean).join(' · ') });
  const card = (c: Doc<'canvasItems'>) => ({ type: 'card', id: c.clientId, title: plainTitle(c.title) || excerpt(c.content) || 'Card', ...place(c.spaceId), excerpt: near([c.content, c.linkUrl === c.content ? undefined : c.linkUrl], words) });
  const lists = [tasks.map(task), titles.map(thought), bodies.map(thought), cardTitles.map(card), quotes.map(thought), cardTexts.map(card)];
  // The best of each list first. The same item can be found by its title and by its text.
  const found = new Map<string, ReturnType<typeof thought>>();
  for (let i = 0; i < EACH; i++) for (const hits of lists) if (hits[i] && !found.has(`${hits[i].type}:${hits[i].id}`)) found.set(`${hits[i].type}:${hits[i].id}`, hits[i]);
  const items = [...found.values()].slice(0, a.limit ?? 20);
  return { query: a.query, count: items.length, items };
});

/** Only what the file is. `mcp.ts` reads the picture itself, and never gives its address away. */
export const getFile = reads({ file_id: v.string() }, async (ctx, { ownerId }, a) => {
  const id = ctx.db.system.normalizeId('_storage', a.file_id);
  const file = id && (await fileInfo(ctx, ownerId, id));
  return file ?? gone('file');
});

/** What the person wrote for Claude. Whole for one space; without one the start of each brief, which the spaces know themselves. */
export const getContext = reads({ space_id: v.optional(v.string()) }, async (ctx, { ownerId }, a) => {
  const me = (await contextOf(ctx, ownerId, undefined))?.text.trim() || undefined;
  if (a.space_id === undefined) {
    const spaces = (await spacesOf(ctx, ownerId)).filter((s) => s.brief);
    return { about_me: me, briefs: spaces.map((s) => ({ space_id: s.clientId, space: s.name, excerpt: s.brief })) };
  }
  const space = await ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.space_id!)).first();
  if (!space) return gone('space');
  const brief = space.brief ? await contextOf(ctx, ownerId, space.clientId) : null;
  return { about_me: me, space: space.name, space_id: space.clientId, brief: brief?.text, brief_updated_at: brief ? iso(brief.updatedAt) : undefined };
});

export const getDayPlan = reads({ day: v.optional(v.string()) }, async (ctx, who, a) => {
  const today = clockIn(await zoneOf(ctx, who), Date.now()).day;
  if (a.day !== undefined && !isDay(a.day)) return { missing: `"${a.day}" is not a date. Write it as YYYY-MM-DD.` };
  const day = a.day ?? today;
  const plan = await planForClaude(ctx, who.ownerId, day);
  return { day, today, has_plan: Boolean(plan), ...plan };
});

const DAY_MS = 86_400_000;
/** Open tasks nobody touched for this long. */
const STUCK_DAYS = 14;
/** Everything a look back at the week needs in one answer. Each list is read up to a limit, and says when there was more. */
export const getWeek = reads({ space_id: v.optional(v.string()) }, async (ctx, who, a) => {
  const { ownerId } = who;
  const zone = await zoneOf(ctx, who);
  const now = Date.now();
  const { day } = clockIn(zone, now);
  const spaces = await spacesOf(ctx, ownerId);
  const names = namesOf(spaces);
  const spaceId = a.space_id;
  if (spaceId !== undefined && !names.has(spaceId)) return gone('space');
  const [weekAgo, longAgo] = [now - 7 * DAY_MS, now - STUCK_DAYS * DAY_MS];
  const open = (from: string, to: string) => (spaceId === undefined
    ? ctx.db.query('todos').withIndex('by_owner_done_due', (q) => q.eq('ownerId', ownerId).eq('done', false).gte('dueDate', from).lte('dueDate', to))
    : ctx.db.query('todos').withIndex('by_owner_space_done_due', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId).eq('done', false).gte('dueDate', from).lte('dueDate', to)));
  // These two only know the owner, so a space is chosen from what was read.
  const [DONE, STUCK] = [25, 15];
  const [readDone, readStuck] = spaceId === undefined ? [DONE + 1, STUCK + 1] : [40, 40];
  const quiet = async (): Promise<Todo[]> => {
    // Tasks from before changes had a time of their own come first: for them it is when they were made.
    const never = await ctx.db.query('todos').withIndex('by_owner_done_updatedAt', (q) => q.eq('ownerId', ownerId).eq('done', false).eq('updatedAt', undefined).lt('_creationTime', longAgo)).take(readStuck);
    if (never.length === readStuck) return never;
    return [...never, ...(await ctx.db.query('todos').withIndex('by_owner_done_updatedAt', (q) => q.eq('ownerId', ownerId).eq('done', false).gt('updatedAt', 0).lt('updatedAt', longAgo)).take(readStuck - never.length))];
  };
  const [done, late, next, still, thoughts] = await Promise.all([
    ctx.db.query('todos').withIndex('by_owner_doneAt', (q) => q.eq('ownerId', ownerId).gt('doneAt', weekAgo)).order('desc').take(readDone),
    open('0', dayPlus(day, -1)).order('desc').take(16),
    open(day, dayPlus(day, 7)).take(21),
    quiet(),
    spaceId === undefined
      ? ctx.db.query('thoughts').withIndex('by_owner_updatedAt', (q) => q.eq('ownerId', ownerId)).order('desc').take(10)
      : ctx.db.query('thoughts').withIndex('by_owner_space_updatedAt', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId)).order('desc').take(10),
  ]);
  const dayOf = (at: number) => clockIn(zone, at).day;
  const line = (t: Todo) => ({
    id: t.clientId, title: cut(plainTitle(t.title), 160) ?? 'Untitled task', space: names.get(t.spaceId), due_date: t.dueDate, due_time: t.dueTime, repeats: t.repeat,
    important: t.priority === 'high' || undefined, subtasks: t.subtasks?.length ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length} done` : undefined,
    done_on: t.doneAt ? dayOf(t.doneAt) : undefined, last_change: t.done ? undefined : dayOf(t.updatedAt ?? t.createdAt),
  });
  const here = (rows: Todo[]) => rows.filter((t) => spaceId === undefined || t.spaceId === spaceId);
  /** Up to this many, and whether there may be more. */
  const some = (rows: Todo[], most: number, read = Infinity) => [here(rows).slice(0, most).map(line), here(rows).length > most || rows.length >= read || undefined] as const;
  const [finished, moreDone] = some(done, DONE, readDone);
  const [overdue, moreOverdue] = some(late, 15);
  const [coming, moreComing] = some(next, 20);
  const [stuck, moreStuck] = some(still, STUCK, readStuck);
  return {
    today: day, from: dayPlus(day, -7), to: dayPlus(day, 7), space: spaceId === undefined ? undefined : names.get(spaceId),
    done: finished, more_done: moreDone, overdue, more_overdue: moreOverdue, next_7_days: coming, more_next: moreComing, unchanged_14_days: stuck, more_unchanged: moreStuck,
    recent_thoughts: thoughts.map((t) => ({ id: t.clientId, title: nameOfThought(t), space: names.get(t.spaceId), excerpt: excerpt(t.body, t.passage), updated_at: iso(t.updatedAt) })),
  };
});

export const taskName = reads({ task_id: v.string() }, async (ctx, { ownerId }, a) => {
  const t = await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', a.task_id)).first();
  return t ? { id: t.clientId, title: plainTitle(t.title), spaceId: t.spaceId } : null;
});
