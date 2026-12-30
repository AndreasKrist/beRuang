import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id, TableNames } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { isStaff, limitAdmin, loadManagedUser, logAdmin, mayManage, whyKept } from './adminAccess';
import { requireAdminUser, requirePermission } from './auth';
import { endSessions, sendResetLink, sendVerification } from './authEmail';
import { emailAvailable } from './mail';
import { deleteFont } from './fontCleanup';
import { isBootstrapAdminEmail, isRestrictedTestAccount } from './plansHelper';

/* One account at a time: looking, editing, helping, suspending and deleting. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** What the side panel shows. Counts and settings only: nothing a person wrote is ever returned. */
export const getUserDetail = query({
  args: { sessionToken: v.string(), targetUserId: v.id('users') },
  handler: async (ctx, { sessionToken, targetUserId }) => {
    const actor = await requirePermission(ctx, sessionToken, 'users.view');
    const u = await ctx.db.get('users', targetUserId);
    if (!u) return null;
    const now = Date.now();
    const sessions = await ctx.db.query('sessions').withIndex('by_userId', (q) => q.eq('userId', u._id)).collect();
    const joined = await ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', String(u._id))).take(200);
    const activity = actor.permissions.includes('activity.view')
      ? await ctx.db.query('adminAuditLogs').withIndex('by_targetUserId', (q) => q.eq('targetUserId', u._id)).order('desc').take(8)
      : [];
    return {
      language: u.language ?? null,
      note: u.adminNote ?? '',
      devices: sessions.filter((s) => s.expiresAt > now).length,
      sharedWithThem: joined.length,
      lockedUntil: u.lockedUntil && u.lockedUntil > now ? u.lockedUntil : null,
      suspendedReason: u.suspendedReason ?? '',
      canManage: mayManage(actor, u),
      keptBecause: whyKept(actor, u),
      emailAvailable: emailAvailable(),
      activity: activity.map((a) => ({ id: String(a._id), summary: a.summary, actorEmail: a.actorEmail, createdAt: a.createdAt })),
    };
  },
});

/** Name, language, internal note, and for full admins the email address. */
export const updateUser = mutation({
  args: {
    sessionToken: v.string(),
    targetUserId: v.id('users'),
    name: v.optional(v.string()),
    language: v.optional(v.union(v.literal('en'), v.literal('id'))),
    note: v.optional(v.string()),
    email: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requirePermission(ctx, args.sessionToken, 'users.edit');
    await limitAdmin(ctx, actor);
    const target = await loadManagedUser(ctx, actor, args.targetUserId);
    const changed: string[] = [];

    if (args.name !== undefined && args.name.trim() !== target.name) {
      const name = args.name.trim().slice(0, 80);
      if (!name) throw new ConvexError('Please enter a name.');
      await ctx.db.patch('users', target._id, { name });
      changed.push(`name to "${name}"`);
    }
    if (args.language !== undefined && args.language !== target.language) {
      await ctx.db.patch('users', target._id, { language: args.language });
      changed.push(`language to ${args.language === 'id' ? 'Indonesian' : 'English'}`);
    }
    if (args.note !== undefined && args.note.trim() !== (target.adminNote ?? '')) {
      await ctx.db.patch('users', target._id, { adminNote: args.note.trim().slice(0, 1000) || undefined });
      changed.push('internal note');
    }

    const email = args.email?.trim().toLowerCase();
    if (email !== undefined && email !== target.email) {
      // Whoever holds the address can reset the password, so this would hand over the account.
      if (actor.role !== 'admin') throw new ConvexError('Only a full admin can change an email address.');
      if (isStaff(target)) throw new ConvexError('Take their role away before changing this email.');
      if (isRestrictedTestAccount(target)) throw new ConvexError('Test accounts keep their email address.');
      if (!EMAIL_RE.test(email) || email.length > 254) throw new ConvexError('Please enter a valid email address.');
      // These addresses become admin by themselves once confirmed.
      if (isBootstrapAdminEmail(email)) throw new ConvexError('That address is reserved for an admin.');
      const taken = await ctx.db.query('users').withIndex('by_email', (q) => q.eq('email', email)).first();
      if (taken) throw new ConvexError('Another account already uses that email.');
      await dropEmailLinks(ctx, target._id);
      await endSessions(ctx, target._id);
      // `mustConfirmEmail` stays off: the cleanup deletes unconfirmed accounts by age, and this one is not new.
      // Google goes with the old address. Signing in with Google at the new one links it again.
      await ctx.db.patch('users', target._id, { email, emailVerified: false, mustConfirmEmail: undefined, googleSub: undefined });
      await sendVerification(ctx, target._id, email, args.language ?? target.language ?? 'en');
      changed.push(`email from ${target.email} to ${email}`);
    }

    if (!changed.length) return { changed: false };
    const after = (await ctx.db.get('users', target._id))!;
    // Spaces shared with this person keep a copy of their name and email.
    const memberships = await ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', String(target._id))).collect();
    for (const m of memberships) await ctx.db.patch('spaceMembers', m._id, { memberName: after.name, memberEmail: after.email });
    await logAdmin(ctx, actor, 'user.edit', `Changed ${changed.join(', ')}`, after);
    return { changed: true };
  },
});

async function dropEmailLinks(ctx: MutationCtx, userId: Id<'users'>): Promise<void> {
  const rows = await ctx.db.query('emailTokens').withIndex('by_user_kind', (q) => q.eq('userId', userId)).collect();
  for (const row of rows) await ctx.db.delete('emailTokens', row._id);
}

/** For people who can't get the email. Full admins only, because it vouches for who owns the address. */
export const confirmEmail = mutation({
  args: { sessionToken: v.string(), targetUserId: v.id('users') },
  handler: async (ctx, { sessionToken, targetUserId }) => {
    const admin = await requireAdminUser(ctx, sessionToken);
    await limitAdmin(ctx, admin);
    const target = await loadManagedUser(ctx, admin, targetUserId);
    if (target.emailVerified) return;
    // Confirming one of these would make whoever signed up with it an admin.
    if (isBootstrapAdminEmail(target.email)) throw new ConvexError('That address is reserved for an admin.');
    await ctx.db.patch('users', target._id, { emailVerified: true, mustConfirmEmail: undefined });
    await logAdmin(ctx, admin, 'user.confirm_email', 'Confirmed the email by hand', target);
  },
});

/** The link goes to the person's own inbox. Nobody in the console ever sees or sets a password. */
export const sendPasswordLink = mutation({
  args: { sessionToken: v.string(), targetUserId: v.id('users') },
  handler: async (ctx, { sessionToken, targetUserId }) => {
    const actor = await requirePermission(ctx, sessionToken, 'users.support');
    await limitAdmin(ctx, actor);
    const target = await loadManagedUser(ctx, actor, targetUserId);
    if (isRestrictedTestAccount(target)) throw new ConvexError('Test accounts don’t get emails.');
    if (target.suspendedAt) throw new ConvexError('Let this account back in first.');
    if (!emailAvailable()) throw new ConvexError('Sending email isn’t set up on the server yet.');
    await sendResetLink(ctx, target, target.language ?? 'en');
    await logAdmin(ctx, actor, 'user.password_link', 'Sent a link to choose a new password', target);
  },
});

/** Signs out every device, and lifts the wait after too many wrong passwords. */
export const signOutUser = mutation({
  args: { sessionToken: v.string(), targetUserId: v.id('users') },
  handler: async (ctx, { sessionToken, targetUserId }) => {
    const actor = await requirePermission(ctx, sessionToken, 'users.support');
    await limitAdmin(ctx, actor);
    const target = await loadManagedUser(ctx, actor, targetUserId);
    await endSessions(ctx, target._id);
    await logAdmin(ctx, actor, 'user.sign_out', 'Signed out every device', target);
  },
});

export const unlockSignIn = mutation({
  args: { sessionToken: v.string(), targetUserId: v.id('users') },
  handler: async (ctx, { sessionToken, targetUserId }) => {
    const actor = await requirePermission(ctx, sessionToken, 'users.support');
    await limitAdmin(ctx, actor);
    const target = await loadManagedUser(ctx, actor, targetUserId);
    await ctx.db.patch('users', target._id, { failedAttempts: 0, lockoutStep: 0, lockedUntil: 0 });
    await logAdmin(ctx, actor, 'user.unlock', 'Lifted the sign-in lockout', target);
  },
});

/** A suspended account keeps all its data but can't sign in, and its public design links stop working. */
export const setSuspended = mutation({
  args: { sessionToken: v.string(), targetUserId: v.id('users'), suspended: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, targetUserId, suspended, reason }) => {
    const actor = await requirePermission(ctx, sessionToken, 'users.suspend');
    await limitAdmin(ctx, actor);
    const target = await loadManagedUser(ctx, actor, targetUserId);
    if (Boolean(target.suspendedAt) === suspended) return;
    if (!suspended) {
      await ctx.db.patch('users', target._id, { suspendedAt: undefined, suspendedReason: undefined });
      await logAdmin(ctx, actor, 'user.restore', 'Let the account back in', target);
      return;
    }
    const kept = whyKept(actor, target);
    if (kept) throw new ConvexError(kept);
    const why = reason?.trim().slice(0, 300);
    await ctx.db.patch('users', target._id, { suspendedAt: Date.now(), suspendedReason: why || undefined });
    await dropEmailLinks(ctx, target._id);
    await endSessions(ctx, target._id);
    await logAdmin(ctx, actor, 'user.suspend', `Suspended the account${why ? `: ${why}` : ''}`, target);
  },
});

/** Removes the account now and everything it owned right after, a little at a time. Can't be undone. */
export const deleteUser = mutation({
  args: { sessionToken: v.string(), targetUserId: v.id('users'), typedEmail: v.string() },
  handler: async (ctx, { sessionToken, targetUserId, typedEmail }) => {
    const actor = await requirePermission(ctx, sessionToken, 'users.delete');
    await limitAdmin(ctx, actor);
    const target = await loadManagedUser(ctx, actor, targetUserId);
    const kept = whyKept(actor, target);
    if (kept) throw new ConvexError(kept);
    if (typedEmail.trim().toLowerCase() !== target.email) throw new ConvexError('The email you typed doesn’t match this account.');

    await endSessions(ctx, target._id);
    await dropEmailLinks(ctx, target._id);
    const overrides = await ctx.db.query('userAiOverrides').withIndex('by_userId', (q) => q.eq('userId', target._id)).collect();
    for (const row of overrides) await ctx.db.delete('userAiOverrides', row._id);
    const mornings = await ctx.db.query('morningMails').withIndex('by_userId', (q) => q.eq('userId', target._id)).collect();
    for (const row of mornings) await ctx.db.delete('morningMails', row._id);
    await ctx.db.delete('users', target._id);
    await logAdmin(ctx, actor, 'user.delete', `Deleted the account of ${target.name}`, target);
    await ctx.scheduler.runAfter(0, internal.adminUsers.purgeAccount, { ownerId: String(target._id), step: 0 });
  },
});

type Batch = (ctx: MutationCtx, ownerId: string) => Promise<{ _id: Id<TableNames> }[]>;

/**
 * Everything stored under an account. Rows with whole documents in them come in small batches to stay
 * under the size limit of one transaction. AI usage logs stay: they only hold token counts, and the
 * monthly totals need them.
 */
const OWNED = [
  (ctx, o) => ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', o)).take(200),
  (ctx, o) => ctx.db.query('spaceMembers').withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', o)).take(200),
  (ctx, o) => ctx.db.query('spaceInvites').withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', o)).take(200),
  (ctx, o) => ctx.db.query('designShares').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('spaces').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('notes').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(40),
  (ctx, o) => ctx.db.query('thoughts').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(40),
  (ctx, o) => ctx.db.query('commonplace').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(100),
  (ctx, o) => ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('canvasItems').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(100),
  (ctx, o) => ctx.db.query('drawings').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(30),
  (ctx, o) => ctx.db.query('connections').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('recallReviews').withIndex('by_owner_day', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('recallCards').withIndex('by_owner_space', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('aiRecaps').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(100),
  (ctx, o) => ctx.db.query('bearBatches').withIndex('by_owner_status', (q) => q.eq('ownerId', o)).take(10),
  (ctx, o) => ctx.db.query('designPeers').withIndex('by_userId', (q) => q.eq('userId', o)).take(200),
  (ctx, o) => ctx.db.query('designPeers').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('designLive').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('designOps').withIndex('by_owner_design_seq', (q) => q.eq('ownerId', o)).take(20),
  (ctx, o) => ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(40),
  (ctx, o) => ctx.db.query('designCovers').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(60),
  (ctx, o) => ctx.db.query('designParts').withIndex('by_owner_design_part', (q) => q.eq('ownerId', o)).take(8),
  (ctx, o) => ctx.db.query('designBranchBases').withIndex('by_owner_design_part', (q) => q.eq('ownerId', o)).take(8),
  (ctx, o) => ctx.db.query('designPictures').withIndex('by_owner_design_node', (q) => q.eq('ownerId', o)).take(10),
  (ctx, o) => ctx.db.query('designVersions').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(6),
  (ctx, o) => ctx.db.query('designComments').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(50),
  (ctx, o) => ctx.db.query('designExports').withIndex('by_owner_design', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('designTemplates').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(6),
  (ctx, o) => ctx.db.query('spaceDesignSystems').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(6),
  (ctx, o) => ctx.db.query('deletedItems').withIndex('by_owner_item', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('claudeContext').withIndex('by_owner_space', (q) => q.eq('ownerId', o)).take(50),
  (ctx, o) => ctx.db.query('contextSuggestions').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(50),
  (ctx, o) => ctx.db.query('dayPlans').withIndex('by_owner_day', (q) => q.eq('ownerId', o)).take(100),
  (ctx, o) => ctx.db.query('claudeRemoved').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(40),
  (ctx, o) => ctx.db.query('claudeActions').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('taskNotes').withIndex('by_owner_createdAt', (q) => q.eq('ownerId', o)).take(100),
  (ctx, o) => ctx.db.query('oauthCodes').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('mcpTokens').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('mcpConnections').withIndex('by_ownerId', (q) => q.eq('ownerId', o)).take(200),
  (ctx, o) => ctx.db.query('ownedCounts').withIndex('by_owner_kind', (q) => q.eq('ownerId', o)).take(20),
] satisfies Batch[];

const FONTS = OWNED.length;
const PHOTOS_IN_THOUGHTS = FONTS + 1;
const PHOTOS_IN_DESIGNS = FONTS + 2;
const FILES = FONTS + 3;

/** A photo put in someone else's shared space now belongs to that space's owner, so it doesn't vanish there. */
async function handOver(ctx: MutationCtx, from: string, to: string, storageId: Id<'_storage'>): Promise<void> {
  if (to === from) return;
  const file = await ctx.db.query('userFiles').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).first();
  if (file?.ownerId === from) await ctx.db.patch('userFiles', file._id, { ownerId: to });
}

export const purgeAccount = internalMutation({
  args: { ownerId: v.string(), step: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, { ownerId, step, cursor }) => {
    const next = (at: number, from?: string) =>
      ctx.scheduler.runAfter(0, internal.adminUsers.purgeAccount, { ownerId, step: at, ...(from ? { cursor: from } : {}) });
    // Ids are never used again, so a living account here means a wrong call.
    const id = ctx.db.normalizeId('users', ownerId);
    if (!id || (await ctx.db.get('users', id))) return;

    for (let at = step; at < FONTS; at++) {
      const rows = await OWNED[at](ctx, ownerId);
      if (!rows.length) continue;
      for (const row of rows) await ctx.db.delete(row._id);
      await next(at);
      return;
    }
    if (step <= FONTS) {
      const fonts = await ctx.db.query('spaceFonts').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).take(50);
      for (const font of fonts) await deleteFont(ctx, font);
      if (fonts.length) {
        await next(FONTS);
        return;
      }
      if (!(await ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).first())) return;
      await next(PHOTOS_IN_THOUGHTS);
      return;
    }

    // No index finds a photo inside a thought or a design, so these two are read through once.
    const page = { cursor: cursor ?? null, numItems: 50 };
    if (step === PHOTOS_IN_THOUGHTS) {
      const res = await ctx.db.query('thoughts').paginate(page);
      for (const th of res.page) for (const a of th.attachments ?? []) if (a.storageId) await handOver(ctx, ownerId, th.ownerId, a.storageId);
      await (res.isDone ? next(PHOTOS_IN_DESIGNS) : next(step, res.continueCursor));
    } else if (step === PHOTOS_IN_DESIGNS) {
      const res = await ctx.db.query('designs').paginate(page);
      for (const d of res.page) for (const image of d.imageStorageIds) await handOver(ctx, ownerId, d.ownerId, image);
      await (res.isDone ? next(FILES) : next(step, res.continueCursor));
    } else {
      const files = await ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).take(50);
      for (const file of files) {
        const user =
          (await ctx.db.query('canvasItems').withIndex('by_storageId', (q) => q.eq('storageId', file.storageId)).first()) ??
          (await ctx.db.query('spaceFonts').withIndex('by_storageId', (q) => q.eq('storageId', file.storageId)).first());
        if (user?.ownerId && user.ownerId !== ownerId) await ctx.db.patch('userFiles', file._id, { ownerId: user.ownerId });
        else {
          await ctx.db.delete('userFiles', file._id);
          await ctx.storage.delete(file.storageId).catch(() => {});
        }
      }
      if (files.length) await next(FILES);
    }
  },
});

/** Everything done in the console, newest first. */
export const listActivity = query({
  args: { sessionToken: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { sessionToken, paginationOpts }) => {
    await requirePermission(ctx, sessionToken, 'activity.view');
    const res = await ctx.db.query('adminAuditLogs').withIndex('by_createdAt').order('desc')
      .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 100) });
    return {
      ...res,
      page: res.page.map((a) => ({
        id: String(a._id), actorEmail: a.actorEmail, action: a.action, targetEmail: a.targetEmail ?? null, summary: a.summary, createdAt: a.createdAt,
      })),
    };
  },
});
