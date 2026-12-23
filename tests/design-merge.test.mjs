import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocument, createNode, Edit, packDocument, parseDocument, solid } from '../src/design/model/document.ts';
import { compareDocs, itemKey, mergeDocs, scenesOf } from '../src/design/model/merge.ts';
import { addColor } from '../src/design/model/styles.ts';

/* Branches: what each side changed, what both changed, and what comes out when they are put together. */

const start = () => {
  const doc = createDocument('Poster');
  const page = Object.keys(doc.pages)[0];
  const e = new Edit(doc);
  const add = (type, parentId, name, props = {}) => e.insert(createNode(type, { parentId, order: e.topOrder(parentId), name, ...props })).id;
  const card = add('frame', page, 'Card', { width: 400, height: 300 });
  const ids = { page, card, box: add('rectangle', card, 'Box', { x: 10, y: 10 }), ring: add('ellipse', card, 'Ring', { x: 150, y: 10 }), words: add('text', card, 'Words', { text: 'Hi', x: 10, y: 200 }) };
  // As it comes from the server: nothing in it is shared with another copy.
  return [parseDocument(JSON.parse(JSON.stringify(packDocument(e.finish())))), ids];
};
const copy = (doc) => parseDocument(JSON.parse(JSON.stringify(packDocument(doc))));
const change = (doc, fn) => { const e = new Edit(copy(doc)); fn(e); return e.finish(); };
const by = (doc, name) => Object.values(doc.nodes).find((n) => n.name === name);
const short = (list) => list.map((i) => [i.kind, i.group, i.id]);

test('a branch nobody worked in has nothing to say, also after saving and opening', () => {
  const [base] = start();
  assert.deepEqual(compareDocs(base, copy(base), copy(base)), { items: [], conflicts: [] });
  assert.deepEqual(mergeDocs(base, base, copy(base), {}).nodes, base.nodes);
});

test('different layers: both sides go in, and the list says what the branch did', () => {
  const [base, ids] = start();
  const main = change(base, (e) => { e.patch(ids.box, { x: 99 }); e.name = 'Poster 2'; });
  const branch = change(base, (e) => { e.patch(ids.ring, { fills: [solid('#EC3D96')] }); e.remove(ids.words); e.insert(createNode('rectangle', { id: 'new-one', parentId: ids.card, order: e.topOrder(ids.card), name: 'New' })); });
  const { items, conflicts } = compareDocs(base, main, branch);
  assert.deepEqual(short(items).sort(), [['added', 'nodes', 'new-one'], ['changed', 'nodes', ids.ring], ['removed', 'nodes', ids.words]].sort());
  assert.deepEqual(conflicts, []);
  const out = mergeDocs(base, main, branch, {});
  assert.deepEqual([by(out, 'Box').x, by(out, 'Ring').fills[0].color, by(out, 'Words'), !!by(out, 'New'), out.name], [99, '#EC3D96', undefined, true, 'Poster 2']);
});

test('the same layer on both sides: asked about, and the pick decides about the whole layer', () => {
  const [base, ids] = start();
  const main = change(base, (e) => e.patch(ids.box, { x: 99 }));
  const branch = change(base, (e) => e.patch(ids.box, { opacity: 0.5 }));
  const { conflicts } = compareDocs(base, main, branch);
  assert.deepEqual(conflicts, [{ group: 'nodes', id: ids.box, kind: 'changed', conflict: true, mainKind: 'changed' }]);
  const key = itemKey(conflicts[0]);
  const looks = (picks) => { const n = mergeDocs(base, main, branch, picks).nodes[ids.box]; return [n.x, n.opacity]; };
  assert.deepEqual([looks({ [key]: 'main' }), looks({ [key]: 'branch' }), looks({})], [[99, 1], [10, 0.5], [99, 1]]);
  const both = change(base, (e) => e.patch(ids.box, { x: 99 }));
  assert.deepEqual(compareDocs(base, main, both).conflicts, [], 'both did the very same');
});

test('one side deleted it, the other changed it', () => {
  const [base, ids] = start();
  const gone = change(base, (e) => e.remove(ids.box));
  const moved = change(base, (e) => e.patch(ids.box, { x: 99 }));
  const one = compareDocs(base, gone, moved).conflicts[0];
  assert.deepEqual([one.kind, one.mainKind], ['changed', 'removed']);
  assert.equal(mergeDocs(base, gone, moved, { [itemKey(one)]: 'branch' }).nodes[ids.box].x, 99, 'it comes back');
  assert.equal(mergeDocs(base, gone, moved, { [itemKey(one)]: 'main' }).nodes[ids.box], undefined);
  const other = compareDocs(base, moved, gone).conflicts[0];
  assert.deepEqual([other.kind, other.mainKind], ['removed', 'changed']);
  assert.equal(mergeDocs(base, moved, gone, { [itemKey(other)]: 'branch' }).nodes[ids.box], undefined);
  assert.deepEqual(compareDocs(base, gone, copy(gone)).conflicts, [], 'both deleted it');
});

test('what only moved along is no conflict: auto layout, groups and text that grows', () => {
  const [plain, ids] = start();
  const base = change(plain, (e) => {
    e.patch(ids.card, { layout: { direction: 'column', gap: 10, padding: [10, 10, 10, 10], justify: 'start', align: 'start', wrap: false }, sizeY: 'hug' });
    const g = e.insert(createNode('group', { id: 'group-1', parentId: ids.page, order: 'Z', name: 'Pair' })).id;
    for (const [i, x] of [[0, 600], [1, 700]]) e.insert(createNode('rectangle', { id: `pair-${i}`, parentId: g, order: `${i + 1}`, name: `P${i}`, x, y: 0, width: 50, height: 50 }));
  });
  const main = change(base, (e) => { e.patch(ids.box, { height: 200 }); e.patch('pair-0', { x: -100 }); });
  const branch = change(base, (e) => { e.patch(ids.ring, { height: 20 }); e.patch('pair-1', { width: 80 }); });
  const { items, conflicts } = compareDocs(base, main, branch);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(short(items).sort(), [['changed', 'nodes', ids.ring], ['changed', 'nodes', 'pair-1']].sort(), 'the frame and the group that grew along are not in the list');
  const out = mergeDocs(base, main, branch, {});
  assert.deepEqual([out.nodes[ids.ring].y, out.nodes[ids.words].y], [220, 250], 'the layout is worked out again with both sizes');
  assert.equal(out.nodes[ids.card].height, 10 + 200 + 10 + 20 + 10 + out.nodes[ids.words].height + 10);
  assert.equal(out.nodes['group-1'].width, 280);
});

test('something new in a frame that is gone finds a place, and a whole new frame is one line in the list', () => {
  const [base, ids] = start();
  const main = change(base, (e) => e.remove(ids.card));
  const branch = change(base, (e) => { e.insert(createNode('rectangle', { id: 'lost', parentId: ids.card, order: 'Z', name: 'Lost' })); const f = e.insert(createNode('frame', { id: 'frame-2', parentId: ids.page, order: 'Z', name: 'Second' })).id; e.insert(createNode('text', { id: 'inner', parentId: f, order: 'A', text: 'x' })); });
  const out = mergeDocs(base, main, branch, {});
  assert.equal(out.nodes.lost.parentId, ids.page);
  assert.equal(out.nodes.inner.parentId, 'frame-2');
  const { items } = compareDocs(base, base, branch);
  assert.deepEqual(items.map((i) => i.id).sort(), ['frame-2', 'lost']);
  assert.deepEqual(scenesOf(compareDocs(base, base, branch), base, base, branch).map((s) => [s.id, s.items.length]).sort(), [['frame-2', 1], [ids.card, 1]].sort());
});

test('pages and named colors merge too', () => {
  const [base] = start();
  const branch = change(base, (e) => { e.pages = { ...e.pages, p2: { id: 'p2', name: 'Page 2', order: 'Z', background: '#FFFFFF' } }; addColor(e, 'Brand', '#2653F5'); });
  const main = change(base, (e) => addColor(e, 'Warm', '#FF5626'));
  const out = mergeDocs(base, main, branch, {});
  assert.deepEqual([Object.values(out.pages).length, Object.values(out.styles.colors).map((c) => c.name).sort()], [2, ['Brand', 'Warm']]);
  assert.deepEqual(compareDocs(base, main, branch).items.map((i) => i.group).sort(), ['pages', 'styles.colors']);
});

test('random work on both sides: merging never breaks the design, and without conflicts nothing is lost', () => {
  let seed = 11;
  const next = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  for (let round = 0; round < 60; round++) {
    const [base, ids] = start();
    const work = (tag) => change(base, (e) => { for (let i = 0; i < 5; i++) { const all = Object.keys(e.nodes); const id = all[next(all.length)]; const what = next(5); if (!id || what === 0) e.insert(createNode('rectangle', { id: `${tag}-${round}-${i}`, parentId: e.nodes[ids.card] ? ids.card : ids.page, order: `Z${i}`, name: tag })); else if (what === 1) e.remove(id); else if (what === 2) e.patch(id, { x: next(500) }); else if (what === 3) e.patch(id, { opacity: next(10) / 10 }); else e.patch(id, { name: `${tag}${i}` }); } });
    const [main, branch] = [work('m'), work('b')];
    const { conflicts } = compareDocs(base, main, branch);
    for (const side of ['main', 'branch']) {
      const out = mergeDocs(base, main, branch, Object.fromEntries(conflicts.map((c) => [itemKey(c), side])));
      for (const n of Object.values(out.nodes)) assert.ok(out.nodes[n.parentId] || out.pages[n.parentId], `round ${round}: every layer has a place`);
      assert.deepEqual(copy(out).nodes, JSON.parse(JSON.stringify(out.nodes)), 'and it can be saved');
      for (const id in branch.nodes) if (!base.nodes[id]) assert.ok(out.nodes[id], 'what the branch added is there');
      for (const id in main.nodes) if (!base.nodes[id]) assert.ok(out.nodes[id], 'and what the design added');
    }
  }
});
