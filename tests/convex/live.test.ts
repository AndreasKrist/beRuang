import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { Editor } from '../../src/design/editorStore';
import type { DesignCloud, DesignFiles } from '../../src/design/files';
import { assemble, LiveSaver, type LiveLink, type PeerRow } from '../../src/design/live';
import { createDocument, createNode, packDocument, solid } from '../../src/design/model/document';
import type { DesignDocument } from '../../src/design/model/types';
import { start, type T } from './helpers';

type User = { sessionToken: string; name: string };
const join = async (t: T, name: string): Promise<User> => ({ name, sessionToken: (await t.mutation(api.auth.registerWithEmail, { name, email: `${name}@example.com`, password: 'kopi-sore-hari-9' })).sessionToken });
const ID = 'design-1';
const CLIENT = (n: number) => `client-${n}`;

/** Ana's design, open for Budi through a link that allows editing. */
async function shared(t: T) {
  const [ana, budi] = [await join(t, 'Ana'), await join(t, 'Budi')];
  await t.mutation(api.workspace.upsertSpace, { sessionToken: ana.sessionToken, id: 'space-1', name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: 1 });
  const doc = createDocument('Poster', ID);
  const page = Object.keys(doc.pages)[0];
  const frame = createNode('frame', { id: 'frame', parentId: page, order: 'A', name: 'Card', width: 400, height: 300 });
  const box = createNode('rectangle', { id: 'box', parentId: 'frame', order: 'A', name: 'Box', fills: [solid('#2653F5')] });
  const full: DesignDocument = { ...doc, nodes: { frame, box } };
  await t.mutation(api.designs.save, { sessionToken: ana.sessionToken, id: ID, spaceId: 'space-1', name: 'Poster', parts: [JSON.stringify(packDocument(full))], base: 0, saveId: 's-1', imageStorageIds: [] });
  const link = async (access: 'view' | 'comment' | 'edit') => (await t.mutation(api.designs.createOrUpdateShareLink, { sessionToken: ana.sessionToken, designId: ID, mode: 'design', access })).token;
  return { ana, budi, page, full, link, shareToken: await link('edit') };
}
let count = 0;
const push = (t: T, who: { sessionToken: string; shareToken?: string }, patch: object, extra: object = {}) =>
  t.mutation(api.designLive.push, { sessionToken: who.sessionToken, ...(who.shareToken ? { shareToken: who.shareToken } : {}), designId: ID, clientId: CLIENT(1), opId: `op-${String(++count).padStart(6, '0')}`, patch: JSON.stringify(patch), ...extra });
const load = async (t: T, who: User) => { const r = await t.query(api.designs.load, { sessionToken: who.sessionToken, id: ID }); return { ...r!, doc: assemble(JSON.parse(r!.parts.join('')), r!.ops) }; };

beforeEach(() => { vi.useFakeTimers(); vi.stubEnv('RESEND_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('the log of changes', () => {
  test('gives every change the next number, once, and only to people who may edit', async () => {
    const t = start();
    const { ana, budi, shareToken, link } = await shared(t);
    const guest = { sessionToken: budi.sessionToken, shareToken };
    expect(await push(t, ana, { nodes: { box: { s: { x: 5 } } } })).toEqual({ ok: true, seq: 1, missing: [] });
    const twice = { opId: 'op-the-same' };
    expect(await push(t, guest, { name: 'New' }, twice)).toMatchObject({ seq: 2 });
    expect(await push(t, guest, { name: 'New' }, twice)).toMatchObject({ seq: 2 });
    const news = await t.query(api.designLive.changes, { ...guest, designId: ID, after: 1 });
    expect(news).toMatchObject({ seq: 2, ops: [{ seq: 2, patch: '{"name":"New"}' }] });
    expect((await load(t, ana)).doc).toMatchObject({ name: 'New', nodes: { box: { x: 5 } } });
    expect((await t.query(api.designs.list, { sessionToken: ana.sessionToken, spaceId: 'space-1' }))[0].name).toBe('New');

    await expect(push(t, { sessionToken: budi.sessionToken }, {})).rejects.toThrow('design is gone');
    await expect(push(t, guest, {}, { patch: 'nope' })).rejects.toThrow('Invalid');
    await expect(push(t, { sessionToken: 'nobody', shareToken }, {})).rejects.toThrow('UNAUTHORIZED');
    expect(await push(t, ana, {}, { patch: `{"x":"${'y'.repeat(700_000)}"}` })).toEqual({ ok: false, reason: 'too-large' });
    await link('comment');
    await expect(push(t, guest, {})).rejects.toThrow('doesn’t allow that');
    expect(await t.query(api.designLive.changes, { ...guest, designId: ID, after: 0 })).toBeNull();
    expect(await t.query(api.designLive.people, { ...guest, designId: ID })).toEqual([]);
  });

  test('the full copy takes changes in, and never loses ones it doesn’t know', async () => {
    const t = start();
    const { ana, full } = await shared(t);
    for (const x of [1, 2, 3]) await push(t, ana, { nodes: { box: { s: { x } } } });
    const save = (extra: object) => t.mutation(api.designs.save, { sessionToken: ana.sessionToken, id: ID, spaceId: 'space-1', name: 'Poster', parts: [JSON.stringify(packDocument({ ...full, nodes: { ...full.nodes, box: { ...full.nodes.box, x: 2 } } }))], base: 1, saveId: `s-${++count}`, imageStorageIds: [], ...extra });
    // An old tab that knows nothing about the log would throw three changes away.
    expect(await save({})).toEqual({ ok: false, reason: 'conflict' });
    expect(await save({ seq: 9 })).toEqual({ ok: false, reason: 'behind' });
    expect(await save({ seq: 2 })).toMatchObject({ ok: true });
    expect(await load(t, ana)).toMatchObject({ seq: 3, doc: { nodes: { box: { x: 3 } } } });
    expect((await load(t, ana)).ops).toHaveLength(1);
    // Later on, what is in the full copy leaves the log.
    vi.advanceTimersByTime(120_000);
    await push(t, ana, { nodes: { box: { s: { x: 4 } } } });
    await save({ seq: 3 });
    const kept = await t.run(async (ctx) => (await ctx.db.query('designOps').collect()).map((o) => o.seq));
    expect(kept).toEqual([4]);
    // Replacing everything only works for whoever has seen everything, and tells the others.
    expect(await save({ seq: 3, replaces: CLIENT(1) })).toEqual({ ok: false, reason: 'behind' });
    expect(await save({ seq: 4, replaces: CLIENT(1) })).toMatchObject({ ok: true });
    expect(await t.query(api.designLive.changes, { sessionToken: ana.sessionToken, designId: ID, after: 4 })).toMatchObject({ seq: 5, ops: [{ seq: 5, clientId: CLIENT(1), patch: null }] });
    expect(await load(t, ana)).toMatchObject({ seq: 5, ops: [], doc: { nodes: { box: { x: 2 } } } });
  });

  test('a picture counts from the change that brings it, and stays while the copy doesn’t have it', async () => {
    const t = start();
    const { ana, budi, shareToken, full } = await shared(t);
    const file = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(9)], { type: 'image/png' }))) as Id<'_storage'>;
    await push(t, { sessionToken: budi.sessionToken, shareToken }, { images: {} }, { images: [file] });
    expect(await t.query(api.designs.imageUrl, { sessionToken: ana.sessionToken, storageId: file })).toBeTruthy();
    await t.mutation(api.designs.save, { sessionToken: ana.sessionToken, id: ID, spaceId: 'space-1', name: 'P', parts: [JSON.stringify(packDocument(full))], base: 1, saveId: 's-x', imageStorageIds: [], seq: 0, preview: 'data:image/webp;base64,AAAA' });
    expect(await t.query(api.designs.imageUrl, { sessionToken: ana.sessionToken, storageId: file })).toBeTruthy();
  });

  test('people: one row for each tab, only for editors, gone when they leave or the design does', async () => {
    const t = start();
    const { ana, budi, shareToken } = await shared(t);
    const here = (who: User, n: number, extra: object = {}) => t.mutation(api.designLive.here, { sessionToken: who.sessionToken, designId: ID, shareToken, clientId: CLIENT(n), pageId: 'p', cursor: [1.4, 2], selection: ['box'], ...extra });
    await here(ana, 1); await here(ana, 2); await here(budi, 3);
    const list = () => t.query(api.designLive.people, { sessionToken: ana.sessionToken, designId: ID });
    expect((await list()).map((p) => [p.name, p.cursor])).toEqual([['Ana', [1, 2]], ['Ana', [1, 2]], ['Budi', [1, 2]]]);
    expect(Object.keys((await list())[0])).not.toContain('userId');
    // Nobody moves someone else's mouse, or makes them leave.
    vi.advanceTimersByTime(1000);
    await here(budi, 1, { cursor: [99, 99] });
    await t.mutation(api.designLive.leave, { sessionToken: budi.sessionToken, clientId: CLIENT(1) });
    expect((await list())[0].cursor).toEqual([1, 2]);
    await t.mutation(api.designLive.leave, { sessionToken: budi.sessionToken, clientId: CLIENT(3) });
    expect(await list()).toHaveLength(2);
    vi.advanceTimersByTime(50_000);
    expect(await list()).toHaveLength(0);
    vi.advanceTimersByTime(300_000);
    await t.mutation(internal.designLive.clean, {});
    await push(t, ana, { name: 'x' });
    await t.mutation(api.designs.remove, { sessionToken: ana.sessionToken, id: ID });
    expect(await t.run(async (ctx) => [(await ctx.db.query('designPeers').collect()).length, (await ctx.db.query('designOps').collect()).length, (await ctx.db.query('designLive').collect()).length])).toEqual([0, 0, 0]);
  });
});

// ---------------------------------------------------------------- editors that share a design

/** Several editors on one backend. News arrives when `deliver` says so, late and in clumps, like on a real network. */
async function together(t: T, people: { user: User; shareToken?: string }[]) {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
  const all = [];
  for (const { user, shareToken } of people) {
    const place = { sessionToken: user.sessionToken, designId: ID, ...(shareToken ? { shareToken } : {}) };
    const ears = new Map<object, { after: number; fn: Parameters<LiveLink['changes']>[1] }>();
    const eyes = new Set<(rows: PeerRow[]) => void>();
    const read = async () => { const r = (await t.query(api.designs.load, { sessionToken: user.sessionToken, id: ID, ...(shareToken ? { shareToken } : {}) }))!; return { spaceId: r.spaceId, revision: r.revision, seq: r.seq, ops: r.ops, doc: JSON.parse(r.parts.join('')) as unknown }; };
    const online = { is: true };
    const net = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => { if (!online.is) throw new Error('Network error'); return await fn(...a); };
    const link: LiveLink = {
      push: net(async (op) => await t.mutation(api.designLive.push, { ...place, ...op, images: op.images as Id<'_storage'>[] })),
      changes: (after, fn) => { const key = {}; ears.set(key, { after, fn }); return () => ears.delete(key); },
      people: (fn) => { eyes.add(fn); return () => eyes.delete(fn); },
      here: net(async (me) => { await t.mutation(api.designLive.here, { ...place, ...me }); }),
      pushLast: (op) => { void t.mutation(api.designLive.push, { ...place, ...op, last: true }); },
      leave: () => {},
    };
    const cloud = {
      live: () => link, load: net(read), uploadImage: async () => '',
      save: net(async ({ doc, ...rest }: Parameters<DesignCloud['save']>[0]) => await t.mutation(api.designs.save, { sessionToken: user.sessionToken, ...(shareToken ? { shareToken } : {}), ...rest, imageStorageIds: [], parts: [doc] })),
    } as unknown as DesignCloud;
    const first = await read();
    const base = assemble(first.doc, first.ops);
    const editor = new Editor(base);
    const saver = new LiveSaver({ owner: user.name, cloud } as unknown as DesignFiles, base, 'space-1', first.revision, { base, seq: first.seq });
    let version = 0;
    editor.store.subscribe((s) => { if (s.busy || s.userChangeVersion === version) return; version = s.userChangeVersion; saver.change(s.doc); });
    saver.attach(editor);
    const deliver = async () => {
      if (!online.is) return;
      for (const { after, fn } of [...ears.values()]) fn(await t.query(api.designLive.changes, { ...place, after }));
      const rows = await t.query(api.designLive.people, place);
      eyes.forEach((fn) => fn(rows));
    };
    all.push({ user, editor, saver, deliver, online });
  }
  const settle = async () => { for (let i = 0; i < 12; i++) { await vi.advanceTimersByTimeAsync(700); for (const p of all) await p.deliver(); } };
  return { all, settle };
}
const plain = (doc: DesignDocument) => JSON.parse(JSON.stringify(doc)) as DesignDocument;
const move = (e: Editor, id: string, x: number) => e.edit((k) => { k.patch(id, { x }); });

describe('editing together', () => {
  test('changes reach the others, both on one layer count, and undo only takes back your own', async () => {
    const t = start();
    const { ana, budi, shareToken } = await shared(t);
    const { all: [a, b], settle } = await together(t, [{ user: ana }, { user: budi, shareToken }]);
    await settle();
    expect(a.editor.state.peers.map((p) => p.name)).toEqual(['Budi']);
    move(a.editor, 'box', 50);
    b.editor.edit((e) => { e.patch('box', { fills: [solid('#FF5626')] }); });
    await settle();
    for (const p of [a, b]) expect(p.editor.state.doc.nodes.box).toMatchObject({ x: 50, fills: [{ color: '#FF5626' }] });
    a.editor.undo();
    await settle();
    for (const p of [a, b]) expect(p.editor.state.doc.nodes.box).toMatchObject({ x: 0, fills: [{ color: '#FF5626' }] });
    a.editor.redo();
    await settle();
    // Budi moves it after Ana did: Ana's undo leaves that alone.
    move(b.editor, 'box', 80);
    await settle();
    a.editor.undo();
    await settle();
    for (const p of [a, b]) expect(p.editor.state.doc.nodes.box.x).toBe(80);
    expect(a.saver.status.getState().status).toBe('saved');
  });

  test('something from someone else in the middle of a drag, and a drag that is given up', async () => {
    const t = start();
    const { ana, budi, shareToken } = await shared(t);
    const { all: [a, b], settle } = await together(t, [{ user: ana }, { user: budi, shareToken }]);
    await settle();
    a.editor.begin();
    a.editor.preview((e) => { e.patch('box', { x: 10 }); });
    await settle();
    expect(b.editor.state.doc.nodes.box.x).toBe(10);
    b.editor.edit((e) => { e.patch('box', { opacity: 0.5 }); });
    await settle();
    a.editor.preview((e) => { e.patch('box', { x: 20 }); });
    expect(a.editor.state.doc.nodes.box).toMatchObject({ x: 20, opacity: 0.5 });
    a.editor.cancel();
    a.saver.change(a.editor.state.doc);
    await settle();
    for (const p of [a, b]) expect(p.editor.state.doc.nodes.box).toMatchObject({ x: 0, opacity: 0.5 });
  });

  test('one person types in a text at a time', async () => {
    const t = start();
    const { ana, budi, shareToken } = await shared(t);
    const { all: [a, b], settle } = await together(t, [{ user: ana }, { user: budi, shareToken }]);
    a.editor.edit((e) => { e.insert(createNode('text', { id: 'words', parentId: 'frame', order: 'B', text: 'Hi' })); });
    await settle();
    a.editor.set({ editingText: 'words' });
    await settle();
    let told = '';
    b.saver.onTextTaken = (name) => { told = name; };
    b.editor.set({ editingText: 'words' });
    expect([b.editor.state.editingText, told, a.editor.state.editingText]).toEqual([null, 'Ana', 'words']);
  });

  test('offline for a while: the work goes on top of what the others did', async () => {
    const t = start();
    const { ana, budi, shareToken } = await shared(t);
    const { all: [a, b], settle } = await together(t, [{ user: ana }, { user: budi, shareToken }]);
    await settle();
    b.online.is = false;
    b.editor.edit((e) => { e.insert(createNode('ellipse', { id: 'dot', parentId: 'frame', order: 'C' })); });
    move(b.editor, 'box', 7);
    for (let i = 0; i < 25; i++) { a.editor.edit((e) => { e.patch('frame', { width: 400 + i }); e.patch('box', { y: i }); }); await vi.advanceTimersByTimeAsync(400); await a.deliver(); }
    await vi.advanceTimersByTimeAsync(130_000);
    await a.deliver();
    b.online.is = true;
    await settle(); await settle();
    for (const p of [a, b]) { expect(p.editor.state.doc.nodes.dot).toBeTruthy(); expect(p.editor.state.doc.nodes.box).toMatchObject({ x: 7, y: 24 }); }
    expect(plain(a.editor.state.doc)).toEqual(plain(b.editor.state.doc));
  });

  test('a change right before the tab closes still arrives', async () => {
    const t = start();
    const { ana, budi, shareToken } = await shared(t);
    const { all: [a, b], settle } = await together(t, [{ user: ana }, { user: budi, shareToken }]);
    await settle();
    move(b.editor, 'box', 33);
    b.saver.goodbye();
    b.saver.end();
    await vi.advanceTimersByTimeAsync(300);
    await a.deliver();
    expect(a.editor.state.doc.nodes.box.x).toBe(33);
    // Next time that device knows it arrived, and doesn't put it over what came later.
    expect((await load(t, ana)).farewells).toHaveLength(1);
  });

  test('taking someone’s access away stops them, and keeps their work on their own device', async () => {
    const t = start();
    const { ana, budi, shareToken, link } = await shared(t);
    const { all: [a, b], settle } = await together(t, [{ user: ana }, { user: budi, shareToken }]);
    await settle();
    await link('view');
    move(b.editor, 'box', 99);
    await settle();
    expect(b.saver.status.getState()).toMatchObject({ status: 'failed', problem: expect.stringContaining('can’t change this design') });
    expect([a.editor.state.doc.nodes.box.x, b.editor.state.doc.nodes.box.x]).toEqual([0, 99]);
  });

  for (const seed of [1, 2, 3, 4, 5, 6]) {
    test(`three people doing anything at any time end up with the same design (${seed})`, async () => {
      const t = start();
      const { ana, budi, shareToken } = await shared(t);
      const { all, settle } = await together(t, [{ user: ana }, { user: budi, shareToken }, { user: ana }]);
      let s = seed * 7919;
      const next = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
      let made = 0;
      for (let i = 0; i < 140; i++) {
        const p = all[next(3)];
        const { nodes, pages } = p.editor.state.doc;
        const ids = Object.keys(nodes);
        const id = ids[next(ids.length)];
        const homes = [...ids.filter((k) => ['frame', 'group'].includes(nodes[k].type)), ...Object.keys(pages)];
        const what = next(12);
        if (what < 4 && id) p.editor.edit((e) => { e.patch(id, { x: next(500), y: next(500) }); });
        else if (what === 4 && id) p.editor.edit((e) => { e.patch(id, { fills: [solid(`#${String(next(999999)).padStart(6, '0')}`)] }); });
        else if (what < 7) p.editor.edit((e) => { e.insert(createNode(next(3) ? 'rectangle' : 'frame', { id: `n${++made}`, parentId: homes[next(homes.length)], order: `B${made}` })); });
        else if (what === 7 && id) p.editor.edit((e) => { e.remove(id); });
        else if (what === 8 && id) { const home = homes[next(homes.length)]; const inside = (k: string): boolean => k === id || (!!nodes[k] && inside(nodes[k].parentId)); if (!inside(home)) p.editor.edit((e) => { e.patch(id, { parentId: home }); }); }
        else if (what === 9) p.editor.undo();
        else if (what === 10) p.editor.redo();
        else p.editor.edit((e) => { e.name = `Name ${i}`; });
        await vi.advanceTimersByTimeAsync(next(260));
        if (!next(3)) await all[next(3)].deliver();
      }
      await settle(); await settle();
      const server = plain((await load(t, ana)).doc);
      for (const p of all) { expect(plain(p.editor.state.doc)).toEqual(server); expect(p.saver.status.getState().status).toBe('saved'); }
      // And later, with everything in the full copy.
      await vi.advanceTimersByTimeAsync(120_000);
      const later = await load(t, ana);
      expect(later.ops).toHaveLength(0);
      expect(plain(later.doc)).toEqual(server);
      all.forEach((p) => p.saver.end());
    });
  }
});
