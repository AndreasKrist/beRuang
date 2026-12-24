import { expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { makeUser, start, type T, type User } from './helpers';

const ID = 'design-main';
const upload = (t: T, type = 'image/png', size = 100) => t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(size)], { type })));

async function setup() {
  const t = start();
  const [ana, budi, cici] = [await makeUser(t, 'ana'), await makeUser(t, 'budi'), await makeUser(t, 'cici')];
  await t.mutation(api.designs.save, { sessionToken: ana.sessionToken, id: ID, spaceId: ana.spaceId, name: 'Poster', parts: ['{}'], base: 0, saveId: 's', imageStorageIds: [] });
  await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: 'budi@test.test', joinedAt: 1 }));
  const keep = async (u: User, type?: string, size?: number) => t.mutation(api.designExports.save, { sessionToken: u.sessionToken, designId: ID, storageId: await upload(t, type, size), name: ' Home@2x ', width: 780, height: 1200.4 });
  const list = (u: User) => t.query(api.designExports.list, { sessionToken: u.sessionToken, designId: ID });
  return { t, ana, budi, cici, keep, list };
}

test('an export gets a link, everyone in the space sees it, and nobody else does', async () => {
  const { t, ana, budi, cici, keep, list } = await setup();
  const made = await keep(ana);
  expect(made.url).toMatch(/^http/);
  expect(await list(budi)).toMatchObject([{ name: 'Home@2x.png', format: 'png', width: 780, height: 1200, byName: 'ana', url: made.url }]);
  expect(await list(cici)).toEqual([]);
  await expect(keep(cici)).rejects.toThrow('gone');
  await expect(t.query(api.designExports.list, { sessionToken: 'nobody', designId: ID })).rejects.toThrow('UNAUTHORIZED');
  await expect(t.mutation(api.designExports.remove, { sessionToken: cici.sessionToken, designId: ID, id: made.id })).rejects.toThrow('gone');
  expect(await list(ana)).toHaveLength(1);
  // It counts towards the storage of whoever exported it.
  await keep(budi, 'application/pdf');
  expect((await t.run((ctx) => ctx.db.query('userFiles').collect())).map((f) => [f.ownerId, f.fileName])).toEqual([[ana.userId, 'Home@2x.png'], [budi.userId, 'Home@2x.pdf']]);
});

test('only pictures and PDFs, nothing that is used elsewhere, and not from a share link', async () => {
  const { t, ana, cici, keep } = await setup();
  for (const type of ['image/svg+xml', 'text/html', 'application/zip']) await expect(keep(ana, type)).rejects.toThrow('can’t be kept');
  const mine = await upload(t);
  await t.run((ctx) => ctx.db.insert('userFiles', { ownerId: ana.userId, storageId: mine, sizeBytes: 1, contentType: 'image/png', createdAt: 1 }));
  await expect(t.mutation(api.designExports.save, { sessionToken: ana.sessionToken, designId: ID, storageId: mine, name: 'x', width: 1, height: 1 })).rejects.toThrow('already in use');
  await t.mutation(api.designs.createOrUpdateShareLink, { sessionToken: ana.sessionToken, designId: ID, mode: 'design', access: 'edit' });
  await expect(keep(cici)).rejects.toThrow('gone');
});

test('deleting an export, or the design, takes the file and its link away', async () => {
  const { t, ana, budi, keep, list } = await setup();
  const [one] = [await keep(ana), await keep(budi)];
  await t.mutation(api.designExports.remove, { sessionToken: budi.sessionToken, designId: ID, id: one.id });
  expect(await list(ana)).toHaveLength(1);
  const left = () => t.run(async (ctx) => [(await ctx.db.system.query('_storage').collect()).length, (await ctx.db.query('userFiles').collect()).length, (await ctx.db.query('designExports').collect()).length]);
  expect(await left()).toEqual([1, 1, 1]);
  await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: ID });
  expect(await left()).toEqual([0, 0, 0]);
});
