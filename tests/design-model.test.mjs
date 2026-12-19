import test from 'node:test';
import assert from 'node:assert/strict';
import { orderBetween, ordersBetween } from '../src/design/model/order.ts';
import { childrenOf, createDocument, createNode, Edit, packDocument, parseDocument, topLevel, worldBounds, worldMatrix } from '../src/design/model/document.ts';
import { frameAt, hitPath, marqueePick, pickFrom } from '../src/design/model/hit.ts';
import { snapMove } from '../src/design/model/snap.ts';
import { cutParts } from '../src/design/model/parts.ts';
import { tables } from '../src/design/words.ts';
import * as style from '../src/design/model/styles.ts';
import * as variants from '../src/design/model/variants.ts';
import * as rich from '../src/design/model/richText.ts';
import { cropTo, imageBox } from '../src/design/model/crop.ts';
import { flip, quarterTurn } from '../src/design/model/flip.ts';
import * as vec from '../src/design/model/vector.ts';
import { toSvg } from '../src/design/model/svgExport.ts';
import { toBrief, toCode, toPage } from '../src/design/model/codeExport.ts';
import { writePdf } from '../src/design/model/pdf.ts';
import * as comp from '../src/design/model/components.ts';
import * as cmd from '../src/design/model/commands.ts';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg ?? ''} expected ${b}, got ${a}`);
const sameRect = (a, b) => ['x', 'y', 'width', 'height'].forEach((k) => near(a[k], b[k], k));

function setup() {
  let doc = createDocument('Test');
  const page = Object.keys(doc.pages)[0];
  const run = (fn, measure) => {
    const edit = new Edit(doc, measure);
    const out = fn(edit);
    doc = edit.finish();
    return out;
  };
  const add = (type, props = {}) =>
    run((e) => e.insert(createNode(type, { parentId: page, order: e.topOrder(props.parentId ?? page), ...props })).id);
  return { page, run, add, get doc() { return doc; }, get nodes() { return doc.nodes; } };
}

test('Order keys always leave room between, before and after', () => {
  const keys = [orderBetween(null, null)];
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) {
    const at = random(keys.length + 1);
    keys.splice(at, 0, orderBetween(keys[at - 1] ?? null, keys[at] ?? null));
  }
  assert.deepEqual(keys, [...keys].sort());
  assert.equal(new Set(keys).size, keys.length);
  const many = ordersBetween('V', 'W', 50);
  assert.deepEqual(many, [...many].sort());
  assert.ok(many[0] > 'V' && many.at(-1) < 'W');
  assert.throws(() => orderBetween('b', 'a'));
});

test('Moving into a rotated frame keeps a layer exactly where it was on screen', () => {
  const s = setup();
  const frame = s.add('frame', { x: 200, y: 100, width: 300, height: 200, rotation: 30 });
  const rect = s.add('rectangle', { x: 20, y: 30, width: 80, height: 40, rotation: 15 });
  const before = worldMatrix(s.nodes, rect);
  s.run((e) => cmd.reparent(e, [rect], frame));
  assert.equal(s.nodes[rect].parentId, frame);
  worldMatrix(s.nodes, rect).forEach((v, i) => near(v, before[i]));
  s.run((e) => cmd.moveBy(e, [rect], { x: 10, y: 0 }));
  near(worldMatrix(s.nodes, rect)[4], before[4] + 10);
  near(worldMatrix(s.nodes, rect)[5], before[5]);
});

test('A frame cannot be moved into itself or its own children', () => {
  const s = setup();
  const outer = s.add('frame');
  const inner = s.add('frame', { parentId: outer });
  const before = s.doc;
  s.run((e) => cmd.reparent(e, [outer], inner));
  s.run((e) => cmd.reparent(e, [outer], outer));
  assert.equal(s.doc, before);
});

test('Groups hug their children, scale them, and disappear when empty', () => {
  const s = setup();
  const a = s.add('rectangle', { x: 10, y: 10, width: 50, height: 50 });
  const b = s.add('rectangle', { x: 110, y: 60, width: 50, height: 50 });
  const boxes = [a, b].map((id) => worldBounds(s.nodes, id));
  const group = s.run((e) => cmd.wrap(e, [a, b], 'group'));
  sameRect(worldBounds(s.nodes, group), { x: 10, y: 10, width: 150, height: 100 });
  [a, b].forEach((id, i) => sameRect(worldBounds(s.nodes, id), boxes[i]));
  s.run((e) => cmd.moveBy(e, [a], { x: -40, y: 0 }));
  sameRect(worldBounds(s.nodes, group), { x: -30, y: 10, width: 190, height: 100 });
  sameRect(worldBounds(s.nodes, b), boxes[1]);
  s.run((e) => cmd.setSize(e, group, { width: 380 }));
  sameRect(worldBounds(s.nodes, a), { x: -30, y: 10, width: 100, height: 50 });
  s.run((e) => cmd.removeAll(e, [a, b]));
  assert.equal(Object.keys(s.nodes).length, 0);
});

test('Ungrouping a rotated group leaves the children in place', () => {
  const s = setup();
  const ids = [s.add('rectangle', { x: 0, y: 0 }), s.add('ellipse', { x: 200, y: 50 })];
  const group = s.run((e) => cmd.wrap(e, ids, 'group'));
  s.run((e) => cmd.rotateBy(e, [group], 40, { x: 0, y: 0 }));
  const before = ids.map((id) => worldMatrix(s.nodes, id));
  assert.deepEqual(s.run((e) => cmd.unwrap(e, [group])), ids);
  assert.equal(s.nodes[group], undefined);
  ids.forEach((id, i) => worldMatrix(s.nodes, id).forEach((v, j) => near(v, before[i][j])));
});

test('Constraints decide how children follow a resized frame', () => {
  const s = setup();
  const frame = s.add('frame', { width: 200, height: 100 });
  const kid = (h, v) => s.add('rectangle', { parentId: frame, x: 20, y: 10, width: 60, height: 30, constraints: { h, v } });
  const ids = [kid('left', 'top'), kid('right', 'bottom'), kid('left-right', 'top-bottom'), kid('center', 'center'), kid('scale', 'scale')];
  s.run((e) => cmd.setSize(e, frame, { width: 300, height: 200 }));
  const box = (id) => { const n = s.nodes[id]; return [n.x, n.y, n.width, n.height]; };
  assert.deepEqual(ids.map(box), [[20, 10, 60, 30], [120, 110, 60, 30], [20, 10, 160, 130], [70, 60, 60, 30], [30, 20, 90, 60]]);
});

test('Resizing a rotated layer keeps the opposite corner still', () => {
  const s = setup();
  const id = s.add('rectangle', { x: 50, y: 50, width: 100, height: 60, rotation: 33 });
  const corner = worldMatrix(s.nodes, id).slice(4);
  s.run((e) => cmd.resizeLocal(e, id, { x: 0, y: 0, width: 170, height: 90 }));
  worldMatrix(s.nodes, id).slice(4).forEach((v, i) => near(v, corner[i]));
});

test('Arrange moves one step or all the way, and old versions stay intact for undo', () => {
  const s = setup();
  const [a, b, c] = [s.add('rectangle'), s.add('rectangle'), s.add('rectangle')];
  const order = () => childrenOf(s.nodes, s.page).map((n) => n.id);
  const before = s.doc;
  s.run((e) => cmd.arrange(e, [a], 'forward'));
  assert.deepEqual(order(), [b, a, c]);
  assert.equal(before.nodes[b], s.nodes[b]);
  assert.deepEqual(childrenOf(before.nodes, s.page).map((n) => n.id), [a, b, c]);
  s.run((e) => cmd.arrange(e, [a], 'front'));
  assert.deepEqual(order(), [b, c, a]);
  s.run((e) => cmd.arrange(e, [c, a], 'back'));
  assert.deepEqual(order(), [c, a, b]);
  s.run((e) => cmd.arrange(e, [b], 'backward'));
  assert.deepEqual(order(), [c, b, a]);
});

test('Align and distribute work on page positions', () => {
  const s = setup();
  const ids = [0, 30, 200].map((x) => s.add('rectangle', { x, y: x, width: 20, height: 20 }));
  s.run((e) => cmd.distribute(e, ids, 'x'));
  assert.deepEqual(ids.map((id) => s.nodes[id].x), [0, 100, 200]);
  s.run((e) => cmd.align(e, ids, 'bottom'));
  assert.deepEqual(ids.map((id) => s.nodes[id].y), [200, 200, 200]);
  const frame = s.add('frame', { x: 500, y: 0, width: 200, height: 100 });
  const kid = s.add('rectangle', { parentId: frame, width: 50, height: 50 });
  s.run((e) => { cmd.align(e, [kid], 'center'); cmd.align(e, [kid], 'middle'); });
  assert.deepEqual([s.nodes[kid].x, s.nodes[kid].y], [75, 25]);
});

test('Duplicating copies the whole tree with new ids, right above the original', () => {
  const s = setup();
  const frame = s.add('frame', { x: 10 });
  const kid = s.add('text', { parentId: frame, text: 'Halo' });
  const front = s.add('rectangle');
  const [copy] = s.run((e) => cmd.duplicate(e, [frame, kid], { x: 10, y: 10 }));
  assert.deepEqual(childrenOf(s.nodes, s.page).map((n) => n.id), [frame, copy, front]);
  const [copiedKid] = childrenOf(s.nodes, copy);
  assert.equal(copiedKid.text, 'Halo');
  assert.notEqual(copiedKid.id, kid);
  assert.equal(s.nodes[copy].x, 20);
});

test('Auto-sized text grows away from its aligned side', () => {
  const s = setup();
  const id = s.add('text', { x: 100, width: 50, height: 20, text: 'a', textStyle: { align: 'right' } });
  s.run((e) => e.patch(id, { text: 'abc' }), () => ({ width: 80, height: 24 }));
  assert.deepEqual([s.nodes[id].x, s.nodes[id].width, s.nodes[id].height], [70, 80, 24]);
});

test('Opening a file repairs damage, rejects newer versions, and survives a round trip', () => {
  const s = setup();
  const frame = s.add('frame');
  const kid = s.add('text', { parentId: frame, text: 'x' });
  assert.deepEqual(parseDocument(JSON.parse(JSON.stringify(s.doc))), s.doc);
  s.add('line', { width: 40 });
  s.add('rectangle', { opacity: 0.5, strokes: [{ id: 'a', type: 'solid', color: '#FF0000', opacity: 1, visible: true }], fills: [] });
  const packed = JSON.stringify(packDocument(s.doc));
  assert.deepEqual(parseDocument(JSON.parse(packed)), s.doc);
  assert.ok(packed.length < JSON.stringify(s.doc).length * 0.6);
  const broken = JSON.parse(JSON.stringify(s.doc));
  broken.nodes[kid].x = null;
  broken.nodes.orphan = { ...broken.nodes[kid], parentId: 'gone' };
  broken.nodes.loopA = { ...broken.nodes[frame], parentId: 'loopB' };
  broken.nodes.loopB = { ...broken.nodes[frame], parentId: 'loopA' };
  broken.nodes.weird = { type: 'hologram', parentId: s.page };
  const fixed = parseDocument(broken);
  assert.equal(fixed.nodes.orphan ?? fixed.nodes.loopA ?? fixed.nodes.weird, undefined);
  assert.equal(Object.keys(fixed.nodes).length, 4);
  assert.equal(fixed.nodes[kid].x, 0);
  assert.throws(() => parseDocument({ ...s.doc, schemaVersion: 99 }), /newer-version/);
  assert.throws(() => parseDocument({}), /not-a-design/);
});

test('Selecting a frame and its child acts on the frame only', () => {
  const s = setup();
  const frame = s.add('frame');
  const kid = s.add('rectangle', { parentId: frame });
  const other = s.add('rectangle');
  assert.deepEqual(topLevel(s.nodes, [other, kid, frame]), [frame, other]);
});

test('Deleting a single layer counts as a change', () => {
  const s = setup();
  const id = s.add('rectangle');
  const before = s.doc;
  s.run((e) => cmd.removeAll(e, [id]));
  assert.notEqual(s.doc, before);
  assert.deepEqual(s.nodes, {});
  s.run((e) => e.touch('nothing'));
});

test('Clicks pick what Figma users expect', () => {
  const s = setup();
  const frame = s.add('frame', { width: 400, height: 400 });
  const a = s.add('rectangle', { parentId: frame, x: 10, y: 10, width: 100, height: 100 });
  const b = s.add('ellipse', { parentId: frame, x: 200, y: 10, width: 100, height: 100 });
  const group = s.run((e) => cmd.wrap(e, [a, b], 'group'));
  const at = (x, y) => hitPath(s.nodes, s.page, { x, y });
  assert.deepEqual(at(50, 50), [frame, group, a]);
  assert.deepEqual(at(203, 13), [frame], 'the corner outside a circle is not the circle');
  assert.equal(pickFrom(s.nodes, at(50, 50), []), group);
  assert.equal(pickFrom(s.nodes, at(50, 50), [b]), a, 'a neighbour of the selection is picked directly');
  assert.equal(pickFrom(s.nodes, at(50, 50), [], true), a);
  assert.equal(at(900, 900), null);
  assert.equal(frameAt(s.nodes, s.page, { x: 50, y: 50 }), frame);
  assert.deepEqual(marqueePick(s.nodes, s.page, { x: -5, y: -5, width: 30, height: 30 }), [group]);
  assert.deepEqual(marqueePick(s.nodes, s.page, { x: -5, y: -5, width: 500, height: 500 }), [frame]);
});

test('Snapping finds edges, centers and equal gaps', () => {
  const box = (x, y, width = 100, height = 100) => ({ x, y, width, height });
  const edge = snapMove(box(203, 300), [box(200, 0)], 5);
  assert.deepEqual([edge.dx, edge.guides[0].axis], [-3, 'x']);
  assert.equal(snapMove(box(260, 300), [box(200, 0)], 5).dx, 0);
  const gap = snapMove(box(292, 10), [box(0, 0), box(140, 0)], 5);
  assert.equal(gap.dx, 0);
  const third = snapMove(box(283, 13), [box(0, 0), box(140, 0)], 5);
  assert.equal(third.dx, -3);
  assert.deepEqual(third.gaps.map((g) => g.to - g.from), [40, 40]);
});

test('Long text is cut into parts without breaking characters', () => {
  const text = 'ab😀cd'.repeat(50);
  const parts = cutParts(text, 7);
  assert.equal(parts.join(''), text);
  assert.ok(parts.every((p) => p.length <= 7 && p.isWellFormed()));
});

test('Both languages have every editor text', () => {
  assert.deepEqual(Object.keys(tables.id).sort(), Object.keys(tables.en).sort());
  for (const [key, text] of Object.entries(tables.en)) {
    assert.deepEqual((text.match(/\{\w+\}/g) ?? []).sort(), (tables.id[key].match(/\{\w+\}/g) ?? []).sort(), key);
  }
});

const frameBox = (s, id) => { const n = s.nodes[id]; return [n.x, n.y, n.width, n.height]; };
const layout = (extra = {}) => ({ direction: 'row', gap: 10, padding: [5, 6, 7, 8], justify: 'start', align: 'start', wrap: false, ...extra });

test('Auto layout hugs, spaces and aligns like flexbox', () => {
  const s = setup();
  const f = s.add('frame', { width: 500, height: 500, layout: layout({ align: 'center' }), sizeX: 'hug', sizeY: 'hug' });
  const [a, b] = [20, 40].map((h) => s.add('rectangle', { parentId: f, width: 50, height: h }));
  assert.deepEqual(frameBox(s, f), [0, 0, 8 + 50 + 10 + 50 + 6, 5 + 40 + 7]);
  assert.deepEqual([frameBox(s, a), frameBox(s, b)], [[8, 15, 50, 20], [68, 5, 50, 40]]);
  s.run((e) => e.patch(a, { visible: false }));
  assert.deepEqual(frameBox(s, b), [8, 5, 50, 40]);
  s.run((e) => { e.patch(a, { visible: true }); cmd.setSize(e, f, { width: 214 }); });
  assert.equal(s.nodes[f].sizeX, undefined, 'a size set by hand is fixed');
  s.run((e) => e.patch(f, { layout: layout({ justify: 'end' }) }));
  assert.equal(s.nodes[b].x, 214 - 6 - 50);
  s.run((e) => e.patch(f, { layout: layout({ justify: 'between' }) }));
  assert.deepEqual([s.nodes[a].x, s.nodes[b].x], [8, 158]);
});

test('Fill shares what is left, across nested layouts, and text wraps to its new width', () => {
  const s = setup();
  // Ten units per letter, ten high per line.
  const measure = (n) => (n.textResize === 'auto-width'
    ? { width: n.text.length * 10, height: 10 } : { width: n.width, height: Math.ceil((n.text.length * 10) / n.width) * 10 });
  const run = (fn) => s.run(fn, measure);
  const outer = s.add('frame', { width: 300, height: 100, layout: layout({ padding: [0, 0, 0, 0], gap: 0 }), sizeY: 'hug' });
  s.add('rectangle', { parentId: outer, width: 100, height: 20 });
  const inner = s.add('frame', { parentId: outer, layout: layout({ direction: 'column', padding: [0, 0, 0, 0], gap: 0 }), sizeX: 'fill', sizeY: 'hug' });
  const text = run((e) => e.insert(createNode('text', { parentId: inner, order: 'V', text: 'x'.repeat(50), textResize: 'auto-height', sizeX: 'fill' })).id);
  assert.deepEqual(frameBox(s, inner), [100, 0, 200, 30]);
  assert.deepEqual(frameBox(s, text), [0, 0, 200, 30]);
  assert.equal(s.nodes[outer].height, 30);
  run((e) => cmd.setSize(e, outer, { width: 200 }));
  assert.deepEqual([frameBox(s, text), s.nodes[outer].height], [[0, 0, 100, 50], 50]);
});

test('Wrapping rows start a new line when full', () => {
  const s = setup();
  const f = s.add('frame', { width: 130, height: 10, layout: layout({ wrap: true, padding: [0, 0, 0, 0] }), sizeY: 'hug' });
  const ids = [30, 20, 25].map((h) => s.add('rectangle', { parentId: f, width: 60, height: h }));
  assert.deepEqual(ids.map((id) => frameBox(s, id).slice(0, 2)), [[0, 0], [70, 0], [0, 40]]);
  assert.equal(s.nodes[f].height, 65);
});

test('Absolute layers and layers that leave are no longer laid out', () => {
  const s = setup();
  const f = s.add('frame', { layout: layout(), sizeX: 'hug', sizeY: 'hug' });
  const a = s.add('rectangle', { parentId: f, width: 50, height: 50 });
  const b = s.add('rectangle', { parentId: f, width: 50, height: 50, sizeY: 'fill' });
  s.run((e) => { e.patch(a, { absolute: true, x: 33, y: 44 }); });
  assert.deepEqual([frameBox(s, a), s.nodes[f].width], [[33, 44, 50, 50], 64]);
  s.run((e) => cmd.reparent(e, [b], s.page));
  assert.equal(s.nodes[b].sizeY, undefined);
});

test('Adding auto layout keeps the look, and removing it changes nothing', () => {
  const s = setup();
  const ids = [200, 100, 0].map((y) => s.add('rectangle', { x: 20, y, width: 80, height: 60 }));
  const before = ids.map((id) => worldBounds(s.nodes, id));
  const [f] = s.run((e) => cmd.addLayout(e, ids));
  assert.deepEqual([s.nodes[f].layout.direction, s.nodes[f].layout.gap], ['column', 40]);
  ids.forEach((id, i) => sameRect(worldBounds(s.nodes, id), before[i]));
  assert.deepEqual(childrenOf(s.nodes, f).map((n) => n.id), [...ids].reverse());
  assert.equal(cmd.dropBefore(s.nodes, f, { x: 0, y: 90 }, new Set()), ids[1]);
  assert.equal(cmd.dropBefore(s.nodes, f, { x: 0, y: 900 }, new Set()), null);
  s.run((e) => cmd.removeLayout(e, [f]));
  ids.forEach((id, i) => sameRect(worldBounds(s.nodes, id), before[i]));
});

function withButton() {
  const s = setup();
  const main = s.add('frame', { name: 'Button', width: 120, height: 40, component: true });
  const label = s.add('text', { parentId: main, text: 'Go', x: 10, y: 10, width: 100, textResize: 'fixed', constraints: { h: 'left-right', v: 'top' } });
  const instance = s.run((e) => comp.addInstance(e, main, s.page, 300, 0));
  return { s, main, label, instance, copyOf: (id, inside = instance) => Object.values(s.nodes).find((n) => n.source === id && comp.instanceRoot(s.nodes, n.id) === inside) };
}

test('Instances follow their component but keep changes made by hand', () => {
  const { s, main, label, instance, copyOf } = withButton();
  assert.equal(copyOf(label).text, 'Go');
  s.run((e) => e.patch(copyOf(label).id, { text: 'Buy' }));
  const blue = [{ id: 'b', type: 'solid', color: '#0000FF', opacity: 1, visible: true }];
  s.run((e) => { e.patch(main, { fills: blue }); e.patch(label, { text: 'Start', opacity: 0.5 }); });
  assert.deepEqual([s.nodes[instance].fills, copyOf(label).text, copyOf(label).opacity], [blue, 'Buy', 0.5]);
  assert.deepEqual([s.nodes[instance].x, s.nodes[instance].name], [300, 'Button']);
  s.run((e) => comp.resetOverrides(e, [instance]));
  assert.equal(copyOf(label).text, 'Start');
});

test('Sizing an instance applies constraints, and its layers stay in place', () => {
  const { s, main, label, instance, copyOf } = withButton();
  s.run((e) => cmd.setSize(e, instance, { width: 220 }));
  assert.deepEqual([s.nodes[instance].width, copyOf(label).width], [220, 200]);
  s.run((e) => cmd.moveBy(e, [copyOf(label).id], { x: 50, y: 50 }));
  assert.deepEqual([copyOf(label).x, copyOf(label).y], [10, 10]);
  s.run((e) => cmd.setSize(e, main, { height: 60 }));
  assert.deepEqual([s.nodes[instance].width, s.nodes[instance].height], [220, 60]);
  s.run((e) => cmd.removeAll(e, [copyOf(label).id]));
  assert.equal(copyOf(label).visible, false);
  const loose = s.add('rectangle');
  s.run((e) => cmd.reparent(e, [loose], instance));
  assert.equal(s.nodes[loose].parentId, s.page);
});

test('Adding, removing and reordering layers in a component reaches its instances', () => {
  const { s, main, label, instance, copyOf } = withButton();
  const icon = s.add('ellipse', { parentId: main });
  assert.ok(copyOf(icon));
  s.run((e) => cmd.arrange(e, [icon], 'back'));
  assert.deepEqual(childrenOf(s.nodes, instance).map((n) => n.source), [icon, label]);
  s.run((e) => cmd.removeAll(e, [icon]));
  assert.equal(childrenOf(s.nodes, instance).length, 1);
  s.run((e) => cmd.removeAll(e, [main]));
  assert.equal(childrenOf(s.nodes, instance).length, 1, 'instances survive their component');
});

test('Copying a component makes an instance, copying an instance keeps its changes', () => {
  const { s, main, label, instance, copyOf } = withButton();
  const [copy] = s.run((e) => cmd.duplicate(e, [main], { x: 0, y: 100 }));
  assert.deepEqual([s.nodes[copy].instanceOf, s.nodes[copy].component], [main, undefined]);
  s.run((e) => e.patch(copyOf(label).id, { text: 'Buy' }));
  const [again] = s.run((e) => cmd.duplicate(e, [instance], { x: 0, y: 100 }));
  s.run((e) => e.patch(label, { text: 'New' }));
  assert.deepEqual([copyOf(label, copy).text, copyOf(label, again).text], ['New', 'Buy']);
  s.run((e) => comp.detach(e, [copy]));
  s.run((e) => e.patch(label, { text: 'Later' }));
  assert.equal(childrenOf(s.nodes, copy)[0].text, 'New');
  // In a file without the component, a pasted instance is just layers.
  const other = setup();
  const [pasted] = other.run((e) => cmd.pasteNodes(e, cmd.copyNodes(s.nodes, {}, [again]), other.page, { x: 0, y: 0 }));
  assert.equal(other.nodes[pasted].instanceOf, undefined);
  assert.equal(childrenOf(other.nodes, pasted)[0].source, undefined);
});

test('Components inside components update all the way up, and can never contain themselves', () => {
  const { s, main, label } = withButton();
  const card = s.add('frame', { name: 'Card', width: 300, height: 200, component: true });
  const inner = s.run((e) => comp.addInstance(e, main, card, 20, 20));
  const use = s.run((e) => comp.addInstance(e, card, s.page, 0, 500));
  s.run((e) => e.patch(label, { text: 'Deep' }));
  const texts = () => Object.values(s.nodes).filter((n) => n.type === 'text').map((n) => n.text);
  assert.deepEqual(texts(), ['Deep', 'Deep', 'Deep', 'Deep']);
  const innerLabel = childrenOf(s.nodes, inner)[0].id;
  s.run((e) => e.patch(innerLabel, { text: 'Card only' }));
  const useLabel = () => childrenOf(s.nodes, childrenOf(s.nodes, use)[0].id)[0];
  assert.equal(useLabel().text, 'Card only');
  s.run((e) => comp.detach(e, [use]));
  const nested = childrenOf(s.nodes, use)[0];
  assert.equal(nested.instanceOf, main);
  assert.equal(useLabel().source, label);
  s.run((e) => e.patch(label, { opacity: 0.3 }));
  assert.equal(useLabel().opacity, 0.3);
  const loop = s.run((e) => comp.addInstance(e, card, main, 0, 0));
  assert.equal(s.nodes[loop]?.instanceOf, undefined);
  assert.ok(Object.keys(s.nodes).length < 60);
});

test('An instance with auto layout hugs its own text', () => {
  const s = setup();
  const measure = (n) => ({ width: n.text.length * 10, height: 10 });
  const run = (fn) => s.run(fn, measure);
  const main = s.add('frame', { component: true, layout: layout({ padding: [0, 5, 0, 5] }), sizeX: 'hug', sizeY: 'hug' });
  const label = run((e) => e.insert(createNode('text', { parentId: main, order: 'V', text: 'ab' })).id);
  const instance = run((e) => comp.addInstance(e, main, s.page, 0, 100));
  run((e) => e.patch(childrenOf(s.nodes, instance)[0].id, { text: 'abcdef' }));
  assert.deepEqual([s.nodes[main].width, s.nodes[instance].width], [30, 70]);
  run((e) => e.patch(main, { layout: layout({ padding: [0, 10, 0, 10] }) }));
  assert.deepEqual([s.nodes[main].width, s.nodes[instance].width], [40, 80]);
  assert.deepEqual(parseDocument(JSON.parse(JSON.stringify(packDocument(s.doc)))), JSON.parse(JSON.stringify(s.doc)));
});

test('Making a component from loose layers', () => {
  const s = setup();
  const ids = [s.add('rectangle', { x: 10 }), s.add('ellipse', { x: 200 })];
  const group = s.run((e) => cmd.wrap(e, ids, 'group'));
  const [c] = s.run((e) => cmd.createComponents(e, [group]));
  assert.deepEqual([s.nodes[c].component, s.nodes[c].type, s.nodes[group]], [true, 'frame', undefined]);
  assert.deepEqual(childrenOf(s.nodes, c).map((n) => n.id), ids);
});

const linked = (id, color = '#000000') => [{ id: 'p', type: 'solid', color, opacity: 1, visible: true, style: id }];

test('Named colors reach every layer, per mode, and leave the color behind when removed', () => {
  const s = setup();
  const brand = s.run((e) => style.addColor(e, 'Brand', '#112233'));
  const dark = s.run((e) => style.addMode(e, 'Dark'));
  s.run((e) => style.patchColor(e, brand, { mode: dark, value: '#FFFFFF' }));
  const frame = s.add('frame', { mode: dark });
  const inside = s.add('rectangle', { parentId: frame, fills: linked(brand) });
  const outside = s.add('rectangle', { fills: linked(brand) });
  const color = (id) => s.nodes[id].fills[0].color;
  assert.deepEqual([color(inside), color(outside)], ['#FFFFFF', '#112233']);
  s.run((e) => cmd.reparent(e, [inside], s.page));
  assert.equal(color(inside), '#112233');
  s.run((e) => style.patchColor(e, brand, { mode: 'base', value: '#445566' }));
  assert.deepEqual([color(inside), color(outside)], ['#445566', '#445566']);
  s.run((e) => cmd.reparent(e, [inside], frame));
  s.run((e) => e.patch(frame, { mode: undefined }));
  assert.equal(color(inside), '#445566');
  s.run((e) => style.removeMode(e, 'base'));
  assert.equal(color(inside), '#FFFFFF', 'the next mode takes over');
  s.run((e) => style.removeColor(e, brand));
  assert.deepEqual([color(inside), s.nodes[inside].fills[0].style], ['#FFFFFF', undefined]);
  assert.deepEqual(parseDocument(JSON.parse(JSON.stringify(packDocument(s.doc)))), JSON.parse(JSON.stringify(s.doc)));
});

test('Instances show named colors in their own mode without counting it as a change', () => {
  const s = setup();
  const brand = s.run((e) => style.addColor(e, 'Brand', '#111111'));
  const dark = s.run((e) => style.addMode(e, 'Dark'));
  s.run((e) => style.patchColor(e, brand, { mode: dark, value: '#EEEEEE' }));
  const main = s.add('frame', { component: true, fills: linked(brand) });
  const night = s.add('frame', { mode: dark });
  const instance = s.run((e) => comp.addInstance(e, main, night, 0, 0));
  s.run((e) => e.patch(main, { opacity: 0.9 }));
  assert.deepEqual([s.nodes[instance].fills[0].color, s.nodes[instance].opacity, s.nodes[instance].overrides], ['#EEEEEE', 0.9, undefined]);
  assert.equal(s.nodes[main].fills[0].color, '#111111');
});

test('Text styles update their layers and their size', () => {
  const s = setup();
  const measure = (n) => ({ width: n.text.length * n.textStyle.fontSize, height: n.textStyle.fontSize });
  const run = (fn) => s.run(fn, measure);
  const id = run((e) => e.insert(createNode('text', { parentId: s.page, order: 'V', text: 'ab', textStyle: { fontSize: 10, align: 'right' } })).id);
  const title = run((e) => style.addTextStyle(e, 'Title', { ...style.lookOf(e.nodes[id]), fontSize: 30 }));
  run((e) => e.patch(id, { textStyleId: title }));
  assert.deepEqual([s.nodes[id].width, s.nodes[id].textStyle.fontSize, s.nodes[id].textStyle.align], [60, 30, 'right']);
  run((e) => style.patchTextStyle(e, title, { look: { ...s.doc.styles.texts[title].look, fontSize: 50 } }));
  assert.equal(s.nodes[id].width, 100);
  run((e) => style.removeTextStyle(e, title));
  assert.deepEqual([s.nodes[id].textStyleId, s.nodes[id].width], [undefined, 100]);
});

test('Switching variants keeps changes on layers with the same name', () => {
  const { s, main, label, instance, copyOf } = withButton();
  const big = s.run((e) => variants.addVariant(e, main, 'Size'));
  const set = variants.setOf(s.nodes, main);
  assert.ok(set && s.nodes[big].component && s.nodes[set].variantSet);
  s.run((e) => { variants.setVariantValue(e, main, 'Size', 'Small'); variants.setVariantValue(e, big, 'Size', 'Large'); });
  assert.deepEqual(variants.propertiesOf(s.nodes, set), [{ name: 'Size', values: ['Small', 'Large'] }]);
  const bigLabel = childrenOf(s.nodes, big)[0].id;
  s.run((e) => { cmd.setSize(e, big, { width: 240 }); e.patch(bigLabel, { opacity: 0.7 }); });
  assert.equal(s.nodes[main].width, 120, 'versions are independent');
  s.run((e) => e.patch(copyOf(label).id, { text: 'Buy' }));
  s.run((e) => variants.swapInstance(e, instance, variants.findVariant(s.nodes, main, 'Size', 'Large')));
  const now = childrenOf(s.nodes, instance);
  assert.deepEqual([s.nodes[instance].width, now.length, now[0].text, now[0].opacity, now[0].source], [240, 1, 'Buy', 0.7, bigLabel]);
  s.run((e) => variants.addProperty(e, set, 'State', 'Default'));
  s.run((e) => variants.renameProperty(e, set, 'State', 'Mood'));
  assert.deepEqual(s.nodes[big].variant, { Size: 'Large', Mood: 'Default' });
  s.run((e) => variants.removeProperty(e, set, 'Mood'));
  s.run((e) => variants.removeProperty(e, set, 'Size'));
  assert.deepEqual(s.nodes[big].variant, { Size: 'Large' }, 'the last property stays');
});

test('Minimum and maximum sizes are respected when sharing room', () => {
  const s = setup();
  const f = s.add('frame', { width: 300, height: 50, layout: layout({ padding: [0, 0, 0, 0], gap: 0 }) });
  const a = s.add('rectangle', { parentId: f, sizeX: 'fill', maxWidth: 50 });
  const b = s.add('rectangle', { parentId: f, sizeX: 'fill' });
  const c = s.add('rectangle', { parentId: f, sizeX: 'fill', minWidth: 180 });
  assert.deepEqual([a, b, c].map((id) => s.nodes[id].width), [50, 70, 180]);
  s.run((e) => { e.patch(f, { sizeX: 'hug', minWidth: 400 }); for (const id of [a, b, c]) e.patch(id, { sizeX: undefined, minWidth: undefined }); });
  assert.equal(s.nodes[f].width, 400);
});

test('SVG path text survives a round trip, with every command', () => {
  const back = (d) => vec.toPathText(vec.fromPathText(d));
  assert.equal(back('M0 0L10 0L10 10Z'), 'M0 0L10 0L10 10Z');
  assert.equal(back('m1 1h9v9h-9z'), 'M1 1L10 1L10 10L1 10Z');
  assert.equal(back('M0,0 10,0 10,10 0,0Z'), 'M0 0L10 0L10 10Z', 'a repeated start is not a point');
  assert.equal(back('M0 0C0 5 5 10 10 10S20 15 20 20'), 'M0 0C0 5 5 10 10 10C15 10 20 15 20 20');
  assert.equal(back('M0 0Q15 0 15 15t0 15'), 'M0 0C10 0 15 5 15 15C15 25 10 30 0 30'.replace('C15 25 10 30 0 30', 'C15 25 15 30 15 30'));
  assert.equal(vec.fromPathText('M0 0L5 5 M9 9 L1 nope').length, 1);
  const [circle] = vec.fromPathText('M0 5a5 5 0 1010 0a5 5 0 10-10 0z');
  const b = vec.boundsOfPaths([circle]);
  sameRect(b, { x: 0, y: 0, width: 10, height: 10 });
});

test('A drawn shape keeps its place when points move, also when rotated', () => {
  const s = setup();
  const { shape } = vec.shapeFrom([{ closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }] }]);
  const id = s.add('vector', { x: 10, y: 20, width: 200, height: 50, vector: shape, rotation: 30 });
  const at = (i) => { const p = vec.localPaths(s.nodes[id])[0].points[i]; const m = worldMatrix(s.nodes, id); return [m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]]; };
  const before = [at(0), at(1)];
  const paths = structuredClone(vec.localPaths(s.nodes[id]));
  paths[0].points[2] = { x: 260, y: 90 };
  s.run((e) => cmd.setPaths(e, id, paths));
  [at(0), at(1)].forEach((p, i) => p.forEach((v, j) => near(v, before[i][j])));
  assert.deepEqual([s.nodes[id].width, s.nodes[id].height], [260, 90]);
  assert.deepEqual(hitPath(s.nodes, s.page, { x: at(1)[0] - 20, y: at(1)[1] + 5 }), [id]);
});

test('Adding a point on a curve does not change its shape', () => {
  const path = { closed: false, points: [{ x: 0, y: 0, out: { x: 0, y: 40 } }, { x: 100, y: 0, in: { x: 0, y: 40 } }] };
  const split = vec.splitAt(path, 0, 0.3);
  assert.equal(split.points.length, 3);
  const a = vec.boundsOfPaths([path]);
  const b = vec.boundsOfPaths([split]);
  sameRect(a, b);
  const near0 = vec.nearestOn([split], vec.pointOn(vec.segmentsOf(path)[0], 0.65));
  assert.ok(near0.distance < 1);
  const smooth = vec.toggleSmooth({ closed: true, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }, 1);
  assert.ok(smooth.points[1].in && smooth.points[1].out);
  assert.equal(vec.toggleSmooth(smooth, 1).points[1].in, undefined);
});

test('Shapes turn into points, combine, and mask what is above them', () => {
  const s = setup();
  const a = s.add('ellipse', { x: 0, y: 0, width: 100, height: 60 });
  s.run((e) => cmd.toVector(e, a));
  assert.equal(s.nodes[a].type, 'vector');
  sameRect(worldBounds(s.nodes, a), { x: 0, y: 0, width: 100, height: 60 });
  const b = s.add('rectangle', { x: 50, y: 0, width: 100, height: 60 });
  const fake = (shapes) => ({ paths: shapes.flatMap((x) => x.paths), evenOdd: false });
  const made = s.run((e) => cmd.combineShapes(e, [a, b], 'union', fake));
  assert.deepEqual([Object.keys(s.nodes), s.nodes[made].name], [[made], 'Union']);
  sameRect(worldBounds(s.nodes, made), { x: 0, y: 0, width: 150, height: 60 });
  const photo = s.add('rectangle', { x: 0, y: 0, width: 300, height: 300 });
  s.run((e) => cmd.maskWith(e, [made, photo]));
  assert.ok(s.nodes[made].mask);
  assert.ok(hitPath(s.nodes, s.page, { x: 120, y: 30 }).includes(photo));
  assert.equal(hitPath(s.nodes, s.page, { x: 250, y: 250 }), null, 'hidden by the mask');
});

test('SVG export writes plain, safe markup', () => {
  const s = setup();
  const f = s.add('frame', { x: 50, y: 50, width: 200, height: 100 });
  s.add('text', { parentId: f, text: '<b>&', x: 10 });
  s.add('rectangle', { parentId: f, width: 40, height: 40, radius: [4, 4, 4, 4], rotation: 10, strokes: [{ id: 's', type: 'solid', color: '#FF0000', opacity: 1, visible: true }], strokeAlign: 'outside' });
  s.add('ellipse', { parentId: f, fills: [{ id: 'g', type: 'linear', angle: 90, opacity: 1, visible: true, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#FFFFFF80' }] }] });
  const svg = toSvg(s.doc, f, { x: 50, y: 50, width: 200, height: 100 }, { lines: (n) => [{ text: n.text, start: 0, x: 0, baseline: 20 }], image: () => null, imageBox: () => null });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="200" height="100" viewBox="0 0 200 100">/);
  assert.match(svg, /&lt;b&gt;&amp;/);
  assert.match(svg, /<linearGradient[^>]+x1="0" y1="50" x2="100" y2="50"/);
  assert.match(svg, /rx="4"/);
  assert.doesNotMatch(svg, /NaN|undefined/);
});

test('PDF export points at the right places in the file', () => {
  const page = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), pixelWidth: 2, pixelHeight: 2, width: 100, height: 50 };
  const bytes = writePdf([page, page]);
  const text = Buffer.from(bytes).toString('latin1');
  const start = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => assert.ok(text.startsWith(`${i + 1} 0 obj`, o)));
  assert.match(text, /\/Count 2/);
});

test('Code export turns auto layout into flexbox and named colors into variables', () => {
  const s = setup();
  const brand = s.run((e) => style.addColor(e, 'Brand Blue', '#2653F5'));
  const dark = s.run((e) => style.addMode(e, 'Dark'));
  s.run((e) => style.patchColor(e, brand, { mode: dark, value: '#688AFF' }));
  const f = s.add('frame', { name: 'Card', width: 300, height: 80, layout: layout({ justify: 'between', align: 'center' }), sizeY: 'hug', fills: linked(brand) });
  s.add('text', { parentId: f, name: 'Card', text: '<Halo>', sizeX: 'fill' });
  s.add('rectangle', { parentId: f, name: 'Foto', absolute: true, x: 5, width: 20, constraints: { h: 'right', v: 'top' } });
  s.add('polygon', { parentId: f, name: 'Foto' });
  const help = { lines: () => [], image: () => null, imageBox: () => null };
  const code = toCode(s.doc, f, help);
  assert.match(code.css, /:root \{\n  --brand-blue: #2653f5;/);
  assert.match(code.css, /\[data-mode="dark"\] \{\n  --brand-blue: #688aff;/);
  assert.match(code.css, /\.card \{[^}]*width: 300px;[^}]*background: var\(--brand-blue\);[^}]*display: flex;[^}]*gap: 10px;[^}]*padding: 5px 6px 7px 8px;[^}]*justify-content: space-between;[^}]*align-items: center;/);
  assert.doesNotMatch(/\.card \{[^}]*/.exec(code.css)[0], /height/, 'a hugging side has no size');
  assert.match(code.css, /\.card-2 \{[^}]*flex: 1 1 0;/);
  assert.match(code.css, /\.foto \{[^}]*position: absolute;[^}]*right: 275px;/);
  assert.match(code.html, /<p class="card-2">&lt;Halo&gt;<\/p>/);
  assert.match(code.html, /class="foto-2"><svg/);
  assert.equal(toCode(s.doc, f, help).css, code.css, 'the same design gives the same code');
  assert.match(toBrief(s.doc, f, code), /\| Brand Blue \| #2653F5 \| #688AFF \|/);
  assert.match(toPage(s.doc, f, code), /family=Inter:wght@400&amp;display=swap/);
});

test('Looks on words are stored once, merged, and dropped when they match the layer', () => {
  const s = setup();
  const id = s.add('text', { text: 'satu dua tiga', textStyle: { fontWeight: 400 } });
  const set = (a, b, look) => s.run((e) => e.patch(id, { runs: rich.styleRange(e.nodes[id], a, b, look) }));
  set(5, 8, { fontWeight: 700 });
  assert.deepEqual(s.nodes[id].runs, [{ start: 5, end: 8, look: { fontWeight: 700 } }]);
  set(0, 5, { fontWeight: 700 });
  assert.deepEqual(s.nodes[id].runs, [{ start: 0, end: 8, look: { fontWeight: 700 } }]);
  set(2, 4, { color: '#FF0000' });
  assert.deepEqual(rich.piecesOf(s.nodes[id]).map((p) => [p.start, p.end]), [[0, 2], [2, 4], [4, 8], [8, 13]]);
  set(0, 13, { fontWeight: 400 });
  assert.deepEqual(s.nodes[id].runs, [{ start: 2, end: 4, look: { color: '#FF0000' } }]);
  assert.equal(rich.withoutKeys(s.nodes[id], ['color']), undefined);
});

test('Looks stay on their words while typing', () => {
  const bold = (start, end) => [{ start, end, look: { fontWeight: 700 } }];
  const move = (a, b, r, caret) => rich.moveRuns(a, b, r, caret);
  assert.deepEqual(move('ab cd', 'ab Xcd', bold(3, 5), 4), bold(4, 6), 'typing before a word');
  assert.deepEqual(move('ab cd', 'ab cdX', bold(3, 5), 6), bold(3, 6), 'typing on at its end');
  assert.deepEqual(move('ab cd', 'ab cXd', bold(3, 5), 5), bold(3, 6));
  assert.deepEqual(move('ab', 'Xab', bold(0, 2), 1), bold(0, 3), 'at the very start');
  assert.deepEqual(move('ab cd ef', 'ab ef', bold(3, 5), 3), undefined, 'deleting the word');
  assert.deepEqual(move('ab cd ef', 'ab X ef', bold(3, 5), 4), bold(3, 4), 'typing over the word');
  assert.deepEqual(move('aaa', 'aaaa', bold(0, 1), 1), bold(0, 2), 'the caret tells doubled letters apart');
  assert.deepEqual(move('aaa', 'aaaa', bold(0, 1), 4), bold(0, 1));
});

test('Cropping settings and picture position are two ways to say the same', () => {
  const p = { type: 'image', fit: 'fill', zoom: 1.8, panX: -0.4, panY: 0.7 };
  const box = imageBox(p, 400, 300, 200, 200);
  const back = cropTo(box, 400, 300, 200, 200);
  near(back.zoom, 1.8); near(back.panX, -0.4); near(back.panY, 0.7);
  const small = cropTo({ x: 50, y: 50, width: 20, height: 15 }, 400, 300, 200, 200);
  assert.deepEqual([small.zoom, small.panX], [1, -1].map((v, i) => (i ? small.panX : v)), 'never smaller than the frame');
});

test('Flipping twice gives back the same picture, also when turned and nested', () => {
  const s = setup();
  const f = s.add('frame', { x: 100, y: 50, width: 300, height: 200, rotation: 20 });
  const a = s.add('rectangle', { parentId: f, x: 10, y: 20, width: 80, height: 40, rotation: 30, radius: [1, 2, 3, 4], constraints: { h: 'right', v: 'top' } });
  s.add('line', { parentId: f, x: 100, y: 100, width: 90, rotation: 15, arrowEnd: true });
  const corner = (id) => { const n = s.nodes[id]; const m = worldMatrix(s.nodes, id); return [[0, 0], [n.width, 0], [0, n.height]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]); };
  const before = worldBounds(s.nodes, f);
  const [p] = corner(a);
  for (const axis of ['x', 'y']) {
    const doc = JSON.stringify(Object.values(s.nodes).map((n) => [n.x, n.y, n.rotation, n.radius, n.constraints, !!n.arrowEnd].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))));
    s.run((e) => flip(e, [f], axis));
    sameRect(worldBounds(s.nodes, f), before);
    if (axis === 'x') {
      const mirrored = 2 * (before.x + before.width / 2) - p[0];
      assert.ok(corner(a).some(([x, y]) => Math.abs(x - mirrored) < 0.05 && Math.abs(y - p[1]) < 0.05), 'the corner is where a mirror shows it');
      assert.deepEqual([s.nodes[a].radius, s.nodes[a].constraints.h], [[2, 1, 4, 3], 'left']);
    }
    s.run((e) => flip(e, [f], axis));
    assert.equal(JSON.stringify(Object.values(s.nodes).map((n) => [n.x, n.y, n.rotation, n.radius, n.constraints, !!n.arrowEnd].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)))), doc);
  }
  const t = s.add('polygon', { x: 0, y: 0, width: 100, height: 100 });
  s.run((e) => flip(e, [t], 'y'));
  assert.equal(hitPath(s.nodes, s.page, { x: 10, y: 10 })?.[0], t, 'the triangle now points down');
  const r = s.add('rectangle', { x: 600, y: 0, width: 100, height: 40 });
  s.run((e) => quarterTurn(e, [r]));
  sameRect(worldBounds(s.nodes, r), { x: 630, y: -30, width: 40, height: 100 });
});

test('Locked proportions follow a typed size', () => {
  const s = setup();
  const id = s.add('rectangle', { width: 200, height: 100, lockRatio: true });
  s.run((e) => cmd.setSize(e, id, { width: 300 }));
  assert.equal(s.nodes[id].height, 150);
  s.run((e) => cmd.setSize(e, id, { height: 50 }));
  assert.equal(s.nodes[id].width, 100);
});

test('Several looks in one text survive SVG and code export', () => {
  const s = setup();
  const id = s.add('text', { text: 'ab cd', runs: [{ start: 3, end: 5, look: { fontWeight: 700, color: '#FF0000' } }] });
  const help = { lines: () => [{ text: 'ab cd', start: 0, x: 0, baseline: 20 }], image: () => null, imageBox: () => null };
  assert.match(toSvg(s.doc, id, { x: 0, y: 0, width: 100, height: 30 }, help), /<tspan x="0" y="20">ab <\/tspan><tspan font-weight="700" fill="#FF0000">cd<\/tspan>/);
  const code = toCode(s.doc, id, help);
  assert.match(code.html, /ab <span class="[a-z-]+">cd<\/span>/);
  assert.match(code.css, /font-weight: 700;\n  color: #ff0000;/);
  assert.deepEqual(code.fonts, ['Inter: 400, 700']);
});
