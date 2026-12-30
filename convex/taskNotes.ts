import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { DELETED_ITEM_TTL_MS } from './deletedItems';
import { requireMcpUser } from './mcpAuth';
import { WRITE_NOTES } from './oauthRules';
import { resolveEffectivePlanForUser } from './plansHelper';
import { enforceRateLimit } from './rateLimit';
import { addNoteBytes, textBytes, textUse } from './storageUse';

/*
 * What Claude writes for a task: a plan, a draft, a summary. It never changes the task itself. The app asks for the notes
 * of one task when its options are open; the list only knows how many there are, from `todos.claudeNotes`.
 */

export const NOTE_KINDS = ['plan', 'draft', 'summary', 'checklist', 'other'] as const;
export const MOST_TITLE = 120;
export const MOST_BODY = 20_000;
/** Reading a task's notes reads them whole, so there can't be endlessly many. */
const MOST_PER_TASK = 30;

const sizeOf = (note: { title?: string; body: string }) => textBytes([note.title ?? '', note.body]);
const notesOf = (ctx: QueryCtx, ownerId: string, taskId: string) =>
  ctx.db.query('taskNotes').withIndex('by_owner_task', (q) => q.eq('ownerId', ownerId).eq('taskId', taskId)).order('desc').take(MOST_PER_TASK * 2);
const taskOf = (ctx: QueryCtx, ownerId: string, taskId: string) =>
  ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', taskId)).first();

async function count(ctx: MutationCtx, ownerId: string, taskId: string, change: number): Promise<void> {
  const task = await taskOf(ctx, ownerId, taskId);
  if (task) await ctx.db.patch(task._id, { claudeNotes: Math.max(0, (task.claudeNotes ?? 0) + change) || undefined });
}

/** The newest notes of a task that weren't deleted. */
export const livingNotes = async (ctx: QueryCtx, ownerId: string, taskId: string): Promise<Doc<'taskNotes'>[]> =>
  (await notesOf(ctx, ownerId, taskId)).filter((n) => !n.deletedAt);

/** The only thing Claude can write. Answers instead of throwing, so that Claude reads what is wrong. */
export const add = internalMutation({
  args: {
    tokenHash: v.string(), taskId: v.string(), title: v.optional(v.string()), body: v.string(),
    kind: v.union(v.literal('plan'), v.literal('draft'), v.literal('summary'), v.literal('checklist'), v.literal('other')),
  },
  handler: async (ctx, { tokenHash, taskId, kind, title, body }): Promise<{ id: string; title: string } | { refused: string }> => {
    const { ownerId, user, connection } = await requireMcpUser(ctx, tokenHash, WRITE_NOTES);
    const task = await taskOf(ctx, ownerId, taskId);
    if (!task) return { refused: 'There is no task with this id.' };
    if ((task.claudeNotes ?? 0) >= MOST_PER_TASK) return { refused: `This task already has ${MOST_PER_TASK} notes. The person can delete some in beRuang.` };
    const note = { title: title?.trim().slice(0, MOST_TITLE) || undefined, body: body.slice(0, MOST_BODY) };
    const size = sizeOf(note);
    const plan = await resolveEffectivePlanForUser(ctx, user);
    if (plan.limits.maxStorageMb !== null) {
      const files = await ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).collect();
      const used = files.reduce((sum, f) => sum + f.sizeBytes, 0) + (await textUse(ctx, ownerId));
      if (used + size > plan.limits.maxStorageMb * 1024 * 1024) return { refused: 'The storage of this beRuang account is full, so the note wasn’t saved.' };
    }
    const id = await ctx.db.insert('taskNotes', {
      ownerId, taskId, spaceId: task.spaceId, kind, ...note, author: 'claude', connectionId: connection._id, clientName: connection.clientName, createdAt: Date.now(),
    });
    await count(ctx, ownerId, taskId, 1);
    await addNoteBytes(ctx, ownerId, size);
    return { id: String(id), title: task.title };
  },
});

const shown = (n: Doc<'taskNotes'>) => ({
  id: String(n._id), kind: n.kind, title: n.title ?? '', body: n.body, clientName: n.clientName, createdAt: n.createdAt,
});

/** For the options of one task. Only its owner sees them, also in a shared space. */
export const list = query({
  args: { sessionToken: v.optional(v.string()), taskId: v.string() },
  handler: async (ctx, { sessionToken, taskId }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user) return null;
    const rows = await notesOf(ctx, user.userId, taskId);
    return {
      notes: rows.filter((n) => !n.deletedAt).map(shown),
      deleted: rows.filter((n) => n.deletedAt && !n.deletedWithTask).map(shown),
    };
  },
});

/** The last 50 things Claude wrote, for Settings. */
export const recent = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user) return null;
    const rows = await ctx.db.query('taskNotes').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', user.userId)).order('desc').take(50);
    return rows.map((n) => ({ id: String(n._id), taskId: n.taskId, spaceId: n.spaceId, kind: n.kind, title: n.title ?? '', createdAt: n.createdAt, deleted: Boolean(n.deletedAt) }));
  },
});

/** Deleting, and taking that back within 30 days. */
export const setDeleted = mutation({
  args: { sessionToken: v.string(), id: v.id('taskNotes'), deleted: v.boolean() },
  handler: async (ctx, { sessionToken, id, deleted }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${user.userId}`, 150, 60_000);
    const note = await ctx.db.get(id);
    if (!note || note.ownerId !== user.userId) throw new ConvexError('This note is no longer there.');
    if (Boolean(note.deletedAt) === deleted) return;
    await ctx.db.patch(id, { deletedAt: deleted ? Date.now() : undefined, deletedWithTask: undefined });
    await count(ctx, user.userId, note.taskId, deleted ? -1 : 1);
  },
});

/** The notes go with their task, and wait as long as any deleted note. */
export async function deleteNotesOf(ctx: MutationCtx, task: Doc<'todos'>): Promise<void> {
  if (!task.claudeNotes || !task.ownerId) return;
  for (const n of await livingNotes(ctx, task.ownerId, task.clientId)) await ctx.db.patch(n._id, { deletedAt: Date.now(), deletedWithTask: true });
}

/** How many notes came back with a task that is restored. */
export async function restoreNotesOf(ctx: MutationCtx, ownerId: string, taskId: string, spaceId: string): Promise<number | undefined> {
  const back = (await notesOf(ctx, ownerId, taskId)).filter((n) => n.deletedWithTask);
  for (const n of back) await ctx.db.patch(n._id, { deletedAt: undefined, deletedWithTask: undefined, spaceId });
  return back.length || undefined;
}

export const clean = internalMutation({
  args: {},
  handler: async (ctx) => {
    const MOST = 100;
    const old = await ctx.db.query('taskNotes').withIndex('by_deletedAt', (q) => q.gt('deletedAt', 0).lt('deletedAt', Date.now() - DELETED_ITEM_TTL_MS)).take(MOST);
    const freed = new Map<string, number>();
    for (const n of old) {
      await ctx.db.delete(n._id);
      freed.set(n.ownerId, (freed.get(n.ownerId) ?? 0) + sizeOf(n));
    }
    for (const [ownerId, size] of freed) await addNoteBytes(ctx, ownerId, -size);
    if (old.length === MOST) await ctx.scheduler.runAfter(1000, internal.taskNotes.clean, {});
  },
});
