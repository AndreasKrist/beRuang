import { v } from 'convex/values';
import { clockIn } from '../src/utils/zones';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { batchOf, changes, refuse } from './claudeChanges';
import { waitingCount, withdraw } from './claudeContext';
import { DELETED_ITEM_TTL_MS, isDeleted } from './deletedItems';
import { living, zoneOf } from './mcpAuth';
import { enforceRateLimit } from './rateLimit';
import { markNote, restoreNotesOf } from './taskNotes';
import { followRepeat, removeTask } from './workspace';

/* What Claude changed: shown in the app, and taken back from there or by Claude itself. */

type Action = Doc<'claudeActions'>;
const SUGGESTION = 'suggest_context_update';
/** Why something stayed as it is: the person changed it since, Claude did, or it is no longer there. */
type Kept = 'changed' | 'newer' | 'gone';

const read = (json: string | undefined): Record<string, unknown> => (json ? JSON.parse(json) as Record<string, unknown> : {});
/** Back from JSON, where empty is null. */
const orEmpty = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).map(([k, x]) => [k, x ?? undefined]));

/** Takes one change back, unless something came after it: what someone wrote since is never lost. */
async function undoTask(ctx: MutationCtx, action: Action, today: string | undefined): Promise<{ why: Kept } | { removed?: string }> {
  const { ownerId, targetId } = action;
  const [before, after] = [read(action.before), read(action.after)];
  if (action.tool === 'add_task_note') {
    const id = ctx.db.normalizeId('taskNotes', String(after.noteId));
    const note = id && (await ctx.db.get(id));
    return note && (await markNote(ctx, note, true)) ? {} : { why: 'gone' };
  }
  if (action.tool === SUGGESTION) return (await withdraw(ctx, ownerId, targetId)) ? {} : { why: 'gone' };
  const task = await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', targetId)).first();
  if (!task) return { why: 'gone' };
  if (task.updatedAt !== action.stamp) {
    const later = await ctx.db.query('claudeActions').withIndex('by_owner_target', (q) => q.eq('ownerId', ownerId).eq('targetId', targetId).gt('createdAt', action.createdAt)).collect();
    return { why: later.some((a) => !a.undoneAt && a.stamp === task.updatedAt) ? 'newer' : 'changed' };
  }
  // As if it had never been: an earlier change of Claude can be taken back after this one.
  const updatedAt = action.stampBefore;
  switch (action.tool) {
    case 'create_tasks':
      await removeTask(ctx, ownerId, task);
      return { removed: JSON.stringify(task) };
    case 'add_subtasks': {
      const added = after.subtasks as string[];
      const left = (task.subtasks ?? []).filter((s) => !added.includes(s.id));
      await ctx.db.patch(task._id, { subtasks: left.length ? left : undefined, updatedAt });
      return {};
    }
    case 'set_subtask_done':
      await ctx.db.patch(task._id, { subtasks: task.subtasks?.map((s) => (s.id === after.subtask ? { ...s, done: !s.done } : s)), updatedAt });
      return {};
    case 'complete_task': {
      const next = after.next as { id: string; stamp: number } | undefined;
      const row = next && (await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', next.id)).first());
      // The next one of a task that repeats goes too, as long as nobody touched it.
      if (row && row.updatedAt === next.stamp && !row.claudeNotes) await ctx.db.delete(row._id);
      await ctx.db.patch(task._id, { done: !task.done, doneAt: orEmpty(before).doneAt as number | undefined, updatedAt });
      if (!task.done && task.repeat) await followRepeat(ctx, { ...task, done: true }, task.repeat, today);
      return {};
    }
    default: {
      const { noteLength, ...fields } = before;
      if (typeof fields.spaceId === 'string') {
        const space = await ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', fields.spaceId as string)).first();
        if (!space) return { why: 'gone' };
      }
      await ctx.db.patch(task._id, { ...orEmpty(fields), ...(typeof noteLength === 'number' ? { note: task.note?.slice(0, noteLength) || undefined } : {}), updatedAt });
      return {};
    }
  }
}

interface Undone { undone: { id: string; title: string }[]; kept: { id: string; spaceId: string; title: string; why: Kept }[] }

/** Takes back a change and everything that was done in the same call. */
async function undoAction(ctx: MutationCtx, action: Action, today: string | undefined): Promise<Undone> {
  const out: Undone = { undone: [], kept: [] };
  for (const row of action.batchId ? await batchOf(ctx, action) : [action]) {
    if (row.undoneAt) continue;
    const got = await undoTask(ctx, row, today);
    const about = { id: row.targetId, title: row.title };
    if ('why' in got) out.kept.push({ ...about, spaceId: row.spaceId, why: got.why });
    else {
      out.undone.push(about);
      await ctx.db.patch(row._id, { undoneAt: Date.now(), removed: got.removed });
    }
  }
  return out;
}

export const undo = mutation({
  args: { sessionToken: v.string(), id: v.id('claudeActions'), today: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, id, today }): Promise<Undone> => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    const action = await ctx.db.get(id);
    return action?.ownerId === userId ? undoAction(ctx, action, today) : { undone: [], kept: [] };
  },
});

/** After all: tasks that went when making them was undone come back, with their notes from Claude. */
export const putBack = mutation({
  args: { sessionToken: v.string(), id: v.id('claudeActions') },
  handler: async (ctx, { sessionToken, id }): Promise<number> => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    const action = await ctx.db.get(id);
    if (action?.ownerId !== userId) return 0;
    let back = 0;
    for (const row of action.batchId ? await batchOf(ctx, action) : [action]) {
      if (!row.removed) continue;
      const { _id, _creationTime, ...task } = JSON.parse(row.removed) as Doc<'todos'>;
      const [space, there] = await Promise.all([
        ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', task.spaceId)).first(),
        ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', task.clientId)).first(),
      ]);
      if (!space || there) continue;
      await isDeleted(ctx, [userId], 'todo', task.clientId, true);
      await ctx.db.insert('todos', { ...task, claudeNotes: await restoreNotesOf(ctx, userId, task.clientId, task.spaceId) });
      await ctx.db.patch(row._id, { undoneAt: undefined, removed: undefined });
      back++;
    }
    return back;
  },
});

const WHY: Record<Kept, string> = {
  changed: 'the user changed it afterwards, so it was left as it is. They can look at it in beRuang',
  newer: 'it was changed again through this connector afterwards. Undo the later change first',
  gone: 'it is no longer there',
};

export const undoLast = changes(null, { action_id: v.optional(v.string()) }, async (ctx, who, a) => {
  const { ownerId, connection } = who;
  const id = a.action_id === undefined ? null : ctx.db.normalizeId('claudeActions', a.action_id);
  const last = async (most: number) => (await ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', ownerId)).order('desc').take(most)).find((r) => r.connectionId === connection._id && !r.undoneAt);
  const action = a.action_id === undefined
    // Nearly always one of the first. Only after a lot was undone it is further back.
    ? await last(4) ?? await last(100)
    : id && (await ctx.db.get(id));
  // Whether it is someone else's or doesn't exist is the same to whoever asks.
  if (!action || action.ownerId !== ownerId || action.connectionId !== connection._id) return refuse(a.action_id === undefined ? 'There is nothing to undo: this connection changed nothing in the last 30 days.' : 'This connection made no change with this action_id.');
  if (action.undoneAt) return refuse('This change was already undone.');
  const { undone, kept } = await undoAction(ctx, action, clockIn(await zoneOf(ctx, who), Date.now()).day);
  const about = kept.map((k) => `- "${k.title}" (id: ${k.id}): ${WHY[k.why]}.`);
  if (!undone.length) return refuse(`Nothing was undone.\n${about.join('\n')}`);
  return {
    text: [`Undone (${action.tool}): ${undone.map((u) => `"${u.title || 'about the user'}"`).join(', ')}.`, ...(about.length ? ['Not undone:', ...about] : [])].join('\n'),
    about: { tool: action.tool, undone, not_undone: kept.map(({ id: item, title, why }) => ({ id: item, title, why: WHY[why] })) },
  };
});

/* For the app */

const NOTE = 'add_task_note';
function line(row: Action) {
  const after = read(row.after);
  return {
    id: String(row._id), batchId: row.batchId ?? null, tool: row.tool, title: row.title, count: row.count ?? 1, targetKind: row.targetKind, targetId: row.targetId, spaceId: row.spaceId,
    /** Which fields of a task changed, or whether it was ticked. */
    fields: Object.keys(after), done: typeof after.done === 'boolean' ? after.done : null,
    clientName: row.clientName, createdAt: row.createdAt, undone: Boolean(row.undoneAt), back: Boolean(row.removed),
  };
}
export type ClaudeActionLine = ReturnType<typeof line>;

/** One line for each call, however many items it touched: the first of them. The rows come newest first. */
const oneEach = (rows: Action[]): Action[] => rows.filter((r, i) => !r.batchId || rows[i + 1]?.batchId !== r.batchId);

/** What Claude did since this tab was opened, and how many suggestions wait. It stays small: five rows, and none at all without a living connection. */
export const news = query({
  args: { sessionToken: v.optional(v.string()), since: v.number() },
  handler: async (ctx, { sessionToken, since }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user || !(await living(ctx, user.userId)).length) return null;
    const rows = await ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', user.userId).gt('createdAt', since)).order('desc').take(5);
    return { lines: oneEach(rows).map(line), waiting: await waitingCount(ctx, user.userId) };
  },
});

/** The last 50 changes, for Settings. Suggestions are answered above that list, not undone in it. Notes from before changes were written down fill the rest of the list. */
export const recent = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user) return null;
    const MOST = 50;
    const rows = await ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', user.userId)).order('desc').take(MOST);
    const lines = oneEach(rows).map((r) => ({ ...line(r), undoable: !r.undoneAt && r.tool !== SUGGESTION }));
    return rows.length === MOST ? lines : [...lines, ...(await oldNotes(ctx, user.userId, rows, MOST - rows.length))].sort((a, b) => b.createdAt - a.createdAt);
  },
});

async function oldNotes(ctx: QueryCtx, ownerId: string, known: Action[], most: number) {
  const seen = new Set(known.filter((r) => r.tool === NOTE).map((r) => read(r.after).noteId));
  const notes = await ctx.db.query('taskNotes').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', ownerId)).order('desc').take(most);
  return notes.filter((n) => !seen.has(n._id)).map((n) => ({
    id: String(n._id), batchId: null, tool: NOTE, title: '', count: 1, targetKind: 'todo', targetId: n.taskId, spaceId: n.spaceId, fields: [], done: null,
    clientName: n.clientName, createdAt: n.createdAt, undone: Boolean(n.deletedAt), back: false, undoable: false,
  }));
}

export const clean = internalMutation({
  args: {},
  handler: async (ctx) => {
    const MOST = 400;
    const old = await ctx.db.query('claudeActions').withIndex('by_createdAt', (q) => q.lt('createdAt', Date.now() - DELETED_ITEM_TTL_MS)).take(MOST);
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length === MOST) await ctx.scheduler.runAfter(1000, internal.claudeActions.clean, {});
  },
});
