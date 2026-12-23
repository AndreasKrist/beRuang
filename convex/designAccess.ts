import { ConvexError } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';

/*
 * Who may do what with a design. Owners and members of the space may do everything. Anyone else needs the
 * share link: with it a signed-in person can comment or edit, as far as the link allows right now.
 */

export const findDesign = (ctx: QueryCtx, ownerId: string, clientId: string) =>
  ctx.db.query('designs').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', clientId)).unique();

/**
 * Resolves the authoritative space owner if the caller owns `spaceId` OR is a member
 * of that shared space (same rules as notes in `workspace.ts`).
 */
export async function resolveSpaceAccess(
  ctx: QueryCtx,
  userId: string,
  spaceId: string
): Promise<{ spaceOwnerId: string; isSharedMember: boolean } | null> {
  const owned = await ctx.db
    .query('spaces')
    .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', spaceId))
    .first();
  if (owned) return { spaceOwnerId: userId, isSharedMember: false };

  const memberships = await ctx.db
    .query('spaceMembers')
    .withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId))
    .collect();
  const match = memberships.find((m) => m.spaceClientId === spaceId);
  if (!match) return null;

  const sharedSpace = await ctx.db
    .query('spaces')
    .withIndex('by_owner_clientId', (q) => q.eq('ownerId', match.spaceOwnerId).eq('clientId', spaceId))
    .first();
  if (!sharedSpace) return null;
  return { spaceOwnerId: match.spaceOwnerId, isSharedMember: true };
}

/**
 * Finds an existing design accessible to `userId`: either owned directly by `userId`
 * or living inside a shared space where `userId` is currently a member.
 */
export async function findAccessibleDesign(
  ctx: QueryCtx,
  userId: string,
  clientId: string
): Promise<{ design: Doc<'designs'>; spaceOwnerId: string; isSharedMember: boolean } | null> {
  const own = await findDesign(ctx, userId, clientId);
  if (own) return { design: own, spaceOwnerId: userId, isSharedMember: false };

  const memberships = await ctx.db
    .query('spaceMembers')
    .withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId))
    .collect();
  for (const m of memberships) {
    const candidate = await findDesign(ctx, m.spaceOwnerId, clientId);
    if (candidate && candidate.spaceId === m.spaceClientId) {
      const spaceExists = await ctx.db
        .query('spaces')
        .withIndex('by_owner_clientId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('clientId', m.spaceClientId))
        .first();
      if (spaceExists) return { design: candidate, spaceOwnerId: m.spaceOwnerId, isSharedMember: true };
    }
  }
  return null;
}

export type ShareAccess = 'view' | 'comment' | 'edit';
const LEVEL: Record<ShareAccess, number> = { view: 0, comment: 1, edit: 2 };
export const SHARE_TOKEN_RE = /^[a-zA-Z0-9_-]{16,96}$/;

/** The design behind a share link, unless the link was taken back or its owner is suspended. */
export async function findSharedDesign(ctx: QueryCtx, token: string): Promise<{ share: Doc<'designShares'>; design: Doc<'designs'>; access: ShareAccess } | null> {
  if (!SHARE_TOKEN_RE.test(token)) return null;
  const share = await ctx.db.query('designShares').withIndex('by_token', (q) => q.eq('token', token)).unique();
  if (!share) return null;
  const ownerId = ctx.db.normalizeId('users', share.ownerId);
  const owner = ownerId && (await ctx.db.get('users', ownerId));
  if (!owner || owner.suspendedAt) return null;
  const design = await findDesign(ctx, share.ownerId, share.designId);
  return design && { share, design, access: share.access ?? 'view' };
}

export interface Reached { design: Doc<'designs'>; spaceOwnerId: string; /** Came in through the share link, not through the space. */ guest: boolean }

/** A design this signed-in person may comment on or edit. The link is looked up every time, so taking it back works at once. */
export async function reachDesign(ctx: QueryCtx, userId: string, designId: string, shareToken: string | undefined, need: ShareAccess): Promise<Reached | null> {
  const own = await findAccessibleDesign(ctx, userId, designId);
  if (own) return { design: own.design, spaceOwnerId: own.spaceOwnerId, guest: false };
  if (!shareToken) return null;
  const shared = await findSharedDesign(ctx, shareToken);
  if (!shared || LEVEL[shared.access] < LEVEL[need]) return null;
  if (shared.share.designId === designId) return { design: shared.design, spaceOwnerId: shared.share.ownerId, guest: true };
  // A link that lets someone edit a design lets them do the same in its branches. Others never hear of those.
  const branch = shared.access === 'edit' ? await findDesign(ctx, shared.share.ownerId, designId) : null;
  return branch?.branchOf === shared.share.designId ? { design: branch, spaceOwnerId: shared.share.ownerId, guest: true } : null;
}

export async function mustReachDesign(ctx: QueryCtx, userId: string, designId: string, shareToken: string | undefined, need: ShareAccess): Promise<Reached> {
  const found = await reachDesign(ctx, userId, designId, shareToken, need);
  if (!found) throw new ConvexError(shareToken ? 'This link doesn’t allow that any more.' : 'That design is gone.');
  return found;
}
