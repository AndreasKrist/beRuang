import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { collectFontFamilies, UNUSED_FONT_GRACE_MS } from '../../convex/fontCleanup';
import { makeUser, start, type T, type User } from './helpers';

const thought = (u: User, id = 'th1', extra: object = {}) => ({
  sessionToken: u.sessionToken, id, spaceId: u.spaceId, title: id, body: 'hello', tags: [], pinned: false, ...extra,
});
const card = (u: User, id: string, extra: object = {}) => ({
  sessionToken: u.sessionToken, id, spaceId: u.spaceId, kind: 'note_ref' as const, x: 0, y: 0, width: 260, height: 180, zIndex: 1,
  tone: 'paper' as const, title: '', content: '', updatedAt: 1, ...extra,
});
const read = async (t: T, u: User) => (await t.query(api.workspace.getWorkspace, { sessionToken: u.sessionToken }))!;

describe('deleting a thought', () => {
  test('removes its cards and links, and nothing brings it back but a restore', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const { sessionToken, spaceId } = ana;
    await t.mutation(api.workspace.upsertThought, thought(ana));
    await t.mutation(api.workspace.upsertThought, thought(ana, 'th2'));
    await t.mutation(api.workspace.upsertCanvasItem, card(ana, 'c1', { refNoteId: 'th1' }));
    await t.mutation(api.workspace.upsertCanvasItem, card(ana, 'c2', { refNoteId: 'th2' }));
    await t.mutation(api.workspace.createConnection, {
      sessionToken, id: 'l1', spaceId, fromId: 'c1', fromType: 'canvas_item', toId: 'c2', toType: 'canvas_item', createdAt: 1,
    });

    await t.mutation(api.workspace.deleteThought, { sessionToken, id: 'th1' });
    let state = await read(t, ana);
    expect(state.thoughts.map((x) => x.id)).toEqual(['th2']);
    expect(state.canvasItems.map((x) => x.id)).toEqual(['c2']);
    expect(state.connections).toEqual([]);

    // Saves that were already on their way, from this tab or another one.
    await t.mutation(api.workspace.upsertThought, thought(ana));
    await t.mutation(api.workspace.upsertCanvasItem, card(ana, 'c1', { refNoteId: 'th1' }));
    await t.mutation(api.workspace.upsertCanvasItem, card(ana, 'c3', { refNoteId: 'th1' }));
    state = await read(t, ana);
    expect(state.thoughts.map((x) => x.id)).toEqual(['th2']);
    expect(state.canvasItems.map((x) => x.id)).toEqual(['c2']);

    await t.mutation(api.workspace.upsertThought, thought(ana, 'th1', { restore: true }));
    await t.mutation(api.workspace.upsertThought, thought(ana, 'th1', { body: 'edited later' }));
    expect((await read(t, ana)).thoughts.find((x) => x.id === 'th1')?.body).toBe('edited later');
  });

  test('also removes the old note it was migrated from', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const { sessionToken, spaceId, userId } = ana;
    await t.mutation(api.workspace.upsertNote, { sessionToken, id: 'n1', spaceId, title: 'Old', body: '', tags: [], pinned: false, updatedAt: 1 });
    await t.mutation(api.workspace.migrateLegacyToThoughts, { sessionToken });
    expect((await read(t, ana)).thoughts).toHaveLength(1);
    await t.mutation(api.workspace.deleteThought, { sessionToken, id: 'n1' });
    await t.mutation(api.workspace.migrateLegacyToThoughts, { sessionToken });
    expect((await read(t, ana)).thoughts).toHaveLength(0);

    // Left over from deletes made before this was fixed on another device.
    await t.run((ctx) => ctx.db.insert('notes', { ownerId: userId, clientId: 'n1', spaceId, title: 'Old', body: '', tags: [], pinned: false, updatedAt: 1 }));
    await t.mutation(api.workspace.migrateLegacyToThoughts, { sessionToken });
    const state = await read(t, ana);
    expect([state.thoughts.length, state.notes.length]).toEqual([0, 0]);
  });

  test('a guest removes the thought and its card, but nothing outside the shared space', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    await t.run(async (ctx) => {
      await ctx.db.insert('spaces', { ownerId: ana.userId, clientId: 'private', name: 'P', accent: 'mint', motif: 'arch', createdAt: 1 });
      await ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 });
    });
    await t.mutation(api.workspace.upsertThought, thought(ana));
    await t.mutation(api.workspace.upsertCanvasItem, card(ana, 'c1', { refNoteId: 'th1' }));
    await t.mutation(api.workspace.upsertCanvasItem, card(ana, 'c2', { refNoteId: 'th1', spaceId: 'private' }));
    await t.mutation(api.workspace.deleteThought, { sessionToken: budi.sessionToken, id: 'th1' });
    const state = await read(t, ana);
    expect(state.thoughts).toHaveLength(0);
    expect(state.canvasItems.map((c) => c.id)).toEqual(['c2']);
  });
});

test('restoring the same links twice adds them once, whichever way round', async () => {
  const t = start();
  const { sessionToken, spaceId } = await makeUser(t, 'ana');
  const link = (id: string, fromId: string, toId: string) => t.mutation(api.workspace.createConnection, {
    sessionToken, id, spaceId, fromId, fromType: 'thought', toId, toType: 'thought', createdAt: 1, restore: true,
  });
  await link('l1', 'a', 'b');
  await link('l1', 'a', 'b');
  await link('l2', 'b', 'a');
  expect(await t.run(async (ctx) => (await ctx.db.query('connections').collect()).length)).toBe(1);
});

describe('uploaded fonts', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const upload = (t: T, type = 'font/woff2') => t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(1000)], { type })));
  const addFont = async (t: T, u: User, id: string, family: string) => t.mutation(api.designs.registerSpaceFont, {
    sessionToken: u.sessionToken, spaceId: u.spaceId, id, family, format: 'woff2', storageId: await upload(t),
  });
  const saveDesign = (t: T, u: User, id: string, family: string, base = 0) => t.mutation(api.designs.save, {
    sessionToken: u.sessionToken, id, spaceId: u.spaceId, name: id, parts: ['{"textStyle":{"fontFam', `ily":"${family}"}}`], base, saveId: `${id}-${base}`, imageStorageIds: [],
  });
  const usage = async (t: T, u: User) => (await t.query(api.auth.getAuthStatus, { sessionToken: u.sessionToken })).user!.usage;
  const run = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  test('count as fonts, not as images', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await addFont(t, ana, 'f1', 'Brand');
    expect(await usage(t, ana)).toMatchObject({ filesCount: 0, fontsCount: 1, fontBytes: 1000, storageBytes: 1000 });
    const files = await t.query(api.workspace.listUserFiles, { sessionToken: ana.sessionToken });
    expect(files.map((f) => f.kind)).toEqual(['font']);
    await t.mutation(api.workspace.deleteUserFile, { sessionToken: ana.sessionToken, storageId: files[0].storageId as never });
    expect(await t.query(api.designs.listSpaceFonts, { sessionToken: ana.sessionToken, spaceId: ana.spaceId })).toEqual([]);
  });

  test('are freed with the last design that used them, and only then', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await addFont(t, ana, 'f1', 'Brand');
    await addFont(t, ana, 'f2', 'Fresh');
    await saveDesign(t, ana, 'd1', 'Brand');
    await saveDesign(t, ana, 'd2', 'Brand');
    // Saved before designs listed their fonts.
    await t.run(async (ctx) => {
      for (const d of await ctx.db.query('designs').collect()) await ctx.db.patch(d._id, { fontFamilies: undefined });
    });
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd1' });
    await run(t);
    expect((await usage(t, ana)).fontsCount).toBe(2);
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd2' });
    await run(t);
    const left = await t.query(api.designs.listSpaceFonts, { sessionToken: ana.sessionToken, spaceId: ana.spaceId });
    expect(left.map((f) => f.family)).toEqual(['Fresh']);
    expect((await usage(t, ana)).storageBytes).toBe(1000);
  });

  test('that nothing uses go after a week, unless they are used again', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await addFont(t, ana, 'f1', 'Unused');
    await addFont(t, ana, 'f2', 'Later');
    await t.mutation(internal.fontCleanup.daily, {});
    await run(t);
    expect((await usage(t, ana)).fontsCount).toBe(2);
    await saveDesign(t, ana, 'd1', 'Later');
    vi.setSystemTime(Date.now() + UNUSED_FONT_GRACE_MS + 1000);
    await t.run(async (ctx) => {
      for (const s of await ctx.db.query('sessions').collect()) await ctx.db.patch(s._id, { expiresAt: Date.now() + 86_400_000 });
    });
    await t.mutation(internal.fontCleanup.daily, {});
    await run(t);
    const left = await t.query(api.designs.listSpaceFonts, { sessionToken: ana.sessionToken, spaceId: ana.spaceId });
    expect(left.map((f) => f.family)).toEqual(['Later']);
  });

  test('go with their space, also when a guest uploaded them, and nobody can claim a file in use', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 }));
    const storageId = await upload(t);
    await t.mutation(api.designs.registerSpaceFont, { sessionToken: budi.sessionToken, spaceId: ana.spaceId, id: 'f1', family: 'Guest', format: 'woff2', storageId });
    await expect(t.mutation(api.designs.registerSpaceFont, { sessionToken: budi.sessionToken, spaceId: budi.spaceId, id: 'f9', family: 'Copy', format: 'woff2', storageId })).rejects.toThrow('already in use');
    expect((await usage(t, budi)).storageBytes).toBe(1000);
    await t.mutation(api.workspace.deleteSpace, { sessionToken: ana.sessionToken, id: ana.spaceId });
    await run(t);
    expect((await usage(t, budi)).storageBytes).toBe(0);
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
  });

  test('are found in plain and nested design data', () => {
    expect(collectFontFamilies('{"fontFamily":"My Brand","x":"{\\"fontFamily\\":\\"Inner\\"}"}')).toEqual(['My Brand', 'Inner']);
  });
});

test('deleting a design takes the links from tasks and notes along', async () => {
  const t = start();
  const ana = await makeUser(t, 'ana');
  const { sessionToken, spaceId } = ana;
  for (const id of ['d1', 'd2']) {
    await t.mutation(api.designs.save, { sessionToken, id, spaceId, name: id, parts: ['{}'], base: 0, saveId: id, imageStorageIds: [] });
    await t.mutation(api.workspace.createConnection, { sessionToken, id: `l-${id}`, spaceId, fromId: id, fromType: 'design', toId: 'task', toType: 'todo', label: 'n:x|Layer', createdAt: 1 });
  }
  await t.mutation(api.designs.remove, { sessionToken, id: 'd1' });
  expect((await read(t, ana)).connections.map((c) => c.id)).toEqual(['l-d2']);
});
