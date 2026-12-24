import assert from 'node:assert/strict';
import test from 'node:test';
import { Editor } from './helpers/editor.mjs';
import { textContrast } from '../src/design/model/backdrop.ts';
import { duplicate } from '../src/design/model/commands.ts';
import { contrastRatio } from '../src/design/model/contrast.ts';
import { dressNew, learn } from '../src/design/model/defaults.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { detectScripts, extractScriptChars, SIGN_FONTS } from '../src/design/model/fontCatalog.ts';
import { parasOf, setList } from '../src/design/model/paragraphs.ts';
import { addTextStyle, boundLook, lookOf, looseOf } from '../src/design/model/styles.ts';
import { fileShade, fxColors, textEffect } from '../src/design/model/textEffects.ts';

/* What a tester ran into with text, and with the contrast that is shown for it. */

const measure = (n) => { const { fontSize: s, lineHeight } = n.textStyle; const lines = (n.text ?? '').split('\n').reduce((sum, l) => sum + (n.textResize === 'auto-width' ? 1 : Math.max(1, Math.ceil((l.length * s * 0.5) / n.width))), 0); return { width: Math.max(1, (n.text ?? '').length * s * 0.5), height: lines * s * lineHeight }; };
function start(make) {
  const base = createDocument('t');
  const page = Object.keys(base.pages)[0];
  const e = new Edit(base, measure);
  const put = (type, parentId, props) => e.insert(createNode(type, { parentId, order: e.topOrder(parentId), ...props })).id;
  const ids = make(e, page, put);
  return { doc: e.finish(), page, ids };
}
const run = (doc, change) => { const e = new Edit(doc, measure); change(e); return e.finish(); };
const words = { width: 100, height: 20, textStyle: { fontSize: 16 }, text: 'Read me', textResize: 'fixed' };
const contrastOn = (color, layers, props = {}) => {
  const { doc, ids } = start((e, p, put) => {
    const frame = put('frame', p, { width: 400, height: 400, fills: [solid('#FFFFFF')] });
    for (const l of layers) put(l.type ?? 'rectangle', frame, { x: 0, y: 0, width: 200, height: 100, ...l });
    return { text: put('text', frame, { ...words, x: 20, y: 20, fills: [color], ...props }) };
  });
  return textContrast(doc, ids.text);
};

test('contrast: what lies right behind the words counts, not the frame', () => {
  const card = contrastOn(solid('#FFFFFF'), [{ fills: [solid('#16161A')] }]);
  assert.deepEqual([card.bg, card.result.ratio, card.ok, card.doubt], ['#16161a', contrastRatio('#FFFFFF', '#16161A').ratio, true, undefined]);
  // Only next to it: the frame again. Partly under it: the worst part.
  assert.equal(contrastOn(solid('#16161A'), [{ x: 250, fills: [solid('#16161A')] }]).bg, '#ffffff');
  assert.equal(contrastOn(solid('#16161A'), [{ x: 70, fills: [solid('#16161A')] }]).result.ratio, 1);
  // A round shape only where it is.
  assert.equal(contrastOn(solid('#16161A'), [{ type: 'ellipse', x: -6, y: -6, width: 30, height: 30, fills: [solid('#000000')] }]).bg, '#ffffff');
  // What lies over the words doesn't count, and what is hidden neither.
  assert.equal(contrastOn(solid('#16161A'), [{ visible: false, fills: [solid('#16161A')] }]).bg, '#ffffff');
});

test('contrast: every transparency is worked in', () => {
  const faint = contrastOn(solid('#FFFFFF', 0.45), [{ fills: [solid('#16161A')] }]);
  assert.ok(faint.result.ratio > 4 && faint.result.ratio < 6, String(faint.result.ratio));
  assert.equal(faint.fg, '#7f7f81');
  assert.deepEqual(contrastOn(solid('#FFFFFF'), [{ fills: [solid('#16161A')] }], { opacity: 0.45 }).fg, faint.fg, 'of the layer as well');
  const glass = contrastOn(solid('#FFFFFF'), [{ fills: [solid('#000000', 0.5)] }]);
  assert.equal(glass.bg, '#808080');
  assert.equal(contrastOn(solid('#FFFFFF'), [{ opacity: 0.5, fills: [solid('#000000')] }]).bg, '#808080');
});

test('contrast: it says when it can’t tell, and why', () => {
  const picture = { fills: [{ id: 'i', type: 'image', imageId: 'x', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }] };
  assert.equal(contrastOn(solid('#FFFFFF'), [picture]).doubt, 'picture');
  assert.equal(contrastOn(solid('#FFFFFF'), [picture, { fills: [solid('#16161A')] }]).doubt, undefined, 'a card over the picture settles it');
  assert.equal(contrastOn(solid('#FFFFFF'), [picture, { fills: [solid('#16161A', 0.6)] }]).doubt, 'picture');
  assert.equal(contrastOn(solid('#FFFFFF'), [{ blendMode: 'multiply', fills: [solid('#16161A')] }]).doubt, 'blend');
  const over = contrastOn(solid('#FFFFFF'), [{ fills: [{ id: 'g', type: 'linear', angle: 90, stops: [{ offset: 0, color: '#16161A' }, { offset: 1, color: '#FFC928' }], opacity: 1, visible: true }] }]);
  assert.deepEqual([over.doubt, over.bg, over.ok], ['gradient', '#ffc928', false], 'the hardest spot');
});

test('contrast: big text needs less', () => {
  const grey = solid('#8A8A8A');
  assert.equal(contrastOn(grey, []).ok, false);
  const big = contrastOn(grey, [], { textStyle: { fontSize: 24 } });
  assert.deepEqual([big.large, big.ok], [true, true]);
  assert.equal(contrastOn(grey, [], { textStyle: { fontSize: 19, fontWeight: 700 } }).ok, true);
});

test('new layers look like the last one that was styled, or else can be read where they land', () => {
  const { doc, ids } = start((e, p, put) => ({ dark: put('frame', p, { width: 400, height: 400, fills: [solid('#16161A')] }), light: put('frame', p, { x: 500, width: 400, height: 400 }), beige: put('frame', p, { x: 1000, width: 400, height: 400, fills: [solid('#D5CEBE')] }), violet: put('frame', p, { x: 1500, width: 400, height: 400, fills: [solid('#6C3BF5')] }), fade: put('frame', p, { x: 2000, width: 400, height: 400, fills: [{ id: 'g', type: 'linear', angle: 180, stops: [{ offset: 0, color: '#FAF7F0' }, { offset: 1, color: '#16161A' }], opacity: 1, visible: true }] }), old: put('text', p, { y: 900, text: 'x' }) }));
  const fresh = (type, into, last = {}, y = 50) => { let n; run(doc, (e) => { const made = e.insert(createNode(type, { parentId: into, order: 'z', x: 50, y })); dressNew(e, made.id, last); n = e.nodes[made.id]; }); return n; };
  assert.equal(fresh('text', ids.dark).fills[0].color, '#FFFFFF');
  assert.equal(fresh('text', ids.light).fills[0].color, '#16161A');
  // Ink on violet can just be told apart, but nobody can read it. On a gradient it depends on where the text lands.
  assert.equal(fresh('text', ids.violet).fills[0].color, '#FFFFFF');
  assert.equal(fresh('text', ids.fade).fills[0].color, '#16161A');
  assert.equal(fresh('text', ids.fade, {}, 340).fills[0].color, '#FFFFFF');
  // The last color is only used again where it can be read at that size.
  const violet = { text: { look: { fontFamily: 'Inter', fontWeight: 400, fontSize: 16, lineHeight: 1.2, letterSpacing: 0, italic: false }, fill: solid('#EC3D96') } };
  assert.equal(fresh('text', ids.violet, violet).fills[0].color, '#FFFFFF');
  assert.notEqual(fresh('rectangle', ids.beige).fills[0].color, '#D5CEBE');
  assert.equal(fresh('line', ids.dark).strokes[0].color, '#FFFFFF');
  const editor = new Editor(doc);
  editor.select([ids.old]);
  editor.edit((e) => e.patch(ids.old, { textStyle: { ...e.nodes[ids.old].textStyle, fontFamily: 'Fraunces', fontSize: 40 }, fills: [solid('#EC3D96')] }));
  const next = fresh('text', ids.dark, editor.looks);
  assert.deepEqual([next.textStyle.fontFamily, next.textStyle.fontSize, next.fills[0].color], ['Fraunces', 40, '#EC3D96']);
  editor.edit((e) => e.patch(ids.old, { fills: [solid('#16161A')] }));
  assert.equal(fresh('text', ids.dark, editor.looks).fills[0].color, '#FFFFFF', 'dark on dark is never what anyone wants');
  const { looks } = editor;
  editor.edit((e) => e.patch(ids.old, { x: 40 }));
  assert.equal(editor.looks, looks, 'moving says nothing about looks');
  assert.equal(learn({}, undefined, undefined).text, undefined);
});

test('text styles: weight and letter spacing only when the style decides them', () => {
  const { doc, ids } = start((e, p, put) => ({
    a: put('text', p, { text: 'a', textStyle: { fontSize: 40, fontWeight: 800, letterSpacing: -2 } }), src: put('text', p, { text: 'b', textStyle: { fontSize: 20, fontWeight: 500 } }),
  }));
  let old = ''; let bare = ''; let full = '';
  const styled = run(doc, (e) => { const look = lookOf(e.nodes[ids.src]); old = addTextStyle(e, 'Old', look); bare = addTextStyle(e, 'Bare', look, ['fontWeight', 'letterSpacing']); full = addTextStyle(e, 'Full', look, []); });
  const with_ = (id) => { const { fontSize, fontWeight, letterSpacing } = run(styled, (e) => e.patch(ids.a, { textStyleId: id })).nodes[ids.a].textStyle; return [fontSize, fontWeight, letterSpacing]; };
  assert.deepEqual(with_(old), [20, 500, -2], 'a style without letter spacing leaves it alone');
  assert.deepEqual(with_(bare), [20, 800, -2]);
  assert.deepEqual(with_(full), [20, 500, 0]);
  assert.deepEqual([looseOf(styled.styles.texts[old]), 'letterSpacing' in boundLook(styled.styles.texts[full])], [['letterSpacing'], true]);
});

test('a fixed text box gets higher with its type, but a size set by hand stays', () => {
  const { doc, ids } = start((e, p, put) => ({ a: put('text', p, { text: 'Two lines of words', width: 100, height: 60, textResize: 'fixed', textStyle: { fontSize: 16, lineHeight: 1 } }) }));
  const bigger = run(doc, (e) => e.patch(ids.a, { textStyle: { ...e.nodes[ids.a].textStyle, fontSize: 40 } }));
  assert.deepEqual([bigger.nodes[ids.a].height, bigger.nodes[ids.a].width, bigger.nodes[ids.a].textResize], [160, 100, 'fixed']);
  assert.equal(run(doc, (e) => e.patch(ids.a, { textStyle: { ...e.nodes[ids.a].textStyle, fontSize: 18 } })).nodes[ids.a].height, 60, 'it still fits');
  assert.equal(run(bigger, (e) => e.patch(ids.a, { height: 50 })).nodes[ids.a].height, 50);
});

test('signs: arrows, stars and dots get fonts of their own, emoji stay emoji', () => {
  for (const ch of '✦●→↗★✓∞') assert.deepEqual(detectScripts(ch).filter((s) => s.startsWith('signs')), SIGN_FONTS, ch);
  assert.deepEqual(detectScripts('↗'), SIGN_FONTS, 'as text, not as a colored picture');
  assert.deepEqual(detectScripts('↗\uFE0F'), ['emoji']);
  assert.deepEqual(detectScripts('❤ 🐻'), ['emoji']);
  assert.equal(extractScriptChars('Go → now ✦ 🐻', 'signs-text'), '→✦');
  assert.equal(extractScriptChars('Go → now ✦ 🐻', 'emoji'), '🐻');
  assert.deepEqual(detectScripts('Plain words, 100% “fine” – really…'), []);
});

test('text effects can be changed as one: colors, strength, and the words back as they were', () => {
  const text = (fill) => createNode('text', { parentId: 'p', order: 'V', text: 'Hi', fills: [fill], textStyle: { fontSize: 100 } });
  const named = { ...solid('#2653F5'), style: 'brand' };
  const n = text(named);
  const on = { ...n, ...textEffect(n, 'splice') };
  assert.equal(on.strokes[0].style, 'brand', 'the outline follows the named color of the words');
  const red = { ...on, ...textEffect(on, 'splice', { shade: '#FF5626' }) };
  assert.deepEqual([red.effects[0].color, red.strokes[0].color, red.fills[0].color], ['#FF5626', '#2653F5', '#FFFFFF']);
  const strong = { ...red, ...textEffect(red, 'splice', { size: 2 }) };
  assert.deepEqual([strong.effects[0].color, strong.effects[0].x, strong.strokeWidth], ['#FF5626', red.effects[0].x * 2, red.strokeWidth * 2]);
  assert.equal(fxColors(strong).shade, '#FF5626');
  const other = { ...strong, ...textEffect(strong, 'echo') };
  assert.equal(other.fx.shade, undefined, 'another effect starts with its own colors');
  const off = { ...other, ...textEffect(other, 'none') };
  assert.deepEqual([off.fills[0].color, off.fills[0].style, off.fx, off.strokes.length, off.effects.length], ['#2653F5', 'brand', undefined, 0, 0]);
  assert.deepEqual(fileShade(n, 'splice', ['#FFFFFF', '#2653F5', '#FFC928']), { shade: '#FFC928' });
  assert.deepEqual(fileShade(n, 'shadow', ['#FFC928']), {});
});

test('a list in a copy is the copy’s own', () => {
  const { doc, ids } = start((e, p, put) => ({ a: put('text', p, { text: 'One\nTwo' }) }));
  const listed = run(doc, (e) => e.patch(ids.a, setList(e.nodes[ids.a], 0, 7, 'bullet')));
  let copy = '';
  const twice = run(listed, (e) => { [copy] = duplicate(e, [ids.a], { x: 0, y: 0 }); });
  const plain = run(twice, (e) => e.patch(copy, setList(e.nodes[copy], 0, 7, null)));
  const lists = (id) => parasOf(plain.nodes[id]).map((p) => p.list ?? null);
  assert.deepEqual([lists(copy), lists(ids.a)], [[null, null], ['bullet', 'bullet']]);
});
