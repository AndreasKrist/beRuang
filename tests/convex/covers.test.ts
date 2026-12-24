import { expect, test } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { makeUser, start } from './helpers';

/* The picture of a design lives apart from its row, which is read on every change while people edit. */

const ID = 'design-main';
const [ONE, TWO] = ['data:image/webp;base64,AAAA', 'data:image/webp;base64,BBBB'];

async function setup() {
  const t = start();
  const ana = await makeUser(t, 'ana');
  const me = { sessionToken: ana.sessionToken };
  const save = (saveId: string, base: number, preview?: string, id = ID) => t.mutation(api.designs.save, { ...me, id, spaceId: ana.spaceId, name: 'Poster', parts: ['{}'], base, saveId, imageStorageIds: [], preview });
  const list = async () => (await t.query(api.designs.list, { ...me, spaceId: ana.spaceId })).map((d) => d.preview);
  const covers = () => t.run(async (ctx) => (await ctx.db.query('designCovers').collect()).map((c) => [c.designId, c.preview]));
  const rows = () => t.run(async (ctx) => (await ctx.db.query('designs').collect()).map((d) => d.preview ?? null));
  return { t, ana, me, save, list, covers, rows };
}

test('a picture goes to its own table, stays when a save brings none, and never into the row', async () => {
  const { t, me, save, list, covers, rows } = await setup();
  await save('a', 0, ONE);
  await save('b', 1);
  expect([await list(), await covers(), await rows()]).toEqual([[ONE], [[ID, ONE]], [null]]);
  await save('c', 2, 'data:text/html;base64,AAAA');
  await save('d', 3, `data:image/webp;base64,${'A'.repeat(100_000)}`);
  expect(await list()).toEqual([ONE]);
  await save('e', 4, TWO);
  expect([await list(), await covers()]).toEqual([[TWO], [[ID, TWO]]]);
  expect((await t.query(api.designs.exportDesignForBackup, { ...me, id: ID }))!.preview).toBe(TWO);
  await t.mutation(api.designBranches.create, { ...me, designId: ID, id: 'branch-1', name: 'B', parts: ['{}'], imageStorageIds: [] });
  expect(await covers()).toEqual([[ID, TWO], ['branch-1', TWO]]);
});

test('older designs show the picture from their row until it is moved, by a save or for all at once', async () => {
  const { t, save, list, covers, rows } = await setup();
  await save('a', 0);
  await save('a2', 0, undefined, 'design-two');
  const old = () => t.run(async (ctx) => { for (const d of await ctx.db.query('designs').collect()) await ctx.db.patch(d._id, { preview: ONE }); });
  await old();
  expect(await list()).toEqual([ONE, ONE]);
  await save('b', 1);
  expect([await list(), await covers(), await rows()]).toEqual([[ONE, ONE], [[ID, ONE]], [null, ONE]]);
  for (let i = 0; i < 2; i++) await t.mutation(internal.designCovers.moveAll, {});
  expect([await list(), await covers(), await rows()]).toEqual([[ONE, ONE], [[ID, ONE], ['design-two', ONE]], [null, null]]);
  // A newer picture isn't replaced by what an old row still has.
  await save('c', 2, TWO);
  await old();
  await t.mutation(internal.designCovers.moveAll, {});
  expect(await covers()).toEqual([[ID, TWO], ['design-two', ONE]]);
});

test('deleting a design deletes its picture', async () => {
  const { t, me, save, covers } = await setup();
  await save('a', 0, ONE);
  await t.mutation(api.designs.remove, { ...me, id: ID });
  expect(await covers()).toEqual([]);
});
