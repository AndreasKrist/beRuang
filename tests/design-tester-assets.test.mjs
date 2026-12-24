import assert from 'node:assert/strict';
import test from 'node:test';
import { Editor } from './helpers/editor.mjs';
import { setSize } from '../src/design/model/commands.ts';
import { childrenOf, createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { dressIcon, iconPaint, insertIcon, swapIcon } from '../src/design/model/iconLayer.ts';
import { PHOTO_COLORS, hasColor } from '../src/design/model/photoColors.ts';
const { Actions } = await import('../src/design/actions.ts');

/* What a tester ran into with photos and icons. */

const LINE = { name: 'arrow-right', words: '', d: 'M5 12h14M12 5l7 7-7 7' };
const HEART = { name: 'heart', words: '', d: 'M2 2h252v252H2z' };
const open = (make) => {
  const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc);
  const ids = make((type, parentId, props) => e.insert(createNode(type, { parentId: parentId ?? page, order: e.topOrder(parentId ?? page), ...props })).id, e);
  const editor = new Editor(e.finish());
  editor.set({ viewport: { width: 1000, height: 800 }, camera: { x: 0, y: 0, zoom: 1 } });
  return { editor, actions: new Actions(editor), ids, page, node: (id) => editor.state.doc.nodes[id] };
};
const image = (id, width = 1200, height = 800) => ({ id, name: `${id}.jpg`, width, height });

test('an icon comes in the size, color and line that were asked for, and its line grows along', () => {
  const { editor, ids, node, page } = open(() => ({}));
  editor.edit((e) => { ids.icon = insertIcon(e, LINE, 'lucide', page, 100, 100, { size: 24, color: '#EC3D96', weight: 1.5 }); });
  const line = () => childrenOf(editor.state.doc.nodes, ids.icon)[0];
  assert.deepEqual([node(ids.icon).width, node(ids.icon).x, line().strokeWidth, line().strokes[0].color], [24, 88, 1.5, '#EC3D96']);
  editor.edit((e) => setSize(e, ids.icon, { width: 96 }));
  assert.deepEqual([node(ids.icon).height, line().strokeWidth], [96, 6]);
  editor.edit((e) => dressIcon(e, ids.icon, { weight: 2, paint: solid('#2653F5') }));
  assert.deepEqual([line().strokeWidth, line().strokes[0].color], [8, '#2653F5']);
  // Inside a group that is made smaller as well.
  editor.edit((e) => setSize(e, ids.icon, { width: 12 }));
  assert.equal(line().strokeWidth, 1);
});

test('swapping an icon keeps its size, place and color, also for one that is drawn another way', () => {
  const { editor, ids, node, page } = open(() => ({}));
  editor.edit((e) => { ids.icon = insertIcon(e, LINE, 'lucide', page, 100, 100, { size: 32, color: '#FF5626', weight: 2 }); });
  editor.edit((e) => { swapIcon(e, ids.icon, HEART, 'phosphor'); });
  const n = node(ids.icon);
  const [shape, ...more] = childrenOf(editor.state.doc.nodes, ids.icon);
  assert.deepEqual([n.name, n.width, n.x, more.length, shape.fills[0].color, shape.strokes.length], ['heart', 32, 84, 0, '#FF5626', 0]);
  assert.ok(shape.width <= 32);
  editor.edit((e) => { e.patch(ids.icon, { name: 'Like' }); swapIcon(e, ids.icon, LINE, 'lucide'); });
  assert.deepEqual([node(ids.icon).name, iconPaint({ nodes: editor.state.doc.nodes }, ids.icon).color], ['Like', '#FF5626'], 'a name of its own stays');
});

test('a photo fills an empty frame, and another one keeps the crop of the first', () => {
  const { editor, actions, ids, node } = open((put) => { const screen = put('frame', null, { width: 800, height: 700 }); return { screen, card: put('frame', screen, { x: 20, y: 20, width: 320, height: 400 }), text: put('text', screen, { text: 'Hi', x: 500, y: 20 }) }; });
  editor.select([ids.card]);
  actions.addImages([image('a')]);
  assert.deepEqual([node(ids.card).fills[0].imageId, childrenOf(editor.state.doc.nodes, ids.card).length], ['a', 0]);
  editor.edit((e) => e.patch(ids.card, { fills: [{ ...e.nodes[ids.card].fills[0], zoom: 2, panX: 0.5 }] }));
  editor.set({ replacing: { kind: 'photo', ids: [ids.card] } });
  actions.addImages([image('b')]);
  const [fill] = node(ids.card).fills;
  assert.deepEqual([fill.imageId, fill.zoom, fill.panX, editor.state.replacing], ['b', 2, 0.5, null]);
  editor.select([ids.text]);
  actions.addImages([image('c')]);
  assert.equal(node(editor.state.selection[0]).parentId, ids.screen, 'next to other things it is a layer of its own');
  editor.set({ replacing: { kind: 'photo', ids: [ids.card] } });
  editor.select([ids.text]);
  assert.equal(editor.state.replacing, null, 'picking something else ends it');
  actions.addImages([image('d')], { x: 60, y: 60 }, ids.card);
  assert.equal(node(ids.card).fills[0].imageId, 'd', 'dropped on it');
});

test('the color filter looks at the picture', () => {
  const of = (hex, share = 1) => Array.from({ length: 100 }, (_, i) => (i < share * 100 ? [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)) : [128, 128, 128]).concat(255)).flat();
  for (const [name, hex] of Object.entries(PHOTO_COLORS)) for (const other of Object.keys(PHOTO_COLORS)) assert.equal(hasColor(of(hex), other), other === name, `${hex} as ${other}`);
  assert.equal(hasColor(of('#2653F5', 0.1), 'blue'), false);
  assert.equal(hasColor(of('#2653F5', 0.3), 'blue'), true);
});

test('the cover of a design: something with content, and the top of a long page instead of a strip', async () => {
  const { coverOf, coverSize } = await import('../src/design/thumbnail.ts');
  const { editor, ids } = open((put) => ({ empty: put('frame', null, {}), hidden: put('frame', null, { visible: false }), full: put('frame', null, { width: 1440, height: 6240 }) }));
  assert.equal(coverOf(editor.state.doc).id, ids.empty, 'better than nothing');
  editor.edit((e) => { e.insert(createNode('text', { parentId: ids.full, order: 'a', text: 'Hi' })); });
  assert.equal(coverOf(editor.state.doc).id, ids.full);
  assert.deepEqual(coverSize(1440, 6240), { scale: 1 / 3, crop: 600 });
  assert.deepEqual(coverSize(1080, 1350).crop, null, 'a poster is shown whole');
});
