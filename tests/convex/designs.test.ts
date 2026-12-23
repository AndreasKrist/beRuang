/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { Editor } from '../../src/design/editorStore';
import { DesignFiles, DesignSaver, withTimeout } from '../../src/design/files';
import { createDocument, createNode, solid } from '../../src/design/model/document';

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

  test('syncs across two browser sessions of the same account and follows shared-space rules with instant revocation', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    const eve = await makeUser(t, 'eve');

    // Second browser/device session for Ana
    const anaBrowser2Token = `ana-browser-2-${'y'.repeat(40)}`;
    const hash2 = await sha256Hex(anaBrowser2Token);
    await t.run(async (ctx) => {
      await ctx.db.insert('sessions', {
        tokenHash: hash2, userId: ana.userId as Id<'users'>, createdAt: Date.now(), expiresAt: Date.now() + 86_400_000,
      });
    });

    // Browser 1 creates & saves a design; Browser 2 lists & loads the exact same design
    expect(await save(t, ana, { id: 'sync-1', parts: ['{"name":"Synced"}'] })).toMatchObject({ ok: true, revision: 1 });
    const listB2 = await t.query(api.designs.list, { sessionToken: anaBrowser2Token, spaceId: ana.spaceId });
    expect(listB2).toHaveLength(1);
    expect(listB2[0].id).toBe('sync-1');
    const loadedB2 = await t.query(api.designs.load, { sessionToken: anaBrowser2Token, id: 'sync-1' });
    expect(loadedB2).toMatchObject({ revision: 1, parts: ['{"name":"Synced"}'] });

    // Before sharing, Budi cannot read or edit Ana's design
    expect(await t.query(api.designs.list, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toEqual([]);
    expect(await t.query(api.designs.load, { sessionToken: budi.sessionToken, id: 'sync-1' })).toBeNull();
    await expect(save(t, budi, { id: 'sync-1', spaceId: ana.spaceId, base: 1, saveId: 'b1' })).rejects.toThrow('Space not found');

    // Share Ana's space with Budi: Budi can list, load, edit, and create designs in that shared space
    const membershipId = await t.run(async (ctx) =>
      ctx.db.insert('spaceMembers', {
        spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId,
        memberName: 'Budi', memberEmail: 'budi@design.test', joinedAt: Date.now(),
      })
    );
    expect(await t.query(api.designs.list, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toHaveLength(1);
    expect(await t.query(api.designs.load, { sessionToken: budi.sessionToken, id: 'sync-1' })).toMatchObject({ revision: 1 });
    expect(await save(t, budi, { id: 'sync-1', spaceId: ana.spaceId, base: 1, saveId: 'b2', parts: ['{"name":"EditedByBudi"}'] }))
      .toMatchObject({ ok: true, revision: 2 });
    expect(await t.query(api.designs.load, { sessionToken: ana.sessionToken, id: 'sync-1' }))
      .toMatchObject({ revision: 2, parts: ['{"name":"EditedByBudi"}'] });

    // Eve (non-member) still cannot read or edit
    expect(await t.query(api.designs.list, { sessionToken: eve.sessionToken, spaceId: ana.spaceId })).toEqual([]);
    expect(await t.query(api.designs.load, { sessionToken: eve.sessionToken, id: 'sync-1' })).toBeNull();
    await expect(save(t, eve, { id: 'sync-1', spaceId: ana.spaceId, base: 2, saveId: 'e1' })).rejects.toThrow('Space not found');

    // Revoke Budi's membership -> immediate loss of read/write/delete access
    await t.run(async (ctx) => ctx.db.delete(membershipId));
    expect(await t.query(api.designs.list, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toEqual([]);
    expect(await t.query(api.designs.load, { sessionToken: budi.sessionToken, id: 'sync-1' })).toBeNull();
    await expect(save(t, budi, { id: 'sync-1', spaceId: ana.spaceId, base: 2, saveId: 'b3' })).rejects.toThrow('Space not found');
    await t.mutation(api.designs.remove, { sessionToken: budi.sessionToken, id: 'sync-1' });
    expect(await t.query(api.designs.load, { sessionToken: ana.sessionToken, id: 'sync-1' })).toBeTruthy();
  });

  test('local-to-Convex migration and debounced save with retry work without data loss', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');

    // Stub minimal IndexedDB + navigator + window timers for DesignFiles & DesignSaver in Node/Vitest
    const stores = new Map<string, Map<string, unknown>>([['designs', new Map()], ['images', new Map()]]);
    const makeReq = <T,>(result: T, tx: { oncomplete?: () => void }) => {
      const req = { result, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
      queueMicrotask(() => { req.onsuccess?.(); tx.oncomplete?.(); });
      return req;
    };
    const fakeDb = {
      onclose: null, onversionchange: null,
      transaction: (storeName: string) => {
        const map = stores.get(storeName)!;
        const tx = { oncomplete: undefined as (() => void) | undefined, onerror: undefined, onabort: undefined };
        const objStore = {
          get: (k: string) => makeReq(map.get(k), tx),
          put: (val: { id?: string } | unknown, key?: string) => {
            const k = key ?? (val as { id: string }).id;
            map.set(k, val);
            return makeReq(k, tx);
          },
          delete: (k: string) => { map.delete(k); return makeReq(undefined, tx); },
          index: () => ({
            getAll: (owner: string) => makeReq([...map.values()].filter((v) => (v as { owner: string }).owner === owner), tx),
          }),
        };
        return { ...tx, set oncomplete(fn: () => void) { tx.oncomplete = fn; }, objectStore: () => objStore };
      },
    };
    const origIdb = globalThis.indexedDB;
    const origWin = globalThis.window;
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          const req = { result: fakeDb, onupgradeneeded: null as (() => void) | null, onsuccess: null as (() => void) | null, onerror: null, onblocked: null };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      },
    });
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: { setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) },
      });
    }
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });

    try {
      const { DesignFiles, DesignSaver } = await import('../../src/design/files');
      const { createDocument } = await import('../../src/design/model/document');
      const { cutParts } = await import('../../src/design/model/parts');

      let failNextSave = false;
      const cloud = {
        list: (spaceId: string) => t.query(api.designs.list, { sessionToken: ana.sessionToken, spaceId }),
        load: async (id: string) => {
          const found = await t.query(api.designs.load, { sessionToken: ana.sessionToken, id });
          return found && { spaceId: found.spaceId, revision: found.revision, doc: JSON.parse(found.parts.join('')) as unknown };
        },
        save: async ({ doc, ...rest }: { id: string; spaceId: string; name: string; doc: string; base: number; saveId: string; previousSaveId?: string; imageStorageIds: string[]; preview?: string }) => {
          if (failNextSave) {
            failNextSave = false;
            throw new Error('Simulated network failure');
          }
          return t.mutation(api.designs.save, {
            sessionToken: ana.sessionToken,
            ...rest,
            imageStorageIds: rest.imageStorageIds as Id<'_storage'>[],
            parts: cutParts(doc),
          });
        },
        remove: async (id: string) => { await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id }); },
        uploadImage: async () => { throw new Error('unused'); },
        imageUrl: () => Promise.resolve(null),
        savePictures: async () => {},
        cardPicture: () => Promise.resolve(null),
      };

      // Seed a legacy local-only design (saved under owner='local' before Convex sync)
      const legacyDoc = createDocument('Legacy Local Poster', undefined, 'Page 1');
      stores.get('designs')!.set(legacyDoc.id, {
        id: legacyDoc.id, owner: 'local', spaceId: ana.spaceId, name: legacyDoc.name,
        updatedAt: Date.now() - 5000, doc: legacyDoc, preview: null, dirty: true, revision: 0,
      });

      const files = new DesignFiles(ana.userId, cloud);
      const migrated = await files.sendUnsent(undefined, ana.spaceId);
      expect(migrated).toBe(1);

      // Verify it is now in Convex and shows onlyHere: false
      const listed = await files.list(ana.spaceId);
      expect(listed.designs).toHaveLength(1);
      expect(listed.designs[0].id).toBe(legacyDoc.id);
      expect(listed.designs[0].onlyHere).toBe(false);
      expect(await t.query(api.designs.load, { sessionToken: ana.sessionToken, id: legacyDoc.id })).toBeTruthy();

      // Test create() syncs immediately to Convex (not stuck as local-only)
      const created = await files.create(ana.spaceId, 'Fresh Banner', 'Page 1');
      const listedAfterCreate = await files.list(ana.spaceId);
      const createdEntry = listedAfterCreate.designs.find((d) => d.id === created.id);
      expect(createdEntry?.onlyHere).toBe(false);

      // Test DesignSaver error -> retry() -> Saved
      const saver = new DesignSaver(files, created, ana.spaceId);
      failNextSave = true;
      saver.change({ ...created, name: 'Updated Banner' });
      await new Promise((r) => setTimeout(r, 850));
      expect(saver.status.getState().status).toBe('failed');
      saver.retry();
      await new Promise((r) => setTimeout(r, 200));
      expect(saver.status.getState().status).toBe('saved');
      const remoteList = await t.query(api.designs.list, { sessionToken: ana.sessionToken, spaceId: ana.spaceId });
      expect(remoteList.find((d) => d.id === created.id)?.name).toBe('Updated Banner');
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: origIdb });
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWin });
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav });
    }
  });

  test('spaceDesignSystems enforces owner isolation, shared-space access, instant revocation, and payload validation', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    const eve = await makeUser(t, 'eve');

    const tokensPayload = JSON.stringify({
      modes: { base: { id: 'base', name: 'Light', order: 'V' } },
      colors: { c1: { id: 'c1', name: 'Primary', order: 'V', values: { base: '#2653F5' } } },
      texts: {},
      numbers: { n1: { id: 'n1', name: 'md', group: 'spacing', order: 'V', value: 16 } },
      shadows: {},
    });

    // Owner saves and reads Space tokens
    const saved1 = await t.mutation(api.designs.saveSpaceTokens, {
      sessionToken: ana.sessionToken,
      spaceId: ana.spaceId,
      tokensJson: tokensPayload,
    });
    expect(saved1.revision).toBe(1);
    const loaded1 = await t.query(api.designs.getSpaceTokens, { sessionToken: ana.sessionToken, spaceId: ana.spaceId });
    expect(loaded1).toMatchObject({ revision: 1, tokensJson: tokensPayload });

    // Non-members cannot read or overwrite
    expect(await t.query(api.designs.getSpaceTokens, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toBeNull();
    await expect(
      t.mutation(api.designs.saveSpaceTokens, { sessionToken: budi.sessionToken, spaceId: ana.spaceId, tokensJson: tokensPayload }),
    ).rejects.toThrow('do not have access');

    // Invalid JSON or oversized payload rejected
    await expect(
      t.mutation(api.designs.saveSpaceTokens, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, tokensJson: '{bad' }),
    ).rejects.toThrow('Invalid design tokens');
    await expect(
      t.mutation(api.designs.saveSpaceTokens, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, tokensJson: 'x'.repeat(250_001) }),
    ).rejects.toThrow('too large');

    // Share space with Budi -> Budi can read and update Space tokens
    const membershipId = await t.run(async (ctx) =>
      ctx.db.insert('spaceMembers', {
        spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId,
        memberName: 'Budi', memberEmail: 'budi@design.test', joinedAt: Date.now(),
      }),
    );
    expect(await t.query(api.designs.getSpaceTokens, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toMatchObject({ revision: 1 });
    const saved2 = await t.mutation(api.designs.saveSpaceTokens, {
      sessionToken: budi.sessionToken,
      spaceId: ana.spaceId,
      tokensJson: tokensPayload,
    });
    expect(saved2.revision).toBe(2);
    expect(await t.query(api.designs.getSpaceTokens, { sessionToken: eve.sessionToken, spaceId: ana.spaceId })).toBeNull();

    // Revoke membership -> immediate loss of access
    await t.run(async (ctx) => ctx.db.delete(membershipId));
    expect(await t.query(api.designs.getSpaceTokens, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toBeNull();
    await expect(
      t.mutation(api.designs.saveSpaceTokens, { sessionToken: budi.sessionToken, spaceId: ana.spaceId, tokensJson: tokensPayload }),
    ).rejects.toThrow('do not have access');
  });

  test('spaceLibrary and designVersions enforce owner isolation, shared-space access, revocation, and cascade delete', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');

    await save(t, ana, { id: 'd-ver', parts: ['{"name":"V1"}'] });

    // Space Library publish & read
    const libJson = JSON.stringify({ version: 1, sourceDesignId: 'd-ver', sourceDesignName: 'Poster', updatedAt: 1, items: [{ id: 'c1', name: 'Button', nodes: [] }] });
    const pub = await t.mutation(api.designs.saveSpaceLibrary, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, libraryJson: libJson });
    expect(pub.revision).toBe(1);
    expect(await t.query(api.designs.getSpaceLibrary, { sessionToken: ana.sessionToken, spaceId: ana.spaceId })).toMatchObject({ revision: 1, libraryJson: libJson });
    expect(await t.query(api.designs.getSpaceLibrary, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toBeNull();
    await expect(t.mutation(api.designs.saveSpaceLibrary, { sessionToken: budi.sessionToken, spaceId: ana.spaceId, libraryJson: libJson })).rejects.toThrow('do not have access');

    // Design Version History CRUD & isolation
    const v1 = await t.mutation(api.designs.saveVersion, { sessionToken: ana.sessionToken, designId: 'd-ver', name: 'Hero v1', docJson: '{"v":1}' });
    expect(v1.name).toBe('Hero v1');
    const listAna = await t.query(api.designs.listVersions, { sessionToken: ana.sessionToken, designId: 'd-ver' });
    expect(listAna).toHaveLength(1);
    expect(await t.query(api.designs.loadVersion, { sessionToken: ana.sessionToken, designId: 'd-ver', versionId: v1.id as Id<'designVersions'> })).toMatchObject({ docJson: '{"v":1}' });

    // Non-member Budi cannot list, load, save, or delete Ana's versions
    expect(await t.query(api.designs.listVersions, { sessionToken: budi.sessionToken, designId: 'd-ver' })).toEqual([]);
    expect(await t.query(api.designs.loadVersion, { sessionToken: budi.sessionToken, designId: 'd-ver', versionId: v1.id as Id<'designVersions'> })).toBeNull();
    await expect(t.mutation(api.designs.saveVersion, { sessionToken: budi.sessionToken, designId: 'd-ver', name: 'Hack', docJson: '{}' })).rejects.toThrow('gone');

    // Share space with Budi -> Budi can access library & versions
    const membershipId = await t.run(async (ctx) =>
      ctx.db.insert('spaceMembers', {
        spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId,
        memberName: 'Budi', memberEmail: 'budi@design.test', joinedAt: Date.now(),
      }),
    );
    expect(await t.query(api.designs.getSpaceLibrary, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toMatchObject({ revision: 1 });
    expect(await t.query(api.designs.listVersions, { sessionToken: budi.sessionToken, designId: 'd-ver' })).toHaveLength(1);

    // Revoke Budi -> instant loss of access
    await t.run(async (ctx) => ctx.db.delete(membershipId));
    expect(await t.query(api.designs.getSpaceLibrary, { sessionToken: budi.sessionToken, spaceId: ana.spaceId })).toBeNull();
    expect(await t.query(api.designs.listVersions, { sessionToken: budi.sessionToken, designId: 'd-ver' })).toEqual([]);

    // Deleting the design removes all its version snapshots cleanly
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd-ver' });
    const remainingVersions = await t.run(async (ctx) => ctx.db.query('designVersions').collect());
    expect(remainingVersions).toHaveLength(0);
  });

  test('designComments enforces owner isolation, shared-space replies/resolve, revocation, and cascade delete', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');

    await save(t, ana, { id: 'd-com', parts: ['{"name":"Review"}'] });

    // Owner pins a comment
    const c1 = await t.mutation(api.designs.addComment, {
      sessionToken: ana.sessionToken, designId: 'd-com', pageId: 'p1', x: 120, y: 240, text: 'Tighten button padding',
    });
    expect(c1.text).toBe('Tighten button padding');
    expect(await t.query(api.designs.listComments, { sessionToken: ana.sessionToken, designId: 'd-com' })).toHaveLength(1);

    // Non-member Budi cannot read or add comments
    expect(await t.query(api.designs.listComments, { sessionToken: budi.sessionToken, designId: 'd-com' })).toEqual([]);
    await expect(
      t.mutation(api.designs.addComment, { sessionToken: budi.sessionToken, designId: 'd-com', pageId: 'p1', x: 0, y: 0, text: 'Sneak' }),
    ).rejects.toThrow('gone');

    // Share space with Budi -> Budi can list, reply, and resolve
    const membershipId = await t.run(async (ctx) =>
      ctx.db.insert('spaceMembers', {
        spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId,
        memberName: 'Budi', memberEmail: 'budi@design.test', joinedAt: Date.now(),
      }),
    );
    await t.mutation(api.designs.replyComment, {
      sessionToken: budi.sessionToken, designId: 'd-com', commentId: c1.id as Id<'designComments'>, text: 'Done!',
    });
    await t.mutation(api.designs.resolveComment, {
      sessionToken: budi.sessionToken, designId: 'd-com', commentId: c1.id as Id<'designComments'>, resolved: true,
    });
    const threads = await t.query(api.designs.listComments, { sessionToken: ana.sessionToken, designId: 'd-com' });
    expect(threads[0].replies).toHaveLength(1);
    expect(threads[0].resolved).toBe(true);

    // Revoke Budi -> instant loss of access
    await t.run(async (ctx) => ctx.db.delete(membershipId));
    expect(await t.query(api.designs.listComments, { sessionToken: budi.sessionToken, designId: 'd-com' })).toEqual([]);

    // Deleting design cascades to designComments
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd-com' });
    const remaining = await t.run(async (ctx) => ctx.db.query('designComments').collect());
    expect(remaining).toHaveLength(0);
  });

  test('manages public read-only design share links securely and cascades on delete + powers listAll', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');

    await save(t, ana, { id: 'd-pub', name: 'Landing Hero', parts: ['{"name":"Landing Hero"}'] });
    await save(t, budi, { id: 'd-budi', name: 'Budi Draft', parts: ['{"name":"Budi Draft"}'] });

    // listAll only returns caller's accessible designs
    const anaList = await t.query(api.designs.listAll, { sessionToken: ana.sessionToken });
    expect(anaList.map((d) => d.id)).toEqual(['d-pub']);

    // Stranger cannot create or inspect share link for Ana's design
    expect(await t.query(api.designs.getShareLink, { sessionToken: budi.sessionToken, designId: 'd-pub' })).toBeNull();
    await expect(
      t.mutation(api.designs.createOrUpdateShareLink, { sessionToken: budi.sessionToken, designId: 'd-pub', mode: 'design' }),
    ).rejects.toThrow('gone');

    // Owner creates public share link
    const link = await t.mutation(api.designs.createOrUpdateShareLink, {
      sessionToken: ana.sessionToken, designId: 'd-pub', mode: 'prototype',
    });
    expect(link.token.length).toBeGreaterThanOrEqual(24);
    expect(link.mode).toBe('prototype');

    // Public viewer can load design WITHOUT authentication and sees no ownerId/spaceId
    const pub = await t.query(api.designs.getPublicSharedDesign, { token: link.token });
    expect(pub?.name).toBe('Landing Hero');
    expect(pub?.mode).toBe('prototype');
    expect(pub?.parts).toEqual(['{"name":"Landing Hero"}']);
    expect((pub as Record<string, unknown>)?.ownerId).toBeUndefined();
    expect((pub as Record<string, unknown>)?.spaceId).toBeUndefined();

    // Updating mode keeps same token
    const updated = await t.mutation(api.designs.createOrUpdateShareLink, {
      sessionToken: ana.sessionToken, designId: 'd-pub', mode: 'design',
    });
    expect(updated.token).toBe(link.token);
    expect(updated.mode).toBe('design');

    // Revoking immediately disables public viewer
    await t.mutation(api.designs.revokeShareLink, { sessionToken: ana.sessionToken, designId: 'd-pub' });
    expect(await t.query(api.designs.getPublicSharedDesign, { token: link.token })).toBeNull();

    // Recreate and verify deleting design cascades to designShares
    const link2 = await t.mutation(api.designs.createOrUpdateShareLink, {
      sessionToken: ana.sessionToken, designId: 'd-pub', mode: 'design',
    });
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd-pub' });
    expect(await t.query(api.designs.getPublicSharedDesign, { token: link2.token })).toBeNull();
    const shares = await t.run(async (ctx) => ctx.db.query('designShares').collect());
    expect(shares).toHaveLength(0);
  });

  test('share links let signed-in guests comment or edit, only as far as the link allows, and only this design', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    const photo = await upload(t);
    const secret = await upload(t);
    await save(t, ana, { imageStorageIds: [photo] });
    await save(t, ana, { id: 'other', imageStorageIds: [secret], saveId: 'o1' });
    const allow = (access?: 'view' | 'comment' | 'edit') => t.mutation(api.designs.createOrUpdateShareLink, { sessionToken: ana.sessionToken, designId: 'd1', mode: 'design', access });
    const { token: shareToken, access } = await allow();
    expect(access).toBe('view');
    const guest = { sessionToken: budi.sessionToken, shareToken };
    const say = (extra: object = {}) => t.mutation(api.designs.addComment, { ...guest, designId: 'd1', pageId: 'p', x: 1, y: 2, text: 'Nice', ...extra });
    const edit = (extra: object = {}) => t.mutation(api.designs.save, { ...guest, id: 'd1', spaceId: ana.spaceId, name: 'Poster', parts: ['{"b":2}'], base: 1, saveId: 'g1', imageStorageIds: [photo], ...extra });

    // View: nothing but looking.
    await expect(say()).rejects.toThrow('doesn’t allow that');
    await expect(edit()).rejects.toThrow('doesn’t allow that');
    expect(await t.query(api.designs.listComments, { ...guest, designId: 'd1' })).toEqual([]);
    expect((await t.query(api.designs.getPublicSharedDesign, { token: shareToken }))?.access).toBe('view');

    // Comment: their own words, and nobody else's.
    expect((await allow('comment')).token).toBe(shareToken);
    const anas = await t.mutation(api.designs.addComment, { sessionToken: ana.sessionToken, designId: 'd1', pageId: 'p', x: 0, y: 0, text: 'Mine' });
    const budis = await say();
    expect((await t.query(api.designs.listComments, { ...guest, designId: 'd1' })).map((c) => [c.text, c.canRemove])).toEqual([['Mine', false], ['Nice', true]]);
    await expect(t.mutation(api.designs.deleteComment, { ...guest, designId: 'd1', commentId: anas.id as Id<'designComments'> })).rejects.toThrow('your own comments');
    await t.mutation(api.designs.deleteComment, { ...guest, designId: 'd1', commentId: budis.id as Id<'designComments'> });
    await expect(edit()).rejects.toThrow('doesn’t allow that');
    await expect(say({ sessionToken: 'nobody' })).rejects.toThrow('UNAUTHORIZED');
    await expect(say({ designId: 'other' })).rejects.toThrow('doesn’t allow that');

    // Edit: this design, with the pictures it has.
    await allow('edit');
    expect(await edit()).toMatchObject({ ok: true, revision: 2 });
    expect(await t.query(api.designs.load, { ...guest, id: 'd1' })).toMatchObject({ parts: ['{"b":2}'] });
    expect(await t.query(api.designs.load, { ...guest, id: 'other' })).toBeNull();
    await expect(edit({ id: 'other', base: 1, saveId: 'g2' })).rejects.toThrow('doesn’t allow that');
    await expect(edit({ id: 'brand-new', base: 0, saveId: 'g3' })).rejects.toThrow('doesn’t allow that');
    await expect(edit({ base: 2, saveId: 'g4', imageStorageIds: [photo, secret] })).rejects.toThrow('another account');
    expect(await t.query(api.designs.imageUrl, { ...guest, storageId: photo })).toBeTruthy();
    expect(await t.query(api.designs.imageUrl, { ...guest, storageId: secret })).toBeNull();
    // Nothing else of the space opens up.
    expect(await t.query(api.designs.listVersions, { sessionToken: budi.sessionToken, designId: 'd1' })).toEqual([]);
    expect(await t.query(api.designs.getShareLink, { sessionToken: budi.sessionToken, designId: 'd1' })).toBeNull();
    await t.mutation(api.designs.remove, { sessionToken: budi.sessionToken, id: 'd1' });
    expect(await count(t, 'designs')).toBe(2);

    // Taking it back works at once, by lowering it or by ending the link.
    await allow('view');
    await expect(edit({ base: 2, saveId: 'g5' })).rejects.toThrow('doesn’t allow that');
    await allow('edit');
    await t.run(async (ctx) => { await ctx.db.patch(ana.userId as Id<'users'>, { suspendedAt: Date.now() }); });
    await expect(edit({ base: 2, saveId: 'g6' })).rejects.toThrow('doesn’t allow that');
    await t.run(async (ctx) => { await ctx.db.patch(ana.userId as Id<'users'>, { suspendedAt: undefined }); });
    await t.mutation(api.designs.revokeShareLink, { sessionToken: ana.sessionToken, designId: 'd1' });
    await expect(edit({ base: 2, saveId: 'g7' })).rejects.toThrow('doesn’t allow that');
  });

  test('withTimeout rejects stalled requests and DesignFiles.list settles cleanly when cloud fails', async () => {
    await expect(withTimeout(Promise.resolve('fast'), 50)).resolves.toBe('fast');
    await expect(withTimeout(new Promise(() => {}), 25, 'stalled')).rejects.toThrow('stalled');

    const failingCloud = {
      list: () => Promise.reject(new Error('network-down')),
      load: async () => null,
      save: async () => ({ ok: true as const, revision: 1, missing: [] }),
      remove: async () => {},
      uploadImage: async () => 'st1',
      imageUrl: async () => null,
      savePictures: async () => {},
      cardPicture: async () => null,
    };
    const files = new DesignFiles('owner-1', failingCloud);
    const result = await files.list('space-1');
    expect(result.offline).toBe(true);
    expect(result.designs).toEqual([]);
  });

  test('Editor only marks userChangeVersion dirty on real edits (not open, refitText, select, zoom, pan, or no-op commit)', () => {
    const doc = createDocument('Clean Open');
    const pageId = Object.keys(doc.pages)[0];
    const textNode = createNode('text', {
      parentId: pageId, order: 'A', name: 'Headline', text: 'Golden Hour', width: 100, height: 24,
      fills: [solid('#16161A')],
    });
    doc.nodes[textNode.id] = textNode;

    const editor = new Editor(doc);
    // Simulate web font loading changing measured text width right after opening
    editor.measure = () => ({ width: 142, height: 28 });
    expect(editor.state.userChangeVersion).toBe(0);

    editor.refitText();
    expect(editor.state.doc).not.toBe(doc);
    expect(editor.state.userChangeVersion).toBe(0);

    editor.select([textNode.id]);
    editor.pan(50, 20);
    editor.zoomTo(1.5);
    editor.zoomToFit();
    editor.setDevMode(true);
    editor.setDevMode(false);
    editor.setProtoMode(true);
    editor.setProtoMode(false);
    editor.begin();
    editor.commit();
    editor.setImageStorage('missing', 's1');
    expect(editor.state.userChangeVersion).toBe(0);

    // Real edit increments userChangeVersion
    editor.edit((e) => { e.patch(textNode.id, { x: 42 }); });
    expect(editor.state.userChangeVersion).toBe(1);

    // Undo and redo increment userChangeVersion
    editor.undo();
    expect(editor.state.userChangeVersion).toBe(2);
    editor.redo();
    expect(editor.state.userChangeVersion).toBe(3);

    // Opening a synced cloud design in DesignSaver keeps status as 'saved' (not 'saving')
    const mockCloud = {
      list: async () => [],
      load: async () => null,
      save: async () => ({ ok: true as const, revision: 3, missing: [] }),
      remove: async () => {},
      uploadImage: async () => 'st1',
      imageUrl: async () => null,
      savePictures: async () => {},
      cardPicture: async () => null,
    };
    const saver = new DesignSaver(new DesignFiles('owner-1', mockCloud), doc, 'space-1', 2);
    expect(saver.status.getState().status).toBe('saved');
  });

  test('workspace backup exports designs, versions, comments, systems, images without share tokens and restores cleanly', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');

    const img = await upload(t, 16, 'image/webp');
    await save(t, ana, { id: 'd-bak', name: 'Brand Deck', parts: ['{"name":"Brand Deck"}'], imageStorageIds: [img] });
    await t.mutation(api.designs.savePictures, { sessionToken: ana.sessionToken, id: 'd-bak', pictures: [{ nodeId: 'n1', data: PICTURE }] });
    await t.mutation(api.designs.saveVersion, { sessionToken: ana.sessionToken, designId: 'd-bak', name: 'Milestone 1', docJson: '{"snap":1}' });
    const c = await t.mutation(api.designs.addComment, {
      sessionToken: ana.sessionToken, designId: 'd-bak', pageId: 'p1', x: 50, y: 80, text: 'Check alignment',
    });
    await t.mutation(api.designs.replyComment, {
      sessionToken: ana.sessionToken, designId: 'd-bak', commentId: c.id as Id<'designComments'>, text: 'Fixed',
    });
    await t.mutation(api.designs.resolveComment, {
      sessionToken: ana.sessionToken, designId: 'd-bak', commentId: c.id as Id<'designComments'>, resolved: true,
    });
    const oldShare = await t.mutation(api.designs.createOrUpdateShareLink, {
      sessionToken: ana.sessionToken, designId: 'd-bak', mode: 'prototype',
    });
    const tokensJson = JSON.stringify({ modes: { base: { id: 'base', name: 'Light', order: 'V' } }, colors: { c1: { id: 'c1', name: 'Brand', order: 'V', values: { base: '#2653F5' } } }, texts: {}, numbers: {}, shadows: {} });
    const libJson = JSON.stringify({ version: 1, sourceDesignId: 'd-bak', sourceDesignName: 'Brand Deck', updatedAt: 1, items: [{ id: 'btn', name: 'Button', nodes: [] }] });
    await t.mutation(api.designs.saveSpaceTokens, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, tokensJson });
    await t.mutation(api.designs.saveSpaceLibrary, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, libraryJson: libJson });

    // Owner lists & exports backup data
    const listed = await t.query(api.designs.listOwnedForBackup, { sessionToken: ana.sessionToken });
    expect(listed.designs).toHaveLength(1);
    expect(listed.designSystems).toHaveLength(1);
    expect(listed.designSystems[0].libraryJson).toBe(libJson);

    const exported = await t.query(api.designs.exportDesignForBackup, { sessionToken: ana.sessionToken, id: 'd-bak' });
    expect(exported).toBeTruthy();
    expect(exported?.versions).toHaveLength(1);
    expect(exported?.comments).toHaveLength(1);
    expect(exported?.comments[0].resolved).toBe(true);
    expect(exported?.comments[0].replies).toHaveLength(1);
    expect(exported?.pictures).toEqual([{ nodeId: 'n1', data: PICTURE }]);
    expect(exported?.shareSettings).toEqual({ enabled: true, mode: 'prototype' });
    expect(JSON.stringify(exported)).not.toContain(oldShare.token);
    expect(exported?.imageUrls[String(img)]).toBeTruthy();

    // Non-owner cannot export Ana's designs or restore into Ana's space
    expect((await t.query(api.designs.listOwnedForBackup, { sessionToken: budi.sessionToken })).designs).toEqual([]);
    expect(await t.query(api.designs.exportDesignForBackup, { sessionToken: budi.sessionToken, id: 'd-bak' })).toBeNull();
    await expect(
      t.mutation(api.designs.restoreDesignFromBackup, {
        sessionToken: budi.sessionToken,
        id: 'd-bak',
        spaceId: ana.spaceId,
        name: 'Hijack',
        parts: ['{}'],
        imageStorageIds: [],
      }),
    ).rejects.toThrow('Space not found');

    // Wipe design, then restore from backup payload with a freshly uploaded image
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: 'd-bak' });
    expect(await t.query(api.designs.load, { sessionToken: ana.sessionToken, id: 'd-bak' })).toBeNull();
    expect(await t.query(api.designs.getPublicSharedDesign, { token: oldShare.token })).toBeNull();

    const restoredImg = await upload(t, 16, 'image/webp');
    const restored = await t.mutation(api.designs.restoreDesignFromBackup, {
      sessionToken: ana.sessionToken,
      id: exported!.id,
      spaceId: exported!.spaceId,
      name: exported!.name,
      parts: exported!.parts,
      imageStorageIds: [restoredImg],
      preview: exported!.preview ?? undefined,
      createdAt: exported!.createdAt,
      updatedAt: exported!.updatedAt,
      versions: exported!.versions,
      comments: exported!.comments,
      pictures: exported!.pictures,
      shareSettings: exported!.shareSettings,
    });
    expect(restored.ok).toBe(true);
    expect((await t.query(api.designs.load, { sessionToken: ana.sessionToken, id: 'd-bak' }))?.parts).toEqual(['{"name":"Brand Deck"}']);
    expect(await t.query(api.designs.listVersions, { sessionToken: ana.sessionToken, designId: 'd-bak' })).toHaveLength(1);
    const restoredComments = await t.query(api.designs.listComments, { sessionToken: ana.sessionToken, designId: 'd-bak' });
    expect(restoredComments).toHaveLength(1);
    expect(restoredComments[0].resolved).toBe(true);
    expect(restoredComments[0].replies[0].text).toBe('Fixed');

    // Share settings restored with a brand-new token (old token stays dead)
    const newShare = await t.query(api.designs.getShareLink, { sessionToken: ana.sessionToken, designId: 'd-bak' });
    expect(newShare?.mode).toBe('prototype');
    expect(newShare?.token).toBeTruthy();
    expect(newShare?.token).not.toBe(oldShare.token);
    expect(await t.query(api.designs.getPublicSharedDesign, { token: oldShare.token })).toBeNull();
    expect((await t.query(api.designs.getPublicSharedDesign, { token: newShare!.token }))?.name).toBe('Brand Deck');
  });

  test('enforces plan-backed maxDesigns, design systems, tokens, library components, and supports per-user admin overrides', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');

    // Create a tight custom plan (2 designs, 1 design system, 2 tokens, 1 library component) and assign to Ana
    await t.run(async (ctx) => {
      const now = Date.now();
      const planId = await ctx.db.insert('plans', {
        slug: 'starter-tight',
        name: 'Starter',
        accent: 'cobalt',
        priceMonthly: 0,
        currency: 'USD',
        billingPeriod: 'free',
        maxSpaces: 5,
        maxStorageMb: 16,
        maxFiles: 50,
        maxFileSizeKb: 2048,
        maxDesigns: 2,
        maxDesignSystems: 1,
        maxDesignTokens: 2,
        maxLibraryComponents: 1,
        features: [],
        addons: [],
        showOnLanding: false,
        isDefault: false,
        sortOrder: 9,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(ana.userId as Id<'users'>, { planId });
      await ctx.db.insert('spaces', {
        ownerId: ana.userId,
        clientId: 'space-ana-2',
        name: 'Second',
        accent: 'mint',
        motif: 'circle',
        createdAt: now,
      });
    });

    // Save 2 designs -> succeeds; 3rd -> rejected with plan limit error; editing existing 1st -> still succeeds
    expect(await save(t, ana, { id: 'q1' })).toMatchObject({ ok: true, revision: 1 });
    expect(await save(t, ana, { id: 'q2' })).toMatchObject({ ok: true, revision: 1 });
    await expect(save(t, ana, { id: 'q3' })).rejects.toThrow(/plan limit of 2 designs/i);
    expect(await save(t, ana, { id: 'q1', base: 1, saveId: 's2', parts: ['{"edited":true}'] })).toMatchObject({ ok: true, revision: 2 });

    // Session status reflects live designsCount + maxDesigns
    const sessionBefore = await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken });
    expect(sessionBefore.user?.usage?.designsCount).toBe(2);
    expect(sessionBefore.user?.plan?.limits?.maxDesigns).toBe(2);

    // Token cap (2 tokens allowed, 3rd blocked)
    const twoTokens = JSON.stringify({
      modes: { base: { id: 'base', name: 'Light', order: 'V' } },
      colors: {
        c1: { id: 'c1', name: 'Primary', order: 'A', values: { base: '#2653F5' } },
        c2: { id: 'c2', name: 'Surface', order: 'B', values: { base: '#FAF7F0' } },
      },
      texts: {},
    });
    const threeTokens = JSON.stringify({
      modes: { base: { id: 'base', name: 'Light', order: 'V' } },
      colors: {
        c1: { id: 'c1', name: 'Primary', order: 'A', values: { base: '#2653F5' } },
        c2: { id: 'c2', name: 'Surface', order: 'B', values: { base: '#FAF7F0' } },
        c3: { id: 'c3', name: 'Ink', order: 'C', values: { base: '#16161A' } },
      },
      texts: {},
    });
    await t.mutation(api.designs.saveSpaceTokens, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, tokensJson: twoTokens });
    await expect(
      t.mutation(api.designs.saveSpaceTokens, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, tokensJson: threeTokens }),
    ).rejects.toThrow(/plan limit of 2 design tokens/i);

    // Design system count cap (1 allowed -> 2nd space rejected)
    await expect(
      t.mutation(api.designs.saveSpaceTokens, { sessionToken: ana.sessionToken, spaceId: 'space-ana-2', tokensJson: twoTokens }),
    ).rejects.toThrow(/plan limit of 1 design systems/i);

    // Library component cap (1 allowed, 2nd blocked)
    const oneComp = JSON.stringify({ version: 1, sourceDesignId: 'q1', sourceDesignName: 'P', updatedAt: 1, items: [{ id: 'b1', name: 'Btn', nodes: [] }] });
    const twoComps = JSON.stringify({ version: 1, sourceDesignId: 'q1', sourceDesignName: 'P', updatedAt: 1, items: [{ id: 'b1', name: 'Btn', nodes: [] }, { id: 'b2', name: 'Card', nodes: [] }] });
    await t.mutation(api.designs.saveSpaceLibrary, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, libraryJson: oneComp });
    await expect(
      t.mutation(api.designs.saveSpaceLibrary, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, libraryJson: twoComps }),
    ).rejects.toThrow(/plan limit of 1 library components/i);

    // Admin sets per-user override raising maxDesigns to 4 -> Ana can now create q3!
    const adminUser = await makeUser(t, 'boss');
    await t.run(async (ctx) => {
      await ctx.db.patch(adminUser.userId as Id<'users'>, { role: 'admin', emailVerified: true });
    });
    await t.mutation(api.aiRecap.setUserAiOverride, {
      sessionToken: adminUser.sessionToken,
      targetUserId: ana.userId as Id<'users'>,
      maxDesigns: 4,
    });
    const sessionAfter = await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken });
    expect(sessionAfter.user?.plan?.limits?.maxDesigns).toBe(4);
    expect(await save(t, ana, { id: 'q3' })).toMatchObject({ ok: true, revision: 1 });
  });

  test('custom templates CRUD and maxTemplates plan limit enforcement (4.08)', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana');

    await t.run(async (ctx) => {
      const planId = await ctx.db.insert('plans', {
        slug: 'tpl-cap',
        name: 'Starter',
        accent: 'cobalt',
        priceMonthly: 0,
        currency: 'USD',
        billingPeriod: 'free',
        maxSpaces: 5,
        maxStorageMb: 16,
        maxFiles: 50,
        maxFileSizeKb: 2048,
        maxDesigns: 25,
        maxTemplates: 1,
        features: [],
        addons: [],
        showOnLanding: false,
        isDefault: false,
        sortOrder: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.patch(ana.userId as Id<'users'>, { planId });
    });

    await t.mutation(api.designs.saveTemplate, {
      sessionToken: ana.sessionToken,
      id: 'tpl-1',
      name: 'Hero Card',
      width: 800,
      height: 400,
      payloadJson: JSON.stringify({ nodes: [{ id: 'f1', type: 'frame' }], images: [] }),
    });

    await expect(
      t.mutation(api.designs.saveTemplate, {
        sessionToken: ana.sessionToken,
        id: 'tpl-2',
        name: 'Second Card',
        width: 400,
        height: 200,
        payloadJson: JSON.stringify({ nodes: [{ id: 'f2', type: 'frame' }], images: [] }),
      }),
    ).rejects.toThrow(/limit of 1 templates/i);

    await t.mutation(api.designs.renameTemplate, { sessionToken: ana.sessionToken, id: 'tpl-1', name: 'Renamed Hero' });
    const listed = await t.query(api.designs.listTemplates, { sessionToken: ana.sessionToken });
    expect(listed.length).toBe(1);
    expect(listed[0].name).toBe('Renamed Hero');

    await t.mutation(api.designs.deleteTemplate, { sessionToken: ana.sessionToken, id: 'tpl-1' });
    expect((await t.query(api.designs.listTemplates, { sessionToken: ana.sessionToken })).length).toBe(0);
  });

  test('space custom fonts upload, enforce plan limits, appear in backup index, and delete cleanly', async () => {
    const t = convexTest(schema, modules);
    const ana = await makeUser(t, 'ana-fonts');
    await t.run(async (ctx) => {
      await ctx.db.insert('spaces', {
        ownerId: ana.userId,
        clientId: 'sp-fonts',
        name: 'Brand',
        accent: '#2653F5',
        motif: 'paper',
        createdAt: Date.now(),
      });
      const planId = await ctx.db.insert('plans', {
        slug: 'font-cap',
        name: 'FontCap',
        accent: '#2653F5',
        priceMonthly: 0,
        currency: 'USD',
        billingPeriod: 'free',
        maxSpaces: 5,
        maxStorageMb: 16,
        maxFiles: 20,
        maxFileSizeKb: 512,
        maxCustomFonts: 1,
        features: [],
        addons: [],
        showOnLanding: false,
        isDefault: false,
        sortOrder: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.patch(ana.userId as Id<'users'>, { planId });
    });

    const storeBytes = async () =>
      t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3, 4])], { type: 'font/woff2' })));

    const st1 = await storeBytes();
    const saved = await t.mutation(api.designs.registerSpaceFont, {
      sessionToken: ana.sessionToken,
      spaceId: 'sp-fonts',
      id: 'font-1',
      family: 'Brand Display',
      format: 'woff2',
      storageId: st1,
    });
    expect(saved.family).toBe('Brand Display');

    const st2 = await storeBytes();
    await expect(
      t.mutation(api.designs.registerSpaceFont, {
        sessionToken: ana.sessionToken,
        spaceId: 'sp-fonts',
        id: 'font-2',
        family: 'Second Font',
        format: 'woff2',
        storageId: st2,
      }),
    ).rejects.toThrow(/limit of 1 custom fonts/i);

    const list = await t.query(api.designs.listSpaceFonts, { sessionToken: ana.sessionToken, spaceId: 'sp-fonts' });
    expect(list.length).toBe(1);
    expect(list[0].family).toBe('Brand Display');

    const backupIdx = await t.query(api.designs.listOwnedForBackup, { sessionToken: ana.sessionToken });
    expect(backupIdx.customFonts?.length).toBe(1);

    // A font whose file is gone isn't offered, and gives its place in the plan back.
    await t.run(async (ctx) => { await ctx.storage.delete(st1); });
    expect(await t.query(api.designs.listSpaceFonts, { sessionToken: ana.sessionToken, spaceId: 'sp-fonts' })).toEqual([]);
    const st3 = await storeBytes();
    await t.mutation(api.designs.registerSpaceFont, { sessionToken: ana.sessionToken, spaceId: 'sp-fonts', id: 'font-1', family: 'Brand Display', format: 'woff2', storageId: st3 });
    expect((await t.run(async (ctx) => ctx.db.query('spaceFonts').collect())).length).toBe(1);

    await t.mutation(api.designs.deleteSpaceFont, { sessionToken: ana.sessionToken, spaceId: 'sp-fonts', id: 'font-1' });
    const after = await t.query(api.designs.listSpaceFonts, { sessionToken: ana.sessionToken, spaceId: 'sp-fonts' });
    expect(after.length).toBe(0);
  });
});
