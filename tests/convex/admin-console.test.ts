import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import type { AdminPermission } from '../../convex/adminPermissions';
import { PRIMARY_OWNER_EMAIL } from '../../convex/plansHelper';
import { makeUser, start, type T, type User } from './helpers';

const id = (u: User) => u.userId as Id<'users'>;
const patch = (t: T, u: User, value: Partial<Doc<'users'>>) => t.run((ctx) => ctx.db.patch('users', id(u), value));
const read = (t: T, u: User) => t.run((ctx) => ctx.db.get('users', id(u)));
const signedIn = async (t: T, u: User) => (await t.query(api.auth.getAuthStatus, { sessionToken: u.sessionToken })).authenticated;
const run = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function person(t: T, name: string, value: Partial<Doc<'users'>> = {}) {
  const u = await makeUser(t, name);
  await patch(t, u, { emailVerified: true, ...value });
  return u;
}

/** A full admin, a regular user, and someone whose role allows only what is given. */
async function setup(permissions: AdminPermission[] = ['users.view']) {
  const t = start();
  const boss = await person(t, 'boss', { role: 'admin' });
  const ana = await person(t, 'ana');
  const helper = await person(t, 'helper');
  const { roleId } = await t.mutation(api.adminRoles.upsertRole, {
    sessionToken: boss.sessionToken, name: 'Helper', description: '', accent: 'mint', permissions,
  });
  await t.mutation(api.admin.updateUserAccess, { sessionToken: boss.sessionToken, targetUserId: id(helper), customRoleId: roleId });
  return { t, boss, ana, helper, roleId };
}

beforeEach(() => { vi.useFakeTimers(); vi.stubEnv('RESEND_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('who may do what', () => {
  test('a regular user can’t reach any part of the console', async () => {
    const { t, ana, boss, roleId } = await setup();
    const { sessionToken } = ana;
    const target = { sessionToken, targetUserId: id(boss) };
    const calls = [
      () => t.query(api.admin.getOverview, { sessionToken }),
      () => t.query(api.aiRecap.getAdminAiUsage, { sessionToken }),
      () => t.query(api.adminUsers.getUserDetail, target),
      () => t.query(api.adminUsers.listActivity, { sessionToken, paginationOpts: { numItems: 5, cursor: null } }),
      () => t.mutation(api.adminUsers.updateUser, { ...target, name: 'x' }),
      () => t.mutation(api.adminUsers.confirmEmail, target),
      () => t.mutation(api.adminUsers.sendPasswordLink, target),
      () => t.mutation(api.adminUsers.signOutUser, target),
      () => t.mutation(api.adminUsers.unlockSignIn, target),
      () => t.mutation(api.adminUsers.setSuspended, { ...target, suspended: true }),
      () => t.mutation(api.adminUsers.deleteUser, { ...target, typedEmail: 'boss@test.test' }),
      () => t.mutation(api.admin.updateUserAccess, { sessionToken, targetUserId: id(ana), role: 'admin' }),
      () => t.mutation(api.admin.updateUserAccess, { sessionToken, targetUserId: id(ana), customRoleId: roleId }),
      () => t.mutation(api.admin.updateUserAccess, { sessionToken, targetUserId: id(ana), planId: null }),
      () => t.mutation(api.admin.seedStarterPlans, { sessionToken }),
      () => t.mutation(api.aiRecap.setFeatureAiEnabled, { sessionToken, feature: 'master', enabled: false }),
      () => t.mutation(api.adminRoles.upsertRole, { sessionToken, name: 'Mine', description: '', accent: 'mint', permissions: ['users.view'] }),
      () => t.mutation(api.adminRoles.deleteRole, { sessionToken, roleId }),
    ];
    for (const call of calls) await expect(call()).rejects.toThrow('FORBIDDEN');
  });

  test('a custom role opens only what it names', async () => {
    const { t, ana, helper } = await setup(['users.support']);
    const target = { sessionToken: helper.sessionToken, targetUserId: id(ana) };
    const status = await t.query(api.auth.getAuthStatus, { sessionToken: helper.sessionToken });
    expect(status.user).toMatchObject({ role: 'user', adminRoleName: 'Helper', adminPermissions: ['users.view', 'users.support'] });
    expect((await t.query(api.admin.getOverview, { sessionToken: helper.sessionToken })).users).toHaveLength(3);
    await t.mutation(api.adminUsers.signOutUser, target);
    expect(await signedIn(t, ana)).toBe(false);
    await expect(t.mutation(api.adminUsers.updateUser, { ...target, name: 'x' })).rejects.toThrow('FORBIDDEN');
    await expect(t.mutation(api.adminUsers.setSuspended, { ...target, suspended: true })).rejects.toThrow('FORBIDDEN');
    await expect(t.mutation(api.adminUsers.deleteUser, { ...target, typedEmail: 'ana@test.test' })).rejects.toThrow('FORBIDDEN');
    await expect(t.mutation(api.admin.updateUserAccess, { ...target, planId: null })).rejects.toThrow('FORBIDDEN');
    await expect(t.query(api.aiRecap.getAdminAiUsage, { sessionToken: helper.sessionToken })).rejects.toThrow('FORBIDDEN');
  });

  test('people are left out for a role that only manages plans', async () => {
    const { t, helper } = await setup(['plans.manage']);
    const overview = await t.query(api.admin.getOverview, { sessionToken: helper.sessionToken });
    expect(overview.users).toEqual([]);
    expect(overview.summary.totalUsers).toBe(3);
    await t.mutation(api.admin.seedStarterPlans, { sessionToken: helper.sessionToken });
  });

  test('no role can be used to get more, for itself or others', async () => {
    const { t, boss, ana, helper, roleId } = await setup(['users.edit', 'users.plan', 'users.support', 'users.suspend', 'users.delete', 'ai.manage']);
    const { sessionToken } = helper;
    for (const targetUserId of [id(helper), id(boss)]) {
      await expect(t.mutation(api.admin.updateUserAccess, { sessionToken, targetUserId, planId: null })).rejects.toThrow('Only a full admin');
      await expect(t.mutation(api.adminUsers.updateUser, { sessionToken, targetUserId, name: 'x' })).rejects.toThrow('Only a full admin');
      await expect(t.mutation(api.adminUsers.setSuspended, { sessionToken, targetUserId, suspended: true })).rejects.toThrow('Only a full admin');
      await expect(t.mutation(api.aiRecap.setUserAiOverride, { sessionToken, targetUserId, addBonusMessages: 50 })).rejects.toThrow('Only a full admin');
    }
    const targetUserId = id(ana);
    await expect(t.mutation(api.admin.updateUserAccess, { sessionToken, targetUserId, role: 'admin' })).rejects.toThrow('FORBIDDEN');
    await expect(t.mutation(api.admin.updateUserAccess, { sessionToken, targetUserId, customRoleId: roleId })).rejects.toThrow('FORBIDDEN');
    // Whoever controls the address controls the account.
    await expect(t.mutation(api.adminUsers.updateUser, { sessionToken, targetUserId, email: 'mine@test.test' })).rejects.toThrow('Only a full admin');
    await expect(t.mutation(api.adminUsers.confirmEmail, { sessionToken, targetUserId })).rejects.toThrow('FORBIDDEN');
  });

  test('taking the role or its confirmed email away works at once', async () => {
    const { t, boss, helper, roleId } = await setup();
    const look = () => t.query(api.admin.getOverview, { sessionToken: helper.sessionToken });
    await look();
    await patch(t, helper, { emailVerified: false });
    await expect(look()).rejects.toThrow('FORBIDDEN');
    await patch(t, helper, { emailVerified: true });
    await look();
    await t.mutation(api.adminRoles.deleteRole, { sessionToken: boss.sessionToken, roleId });
    await expect(look()).rejects.toThrow('FORBIDDEN');
    expect((await read(t, helper))!.customRoleId).toBeUndefined();
  });

  test('roles go only to confirmed, active, real accounts, and one admin always stays', async () => {
    const { t, boss, ana, roleId } = await setup();
    const give = (value: object) => t.mutation(api.admin.updateUserAccess, { sessionToken: boss.sessionToken, targetUserId: id(ana), ...value });
    await patch(t, ana, { emailVerified: false });
    await expect(give({ customRoleId: roleId })).rejects.toThrow('confirm their email');
    await patch(t, ana, { emailVerified: true, isTestAccount: true });
    await expect(give({ customRoleId: roleId })).rejects.toThrow('test accounts');
    await patch(t, ana, { isTestAccount: undefined, suspendedAt: 1 });
    await expect(give({ role: 'admin' })).rejects.toThrow('Let this account back in');
    await expect(t.mutation(api.admin.updateUserAccess, { sessionToken: boss.sessionToken, targetUserId: id(boss), customRoleId: roleId })).rejects.toThrow('At least one admin');
  });
});

describe('editing', () => {
  test('name, language and note change, and shared spaces follow', async () => {
    const { t, boss, ana, helper } = await setup();
    await t.run((ctx) => ctx.db.insert('spaceMembers', {
      spaceOwnerId: helper.userId, spaceClientId: helper.spaceId, memberUserId: ana.userId, memberName: 'ana', memberEmail: 'ana@test.test', joinedAt: 1,
    }));
    await t.mutation(api.adminUsers.updateUser, { sessionToken: boss.sessionToken, targetUserId: id(ana), name: ' Ana Maria ', language: 'id', note: 'Paid until June' });
    expect(await read(t, ana)).toMatchObject({ name: 'Ana Maria', language: 'id', adminNote: 'Paid until June' });
    expect(await t.run(async (ctx) => (await ctx.db.query('spaceMembers').first())!.memberName)).toBe('Ana Maria');
    // The note is for the console only.
    expect(JSON.stringify(await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken }))).not.toContain('Paid until June');
  });

  test('a new email has to be confirmed, ends every session, and the account survives the cleanup', async () => {
    const { t, boss, ana } = await setup();
    await patch(t, ana, { googleSub: 'g-1', createdAt: 1 });
    const change = (email: string) => t.mutation(api.adminUsers.updateUser, { sessionToken: boss.sessionToken, targetUserId: id(ana), email });
    await expect(change('nope')).rejects.toThrow('valid email');
    await expect(change('helper@test.test')).rejects.toThrow('already uses');
    // This address turns into an admin once confirmed.
    await expect(change(PRIMARY_OWNER_EMAIL)).rejects.toThrow('reserved');
    await change('New@Test.test');
    expect(await read(t, ana)).toMatchObject({ email: 'new@test.test', emailVerified: false });
    expect((await read(t, ana))!.googleSub).toBeUndefined();
    expect(await signedIn(t, ana)).toBe(false);
    const { internal } = await import('../../convex/_generated/api');
    await t.mutation(internal.auth.runSecurityCleanup, {});
    expect(await read(t, ana)).not.toBeNull();
  });

  test('confirming by hand can’t turn a squatter into the owner', async () => {
    const { t, boss, ana } = await setup();
    const confirm = () => t.mutation(api.adminUsers.confirmEmail, { sessionToken: boss.sessionToken, targetUserId: id(ana) });
    await patch(t, ana, { email: PRIMARY_OWNER_EMAIL, emailVerified: false });
    await expect(confirm()).rejects.toThrow();
    await patch(t, ana, { email: 'ana@test.test', mustConfirmEmail: true });
    await confirm();
    expect(await read(t, ana)).toMatchObject({ emailVerified: true });
    expect(await signedIn(t, ana)).toBe(true);
  });

  test('the password link goes to the person, not to the console', async () => {
    const { t, boss, ana } = await setup();
    const send = () => t.mutation(api.adminUsers.sendPasswordLink, { sessionToken: boss.sessionToken, targetUserId: id(ana) });
    await expect(send()).rejects.toThrow('isn’t set up');
    const mails: { to: string[] }[] = [];
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body))); return new Response('{}'); }));
    expect(await send()).toBeNull();
    await run(t);
    expect(mails.map((m) => m.to)).toEqual([['ana@test.test']]);
  });

  test('a name chosen here or in Settings stays after signing in with Google', async () => {
    const { t, boss, ana } = await setup();
    const { internal } = await import('../../convex/_generated/api');
    await t.mutation(api.adminUsers.updateUser, { sessionToken: boss.sessionToken, targetUserId: id(ana), name: 'Ana Maria' });
    await t.mutation(internal.auth.completeGoogleSession, { googleSub: 'g-1', email: 'ana@test.test', name: 'ana from google' });
    expect((await read(t, ana))!.name).toBe('Ana Maria');
  });
});

describe('suspending', () => {
  test('closes every way in, keeps the data, and can be undone', async () => {
    const t = start();
    const boss = await person(t, 'boss', { role: 'admin' });
    const email = 'budi@example.com';
    const password = 'quiet-river-stone';
    const joined = await t.mutation(api.auth.registerWithEmail, { name: 'Budi', email, password });
    if (!('sessionToken' in joined)) throw new Error('sign-up failed');
    const user = (await t.run((ctx) => ctx.db.query('users').withIndex('by_email', (q) => q.eq('email', email)).first()))!;
    await t.run((ctx) => ctx.db.insert('designs', { ownerId: user._id, clientId: 'd1', spaceId: 's1', name: 'Poster', revision: 1, saveId: 'x', imageStorageIds: [], createdAt: 1, updatedAt: 1 }));
    const token = 'a'.repeat(48);
    await t.run((ctx) => ctx.db.insert('designShares', { token, ownerId: user._id, designId: 'd1', spaceId: 's1', mode: 'design', createdAt: 1, updatedAt: 1 }));
    const shared = () => t.query(api.designs.getPublicSharedDesign, { token });
    expect(await shared()).toMatchObject({ name: 'Poster' });

    const set = (suspended: boolean) => t.mutation(api.adminUsers.setSuspended, { sessionToken: boss.sessionToken, targetUserId: user._id, suspended, reason: 'Spam' });
    await set(true);
    expect((await t.query(api.auth.getAuthStatus, { sessionToken: joined.sessionToken })).authenticated).toBe(false);
    expect(await t.mutation(api.auth.loginWithEmail, { email, password })).toEqual({ error: expect.stringContaining('suspended') });
    // Someone guessing learns nothing.
    expect(await t.mutation(api.auth.loginWithEmail, { email, password: 'wrong-password' })).toEqual({ error: expect.stringContaining('Wrong email') });
    const { internal } = await import('../../convex/_generated/api');
    await expect(t.mutation(internal.auth.completeGoogleSession, { googleSub: 'g', email, name: 'Budi' })).rejects.toThrow('suspended');
    expect(await shared()).toBeNull();
    // Even a session that slipped through is refused.
    const late = await makeUser(t, 'late');
    await t.run((ctx) => ctx.db.patch('users', id(late), { suspendedAt: 1 }));
    await expect(t.mutation(api.workspace.deleteNote, { sessionToken: late.sessionToken, id: 'n1' })).rejects.toThrow('UNAUTHORIZED');

    await set(false);
    expect(await t.mutation(api.auth.loginWithEmail, { email, password })).toHaveProperty('sessionToken');
    expect(await shared()).toMatchObject({ name: 'Poster' });
  });

  test('admins, the owner and yourself can’t be suspended or deleted', async () => {
    const { t, boss, helper } = await setup();
    const owner = await person(t, 'owner', { email: PRIMARY_OWNER_EMAIL });
    const both = async (target: User, email: string, message: string) => {
      const args = { sessionToken: boss.sessionToken, targetUserId: id(target) };
      await expect(t.mutation(api.adminUsers.setSuspended, { ...args, suspended: true })).rejects.toThrow(message);
      await expect(t.mutation(api.adminUsers.deleteUser, { ...args, typedEmail: email })).rejects.toThrow(message);
    };
    await both(owner, PRIMARY_OWNER_EMAIL, 'owner account');
    await both(boss, 'boss@test.test', 'your own account');
    await both(helper, 'helper@test.test', 'Take their role away');
  });
});

describe('deleting', () => {
  test('needs the right email typed', async () => {
    const { t, boss, ana } = await setup();
    const args = { sessionToken: boss.sessionToken, targetUserId: id(ana) };
    await expect(t.mutation(api.adminUsers.deleteUser, { ...args, typedEmail: 'helper@test.test' })).rejects.toThrow('doesn’t match');
    expect(await read(t, ana)).not.toBeNull();
  });

  test('removes everything the account owned and nothing of anyone else', async () => {
    const { t, boss, ana, helper: budi } = await setup();
    const o = ana.userId;
    const files = await t.run(async (ctx) => {
      const put = async () => {
        const storageId = await ctx.storage.store(new Blob(['x'], { type: 'image/png' }));
        await ctx.db.insert('userFiles', { ownerId: o, storageId, sizeBytes: 1, contentType: 'image/png', createdAt: 1 });
        return storageId;
      };
      const [own, card, thought, design] = [await put(), await put(), await put(), await put()];
      const item = { spaceId: 's', kind: 'image', x: 0, y: 0, width: 1, height: 1, zIndex: 1, tone: 'a', title: '', content: '', updatedAt: 1 };
      const both = [[o, ana.spaceId], [budi.userId, budi.spaceId]] as const;
      for (const [ownerId, spaceId] of both) {
        for (let i = 0; i < 45; i++) await ctx.db.insert('notes', { ownerId, clientId: `n${i}`, spaceId, title: 't', body: 'b', tags: [], pinned: false, updatedAt: 1 });
        await ctx.db.insert('designParts', { ownerId, designId: 'd', part: 0, data: '{}' });
        await ctx.db.insert('spaceInvites', { token: `inv-${ownerId}`, spaceOwnerId: ownerId, spaceClientId: spaceId, active: true, expiresAt: 0, createdAt: 1 });
      }
      // Ana's photos in her own space, and three she added to Budi's.
      await ctx.db.insert('canvasItems', { ...item, ownerId: o, clientId: 'c1', storageId: own });
      await ctx.db.insert('canvasItems', { ...item, ownerId: budi.userId, clientId: 'c2', storageId: card });
      await ctx.db.insert('thoughts', { ownerId: budi.userId, clientId: 't', spaceId: budi.spaceId, body: '', tags: [], pinned: false, attachments: [{ id: 'a', storageId: thought }], createdAt: 1, updatedAt: 1 });
      await ctx.db.insert('designs', { ownerId: budi.userId, clientId: 'd', spaceId: budi.spaceId, name: 'D', revision: 1, saveId: 'x', imageStorageIds: [design], createdAt: 1, updatedAt: 1 });
      await ctx.db.insert('spaceMembers', { spaceOwnerId: budi.userId, spaceClientId: budi.spaceId, memberUserId: o, memberName: 'ana', memberEmail: 'ana@test.test', joinedAt: 1 });
      return { own, card, thought, design };
    });

    await t.mutation(api.adminUsers.deleteUser, { sessionToken: boss.sessionToken, targetUserId: id(ana), typedEmail: ' ANA@test.test ' });
    expect(await signedIn(t, ana)).toBe(false);
    await run(t);

    await t.run(async (ctx) => {
      const tables = ['spaces', 'notes', 'canvasItems', 'designParts', 'userFiles', 'thoughts', 'designs'] as const;
      for (const table of tables) {
        const rows = await ctx.db.query(table).collect();
        expect(rows.filter((r) => r.ownerId === o), table).toEqual([]);
        expect(rows.filter((r) => r.ownerId === budi.userId).length, table).toBeGreaterThan(0);
      }
      expect(await ctx.db.query('spaceMembers').collect()).toEqual([]);
      expect((await ctx.db.query('spaceInvites').collect()).map((r) => r.spaceOwnerId)).toEqual([budi.userId]);
      expect(await ctx.db.system.get(files.own)).toBeNull();
      // What she shared with Budi still works, and now counts as his.
      for (const kept of [files.card, files.thought, files.design]) expect(await ctx.db.system.get(kept)).not.toBeNull();
      expect((await ctx.db.query('userFiles').collect()).map((f) => f.ownerId)).toEqual(Array(3).fill(budi.userId));
      expect((await ctx.db.query('adminAuditLogs').collect()).at(-1)).toMatchObject({ action: 'user.delete', targetEmail: 'ana@test.test' });
    });
  });

  test('the purge refuses to touch an account that still exists', async () => {
    const { t, ana } = await setup();
    const { internal } = await import('../../convex/_generated/api');
    await t.mutation(internal.adminUsers.purgeAccount, { ownerId: ana.userId, step: 0 });
    await run(t);
    expect(await t.run(async (ctx) => (await ctx.db.query('spaces').collect()).some((s) => s.ownerId === ana.userId))).toBe(true);
  });
});

test('role names stay clear and every change is on record', async () => {
  const { t, boss, roleId } = await setup();
  const save = (value: object) => t.mutation(api.adminRoles.upsertRole, {
    sessionToken: boss.sessionToken, name: 'Support', description: '', accent: 'mint', permissions: ['users.view'], ...value,
  });
  await expect(save({ name: 'Admin' })).rejects.toThrow('built-in');
  await expect(save({ name: 'helper' })).rejects.toThrow('already a role');
  await expect(save({ permissions: [] })).rejects.toThrow('at least one');
  await save({ roleId, name: 'Helper', permissions: ['ai.manage'] });
  const { page } = await t.query(api.adminUsers.listActivity, { sessionToken: boss.sessionToken, paginationOpts: { numItems: 2, cursor: null } });
  expect(page.map((a) => a.action)).toEqual(['role.update', 'user.role']);
  expect(page[0].summary).toContain('ai.view, ai.manage');
});
