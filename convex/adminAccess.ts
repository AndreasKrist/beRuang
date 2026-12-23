import { ConvexError } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import type { StaffUser } from './auth';
import { isBootstrapAdminEmail, isPrimaryOwnerEmail, resolveUserRole } from './plansHelper';
import { enforceRateLimit } from './rateLimit';

/** Everyone who can open the console shares one limit per person, whatever they change. */
export const limitAdmin = (ctx: MutationCtx, actor: StaffUser) => enforceRateLimit(ctx, `admin:${actor.userId}`, 120, 60_000);

export async function logAdmin(
  ctx: MutationCtx,
  actor: StaffUser,
  action: string,
  summary: string,
  target?: { _id: Id<'users'>; email: string }
): Promise<void> {
  await ctx.db.insert('adminAuditLogs', {
    actorUserId: actor.userDocId,
    actorEmail: actor.email,
    action,
    ...(target ? { targetUserId: target._id, targetEmail: target.email } : {}),
    summary: summary.slice(0, 300),
    createdAt: Date.now(),
  });
}

/** Admins, and anyone with a role. */
export const isStaff = (user: Doc<'users'>): boolean =>
  resolveUserRole(user) === 'admin' || Boolean(user.customRoleId) || isBootstrapAdminEmail(user.email);

/**
 * Whether this person may change that account at all. Someone with a custom role can't touch admins,
 * others with a role, or themselves: otherwise a role could be used to get more than it allows.
 */
export function mayManage(actor: StaffUser, target: Doc<'users'>): boolean {
  if (isPrimaryOwnerEmail(target.email) && !actor.isPrimaryOwner) return false;
  return actor.role === 'admin' || !(isStaff(target) || target._id === actor.userDocId);
}

export async function loadManagedUser(ctx: MutationCtx, actor: StaffUser, id: Id<'users'>): Promise<Doc<'users'>> {
  const target = await ctx.db.get('users', id);
  if (!target) throw new ConvexError('User not found.');
  if (!mayManage(actor, target)) {
    throw new ConvexError(
      isPrimaryOwnerEmail(target.email) ? 'Only the owner can change the owner account.' : 'Only a full admin can change this account.'
    );
  }
  return target;
}

/** Why this account can't be suspended or deleted, or null when it can. Nobody can lock the admins out by accident. */
export function whyKept(actor: StaffUser, target: Doc<'users'>): string | null {
  if (isPrimaryOwnerEmail(target.email)) return 'The owner account can’t be suspended or deleted.';
  if (target._id === actor.userDocId) return 'You can’t suspend or delete your own account here.';
  if (isStaff(target)) return 'Take their role away first.';
  return null;
}
