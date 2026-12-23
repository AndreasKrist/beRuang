import { ConvexError, v } from 'convex/values';
import { mutation } from './_generated/server';
import { limitAdmin, logAdmin } from './adminAccess';
import { cleanPermissions, vAccent, vPermission } from './adminPermissions';
import { requireAdminUser } from './auth';

/* Custom roles. Only full admins can make, change or delete them, so a role can never widen itself. */

const MAX_ROLES = 30;

export const upsertRole = mutation({
  args: {
    sessionToken: v.string(),
    roleId: v.optional(v.id('adminRoles')),
    name: v.string(),
    description: v.string(),
    accent: vAccent,
    permissions: v.array(vPermission),
  },
  handler: async (ctx, { sessionToken, roleId, ...args }) => {
    const admin = await requireAdminUser(ctx, sessionToken);
    await limitAdmin(ctx, admin);

    const name = args.name.trim().slice(0, 32);
    if (!name) throw new ConvexError('Give the role a name.');
    if (/^(admin|owner|user)$/i.test(name)) throw new ConvexError(`“${name}” is already taken by a built-in role.`);
    const permissions = cleanPermissions(args.permissions);
    if (!permissions.length) throw new ConvexError('Choose at least one thing this role can do.');

    const roles = await ctx.db.query('adminRoles').take(MAX_ROLES + 1);
    if (roles.some((r) => r._id !== roleId && r.name.toLowerCase() === name.toLowerCase())) {
      throw new ConvexError(`There is already a role called “${name}”.`);
    }
    const now = Date.now();
    const fields = { name, description: args.description.trim().slice(0, 160), accent: args.accent, permissions, updatedAt: now };
    if (roleId) {
      if (!(await ctx.db.get('adminRoles', roleId))) throw new ConvexError('That role no longer exists.');
      await ctx.db.patch('adminRoles', roleId, fields);
      await logAdmin(ctx, admin, 'role.update', `Changed the role "${name}": ${permissions.join(', ')}`);
      return { roleId };
    }
    if (roles.length >= MAX_ROLES) throw new ConvexError(`You can have up to ${MAX_ROLES} roles.`);
    const id = await ctx.db.insert('adminRoles', { ...fields, createdAt: now });
    await logAdmin(ctx, admin, 'role.create', `Created the role "${name}": ${permissions.join(', ')}`);
    return { roleId: id };
  },
});

/** Everyone who had the role becomes a regular user. */
export const deleteRole = mutation({
  args: { sessionToken: v.string(), roleId: v.id('adminRoles') },
  handler: async (ctx, { sessionToken, roleId }) => {
    const admin = await requireAdminUser(ctx, sessionToken);
    await limitAdmin(ctx, admin);
    const role = await ctx.db.get('adminRoles', roleId);
    if (!role) return;
    const holders = await ctx.db.query('users').withIndex('by_customRoleId', (q) => q.eq('customRoleId', roleId)).collect();
    for (const u of holders) await ctx.db.patch('users', u._id, { customRoleId: undefined });
    await ctx.db.delete('adminRoles', roleId);
    await logAdmin(ctx, admin, 'role.delete', `Deleted the role "${role.name}" (${holders.length} had it)`);
  },
});
