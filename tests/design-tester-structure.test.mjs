import assert from 'node:assert/strict';
import test from 'node:test';
import { Editor } from './helpers/editor.mjs';
import { addLayout, arrange, copyNodes, createComponents, moveInto, pasteNodes, scaleSelection, turnTo } from '../src/design/model/commands.ts';
import { addInstance } from '../src/design/model/components.ts';
import { childrenOf, createDocument, createNode, Edit, solid, worldBounds } from '../src/design/model/document.ts';
import { drawParent, framesFor, placeFor, restingOn } from '../src/design/model/place.ts';
import { duplicateAsMobile, mobileSize } from '../src/design/model/mobile.ts';
import { addTextStyle } from '../src/design/model/styles.ts';
import { desktopLanding } from './helpers/desktop-landing.mjs';
const { Actions } = await import('../src/design/actions.ts');

/* What a tester ran into while building an app, a poster and a landing page: structure and layout. */

/** Letters of half their size wide, so results don't hang on a font. */
const measure = (n) => {
  const { fontSize: size, lineHeight } = n.textStyle;
  const lines = (n.text ?? '').split('\n').flatMap((l) => (n.textResize === 'auto-width' ? [l.length] : Array.from({ length: Math.max(1, Math.ceil((l.length * size * 0.5) / n.width)) }, () => 0)));
  return { width: Math.max(1, ...lines.map((l) => l * size * 0.5)), height: Math.round(lines.length * size * lineHeight * 100) / 100 };
};
function start(make) {
  const base = createDocument('t');
  const page = Object.keys(base.pages)[0];
  const e = new Edit(base, measure);
  const put = (type, parentId, props) => e.insert(createNode(type, { parentId, order: e.topOrder(parentId), ...props })).id;
  const ids = make(e, page, put);
  return { doc: e.finish(), page, ids };
}
function open(doc) {
  const editor = new Editor(doc);
  editor.measure = measure;
  editor.set({ viewport: { width: 1000, height: 800 }, camera: { x: 0, y: 0, zoom: 1 } });
  const said = [];
  const actions = new Actions(editor);
  actions.onTell = (key, vars) => said.push([key, vars]);
  return { editor, actions, said, node: (id) => editor.state.doc.nodes[id] };
}
const run = (doc, change) => { const e = new Edit(doc, measure); const out = change(e); return { doc: e.finish(), out }; };

test('something new goes into the selected frame, or the frame of the selected layer', () => {
  const { doc, page, ids } = start((e, p, put) => {
    const a = put('frame', p, { width: 400, height: 700 });
    const b = put('frame', p, { x: 500, width: 400, height: 700 });
    const card = put('frame', a, { x: 20, y: 20, width: 300, height: 200 });
    const title = put('text', card, { text: 'Hi', x: 10, y: 10 });
    const icon = put('frame', b, { x: 10, y: 10, width: 60, height: 60, fills: [] });
    put('vector', icon, { vector: { width: 1, height: 1, paths: [] } });
    const chip = put('frame', b, { x: 10, y: 100, width: 80, height: 30 });
    return { a, b, card, title, icon, chip };
  });
  const { nodes } = doc;
  assert.equal(placeFor(nodes, page, [ids.card]), ids.card);
  assert.equal(placeFor(nodes, page, [ids.title]), ids.card);
  assert.equal(placeFor(nodes, page, [ids.icon]), ids.b, 'an icon is no place for the next icon');
  assert.equal(placeFor(nodes, page, [ids.chip]), ids.chip, 'a small frame is one');
  assert.equal(placeFor(nodes, page, []), page);
  // Drawing: the selected frame wins over what lies in it, but only where it is.
  assert.equal(drawParent(nodes, page, [ids.a], { x: 50, y: 50 }), ids.a);
  assert.equal(drawParent(nodes, page, [ids.title], { x: 50, y: 50 }), ids.card);
  assert.equal(drawParent(nodes, page, [ids.a], { x: 600, y: 300 }), ids.b);
  assert.equal(drawParent(nodes, page, [], { x: 50, y: 50 }), ids.card);

  const { editor, actions, node } = open(doc);
  editor.select([ids.b]);
  actions.pasteText('Words');
  const [made] = editor.state.selection;
  assert.equal(node(made).parentId, ids.b);
  editor.select([made]);
  actions.pasteText('More words');
  assert.equal(node(editor.state.selection[0]).parentId, ids.b, 'next to the selected layer');
});

test('a frame that is off the screen comes into view when something is put in it, and a tall one gets it where it shows', () => {
  const { doc, ids } = start((e, p, put) => ({ far: put('frame', p, { x: 5000, width: 400, height: 400 }), tall: put('frame', p, { width: 800, height: 6240 }) }));
  const { editor, actions, node } = open(doc);
  editor.select([ids.far]);
  actions.pasteText('Here');
  assert.equal(node(editor.state.selection[0]).parentId, ids.far);
  const { camera } = editor.state;
  assert.ok(camera.x > 4000 && camera.zoom === 1);
  editor.set({ camera: { x: 0, y: 4000, zoom: 1 } });
  editor.select([ids.tall]);
  const spot = actions.spot();
  assert.deepEqual([spot.parentId, spot.x, spot.y], [ids.tall, 400, 4400]);
});

test('components from the starter kit: an instance in the frame, the component itself next to the screens, once', () => {
  const { doc, page, ids } = start((e, p, put) => { addTextStyle(e, 'Label', { fontFamily: 'Fraunces', fontWeight: 600, fontSize: 14, lineHeight: 1.2, letterSpacing: 0, italic: false }); return { screen: put('frame', p, { width: 400, height: 700 }) }; });
  const { editor, actions, node } = open(doc);
  for (let i = 0; i < 2; i++) { editor.select([ids.screen]); actions.placeKit('button-set', 'en'); }
  const kids = childrenOf(editor.state.doc.nodes, ids.screen);
  assert.equal(kids.length, 2);
  assert.ok(kids.every((k) => k.instanceOf && node(k.instanceOf).component));
  const sets = childrenOf(editor.state.doc.nodes, page).filter((n) => n.variantSet);
  assert.equal(sets.length, 1);
  const [label] = childrenOf(editor.state.doc.nodes, kids[0].instanceOf);
  assert.equal(label.textStyle.fontFamily, 'Fraunces', 'in the type of the file');
});

test('moving into another frame keeps the place, or comes to lie in the middle, also from another page', () => {
  const { doc, page, ids } = start((e, p, put) => {
    const a = put('frame', p, { width: 400, height: 700 });
    const b = put('frame', p, { x: 500, y: 90, width: 400, height: 700 });
    const small = put('frame', b, { x: 20, y: 20, width: 100, height: 50 });
    return { a, b, small, box: put('rectangle', a, { x: 200, y: 300, width: 80, height: 20 }) };
  });
  assert.deepEqual(framesFor(doc.nodes, [ids.box]).map((n) => n.id).sort(), [ids.b, ids.small].sort());
  assert.deepEqual(framesFor(doc.nodes, [ids.b]).map((n) => n.id), [ids.a], 'never into itself or what is in it');
  let next = run(doc, (e) => moveInto(e, [ids.box], ids.b)).doc.nodes[ids.box];
  assert.deepEqual([next.parentId, next.x, next.y], [ids.b, 200, 300]);
  next = run(doc, (e) => moveInto(e, [ids.box], ids.small)).doc.nodes[ids.box];
  assert.deepEqual([next.parentId, next.x, next.y], [ids.small, 10, 15]);
  next = run(doc, (e) => moveInto(e, [ids.box], page)).doc.nodes[ids.box];
  assert.deepEqual([next.parentId, next.x, next.y], [page, 200, 300]);
});

test('cut, copy and paste from the menu work without the system clipboard, and paste in place keeps the spot', async () => {
  const { doc, page, ids } = start((e, p, put) => {
    const a = put('frame', p, { width: 400, height: 700 });
    return { a, b: put('frame', p, { x: 500, width: 400, height: 700 }), box: put('rectangle', a, { x: 40, y: 300, width: 80, height: 20 }) };
  });
  const { editor, actions, node, said } = open(doc);
  editor.select([ids.box]);
  actions.copyOut(true);
  assert.equal(node(ids.box), undefined);
  assert.equal(said.at(-1)[0], 'cutDone');
  const clip = Actions.readClip(await actions.clipboardRead());
  editor.select([ids.b]);
  actions.paste(clip, true);
  let made = node(editor.state.selection[0]);
  assert.deepEqual([made.parentId, made.x, made.y], [ids.b, 40, 300]);
  editor.select([]);
  actions.paste(clip, true);
  made = node(editor.state.selection[0]);
  assert.deepEqual([made.parentId, made.x, made.y], [ids.a, 40, 300], 'without a selection it goes back where it was');
  editor.select([ids.b]);
  actions.paste(clip);
  made = node(editor.state.selection[0]);
  assert.deepEqual([made.parentId, made.x, made.y], [ids.b, 160, 340], 'an ordinary paste lands in the middle of the frame');
  // Into another file.
  const other = open(createDocument('other'));
  other.actions.paste(clip);
  assert.equal(other.node(other.editor.state.selection[0]).parentId, other.editor.state.pageId);
  assert.ok(page);
});

test('auto layout: a shape behind a text becomes the button, a lone text gets room, and nothing jumps', () => {
  const { doc, ids } = start((e, p, put) => {
    const a = put('frame', p, { width: 400, height: 700 });
    return { a, back: put('rectangle', a, { x: 50, y: 50, width: 120, height: 44, radius: [12, 12, 12, 12], fills: [solid('#2653F5')] }), label: put('text', a, { text: 'Sign up', x: 62, y: 56, textStyle: { fontSize: 16 } }), lone: put('text', a, { text: 'Chip', x: 50, y: 300, textStyle: { fontSize: 16 } }) };
  });
  const before = worldBounds(doc.nodes, ids.label);
  let { doc: next, out } = run(doc, (e) => addLayout(e, [ids.back, ids.label]));
  let made = next.nodes[out[0]];
  assert.deepEqual([made.type, made.fills[0].color, made.radius[0], made.sizeX, made.sizeY], ['frame', '#2653F5', 12, 'hug', 'hug']);
  assert.equal(next.nodes[ids.back], undefined);
  assert.deepEqual(worldBounds(next.nodes, ids.label), before);
  const wide = run(next, (e) => e.patch(ids.label, { text: 'Sign up for free' })).doc.nodes[out[0]];
  assert.ok(wide.width > made.width + 50, 'it grows with its words');
  ({ doc: next, out } = run(doc, (e) => addLayout(e, [ids.lone])));
  made = next.nodes[out[0]];
  assert.deepEqual([made.layout.padding, made.x, made.y], [[10, 16, 10, 16], 34, 290]);
});

test('a plain frame can hug its content: it follows what is added, moved and taken away', () => {
  const { doc, ids } = start((e, p, put) => {
    const a = put('frame', p, { width: 1440, height: 9000, sizeY: 'hug' });
    return { a, top: put('rectangle', a, { y: 0, width: 1440, height: 80 }), last: put('rectangle', a, { x: 40, y: 2000, width: 200, height: 100 }), foot: put('rectangle', a, { x: 0, y: 8900, width: 10, height: 100, constraints: { h: 'left', v: 'bottom' } }) };
  });
  assert.deepEqual([doc.nodes[ids.a].width, doc.nodes[ids.a].height], [1440, 2100]);
  const moved = run(doc, (e) => e.patch(ids.last, { y: 2500 })).doc;
  assert.equal(moved.nodes[ids.a].height, 2600);
  assert.equal(run(moved, (e) => e.remove(ids.last)).doc.nodes[ids.a].height, 80);
});

test('one component from a card of loose layers, and one for each when only frames are selected', () => {
  const { doc, ids } = start((e, p, put) => ({ back: put('rectangle', p, { width: 300, height: 200 }), title: put('text', p, { text: 'Card', x: 20, y: 20 }), f: put('frame', p, { x: 400 }), g: put('frame', p, { x: 600 }) }));
  const { doc: next, out } = run(doc, (e) => createComponents(e, [ids.back, ids.title]));
  assert.equal(out.length, 1);
  assert.equal(next.nodes[out[0]].component, true);
  assert.deepEqual(childrenOf(next.nodes, out[0]).map((n) => n.id), [ids.back, ids.title]);
  const wide = run(next, (e) => { const i = addInstance(e, out[0], next.nodes[out[0]].parentId, 900, 0); return i; });
  assert.ok(wide.doc.nodes[wide.out].instanceOf === out[0]);
  assert.equal(run(doc, (e) => createComponents(e, [ids.f, ids.g])).out.length, 2);
});

test('order: back and front say where the layer is now, and why nothing changed', () => {
  const { doc, ids } = start((e, p, put) => { const a = put('frame', p, { name: 'Home' }); return { a, one: put('rectangle', a, {}), two: put('ellipse', a, {}), three: put('polygon', a, {}) }; });
  const { editor, actions, said } = open(doc);
  editor.select([ids.three]);
  actions.arrange('back');
  assert.deepEqual(childrenOf(editor.state.doc.nodes, ids.a).map((n) => n.id), [ids.three, ids.one, ids.two]);
  assert.deepEqual([said.at(-1)[0], said.at(-1)[1].at, said.at(-1)[1].count, said.at(-1)[1].name], ['orderBack', 1, 3, 'Home']);
  actions.arrange('back');
  assert.equal(said.at(-1)[0], 'orderAlreadyBack');
  actions.arrange('forward');
  assert.equal(said.at(-1)[0], 'orderNow');
  actions.arrange('front');
  assert.equal(said.at(-1)[0], 'orderFront');
  assert.ok(arrange);
});

test('turning: a card of loose layers turns as one, and says what lies on it', () => {
  const { doc, ids } = start((e, p, put) => ({ back: put('rectangle', p, { width: 300, height: 200 }), title: put('rectangle', p, { x: 20, y: 90, width: 20, height: 20 }), off: put('rectangle', p, { x: 290, y: 90, width: 40, height: 20 }) }));
  assert.deepEqual(restingOn(doc.nodes, ids.back), [ids.title]);
  const { nodes } = run(doc, (e) => turnTo(e, [ids.back, ids.title], 90)).doc;
  const mid = (id) => { const b = worldBounds(nodes, id); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; };
  assert.deepEqual([mid(ids.back), mid(ids.title), nodes[ids.title].rotation], [[150, 100], [150, -20], 90]);
  const { editor, actions, node } = open(doc);
  editor.select([ids.back]);
  actions.groupWithResting();
  const [group] = editor.state.selection;
  assert.deepEqual([node(ids.back).parentId, node(ids.title).parentId, node(ids.off).parentId === group], [group, group, false]);
});

test('scaling a frame leaves the width of the next stroke alone', () => {
  const { doc, ids } = start((e, p, put) => ({ a: put('frame', p, { width: 400, height: 400 }), b: put('frame', p, { strokes: [solid('#16161A')], strokeWidth: 4 }) }));
  const { nodes } = run(doc, (e) => scaleSelection(e, [ids.a, ids.b], 0.75)).doc;
  assert.deepEqual([nodes[ids.a].strokeWidth, nodes[ids.b].strokeWidth], [1, 3]);
});

test('sizes of type on a phone', () => {
  assert.deepEqual([80, 56, 20, 16, 12].map(mobileSize), [46, 32, 17, 16, 12]);
  for (let s = 10; s < 200; s++) assert.ok(mobileSize(s + 1) >= mobileSize(s));
});

test('a desktop screen as a phone screen: smaller type with a style of its own, columns under each other, and nothing sticks out', () => {
  const { doc, page, ids } = start((e, p, put) => {
    const style = addTextStyle(e, 'Display', { fontFamily: 'Inter', fontWeight: 700, fontSize: 80, lineHeight: 1.1, letterSpacing: -2, italic: false });
    const a = put('frame', p, { name: 'Home', width: 1440, height: 1700 });
    put('rectangle', a, { name: 'Hero', width: 1440, height: 700, fills: [solid('#16161A')] });
    put('text', a, { name: 'Title', x: 120, y: 160, width: 700, text: 'Meet somebody who gets you', textResize: 'auto-height', textStyleId: style, textStyle: { fontSize: 80 } });
    put('text', a, { name: 'Lead', x: 120, y: 420, width: 520, text: 'A calmer way to date, with one good match a day.', textResize: 'auto-height', textStyle: { fontSize: 20 } });
    const nav = put('frame', a, { name: 'Nav', width: 1440, height: 80, fills: [], layout: { direction: 'row', gap: 40, padding: [20, 120, 20, 120], justify: 'between', align: 'center', wrap: false } });
    for (const text of ['beRuang', 'Features', 'Stories', 'Get the app']) put('text', nav, { text, textStyle: { fontSize: 18 } });
    for (const [i, x] of [120, 540, 960].entries()) {
      const card = put('rectangle', a, { name: `Card ${i}`, x, y: 780, width: 360, height: 400 });
      put('text', a, { name: `Head ${i}`, x: x + 24, y: 810, text: `Reason ${i}`, textStyle: { fontSize: 32 } });
      assert.ok(card);
    }
    put('rectangle', a, { name: 'Photo', x: 120, y: 1260, width: 1200, height: 360 });
    return { a, style };
  });
  let made = '';
  const next = run(doc, (e) => { const out = duplicateAsMobile(e, ids.a); made = out.id; assert.equal(out.styles, 1); }).doc;
  const { nodes } = next;
  const n = nodes[made];
  assert.deepEqual([n.name, n.parentId, n.width, n.x, n.sizeY], ['Home / Mobile', page, 390, 1520, 'hug']);
  const by = (name) => childrenOf(nodes, made).find((k) => k.name === name);
  const size = (name) => by(name).textStyle.fontSize;
  assert.deepEqual([size('Title'), size('Lead'), size('Head 1')], [46, 17, 31.11]);
  const twin = next.styles.texts[by('Title').textStyleId];
  assert.deepEqual([twin.name, twin.look.fontSize, next.styles.texts[ids.style].look.fontSize], ['Mobile / Display', 46, 80]);
  assert.equal(nodes[ids.a], doc.nodes[ids.a], 'the original stays');
  const cards = [0, 1, 2].map((i) => by(`Card ${i}`));
  assert.ok(cards.every((c) => c.x === 20 && c.width === 350));
  for (let i = 1; i < 3; i++) assert.ok(cards[i].y >= cards[i - 1].y + cards[i - 1].height, 'under each other');
  for (const [i, c] of cards.entries()) { const h = by(`Head ${i}`); assert.ok(h.y >= c.y && h.y + h.height <= c.y + c.height && h.x >= c.x, 'its words stay on the card'); }
  assert.ok(by('Hero').width === 390 && by('Hero').height > by('Title').height);
  assert.ok(by('Lead').y >= by('Title').y + by('Title').height);
  const all = childrenOf(nodes, made);
  for (const k of all) assert.ok(k.x >= 0 && k.x + k.width <= 390.5, `${k.name}: ${k.x} + ${k.width}`);
  // Of the bar the logo stays, and a menu takes the place of the links.
  const bar = childrenOf(nodes, by('Nav').id).filter((k) => k.visible);
  assert.deepEqual(bar.map((k) => k.text || k.name), ['beRuang', 'Menu']);
  for (const k of bar) assert.ok(k.x + k.width <= 390, `${k.name} fits`);
  assert.ok(n.height >= Math.max(...all.map((k) => k.y + k.height)) - 1);
});

/** Everything in a layer: where it is on the layer, and how big. */
const looks = (nodes, id) => { const out = []; const visit = (k) => { for (const c of childrenOf(nodes, k)) { out.push([c.name, c.visible, c.x, c.y, c.width, c.height, c.rotation, c.textStyle?.fontSize ?? 0]); visit(c.id); } }; visit(id); return out; };
const named = (nodes, id, name) => childrenOf(nodes, id).flatMap((k) => [...(k.name === name ? [k] : []), ...named(nodes, k.id, name)]);
const near = (a, b, by = 1.5) => Math.abs(a - b) <= by;

for (const flat of [false, true]) test(`a whole landing page as a phone screen, ${flat ? 'with everything loose' : 'in sections'}`, () => {
  const { doc, ids } = start((e, p) => ({ root: desktopLanding(e, p, { flat }) }));
  let made = '';
  const { nodes, styles } = run(doc, (e) => { made = duplicateAsMobile(e, ids.root).id; }).doc;
  const at = (name, i = 0) => { const n = named(nodes, made, name)[i]; const [b, root] = [worldBounds(nodes, n.id), worldBounds(nodes, made)]; return { ...b, x: b.x - root.x, y: b.y - root.y, node: n, end: b.y - root.y + b.height }; };
  assert.ok(nodes[made].width === 390 && nodes[made].height < 8200, `${nodes[made].height} high`);

  // Phones and cards keep what is in them exactly, only smaller.
  for (const [name, count] of [['Reels feed', 4], ['Screen', 6], ...[0, 1, 2].map((i) => [`Feature ${i}`, 1]), ['Wide 0', 1], ['Quote 1', 1]]) {
    const [before, after] = [named(doc.nodes, ids.root, name), named(nodes, made, name)];
    assert.equal(after.length, count);
    after.forEach((n, i) => {
      const k = n.width / before[i].width;
      assert.ok(k <= 1.001 && near(n.height, before[i].height * k) && n.rotation === before[i].rotation, name);
      const [was, is] = [looks(doc.nodes, before[i].id), looks(nodes, n.id)];
      assert.equal(is.length, was.length);
      is.forEach((v, j) => { assert.deepEqual(v.slice(0, 2), was[j].slice(0, 2)); for (const c of [2, 3, 4, 5, 7]) assert.ok(near(v[c], was[j][c] * k), `${name} > ${v[0]}: ${v[c]} instead of ${was[j][c] * k}`); });
    });
  }
  // The three tilted ones stay a fan that fits, right under the words.
  const fan = [0, 1, 2].map((i) => at('Reels feed', i));
  assert.ok(fan.every((f) => f.x >= 19 && f.x + f.width <= 371), JSON.stringify(fan.map((f) => [f.x, f.width])));
  assert.ok(Math.max(...fan.map((f) => f.y)) - Math.min(...fan.map((f) => f.y)) < 60);
  assert.ok(Math.min(...fan.map((f) => f.y)) - at('Rating').end < 60);

  // Each number over its own label, two by two.
  for (let i = 0; i < 4; i++) { const [n, l] = [at(`Number ${i}`), at(`Label ${i}`)]; assert.ok(near(n.x, l.x) && l.y >= n.end && l.y - n.end < 20, `pair ${i}`); }
  assert.ok(near(at('Number 0').y, at('Number 1').y) && at('Number 2').y > at('Label 0').end && at('Number 1').x > at('Number 0').x + 100);
  assert.ok(named(nodes, made, 'Divider').every((d) => !d.visible));

  // Words with room between them, then both buttons, then the stars.
  const order = ['Badge', 'Title', 'Lead', 'App Store', 'Rating'].map((n) => at(n));
  order.slice(1).forEach((n, i) => assert.ok(n.y - order[i].end >= 12, `${n.node.name}: ${n.y - order[i].end}`));
  assert.ok(near(at('App Store').y, at('Google Play').y) && at('Google Play').x > at('App Store').x);

  // A logo, the button and a menu; the links are still there, but hidden.
  assert.ok(['Fitur', 'Kreator', 'Cerita', 'Harga', 'Bantuan'].every((l) => named(nodes, made, `Link ${l}`).length === 1 && !at(`Link ${l}`).node.visible));
  const [logo, cta, menu] = [at('Logo'), at('Unduh'), at('Menu')];
  assert.ok(logo.x === 20 && cta.x > logo.x + logo.width && menu.x > cta.x + cta.width && near(menu.x + menu.width, 370) && logo.end < 100);

  // Columns of links stay under their own head, and sections that touched still do.
  for (let c = 0; c < 4; c++) assert.ok(near(at(`Kolom ${c}`).x, at(`Tautan ${c}3`).x));
  if (!flat) { const parts = childrenOf(nodes, made).filter((n) => n.visible).sort((a, b) => a.y - b.y); parts.slice(1).forEach((s, i) => assert.ok(near(s.y, parts[i].y + parts[i].height), s.name)); }
  assert.deepEqual(Object.values(styles.texts).map((s) => s.name).sort(), ['Bricolage Grotesque 80', 'Mobile / Bricolage Grotesque 80']);
  assert.equal(JSON.stringify(looks(nodes, ids.root)), JSON.stringify(looks(doc.nodes, ids.root)), 'the original stays');
});

test('a phone screen from auto layout: numbers in a grid, cards under each other, a menu, and the frame as long as that takes', () => {
  const { doc, ids } = start((e, p, put) => {
    const row = (gap, padding = [0, 0, 0, 0], more = {}) => ({ direction: 'row', gap, padding, justify: 'start', align: 'center', wrap: false, ...more });
    const col = (gap, padding = [0, 0, 0, 0]) => ({ ...row(gap, padding, { align: 'start' }), direction: 'column' });
    const hug = { sizeX: 'hug', sizeY: 'hug', fills: [] };
    const words = (into, text, fontSize, props) => put('text', into, { name: text, text, textStyle: { fontSize }, ...props });
    const root = put('frame', p, { name: 'L', width: 1440, height: 900, layout: col(0), sizeY: 'hug' });
    const nav = put('frame', root, { name: 'Nav', height: 80, sizeX: 'fill', layout: row(40, [16, 120, 16, 120], { justify: 'between' }) });
    words(nav, 'Loopin', 28);
    const links = put('frame', nav, { name: 'Links', layout: row(32), ...hug });
    for (const l of ['Fitur', 'Cerita', 'Harga']) words(links, l, 16);
    words(put('frame', nav, { name: 'Unduh', layout: row(8, [12, 24, 12, 24]), ...hug, fills: [solid('#16161A')] }), 'Unduh', 16);
    const stats = put('frame', root, { name: 'Stats', height: 200, sizeX: 'fill', layout: row(40, [60, 120, 60, 120], { justify: 'between' }) });
    for (const [n, l] of [['2,4 jt', 'kreator aktif'], ['68%', 'menonton sampai habis'], ['4,8/5', 'rata-rata ulasan']]) { const s = put('frame', stats, { name: `Stat ${n}`, layout: col(4), ...hug }); words(s, n, 56); words(s, l, 18); put('rectangle', stats, { name: 'Line', width: 1, height: 60 }); }
    const cards = put('frame', root, { name: 'Cards', height: 500, sizeX: 'fill', layout: row(24, [80, 120, 80, 120]) });
    for (let i = 0; i < 3; i++) { const c = put('frame', cards, { name: `Card ${i}`, height: 360, sizeX: 'fill', layout: col(12, [28, 28, 28, 28]) }); words(c, 'Judul fitur', 28); }
    return { root };
  });
  let made = '';
  const { nodes } = run(doc, (e) => { made = duplicateAsMobile(e, ids.root).id; }).doc;
  const get = (name) => named(nodes, made, name)[0];
  assert.deepEqual([get('Links').visible, get('Actions').visible, get('Menu').width], [false, true, 28]);
  assert.deepEqual([get('Stats').layout.mode, get('Stats').layout.columns, get('Line').visible], ['grid', 2, false]);
  assert.ok(near(get('Stat 2,4 jt').y, get('Stat 68%').y) && get('Stat 4,8/5').y > get('Stat 68%').y + 50);
  const cards = [0, 1, 2].map((i) => get(`Card ${i}`));
  assert.ok(cards.every((c) => c.width === 350 && c.x === 20) && cards[1].y >= cards[0].y + 360);
  assert.ok(near(nodes[made].height, get('Cards').y + get('Cards').height));
});

test('copies carry where they were, and older copies without it still paste', () => {
  const { doc, ids } = start((e, p, put) => { const a = put('frame', p, { x: 100, y: 100 }); return { a, box: put('rectangle', a, { x: 5, y: 6 }) }; });
  const clip = copyNodes(doc.nodes, {}, [ids.box]);
  assert.deepEqual([clip.places[0].x, clip.places[0].y], [5, 6]);
  const { places: _p, ...old } = clip;
  const { doc: next, out } = run(doc, (e) => pasteNodes(e, old, ids.a, 'same-place'));
  assert.deepEqual([next.nodes[out[0]].x, next.nodes[out[0]].y], [5, 6]);
});
