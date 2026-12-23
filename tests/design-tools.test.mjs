import assert from 'node:assert/strict';
import test from 'node:test';
import { exportAll, savedExports } from '../src/design/exportAll.ts';
import { brandColors, brandFits, brandFonts, brandOf, brandTemplate, MOST_BRAND, withBrand } from '../src/design/model/brand.ts';
import { maskWith, toggleClipBelow } from '../src/design/model/commands.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { eraseAlong, lassoPick } from '../src/design/model/erase.ts';
import { hitPath } from '../src/design/model/hit.ts';
import { addColor, addTextStyle } from '../src/design/model/styles.ts';
import { outlineOf } from '../src/design/model/vector.ts';
import { areaOf, combine, outlineStroke } from './helpers/skia.mjs';

const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const change = (doc, fn) => { const e = new Edit(doc); const out = fn(e); return [e.finish(), out]; };
const line = (from, to, n = 20) => Array.from({ length: n + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n }));

test('eraser: a stroke through a shape takes out just that strip, and halves stay one editable layer', () => {
  const [doc, id, page] = start((e, p) => e.insert(createNode('rectangle', { parentId: p, order: 'V', x: 100, y: 100, width: 200, height: 100, fills: [solid('#2653F5')] })).id);
  const [after, left] = change(doc, (e) => eraseAlong(e, page, [], line({ x: 200, y: 50 }, { x: 200, y: 250 }), 20, combine, outlineStroke));
  assert.deepEqual(left, [id]);
  const n = after.nodes[id];
  assert.deepEqual([n.type, n.fills[0].color, n.vector.paths.length], ['vector', '#2653F5', 2]);
  const kept = areaOf(outlineOf(n));
  assert.ok(kept > 200 * 100 * 0.86 && kept < 200 * 100 * 0.93, `about a tenth is gone: ${kept}`);
});

test('eraser: rubs lines, whole layers, turned layers, and only what is selected', () => {
  const [doc, ids, page] = start((e, p) => {
    const add = (type, o) => e.insert(createNode(type, { parentId: p, order: e.topOrder(p), ...o })).id;
    return { line: add('line', { x: 0, y: 50, width: 200, height: 0, strokes: [solid('#16161A')], strokeWidth: 6 }), dot: add('ellipse', { x: 95, y: 45, width: 10, height: 10 }), turned: add('rectangle', { x: 60, y: 100, width: 80, height: 80, rotation: 45 }), text: add('text', { x: 80, y: 40, width: 60, height: 20, text: 'Hi' }), locked: add('rectangle', { x: 90, y: 200, width: 20, height: 20, locked: true }) };
  });
  const trail = line({ x: 100, y: 0 }, { x: 100, y: 300 });
  const [all] = change(doc, (e) => eraseAlong(e, page, [], trail, 24, combine, outlineStroke));
  assert.equal(all.nodes[ids.dot], undefined, 'completely rubbed out');
  assert.equal(all.nodes[ids.line].vector.paths.length, 2);
  assert.equal(all.nodes[ids.turned].vector.paths.length, 2);
  assert.equal(all.nodes[ids.text], doc.nodes[ids.text], 'letters are left alone');
  assert.equal(all.nodes[ids.locked], doc.nodes[ids.locked]);
  const [one] = change(doc, (e) => eraseAlong(e, page, [ids.turned], trail, 24, combine, outlineStroke));
  assert.ok(one.nodes[ids.dot] && one.nodes[ids.line].type === 'line' && one.nodes[ids.turned].type === 'vector');
});

test('lasso: goes by the shape of the loop, not its box, and skips what is locked or hidden', () => {
  const [doc, ids, page] = start((e, p) => Object.fromEntries([['corner', 180, 0, {}], ['in', 20, 20, {}], ['locked', 40, 20, { locked: true }], ['hidden', 20, 40, { visible: false }], ['turned', 60, 20, { rotation: 45 }]].map(([k, x, y, o]) => [k, e.insert(createNode('rectangle', { parentId: p, order: e.topOrder(p), x, y, width: 15, height: 15, ...o })).id])));
  // A triangle: the opposite corner of its box is outside of it.
  assert.deepEqual(new Set(lassoPick(doc.nodes, page, [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 0, y: 150 }])), new Set([ids.in, ids.turned]));
});

test('masks: made and taken off again, and a click only finds what shows', () => {
  const [doc, { hole, photo }, page] = start((e, p) => ({
    hole: e.insert(createNode('ellipse', { parentId: p, order: 'A', x: 50, y: 50, width: 100, height: 100 })).id,
    photo: e.insert(createNode('rectangle', { parentId: p, order: 'B', x: 0, y: 0, width: 200, height: 200, fills: [solid('#FF5626')] })).id,
  }));
  const [masked] = change(doc, (e) => maskWith(e, [hole, photo]));
  const at = (d, x, y) => hitPath(d.nodes, page, { x, y })?.at(-1);
  assert.equal(at(masked, 100, 100), photo);
  assert.equal(at(masked, 10, 10), undefined, 'cut away');
  assert.equal(masked.nodes[hole].mask, true);
  const [open] = change(masked, (e) => maskWith(e, [hole]));
  assert.equal(open.nodes[hole].mask, undefined);
  assert.equal(at(open, 10, 10), photo);
  const [clipped] = change(doc, (e) => toggleClipBelow(e, [photo]));
  assert.deepEqual([at(clipped, 100, 100), at(clipped, 10, 10)], [photo, undefined], 'clipping to the layer below looks the same');
});

test('ZIP: every saved setting of every layer becomes a file with its own name', async () => {
  const { strFromU8, unzipSync } = await import('fflate');
  const [doc] = start((e, p) => { for (const [name, exports] of [['Post', [{ id: '1', format: 'png', scale: 2, suffix: '@2x' }, { id: '2', format: 'svg', scale: 1, suffix: '' }]], ['a/b: c', [{ id: '3', format: 'pdf', scale: 1, suffix: '' }]], ['Post', [{ id: '4', format: 'svg', scale: 1, suffix: '' }]], ['Nothing', undefined]]) e.insert(createNode('frame', { parentId: p, order: e.topOrder(p), name, exports })); });
  assert.equal(savedExports(doc).length, 4);
  const made = (kind) => async (_doc, id, scale) => new Blob([`${kind} ${scale ?? ''}`]);
  const zip = await exportAll({ exportPdf: made('pdf'), exportSvg: made('svg'), exportNode: made('png') }, doc, (n) => n.name);
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ['Post 2.svg', 'Post.svg', 'Post@2x.png', 'a-b- c.pdf']);
  assert.equal(strFromU8(files['Post@2x.png']), 'png 2');
});

test('brand kit: lives next to the shared components, and reads colors and fonts from the design system', () => {
  const lib = { version: 3, sourceDesignId: 'd', sourceDesignName: 'D', updatedAt: 1, items: [{ id: 'x' }] };
  const logo = { id: 'l', name: 'Logo', kind: 'svg', data: '<svg/>' };
  const next = withBrand(lib, { logos: [logo], templates: [] });
  assert.deepEqual([next.items, next.version, brandOf(next).logos], [lib.items, 3, [logo]], 'nothing of the library is lost');
  assert.deepEqual(brandOf(null), { logos: [], templates: [] });
  assert.equal(brandOf(withBrand(null, { logos: [logo], templates: [] })).logos.length, 1, 'a space without a library can have a brand');
  assert.equal(brandFits({ logos: [{ ...logo, data: 'x'.repeat(MOST_BRAND) }], templates: [] }), false);
  assert.equal('preview' in brandTemplate({ id: 't', name: 'T', width: 1, height: 1, preview: 'x'.repeat(30_000) }), false);
  const [doc] = start((e) => { addColor(e, 'Primary', '#2653F5'); addTextStyle(e, 'Judul', { fontFamily: 'Fraunces', fontWeight: 700, fontSize: 40, lineHeight: 1.1, letterSpacing: 0, italic: false }); });
  assert.deepEqual(brandColors(doc.styles).map((c) => [c.name, c.hex]), [['Primary', '#2653F5']]);
  assert.deepEqual([brandFonts(doc.styles).heading.fontFamily, brandFonts(doc.styles).body], ['Fraunces', null]);
});
