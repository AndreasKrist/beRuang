import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { combineShapes, createBooleanGroup, setBooleanOp } from '../src/design/model/commands.ts';
import { pickFontName } from '../src/design/model/customFonts.ts';
import { childrenOf, createDocument, createNode, Edit, patternSources } from '../src/design/model/document.ts';
import { shapeBuilderApply } from '../src/design/model/shapeBuilder.ts';
import { dataImageToBlob, readSvgPieces, readSvgText } from '../src/design/model/svgImportHelpers.ts';
import { fontFeatureSettingsCss, smallCapsRuns } from '../src/design/model/typography.ts';
import { joinEnds, splitPathAt } from '../src/design/model/vector.ts';
import { tables } from '../src/design/words.ts';

const page = (doc) => Object.keys(doc.pages)[0];
const change = (doc, work) => { const e = new Edit(doc); const out = work(e, page(doc)); return [e.finish(), out]; };
const add = (e, type, extra) => e.insert(createNode(type, { parentId: extra.parentId, order: e.topOrder(extra.parentId), ...extra })).id;
// The first outline is enough here; the browser does the real arithmetic.
const combine = (shapes) => shapes[0];

test('merging and subtracting replaces the shapes in the layer list and on the canvas at once', () => {
  let doc = createDocument('Shapes');
  let ids;
  [doc, ids] = change(doc, (e, p) => [
    add(e, 'rectangle', { parentId: p, x: 0, y: 0, width: 100, height: 100 }),
    add(e, 'rectangle', { parentId: p, x: 50, y: 50, width: 100, height: 100 }),
  ]);
  for (const mode of ['merge', 'subtract']) {
    const [next, made] = change(doc, (e, p) => shapeBuilderApply(e, p, [], [{ x: 75, y: 75 }], mode, combine));
    assert.deepEqual(childrenOf(next.nodes, page(next)).map((n) => n.id), [made], mode);
  }
  const [flat, made] = change(doc, (e, p) => { childrenOf(e.nodes, p); return combineShapes(e, ids, 'union', combine); });
  assert.deepEqual(childrenOf(flat.nodes, page(flat)).map((n) => n.id), [made]);
  assert.equal(childrenOf(doc.nodes, page(doc)).length, 2, 'the version before the edit stays as it was');
});

test('a pattern can’t be made from the layer itself or a frame it is in', () => {
  const [doc, ids] = change(createDocument('Pattern'), (e, p) => {
    const outer = add(e, 'frame', { parentId: p, name: 'Outer', width: 300, height: 300 });
    const inner = add(e, 'frame', { parentId: outer, name: 'Inner', width: 200, height: 200 });
    return { outer, inner, box: add(e, 'rectangle', { parentId: inner }), tile: add(e, 'frame', { parentId: p, name: 'Tile' }) };
  });
  assert.deepEqual(patternSources(doc.nodes, [ids.box]).map((n) => n.name), ['Tile']);
  assert.deepEqual(patternSources(doc.nodes, [ids.inner]).map((n) => n.name), ['Tile']);
  assert.deepEqual(patternSources(doc.nodes, [ids.tile]).map((n) => n.name), ['Inner', 'Outer']);
});

test('text on a path keeps its box around the words, also when only the path or a group moves', () => {
  let doc = createDocument('Path');
  let ids;
  [doc, ids] = change(doc, (e, p) => {
    const ring = add(e, 'ellipse', { parentId: p, x: 300, y: 100, width: 200, height: 200 });
    return { ring, text: add(e, 'text', { parentId: p, x: 10, y: 10, text: 'Hello around the ring', textPath: { targetId: ring, offset: 0, align: 'start', flip: false } }) };
  });
  const before = doc.nodes[ids.text];
  assert.ok(before.x > 380 && before.y < 100 && before.x + before.width > 500, 'starts at the top of the ring and runs down its right side');
  [doc] = change(doc, (e) => e.patch(ids.ring, { x: 100 }));
  assert.ok(Math.abs(doc.nodes[ids.text].x - (before.x - 200)) < 0.1);
  let group;
  [doc, group] = change(doc, (e, p) => { const g = add(e, 'group', { parentId: p }); e.patch(ids.ring, { parentId: g }); e.patch(ids.text, { parentId: g }); return g; });
  const g = doc.nodes[group];
  const t = doc.nodes[ids.text];
  assert.ok(Math.abs(g.x + t.x - (before.x - 200)) < 0.2 && g.width > 200);
  assert.equal(t.textStyle.fontSize, before.textStyle.fontSize);
});

test('a line is cut at a point, and two loose ends are joined again', () => {
  const line = { closed: false, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 0 }] };
  const cut = splitPathAt([line], 0, 1);
  assert.deepEqual(cut.map((p) => p.points.length), [2, 3]);
  assert.equal(splitPathAt(cut, 0, 0), cut, 'an end can’t be cut');
  const joined = joinEnds(cut, { path: 1, index: 0 });
  assert.deepEqual(joined.paths, [line]);
  assert.deepEqual(joined.point, { path: 0, index: 1 });

  const apart = [line, { closed: false, points: [{ x: 90, y: 0 }, { x: 60, y: 0 }] }, { closed: false, points: [{ x: 0, y: 5 }, { x: 0, y: 50 }] }];
  assert.deepEqual(joinEnds(apart, { path: 0, index: 3 }).paths[0].points.map((p) => p.x), [0, 10, 20, 30, 60, 90]);
  assert.equal(joinEnds(apart, null).paths.length, 2, 'without a selected end the closest two are joined');
  assert.deepEqual(joinEnds([line], { path: 0, index: 0 }).paths, [{ ...line, closed: true }]);
  assert.equal(joinEnds([{ ...line, closed: true }], null), null);
});

const el = (nodeName, attrs, ...kids) => ({
  nodeType: 1, nodeName, getAttribute: (k) => attrs[k] ?? null, textContent: '',
  childNodes: kids.map((k) => (typeof k === 'string' ? { nodeType: 3, nodeName: '#text', textContent: k, childNodes: [] } : k)),
});

test('imported SVG text keeps every word, in order and on its own line', () => {
  assert.deepEqual(readSvgText(el('text', { x: '20', y: '40' }, 'First ', el('tspan', {}, 'line'), ' here')), { content: 'First line here', x: '20', y: '40' });
  assert.equal(readSvgText(el('text', {}, '\n  ', el('tspan', { x: '5', y: '10' }, 'One'), '\n  ', el('tspan', { x: '5', y: '30' }, 'Two'), '\n')).content, 'One\nTwo');
  assert.equal(readSvgText(el('text', { x: '5' }, el('tspan', { x: '5', dy: '0' }, 'One'), el('tspan', { x: '5', dy: '1.2em' }, 'Two'))).content, 'One\nTwo');
  assert.equal(readSvgText(el('text', {}, el('tspan', { x: '7', y: '9' }, 'a', el('tspan', {}, 'b')))).content, 'ab');
  assert.equal(readSvgText(el('text', {}, el('tspan', { x: '7', y: '9' }, 'a'))).x, '7');
  assert.equal(readSvgText(el('text', {}, 'a  b'), true).content, 'a  b');
});

test('pictures inside an SVG are read without a request, and the policy stays as narrow as it was', async () => {
  const blob = dataImageToBlob('data:image/jpg;base64,QUJD');
  assert.equal(blob.type, 'image/jpeg');
  assert.equal(await blob.text(), 'ABC');
  assert.equal(dataImageToBlob('data:text/html;base64,QUJD'), null);
  const csp = fs.readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  assert.match(csp, /img-src 'self' https: data: blob:;/);
  assert.doesNotMatch(/connect-src[^;]*/.exec(csp)[0], /data:|blob:|\*\s/);
  assert.doesNotMatch(fs.readFileSync(new URL('../src/design/engine/svgImport.ts', import.meta.url), 'utf8'), /fetch\(/);
});

test('small caps are made from smaller capitals when the font has none', () => {
  assert.deepEqual(smallCapsRuns('Hi Ayu 5'), [
    { start: 0, text: 'H', small: false }, { start: 1, text: 'I', small: true }, { start: 2, text: ' A', small: false },
    { start: 4, text: 'YU', small: true }, { start: 6, text: ' 5', small: false },
  ]);
  assert.equal(smallCapsRuns('Straße').map((r) => r.text).join('').length, 6, 'no letter becomes two');
  assert.equal(fontFeatureSettingsCss({ smallCaps: true }), null);
  assert.match(fontFeatureSettingsCss({ smallCaps: true, tabularNums: true }), /^"tnum" 1$/);
});

test('an uploaded font shows the name from the file, else the file name, and never twice the same', () => {
  assert.equal(pickFontName('Brand Display Bold', '8f3ac91e', []), 'Brand Display Bold');
  assert.equal(pickFontName(null, 'My Font', []), 'My Font');
  assert.equal(pickFontName('  ', 'My Font', ['my font', 'My Font 2']), 'My Font 3');
});

test('the PDF hint matches the chosen mode in both languages', () => {
  assert.doesNotMatch(tables.en.pdfHintVector, /picture/);
  assert.match(tables.en.pdfHintRaster, /picture/);
  assert.doesNotMatch(tables.id.pdfHintVector, /gambar/);
  assert.match(tables.id.pdfHintRaster, /gambar/);
});

test('a boolean group is named after how it combines, until somebody names it', () => {
  let doc = createDocument('Names');
  let id;
  [doc, id] = change(doc, (e, p) => createBooleanGroup(e, [0, 50].map((x) => add(e, 'rectangle', { parentId: p, x, y: 0, width: 100, height: 100 })), 'union'));
  const named = (name, op) => { const [next] = change(doc, (e) => { e.patch(id, { name }); setBooleanOp(e, id, op); }); return [next.nodes[id].name, next.nodes[id].booleanOp]; };
  assert.equal(doc.nodes[id].name, 'Union');
  assert.deepEqual(named('Union', 'intersect'), ['Intersect', 'intersect']);
  assert.deepEqual(named('Union 2', 'exclude'), ['Exclude 2', 'exclude']);
  assert.deepEqual(named('Moon', 'subtract'), ['Moon', 'subtract']);
  const strings = fs.readFileSync(new URL('../src/design/strings.ts', import.meta.url), 'utf8');
  for (const name of ['Union', 'Subtract', 'Intersect', 'Exclude']) { assert.match(strings, new RegExp(`${name}: '${name.toLowerCase()}'`)); assert.notEqual(tables.id[name.toLowerCase()], name); }
});

test('imported SVG text knows which words came from which tspan', () => {
  const read = (...a) => { const { content, pieces } = readSvgPieces(...a); return pieces.map((p) => [content.slice(p.start, p.end), p.path.map((q) => q.getAttribute('fill')).join('>')]); };
  assert.deepEqual(read(el('text', {}, '\n  Buy ', el('tspan', { fill: 'red' }, 'milk', el('tspan', { fill: 'blue' }, ' now')), ' please \n')), [['Buy ', ''], ['milk', 'red'], [' now', 'red>blue'], [' please', '']]);
  assert.deepEqual(read(el('text', {}, el('tspan', { x: '5', y: '10', fill: 'red' }, 'One'), el('tspan', { x: '5', y: '30' }, 'Two'))), [['One', 'red'], ['Two', '']]);
});

test('merging a photo with a shape in the shape builder keeps the photo', () => {
  const photo = { id: 'p', type: 'image', imageId: 'swan', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true };
  const [doc, made] = change(createDocument('Photo'), (e, p) => {
    const ids = [add(e, 'rectangle', { parentId: p, x: 0, y: 0, width: 100, height: 100 }), add(e, 'rectangle', { parentId: p, x: 50, y: 0, width: 100, height: 100, fills: [photo] })];
    return shapeBuilderApply(e, p, ids, [{ x: 20, y: 50 }, { x: 120, y: 50 }], 'merge', combine);
  });
  assert.equal(doc.nodes[made].fills[0].imageId, 'swan');
});

test('Indonesian has its own words for blend modes, export and kit sizes', () => {
  for (const key of ['bMultiply', 'bScreen', 'bOverlay', 'bDarken', 'bLighten', 'bColorDodge', 'bColorBurn', 'bHardLight', 'bSoftLight', 'bDifference', 'bExclusion', 'bHue', 'export', 'kitVariants', 'kitHug']) assert.notEqual(tables.id[key], tables.en[key], key);
});
