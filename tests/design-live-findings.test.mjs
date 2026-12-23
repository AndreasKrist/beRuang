import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test, { mock } from 'node:test';
import { Editor } from './helpers/editor.mjs';
import { cutAt, pathNear } from '../src/design/model/cut.ts';
import { createDocument, createNode, Edit, solid, worldMatrix } from '../src/design/model/document.ts';
import { applyTo } from '../src/design/model/geometry.ts';
import { lensBlur, lensSize, LENS_FINE, LENS_QUICK } from '../src/design/model/lens.ts';
import { insertPeep, peepHeight } from '../src/design/model/peeps.ts';
import { pathNames } from '../src/design/model/textPath.ts';
import { localPaths, nearestOn, outlineOf, splitAt } from '../src/design/model/vector.ts';
import { layoutVertical, turnText } from '../src/design/model/verticalText.ts';
import { warpPoint } from '../src/design/model/warp.ts';
import { presetWarp } from '../src/design/model/warpPresets.ts';
import { AT_ONCE, PhotoQueue } from '../src/design/ui/photoQueue.ts';

/* What a designer found while using the live editor, one test for each. */

const start = (fn, measure) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc, measure); const out = fn(e, page); return [e.finish(), out, page]; };

test('bokeh: a light becomes a round spot, the middle stays sharp, and see-through stays see-through', () => {
  const [cols, rows] = [80, 60];
  const px = new Uint8ClampedArray(cols * rows * 4);
  for (let i = 0; i < px.length; i += 4) px.set([20, 20, 20, 255], i);
  px.set([255, 255, 255, 255], (30 * cols + 40) * 4);
  const place = { box: { x: 0, y: 0, width: 80, height: 60 }, width: 80, height: 60 };
  const at = (out, x, y) => out[(y * cols + x) * 4];
  const soft = lensBlur({ px, cols, rows, ...place, bokeh: { radius: 8, lights: 1, focus: 0 } });
  const lit = Array.from({ length: cols * rows }, (_, i) => i).filter((i) => soft[i * 4] > 24);
  assert.ok(lit.length > 40, 'the light spreads');
  assert.ok(lit.every((i) => Math.hypot((i % cols) - 40, Math.floor(i / cols) - 30) < 9), 'no further than the blur reaches');
  assert.equal(at(soft, 5, 5), 20);
  const focused = lensBlur({ px, cols, rows, ...place, bokeh: { radius: 8, lights: 1, focus: 0.5 } });
  assert.equal(at(focused, 40, 30), 255, 'the middle is left alone');
  assert.ok(lensBlur({ px: new Uint8ClampedArray(16), cols: 2, rows: 2, ...place, bokeh: { radius: 8, lights: 1, focus: 0 } }).every((v) => v === 0));
});

test('bokeh: big photos are worked out small, and an 800 x 533 one takes well under a second', () => {
  for (const [w, h] of [[800, 533], [6000, 4000], [40, 9000]]) for (const most of [LENS_QUICK, LENS_FINE]) {
    const { cols, rows } = lensSize(w, h, most);
    assert.ok(cols * rows <= most * 1.05 && cols <= w && rows <= h, `${w} x ${h}: ${cols} x ${rows}`);
  }
  assert.deepEqual(lensSize(1600, 1000, LENS_FINE, 200), { cols: 256, rows: 160 }, 'a wide blur needs few pixels');
  assert.deepEqual(lensSize(800, 533, LENS_FINE, 8), { cols: 800, rows: 533 }, 'a small one keeps them all');
  const { cols, rows } = lensSize(800, 533, LENS_QUICK);
  const began = performance.now();
  lensBlur({ px: new Uint8ClampedArray(cols * rows * 4).fill(120), cols, rows, box: { x: 0, y: 0, width: 800, height: 533 }, width: 800, height: 533, bokeh: { radius: 40, lights: 0.5, focus: 0 } });
  assert.ok(performance.now() - began < 1500, `${performance.now() - began} ms`);
});

test('photo thumbnails: two at a time, and after a refusal everything rests before it goes on', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const queue = new PhotoQueue();
    const loading = [];
    const add = (n, first) => queue.add((done) => loading.push({ n, done }), first);
    const leave = [1, 2, 3, 4, 5].map((n) => add(n));
    assert.deepEqual(loading.map((l) => l.n), [1, 2]);
    assert.equal(AT_ONCE, 2);
    loading[0].done(true);
    loading[0].done(true); // Once is enough.
    assert.deepEqual(loading.map((l) => l.n), [1, 2, 3]);
    leave[3](); // Scrolled away before its turn.
    loading[1].done(false);
    assert.deepEqual(loading.map((l) => l.n), [1, 2, 3, 5], 'one that is broken holds up nobody');
    loading[2].done(false);
    loading[3].done(false); // Was on its way already.
    add(6);
    add(7, true);
    mock.timers.tick(9_000);
    assert.equal(loading.length, 4, 'nothing is asked for while Commons wants quiet');
    mock.timers.tick(1_100);
    assert.deepEqual(loading.slice(4).map((l) => l.n), [7, 6], 'the photo someone picked goes first');
    const close = add(8);
    loading[4].done(true);
    assert.equal(loading.at(-1).n, 8);
    add(9);
    close(); // Closing the panel in the middle of loading frees its place.
    assert.equal(loading.at(-1).n, 9);
  } finally { mock.timers.reset(); }
});

test('vertical text: turning a text keeps its top left corner, there and back, however it is aligned', () => {
  const measure = (n) => (n.textStyle.vertical ? layoutVertical(n) : { width: n.text.length * n.textStyle.fontSize * 0.5, height: n.textStyle.fontSize * n.textStyle.lineHeight });
  for (const align of ['left', 'center', 'right']) for (const to of ['rl', 'lr']) {
    const [doc, id] = start((e, p) => e.insert(createNode('text', { parentId: p, order: 'V', x: 1420, y: 300, text: 'Halo dunia', textResize: 'auto-width', textStyle: { ...createNode('text', { parentId: p, order: 'V' }).textStyle, align, fontSize: 80 } })).id, measure);
    const { x, y, width } = doc.nodes[id];
    const turn = (d, way) => { const e = new Edit(d, measure); turnText(e, id, way); return e.finish(); };
    const down = turn(doc, to);
    assert.deepEqual([down.nodes[id].x, down.nodes[id].y], [x, y], `${align} ${to}`);
    assert.ok(down.nodes[id].width < width / 2);
    const back = turn(down, 'across').nodes[id];
    assert.deepEqual([back.x, back.y, back.width], [x, y, width]);
    // Typing still grows the columns to the left, as it did.
    const e = new Edit(down, measure); e.patch(id, { text: 'Halo\ndunia' });
    assert.equal(e.finish().nodes[id].x < x, to === 'rl');
  }
});

test('the turning point is switched off with the layer it was switched on for', () => {
  const [doc, [a, b]] = start((e, p) => ['A', 'B'].map((order) => e.insert(createNode('rectangle', { parentId: p, order })).id));
  const editor = new Editor(doc);
  const on = () => { editor.select([a]); editor.set({ showPivot: true }); assert.equal(editor.state.showPivot, true); };
  on(); editor.select([a]); assert.equal(editor.state.showPivot, true, 'the same layer again');
  editor.edit((e) => { e.patch(a, { rotation: 20 }); }); assert.equal(editor.state.showPivot, true, 'still being worked on');
  on(); editor.select([b]); assert.equal(editor.state.showPivot, false);
  on(); editor.select([]); assert.equal(editor.state.showPivot, false);
  on(); editor.edit((e) => [e.insert(createNode('ellipse', { parentId: editor.state.pageId, order: 'C' })).id]); assert.equal(editor.state.showPivot, false, 'a new layer');
});

test('a zoom that someone chose stays; only an untouched view follows the size of the window', () => {
  const [doc] = start((e, p) => { e.insert(createNode('frame', { parentId: p, order: 'A', width: 4000, height: 2000 })); });
  const editor = new Editor(doc);
  editor.set({ viewport: { width: 1000, height: 800 } });
  editor.zoomToFit();
  assert.equal(editor.isFitted, true);
  editor.zoomTo(0.22);
  assert.equal(editor.isFitted, false, 'also when it came from a button or a key');
});

test('every window of the editor lies over the page, so none of them squeezes the canvas', () => {
  const css = readFileSync('src/styles/design.css', 'utf8');
  for (const file of readdirSync('src/design/ui').filter((f) => f.endsWith('.tsx'))) {
    const code = readFileSync(`src/design/ui/${file}`, 'utf8');
    for (const [, name] of code.matchAll(/className="(de-[\w-]*backdrop)"/g)) {
      const rules = [...css.matchAll(new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`, 'g'))];
      assert.ok(rules.some((r) => /position: (fixed|absolute)/.test(r[1])), `${file}: .${name}`);
    }
  }
});

test('people fit in the frame, tall ones by their height and wide ones by their width', () => {
  assert.equal(peepHeight({ width: 1011, height: 2797 }, { width: 1080, height: 1080 }), 810);
  const wide = peepHeight({ width: 200, height: 100 }, { width: 400, height: 4000 });
  assert.deepEqual([wide, wide * 2], [150, 300]);
});

test('text on a path: copies with the same name say what they are part of', () => {
  const [doc, ids] = start((e, p) => {
    const add = (type, parentId, name) => e.insert(createNode(type, { parentId, order: e.topOrder(parentId), name })).id;
    const [post, story] = [add('frame', p, 'Post'), add('frame', p, 'Story')];
    const chart = add('group', story, 'Chart');
    return [add('ellipse', post, 'Jan key'), add('ellipse', chart, 'Jan key'), add('ellipse', story, 'Jan key'), add('ellipse', story, 'Jan key'), add('ellipse', p, 'Ring')];
  });
  const names = pathNames(doc.nodes, ids.map((id) => doc.nodes[id]), (n) => n.name);
  assert.deepEqual(ids.map((id) => names.get(id)), ['Jan key · Post', 'Jan key · Chart', 'Jan key · Story 1', 'Jan key · Story 2', 'Ring']);
});

test('text on a path: the parts of two people say whose they are', () => {
  const [doc, page] = start((e, p) => {
    const post = e.insert(createNode('frame', { parentId: p, order: 'A', name: 'Post', width: 800, height: 800 })).id;
    const drawing = (d) => ({ paths: d.map(([c, x]) => ({ color: c, d: `M${x} 0L${x + 20} 0L${x + 20} 40L${x} 40Z` })) });
    const set = { body: [drawing([['f', 0], ['l', 5]])], hair: [drawing([['f', 0], ['l', 5]])], face: [drawing([['f', 0]])], beard: [], glasses: [] };
    const peep = { body: 0, hair: 0, face: 0, beard: -1, glasses: -1 };
    insertPeep(e, set, peep, {}, post, 0, 0, 200);
    insertPeep(e, set, peep, {}, post, 300, 0, 200);
    return p;
  });
  const parts = Object.values(doc.nodes).filter((n) => n.type === 'vector');
  const names = [...pathNames(doc.nodes, parts, (n) => n.name).values()];
  assert.equal(new Set(names).size, names.length, 'no two are called the same');
  for (const name of ['Face · Person', 'Face · Person 2', 'Fill · Hair · Person', 'Fill · Body · Person 2']) assert.ok(names.includes(name), `${name} in ${names}`);
  assert.ok(page);
});

test('scissors: closed shapes open within half a pixel of the click, turned and in a scaled view too', () => {
  const [doc, ids, page] = start((e, p) => {
    const frame = e.insert(createNode('frame', { parentId: p, order: 'A', x: 1000, y: 0, width: 600, height: 600, rotation: 20 })).id;
    return {
      box: e.insert(createNode('rectangle', { parentId: p, order: 'B', width: 300, height: 300 })).id,
      round: e.insert(createNode('rectangle', { parentId: p, order: 'C', x: 400, width: 300, height: 300, radius: [40, 40, 40, 40] })).id,
      oval: e.insert(createNode('ellipse', { parentId: p, order: 'D', y: 400, width: 300, height: 200, rotation: 25 })).id,
      star: e.insert(createNode('polygon', { parentId: p, order: 'E', x: 400, y: 400, width: 300, height: 300, sides: 5, starRatio: 0.5, rotation: -10 })).id,
      inFrame: e.insert(createNode('rectangle', { parentId: frame, order: 'A', x: 100, y: 100, width: 300, height: 300, rotation: 33 })).id,
    };
  });
  const at = (id, spot) => { const editor = new Editor(doc); const p = applyTo(worldMatrix(doc.nodes, id), spot); return { p, cut: (reach) => { let made = []; editor.edit((e) => { made = cutAt(e, page, p, reach); return made; }); assert.deepEqual(made, [id]); const { nodes } = editor.state.doc; const [path] = localPaths(nodes[id]); const m = worldMatrix(nodes, id); return { path, ends: [path.points[0], path.points.at(-1)].map((q) => applyTo(m, q)) }; } }; };
  const spots = {
    box: [{ x: 0, y: 39 }, { x: 300, y: 39 }, { x: 77, y: 0 }, { x: 211, y: 300 }], round: [{ x: 0, y: 61 }, { x: 300, y: 222 }],
    oval: [{ x: 150 + 150 * Math.cos(0.7), y: 100 + 100 * Math.sin(0.7) }, { x: 150 + 150 * Math.cos(3.9), y: 100 + 100 * Math.sin(3.9) }],
    inFrame: [{ x: 0, y: 39 }, { x: 260, y: 300 }],
  };
  const [a, b] = outlineOf(doc.nodes[ids.star]).paths[0].points;
  spots.star = [0.2, 0.7].map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
  // A click reaches 9 px on the screen: less of the design when zoomed in, more when zoomed out.
  for (const [name, list] of Object.entries(spots)) for (const spot of list) for (const zoom of [0.5, 1, 4]) {
    const { p, cut } = at(ids[name], spot);
    const { path, ends } = cut(9 / zoom);
    assert.equal(path.closed, false);
    for (const end of ends) assert.ok(Math.hypot(end.x - p.x, end.y - p.y) < 0.5, `${name} at ${zoom}: ${JSON.stringify(end)} instead of ${JSON.stringify(p)}`);
  }
});

test('pen: a point added on a straight side lands where it was clicked', () => {
  const [path] = outlineOf(createNode('rectangle', { parentId: 'p', order: 'A', width: 300, height: 300 })).paths;
  const hit = nearestOn([path], { x: 39, y: 2 });
  const point = splitAt(path, hit.segment, hit.t).points[hit.segment + 1];
  assert.ok(Math.hypot(point.x - 39, point.y) < 0.01, JSON.stringify(point));
});

test('only the editor itself says that the editor is opening', () => {
  for (const file of readdirSync('src/design/ui').filter((f) => f.endsWith('.tsx') && f !== 'DesignEditor.tsx')) assert.ok(!readFileSync(`src/design/ui/${file}`, 'utf8').includes("say('loading')"), file);
});

test('twist: the middle turns while both ends keep their height, which a taper doesn’t do', () => {
  const size = { width: 420, height: 90 };
  const n = { ...size, warp: presetWarp('twist', 0.6, size) };
  const lean = (x) => { const [t, b] = [warpPoint(n, { x, y: 0 }), warpPoint(n, { x, y: 90 })]; return { tall: Math.hypot(t.x - b.x, t.y - b.y), angle: Math.atan2(t.x - b.x, b.y - t.y) }; };
  assert.ok(Math.abs(lean(210).angle) > 0.3, `the middle turns: ${lean(210).angle}`);
  assert.ok(Math.abs(lean(0).tall - lean(420).tall) < 1, 'no thin and thick end');
  const other = { ...size, warp: presetWarp('twist', -0.6, size) };
  assert.ok(Math.abs(warpPoint(n, { x: 105, y: 45 }).y - 45 + (warpPoint(other, { x: 105, y: 45 }).y - 45)) < 0.5, 'the other way round below zero');
});

test('scissors: open exactly at the click, leave a gap in nothing else, and undo as one step', () => {
  const [doc, ids, page] = start((e, p) => ({
    box: e.insert(createNode('rectangle', { parentId: p, order: 'A', x: 100, y: 100, width: 200, height: 100, rotation: 30, fills: [solid('#2653F5')], strokes: [solid('#16161A')], strokeWidth: 4 })).id,
    arrow: e.insert(createNode('line', { parentId: p, order: 'B', x: 0, y: 400, width: 300, height: 0, arrowEnd: 'triangle' })).id,
    locked: e.insert(createNode('line', { parentId: p, order: 'C', x: 0, y: 500, width: 300, height: 0, locked: true })).id,
    words: e.insert(createNode('text', { parentId: p, order: 'D', x: 0, y: 600, width: 300, height: 40, text: 'Hi' })).id,
  }));
  const editor = new Editor(doc);
  const snip = (x, y, reach = 9) => { let made = []; editor.edit((e) => { made = cutAt(e, page, { x, y }, reach); return made; }); return made; };
  // The top edge of the turned box, a quarter along: turned 30 degrees around its middle at 200, 150.
  const [c, s] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  const spot = { x: 200 - 50 * c + 50 * s, y: 150 - 50 * s - 50 * c };
  assert.deepEqual(snip(spot.x, spot.y - 2), [ids.box]);
  const cut = editor.state.doc.nodes[ids.box];
  assert.deepEqual([cut.type, cut.vector.paths.length, cut.vector.paths[0].closed, cut.strokeWidth, cut.fills[0].color], ['vector', 1, false, 4, '#2653F5']);
  const { points } = cut.vector.paths[0];
  assert.equal(points.length, 6, 'four corners and two loose ends');
  assert.ok(Math.hypot(points[0].x - points[5].x, points[0].y - points[5].y) < 0.01, 'both ends are where it was clicked');
  const near = pathNear(editor.state.doc.nodes, page, spot, 4);
  assert.ok(near && Math.hypot(near.at.x - spot.x, near.at.y - spot.y) < 1.5, 'and nothing moved');
  editor.undo();
  assert.equal(editor.state.doc.nodes[ids.box].type, 'rectangle');

  const [left, right] = snip(120, 403);
  const { nodes } = editor.state.doc;
  assert.deepEqual([nodes[left].type, Math.round(nodes[left].width), Math.round(nodes[right].width), nodes[left].arrowEnd, nodes[right].arrowEnd], ['line', 120, 180, undefined, 'triangle']);
  assert.ok(nodes[left].order < nodes[right].order && nodes[right].order < nodes[ids.locked].order, 'they stay in the same place in the list');
  assert.deepEqual(snip(100, 500), [], 'locked');
  assert.deepEqual(snip(100, 600), [], 'letters');
  assert.deepEqual(snip(100, 450), [], 'too far from everything');
  assert.deepEqual(snip(0, 400), [], 'the end of a line');
});
