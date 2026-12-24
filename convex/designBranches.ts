import { ConvexError, v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser, type SessionUser } from './auth';
import { findDesign, mustReachDesign, reachDesign } from './designAccess';
import { coverOf, setCover } from './designCovers';
import { claimImages, deleteDesign, MAX_DESIGN_CHARS, MAX_PART_CHARS, resolvePlanForOwner } from './designs';
import { collectFontFamilies } from './fontCleanup';
import { storageLimitError } from './plansHelper';
import { enforceRateLimit } from './rateLimit';
import { branchBytes, textBytes } from './storageUse';

/*
 * Branches: a copy of a design to try something in, which can be merged back. A branch is a design of its own with
 * `branchOf` set, so opening, saving, editing together, comments and versions all work the same way in it, and
 * `reachDesign` lets in exactly the people who may do the same with the design it belongs to. Next to it is kept
 * what the design looked like when it was branched off: merging needs that to see who changed what.
 */

const MOST_BRANCHES = 20;
const place = { sessionToken: v.string(), shareToken: v.optional(v.string()) };

const limitWrites = (ctx: MutationCtx, user: SessionUser) => enforceRateLimit(ctx, `design-branch:${user.userId}`, user.isTestAccount ? 10 : 30, 60_000);
const branchesOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designs').withIndex('by_owner_branchOf', (q) => q.eq('ownerId', ownerId).eq('branchOf', designId)).take(MOST_BRANCHES * 2);
const baseOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designBranchBases').withIndex('by_owner_design_part', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).collect();

/** The branch with this id, for someone who may edit it. */
async function mustReachBranch(ctx: QueryCtx, user: SessionUser, id: string, shareToken?: string): Promise<{ branch: Doc<'designs'>; ownerId: string }> {
  const { design, spaceOwnerId } = await mustReachDesign(ctx, user.userId, id, shareToken, 'edit');
  if (!design.branchOf) throw new ConvexError('That branch is gone.');
  return { branch: design, ownerId: spaceOwnerId };
}

/** The design and all its branches, whichever of them is open. */
export const list = query({
  args: { ...place, designId: v.string() },
  handler: async (ctx, { sessionToken, shareToken, designId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, designId, shareToken, 'edit');
    if (!found) return null;
    const mainId = found.design.branchOf ?? designId;
    const main = found.design.branchOf ? await findDesign(ctx, found.spaceOwnerId, mainId) : found.design;
    if (!main) return null;
    const rows = await branchesOf(ctx, found.spaceOwnerId, mainId);
    return {
      main: { id: mainId, name: main.name, updatedAt: main.updatedAt },
      branches: rows.sort((a, b) => b.createdAt - a.createdAt).map((d) => ({ id: d.clientId, name: d.branchName ?? 'Branch', by: d.branchBy ?? '', createdAt: d.createdAt, updatedAt: d.updatedAt, mergedAt: d.mergedAt ?? null })),
    };
  },
});

/** Starts a branch from the design as the person who asks sees it right now. */
export const create = mutation({
  args: { ...place, designId: v.string(), id: v.string(), name: v.string(), parts: v.array(v.string()), imageStorageIds: v.array(v.id('_storage')) },
  handler: async (ctx, { sessionToken, shareToken, designId, id, name, parts, imageStorageIds }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    if (!/^[\w-]{6,64}$/.test(id)) throw new ConvexError('Invalid design.');
    if (!parts.length || parts.some((p) => p.length > MAX_PART_CHARS) || parts.reduce((n, p) => n + p.length, 0) > MAX_DESIGN_CHARS) throw new ConvexError('This design is too large for a branch.');
    const { design: main, spaceOwnerId: ownerId, guest } = await mustReachDesign(ctx, user.userId, designId, shareToken, 'edit');
    if (main.branchOf) throw new ConvexError('Start a new branch from the main design.');
    // The answer got lost and the same branch came again.
    const known = await findDesign(ctx, ownerId, id);
    if (known) { if (known.branchOf === designId) return { id }; throw new ConvexError('Invalid design.'); }
    if ((await branchesOf(ctx, ownerId, designId)).length >= MOST_BRANCHES) throw new ConvexError('A design can have 20 branches. Delete one that you no longer need.');

    const plan = await resolvePlanForOwner(ctx, ownerId, user);
    const size = textBytes(parts) * 2;
    if (plan.limits.maxStorageMb !== null) {
      const files = await ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).collect();
      const used = files.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, ownerId);
      if (used + size > plan.limits.maxStorageMb * 1024 * 1024) throw new ConvexError(storageLimitError(plan));
    }
    const images = [...new Set(imageStorageIds)].slice(0, 500);
    const missing = await claimImages(ctx, user, ownerId, main.spaceId, images, guest ? main.imageStorageIds : undefined);
    const now = Date.now();
    await ctx.db.insert('designs', {
      ownerId, clientId: id, spaceId: main.spaceId, name: main.name, revision: 1, saveId: id, imageStorageIds: images.filter((i) => !missing.includes(i)), fontFamilies: collectFontFamilies(parts.join('')),
      createdAt: now, updatedAt: now, branchOf: designId, branchName: name.trim().slice(0, 80) || 'Branch', branchBy: user.name.slice(0, 60), branchBytes: size,
    });
    await setCover(ctx, ownerId, id, await coverOf(ctx, main));
    for (const [part, data] of parts.entries()) {
      await ctx.db.insert('designParts', { ownerId, designId: id, part, data });
      await ctx.db.insert('designBranchBases', { ownerId, designId: id, part, data });
    }
    return { id };
  },
});

/** What the design looked like when this branch was made. */
export const base = query({
  args: { ...place, id: v.string() },
  handler: async (ctx, { sessionToken, shareToken, id }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, id, shareToken, 'edit');
    if (!found?.design.branchOf) return null;
    return { mainId: found.design.branchOf, mergedAt: found.design.mergedAt ?? null, parts: (await baseOf(ctx, found.spaceOwnerId, id)).map((p) => p.data) };
  },
});

export const rename = mutation({
  args: { ...place, id: v.string(), name: v.string() },
  handler: async (ctx, { sessionToken, shareToken, id, name }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const { branch } = await mustReachBranch(ctx, user, id, shareToken);
    const next = name.trim().slice(0, 80);
    if (next) await ctx.db.patch('designs', branch._id, { branchName: next });
  },
});

/** Notes that a branch went into the design. Two people merging the same one at once: only the first counts. */
export const merged = mutation({
  args: { ...place, id: v.string() },
  handler: async (ctx, { sessionToken, shareToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const { branch } = await mustReachBranch(ctx, user, id, shareToken);
    if (branch.mergedAt) return { first: false, at: null };
    const at = Date.now();
    await ctx.db.patch('designs', branch._id, { mergedAt: at });
    return { first: true, at };
  },
});

/** The merge of that moment was undone, so the branch can be merged again. A later merge by someone else stays. */
export const unmerged = mutation({
  args: { ...place, id: v.string(), at: v.number() },
  handler: async (ctx, { sessionToken, shareToken, id, at }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await reachDesign(ctx, user.userId, id, shareToken, 'edit');
    if (found?.design.branchOf && found.design.mergedAt === at) await ctx.db.patch('designs', found.design._id, { mergedAt: undefined });
  },
});

/** Takes a branch away. Like deleting a design, that is for the people in the space, not for guests with a link. */
export const remove = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await reachDesign(ctx, user.userId, id, undefined, 'edit');
    if (!found?.design.branchOf) return;
    await deleteDesign(ctx, found.spaceOwnerId, id);
  },
});

/** Takes away one branch of a design that was deleted. */
export const purge = internalMutation({
  args: { ownerId: v.string(), id: v.string() },
  handler: async (ctx, { ownerId, id }): Promise<void> => {
    const branch = await findDesign(ctx, ownerId, id);
    if (branch?.branchOf) await deleteDesign(ctx, ownerId, id);
  },
});
