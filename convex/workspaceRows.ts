import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { query, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { cardRows, connectionRows, drawingRows, noteRows, quoteRows, spaceRows, thoughtRows, todoRows } from './workspaceShape';

/*
 * The workspace in pieces. One query for everything read the whole account again after every save, so one sentence cost
 * as much as all notes together. Here each kind has a query of its own, and the app asks for a kind in parts: all rows
 * made after one moment up to another (`src/store/workspaceParts.ts` chooses them). A save then only reads the part it
 * is in. Whatever the moments are, the parts together are always everything, so choosing them badly costs reading, never data.
 */

const args = { sessionToken: v.optional(v.string()), after: v.optional(v.number()), upTo: v.optional(v.number()) };
type Args = { sessionToken?: string; after?: number; upTo?: number };
type Kind = 'thoughts' | 'notes' | 'todos' | 'canvasItems' | 'drawings' | 'commonplace' | 'connections';
/** What a guest of a shared space sees of it. Old notes and quotes stay with their owner. */
type SharedKind = Exclude<Kind, 'notes' | 'commonplace'>;

/** Null when nobody is signed in, like every other question about the workspace. */
const whoAsks = (ctx: QueryCtx, sessionToken?: string) => requireSessionUser(ctx, sessionToken).catch(() => null);

const own = <K extends Kind>(ctx: QueryCtx, kind: K, ownerId: string, { after, upTo }: Args) =>
  ctx.db.query(kind as Kind)
    .withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId).gt('_creationTime', after ?? -Infinity).lte('_creationTime', upTo ?? Infinity))
    .collect() as unknown as Promise<Doc<K>[]>;

/** The spaces others share with this person, and only those: never anything else of their owners. */
async function sharedSpaces(ctx: QueryCtx, userId: string): Promise<Doc<'spaces'>[]> {
  const memberships = await ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId)).collect();
  const spaces = await Promise.all(memberships.map((m) =>
    ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('clientId', m.spaceClientId)).first()));
  return spaces.filter((s) => s !== null);
}

async function withShared<K extends SharedKind>(ctx: QueryCtx, kind: K, userId: string, range: Args) {
  const [mine, spaces] = await Promise.all([own(ctx, kind, userId, range), sharedSpaces(ctx, userId)]);
  const theirs = await Promise.all(spaces.map((s) =>
    ctx.db.query(kind as SharedKind)
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', s.ownerId!).eq('spaceId', s.clientId)
        .gt('_creationTime', range.after ?? -Infinity).lte('_creationTime', range.upTo ?? Infinity))
      .collect() as unknown as Promise<Doc<K>[]>));
  return { docs: [...mine, ...theirs.flat()], shared: new Set(spaces.map((s) => s.clientId)) };
}

/** `at` says when each row was made, for choosing the parts. */
const part = <R>(docs: { _creationTime: number }[], rows: R[], skipped: number) =>
  // Rows and moments only belong together when nothing was left out. Without them a part just isn't divided.
  ({ rows, at: skipped ? [] : docs.map((d) => d._creationTime), skipped });

export const spaces = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const user = await whoAsks(ctx, sessionToken);
    if (!user) return null;
    const [mine, shared] = await Promise.all([
      ctx.db.query('spaces').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
      sharedSpaces(ctx, user.userId),
    ]);
    const skipped = { count: 0 };
    return { rows: spaceRows([...mine, ...shared], new Set(shared.map((s) => s.clientId)), skipped), skipped: skipped.count };
  },
});

export const thoughts = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const { docs, shared } = await withShared(ctx, 'thoughts', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, await thoughtRows(ctx, docs, shared, skipped, user.userId), skipped.count);
  },
});

export const todos = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const { docs } = await withShared(ctx, 'todos', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, todoRows(docs, skipped, user.userId), skipped.count);
  },
});

export const canvasItems = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const { docs } = await withShared(ctx, 'canvasItems', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, await cardRows(ctx, docs, skipped, user.userId), skipped.count);
  },
});

export const drawings = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const { docs } = await withShared(ctx, 'drawings', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, drawingRows(docs, skipped), skipped.count);
  },
});

export const connections = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const { docs } = await withShared(ctx, 'connections', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, connectionRows(docs, skipped), skipped.count);
  },
});

export const notes = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const docs = await own(ctx, 'notes', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, noteRows(docs, skipped), skipped.count);
  },
});

export const commonplace = query({
  args,
  handler: async (ctx, a) => {
    const user = await whoAsks(ctx, a.sessionToken);
    if (!user) return null;
    const docs = await own(ctx, 'commonplace', user.userId, a);
    const skipped = { count: 0 };
    return part(docs, quoteRows(docs, skipped), skipped.count);
  },
});
