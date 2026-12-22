import assert from 'node:assert/strict';
import test from 'node:test';
import { flattenRepeat } from '../src/design/model/commands.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { lassoPick } from '../src/design/model/erase.ts';
import { visualBox } from '../src/design/model/fallback.ts';
import { hitPath } from '../src/design/model/hit.ts';
import { alignPoints, deletePoints, movePoints, widenPoints } from '../src/design/model/points.ts';
import { expandRepeats, repeatSpots } from '../src/design/model/repeat.ts';
import { boundsOfPaths, shapeFrom, splitAt, transformPaths } from '../src/design/model/vector.ts';
import { hasWidths, widest, widthOutline } from '../src/design/model/widths.ts';

const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);
const area = (paths) => Math.abs(paths.reduce((sum, { points: p }) => sum + p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + (a.x * b.y - b.x * a.y) / 2; }, 0), 0));
const vector = (points, closed = false, more = {}) => { const { shape, box } = shapeFrom([{ closed, points }]); return createNode('vector', { parentId: 'x', order: 'V', ...box, vector: shape, fills: [], strokes: [solid('#000000')], strokeWidth: 10, strokeAlign: 'center', ...more }); };

test('width: a plain line has none; one point with a width makes the whole stroke a shape', () => {
  assert.equal(hasWidths(vector([{ x: 0, y: 0 }, { x: 100, y: 0 }])), false);
  const n = vector([{ x: 0, y: 0 }, { x: 50, y: 0, w: 3 }, { x: 100, y: 0 }], false, { strokeCap: 'butt' });
  assert.equal(widest(n), 3);
  const box = boundsOfPaths(widthOutline(n));
  near(box.width, 100); near(box.height, 30);
  // Easing is symmetric, so the average width between 10 and 30 is 20.
  near(area(widthOutline(n)), 2000, 5);
});

test('width: round ends reach past the line, a closed line becomes a ring', () => {
  const round = vector([{ x: 0, y: 0, w: 2 }, { x: 100, y: 0 }]);
  near(boundsOfPaths(widthOutline(round)).x, -10, 0.2);
  const ring = vector([{ x: 0, y: 0, w: 1.2 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], true);
  const out = widthOutline(ring);
  assert.equal(out.length, 2);
  const b = boundsOfPaths(out);
  assert.ok(b.width > 109 && b.width < 113);
  assert.ok(area(out) > 3900 && area(out) < 4400, String(area(out)));
});

test('width: survives moving, scaling and adding a point', () => {
  const path = { closed: false, points: [{ x: 0, y: 0, w: 1 }, { x: 100, y: 0, w: 3 }] };
  assert.deepEqual(transformPaths([path], [2, 0, 0, 2, 5, 5])[0].points.map((p) => p.w), [1, 3]);
  near(splitAt(path, 0, 0.5).points[1].w, 2);
  assert.equal(splitAt({ closed: false, points: [{ x: 0, y: 0 }, { x: 9, y: 0 }] }, 0, 0.5).points[1].w, undefined);
});

test('points: several at once', () => {
  const paths = [{ closed: false, points: [{ x: 0, y: 0 }, { x: 10, y: 5 }, { x: 20, y: 30 }] }, { closed: true, points: [{ x: 0, y: 50 }, { x: 5, y: 60 }] }];
  const list = [{ path: 0, index: 1 }, { path: 1, index: 0 }];
  assert.deepEqual(movePoints(paths, list, { x: 1, y: 1 }).map((p) => p.points[0].x), [0, 1]);
  assert.deepEqual(alignPoints(paths, list, 'right').flatMap((p) => p.points.map((q) => q.x)), [0, 10, 20, 10, 5]);
  assert.equal(alignPoints(paths, [list[0]], 'right'), paths);
  assert.deepEqual(deletePoints(paths, list).map((p) => p.points.length), [2]);
  assert.equal(widenPoints(widenPoints(paths, list, 2), list, 1)[0].points[1].w, undefined);
});

test('repeat: in a row and around a circle', () => {
  const n = createNode('rectangle', { parentId: 'x', order: 'V', x: 10, y: 20, width: 20, height: 20 });
  const row = repeatSpots({ ...n, repeat: { kind: 'linear', count: 3, spacing: 50, angle: 90 } });
  near(row[2].x, 10); near(row[2].y, 120);
  const ring = repeatSpots({ ...n, repeat: { kind: 'radial', count: 4, spacing: 100, angle: 360 } });
  assert.deepEqual(ring.map((s) => Math.round(s.rotation)), [0, 90, 180, 270]);
  near(ring[2].y, 220); near(ring[1].x, 110);
  const arc = repeatSpots({ ...n, repeat: { kind: 'radial', count: 3, spacing: 100, angle: 90, upright: true } });
  assert.deepEqual(arc.map((s) => s.rotation), [0, 0, 0]);
  near(arc[2].x, 110); near(arc[2].y, 120);
});

test('repeat: copies can be clicked, count for the export, and become layers', () => {
  const [doc, ids, page] = start((e, p) => {
    const g = e.insert(createNode('group', { parentId: p, order: 'V' })).id;
    const a = e.insert(createNode('rectangle', { parentId: g, order: 'V', x: 0, y: 0, width: 20, height: 20 })).id;
    e.patch(g, { repeat: { kind: 'linear', count: 3, spacing: 50, angle: 0 } });
    return { g, a };
  });
  assert.deepEqual(hitPath(doc.nodes, page, { x: 110, y: 10 }), [ids.g, ids.a]);
  assert.equal(hitPath(doc.nodes, page, { x: 35, y: 10 }), null);
  near(visualBox(doc.nodes, doc.nodes[ids.g]).width, 120);
  const open = expandRepeats(doc);
  assert.equal(Object.values(open.nodes).filter((n) => n.type === 'rectangle').length, 3);
  assert.ok(open.nodes[ids.g] && !Object.values(open.nodes).some((n) => n.repeat));
  const e = new Edit(doc);
  const made = flattenRepeat(e, ids.g);
  const flat = e.finish();
  const boxes = Object.values(flat.nodes).filter((n) => n.type === 'rectangle');
  assert.equal(boxes.length, 3);
  assert.equal(flat.nodes[made].width, 120);
});

test('lasso: a loop picks what it touches, also inside a screen', () => {
  const [doc, ids, page] = start((e, p) => {
    const frame = e.insert(createNode('frame', { parentId: p, order: 'V', x: 0, y: 0, width: 400, height: 400 })).id;
    const at = (x, y, parentId = frame) => e.insert(createNode('rectangle', { parentId, order: e.topOrder(parentId), x, y, width: 20, height: 20 })).id;
    return { frame, a: at(10, 10), b: at(200, 10), c: at(500, 10, p) };
  });
  const loop = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w / 2, y: y + h }];
  assert.deepEqual(lassoPick(doc.nodes, page, loop(0, 0, 60, 60)), [ids.a]);
  assert.deepEqual(lassoPick(doc.nodes, page, [{ x: -10, y: -10 }, { x: 410, y: -10 }, { x: 410, y: 410 }, { x: -10, y: 410 }]), [ids.frame]);
  assert.deepEqual(lassoPick(doc.nodes, page, [{ x: 0, y: 0 }, { x: 5, y: 5 }]), []);
});
