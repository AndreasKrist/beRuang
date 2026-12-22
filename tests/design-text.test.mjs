import assert from 'node:assert/strict';
import test from 'node:test';
import { toCode } from '../src/design/model/codeExport.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { applyFontPair, FONT_PAIRS, insertFontPair } from '../src/design/model/fontPairs.ts';
import { hasParagraphs, parasOf, paraNode, setList } from '../src/design/model/paragraphs.ts';
import { moveRuns } from '../src/design/model/richText.ts';
import { TEXT_EFFECTS, textEffect } from '../src/design/model/textEffects.ts';
import { resolveTextPathInLocalSpace } from '../src/design/model/textPath.ts';
import { boundsOfPaths } from '../src/design/model/vector.ts';

const text = (words, more = {}) => ({ ...createNode('text', { parentId: 'x', order: 'V', text: words, fills: [solid('#2653F5')] }), ...more });
const lists = (n) => parasOf(n).map((p) => p.mark);

test('lists: a whole layer, and only some of its paragraphs', () => {
  const n = text('Shopping\nmilk\nbread\nLater');
  assert.equal(hasParagraphs(n), false);
  assert.deepEqual(lists({ ...n, ...setList(n, 0, 99, 'number') }), ['1.', '2.', '3.', '4.']);
  const some = { ...n, ...setList(n, 10, 15, 'bullet') };
  assert.deepEqual(lists(some), ['', '•', '•', '']);
  assert.deepEqual(some.runs, [{ start: 9, end: 20, look: { list: 'bullet' } }]);
  assert.deepEqual(lists({ ...some, ...setList(some, 10, 10, null) }), ['', '', '•', '']);
  const all = { ...n, ...setList(n, 0, 99, 'bullet') };
  assert.deepEqual(lists({ ...all, ...setList(all, 0, 0, null) }), ['', '•', '•', '•']);
});

test('lists: numbers start over after other text, and stay with their words', () => {
  let n = text('a\nb\nbreak\nc');
  n = { ...n, ...setList(n, 0, 2, 'number') };
  n = { ...n, ...setList(n, 10, 11, 'number') };
  assert.deepEqual(lists(n), ['1.', '2.', '', '1.']);
  const longer = 'a\nnew\nb\nbreak\nc';
  assert.deepEqual(lists({ ...n, text: longer, runs: moveRuns(n.text, longer, n.runs, 5) }), ['1.', '2.', '3.', '', '1.']);
});

test('lists: an empty line at the end belongs to the list until it leaves it', () => {
  let n = text('title\none\n');
  n = { ...n, ...setList(n, 6, 6, 'bullet') };
  assert.deepEqual(lists(n), ['', '•', '•']);
  assert.deepEqual(lists({ ...n, ...setList(n, 10, 10, null) }), ['', '•', '']);
});

test('lists: one paragraph on its own keeps the look of its words', () => {
  const n = text('one\ntwo', { runs: [{ start: 2, end: 5, look: { color: '#FF0000' } }] });
  assert.deepEqual(paraNode(n, parasOf(n)[1]).runs, [{ start: 0, end: 1, look: { color: '#FF0000' } }]);
});

test('lists and spacing in code are real lists', () => {
  const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc);
  const id = e.insert(createNode('text', { parentId: page, order: 'V', text: 'Buy\nmilk\nbread' })).id;
  e.patch(id, { ...setList(e.nodes[id], 4, 14, 'bullet') });
  e.patch(id, { textStyle: { ...e.nodes[id].textStyle, paragraphSpacing: 8, maxLines: 5 } });
  const code = JSON.stringify(toCode(e.finish(), id, { lines: () => [], image: () => null, imageBox: () => ({}) }));
  assert.match(code, /<ul[^>]*><li[^>]*>milk<\/li><li[^>]*>bread<\/li><\/ul>/);
  assert.match(code, /-webkit-line-clamp: 5/);
  assert.match(code, /margin: 0 0 8px/);
});

test('curve: letters fill the box, up and down, and a full bend is nearly a circle', () => {
  for (const curve of [0.1, 0.5, 1, -0.5]) {
    const n = text('Around we go', { textPath: { targetId: '', offset: 0, align: 'center', flip: false, curve, length: 300 } });
    const path = resolveTextPathInLocalSpace({}, n);
    const b = boundsOfPaths([path]);
    assert.ok(b.x > -1 && b.y > -1, `${curve}: ${b.x} ${b.y}`);
    if (curve === 1) assert.ok(Math.abs(b.width - 300 / Math.PI) < 6, String(b.width));
    const mid = path.points[Math.floor(path.points.length / 2)];
    const y = (p) => p.y;
    if (path.points.length > 2) assert.ok(curve > 0 ? y(path.points[0]) > y(mid) : y(path.points[0]) < y(mid));
  }
});

test('effects: made of fills, strokes and shadows, and "none" brings the color back', () => {
  const n = text('Hi');
  const n2 = { ...n, effects: [{ id: 'b', type: 'layer-blur', visible: true, blur: 2 }] };
  for (const kind of TEXT_EFFECTS) {
    const on = { ...n2, ...textEffect(n2, kind) };
    assert.ok(on.effects.some((e) => e.type === 'layer-blur'), 'other effects stay');
    const off = textEffect(on, 'none');
    assert.equal(off.fills[0].color, '#2653F5', kind);
    assert.equal(off.fills[0].visible, true, kind);
    assert.deepEqual([off.strokes.length, off.effects.length], [0, 1], kind);
  }
});

test('font pairs: big text gets the heading font, small text the other', () => {
  assert.equal(new Set(FONT_PAIRS.map((p) => p.id)).size, FONT_PAIRS.length);
  const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc);
  const frame = e.insert(createNode('frame', { parentId: page, order: 'V' })).id;
  const [h, b] = e.children(insertFontPair(e, FONT_PAIRS[0], frame, 0, 0, 50, 'Big', 'small')).map((n) => n.id);
  assert.equal(applyFontPair(e, [frame], FONT_PAIRS[1]), 2);
  assert.deepEqual([e.nodes[h].textStyle.fontFamily, e.nodes[b].textStyle.fontFamily], ['Playfair Display', 'Lora']);
  assert.equal(applyFontPair(e, [], FONT_PAIRS[1]), 0);
});
