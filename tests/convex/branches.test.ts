import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { makeUser, start, type T, type User } from './helpers';

const MAIN = 'design-main';
const BRANCH = 'branch-0001';
const doc = (name: string) => [JSON.stringify({ id: MAIN, name, nodes: {}, pages: { p: {} } })];
const save = (t: T, u: User, id: string, parts: string[], extra: object = {}) => t.mutation(api.designs.save, { sessionToken: u.sessionToken, id, spaceId: u.spaceId, name: 'Poster', parts, base: 0, saveId: `save-${id}`, imageStorageIds: [], ...extra });
const branch = (t: T, u: { sessionToken: string; shareToken?: string }, id = BRANCH, parts = doc('one')) => t.mutation(api.designBranches.create, { sessionToken: u.sessionToken, ...(u.shareToken ? { shareToken: u.shareToken } : {}), designId: MAIN, id, name: 'Try red', parts, imageStorageIds: [] });
const link = async (t: T, u: User, access: 'view' | 'comment' | 'edit') => (await t.mutation(api.designs.createOrUpdateShareLink, { sessionToken: u.sessionToken, designId: MAIN, mode: 'design', access })).token;

async function setup() {
  const t = start();
  const [ana, budi] = [await makeUser(t, 'ana'), await makeUser(t, 'budi')];
  await save(t, ana, MAIN, doc('one'));
  return { t, ana, budi };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('branches', () => {
  test('a branch opens like a design, knows where it came from, and stays out of the lists', async () => {
    const { t, ana } = await setup();
    const me = { sessionToken: ana.sessionToken };
    expect(await branch(t, ana)).toEqual({ id: BRANCH });
    expect(await branch(t, ana), 'the same request again makes no second one').toEqual({ id: BRANCH });
    expect(await t.query(api.designs.load, { ...me, id: BRANCH })).toMatchObject({ parts: doc('one'), branch: { of: MAIN, name: 'Try red', mergedAt: null } });
    expect((await t.query(api.designs.list, { ...me, spaceId: ana.spaceId })).map((d) => d.id)).toEqual([MAIN]);
    expect((await t.query(api.designs.listAll, me)).map((d) => d.id)).toEqual([MAIN]);
    expect((await t.query(api.designs.listOwnedForBackup, me)).designs.map((d) => d.id)).toEqual([MAIN]);
    for (const designId of [MAIN, BRANCH]) expect(await t.query(api.designBranches.list, { ...me, designId })).toMatchObject({ main: { id: MAIN, name: 'Poster' }, branches: [{ id: BRANCH, name: 'Try red', by: 'ana', mergedAt: null }] });
  });

  test('working in a branch leaves the design and the starting point alone', async () => {
    const { t, ana } = await setup();
    const me = { sessionToken: ana.sessionToken };
    await branch(t, ana);
    expect(await save(t, ana, BRANCH, doc('two'), { base: 1 })).toMatchObject({ ok: true });
    await t.mutation(api.designLive.push, { ...me, designId: BRANCH, clientId: 'client-1', opId: 'op-000001', patch: '{"name":"Three"}' });
    expect((await t.query(api.designs.load, { ...me, id: MAIN }))!.parts).toEqual(doc('one'));
    expect(await t.query(api.designs.load, { ...me, id: BRANCH })).toMatchObject({ parts: doc('two'), ops: ['{"name":"Three"}'] });
    expect(await t.query(api.designBranches.base, { ...me, id: BRANCH })).toEqual({ mainId: MAIN, mergedAt: null, parts: doc('one') });
    expect(await t.query(api.designBranches.base, { ...me, id: MAIN }), 'the design itself has no starting point').toBeNull();
    await t.mutation(api.designBranches.rename, { ...me, id: BRANCH, name: '  Red and big  ' });
    expect(await t.mutation(api.designBranches.merged, { ...me, id: BRANCH })).toEqual({ first: true, at: expect.any(Number) });
    expect(await t.mutation(api.designBranches.merged, { ...me, id: BRANCH })).toEqual({ first: false, at: null });
    expect((await t.query(api.designBranches.list, { ...me, designId: MAIN }))!.branches[0]).toMatchObject({ name: 'Red and big', mergedAt: expect.any(Number) });
  });

  test('undoing a merge opens the branch again, but only the merge that was undone', async () => {
    const { t, ana, budi } = await setup();
    const me = { sessionToken: ana.sessionToken };
    await branch(t, ana);
    const state = async () => (await t.query(api.designBranches.list, { ...me, designId: MAIN }))!.branches[0].mergedAt;
    const { at } = await t.mutation(api.designBranches.merged, { ...me, id: BRANCH });
    await t.mutation(api.designBranches.unmerged, { sessionToken: budi.sessionToken, id: BRANCH, at: at! });
    expect(await state(), 'not by a stranger').toBe(at);
    await t.mutation(api.designBranches.unmerged, { ...me, id: BRANCH, at: at! });
    expect(await state()).toBeNull();
    vi.advanceTimersByTime(1000);
    const again = await t.mutation(api.designBranches.merged, { ...me, id: BRANCH });
    expect(again.first).toBe(true);
    await t.mutation(api.designBranches.unmerged, { ...me, id: BRANCH, at: at! });
    expect(await state(), 'a later merge stays').toBe(again.at);
    await t.mutation(api.designBranches.unmerged, { ...me, id: 'branch-gone', at: at! });
    await expect(t.mutation(api.designBranches.unmerged, { sessionToken: 'nobody', id: BRANCH, at: at! })).rejects.toThrow();
  });

  test('the same people as the design: the space, and guests as far as the link goes', async () => {
    const { t, ana, budi } = await setup();
    await branch(t, ana);
    const stranger = { sessionToken: budi.sessionToken };
    expect(await t.query(api.designs.load, { ...stranger, id: BRANCH })).toBeNull();
    expect(await t.query(api.designBranches.list, { ...stranger, designId: MAIN })).toBeNull();
    expect(await t.query(api.designBranches.base, { ...stranger, id: BRANCH })).toBeNull();
    await expect(branch(t, budi, 'branch-0002')).rejects.toThrow('design is gone');
    await expect(t.mutation(api.designBranches.rename, { ...stranger, id: BRANCH, name: 'x' })).rejects.toThrow('design is gone');

    for (const access of ['view', 'comment'] as const) {
      const guest = { ...stranger, shareToken: await link(t, ana, access) };
      expect(await t.query(api.designs.load, { ...guest, id: BRANCH }), access).toBeNull();
      expect(await t.query(api.designBranches.list, { ...guest, designId: MAIN }), access).toBeNull();
      await expect(branch(t, guest, 'branch-0002')).rejects.toThrow('doesn’t allow');
    }
    const guest = { ...stranger, shareToken: await link(t, ana, 'edit') };
    expect(await t.query(api.designs.load, { ...guest, id: BRANCH })).toMatchObject({ branch: { of: MAIN } });
    await branch(t, guest, 'branch-0002');
    await t.mutation(api.designLive.push, { ...guest, designId: 'branch-0002', clientId: 'client-2', opId: 'op-000002', patch: '{}' });
    await t.mutation(api.designBranches.remove, { ...stranger, id: BRANCH });
    expect((await t.query(api.designBranches.list, { sessionToken: ana.sessionToken, designId: MAIN }))!.branches, 'only people in the space can delete').toHaveLength(2);
    // The link of one design opens no other.
    await save(t, ana, 'design-other', doc('x'));
    expect(await t.query(api.designs.load, { ...guest, id: 'design-other' })).toBeNull();
    await t.mutation(api.designs.revokeShareLink, { sessionToken: ana.sessionToken, designId: MAIN });
    expect(await t.query(api.designs.load, { ...guest, id: BRANCH })).toBeNull();
  });

  test('what can’t be: a branch of a branch, someone else’s id, more than twenty', async () => {
    const { t, ana } = await setup();
    await branch(t, ana);
    const make = (over: object) => t.mutation(api.designBranches.create, { sessionToken: ana.sessionToken, designId: MAIN, id: 'branch-0002', name: 'x', parts: doc('x'), imageStorageIds: [], ...over });
    await expect(make({ designId: BRANCH })).rejects.toThrow('from the main design');
    await expect(make({ id: MAIN })).rejects.toThrow('Invalid');
    await expect(make({ id: '../x' })).rejects.toThrow('Invalid');
    await expect(make({ parts: ['x'.repeat(250_001)] })).rejects.toThrow('too large');
    for (let i = 2; i <= 20; i++) { vi.advanceTimersByTime(10_000); await branch(t, ana, `branch-00${String(i).padStart(2, '0')}`); }
    vi.advanceTimersByTime(60_000);
    await expect(branch(t, ana, 'branch-0021')).rejects.toThrow('20 branches');
  });

  test('branches count towards the storage, not towards the number of designs, and go with their design', async () => {
    const { t, ana } = await setup();
    const usage = async () => (await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken })).user!.usage!;
    const before = await usage();
    const parts = ['é'.repeat(100_000)];
    await branch(t, ana, BRANCH, parts);
    const after = await usage();
    expect(after.designsCount).toBe(before.designsCount);
    expect(after.storageBytes - before.storageBytes, 'the branch and what it started from, in bytes').toBe(400_000);
    await save(t, ana, BRANCH, ['x'.repeat(100_000)], { base: 1 });
    expect((await usage()).storageBytes - before.storageBytes).toBe(300_000);

    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: MAIN });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await usage()).storageBytes).toBe(before.storageBytes);
    for (const table of ['designs', 'designParts', 'designBranchBases'] as const) expect(await t.run((ctx) => ctx.db.query(table).collect()), table).toEqual([]);
  });

  test('a full plan refuses a branch, and a branch takes room from pictures', async () => {
    const { t, ana } = await setup();
    await t.run(async (ctx) => {
      const id = await ctx.db.insert('plans', { slug: 'tiny', name: 'Tiny', accent: 'cobalt', priceMonthly: 0, currency: 'USD', billingPeriod: 'free', maxSpaces: 9, maxStorageMb: 1, maxFiles: 9, maxFileSizeKb: 900, features: [], addons: [], showOnLanding: false, isDefault: false, sortOrder: 9, createdAt: 1, updatedAt: 1 });
      const user = (await ctx.db.query('users').collect()).find((u) => u.name === 'ana')!;
      await ctx.db.patch(user._id, { planId: id });
    });
    const big = Array.from({ length: 2 }, () => 'x'.repeat(200_000));
    await branch(t, ana, BRANCH, big);
    await expect(branch(t, ana, 'branch-0002', big)).rejects.toThrow('space is full');
    await t.mutation(api.designs.uploadUrl, { sessionToken: ana.sessionToken });
    await save(t, ana, BRANCH, Array.from({ length: 4 }, () => 'x'.repeat(200_000)), { base: 1 });
    await expect(t.mutation(api.designs.uploadUrl, { sessionToken: ana.sessionToken }), 'saving still works, but there is no room for more').rejects.toThrow('space is full');
  });

  test('deleting an account leaves nothing of its branches', async () => {
    const { t, ana } = await setup();
    await branch(t, ana);
    await t.run(async (ctx) => { const user = (await ctx.db.query('users').collect()).find((u) => u.name === 'ana')!; await ctx.db.delete(user._id); });
    await t.mutation(internal.adminUsers.purgeAccount, { ownerId: ana.userId, step: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    for (const table of ['designs', 'designParts', 'designBranchBases'] as const) expect(await t.run((ctx) => ctx.db.query(table).collect()), table).toEqual([]);
  });
});
