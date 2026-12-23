import assert from 'node:assert/strict';
import { Editor } from './helpers/editor.mjs';
import test from 'node:test';
import { bakeWarp, combineShapes, replaceColorAcrossDoc, setNetwork } from '../src/design/model/commands.ts';
import { cutAlong, cutAt } from '../src/design/model/cut.ts';
import { createDocument, createNode, Edit, packDocument, parseDocument, solid, worldMatrix } from '../src/design/model/document.ts';
import { eraseAlong } from '../src/design/model/erase.ts';
import { flip } from '../src/design/model/flip.ts';
import { applyTo, invert } from '../src/design/model/geometry.ts';
import { hitPath } from '../src/design/model/hit.ts';
import { writeVectorPdf } from '../src/design/model/pdf.ts';
import { toSvg as writeSvg } from '../src/design/model/svgExport.ts';
import { warpPoint } from '../src/design/model/warp.ts';
import { areaAt, pourAt } from '../src/design/model/bucket.ts';
import { combine, outlineStroke } from './helpers/skia.mjs';
import { addVertex, bendSegment, connect, curveOf, deleteSegments, deleteVertices, facesOf, faceAt, fillAt, fillFace, fillGroups, fromPaths, keepFills, localNetwork, looseLines, mergeVertices, nearestLine, networkOf, networkOutline, partsOf, planar, shapeOfNetwork, splitSegment, splitVertex, toChains } from '../src/design/model/network.ts';
import { fromPathText, localPaths, shapeFrom, toPathText } from '../src/design/model/vector.ts';

/* Vector networks: points with more than two lines, areas with a color of their own, and everything that already existed. */

const red = [{ id: 'r', type: 'solid', color: '#FF5626', opacity: 1, visible: true }];
const blue = [{ id: 'b', type: 'solid', color: '#2653F5', opacity: 1, visible: true }];
const square = (x, y, s) => `M${x} ${y}L${x + s} ${y}L${x + s} ${y + s}L${x} ${y + s}Z`;
const shape = (d, evenOdd = false) => shapeFrom(fromPathText(d), evenOdd).shape;
/** A square of 100 with a line from one corner to the other. */
const cut = () => { const net = networkOf(shape(square(0, 0, 100))); return connect(net, 1, 3); };

test('existing shapes: into a network and back gives the very same points, and saves without one', () => {
  for (const [name, d, evenOdd] of [
    ['an open line', 'M0 0L50 20L100 0'], ['a curve', 'M0 0C10 40 60 40 100 0'], ['a square', square(0, 0, 100)],
    ['a ring', square(0, 0, 100) + square(25, 25, 50), true], ['two circles', 'M50 0C77.6 0 100 22.4 100 50C100 77.6 77.6 100 50 100C22.4 100 0 77.6 0 50C0 22.4 22.4 0 50 0ZM200 0C227.6 0 250 22.4 250 50C250 77.6 227.6 100 200 100C172.4 100 150 77.6 150 50C150 22.4 172.4 0 200 0Z'],
    ['a star that crosses itself', 'M50 0L79 90L2 35L98 35L21 90Z', true], ['the same star, filled', 'M50 0L79 90L2 35L98 35L21 90Z'], ['a line that crosses a square', square(0, 0, 100) + 'M10 50L90 50'],
    ['two points', 'M0 0C0 40 100 40 100 0C100 -40 0 -40 0 0Z'],
  ]) {
    const before = shape(d, evenOdd);
    const { shape: after } = shapeOfNetwork(networkOf(before), before.evenOdd);
    assert.equal(after.network, undefined, `${name} needs no network`);
    assert.deepEqual([after.evenOdd, toPathText(after.paths)], [!!evenOdd, toPathText(before.paths)], name);
  }
});

test('widths along a line stay with their points', () => {
  const before = { width: 100, height: 1, paths: [{ closed: false, points: [{ x: 0, y: 0, w: 2 }, { x: 50, y: 0 }, { x: 100, y: 0, w: 0 }] }] };
  assert.deepEqual(shapeOfNetwork(networkOf(before)).shape.paths, before.paths);
});

test('a point can have three lines, and every line is drawn exactly once', () => {
  const net = cut();
  const { shape: s } = shapeOfNetwork(net);
  assert.ok(s.network, 'this needs a network');
  const chains = toChains(s.network);
  assert.deepEqual(chains.segments.flat().sort(), [1, 2, 3, 4, 5]);
  assert.equal(facesOf(s.network).length, 2);
  assert.deepEqual(s.paths, chains.paths, 'older versions of the editor see the same lines');
  const y = fromPaths(fromPathText('M50 50L50 0'));
  let star = y;
  for (const p of [[0, 100], [100, 100]]) { const id = Math.max(...star.vertices.map((v) => v.id)) + 1; star = connect({ ...star, vertices: [...star.vertices, { id, x: p[0], y: p[1] }] }, 1, id); }
  assert.deepEqual([toChains(star).paths.length, facesOf(star).length], [3, 0], 'three arms and nothing enclosed');
});

test('paint bucket: one area at a time, back to the layer’s fill, and out', () => {
  const net = cut();
  const [one, two] = [faceAt(net, { x: 80, y: 20 }), faceAt(net, { x: 20, y: 80 })];
  assert.notEqual(one.key, two.key);
  let s = shapeOfNetwork(fillFace(net, one.key, red)).shape;
  assert.deepEqual([fillAt(s, { x: 80, y: 20 }), fillAt(s, { x: 20, y: 80 }), fillAt(s, { x: 200, y: 0 })], [red, 'layer', 'outside']);
  let groups = fillGroups(s.network);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => g.fills), [undefined, red]);
  assert.equal(toPathText(groups[1].paths).match(/L/g).length, 2, 'a triangle');
  s = shapeOfNetwork(fillFace(s.network, one.key, [])).shape;
  assert.equal(fillAt(s, { x: 80, y: 20 }), 'hole');
  assert.equal(fillGroups(s.network).length, 1);
  s = shapeOfNetwork(fillFace(s.network, one.key, null)).shape;
  groups = fillGroups(s.network);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].paths.length, 1, 'both halves in the layer’s fill are one area without a seam');
  assert.equal(groups[0].paths[0].points.length, 4);
});

test('a ring: the hole can be filled by itself, and the ring keeps its own', () => {
  const net = networkOf(shape(square(0, 0, 100) + square(25, 25, 50), true));
  assert.deepEqual(net.regions.map((r) => r.fills), [[]], 'the hole is known as a hole');
  const hole = faceAt(net, { x: 50, y: 50 });
  const { shape: s } = shapeOfNetwork(fillFace(net, hole.key, blue), true);
  assert.deepEqual([fillAt(s, { x: 50, y: 50 }), fillAt(s, { x: 10, y: 10 })], [blue, 'layer']);
  const [ring, inner] = fillGroups(s.network, true);
  assert.deepEqual([ring.paths.length, inner.paths.length], [2, 1], 'an edge and a hole, and what fills it');
  assert.equal(networkOutline(s.network, true).paths.length, 1, 'filled all over: one edge');
});

test('lines that cross without a point: the bucket sees every area between them', () => {
  const crossed = planar(networkOf(shape(square(0, 0, 100) + 'M-20 50L120 50M50 -20L50 120')));
  assert.equal(facesOf(crossed).length, 4);
  const circles = 'M50 0C77.6 0 100 22.4 100 50C100 77.6 77.6 100 50 100C22.4 100 0 77.6 0 50C0 22.4 22.4 0 50 0Z';
  const two = shape(circles + circles.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${Number(x) + 50} ${y}`));
  const net = planar(networkOf(two));
  assert.equal(facesOf(net).length, 3, 'two moons and what they share');
  assert.equal(net.vertices.length, 10, 'two new points, one for each crossing');
  for (const v of net.vertices.slice(8)) assert.ok(Math.abs(Math.hypot(v.x - 50, v.y - 50) - 50) < 0.1, 'on the circle');
  const kept = keepFills(net, two);
  assert.deepEqual(kept.regions, [], 'all of it was filled and still is');
  const odd = keepFills(net, { ...two, evenOdd: true });
  assert.equal(odd.regions.length, 1, 'with the even-odd rule the middle was open and still is');
});

test('splitting, bending, joining and removing lines keep the colors where they were', () => {
  const painted = shapeOfNetwork(fillFace(cut(), faceAt(cut(), { x: 80, y: 20 }).key, red)).shape;
  const colors = (net, was) => { const s = shapeOfNetwork(keepFills(net, was)).shape; return [fillAt(s, { x: 80, y: 20 }), fillAt(s, { x: 20, y: 80 })]; };
  const { net: more, vertex } = splitSegment(painted.network, 1, 0.5);
  assert.deepEqual(more.vertices.find((v) => v.id === vertex), { id: vertex, x: 50, y: 0 });
  assert.deepEqual(colors(more, painted), [red, 'layer']);
  const bent = bendSegment(painted.network, 5, 0.5, { x: 40, y: 60 });
  const mid = toChains(bent).paths.find((p) => p.points.length === 2);
  assert.ok(mid.points[0].out && mid.points[1].in, 'a straight line got handles');
  assert.deepEqual(colors(bent, painted), [red, 'layer']);
  const fourth = planar(connect(more, vertex, 4));
  assert.deepEqual(colors(fourth, painted), [red, 'layer'], 'a new line across: every new part keeps what was there');
  assert.ok(facesOf(fourth).length > 2);
  const open = deleteSegments(painted.network, [5]);
  assert.equal(facesOf(open).length, 1);
  const gone = shapeOfNetwork(deleteVertices(painted.network, [1])).shape;
  assert.equal(gone.network, undefined, 'without the branching point it is a plain line again');
  assert.equal(gone.paths[0].points.length, 3);
});

test('a point with two lines heals when it is removed, and taking one apart leaves ends on the same spot', () => {
  const net = networkOf(shape(square(0, 0, 100)));
  const three = toChains(deleteVertices(net, [2])).paths;
  assert.equal(toPathText(three), 'M0 0L100 100L0 100Z');
  const { net: apart, vertex } = splitVertex(cut(), 1);
  assert.equal(apart.vertices.filter((v) => v.x === 0 && v.y === 0).length, 3);
  assert.ok(apart.vertices.some((v) => v.id === vertex));
  const ends = apart.vertices.filter((v) => v.x === 0 && v.y === 0).map((v) => v.id);
  const again = ends.slice(1).reduce((n, id) => mergeVertices(n, ends[0], id), apart);
  assert.equal(facesOf(again).length, 2, 'and joined again it is what it was');
  assert.equal(splitVertex(fromPaths(fromPathText('M0 0L10 0')), 1), null, 'nothing to take apart at an end');
});

test('parts that aren’t connected can be taken as shapes of their own', () => {
  const net = networkOf(shape(square(0, 0, 100) + square(200, 0, 50)));
  assert.deepEqual(partsOf(net).map((p) => p.segments.length), [4, 4]);
});

test('a loop on a single point, and two lines between the same two points', () => {
  const loop = connect(fromPaths(fromPathText('M0 0L100 0')), 2, 2, { x: 60, y: -60 }, { x: 60, y: 60 });
  assert.equal(facesOf(loop).length, 1);
  const { shape: s } = shapeOfNetwork(loop);
  assert.ok(toPathText(s.paths).includes('Z'), 'the loop closes');
  const lens = connect(connect(fromPaths(fromPathText('M0 0L100 0')), 1, 2, { x: 30, y: 40 }, { x: -30, y: 40 }), 1, 2, { x: 30, y: -40 }, { x: -30, y: -40 });
  assert.equal(facesOf(lens).length, 2);
  assert.equal(fillGroups(lens)[0].paths.length, 1, 'the line in the middle leaves no seam');
});

test('random drawings: areas never overlap, cover what they enclose, and survive saving', () => {
  let seed = 7;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 40; round++) {
    let net = { vertices: Array.from({ length: 7 }, (_, i) => ({ id: i + 1, x: Math.round(next() * 200), y: Math.round(next() * 200) })), segments: [], regions: [] };
    for (let i = 0; i < 9; i++) { const [a, b] = [1 + Math.floor(next() * 7), 1 + Math.floor(next() * 7)]; const curved = next() < 0.4; if (a !== b) net = connect(net, a, b, ...(curved ? [{ x: next() * 80 - 40, y: next() * 80 - 40 }, { x: next() * 80 - 40, y: next() * 80 - 40 }] : [])) ?? net; }
    const flat = planar(net);
    const faces = facesOf(flat);
    for (const f of faces) assert.equal(faces.filter((o) => faceAt({ ...flat }, f.spot)?.key === o.key).length, 1);
    for (const f of faces) assert.equal(faceAt(flat, f.spot)?.key, f.key, `round ${round}`);
    const saved = JSON.parse(JSON.stringify(shapeOfNetwork(flat).shape));
    if (saved.network) assert.equal(facesOf(saved.network).length, faces.length, `round ${round}`);
    assert.equal(toChains(flat).segments.flat().length, flat.segments.length + flat.segments.filter((s) => s.a === s.b && toChains(flat).segments.some((c) => c.length === 2 && c[0] === c[1] && c[0] === s.id)).length);
  }
});

// ---------------------------------------------------------------- on real layers

const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const change = (doc, fn) => { const e = new Edit(doc); const out = fn(e); return [e.finish(), out]; };
/** A square of 100 at 50, 50 with a line across: red at the top right, the layer's yellow at the bottom left. */
const painted = (extra = {}) => start((e, p) => {
  const id = e.insert(createNode('vector', { parentId: p, order: 'A', x: 50, y: 50, width: 100, height: 100, fills: [solid('#FFC928')], strokes: [solid('#16161A')], strokeWidth: 2, strokeAlign: 'center', vector: shape(square(0, 0, 100)), ...extra })).id;
  setNetwork(e, id, fillFace(cut(), faceAt(cut(), { x: 80, y: 20 }).key, red));
  return id;
});
const colorAt = (doc, id, x, y) => { const n = doc.nodes[id]; const p = applyTo(invert(worldMatrix(doc.nodes, id)), { x, y }); const f = fillAt({ ...n.vector, network: localNetwork(n), paths: localPaths(n) }, p); return Array.isArray(f) ? f[0].color : f; };
const everyColorAt = (doc, x, y) => Object.keys(doc.nodes).map((id) => (doc.nodes[id].vector ? colorAt(doc, id, x, y) : 'outside')).filter((c) => c !== 'outside');
const help = { image: () => null, imageBox: () => ({ x: 0, y: 0, width: 1, height: 1 }), lines: () => [] };
const toSvg = (doc, id) => writeSvg(doc, id, { x: 0, y: 0, width: 400, height: 400 }, help);

test('a layer with a network opens again as it was saved, and a broken one falls back to its lines', () => {
  const [doc, id] = painted();
  const again = parseDocument(JSON.parse(JSON.stringify(packDocument(doc))));
  assert.deepEqual(again.nodes[id].vector, doc.nodes[id].vector);
  const broken = JSON.parse(JSON.stringify(packDocument(doc)));
  broken.nodes[id].vector.network.segments[0].a = 99;
  const saved = parseDocument(broken);
  assert.equal(saved.nodes[id].vector.network, undefined);
  assert.equal(saved.nodes[id].vector.paths.length, doc.nodes[id].vector.paths.length);
});

test('resizing, turning and mirroring move the colors along', () => {
  const [doc, id, page] = painted({ rotation: 90 });
  // A quarter turn puts the top right at the bottom right.
  assert.deepEqual([colorAt(doc, id, 130, 130), colorAt(doc, id, 70, 70)], ['#FF5626', 'layer']);
  const [flat, fid] = painted();
  const [wide] = change(flat, (e) => e.patch(fid, { width: 300 }));
  assert.deepEqual([colorAt(wide, fid, 290, 70), colorAt(wide, fid, 110, 130)], ['#FF5626', 'layer']);
  const [mirrored] = change(flat, (e) => flip(e, [fid], 'x'));
  assert.deepEqual([colorAt(mirrored, fid, 70, 70), colorAt(mirrored, fid, 130, 130)], ['#FF5626', 'layer']);
  assert.ok(page);
});

test('SVG: every area in its own color, every line once, and clicking knows what is where', () => {
  const [doc, id, page] = painted();
  const svg = toSvg(doc, id);
  const fills = [...svg.matchAll(/<path d="([^"]+)"[^>]*fill="(#\w+)"/g)].map((m) => [m[2], m[1].match(/L/g).length + 1]);
  assert.deepEqual(fills, [['#FFC928', 3], ['#FF5626', 3]]);
  const stroke = /<path d="([^"]+)" stroke="#16161A"/.exec(svg)[1];
  const drawn = fromPathText(stroke).reduce((n, p) => n + p.points.length - (p.closed ? 0 : 1), 0);
  assert.equal(drawn, 5, 'four sides and the line across');
  assert.deepEqual(hitPath(doc.nodes, page, { x: 130, y: 70 }, 1), [id]);
  const [open] = change(doc, (e) => e.patch(id, { fills: [], strokes: [] }));
  assert.deepEqual([hitPath(open.nodes, page, { x: 130, y: 70 }, 1), hitPath(open.nodes, page, { x: 70, y: 130 }, 1)], [[id], null]);
});

test('PDF: the same areas and lines', () => {
  const [doc, id] = painted();
  const text = new TextDecoder('latin1').decode(writeVectorPdf([{ doc, id, bounds: { x: 50, y: 50, width: 100, height: 100 } }], help));
  assert.equal(text.match(/^f$/gm).length, 2, 'two filled areas');
  assert.equal(text.match(/^S$/gm).length, 1, 'and one stroke along every line');
});

test('scissors: a line in a network opens there, and an area that is no longer closed loses its color', () => {
  const [doc, id, page] = painted();
  const [next, made] = change(doc, (e) => cutAt(e, page, { x: 100, y: 100 }, 5));
  assert.deepEqual(made, [id], 'still one drawing');
  const net = localNetwork(next.nodes[id]);
  assert.equal(net.vertices.filter((v) => Math.hypot(v.x - 50, v.y - 50) < 0.5).length, 2, 'two ends in the middle, where it was clicked');
  assert.equal(facesOf(net).length, 1);
  const [side] = change(doc, (e) => cutAt(e, page, { x: 100, y: 50 }, 5));
  assert.equal(facesOf(localNetwork(side.nodes[id])).length, 1, 'only the lower half is still closed');
  assert.equal(colorAt(side, id, 70, 130), 'layer');
  const corner = change(doc, (e) => cutAt(e, page, { x: 50, y: 50 }, 5))[0];
  assert.equal(localNetwork(corner.nodes[id]).vertices.length, 6, 'a point with three lines falls into three ends');
});

test('knife and eraser: every piece keeps the colors it had', () => {
  const [doc, , page] = painted();
  const [cutDoc, made] = change(doc, (e) => cutAlong(e, page, [], [{ x: 20, y: 80 }, { x: 180, y: 80 }], combine));
  assert.equal(made.length, 2, 'above and below');
  for (const [x, y, want] of [[130, 60, '#FF5626'], [140, 100, '#FF5626'], [60, 75, 'layer'], [60, 140, 'layer']]) assert.deepEqual(everyColorAt(cutDoc, x, y), [want], `${x}, ${y}`);
  const [rubbed] = change(doc, (e) => eraseAlong(e, page, [], [{ x: 20, y: 80 }, { x: 180, y: 80 }], 10, combine, outlineStroke));
  for (const [x, y, want] of [[130, 60, ['#FF5626']], [140, 100, ['#FF5626']], [60, 140, ['layer']], [100, 80, []]]) assert.deepEqual(everyColorAt(rubbed, x, y).filter((c) => c !== 'hole'), want, `rubbed ${x}, ${y}`);
});

test('knife: arms that enclose nothing are cut too, and none gets lost', () => {
  const [doc, id, page] = painted();
  const [armed] = change(doc, (e) => { const n = e.nodes[id]; const { net, vertex } = addVertex(localNetwork(n), { x: 200, y: 0 }); setNetwork(e, id, connect(net, 2, vertex)); });
  const length = (d) => Object.values(d.nodes).flatMap((n) => { const net = localNetwork(n); return looseLines(net).segments.map((s) => { const c = curveOf(net, s); return Math.hypot(c[0].x - c[3].x, c[0].y - c[3].y); }); }).reduce((a, b) => a + b, 0);
  assert.equal(Math.round(length(armed)), 100);
  const [next] = change(armed, (e) => cutAlong(e, page, [], [{ x: 200, y: 20 }, { x: 200, y: 200 }], combine));
  assert.equal(Math.round(length(next)), 100, 'both parts of the arm are there');
});

test('boolean operations use everything that is filled', () => {
  const [doc, id] = painted();
  const [both] = change(doc, (e) => { const other = e.insert(createNode('rectangle', { parentId: e.nodes[id].parentId, order: 'B', x: 100, y: 50, width: 100, height: 100 })).id; return combineShapes(e, [id, other], 'union', combine); });
  const [n] = Object.values(both.nodes);
  assert.deepEqual([n.x, n.y, n.width, n.height, n.vector.paths.length], [50, 50, 150, 100, 1]);
  const [less] = change(doc, (e) => { const other = e.insert(createNode('rectangle', { parentId: e.nodes[id].parentId, order: 'B', x: 100, y: 0, width: 200, height: 300 })).id; return combineShapes(e, [id, other], 'subtract', combine); });
  assert.equal(Object.values(less.nodes)[0].width, 50);
});

test('free transform: a bend can be baked in, colors and all', () => {
  const [doc, id] = painted();
  const warp = { cols: 2, rows: 2, points: [{ x: 0, y: 0 }, { x: 1, y: 0.3 }, { x: 0, y: 1 }, { x: 1, y: 0.7 }] };
  const [bent] = change(doc, (e) => { e.patch(id, { warp }); bakeWarp(e, id); });
  const n = bent.nodes[id];
  assert.equal(n.warp, undefined);
  assert.equal(facesOf(n.vector.network).length, 2);
  const spot = (x, y) => { const p = warpPoint({ width: 100, height: 100, warp }, { x, y }); return colorAt(bent, id, 50 + p.x, 50 + p.y); };
  assert.deepEqual([spot(80, 20), spot(20, 80)], ['#FF5626', 'layer']);
  const [live] = change(doc, (e) => e.patch(id, { warp: { cols: 3, rows: 3, points: Array.from({ length: 9 }, (_, i) => ({ x: (i % 3) / 2, y: Math.floor(i / 3) / 2 + (i % 3 === 1 ? 0.2 : 0) })) } }));
  assert.equal(toSvg(live, id).match(/fill="#(FFC928|FF5626)"/g).length, 2, 'and while it is still a bend');
});

test('changing a color everywhere reaches areas too', () => {
  const [doc, id] = painted();
  const [next] = change(doc, (e) => replaceColorAcrossDoc(e, '#FF5626', '#14B87A'));
  assert.equal(colorAt(next, id, 130, 70), '#14B87A');
});

// ---------------------------------------------------------------- with the mouse

const { PenTool } = await import('../src/design/ui/pen.ts');
const { Actions } = await import('../src/design/actions.ts');
const keys = { shift: false, alt: false, ctrl: false };
/** An editor at 100%, where a spot on the screen is the same spot on the page. */
const drawing = (doc, id) => {
  const editor = new Editor(doc);
  editor.set({ camera: { x: 0, y: 0, zoom: 1 }, ...(id ? { selection: [id], editingVector: id } : {}) });
  const pen = new PenTool(editor, (p) => ({ x: p.x, y: p.y }));
  const at = ([x, y], more) => ({ x, y, ...keys, ...more });
  const drag = (from, to, more = {}) => { const g = pen.startEdit(at(from, more), false); if (g === 'done' || !g) return g; if (to) g.move(at(to, more)); g.end(at(to ?? from, more), !!to); return 'dragged'; };
  const click = (spot, to) => { const g = pen.startPoint(at(spot)); if (to) g.move(at(to)); g.end(at(to ?? spot), !!to); };
  const net = () => localNetwork(editor.state.doc.nodes[id]);
  return { editor, pen, drag, click, net, actions: new Actions(editor) };
};
const box = () => start((e, p) => e.insert(createNode('vector', { parentId: p, order: 'A', x: 50, y: 50, width: 100, height: 100, vector: shape(square(0, 0, 100)), fills: [solid('#FFC928')] })).id);

test('pen: starts on a point of a shape, goes through the open, and ends on one of its lines', () => {
  const [doc, id] = box();
  const { editor, click, pen, net } = drawing(doc, id);
  editor.set({ tool: 'pen' });
  click([50, 50]);
  assert.ok(pen.drawing);
  assert.equal(editor.state.doc, doc, 'nothing changed yet');
  click([100, 80]);
  click([150, 100]);
  assert.equal(pen.drawing, false, 'it came back to the shape, so the line is done');
  assert.deepEqual([net().vertices.length, net().segments.length, facesOf(net()).length], [6, 7, 2]);
  assert.equal(Object.keys(editor.state.doc.nodes).length, 1, 'still one layer');
  editor.undo();
  editor.undo();
  assert.equal(editor.state.doc.nodes[id].vector.network, undefined, 'each line was a step of its own');
  click([50, 50], [80, 20]);
  click([150, 150]);
  assert.ok(net().segments.some((s) => s.ao && s.ao.x === 30 && s.ao.y === -30), 'pulling at the first point makes a curve');
});

test('pen: far from the selected shape it starts a layer of its own', () => {
  const [doc, id] = box();
  const { editor, click, pen } = drawing(doc, id);
  editor.set({ tool: 'pen' });
  click([300, 300]);
  click([350, 300]);
  pen.finish();
  assert.equal(Object.keys(editor.state.doc.nodes).length, 2);
  assert.equal(editor.state.doc.nodes[id].vector.paths[0].points.length, 4);
});

test('editing: drag a line to bend it, click it for a point, Alt+click removes it, and a dropped point joins', () => {
  const [doc, id] = box();
  const { editor, drag, net } = drawing(doc, id);
  drag([100, 50], [100, 20]);
  assert.equal(net().vertices.length, 4);
  const top = net().segments.find((s) => s.ao && s.bo);
  assert.ok(nearestLine(net(), { x: 50, y: 0 }).distance < 0.6, 'the line goes through where it was dragged');
  assert.ok(top);
  editor.undo();
  drag([100, 50]);
  assert.deepEqual([net().vertices.length, editor.state.vectorPoints.length], [5, 1]);
  drag([100, 50], [148, 53]);
  assert.equal(net().vertices.length, 4, 'dropped next to the corner it became that corner');
  editor.undo();
  drag([100, 50], [148, 53], { ctrl: true });
  assert.equal(net().vertices.length, 5, 'Ctrl keeps them apart');
  editor.undo(); editor.undo();
  assert.equal(drag([50, 100], null, { alt: true }), 'done');
  assert.deepEqual([net().segments.length, editor.state.doc.nodes[id].vector.paths[0].closed], [3, false]);
});

test('editing a branching point: it moves in one piece, every line at it shows its handles, and Delete heals or takes them', () => {
  const [doc, id] = painted();
  const { editor, drag, net, pen, actions } = drawing(doc, id);
  drag([50, 50], [40, 40]);
  assert.equal(net().segments.filter((s) => { const [a] = [net().vertices.find((v) => v.x === 0 && v.y === 0)]; return s.a === a.id || s.b === a.id; }).length, 3, 'three lines came along');
  assert.equal(pen.view().points.length, net() && toChains(net()).vertices.flat().filter((v) => v === 1).length, 'selected everywhere it is');
  assert.deepEqual([colorAt(editor.state.doc, id, 130, 70), colorAt(editor.state.doc, id, 70, 130)], ['#FF5626', 'layer']);
  actions.deleteVectorPoint();
  assert.equal(editor.state.doc.nodes[id].vector.network, undefined);
  editor.undo();
  // The line across, picked by its two ends.
  pen.selectPoints((at) => Math.abs(at.x - at.y) < 1);
  assert.equal(editor.state.vectorPoints.length, 2);
  assert.notEqual(actions.pickedLine, null);
  actions.deleteLine();
  assert.equal(facesOf(net()).length, 1);
  pen.selectPoints((at) => Math.abs(at.x - at.y) < 1);
  assert.equal(actions.joinVectorPaths(), 'joined');
  assert.equal(facesOf(net()).length, 2, 'joined by a line again');
  assert.equal(actions.splitVectorPath(), 'split');
  assert.equal(facesOf(net()).length, 0, 'three ends where the point was');
});

test('paint bucket on the page: a crossing of two loose lines, a plain rectangle, and Alt', () => {
  const [doc, ids, page] = start((e, p) => ({
    hash: e.insert(createNode('vector', { parentId: p, order: 'A', x: 0, y: 0, width: 100, height: 100, fills: [], strokes: [solid('#16161A')], vector: shape('M30 0L30 100M70 0L70 100M0 30L100 30M0 70L100 70') })).id,
    box: e.insert(createNode('rectangle', { parentId: p, order: 'B', x: 200, y: 0, rotation: 45 })).id,
  }));
  assert.equal(areaAt(doc.nodes, page, { x: 10, y: 10 }), null, 'the outside of the hash is open');
  const [middle, id] = change(doc, (e) => pourAt(e, page, { x: 50, y: 50 }, '#EC3D96'));
  assert.equal(id, ids.hash);
  assert.equal(middle.nodes[id].fills[0]?.color ?? colorAt(middle, id, 50, 50), '#EC3D96');
  assert.match(toSvg(middle, id), /fill="#EC3D96"/);
  const [recolored] = change(middle, (e) => pourAt(e, page, { x: 250, y: 50 }, '#14B87A'));
  assert.equal(recolored.nodes[ids.box].fills[0].color, '#14B87A');
  const [empty] = change(recolored, (e) => { pourAt(e, page, { x: 250, y: 50 }, null); pourAt(e, page, { x: 50, y: 50 }, null); });
  assert.deepEqual([empty.nodes[ids.box].fills, empty.nodes[ids.hash].fills], [[], []]);
  const [two, tid, tpage] = painted();
  const [poured] = change(two, (e) => pourAt(e, tpage, { x: 70, y: 130 }, '#2653F5'));
  assert.deepEqual([colorAt(poured, tid, 70, 130), colorAt(poured, tid, 130, 70), poured.nodes[tid].fills[0].color], ['#2653F5', '#FF5626', '#FFC928']);
});
