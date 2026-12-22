import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { FILTERS, isAdvanced, NO_ADJUST, tidyAdjust } from '../src/design/model/adjust.ts';
import { BUILTIN_IMAGES } from '../src/design/model/builtinImages.ts';
import { createDocument, createNode, Edit, parseDocument, solid } from '../src/design/model/document.ts';
import { ELEMENTS, findElements, insertElement } from '../src/design/model/elements.ts';
import { needsPicture } from '../src/design/model/fallback.ts';
import { ICON_SETS, readIcons, searchIcons } from '../src/design/model/icons.ts';
import { fillWithImage, imagePaint, isWaiting, photoTarget, togglePlaceholder } from '../src/design/model/photos.ts';
import { findSizes, FRAME_SIZES, SIZE_GROUPS } from '../src/design/model/sizes.ts';
import { createDocumentFromTemplate, extractFrameTemplate } from '../src/design/model/templates.ts';
import { fromPathText } from '../src/design/model/vector.ts';

const read = (p) => fs.readFileSync(new URL(`../src/design/${p}`, import.meta.url), 'utf8');
const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };

test('filters: nothing set means no filters, and old files stay simple', () => {
  assert.equal(tidyAdjust({ ...NO_ADJUST, hue: 0 }), undefined);
  assert.deepEqual(tidyAdjust({ ...NO_ADJUST, exposure: 0.2 }), { exposure: 0.2, contrast: 0, saturation: 0 });
  assert.equal(isAdvanced({ exposure: 1, contrast: 1, saturation: 1 }), false);
  for (const { key } of FILTERS.slice(4).filter((f) => f.key !== 'saturation')) assert.equal(isAdvanced(tidyAdjust({ ...NO_ADJUST, [key]: 0.3 })), true, key);
});

test('filters: code export draws the layer as a picture only for filters CSS lacks', () => {
  const [doc, [plain, warm]] = start((e, page) => [{ exposure: 0.2, contrast: 0, saturation: 0 }, { ...NO_ADJUST, temperature: 0.4 }].map((adjust) => e.insert(createNode('rectangle', { parentId: page, order: e.topOrder(page), fills: [{ ...imagePaint('i'), adjust }] })).id));
  assert.equal(needsPicture(doc, doc.nodes[plain], 'code'), null);
  assert.equal(needsPicture(doc, doc.nodes[warm], 'code'), 'self');
  assert.equal(needsPicture(doc, doc.nodes[warm], 'svg'), 'self');
});

test('photos: filling a shape keeps crop, filters and effects of the picture it had', () => {
  const [doc, id] = start((e, page) => {
    const n = e.insert(createNode('ellipse', { parentId: page, order: 'V', fills: [solid('#FF0000')], placeholder: true })).id;
    assert.equal(isWaiting(e.nodes[n]), true);
    assert.equal(fillWithImage(e, n, 'one'), true);
    const [f] = e.nodes[n].fills;
    e.patch(n, { fills: [{ ...f, zoom: 2, panX: 0.3, adjust: { ...NO_ADJUST, hue: 0.5 } }] });
    fillWithImage(e, n, 'two');
    return n;
  });
  const [f, ...rest] = doc.nodes[id].fills;
  assert.equal(rest.length, 0);
  assert.deepEqual([f.imageId, f.zoom, f.panX, f.adjust.hue], ['two', 2, 0.3, 0.5]);
  assert.equal(isWaiting(doc.nodes[id]), false);
});

test('photos: a poster with layers is a place to drop on, not a picture frame', () => {
  const [doc, ids, page] = start((e, page) => {
    const poster = e.insert(createNode('frame', { parentId: page, order: 'V', width: 400, height: 400 })).id;
    const hole = e.insert(createNode('rectangle', { parentId: poster, order: 'V', x: 10, y: 10, width: 100, height: 100 })).id;
    const text = e.insert(createNode('text', { parentId: poster, order: 'W', x: 200, y: 10, width: 100, height: 40, text: 'hello' })).id;
    togglePlaceholder(e, [hole, text]);
    return { poster, hole, text };
  });
  assert.equal(photoTarget(doc.nodes, page, { x: 50, y: 50 }), ids.hole);
  assert.equal(photoTarget(doc.nodes, page, { x: 300, y: 300 }), null);
  assert.equal(doc.nodes[ids.hole].placeholder, true);
  assert.equal(doc.nodes[ids.text].placeholder, undefined);
});

test('sizes: unique, whole, in a known group, and found in both languages', () => {
  assert.equal(new Set(FRAME_SIZES.map((s) => s.id)).size, FRAME_SIZES.length);
  for (const s of FRAME_SIZES) {
    assert.ok(Number.isInteger(s.width) && Number.isInteger(s.height) && s.en && s.idn && SIZE_GROUPS.includes(s.group), s.id);
    if (s.group === 'social' || s.group === 'cover') assert.match(s.source, /^https:\/\//, s.id);
  }
  assert.ok(findSizes('kartu nama').some((s) => s.id === 'business-card'));
  assert.ok(findSizes('1080x1920').length >= 3);
  assert.deepEqual(findSizes('x').map((s) => s.id), ['x-post', 'x-header']);
});

test('icons: every icon of every set can be read and drawn', () => {
  for (const set of Object.keys(ICON_SETS)) {
    const icons = readIcons(read(`assets/icons/${set}.txt`));
    assert.ok(icons.length > 1000, set);
    // A small "m" at the start would move the whole stroke once joined to another.
    for (const i of icons) assert.ok(i.name && /^M/.test(i.d), `${set}/${i.name}`);
    for (const i of icons.filter((_, k) => k % 25 === 0)) assert.ok(fromPathText(i.d).length, `${set}/${i.name}`);
  }
  const lucide = readIcons(read('assets/icons/lucide.txt'));
  assert.equal(searchIcons(lucide, 'heart')[0].name, 'heart');
  assert.ok(searchIcons(lucide, 'kopi').some((i) => i.name === 'coffee'));
  assert.equal(searchIcons(lucide, 'zzzz').length, 0);
});

test('shapes: all of them become editable vectors, at the size asked for', () => {
  assert.equal(new Set(ELEMENTS.map((e) => e.id)).size, ELEMENTS.length);
  start((e, page) => {
    for (const el of ELEMENTS) {
      const n = e.nodes[insertElement(e, el, page, 0, 0, 200)];
      const parts = n.type === 'group' ? e.children(n.id) : [n];
      assert.equal(parts.length, el.parts.length, el.id);
      for (const p of parts) assert.ok(p.type === 'vector' && p.vector.paths.length && Number.isFinite(p.x + p.y + p.width + p.height) && p.width <= 230, el.id);
    }
  });
  assert.ok(findElements('bunga').length);
  assert.ok(ELEMENTS.filter((e) => e.group === 'frames').every((e) => e.parts.some((p) => p.photo)));
});

test('templates: 12 categories, both languages, only our own pictures', () => {
  const list = JSON.parse(read('templates/index.json'));
  assert.ok(list.length >= 40);
  assert.equal(new Set(list.map((t) => t.category)).size, 12);
  const assets = new Set(BUILTIN_IMAGES.map((b) => `asset:${b.asset}`));
  for (const t of list) {
    const file = JSON.parse(read(`templates/${t.id}.json`));
    const doc = parseDocument(file.doc);
    const nodes = Object.values(doc.nodes);
    assert.equal(nodes.length, Object.keys(file.doc.nodes).length, `${t.id}: every layer survives opening`);
    assert.ok(t.en && t.idn);
    for (const id of Object.keys(file.id)) assert.ok(doc.nodes[id]?.type === 'text' && file.id[id].trim(), `${t.id}/${id}`);
    for (const p of nodes.flatMap((n) => n.fills)) if (p.type === 'image') assert.ok(assets.has(p.imageId), t.id);
    for (const lang of ['', '.id']) assert.ok(fs.existsSync(new URL(`../src/design/templates/thumbs/${t.id}${lang}.webp`, import.meta.url)), t.id);
  }
});

test('templates: every design made from one is a design of its own', () => {
  const [doc, frame] = start((e, page) => e.insert(createNode('frame', { parentId: page, order: 'V', width: 10, height: 10 })).id);
  const tpl = extractFrameTemplate(doc, frame, 'Mine');
  const [a, b] = [createDocumentFromTemplate(tpl, 'A', 'Page 1'), createDocumentFromTemplate(tpl, 'B', 'Page 1')];
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.id, 'Page 1');
  assert.equal(Object.values(a.pages)[0].name, 'Page 1');
});
