import assert from 'node:assert/strict';
import test from 'node:test';
import { isAdvanced, NO_ADJUST, tidyAdjust } from '../src/design/model/adjust.ts';
import { autoLevels, curveAt, FLAT_CURVE, levelsAt, NO_LEVELS, toneTable } from '../src/design/model/tone.ts';
import { createNode } from '../src/design/model/document.ts';
import { layoutVertical } from '../src/design/model/verticalText.ts';
import { isWarp, warpPoint } from '../src/design/model/warp.ts';
import { presetPicture, presetWarp, WARP_PRESETS } from '../src/design/model/warpPresets.ts';

test('levels: black, middle and white do what they say', () => {
  const l = { ...NO_LEVELS, black: 0.2, white: 0.8 };
  assert.deepEqual([levelsAt(l, 0.1), levelsAt(l, 0.2), levelsAt(l, 0.5), levelsAt(l, 0.9)].map((v) => Math.round(v * 100) / 100), [0, 0, 0.5, 1]);
  assert.ok(levelsAt({ ...NO_LEVELS, mid: 2 }, 0.25) === 0.5, 'above 1 is lighter');
  assert.deepEqual([levelsAt({ ...NO_LEVELS, low: 1, high: 0 }, 0), levelsAt({ ...NO_LEVELS, low: 1, high: 0 }, 1)], [1, 0], 'turned around makes a negative');
});

test('curves: go through every point, never past them, and stay smooth', () => {
  const points = [{ x: 0, y: 0 }, { x: 0.3, y: 0.7 }, { x: 0.6, y: 0.7 }, { x: 1, y: 1 }];
  const f = curveAt(points);
  for (const p of points) assert.ok(Math.abs(f(p.x) - p.y) < 1e-9);
  let last = -1;
  for (let i = 0; i <= 200; i++) { const v = f(i / 200); assert.ok(v >= last - 1e-9 && v >= 0 && v <= 1, `rises at ${i}`); last = v; }
  assert.ok(Math.abs(f(0.45) - 0.7) < 1e-9, 'flat between equal points');
  assert.equal(curveAt([{ x: 0.2, y: 0.1 }])(0.4), 0.4, 'one point is no curve');
});

test('tone table: nothing set means no table, one channel leaves the others alone', () => {
  assert.equal(toneTable({}), null);
  assert.equal(toneTable({ levels: { rgb: NO_LEVELS }, curves: { r: FLAT_CURVE } }), null);
  const t = toneTable({ curves: { r: [{ x: 0, y: 1 }, { x: 1, y: 0 }] } });
  assert.deepEqual([...t.slice(0, 4), ...t.slice(255 * 4)], [255, 0, 0, 255, 0, 255, 255, 255]);
});

test('automatic levels ignore a few stray pixels', () => {
  const h = Array(256).fill(0); for (let i = 60; i < 200; i++) h[i] = 100; h[0] = 3; h[255] = 3;
  const l = autoLevels(h);
  assert.deepEqual([Math.round(l.black * 255), Math.round(l.white * 255)], [60, 199]);
  assert.equal(autoLevels(Array(256).fill(0)), NO_LEVELS);
});

test('filters: tone, dots and bokeh are kept, and dropped when they do nothing', () => {
  const halftone = { kind: 'dots', size: 8, angle: 45, ink: '#000000', paper: '#FFFFFF' };
  assert.equal(tidyAdjust({ ...NO_ADJUST, levels: { rgb: NO_LEVELS }, bokeh: { radius: 0, lights: 1, focus: 0 } }), undefined);
  assert.deepEqual(tidyAdjust({ ...NO_ADJUST, halftone }), { ...NO_ADJUST, halftone });
  for (const a of [{ halftone }, { bokeh: { radius: 4, lights: 0, focus: 0 } }, { levels: { g: { ...NO_LEVELS, mid: 1.5 } } }]) assert.equal(isAdvanced({ ...NO_ADJUST, ...a }), true);
});

test('warp presets: real bends that stay near the box, flat at zero, mirrored below it', () => {
  const size = { width: 400, height: 90 };
  for (const p of WARP_PRESETS) {
    assert.equal(presetWarp(p, 0, size), undefined, p);
    for (const amount of [-1, -0.4, 0.4, 1]) {
      const w = presetWarp(p, amount, size);
      assert.ok(isWarp(w) && w.preset === p && w.amount === amount, p);
      assert.ok(w.points.every((q) => q.x > -0.6 && q.x < 1.6 && Math.abs(q.y - 0.5) < 4), `${p} ${amount} ${JSON.stringify(w.points)}`);
    }
    assert.ok(!/NaN/.test(presetPicture(p, 60, 36)));
  }
  const arc = { ...size, warp: presetWarp('arc', 0.5, size) };
  assert.ok(warpPoint(arc, { x: 200, y: 45 }).y < warpPoint(arc, { x: 0, y: 45 }).y, 'the middle of an arc is up');
});

test('vertical text: letters under each other, lines as columns from the side asked for', () => {
  const text = (o, style) => createNode('text', { parentId: 'p', order: 'V', textStyle: { fontSize: 20, lineHeight: 1.5, letterSpacing: 2, vertical: 'rl', ...style }, ...o });
  const l = layoutVertical(text({ text: 'AB\nCDE' }));
  assert.deepEqual([l.width, l.height], [60, 64]);
  assert.deepEqual(l.letters.map((c) => [c.text, c.start, c.cx, c.y]), [['A', 0, 45, 0], ['B', 1, 45, 22], ['C', 3, 15, 0], ['D', 4, 15, 22], ['E', 5, 15, 44]]);
  assert.deepEqual(layoutVertical(text({ text: 'AB\nCDE' }, { vertical: 'lr' })).letters.map((c) => c.cx), [15, 15, 45, 45, 45]);
  const bottom = layoutVertical(text({ text: 'AB\nCDE' }, { align: 'right' })).letters; assert.equal(bottom[1].y, 44);
});

test('vertical text: breaks at a space when there is one, and anywhere in Chinese', () => {
  const at = (text) => layoutVertical(createNode('text', { parentId: 'p', order: 'V', text, height: 100, textResize: 'auto-height', textStyle: { fontSize: 20, lineHeight: 1, letterSpacing: 0, vertical: 'lr' } })).letters;
  const columns = (list) => { const out = {}; for (const c of list) out[c.cx] = (out[c.cx] ?? '') + c.text; return Object.values(out); };
  assert.deepEqual(columns(at('ABC DEF')), ['ABC', 'DEF']);
  assert.deepEqual(columns(at('春夏秋冬山川')), ['春夏秋冬山', '川']);
  assert.deepEqual(columns(at('A👨‍👩‍👧B')), ['A👨‍👩‍👧B'], 'a family stays together');
  assert.ok(at('ABC DEF').every((c) => 'ABC DEF'.slice(c.start, c.start + 1) === c.text), 'every letter knows where it came from');
});
