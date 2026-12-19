import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireSessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';
import { isInviteUsable, needsNewInviteToken } from './sharingRules';

const DAY_MS = 24 * 60 * 60 * 1000;

function makeInviteToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Returns sharing status (invite link + members) for a space owned by the caller. */
export const getSpaceSharing = query({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', user.userId).eq('clientId', spaceId))
      .first();
    if (!ownedSpace) return null;

    const [invite, members] = await Promise.all([
      ctx.db
        .query('spaceInvites')
        .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', user.userId).eq('spaceClientId', spaceId))
        .first(),
      ctx.db
        .query('spaceMembers')
        .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', user.userId).eq('spaceClientId', spaceId))
        .collect(),
    ]);

    return {
      spaceName: ownedSpace.name,
      invite: invite
        ? {
            token: invite.token,
            active: invite.active && (invite.expiresAt === 0 || invite.expiresAt > Date.now()),
            expiresAt: invite.expiresAt,
          }
        : null,
      members: members.map((m) => ({
        id: String(m._id),
        memberUserId: m.memberUserId,
        name: m.memberName,
        email: m.memberEmail,
        joinedAt: m.joinedAt,
      })),
    };
  },
});

/** Owner creates or toggles an invite link for ONE space (expiresInDays: 0 = never expires). */
export const createOrToggleInvite = mutation({
  args: {
    sessionToken: v.string(),
    spaceId: v.string(),
    active: v.boolean(),
    expiresInDays: v.optional(v.number()),
  },
  handler: async (ctx, { sessionToken, spaceId, active, expiresInDays }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `share:${user.userId}`, 30, 60_000);

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', user.userId).eq('clientId', spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Only the space owner can manage sharing.');

    const existing = await ctx.db
      .query('spaceInvites')
      .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', user.userId).eq('spaceClientId', spaceId))
      .first();

    const now = Date.now();
    const days = expiresInDays === undefined ? 0 : Math.max(0, Math.min(365, Math.round(expiresInDays)));
    const nextExpires = days === 0 ? 0 : now + days * DAY_MS;

    if (existing) {
      const nextToken = active && needsNewInviteToken(existing, now) ? makeInviteToken() : existing.token;
      await ctx.db.patch(existing._id, {
        token: nextToken,
        active,
        ...(active ? { expiresAt: nextExpires } : {}),
      });
      return { token: nextToken, active, expiresAt: active ? nextExpires : existing.expiresAt };
    }

    const token = makeInviteToken();
    await ctx.db.insert('spaceInvites', {
      token,
      spaceOwnerId: user.userId,
      spaceClientId: spaceId,
      active,
      expiresAt: nextExpires,
      createdAt: now,
    });
    return { token, active, expiresAt: nextExpires };
  },
});

/** Friend accepts a valid, active, unexpired invite link to join ONE space. */
export const acceptSpaceInvite = mutation({
  args: {
    sessionToken: v.string(),
    token: v.string(),
  },
  handler: async (ctx, { sessionToken, token }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `join:${user.userId}`, 15, 60_000);

    const invite = await ctx.db
      .query('spaceInvites')
      .withIndex('by_token', (q) => q.eq('token', token.trim()))
      .first();

    if (!isInviteUsable(invite, Date.now()) || !invite) {
      throw new ConvexError('This invite link is expired or has been turned off.');
    }

    const space = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) =>
        q.eq('ownerId', invite.spaceOwnerId).eq('clientId', invite.spaceClientId)
      )
      .first();
    if (!space) throw new ConvexError('This invite link is expired or has been turned off.');

    if (invite.spaceOwnerId === user.userId) {
      return { spaceId: invite.spaceClientId, alreadyOwner: true };
    }

    const existingMember = await ctx.db
      .query('spaceMembers')
      .withIndex('by_member_space', (q) =>
        q
          .eq('memberUserId', user.userId)
          .eq('spaceOwnerId', invite.spaceOwnerId)
          .eq('spaceClientId', invite.spaceClientId)
      )
      .first();

    if (!existingMember) {
      await ctx.db.insert('spaceMembers', {
        spaceOwnerId: invite.spaceOwnerId,
        spaceClientId: invite.spaceClientId,
        memberUserId: user.userId,
        memberName: user.name,
        memberEmail: user.email,
        joinedAt: Date.now(),
      });
    }

    return { spaceId: invite.spaceClientId, alreadyOwner: false };
  },
});

/** Owner removes a friend from a shared space (immediately revoking DB read/write access). */
export const removeSpaceMember = mutation({
  args: {
    sessionToken: v.string(),
    spaceId: v.string(),
    memberUserId: v.string(),
  },
  handler: async (ctx, { sessionToken, spaceId, memberUserId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const membership = await ctx.db
      .query('spaceMembers')
      .withIndex('by_member_space', (q) =>
        q
          .eq('memberUserId', memberUserId)
          .eq('spaceOwnerId', user.userId)
          .eq('spaceClientId', spaceId)
      )
      .first();
    if (membership) {
      await ctx.db.delete(membership._id);
    }
  },
});

/** Owner stops all sharing for a space: turns off invite link and removes every member. */
export const stopSharingSpace = mutation({
  args: {
    sessionToken: v.string(),
    spaceId: v.string(),
  },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const [invite, members] = await Promise.all([
      ctx.db
        .query('spaceInvites')
        .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', user.userId).eq('spaceClientId', spaceId))
        .first(),
      ctx.db
        .query('spaceMembers')
        .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', user.userId).eq('spaceClientId', spaceId))
        .collect(),
    ]);
    if (invite) await ctx.db.patch(invite._id, { active: false });
    for (const m of members) await ctx.db.delete(m._id);
  },
});
