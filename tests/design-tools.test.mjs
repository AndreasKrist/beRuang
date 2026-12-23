import assert from 'node:assert/strict';
import test from 'node:test';
import { exportAll, savedExports } from '../src/design/exportAll.ts';
import { brandColors, brandFits, brandFonts, brandOf, brandTemplate, MOST_BRAND, withBrand } from '../src/design/model/brand.ts';
import { maskWith, pivotOf, toggleClipBelow, turnTo } from '../src/design/model/commands.ts';
import { imageBox } from '../src/design/model/crop.ts';
import { cutAlong, cutAt } from '../src/design/model/cut.ts';
import { createDocument, createNode, Edit, solid, worldMatrix } from '../src/design/model/document.ts';
import { eraseAlong, lassoPick } from '../src/design/model/erase.ts';
import { flip, quarterTurn } from '../src/design/model/flip.ts';
import { applyTo } from '../src/design/model/geometry.ts';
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

test('pivot: a layer turns around the point it was given, and flipping takes the point along', () => {
  const [doc, id] = start((e, p) => e.insert(createNode('rectangle', { parentId: p, order: 'V', x: 100, y: 100, width: 100, height: 40, pivot: { x: 0, y: 0 } })).id);
  const corner = (d) => applyTo(worldMatrix(d.nodes, id), { x: 0, y: 0 });
  const close = (a, b) => assert.ok(Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01, JSON.stringify([a, b]));
  for (const to of [30, 90, 200]) { const [d] = change(doc, (e) => turnTo(e, [id], to)); assert.equal(Math.round(d.nodes[id].rotation), to > 180 ? to - 360 : to); close(corner(d), { x: 100, y: 100 }); }
  const [q] = change(doc, (e) => quarterTurn(e, [id])); close(corner(q), { x: 100, y: 100 });
  assert.deepEqual(change(doc, (e) => flip(e, [id], 'x'))[0].nodes[id].pivot, { x: 1, y: 0 });
  close(pivotOf(doc.nodes, id), { x: 100, y: 100 });
});

test('knife: shapes fall into separate layers that together are what was there', () => {
  const [doc, id, page] = start((e, p) => e.insert(createNode('ellipse', { parentId: p, order: 'V', name: 'Dot', x: 0, y: 0, width: 200, height: 200, rotation: 20, fills: [solid('#14B87A')] })).id);
  const [after, made] = change(doc, (e) => cutAlong(e, page, [], line({ x: 60, y: -20 }, { x: 80, y: 230 }), combine));
  assert.equal(made.length, 2); assert.equal(made[0], id);
  assert.deepEqual(made.map((k) => [after.nodes[k].name, after.nodes[k].fills[0].color, after.nodes[k].rotation]), [['Dot', '#14B87A', 20], ['Dot 2', '#14B87A', 20]]);
  const total = made.reduce((s, k) => s + areaOf(outlineOf(after.nodes[k])), 0);
  assert.ok(Math.abs(total / (Math.PI * 100 * 100) - 1) < 0.03, `${total}`);
  assert.equal(change(doc, (e) => cutAlong(e, page, [], line({ x: 300, y: 0 }, { x: 300, y: 200 }), combine))[1].length, 0, 'beside it: nothing');
});

test('knife: a wavy cut, a shape with a hole, and a U that falls into three', () => {
  const [doc, ids, page] = start((e, p) => ({
    ring: e.insert(createNode('ellipse', { parentId: p, order: 'A', width: 100, height: 100, arc: { start: 0, sweep: 360, innerRatio: 0.5 } })).id,
    u: e.insert(createNode('vector', { parentId: p, order: 'B', x: 200, width: 90, height: 90, fills: [solid('#111111')], vector: { width: 90, height: 90, paths: [{ closed: true, points: [[0, 0], [30, 0], [30, 60], [60, 60], [60, 0], [90, 0], [90, 90], [0, 90]].map(([x, y]) => ({ x, y })) }] } })).id,
  }));
  const wave = Array.from({ length: 40 }, (_, i) => ({ x: -20 + i * 8.5, y: 30 + Math.sin(i) * 3 }));
  const [after, made] = change(doc, (e) => cutAlong(e, page, [], wave, combine));
  const of = (name) => made.map((id) => after.nodes[id]).filter((n) => n.name.startsWith(name));
  assert.equal(of('Ellipse').length, 2);
  assert.equal(of('Vector').length, 3);
  assert.ok(Math.abs(of('Vector').reduce((s, n) => s + areaOf(outlineOf(n)), 0) / (90 * 90 - 30 * 60) - 1) < 0.03);
});

test('knife: outlines and lines are cut where they are crossed, and arrowheads stay on their ends', () => {
  const [doc, ids, page] = start((e, p) => ({
    box: e.insert(createNode('rectangle', { parentId: p, order: 'A', width: 100, height: 100, fills: [], strokes: [solid('#000000')], strokeWidth: 2 })).id,
    arrow: e.insert(createNode('line', { parentId: p, order: 'B', x: 0, y: 150, width: 100, arrowEnd: true, rotation: 0 })).id,
  }));
  const [after, made] = change(doc, (e) => cutAlong(e, page, [], line({ x: 40, y: -10 }, { x: 40, y: 200 }), combine));
  assert.equal(made.length, 4);
  const lines = made.map((id) => after.nodes[id]).filter((n) => n.type === 'line');
  assert.deepEqual(lines.map((n) => [Math.round(n.x), Math.round(n.width), !!n.arrowEnd]), [[0, 40, false], [40, 60, true]]);
  const parts = made.map((id) => after.nodes[id]).filter((n) => n.type === 'vector');
  assert.deepEqual(parts.map((n) => Math.round(n.width)).sort((a, b) => a - b), [40, 60]);
  assert.ok(parts.every((n) => !n.vector.paths[0].closed));
});

test('knife: a picture doesn’t move, each piece shows its own part', () => {
  const [doc, id, page] = start((e, p) => { e.images = { i: { id: 'i', width: 400, height: 200, name: 'a' } }; return e.insert(createNode('rectangle', { parentId: p, order: 'V', width: 200, height: 100, fills: [{ id: 'f', type: 'image', imageId: 'i', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }] })).id; });
  const [after, made] = change(doc, (e) => cutAlong(e, page, [], line({ x: 50, y: -10 }, { x: 50, y: 110 }), combine));
  for (const k of made) { const n = after.nodes[k]; const b = imageBox(n.fills[0], 400, 200, n.width, n.height); assert.ok(Math.abs(n.x + b.x) < 0.5 && Math.abs(b.width - 200) < 0.5, `${n.x} ${JSON.stringify(b)}`); }
  assert.ok(id);
});

test('scissors: a ring opens, a second cut makes two, a line becomes two lines', () => {
  const [doc, ids, page] = start((e, p) => ({
    ring: e.insert(createNode('ellipse', { parentId: p, order: 'A', width: 100, height: 100, fills: [], strokes: [solid('#000000')] })).id,
    bar: e.insert(createNode('line', { parentId: p, order: 'B', x: 0, y: 200, width: 100 })).id,
  }));
  const [one, a] = change(doc, (e) => cutAt(e, page, { x: 1, y: 50 }, 5));
  assert.deepEqual([a, one.nodes[ids.ring].vector.paths.map((p) => p.closed)], [[ids.ring], [false]]);
  const [two, b] = change(one, (e) => cutAt(e, page, { x: 99, y: 50 }, 5));
  assert.equal(b.length, 2);
  assert.ok(b.every((id) => Math.abs(two.nodes[id].height - 50) < 0.5), 'two half circles');
  assert.equal(change(doc, (e) => cutAt(e, page, { x: 30, y: 201 }, 5))[1].length, 2);
  assert.deepEqual(change(doc, (e) => cutAt(e, page, { x: 50, y: 50 }, 5))[1], [], 'not in the middle of nowhere');
});
