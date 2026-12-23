import assert from 'node:assert/strict';
import test from 'node:test';
import { setPaths } from '../src/design/model/commands.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { evenBlur, needsBaking, progressiveLine, shadesOf } from '../src/design/model/effects.ts';
import { needsPicture, overflowOf, pictureJobs } from '../src/design/model/fallback.ts';
import { insertMockup, MOCKUPS, mockupParts } from '../src/design/model/mockups.ts';
import { gridCells, insertPhotoGrid, PHOTO_GRIDS } from '../src/design/model/photoGrids.ts';
import { COLOR_MAPS, PHOTO_PRESETS, presetAdjust } from '../src/design/model/photoPresets.ts';
import { tidyAdjust } from '../src/design/model/adjust.ts';
import { toSvg } from '../src/design/model/svgExport.ts';
import { effectsToBoxShadow } from '../src/design/model/tokenExport.ts';
import { insertTrace, readTrace } from '../src/design/model/trace.ts';
import { fromPathText } from '../src/design/model/vector.ts';

const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const glow = { id: 'g', type: 'outer-glow', visible: true, color: '#FFC928', opacity: 0.5, blur: 20, spread: 4 };
const help = { lines: () => [], image: () => null, imageBox: () => ({ x: 0, y: 0, width: 1, height: 1 }) };

test('glow: a shadow with spread, in CSS, in SVG and in how far it reaches', () => {
  assert.equal(effectsToBoxShadow([glow, { ...glow, type: 'inner-glow', spread: 0 }]), '0 0 20px 4px rgba(255, 201, 40, 0.5), inset 0 0 20px rgba(255, 201, 40, 0.5)');
  const [doc, id] = start((e, p) => e.insert(createNode('rectangle', { parentId: p, order: 'V', width: 50, height: 50, fills: [solid('#000000')], effects: [glow] })).id);
  assert.equal(overflowOf(doc.nodes[id]), 34);
  assert.match(toSvg(doc, id, { x: -40, y: -40, width: 130, height: 130 }, help), /feMorphology in="SourceAlpha" operator="dilate" radius="4"/);
  assert.equal(shadesOf({ effects: [{ ...glow, visible: false }] }).length, 0);
});

test('texture and growing blur go into files as a picture that has the effects in it', () => {
  const texture = { id: 't', type: 'texture', visible: true, amount: 0.5, size: 1, mono: true, opacity: 0.5 };
  const soft = { id: 'b', type: 'layer-blur', visible: true, blur: 20, progressive: { angle: 180, from: 0.2, to: 0.8 } };
  assert.equal(evenBlur({ effects: [soft, { ...soft, progressive: undefined }] }, 'layer-blur'), 20);
  assert.equal(needsBaking({ effects: [glow] }), false);
  for (const effect of [texture, soft]) {
    const [doc, id] = start((e, p) => e.insert(createNode('rectangle', { parentId: p, order: 'V', effects: [effect, glow] })).id);
    for (const target of ['svg', 'code', 'pdf']) { assert.equal(needsPicture(doc, doc.nodes[id], target), 'all'); assert.equal(pictureJobs(doc, id, target)[0].effects, true); }
    assert.doesNotMatch(toSvg(doc, id, { x: 0, y: 0, width: 9, height: 9 }, { ...help, picture: () => ({ href: 'x', x: 0, y: 0, width: 1, height: 1 }) }), /<filter/);
  }
  const [x1, y1, x2, y2] = progressiveLine({ width: 100, height: 200 }, { angle: 180, from: 0.25, to: 1 });
  assert.deepEqual([x1, y1, x2, y2].map(Math.round), [50, 50, 50, 200]);
});

test('photo looks: every one does something, within what the sliders allow', () => {
  for (const p of PHOTO_PRESETS) {
    const a = tidyAdjust(presetAdjust(p));
    assert.equal(!!a, p.id !== 'original', p.id);
    for (const v of Object.values(p.adjust)) assert.ok(v >= -1 && v <= 1, p.id);
  }
  assert.ok(COLOR_MAPS.every((c) => c.length === 2 || c.length === 3));
});

test('photo grids: the right number of cells, filling the whole, each a place for a photo', () => {
  for (const g of PHOTO_GRIDS) {
    const cells = gridCells(g);
    assert.equal(cells.length, g.count, g.id);
    assert.ok(Math.abs(cells.reduce((s, c) => s + c.width * c.height, 0) - 1) < 1e-6, g.id);
    const [doc, id] = start((e, p) => insertPhotoGrid(e, g, p, 0, 0, 600, 'Grid', ['one']));
    const places = Object.values(doc.nodes).filter((n) => n.placeholder);
    assert.equal(places.length, g.count);
    assert.equal(places.filter((n) => n.fills[0].type === 'image').length, 1);
    assert.ok(places.every((n) => n.width > 40 && n.height > 40), `${g.id} ${places.map((n) => `${n.width}x${n.height}`)}`);
    assert.equal(doc.nodes[id].width, 600);
    const bigger = new Edit(doc); bigger.patch(id, { width: 900 }); const after = bigger.finish();
    assert.ok(Object.values(after.nodes).filter((n) => n.placeholder).reduce((s, n) => s + n.width * n.height, 0) > places.reduce((s, n) => s + n.width * n.height, 0) * 1.2, `${g.id} grows`);
  }
});

test('mockups: built around the design, which stays a live copy of the frame', () => {
  for (const { id: kind } of MOCKUPS) {
    for (const [w, h] of [[390, 844], [1440, 900]]) assert.ok(mockupParts(kind, w, h).every((p) => p.screen || (fromPathText(p.d).length && !/NaN/.test(p.d))), kind);
    const [doc, { frame, made }] = start((e, p) => { const frame = e.insert(createNode('frame', { parentId: p, order: 'V', width: 390, height: 844 })).id; return { frame, made: insertMockup(e, frame, kind, 'left', p, 500, 0, 'M') }; });
    const screen = Object.values(doc.nodes).find((n) => n.name === 'Screen');
    const shown = screen.fills.at(-1);
    assert.ok(screen.width >= 390 && screen.height >= 844, 'all of the design is on the screen');
    assert.deepEqual([shown.sourceFrameId, !!(shown.cover || shown.contain)], [frame, true]);
    assert.equal(doc.nodes[made].warp.points.length, 4);
  }
});

test('trace: colors become shapes with holes, biggest first, right over the picture', () => {
  const L = (x1, y1, x2, y2) => ({ type: 'L', x1, y1, x2, y2 });
  const square = (a, b) => [L(a, a, b, a), L(b, a, b, b), L(b, b, a, b), L(a, b, a, a)];
  const data = { width: 100, height: 100, palette: [{ r: 255, g: 0, b: 0, a: 255 }, { r: 0, g: 0, b: 255, a: 255 }, { r: 1, g: 1, b: 1, a: 0 }], layers: [
    [{ segments: square(40, 60), isholepath: false, holechildren: [] }],
    [{ segments: square(0, 100), isholepath: false, holechildren: [1] }, { segments: square(40, 60), isholepath: true, holechildren: [] }],
    [{ segments: square(0, 10), isholepath: false, holechildren: [] }],
  ] };
  const colors = readTrace(data);
  assert.deepEqual(colors.map((c) => [c.color, c.paths.length]), [['#0000FF', 2], ['#FF0000', 1]]);
  assert.equal(colors[0].paths[0].points.length, 4);
  const [doc, { id, made }] = start((e, p) => { const id = e.insert(createNode('rectangle', { parentId: p, order: 'V', x: 10, y: 20, width: 200, height: 200 })).id; return { id, made: insertTrace(e, id, colors, 100, 100, setPaths) }; });
  assert.equal(doc.nodes[id].visible, false);
  assert.deepEqual([doc.nodes[made].x, doc.nodes[made].y, doc.nodes[made].width], [10, 20, 200]);
});
