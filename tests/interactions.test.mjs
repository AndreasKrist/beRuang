import test from 'node:test';
import assert from 'node:assert/strict';
import { compactStroke, dragBox, pinchView, worldCoordinate } from '../src/utils/canvasGeometry.ts';
import { WorkspaceEdits } from '../src/store/WorkspaceEdits.ts';

const card = { id: 'a', x: -10, y: 20, width: 320, height: 180 };
const drag = { item: card, startX: 80, startY: 60 };
const note = { id: 'a', spaceId: 's', title: 'initial' };

test('drag converts screen pixels to world coordinates at different zoom levels', () => {
  for (const zoom of [0.1, 0.5, 1, 1.75, 2]) {
    const event = { clientX: 80 + 40 * zoom, clientY: 60 - 20 * zoom };
    assert.deepEqual(dragBox({ ...drag, mode: 'move' }, event, zoom), { ...card, x: 30, y: 0 });
    assert.deepEqual(dragBox({ ...drag, mode: 'resize' }, event, zoom), { ...card, width: 360, height: 160 });
  }
});

test('oversized gestures stay within persisted card limits', () => {
  const event = { clientX: 4000, clientY: -5000 };
  assert.deepEqual(dragBox({ ...drag, mode: 'resize' }, event, 0.1), { ...card, width: 1400, height: 140 });
  assert.deepEqual(dragBox({ ...drag, mode: 'move' }, event, 0.1), { ...card, x: 20000, y: -20000 });
});

test('moving both fingers equally pans without zoom drift', () => {
  const a = { x: 20, y: 40 }, b = { x: 120, y: 40 };
  const c = { x: 40, y: 50 }, d = { x: 140, y: 50 };
  const v = pinchView({ x: 0, y: 0 }, 1, a, c, b);
  const result = pinchView(v.pan, v.zoom, b, d, c);
  assert.ok(Math.abs(result.zoom - 1) < 1e-8);
  assert.ok(Math.abs(result.pan.x - 20) < 1e-8);
  assert.ok(Math.abs(result.pan.y - 10) < 1e-8);
});

test('zoom ceiling keeps the midpoint anchored', () => {
  const view = pinchView({ x: 0, y: 0 }, 1, { x: 0, y: 0 }, { x: -200, y: 0 }, { x: 100, y: 0 });
  assert.equal(view.zoom, 2);
  assert.equal(view.pan.x + 50 * view.zoom, -50);
});

test('long pen strokes retain both ends and fit the storage limits', () => {
  const points = Array.from({ length: 9000 }, (_, i) => [-19999.9, worldCoordinate(-19999.9 + i)]);
  const sampled = compactStroke(points);
  assert.ok(sampled.length <= 2000 && JSON.stringify(sampled).length <= 30000);
  assert.deepEqual(sampled[0], points[0]);
  assert.deepEqual(sampled.at(-1), points.at(-1));
});

test('rapid edits coalesce and a repeated flush sends only once', async () => {
  const edits = new WorkspaceEdits();
  const sent = [];
  for (const title of ['a', 'ab', 'abc']) {
    edits.queue('notes', { ...note, title }, async () => sent.push(title));
  }
  assert.equal(edits.overlay('notes', [note])[0].title, 'abc');
  edits.flush();
  edits.flush();
  await Promise.resolve();
  assert.deepEqual(sent, ['abc']);
  assert.equal(edits.overlay('notes', [note])[0], note);
});

test('late completion never replaces a newer draft', async () => {
  const edits = new WorkspaceEdits();
  const first = Promise.withResolvers();
  edits.queue('notes', note, () => first.promise);
  edits.flush();
  edits.queue('notes', { ...note, title: 'second' }, async () => {});
  first.resolve();
  await first.promise;
  assert.equal(edits.overlay('notes', [note])[0].title, 'second');
  edits.flush();
});

test('deleting a note cancels the pending save without affecting another collection', () => {
  const edits = new WorkspaceEdits();
  const writes = [];
  edits.queue('notes', note, async () => writes.push('note'));
  edits.queue('todos', note, async () => writes.push('task'));
  edits.cancel('notes', note.id);
  edits.flush();
  assert.deepEqual(writes, ['task']);
});

test('deleting a space cancels only its own pending saves', () => {
  const edits = new WorkspaceEdits();
  const writes = [];
  edits.queue('canvasItems', note, async () => writes.push('deleted'));
  edits.queue('notes', { ...note, spaceId: 'other' }, async () => writes.push('other'));
  edits.cancelSpace('s');
  edits.flush();
  assert.deepEqual(writes, ['other']);
});
