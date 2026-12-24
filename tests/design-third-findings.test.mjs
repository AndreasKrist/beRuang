import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Editor } from './helpers/editor.mjs';
import { combine } from './helpers/skia.mjs';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { copyName, createBooleanGroup, duplicate, flattenBoolean, flattenShapes, setPaths, withPoints } from '../src/design/model/commands.ts';
import { worldBounds } from '../src/design/model/document.ts';
import { addWeb } from '../src/design/model/webLayers.ts';
const { Actions } = await import('../src/design/actions.ts');

/* What came out of trying the vector network, branches and imports by hand. */

const start = () => { const e = new Edit(createDocument('t')); return { e, page: Object.keys(e.pages)[0] }; };
const ink = { fills: [], strokes: [solid('#16161A')], strokeWidth: 2, strokeAlign: 'center' };
const box = (e, page, x, props = {}) => e.insert(createNode('rectangle', { parentId: page, order: e.topOrder(page), x, y: 0, width: 100, height: 100, fills: [solid('#2653F5')], ...props })).id;
const draw = (e, page, points, props = {}, closed = false) => {
  const { id } = e.insert(createNode('vector', { parentId: page, order: e.topOrder(page), x: 0, y: 0, width: 1, height: 1, ...ink, ...props }));
  setPaths(e, id, [{ closed, points: points.map(([x, y]) => ({ x, y })) }]);
  return id;
};
const bounds = (e, id) => { const b = worldBounds(e.nodes, id); return [b.x, b.y, b.width, b.height].map((v) => Math.round(v)); };

test('flatten: an open line next to closed shapes stays, with its own stroke', () => {
  for (const points of [[[300, 0], [400, 80]], [[300, 0], [350, 80], [400, 0]], [[20, 20], [60, 80], [80, 20]]]) {
    const { e, page } = start();
    const [a, b] = [box(e, page, 0), box(e, page, 50)];
    const line = draw(e, page, points);
    const before = bounds(e, line);
    const made = flattenShapes(e, [a, b, line], combine);
    assert.equal(made.length, 2);
    assert.deepEqual([e.nodes[made[0]].name, bounds(e, made[0]), e.nodes[made[0]].fills[0].color], ['Union', [0, 0, 150, 100], '#2653F5']);
    assert.equal(made[1], line);
    assert.deepEqual([e.nodes[line].vector.paths[0].closed, e.nodes[line].strokes[0].color, bounds(e, line)], [false, '#16161A', before]);
  }
});

test('flatten: one closed shape and a line behind it keep their looks, and both are vectors', () => {
  const { e, page } = start();
  const line = draw(e, page, [[-50, 50], [200, 50]]);
  const a = box(e, page, 0);
  const made = flattenShapes(e, [line, a], combine);
  assert.deepEqual(new Set(made), new Set([a, line]));
  assert.deepEqual([e.nodes[a].type, e.nodes[a].fills[0].color, e.nodes[line].strokes.length], ['vector', '#2653F5', 1]);
});

test('flatten: lines drawn alike and without a fill become one vector, a filled open shape still counts as an area', () => {
  const { e, page } = start();
  const ring = draw(e, page, [[0, 0], [100, 0], [100, 100]], {}, true);
  const line = draw(e, page, [[200, 0], [300, 50], [200, 100]]);
  const made = flattenShapes(e, [ring, line], combine);
  assert.equal(made.length, 1);
  const { paths } = e.nodes[made[0]].vector;
  assert.deepEqual([paths.map((p) => p.closed).sort(), bounds(e, made[0])], [[false, true], [0, 0, 300, 100]]);

  const other = start();
  const a = box(other.e, other.page, 0);
  const filled = draw(other.e, other.page, [[50, 0], [200, 0], [200, 100]], { fills: [solid('#FF5626')] });
  const [union, ...more] = flattenShapes(other.e, [a, filled], combine);
  assert.deepEqual([more, bounds(other.e, union)], [[], [0, 0, 200, 100]]);
});

test('flatten: loose lines inside one drawn shape, turned layers and combined groups lose nothing either', () => {
  const { e, page } = start();
  const mixed = draw(e, page, [[0, 0], [100, 0], [100, 100], [0, 100]], { fills: [solid('#FFC928')] }, true);
  setPaths(e, mixed, [...e.nodes[mixed].vector.paths, { closed: false, points: [{ x: 200, y: 20 }, { x: 260, y: 20 }] }]);
  e.patch(mixed, { rotation: 90 });
  const was = bounds(e, mixed);
  const made = flattenShapes(e, [mixed, box(e, page, 400)], combine);
  assert.equal(made.length, 2);
  const line = made.find((id) => e.nodes[id].name !== 'Union');
  const [x, y, w, h] = bounds(e, line);
  assert.ok(w <= 2 && h === 60 && x >= was[0] && y + h === was[1] + was[3], `${[x, y, w, h]} in ${was}`);

  const g = start();
  const straight = draw(g.e, g.page, [[300, 0], [400, 80]]);
  const place = bounds(g.e, straight);
  const group = createBooleanGroup(g.e, [box(g.e, g.page, 0), box(g.e, g.page, 50), straight], 'union');
  flattenBoolean(g.e, group, combine);
  const left = Object.values(g.e.nodes);
  assert.equal(left.length, 2, JSON.stringify(left.map((n) => [n.name, n.fills.length, bounds(g.e, n.id)])));
  assert.deepEqual(bounds(g.e, left.find((n) => !n.fills.length).id), place, 'the line, and the union kept its fill');
});

test('copies count on: Rectangle, Rectangle 2, Rectangle 3', () => {
  assert.equal(copyName('Rectangle', ['Rectangle']), 'Rectangle 2');
  assert.equal(copyName('Rectangle 2', ['Rectangle', 'Rectangle 2']), 'Rectangle 3');
  assert.equal(copyName('Rectangle', ['Rectangle', 'Rectangle 2', 'Rectangle 7']), 'Rectangle 8');
  assert.equal(copyName('Rectangle 4', ['Rectangle 4']), 'Rectangle 5', 'also when the first one is gone');
  assert.equal(copyName('iPhone 14', ['iPhone 14']), 'iPhone 14 copy', 'a number that belongs to the name stays');
  assert.equal(copyName('Card', ['Card']), 'Card copy');
  assert.equal(copyName('Card', ['Card', 'Card copy']), 'Card copy 2');
  assert.equal(copyName('Card copy', ['Card', 'Card copy', 'Card copy 2']), 'Card copy 3');
  assert.equal(copyName('Hero 2', ['Hero', 'Hero 2']), 'Hero 3');
  const { e, page } = start();
  const frame = e.insert(createNode('frame', { parentId: page, order: 'A', name: 'Card' })).id;
  e.insert(createNode('rectangle', { parentId: frame, order: 'A' }));
  const text = e.insert(createNode('text', { parentId: page, order: 'B', text: 'Halo' })).id;
  const [a, b] = [box(e, page, 0), box(e, page, 10)];
  const doc = e.finish();
  const next = new Edit(doc);
  const made = duplicate(next, [frame, text, a, b], { x: 10, y: 10 }).map((id) => next.nodes[id]);
  assert.deepEqual(made.map((n) => n.name), ['Card copy', 'Text', 'Rectangle 2', 'Rectangle 3']);
  assert.equal(next.children(made[0].id)[0].name, 'Rectangle', 'what is inside keeps its name');
});

test('edit points: a basic shape stays one until a point changes, and one undo brings it back', () => {
  for (const [type, more, count] of [['rectangle', {}, 4], ['ellipse', {}, 4], ['polygon', { sides: 5 }, 5], ['ellipse', { arc: { start: 0, sweep: 360, innerRatio: 0.5 } }, 8]]) {
    const { e, page } = start();
    const { id } = e.insert(createNode(type, { parentId: page, order: 'A', x: 40, y: 60, width: 200, height: 100, rotation: 30, ...more }));
    const editor = new Editor(e.finish());
    const actions = new Actions(editor);
    const { doc } = editor.state;
    editor.select([id]);
    actions.toggleEditVector();
    assert.deepEqual([editor.state.editingVector, editor.state.doc === doc, editor.state.canUndo], [id, true, false], 'looking at the points changes nothing');
    const shown = withPoints(editor.state.doc, id);
    assert.equal(shown.vector.paths.reduce((n, p) => n + p.points.length, 0), count);
    actions.nudge?.({ x: 1, y: 0 });
    actions.setVectorPointMode('smooth');
    actions.addVectorPoint();
    const n = editor.state.doc.nodes[id];
    assert.deepEqual([n.type, n.vector.paths.reduce((s, p) => s + p.points.length, 0)], ['vector', count + 1]);
    if (more.arc) assert.equal(n.vector.evenOdd, true, 'the hole stays a hole');
    while (editor.state.canUndo) editor.undo();
    assert.equal(editor.state.doc.nodes[id].type, type);
    actions.addVectorPoint();
    assert.equal(editor.state.doc.nodes[id].type, 'vector');
    editor.undo();
    assert.deepEqual([editor.state.doc.nodes[id].type, editor.state.canUndo], [type, false], 'one step for both');
  }
  const { e, page } = start();
  const text = e.insert(createNode('text', { parentId: page, order: 'A', text: 'x' })).id;
  assert.equal(withPoints(e.finish(), text), null);
});

test('a merge hears that it was undone and done again, also with other steps around it', () => {
  const { e, page } = start();
  const id = box(e, page, 0);
  const editor = new Editor(e.finish());
  const heard = [];
  editor.edit((x) => x.patch(id, { x: 5 }));
  editor.adopt({ ...editor.state.doc, nodes: { ...editor.state.doc.nodes, [id]: { ...editor.state.doc.nodes[id], y: 9 } } }, [], (there) => heard.push(there));
  editor.edit((x) => x.patch(id, { x: 6 }));
  editor.undo();
  assert.deepEqual(heard, []);
  editor.undo();
  assert.deepEqual([heard, editor.state.doc.nodes[id].y], [[false], 0]);
  editor.undo();
  editor.redo();
  assert.deepEqual(heard, [false]);
  editor.redo();
  assert.deepEqual([heard, editor.state.doc.nodes[id].y], [[false, true], 9]);
  editor.undo();
  assert.deepEqual(heard, [false, true, false]);
  assert.ok(!('tell' in editor.state));
});

const color = (c) => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(c); return m ? { color: `#${[1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, '0')).join('').toUpperCase()}`, alpha: m[4] === undefined ? 1 : Number(m[4]) } : null; };
const web = (name, x, y, width, height, css = {}, kids = []) => ({ name, tag: 'div', x, y, width, height, css: { 'background-color': 'rgb(1, 2, 3)', ...css }, kids });
const bring = (root) => { const base = createDocument('t'); const out = addWeb(base, root, { color, images: new Map(), pageId: Object.keys(base.pages)[0], at: { x: 0, y: 0 } }); return (name) => Object.values(out.doc.nodes).find((n) => n.name === name); };

test('import: gaps are whole pixels, and things in a line of text become a row', () => {
  const stack = (gap) => bring(web('page', 0, 0, 300, 400, {}, [0, 1, 2, 3, 4, 5].map((i) => web(`k${i}`, 0, i * (40 + gap), 300, 40))))('page').layout;
  assert.deepEqual([stack(0.27).gap, stack(15.6).gap, stack(16).gap], [0, 16, 16]);
  const flex = bring(web('page', 0, 0, 300, 40, { display: 'flex', 'flex-direction': 'row', 'column-gap': '12.8px' }, [0, 1, 2].map((i) => web(`k${i}`, i * 52.8, 0, 40, 40))))('page').layout;
  assert.deepEqual([flex.direction, flex.gap], ['row', 13]);
  const links = (align, from) => bring(web('nav', 0, 0, 400, 24, { 'text-align': align }, [0, 1, 2].map((i) => web(`k${i}`, from + i * 74, 0, 50, 24))))('nav').layout;
  assert.deepEqual([links('left', 24).direction, links('left', 24).gap, links('left', 24).padding[3]], ['row', 24, 24]);
  assert.deepEqual([links('right', 202).justify, links('right', 202).padding[1]], ['end', 0]);
});

test('Cloudflare Web Analytics may load and report, and nothing else was let in', () => {
  const csp = /Content-Security-Policy: (.+)/.exec(readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'))[1];
  const rule = (name) => new RegExp(`${name} ([^;]+)`).exec(csp)[1].trim().split(' ');
  assert.deepEqual(rule('script-src'), ["'self'", "'wasm-unsafe-eval'", 'https://accounts.google.com/gsi/client', 'https://static.cloudflareinsights.com']);
  assert.ok(rule('connect-src').includes('https://cloudflareinsights.com'));
  assert.ok(!rule('connect-src').some((r) => r === '*' || r === 'https:'));
});

test('pages with a secret in their address keep the analytics script out, and don’t pass the address on', () => {
  const blocks = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').replaceAll('\r', '').split(/\n\s*\n/);
  for (const path of ['/design-share/*', '/invite/*']) {
    const at = blocks.findIndex((b) => b.split('\n').includes(path));
    assert.ok(at > blocks.findIndex((b) => b.startsWith('/*\n')), `${path} comes after the rules for every page`);
    assert.match(blocks[at], /Content-Security-Policy: script-src 'self'/);
    assert.doesNotMatch(blocks[at], /cloudflareinsights|unsafe-inline|\*\./);
    assert.match(blocks[at], /Referrer-Policy: strict-origin$/m);
  }
});

test('what a closing tab sends doesn’t have to wait for the service worker', () => {
  const heard = {};
  const routes = [];
  const caches = { open: async () => ({ add: async () => {} }) };
  new Function('self', 'caches', 'Request', readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'))({ addEventListener: (name, fn) => { heard[name] = fn; }, skipWaiting() {} }, caches, class {});
  heard.install({ waitUntil() {}, addRoutes: (r) => routes.push(r) });
  assert.deepEqual(routes, [{ condition: { requestMethod: 'POST' }, source: 'network' }]);
  heard.install({ waitUntil() {} }); // Browsers that don't know about it do without.
});
