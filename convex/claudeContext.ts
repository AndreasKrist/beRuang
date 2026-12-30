import { ConvexError, v } from 'convex/values';
import { CONTEXT_CHARS, putIn } from '../src/utils/claudeContext';
import type { Doc } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { changes, record, refuse } from './claudeChanges';
import { enforceRateLimit } from './rateLimit';

/*
 * What someone wrote for Claude so that they don't have to explain it in every chat: about themself (without a
 * `spaceId`) and a brief for each space. It shapes how Claude works, so Claude can only suggest a change here. The text
 * itself changes when the person accepts it in the app.
 */

const MOST_WAITING = 10;
export const MOST_REASON = 300;
/** The space itself knows how its brief begins, so that lists don't read whole briefs. */
const START = 300;

export const contextOf = (ctx: QueryCtx, ownerId: string, spaceId: string | undefined) =>
  ctx.db.query('claudeContext').withIndex('by_owner_space', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId)).unique();
const waitingOf = (ctx: QueryCtx, ownerId: string) => ctx.db.query('contextSuggestions').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).take(MOST_WAITING * 2);
const ownSpace = (ctx: QueryCtx, ownerId: string, spaceId: string) => ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', spaceId)).first();
const mostFor = (spaceId: string | undefined) => (spaceId === undefined ? CONTEXT_CHARS.me : CONTEXT_CHARS.space);

async function write(ctx: MutationCtx, ownerId: string, spaceId: string | undefined, text: string): Promise<number> {
  const old = await contextOf(ctx, ownerId, spaceId);
  const updatedAt = Math.max(Date.now(), (old?.updatedAt ?? 0) + 1);
  if (old) await ctx.db.patch(old._id, { text, updatedAt });
  else await ctx.db.insert('claudeContext', { ownerId, spaceId, text, updatedAt });
  if (spaceId !== undefined) {
    const space = await ownSpace(ctx, ownerId, spaceId);
    const brief = text.trim().slice(0, START) || undefined;
    if (space && space.brief !== brief) await ctx.db.patch(space._id, { brief });
  }
  return updatedAt;
}

/** How many wait, as a number of its own: the app asks for it often, and the suggestions can be long. */
const countRow = (ctx: QueryCtx, ownerId: string) => ctx.db.query('ownedCounts').withIndex('by_owner_kind', (q) => q.eq('ownerId', ownerId).eq('kind', 'contextSuggestions')).unique();
export const waitingCount = async (ctx: QueryCtx, ownerId: string): Promise<number> => (await countRow(ctx, ownerId))?.count ?? 0;
async function recount(ctx: MutationCtx, ownerId: string): Promise<void> {
  const [row, all] = await Promise.all([countRow(ctx, ownerId), waitingOf(ctx, ownerId)]);
  if (row) await ctx.db.patch(row._id, { count: all.length, countedAt: Date.now() });
  else await ctx.db.insert('ownedCounts', { ownerId, kind: 'contextSuggestions', count: all.length, countedAt: Date.now() });
}

/** Whether it was still waiting. */
export async function withdraw(ctx: MutationCtx, ownerId: string, id: string): Promise<boolean> {
  const at = ctx.db.normalizeId('contextSuggestions', id);
  const row = at && (await ctx.db.get(at));
  if (!row || row.ownerId !== ownerId) return false;
  await ctx.db.delete(row._id);
  await recount(ctx, ownerId);
  return true;
}

/** A space goes with its brief and what was suggested for it. */
export async function deleteContextOf(ctx: MutationCtx, ownerId: string, spaceId: string): Promise<void> {
  const brief = await contextOf(ctx, ownerId, spaceId);
  if (brief) await ctx.db.delete(brief._id);
  const rows = (await waitingOf(ctx, ownerId)).filter((s) => s.spaceId === spaceId);
  for (const row of rows) await ctx.db.delete(row._id);
  if (rows.length) await recount(ctx, ownerId);
}

/* From Claude */

export const suggest = changes('suggestContext', { space_id: v.optional(v.string()), text: v.string(), replaces: v.optional(v.string()), reason: v.string() }, async (ctx, who, a) => {
  const { ownerId, connection } = who;
  const space = a.space_id === undefined ? null : await ownSpace(ctx, ownerId, a.space_id);
  if (a.space_id !== undefined && !space) refuse(`There is no space with the id "${a.space_id}" among the user’s own spaces. Ids come from list_spaces.`);
  const where = space ? `the brief of "${space.name}"` : 'what the user wrote about themself';
  const text = a.text.trim();
  const replaces = a.replaces?.trim() || undefined;
  const now = (await contextOf(ctx, ownerId, a.space_id))?.text ?? '';
  const after = putIn(now, text, replaces);
  if (after === null) return refuse(`"replaces" must be copied exactly from ${where}, and stand there only once. get_context shows the text.`);
  if (after.length > mostFor(a.space_id)) refuse(`With this it would have ${after.length} characters, and ${where} holds ${mostFor(a.space_id)}. Suggest something shorter, or a shorter version of a passage with "replaces".`);
  if (!replaces && now.includes(text)) refuse(`This already stands in ${where}.`);
  const waiting = await waitingOf(ctx, ownerId);
  if (waiting.some((s) => s.spaceId === a.space_id && s.text === text)) refuse('The same suggestion is already waiting for the user.');
  if (waiting.length >= MOST_WAITING) refuse(`${MOST_WAITING} suggestions are already waiting. The user has to answer some of them first: in beRuang, Settings > Claude.`);
  const id = await ctx.db.insert('contextSuggestions', { ownerId, connectionId: connection._id, clientName: connection.clientName, spaceId: a.space_id, text, replaces, reason: a.reason.trim(), createdAt: Date.now() });
  await recount(ctx, ownerId);
  const action = await record(ctx, who, who.callHash, { tool: 'suggest_context_update', targetKind: 'context', targetId: String(id), spaceId: a.space_id ?? '', title: space?.name ?? '' });
  return {
    text: `Suggested for ${where}. Nothing has changed yet: the user accepts, edits or rejects it in beRuang, under Settings > Claude.\nAction id: ${action} (undo_last_change withdraws it while it waits).`,
    about: { action_id: String(action), waiting_for_user: true, space_id: a.space_id },
  };
});

/* For the app */

const shown = (s: Doc<'contextSuggestions'>, name: string | null) => ({
  id: String(s._id), spaceId: s.spaceId ?? null, spaceName: name, text: s.text, replaces: s.replaces ?? '', reason: s.reason, clientName: s.clientName, createdAt: s.createdAt,
});

/** One text, asked for only while its box is open. Null for a space of someone else. */
export const get = query({
  args: { sessionToken: v.optional(v.string()), spaceId: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user || (spaceId !== undefined && !(await ownSpace(ctx, user.userId, spaceId)))) return null;
    const row = await contextOf(ctx, user.userId, spaceId);
    return { text: row?.text ?? '', updatedAt: row?.updatedAt ?? 0 };
  },
});

/** What Claude suggested and nobody answered yet: all of it, or only for one space. */
export const waiting = query({
  args: { sessionToken: v.optional(v.string()), spaceId: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user) return null;
    const rows = (await waitingOf(ctx, user.userId)).filter((s) => spaceId === undefined || s.spaceId === spaceId);
    return Promise.all(rows.map(async (s) => shown(s, s.spaceId === undefined ? null : (await ownSpace(ctx, user.userId, s.spaceId))?.name ?? '')));
  },
});

/** `base` is the version the person started from. When it is another one by now, they get to see that instead of losing it. */
export const set = mutation({
  args: { sessionToken: v.string(), spaceId: v.optional(v.string()), text: v.string(), base: v.number() },
  handler: async (ctx, { sessionToken, spaceId, text, base }): Promise<{ saved: boolean; text: string; updatedAt: number }> => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    if (spaceId !== undefined && !(await ownSpace(ctx, userId, spaceId))) throw new ConvexError('Space not found.');
    const old = await contextOf(ctx, userId, spaceId);
    const clean = text.slice(0, mostFor(spaceId));
    if ((old?.text ?? '') === clean) return { saved: true, text: clean, updatedAt: old?.updatedAt ?? 0 };
    if ((old?.updatedAt ?? 0) !== base) return { saved: false, text: old?.text ?? '', updatedAt: old?.updatedAt ?? 0 };
    return { saved: true, text: clean, updatedAt: await write(ctx, userId, spaceId, clean) };
  },
});

/** `changed`: the passage to replace isn't there any more. `full`: there is no room for it. Then it keeps waiting. */
type Decided = { status: 'accepted'; before: string; updatedAt: number } | { status: 'rejected' | 'changed' | 'full' | 'gone' };

/** The only way a suggestion gets into the text. `text` is what the person made of it. */
export const decide = mutation({
  args: { sessionToken: v.string(), id: v.id('contextSuggestions'), accept: v.boolean(), text: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, id, accept, text }): Promise<Decided> => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    const row = await ctx.db.get(id);
    if (!row || row.ownerId !== userId) return { status: 'gone' };
    if (!accept) {
      await withdraw(ctx, userId, String(id));
      return { status: 'rejected' };
    }
    const before = (await contextOf(ctx, userId, row.spaceId))?.text ?? '';
    const after = putIn(before, (text ?? row.text).trim(), row.replaces);
    if (after === null) return { status: 'changed' };
    if (after.length > mostFor(row.spaceId)) return { status: 'full' };
    const updatedAt = await write(ctx, userId, row.spaceId, after);
    await withdraw(ctx, userId, String(id));
    return { status: 'accepted', before, updatedAt };
  },
});
