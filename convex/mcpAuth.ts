import { ConvexError, v } from 'convex/values';
import { ABILITIES, mayClaude, type ClaudeAbility } from '../src/utils/claudeMay';
import { isZone } from '../src/utils/zones';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { mcpUrl, WRITE, type McpScope } from './oauthRules';
import { isPrimaryOwnerEmail, isRestrictedTestAccount } from './plansHelper';
import { enforceRateLimit } from './rateLimit';

/*
 * Who is behind a token of a connected program, and which programs someone let in. Every question and change that comes
 * from Claude goes through `requireMcpUser`: it is to tokens what `requireSessionUser` is to the app.
 */

const EVERYONE = 'claudeConnector';
const TOUCH_MS = 10 * 60_000;
const MOST_CONNECTIONS = 20;
export const HOME_ZONE = 'Asia/Jakarta';

/** For the owner, test accounts and people it was turned on for. A switch in `appSettings` opens it to everyone. */
export async function mayConnect(ctx: QueryCtx, user: Pick<Doc<'users'>, 'email' | 'emailVerified' | 'isTestAccount' | 'claudeConnector'>): Promise<boolean> {
  if (user.claudeConnector !== undefined) return user.claudeConnector;
  if (isRestrictedTestAccount(user) || (user.emailVerified === true && isPrimaryOwnerEmail(user.email))) return true;
  const row = await ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', EVERYONE)).first();
  return row?.boolValue === true;
}

/** The same people `requireSessionUser` refuses can't be reached with a token either. */
export async function livingUser(ctx: QueryCtx, ownerId: string): Promise<Doc<'users'> | null> {
  const id = ctx.db.normalizeId('users', ownerId);
  const user = id && (await ctx.db.get(id));
  if (!user || user.suspendedAt || (user.mustConfirmEmail === true && user.emailVerified !== true)) return null;
  return (await mayConnect(ctx, user)) ? user : null;
}

export interface McpUser { ownerId: string; user: Doc<'users'>; connection: Doc<'mcpConnections'> }

/** Throws `UNAUTHORIZED` or `INSUFFICIENT_SCOPE`. Takes the hash: the token itself never gets further than the request. */
export async function requireMcpUser(ctx: QueryCtx, tokenHash: string, scope: McpScope | null): Promise<McpUser> {
  const token = tokenHash ? await ctx.db.query('mcpTokens').withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash)).unique() : null;
  if (!token || token.kind !== 'access' || token.expiresAt <= Date.now()) throw new ConvexError('UNAUTHORIZED');
  const connection = await ctx.db.get(token.connectionId);
  if (!connection || connection.revokedAt || connection.ownerId !== token.ownerId) throw new ConvexError('UNAUTHORIZED');
  const user = await livingUser(ctx, token.ownerId);
  if (!user) throw new ConvexError('UNAUTHORIZED');
  if (scope && !connection.scopes.includes(scope)) throw new ConvexError('INSUFFICIENT_SCOPE');
  return { ownerId: token.ownerId, user, connection };
}

/** The zone someone lives in: that of the morning email follows them while it is on, otherwise the browser that connected Claude. */
export async function zoneOf(ctx: QueryCtx, { user, connection }: McpUser): Promise<string> {
  const morning = await ctx.db.query('morningMails').withIndex('by_userId', (q) => q.eq('userId', user._id)).unique();
  const zones = [morning?.nextAt !== undefined ? morning.timeZone : undefined, connection.timeZone, morning?.timeZone];
  return zones.find((z): z is string => Boolean(z && isZone(z))) ?? HOME_ZONE;
}

type Admission = { ok: true; lang: 'en' | 'id'; mayWrite: boolean } | { ok: false; why: 'unauthorized' | 'scope' } | { ok: false; why: 'busy'; message: string };

/** Asked once for every request, before anything is read: who is it, and isn't it too much? Answers instead of throwing, so that the count stays. */
export const admit = internalMutation({
  args: { tokenHash: v.string(), scope: v.union(v.literal('beruang.read'), v.literal('beruang.notes.write'), v.null()), as: v.union(v.literal('read'), v.literal('note'), v.literal('change')) },
  handler: async (ctx, { tokenHash, scope, as }): Promise<Admission> => {
    let who: McpUser;
    try {
      who = await requireMcpUser(ctx, tokenHash, scope);
    } catch (err) {
      return { ok: false, why: (err as ConvexError<string>).data === 'INSUFFICIENT_SCOPE' ? 'scope' : 'unauthorized' };
    }
    const { connection, user } = who;
    const mayWrite = connection.scopes.includes(WRITE);
    try {
      if (as === 'change' && mayWrite) await enforceRateLimit(ctx, `mcp:change:${connection._id}`, 120, 60 * 60_000);
      else if (as === 'note') await enforceRateLimit(ctx, `mcp:write:${connection._id}`, 30, 60 * 60_000);
      else await enforceRateLimit(ctx, `mcp:read:${connection._id}`, 120, 60_000);
    } catch (err) {
      return { ok: false, why: 'busy', message: (err as ConvexError<string>).data };
    }
    const now = Date.now();
    if (now - (connection.lastUsedAt ?? 0) > TOUCH_MS) await ctx.db.patch(connection._id, { lastUsedAt: now });
    return { ok: true, lang: user.language ?? 'en', mayWrite };
  },
});

export const living = async (ctx: QueryCtx, ownerId: string): Promise<Doc<'mcpConnections'>[]> =>
  (await ctx.db.query('mcpConnections').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).order('desc').take(100))
    .filter((c) => !c.revokedAt && c.expiresAt > Date.now());

/** Ends a connection at once. Its tokens lead to nothing from then on, and the daily cleanup removes them. */
export async function endConnection(ctx: MutationCtx, id: Id<'mcpConnections'>): Promise<void> {
  const row = await ctx.db.get(id);
  if (row && !row.revokedAt) await ctx.db.patch(id, { revokedAt: Date.now() });
}

/** Together with every session: a new password, a suspended account, "sign out everywhere". */
export async function endConnections(ctx: MutationCtx, ownerId: string): Promise<void> {
  for (const c of await living(ctx, ownerId)) await endConnection(ctx, c._id);
}

/** Makes room for a new one: whatever was used longest ago goes. */
export async function makeRoom(ctx: MutationCtx, ownerId: string): Promise<void> {
  const now = await living(ctx, ownerId);
  const last = (c: Doc<'mcpConnections'>) => c.lastUsedAt ?? c.createdAt;
  for (const c of now.sort((a, b) => last(b) - last(a)).slice(MOST_CONNECTIONS - 1)) await endConnection(ctx, c._id);
}

/** For Settings, and for the button on a task: is Claude connected? */
export const status = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const session = await requireSessionUser(ctx, sessionToken).catch(() => null);
    const user = session && (await ctx.db.get(session.userDocId));
    if (!user) return null;
    if (!(await mayConnect(ctx, user))) return { available: false, url: '', connections: [], may: null };
    return {
      available: true,
      url: mcpUrl(),
      may: Object.fromEntries(ABILITIES.map((a) => [a, mayClaude(user.claudeMay, a)])) as Record<ClaudeAbility, boolean>,
      connections: (await living(ctx, session.userId)).map((c) => ({
        id: String(c._id), name: c.clientName, host: c.host, scopes: c.scopes, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt ?? null,
      })),
    };
  },
});

/** What Claude may do from now on, for every connection of this person. */
export const setMay = mutation({
  args: { sessionToken: v.string(), ability: v.string(), on: v.boolean() },
  handler: async (ctx, { sessionToken, ability, on }) => {
    const { userId, userDocId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    const user = await ctx.db.get(userDocId);
    if (!user || !(ABILITIES as string[]).includes(ability)) return;
    await ctx.db.patch(userDocId, { claudeMay: { ...user.claudeMay, [ability]: on } });
  },
});

export const disconnect = mutation({
  args: { sessionToken: v.string(), id: v.id('mcpConnections') },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const row = await ctx.db.get(id);
    if (row && row.ownerId === user.userId) await endConnection(ctx, id);
  },
});

/** From the command line: `npx convex run mcpAuth:allow '{"email":"…","on":true}'`, or without an email for everyone. */
export const allow = internalMutation({
  args: { email: v.optional(v.string()), on: v.boolean() },
  handler: async (ctx, { email, on }) => {
    if (email) {
      const user = await ctx.db.query('users').withIndex('by_email', (q) => q.eq('email', email.trim().toLowerCase())).first();
      if (!user) throw new ConvexError('User not found.');
      await ctx.db.patch(user._id, { claudeConnector: on });
      return;
    }
    const row = await ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', EVERYONE)).first();
    if (row) await ctx.db.patch(row._id, { boolValue: on, updatedAt: Date.now() });
    else await ctx.db.insert('appSettings', { key: EVERYONE, boolValue: on, updatedAt: Date.now() });
  },
});
