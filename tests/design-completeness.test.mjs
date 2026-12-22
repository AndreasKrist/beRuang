import test from 'node:test';
import assert from 'node:assert/strict';
import { etherealSwans } from '../design/templates/ethereal-swans.mjs';
import { canClipBelow, maskTogether, maskWith, toggleClipBelow, toVector } from '../src/design/model/commands.ts';
import { toCode } from '../src/design/model/codeExport.ts';
import { imageBox } from '../src/design/model/crop.ts';
import { childrenOf, createDocument, createNode, Edit, newId, packDocument, parseDocument, solid } from '../src/design/model/document.ts';
import { needsPicture, pictureJobs, pictureNames } from '../src/design/model/fallback.ts';
import { flip } from '../src/design/model/flip.ts';
import { applyTo, localMatrix } from '../src/design/model/geometry.ts';
import { hitPath } from '../src/design/model/hit.ts';
import { writeVectorPdf } from '../src/design/model/pdf.ts';
import { styleRange } from '../src/design/model/richText.ts';
import { clipBase, masksOver, runsOf } from '../src/design/model/runs.ts';
import { toSvg } from '../src/design/model/svgExport.ts';
import { fontFeatureSettingsCss, mergeOpenType } from '../src/design/model/typography.ts';
import { flatWarp, isWarp, tidyWarp, unwarpPoint, warpPaths, warpPoint } from '../src/design/model/warp.ts';

const start = () => {
  const doc = createDocument('t');
  const [page] = Object.keys(doc.pages);
  const e = new Edit(doc);
  const add = (type, props = {}, parentId = page) => e.insert(createNode(type, { parentId, order: e.topOrder(parentId), ...props })).id;
  return { e, page, add };
};
const help = {
  lines: (n) => (n.text ?? '').split('\n').map((text, i, all) => ({ text, start: all.slice(0, i).join('\n').length + (i ? 1 : 0), x: 0, baseline: 20 * (i + 1) })),
  imageBox, image: () => ({ href: 'data:image/png;base64,AA', width: 200, height: 100 }),
  picture: (key) => ({ href: `data:image/png;base64,${key}`, x: 0, y: 0, width: 10, height: 10 }),
};
const near = (a, b, by = 0.01) => assert.ok(Math.abs(a.x - b.x) < by && Math.abs(a.y - b.y) < by, `${JSON.stringify(a)} is ${JSON.stringify(b)}`);
const box = { x: 0, y: 0, width: 400, height: 400 };

test('3.17 shapes picked with a picture mask it together, without being merged', () => {
  const { e, page, add } = start();
  const photo = add('rectangle', { width: 200, height: 100, fills: [{ id: 'i', type: 'image', imageId: 'x', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }] });
  const stars = [0, 1, 2].map((i) => add('polygon', { x: i * 60, width: 50, height: 50, sides: 5, starRatio: 0.5 }));
  const [group] = maskWith(e, [photo, ...stars]);
  const doc = e.finish();
  const [run] = runsOf(childrenOf(doc.nodes, group));
  assert.equal(run.kind, 'mask');
  assert.deepEqual(childrenOf(doc.nodes, run.masks[0].id).map((n) => n.type), ['polygon', 'polygon', 'polygon']);
  assert.deepEqual(run.content.map((n) => n.id), [photo]);
  // Clicking hits the photo through a star, and nothing between two stars.
  assert.equal(hitPath(doc.nodes, page, { x: 25, y: 22 })?.at(-1), photo);
  assert.equal(hitPath(doc.nodes, page, { x: 57, y: 5 }), null);
  const e2 = new Edit(doc);
  e2.patch(run.masks[0].id, { maskInvert: true });
  assert.equal(hitPath(e2.finish().nodes, page, { x: 57, y: 5 })?.at(-1), photo, 'turned around, it is the other way');
});

test('3.17 a mask can be switched off, go by brightness, and stand next to another one', () => {
  const { e, add } = start();
  const f = add('frame', { width: 200, height: 200 });
  const a = add('ellipse', { mask: true }, f);
  const b = add('ellipse', { mask: true }, f);
  const c = add('rectangle', {}, f);
  let doc = e.finish();
  assert.equal(runsOf(childrenOf(doc.nodes, f))[0].masks.length, 2, 'side by side they are one mask');
  assert.deepEqual(masksOver(childrenOf(doc.nodes, f), c).map((m) => m.id), [a, b]);
  assert.equal(toSvg(doc, f, box, help).match(/mask-type:alpha/g).length, 1);
  let more = new Edit(doc); for (const id of [a, b]) more.patch(id, { maskMode: 'luminance', maskInvert: true });
  const svg = toSvg(more.finish(), f, box, help);
  assert.match(svg, /feColorMatrix values="-1 0 0 0 1/);
  more = new Edit(doc); more.patch(a, { maskOff: true }); more.patch(b, { maskOff: true });
  doc = more.finish();
  assert.deepEqual(runsOf(childrenOf(doc.nodes, f)).map((r) => [r.kind, r.node?.id]), [['plain', c]], 'neither drawn nor used');
});

test('3.17 clipping to the layer below follows the nearest layer that isn’t clipped', () => {
  const { e, page, add } = start();
  const base = add('ellipse', { width: 100, height: 100 });
  const one = add('rectangle', { x: 50, width: 100, height: 100 });
  const two = add('rectangle', { x: 50, y: 50, width: 100, height: 100, blendMode: 'multiply' });
  assert.ok(!canClipBelow(e.nodes, [base]), 'nothing below it');
  toggleClipBelow(e, [one, two]);
  const doc = e.finish();
  assert.equal(clipBase(childrenOf(doc.nodes, page), two).id, base);
  assert.deepEqual(runsOf(childrenOf(doc.nodes, page)).map((r) => [r.kind, r.clipped?.length]), [['clip', 2]]);
  assert.equal(hitPath(doc.nodes, page, { x: 140, y: 10 }), null, 'outside the base it can’t be clicked');
  assert.equal(hitPath(doc.nodes, page, { x: 80, y: 30 })[0], one);
});

test('3.18 letters keep their own features, and changes go on top of what is there', () => {
  assert.deepEqual(mergeOpenType({ ligatures: false, tags: { swsh: 1, salt: 2 } }, { tags: { salt: undefined, cv05: 1 } }), { ligatures: false, tags: { cv05: 1, swsh: 1 } });
  assert.equal(fontFeatureSettingsCss({ tags: { swsh: 1, salt: 3 } }), '"swsh" 1, "salt" 3');
  assert.equal(fontFeatureSettingsCss({ tags: { 'bad"tag': 1 } }), null);
  const n = createNode('text', { parentId: '', order: 'V', text: 'Swans', textStyle: { openType: { tags: { titl: 1 } } } });
  const runs = styleRange(n, 0, 1, { openType: { tags: { swsh: 1 } } });
  assert.deepEqual(runs, [{ start: 0, end: 1, look: { openType: { tags: { swsh: 1, titl: 1 } } } }]);
  assert.equal(styleRange({ ...n, runs }, 0, 1, { openType: { tags: { swsh: undefined } } }), undefined, 'the same as the layer is not stored');
});

test('3.05 every mixing mode reaches SVG and PDF, also for one fill', () => {
  const { e, add } = start();
  const modes = ['hue', 'saturation', 'color', 'luminosity', 'multiply', 'exclusion'];
  const f = add('frame', { width: 400, height: 400 });
  modes.forEach((blendMode, i) => add('rectangle', { x: i * 10, blendMode }, f));
  add('rectangle', { fills: [solid('#FF0000'), { ...solid('#00FF00'), blendMode: 'multiply' }] }, f);
  const doc = e.finish();
  const svg = toSvg(doc, f, box, help);
  for (const m of modes) assert.match(svg, new RegExp(`mix-blend-mode:${m}`));
  assert.match(svg, /isolation:isolate/, 'a fill mixes with the fills under it only');
  assert.match(toCode(doc, f, help).css, /background-blend-mode: multiply, normal/);
  const pdf = new TextDecoder('latin1').decode(writeVectorPdf([{ doc, id: f, bounds: box }], { ...help, picture: undefined, image: () => null }));
  for (const m of ['Hue', 'Saturation', 'Color', 'Luminosity', 'Multiply', 'Exclusion']) assert.match(pdf, new RegExp(`/BM /${m} `));
  assert.match(pdf, /\/Group << \/S \/Transparency \/I true >>/);
  const bright = new Edit(doc); bright.patch(childrenOf(doc.nodes, f)[0].id, { blendMode: 'plus-lighter' });
  assert.equal(pictureNames(bright.finish(), [f], 'pdf').page, true, 'PDF has no plus lighter');
});

test('3.19 a perspective and a bend go through their handles, there and back', () => {
  const n = { width: 200, height: 100, warp: { cols: 2, rows: 2, points: [{ x: 0.1, y: 0 }, { x: 0.8, y: 0.2 }, { x: 0, y: 1 }, { x: 1, y: 0.9 }] } };
  [[0, 0], [200, 0], [0, 100], [200, 100]].forEach(([x, y], i) => near(warpPoint(n, { x, y }), { x: n.warp.points[i].x * 200, y: n.warp.points[i].y * 100 }));
  near(unwarpPoint(n, warpPoint(n, { x: 63, y: 41 })), { x: 63, y: 41 });
  const w = flatWarp(3, 3); w.points[1].y = -0.3;
  const b = { ...n, warp: w };
  near(warpPoint(b, { x: 100, y: 0 }), { x: 100, y: -30 });
  near(unwarpPoint(b, warpPoint(b, { x: 40, y: 70 })), { x: 40, y: 70 }, 0.05);
  assert.equal(tidyWarp(flatWarp(4, 4)), undefined);
  assert.ok(!isWarp({ cols: 5, rows: 5, points: [] }));
  const square = { closed: true, points: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }] };
  assert.equal(warpPaths(n, [square])[0].points.length, 4, 'lines stay lines in a perspective');
  assert.ok(warpPaths(b, [square])[0].points.length > 8);
});

test('3.19 skew matches CSS, mirrors, and a bend can be baked into a drawing', () => {
  const n = { x: 10, y: 20, width: 100, height: 60, rotation: 0, skewX: 45 };
  near(applyTo(localMatrix(n), { x: 50, y: 0 }), { x: 30, y: 20 });
  near(applyTo(localMatrix(n), { x: 50, y: 60 }), { x: 90, y: 80 });
  const { e, add } = start();
  const id = add('rectangle', { width: 100, height: 100, skewX: 20, warp: { cols: 2, rows: 2, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1.5, y: 1 }] } });
  flip(e, [id], 'x');
  assert.equal(e.nodes[id].skewX, -20);
  near(e.nodes[id].warp.points[2], { x: -0.5, y: 1 });
  toVector(e, id);
  assert.equal(e.nodes[id].type, 'vector');
  assert.equal(e.nodes[id].warp, undefined);
  assert.ok(Math.abs(e.nodes[id].width - 150) < 0.01);
});

test('what a format can’t describe becomes a picture, and only that', () => {
  const { e, add } = start();
  const f = add('frame', { width: 400, height: 400 });
  const w = { cols: 2, rows: 2, points: [{ x: 0, y: 0 }, { x: 1, y: 0.2 }, { x: 0, y: 1 }, { x: 1, y: 1 }] };
  const plain = add('rectangle', { warp: w }, f);
  const text = add('text', { text: 'Hi', warp: w }, f);
  const noisy = add('rectangle', { fills: [{ id: 'n', type: 'noise', amount: 0.5, size: 2, mono: true, opacity: 1, visible: true }] }, f);
  const doc = e.finish();
  const n = doc.nodes;
  assert.equal(needsPicture(doc, n[plain], 'svg'), null, 'a plain bent shape is just a shape');
  assert.equal(needsPicture(doc, n[text], 'svg'), 'all');
  assert.equal(needsPicture(doc, n[text], 'code'), null, 'CSS has matrix3d for that');
  assert.match(toCode(doc, f, help).css, /matrix3d\(/);
  assert.deepEqual(pictureJobs(doc, f, 'svg').map((j) => j.key), [`${text}:all`, `${noisy}:self`]);
  assert.match(toSvg(doc, f, box, help), new RegExp(`href="data:image/png;base64,${noisy}:self"`));
});

test('Ethereal Swans: every technique together, saved, opened again and exported', () => {
  for (const lang of ['en', 'id']) {
    const { doc, frame, title, sheet, group, mask } = etherealSwans(lang);
    const open = parseDocument(JSON.parse(JSON.stringify(packDocument(doc))));
    const n = open.nodes;
    assert.deepEqual(open, JSON.parse(JSON.stringify(doc)), 'nothing is lost in the file');
    assert.equal(n[mask].maskInvert, true);
    assert.equal(childrenOf(n, mask).filter((k) => k.type === 'polygon' && k.starRatio < 1).length, 6);
    const [run] = runsOf(childrenOf(n, group));
    assert.deepEqual([run.kind, run.content.map((k) => k.id)], ['mask', [sheet]]);
    assert.ok(isWarp(n[sheet].warp) && n[sheet].warp.cols === 2, 'the texture is in perspective');
    assert.equal(n[sheet].fills[1].blendMode, 'multiply');
    assert.deepEqual(n[title].runs.map((r) => [n[title].text.slice(r.start, r.end), r.look.openType.tags.swsh]), lang === 'en' ? [['E', 1], ['S', 1]] : [['A', 1], ['S', 1]]);
    assert.ok(Object.values(open.images).every((i) => i.asset && !i.storageId), 'its pictures take no storage');
    const svg = toSvg(open, frame, { x: 0, y: 0, width: 1123, height: 1587 }, help);
    assert.match(svg, /<mask [^>]*maskUnits="userSpaceOnUse"/);
    assert.match(svg, /font-feature-settings:'swsh' 1/);
    assert.match(svg, new RegExp(`${sheet}:all`), 'the bent sheet is a picture');
    assert.match(svg, /mix-blend-mode:multiply/);
    assert.equal((svg.match(/<g/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length);
  }
});
