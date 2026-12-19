/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';

const modules = import.meta.glob('../../convex/**/!(*.*.*)*.*s');
type T = ReturnType<typeof convexTest>;

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function makeUser(t: T, name: string) {
  const token = `${name}-session-token-${'x'.repeat(40)}`;
  const tokenHash = await sha256Hex(token);
  const userId = String(await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email: `${name}@design.test`, name, createdAt: Date.now() });
    await ctx.db.insert('sessions', { tokenHash, userId: id, createdAt: Date.now(), expiresAt: Date.now() + 86_400_000 });
    await ctx.db.insert('spaces', { ownerId: String(id), clientId: `space-${name}`, name, accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    return id;
  }));
  return { sessionToken: token, userId, spaceId: `space-${name}` };
}

type User = Awaited<ReturnType<typeof makeUser>>;
const save = (t: T, u: User, extra: Partial<{ id: string; parts: string[]; base: number; saveId: string; previousSaveId: string; imageStorageIds: Id<'_storage'>[]; spaceId: string }> = {}) =>
  t.mutation(api.designs.save, {
    sessionToken: u.sessionToken, id: 'd1', spaceId: u.spaceId, name: 'Poster', parts: ['{"a":', '1}'], base: 0, saveId: 's1', imageStorageIds: [], ...extra,
  });
const upload = (t: T, size = 10, type = 'image/png') => t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(size)], { type })));
const count = (t: T, table: 'designs' | 'designParts' | 'designPictures' | 'userFiles') => t.run(async (ctx) => (await ctx.db.query(table).collect()).length);
const PICTURE = 'data:image/webp;base64,AAAA';

describe('designs', () => {
  test('saves, loads and shrinks a design, and only its owner can reach it', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    expect(await save(t, ana)).toMatchObject({ ok: true, revision: 1 });
    expect(await save(t, ana, { base: 1, parts: ['{}'], saveId: 's2' })).toMatchObject({ ok: true, revision: 2 });
    expect(await t.query(api.designs.load, { sessionToken: ana.sessionToken, id: 'd1' })).toMatchObject({ revision: 2, parts: ['{}'] });
    expect(await count(t, 'designParts')).toBe(1);

    expect(await t.query(api.designs.load, { sessionToken: budi.sessionToken, id: 'd1' })).toBeNull();
    expect(await t.query(api.designs.list, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toEqual([]);
    await t.mutation(api.designs.remove, { sessionToken: budi.sessionToken, id: 'd1' });
    expect(await count(t, 'designs')).toBe(1);
    await expect(save(t, budi, { spaceId: ana.spaceId })).rejects.toThrow('Space not found');
    await expect(t.query(api.designs.list, { sessionToken: 'nope', spaceId: ana.spaceId })).rejects.toThrow('UNAUTHORIZED');
  });

  test('refuses stale and deleted designs, but accepts a retry of its own lost save', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    await save(t, ana);
    expect(await save(t, ana, { base: 0, saveId: 's9' })).toEqual({ ok: false, reason: 'conflict' });
    expect(await save(t, ana, { base: 0, saveId: 's9', previousSaveId: 's1' })).toMatchObject({ ok: true, revision: 2 });
    expect(await save(t, ana, { id: 'other', base: 3 })).toEqual({ ok: false, reason: 'deleted' });
    expect(await save(t, ana, { id: 'big', parts: ['x'.repeat(250_001)] })).toEqual({ ok: false, reason: 'too-large' });
  });

  test('counts images once, keeps shared ones, and frees them with the last design', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    const image = await upload(t);
    await save(t, ana, { imageStorageIds: [image, image] });
    await save(t, ana, { id: 'd2', imageStorageIds: [image] });
    expect(await count(t, 'userFiles')).toBe(1);
    expect(await t.query(api.designs.imageUrl, { sessionToken: ana.sessionToken, storageId: image })).toBeTruthy();
    expect(await t.query(api.designs.imageUrl, { sessionToken: budi.sessionToken, storageId: image })).toBeNull();
    await expect(save(t, budi, { imageStorageIds: [image] })).rejects.toThrow('another account');

    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd1' });
    expect(await count(t, 'userFiles')).toBe(1);
    await save(t, ana, { id: 'd2', base: 1, saveId: 's2', imageStorageIds: [] });
    expect(await count(t, 'userFiles')).toBe(0);
    expect(await save(t, ana, { id: 'd2', base: 2, saveId: 's3', imageStorageIds: [image] })).toMatchObject({ ok: true, missing: [image] });
  });

  test('rejects files that are not images', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const file = await upload(t, 10, 'text/html');
    await expect(save(t, ana, { imageStorageIds: [file] })).rejects.toThrow('Only WebP');
    expect(await count(t, 'designs')).toBe(0);
  });

  test('live card pictures reach members of that space only', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    await save(t, ana);
    await t.run(async (ctx) => {
      await ctx.db.insert('spaces', { ownerId: ana.userId, clientId: 'private', name: 'p', accent: 'cobalt', motif: 'arch', createdAt: 0 });
      await ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'b', memberEmail: 'b', joinedAt: 0 });
    });
    await save(t, ana, { id: 'secret', spaceId: 'private' });
    for (const id of ['d1', 'secret']) await t.mutation(api.designs.savePictures, { sessionToken: ana.sessionToken, id, pictures: [{ nodeId: 'n1', data: PICTURE }] });
    const card = (id: string, designId: string) => t.mutation(api.workspace.upsertCanvasItem, {
      sessionToken: ana.sessionToken, id, spaceId: ana.spaceId, kind: 'design', x: 0, y: 0, width: 300, height: 200, zIndex: 1, tone: 'paper', title: 'Poster', content: '',
      metaJson: JSON.stringify({ designId, nodeId: 'n1' }), updatedAt: 1,
    });
    await card('c1', 'd1');
    await card('c2', 'secret');
    const see = (u: User, cardId: string) => t.query(api.designs.cardPicture, { sessionToken: u.sessionToken, cardId, spaceId: ana.spaceId });
    expect(await see(ana, 'c1')).toBe(PICTURE);
    expect(await see(budi, 'c1')).toBe(PICTURE);
    expect(await see(budi, 'c2')).toBeNull();
    const eve = await makeUser(t, 'eve');
    expect(await see(eve, 'c1')).toBeNull();
    await expect(t.mutation(api.designs.savePictures, { sessionToken: ana.sessionToken, id: 'd1', pictures: [{ nodeId: 'n1', data: 'data:text/html;base64,AAAA' }] })).rejects.toThrow();
  });

  test('deleting a space removes its designs', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const image = await upload(t);
    await save(t, ana, { imageStorageIds: [image] });
    await t.mutation(api.designs.savePictures, { sessionToken: ana.sessionToken, id: 'd1', pictures: [{ nodeId: 'n1', data: PICTURE }] });
    await t.mutation(api.workspace.deleteSpace, { sessionToken: ana.sessionToken, id: ana.spaceId });
    for (const table of ['designs', 'designParts', 'designPictures', 'userFiles'] as const) expect(await count(t, table)).toBe(0);
  });
});
