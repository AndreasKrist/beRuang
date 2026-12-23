import assert from 'node:assert/strict';
import test from 'node:test';
import { Editor } from './helpers/editor.mjs';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { applyPatch, diffDocs, heal, readPatch } from '../src/design/model/patch.ts';

const start = (fn) => { const doc = createDocument('t', 'doc'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const change = (doc, fn) => { const e = new Edit(doc); fn(e); return e.finish(); };
/** As it travels: written down and read by someone else. */
const send = (a, b) => readPatch(JSON.stringify(diffDocs(a, b)));
const plain = (doc) => JSON.parse(JSON.stringify(doc));
const three = () => start((e, p) => { const f = e.insert(createNode('frame', { parentId: p, order: 'A', name: 'F', width: 300, height: 300 })).id; return { f, r: e.insert(createNode('rectangle', { parentId: f, order: 'A', name: 'R', repeat: { kind: 'linear', count: 3, spacing: 10, angle: 0 } })).id, t: e.insert(createNode('text', { parentId: p, order: 'B', name: 'T', text: 'Hi' })).id }; });

test('patches: there and back, for layers, fields that go away, pages, colors and the name', () => {
  const [a, ids, page] = three();
  assert.equal(diffDocs(a, a), null);
  const b = change(a, (e) => {
    e.patch(ids.r, { x: 5, repeat: undefined });
    e.remove(ids.t);
    e.insert(createNode('ellipse', { parentId: ids.f, order: 'B', fills: [solid('#FF0000')] }));
    e.patchPage(page, { background: '#000000' });
    e.name = 'New';
    e.styles = { ...e.styles, colors: { c1: { id: 'c1', name: 'Red', order: 'V', values: { base: '#FF0000' } } } };
    e.images = { i: { id: 'i', width: 1, height: 1, name: 'x' } };
  });
  const d = diffDocs(a, b);
  assert.deepEqual(d.nodes[ids.r], { s: { x: 5 }, u: ['repeat'] });
  assert.equal(d.nodes[ids.t], 0);
  assert.deepEqual(plain(applyPatch(a, send(a, b))), plain(b));
  assert.deepEqual(plain(applyPatch(b, send(b, a))), plain(a), 'and the other way');
  assert.equal(diffDocs(b, applyPatch(a, send(a, b))), null);
});

test('patches: different fields of one layer both count, and changing a deleted layer does nothing', () => {
  const [a, ids] = three();
  const moved = diffDocs(a, change(a, (e) => e.patch(ids.r, { x: 50 })));
  const colored = diffDocs(a, change(a, (e) => e.patch(ids.r, { fills: [solid('#00FF00')] })));
  for (const order of [[moved, colored], [colored, moved]]) { const n = order.reduce(applyPatch, a).nodes[ids.r]; assert.deepEqual([n.x, n.fills[0].color], [50, '#00FF00']); }
  const gone = diffDocs(a, change(a, (e) => e.remove(ids.r)));
  assert.equal([gone, moved].reduce(applyPatch, a).nodes[ids.r], undefined);
});

test('patches: a layer moved into a frame that someone deletes lands on the page', () => {
  const [a, ids, page] = three();
  const into = diffDocs(a, change(a, (e) => e.patch(ids.t, { parentId: ids.f })));
  const gone = diffDocs(a, change(a, (e) => e.remove(ids.f)));
  for (const order of [[into, gone], [gone, into]]) { const doc = order.reduce(applyPatch, a); assert.equal(doc.nodes[ids.t].parentId, page); assert.equal(doc.nodes[ids.f], undefined); }
});

test('patches: two frames moved into each other are taken apart the same way for everyone', () => {
  const [a, [f, g], page] = start((e, p) => [1, 2].map((i) => e.insert(createNode('frame', { parentId: p, order: `A${i}`, id: `n${i}` })).id));
  const one = { nodes: { [f]: { s: { parentId: g } } } }; const two = { nodes: { [g]: { s: { parentId: f } } } };
  const doc = [one, two].reduce(applyPatch, a);
  assert.deepEqual([doc.nodes[f].parentId, doc.nodes[g].parentId], [page, f]);
  assert.equal(Object.keys(heal({ ...a, pages: {} }).pages)[0], 'doc-page', 'and there is always a page');
});

test('patches from outside: nonsense is refused, missing parts are filled in', () => {
  for (const bad of ['', 'null', '[]', '3', '{"nodes":']) assert.equal(readPatch(bad), null);
  const p = readPatch('{"nodes":{"x":{"a":{"type":"script","parentId":"p","order":"V"}},"y":{"a":{"type":"rectangle","parentId":"p","order":"V"}},"z":5}}');
  assert.deepEqual(Object.keys(p.nodes), ['y']);
  assert.ok(Array.isArray(p.nodes.y.a.fills) && p.nodes.y.a.id === 'y');
});

test('who is here: one message at a time, so an old one never lands after a newer one', async () => {
  globalThis.window ??= globalThis;
  globalThis.document ??= { visibilityState: 'visible' };
  if (!navigator.onLine) Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  const { LiveSaver } = await import('../src/design/live.ts');
  const [doc, ids] = three();
  const sent = [];
  let people;
  const link = {
    push: async () => ({ ok: true, seq: 1, missing: [] }), changes: () => () => {}, people: (hear) => { people = hear; return () => {}; }, pushLast() {}, leave() {},
    here: (me) => new Promise((done, fail) => { sent.push({ me, done, fail }); }),
  };
  const saver = new LiveSaver({ cloud: { live: () => link }, owner: 'me' }, doc, 'space', 1, { base: doc, seq: 0 });
  const editor = new Editor(doc);
  saver.attach(editor);
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const row = (over) => ({ clientId: '~', name: 'Budi', pageId: 'p', cursor: [], selection: [], editing: null, seenAt: 1, ...over });
  people([row({})]);
  editor.select([ids.t]);
  await wait(120);
  editor.set({ editingText: ids.t });
  await wait(300);
  assert.equal(sent.length, 1, 'the next one waits for the answer');
  sent[0].done();
  await wait(260);
  assert.deepEqual([sent.length, sent[1].me.editing, sent[1].me.selection], [2, ids.t, [ids.t]], 'and then says how it is now');
  // One that got lost is sent again.
  sent[1].fail(new Error('offline'));
  await wait(560);
  assert.deepEqual([sent.length, sent[2].me.editing], [3, ids.t]);
  sent[2].done();
  // Having been in a text before doesn't count: whoever is in it now keeps it, whatever the ids are.
  editor.set({ editingText: null });
  people([row({ editing: ids.t, seenAt: 2 })]);
  editor.set({ editingText: ids.t });
  assert.equal(editor.state.editingText, null);
  saver.shut = true;
  for (const stop of saver.stops) stop();
});
