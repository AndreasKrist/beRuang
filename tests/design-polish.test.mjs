import assert from 'node:assert/strict';
import test from 'node:test';
import { drawChart, insertChart, newChart, skippedRows } from '../src/design/model/charts.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { frameAt } from '../src/design/model/hit.ts';
import { insertMockup, mockupScreen } from '../src/design/model/mockups.ts';
import { drawQr, insertQr, qrCode, qrModules, QUIET } from '../src/design/model/qr.ts';
import { newRepeat, shownBounds } from '../src/design/model/repeat.ts';
import { resizeCopies } from '../src/design/model/resizeCopies.ts';
import { NEON_GLOW, textEffect } from '../src/design/model/textEffects.ts';
import { formatFileSize, formatSavings, keptOriginal } from '../src/utils/planLimits.ts';

const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const kids = (doc, id) => Object.values(doc.nodes).filter((n) => n.parentId === id);

test('neon: dark text glows pink like the example, bright text in its own color, and dark text comes back', () => {
  const text = (color) => createNode('text', { parentId: 'p', order: 'V', text: 'Hi', fills: [solid(color)] });
  for (const dark of ['#16161A', '#000000', '#3A1212']) {
    const n = text(dark);
    const lit = { ...n, ...textEffect(n, 'neon') };
    assert.ok(lit.effects.every((e) => e.color === NEON_GLOW), dark);
    assert.equal({ ...lit, ...textEffect(lit, 'neon') }.effects[0].color, NEON_GLOW, 'twice is the same as once');
    assert.equal(textEffect(lit, 'none').fills[0].color, dark);
    assert.equal(textEffect(lit, 'none').neonBase, undefined);
  }
  assert.equal(textEffect(text('#14B87A'), 'neon').effects[0].color, '#14B87A');
});

test('QR: a new code sits on white with four empty squares on every side', () => {
  const spec = { text: 'https://getberuang.com', level: 'M', soft: false, quiet: true };
  const [doc, id] = start((e, p) => insertQr(e, spec, p, 0, 0, 330, 'QR'));
  const box = doc.nodes[id]; const [code] = kids(doc, id); const n = qrModules(spec).length;
  assert.equal(box.fills[0].color, '#FFFFFF');
  const module = 330 / (n + QUIET * 2);
  assert.ok(Math.abs(code.x - module * 4) < 0.01 && Math.abs(code.width - module * n) < 0.01 && Math.abs(code.y + code.height - (330 - module * 4)) < 0.01);
  const e = new Edit(doc); drawQr(e, id, { ...spec, quiet: false }); const off = e.finish();
  assert.deepEqual([off.nodes[id].fills.length, kids(off, id)[0].x, kids(off, id)[0].width], [0, 0, 330]);
  const e2 = new Edit(off); drawQr(e2, id, spec); assert.equal(e2.finish().nodes[id].fills[0].color, '#FFFFFF');
});

test('QR: a code from before gets its white box when asked, in the same place and color', () => {
  const old = { text: 'a', level: 'M', soft: false };
  const [doc, id] = start((e, p) => { const n = e.insert(createNode('vector', { parentId: p, order: 'V', name: 'Mine', x: 40, y: 50, width: 200, height: 200, fills: [solid('#2653F5')], vector: { width: 1, height: 1, paths: [] } })).id; assert.equal(drawQr(e, n, old), n); return n; });
  assert.equal(doc.nodes[id].qr.quiet, undefined, 'untouched until asked');
  const e = new Edit(doc); const made = drawQr(e, id, { ...old, quiet: true }); const next = e.finish();
  assert.notEqual(made, id); assert.equal(next.nodes[id], undefined);
  assert.deepEqual([next.nodes[made].name, next.nodes[made].x, next.nodes[made].width], ['Mine', 40, 200]);
  assert.equal(qrCode({ nodes: next.nodes, children: (i) => kids(next, i) }, made).fills[0].color, '#2653F5');
});

test('copies in other sizes: charts are drawn again, codes and mockups keep their shape', () => {
  const [doc, ids] = start((e, p) => {
    const f = e.insert(createNode('frame', { parentId: p, order: 'V', name: 'Post', width: 1000, height: 1000, fills: [solid('#FF5626')] })).id;
    insertChart(e, newChart('pie', [['', 'S'], ['Jan', '3'], ['Feb', '1']]), f, 0, 200, 1000, 600, 'Chart');
    const qr = insertQr(e, { text: 'a', level: 'M', soft: false, quiet: true }, f, 0, 0, 1000, 'QR'); e.patch(qr, { constraints: { h: 'left-right', v: 'top' } });
    const phone = insertMockup(e, f, 'phone', 'front', f, 100, 100, 'Phone'); e.patch(phone, { constraints: { h: 'scale', v: 'scale' } });
    return resizeCopies(e, f, [{ name: 'Wide', width: 2000, height: 700 }, { name: 'Tall', width: 700, height: 2000 }]);
  });
  const shape = (n) => n.width / n.height;
  const before = kids(doc, Object.values(doc.nodes).find((n) => n.name === 'Post').id);
  for (const id of ids) {
    const find = (name) => kids(doc, id).find((n) => n.name === name);
    assert.ok(Math.abs(shape(find('QR')) - 1) < 0.01);
    assert.ok(Math.abs(shape(find('Phone')) - shape(before.find((n) => n.name === 'Phone'))) < 0.01);
    const slices = kids(doc, find('Chart').id).filter((n) => n.type === 'vector');
    const [l, t, r, b] = [Math.min(...slices.map((s) => s.x)), Math.min(...slices.map((s) => s.y)), Math.max(...slices.map((s) => s.x + s.width)), Math.max(...slices.map((s) => s.y + s.height))];
    assert.ok(Math.abs((r - l) / (b - t) - 1) < 0.02, `the pie is round: ${(r - l) / (b - t)}`);
  }
});

test('mockups: a device keeps its own shape and shows the design whole or filled', () => {
  for (const kind of ['phone', 'tablet', 'laptop', 'monitor']) for (const [w, h] of [[1080, 1080], [1080, 1920], [1600, 900]]) {
    const whole = mockupScreen(kind, w, h, 'fit'); const full = mockupScreen(kind, w, h, 'fill');
    assert.ok(whole.width >= w - 1 && whole.height >= h - 1, `${kind} shows all of it`);
    assert.ok(full.width <= w + 1 && full.height <= h + 1, `${kind} is filled`);
    assert.ok(Math.abs(whole.width / whole.height / (full.width / full.height) - 1) < 0.03);
  }
  assert.deepEqual(mockupScreen('phone', 390, 844, 'fit'), { width: 390, height: 844 });
  assert.deepEqual(mockupScreen('poster', 500, 900, 'fill'), { width: 500, height: 900 }, 'paper has any shape');
  const [doc, made] = start((e, p) => { const f = e.insert(createNode('frame', { parentId: p, order: 'V', width: 1080, height: 1080, fills: [solid('#FFC928')] })).id; return insertMockup(e, f, 'phone', 'front', p, 0, 0, 'M'); });
  const screen = kids(doc, made).find((n) => n.name === 'Screen');
  assert.deepEqual([screen.fills[0].color, screen.fills[1].contain, screen.fills[1].cover], ['#FFC928', true, undefined]);
});

test('zoom: copies of a repeated layer count, also inside a group, but not what a frame cuts off', () => {
  const [doc, [row, group, frame]] = start((e, p) => {
    const row = e.insert(createNode('rectangle', { parentId: p, order: 'A', width: 100, height: 50, repeat: { kind: 'linear', count: 4, spacing: 120, angle: 0 } })).id;
    const group = e.insert(createNode('group', { parentId: p, order: 'B', x: 0, y: 200, width: 100, height: 100 })).id;
    e.insert(createNode('ellipse', { parentId: group, order: 'A', width: 100, height: 100, repeat: { ...newRepeat('linear', { width: 100, height: 100 }), count: 3, spacing: 200, angle: 90 } }));
    const frame = e.insert(createNode('frame', { parentId: p, order: 'C', y: 900, width: 100, height: 100, clip: true })).id;
    e.insert(createNode('ellipse', { parentId: frame, order: 'A', width: 10, height: 10, repeat: { kind: 'linear', count: 9, spacing: 100, angle: 0 } }));
    return [row, group, frame];
  });
  assert.deepEqual(shownBounds(doc.nodes, row), { x: 0, y: 0, width: 460, height: 50 });
  assert.deepEqual(Object.fromEntries(Object.entries(shownBounds(doc.nodes, group)).map(([k, v]) => [k, Math.round(v)])), { x: 0, y: 200, width: 100, height: 500 });
  assert.equal(shownBounds(doc.nodes, frame).width, 100);
});

test('charts are no place to put layers in', () => {
  const [doc, [frame, chart], page] = start((e, p) => { const frame = e.insert(createNode('frame', { parentId: p, order: 'V', width: 800, height: 800 })).id; return [frame, insertChart(e, newChart('bar', [['', 'A'], ['x', '1']]), frame, 100, 100, 300, 300, 'C')]; });
  assert.ok(doc.nodes[chart]);
  assert.equal(frameAt(doc.nodes, page, { x: 200, y: 200 }), frame);
  assert.equal(frameAt(doc.nodes, page, { x: 900, y: 200 }), page);
});

test('pie charts: rows without an amount get no key, and are counted for the note', () => {
  const data = [['', 'Sales'], ['Jan', '4'], ['Feb', '0'], ['Mar', '-3'], ['Apr', 'soon'], ['Mei', '6'], ['', '']];
  assert.equal(skippedRows(data), 3);
  const [doc, id] = start((e, p) => insertChart(e, newChart('donut', data), p, 0, 0, 600, 500, 'C'));
  const names = kids(doc, id).map((n) => n.name);
  assert.deepEqual(names.filter((n) => n.endsWith(' key')), ['Jan key', 'Mei key']);
  assert.deepEqual(names.filter((n) => n.endsWith(' label')), ['Jan label', 'Mei label']);
  const slice = kids(doc, id).find((n) => n.name === 'Mei'); const key = kids(doc, id).find((n) => n.name === 'Mei key');
  assert.equal(slice.fills[0].color, key.fills[0].color, 'the key has the color of its slice');
});

test('bar charts: every layer says what it belongs to', () => {
  const [doc, id] = start((e, p) => insertChart(e, { ...newChart('bar', [['', 'A', 'B'], ['Jan', '4', '2'], ['Feb', '3', '5']]), values: true }, p, 0, 0, 600, 500, 'C'));
  const names = kids(doc, id).map((n) => n.name);
  for (const n of ['A key', 'B label', 'Jan label', 'A Jan', 'B Feb', 'B Feb value']) assert.ok(names.includes(n), n);
  assert.equal(new Set(names).size, names.length, 'no name twice');
  const e = new Edit(doc); drawChart(e, id, { ...doc.nodes[id].chart, kind: 'line' });
  const line = kids(e.finish(), id).map((n) => n.name); assert.equal(new Set(line).size, line.length); assert.ok(line.includes('A Jan point'));
});

test('stored sizes: never 0.0 MB, and only a file kept as it is counts as the original', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(formatSavings(12 * MB, 40 * 1024), { before: '12.0 MB', after: '40 KB' });
  assert.deepEqual(formatSavings(2 * MB, 300 * 1024), { before: '2.00 MB', after: '0.29 MB' });
  assert.equal(formatFileSize(300 * 1024), '300 KB');
  assert.equal(keptOriginal({ sizeBytes: 500, originalSizeBytes: 500 }), true);
  assert.equal(keptOriginal({ sizeBytes: 500, originalSizeBytes: null }), false, 'unknown is not kept');
  assert.equal(keptOriginal({ sizeBytes: 700, originalSizeBytes: 500 }), false, 'converted and bigger');
});
