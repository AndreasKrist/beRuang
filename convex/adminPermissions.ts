import { v } from 'convex/values';

/*
 * What a custom role can allow. Shared by the server, which enforces it, and the Admin Console, which shows it.
 *
 * Some things are never in a role and stay with full admins: giving out roles, changing someone's
 * email address, and touching the account of an admin or anyone else with a role.
 */

export const PERMISSION_GROUPS = [
  {
    title: 'People',
    items: [
      { id: 'users.view', label: 'See accounts', hint: 'Names, emails, plans and usage. Never what people write.' },
      { id: 'users.edit', label: 'Edit profiles', hint: 'Name, language and the internal note.' },
      { id: 'users.plan', label: 'Change plans', hint: 'Move someone to another plan.' },
      { id: 'users.support', label: 'Help with sign-in', hint: 'Send a password link, sign out devices, lift a lockout.' },
      { id: 'users.suspend', label: 'Suspend accounts', hint: 'Pause an account and let it back in.' },
      { id: 'users.delete', label: 'Delete accounts', hint: 'Removes the account and everything in it, for good.' },
    ],
  },
  {
    title: 'Studio',
    items: [
      { id: 'plans.manage', label: 'Manage plans', hint: 'Create, price, reorder and delete plans.' },
      { id: 'ai.view', label: 'See AI usage', hint: 'Calls and tokens, in total and per person.' },
      { id: 'ai.manage', label: 'Control AI', hint: 'Switches, budgets, counters and personal limits.' },
      { id: 'activity.view', label: 'See activity', hint: 'What everyone did in this console.' },
    ],
  },
] as const;

export type AdminPermission = (typeof PERMISSION_GROUPS)[number]['items'][number]['id'];

export const ADMIN_PERMISSIONS: AdminPermission[] = PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.id));

export const vPermission = v.union(
  v.literal('users.view'),
  v.literal('users.edit'),
  v.literal('users.plan'),
  v.literal('users.support'),
  v.literal('users.suspend'),
  v.literal('users.delete'),
  v.literal('plans.manage'),
  v.literal('ai.view'),
  v.literal('ai.manage'),
  v.literal('activity.view')
);

export const vAccent = v.union(
  v.literal('cobalt'),
  v.literal('vermilion'),
  v.literal('marigold'),
  v.literal('mint'),
  v.literal('orchid')
);

/** Drops unknown names and adds what the others can't work without, in a fixed order. */
export function cleanPermissions(raw: readonly string[]): AdminPermission[] {
  const wanted = new Set(raw);
  if (raw.some((p) => p.startsWith('users.') && (ADMIN_PERMISSIONS as string[]).includes(p))) wanted.add('users.view');
  if (wanted.has('ai.manage')) wanted.add('ai.view');
  return ADMIN_PERMISSIONS.filter((p) => wanted.has(p));
}

/**
 * What an account may do in the Admin Console. Read from the database on every call, so taking a role
 * away works at once. A role only counts for someone who confirmed their email.
 */
export async function permissionsOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any },
  user: { role: 'user' | 'admin'; customRoleId?: unknown; emailVerified: boolean; isTestAccount: boolean }
): Promise<{ permissions: AdminPermission[]; roleName: string | null }> {
  if (user.role === 'admin') return { permissions: ADMIN_PERMISSIONS, roleName: 'Admin' };
  if (!user.customRoleId || !user.emailVerified || user.isTestAccount) return { permissions: [], roleName: null };
  const role = (await ctx.db.get(user.customRoleId)) as { name: string; permissions: string[] } | null;
  return role ? { permissions: cleanPermissions(role.permissions), roleName: role.name } : { permissions: [], roleName: null };
}
