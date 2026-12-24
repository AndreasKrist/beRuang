import { ConvexError, v } from 'convex/values';
import { internalMutation, mutation, query } from './_generated/server';
import { requireSessionUser } from './auth';
import { mustReachDesign, reachDesign } from './designAccess';
import { addOp, liveOf, logAfter } from './designLog';
import { claimImages } from './designs';
import { enforceRateLimit } from './rateLimit';
import { picturesAround } from './storageUse';

/*
 * Editing a design together: small changes in one order for everyone, and who is there. Each call checks the
 * session and whether this person may still edit, so taking someone's access away works at once.
 */

export const MAX_PATCH_CHARS = 700_000;
const MAX_PEERS = 40;
/** Tabs that said nothing for this long are gone. */
const GONE_MS = 45_000;

const place = { sessionToken: v.string(), designId: v.string(), shareToken: v.optional(v.string()) };
const okId = (id: string): boolean => /^[\w-]{6,64}$/.test(id);

export const push = mutation({
  args: { ...place, clientId: v.string(), opId: v.string(), patch: v.string(), images: v.optional(v.array(v.id('_storage'))), last: v.optional(v.boolean()) },
  handler: async (ctx, { sessionToken, designId, shareToken, clientId, opId, patch, images = [], last }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `design-ops:${user.userId}`, 900, 60_000);
    if (!okId(clientId) || !okId(opId)) throw new ConvexError('Invalid design.');
    if (patch.length > MAX_PATCH_CHARS) return { ok: false as const, reason: 'too-large' as const };
    let name: unknown;
    try { if (!patch.startsWith('{')) throw new Error(); ({ name } = JSON.parse(patch) as { name?: unknown }); } catch { throw new ConvexError('Invalid design.'); }
    const { design, spaceOwnerId, guest } = await mustReachDesign(ctx, user.userId, designId, shareToken, 'edit');
    // The answer got lost and the same change came again.
    const known = await ctx.db.query('designOps').withIndex('by_owner_design_op', (q) => q.eq('ownerId', spaceOwnerId).eq('designId', designId).eq('opId', opId)).first();
    if (known) return { ok: true as const, seq: known.seq, missing: [] };

    const fresh = [...new Set(images)].filter((i) => !design.imageStorageIds.includes(i)).slice(0, 50);
    const missing = fresh.length ? await claimImages(ctx, user, spaceOwnerId, design.spaceId, fresh, guest ? await picturesAround(ctx, design) : undefined) : [];
    const claimed = fresh.filter((i) => !missing.includes(i));
    const now = Date.now();
    // Everything that lists designs reads this row again when it changes, so it isn't written for every change.
    const renamed = typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 120) } : {};
    if (claimed.length || 'name' in renamed || now - design.updatedAt > 5 * 60_000) await ctx.db.patch(design._id, { updatedAt: now, ...renamed, ...(claimed.length ? { imageStorageIds: [...design.imageStorageIds, ...claimed] } : {}) });
    const seq = await addOp(ctx, spaceOwnerId, designId, await liveOf(ctx, spaceOwnerId, designId), { clientId, opId, patch, last, ...(claimed.length ? { images: claimed } : {}) });
    return { ok: true as const, seq, missing };
  },
});

/** Everything after a number, as a live query. Null when this person can't edit the design any more, or it is gone. */
export const changes = query({
  args: { ...place, after: v.number() },
  handler: async (ctx, { sessionToken, designId, shareToken, after }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, designId, shareToken, 'edit');
    if (!found) return null;
    const live = await liveOf(ctx, found.spaceOwnerId, designId);
    const ops = live && live.seq > after ? await logAfter(ctx, found.spaceOwnerId, designId, after).take(200) : [];
    return { seq: live?.seq ?? 0, ops: ops.map((o) => ({ seq: o.seq, clientId: o.clientId, opId: o.opId, patch: o.patch ?? null })) };
  },
});

const vPoint = v.array(v.number());
/** Where someone is: sent a few times a second while they move, and now and then to say they are still here. */
export const here = mutation({
  args: {
    ...place, clientId: v.string(), pageId: v.string(),
    /** x and y on the page, or empty when the pointer left it. */
    cursor: vPoint, selection: v.array(v.string()), editing: v.optional(v.string()),
  },
  handler: async (ctx, { sessionToken, designId, shareToken, clientId, pageId, cursor, selection, editing }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    if (!okId(clientId)) throw new ConvexError('Invalid design.');
    const found = await reachDesign(ctx, user.userId, designId, shareToken, 'edit');
    if (!found) return;
    const now = Date.now();
    const peers = await ctx.db.query('designPeers').withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId)).collect();
    const mine = peers.find((p) => p.clientId === clientId);
    if (mine && mine.userId !== user.userId) return;
    // A script that sends hundreds a second gets no further than a person would.
    if (mine && now - mine.seenAt < 60) return;
    const fields = {
      name: user.name.slice(0, 60), pageId: pageId.slice(0, 64), cursor: cursor.length === 2 && cursor.every((n) => Number.isFinite(n)) ? cursor.map((n) => Math.round(n)) : [],
      selection: selection.slice(0, 20).map((s) => s.slice(0, 64)), editing: editing?.slice(0, 64), seenAt: now,
    };
    if (mine) { await ctx.db.patch(mine._id, fields); return; }
    const gone = peers.filter((p) => p.seenAt < now - GONE_MS);
    for (const p of gone) await ctx.db.delete(p._id);
    if (peers.length - gone.length < MAX_PEERS) await ctx.db.insert('designPeers', { ownerId: found.spaceOwnerId, designId, clientId, userId: user.userId, ...fields });
  },
});

export const people = query({
  args: place,
  handler: async (ctx, { sessionToken, designId, shareToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, designId, shareToken, 'edit');
    if (!found) return [];
    const rows = await ctx.db.query('designPeers').withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId)).collect();
    // Who they are by account stays on the server; a name and a tab are enough.
    return rows.filter((p) => p.seenAt > Date.now() - GONE_MS).map((p) => ({ clientId: p.clientId, name: p.name, pageId: p.pageId, cursor: p.cursor, selection: p.selection, editing: p.editing ?? null, seenAt: p.seenAt }));
  },
});

export const leave = mutation({
  args: { sessionToken: v.string(), clientId: v.string() },
  handler: async (ctx, { sessionToken, clientId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const rows = await ctx.db.query('designPeers').withIndex('by_clientId', (q) => q.eq('clientId', clientId)).collect();
    for (const p of rows) if (p.userId === userId) await ctx.db.delete(p._id);
  },
});

/** Tabs that closed without a word, and changes the full design has had for a while. */
export const clean = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const p of await ctx.db.query('designPeers').withIndex('by_seenAt', (q) => q.lt('seenAt', Date.now() - 5 * 60_000)).take(500)) await ctx.db.delete(p._id);
    for (const live of await ctx.db.query('designLive').withIndex('by_updatedAt', (q) => q.gt('updatedAt', Date.now() - 24 * 60 * 60_000).lt('updatedAt', Date.now() - 10 * 60_000)).take(200)) {
      const old = await ctx.db.query('designOps').withIndex('by_owner_design_seq', (q) => q.eq('ownerId', live.ownerId).eq('designId', live.designId).lte('seq', live.savedSeq)).take(20);
      for (const op of old) await ctx.db.delete(op._id);
    }
  },
});
