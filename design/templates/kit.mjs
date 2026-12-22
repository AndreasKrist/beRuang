// A short way to write templates. Everything goes through the same commands as the editor.
import fs from 'node:fs';
import { builtinEntry } from '../../src/design/model/builtinImages.ts';
import { createDocument, createNode, Edit, newId, solid } from '../../src/design/model/document.ts';
import { drawPath } from '../../src/design/model/drawPath.ts';
import { ELEMENTS, insertElement } from '../../src/design/model/elements.ts';
import { readIcons } from '../../src/design/model/icons.ts';

const icons = new Map(readIcons(fs.readFileSync(new URL('../../src/design/assets/icons/lucide.txt', import.meta.url), 'utf8')).map((i) => [i.name, i]));
const both = (words) => (Array.isArray(words) ? words : [words, words]);
export const grad = (angle, ...colors) => ({ id: newId(), type: 'linear', angle, opacity: 1, visible: true, stops: colors.map((color, i) => ({ offset: i / (colors.length - 1), color })) });
const paint = (fill) => (fill === null ? [] : Array.isArray(fill) ? fill.flatMap(paint) : [typeof fill === 'string' ? solid(fill) : fill]);
const drop = (y, blur, opacity, color = '#16161A') => ({ id: newId(), type: 'drop-shadow', visible: true, color, opacity, x: 0, y, blur });

export function make(id, category, name, width, height, background, draw) {
  const doc = createDocument(name[0], `template-${id}`);
  const e = new Edit(doc);
  const root = e.insert(createNode('frame', { parentId: Object.keys(doc.pages)[0], order: 'V', name: name[0], width, height, fills: paint(background) })).id;
  const idTexts = {};
  let home = root;
  const add = (type, props) => e.insert(createNode(type, { parentId: home, order: e.topOrder(home), ...props })).id;
  const extra = ({ r = 0, rot, o, stroke, sw = 2, shadow, blend, name: n, align, dash, constraints, grow, stretch } = {}) => ({
    radius: Array.isArray(r) ? r : [r, r, r, r], ...(rot ? { rotation: rot } : {}), ...(o !== undefined ? { opacity: o } : {}), ...(blend ? { blendMode: blend } : {}), ...(n ? { name: n } : {}),
    ...(stroke ? { strokes: [solid(stroke)], strokeWidth: sw, strokeAlign: align ?? 'inside' } : {}), ...(dash ? { strokeDash: dash } : {}),
    ...(shadow ? { effects: [shadow === true ? drop(8, 24, 0.14) : drop(...shadow)] } : {}), ...(constraints ? { constraints } : {}), ...(grow ? { sizeX: 'fill' } : {}), ...(stretch ? { sizeY: 'fill' } : {}),
  });
  const d = {
    e, root, W: width, H: height,
    rect: (x, y, w, h, fill, more) => add('rectangle', { x, y, width: w, height: h, fills: paint(fill), ...extra(more) }),
    oval: (x, y, w, h, fill, more) => add('ellipse', { x, y, width: w, height: h, fills: paint(fill), ...extra(more) }),
    star: (x, y, size, fill, { sides = 5, ratio = 0.45, ...more } = {}) => add('polygon', { x, y, width: size, height: size, sides, starRatio: ratio, fills: paint(fill), ...extra(more) }),
    line: (x1, y1, x2, y2, color, w = 2, more) => add('line', { x: (x1 + x2) / 2 - Math.hypot(x2 - x1, y2 - y1) / 2, y: (y1 + y2) / 2, width: Math.hypot(x2 - x1, y2 - y1), height: 0, rotation: Math.round((Math.atan2(y2 - y1, x2 - x1) * 18000) / Math.PI) / 100, strokes: [solid(color)], strokeWidth: w, ...(more?.dash ? { strokeDash: more.dash } : {}) }),
    text(x, y, w, words, { f = 'DM Sans', s = 24, w: weight = 400, c = '#16161A', a = 'left', lh = 1.25, ls = 0, up, rot, it, name: n, tags, o, grow, runs, auto, blend } = {}) {
      const [en, idn] = both(words);
      const lines = en.split('\n').length;
      const node = add('text', {
        x, y, width: w ?? 100, height: Math.round(s * lh * lines), text: en, textResize: auto || w === null ? 'auto-width' : 'auto-height', fills: paint(c), ...extra({ rot, o, name: n, grow, blend }),
        ...(runs ? { runs } : {}),
        textStyle: { fontFamily: f, fontSize: s, fontWeight: weight, lineHeight: lh, letterSpacing: ls, align: a, italic: !!it, ...(up ? { textCase: 'upper' } : {}), ...(tags ? { openType: { tags } } : {}) },
      });
      if (idn !== en) idTexts[node] = idn;
      return node;
    },
    photo: (x, y, w, h, { tint = '#DDD6C8', shape = 'rectangle', ...more } = {}) => add(shape, { x, y, width: w, height: h, fills: paint(tint), placeholder: true, ...extra({ name: 'Image', ...more }) }),
    tex(asset, x, y, w, h, { blend = 'multiply', o = 1, ...more } = {}) {
      const image = builtinEntry(asset);
      e.images = { ...e.images, [image.id]: image };
      return add('rectangle', { x, y, width: w, height: h, fills: [{ id: newId(), type: 'image', imageId: image.id, fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }], ...extra({ blend, o, name: 'Texture', ...more }) });
    },
    icon(name, x, y, size, color, w = 2) {
      const icon = icons.get(name);
      if (!icon) throw new Error(`no icon ${name}`);
      return drawPath(e, icon.d, home, x, y, size / 24, { name, fills: [], strokes: [solid(color)], strokeWidth: (w * size) / 24, strokeCap: 'round', strokeJoin: 'round' });
    },
    el(name, x, y, size, { fill, fills, ...more } = {}) {
      const element = ELEMENTS.find((k) => k.id === name);
      if (!element) throw new Error(`no element ${name}`);
      const made = insertElement(e, element, home, x, y, size);
      const parts = e.nodes[made].type === 'group' ? e.children(made) : [e.nodes[made]];
      (fills ?? (fill ? [fill] : [])).forEach((c, i) => { const p = parts[i]; if (!p || c === null) return; e.patch(p.id, p.fills.length ? { fills: paint(c) } : { strokes: paint(c) }); });
      const { radius: _r, ...look } = extra(more);
      if (Object.keys(look).length) e.patch(made, look);
      return made;
    },
    group(name, fn) { const old = home; const g = add('group', { name }); home = g; fn(); home = old; return g; },
    frame(x, y, w, h, fill, more, fn) { const old = home; const g = add('frame', { x, y, width: w, height: h, fills: paint(fill), clip: more?.clip ?? true, ...extra(more) }); home = g; fn(); home = old; return g; },
    /** An auto layout: `dir` is row or column. */
    flow(x, y, w, h, { dir = 'column', gap = 12, pad = 0, justify = 'start', align = 'start', wrap = false, fill = null, hugX, hugY, ...more }, fn) {
      const old = home;
      const p = Array.isArray(pad) ? pad : [pad, pad, pad, pad];
      const g = add('frame', { x, y, width: w ?? 100, height: h ?? 100, fills: paint(fill), clip: false, layout: { direction: dir, gap, padding: p, justify, align, wrap }, ...(w === null || hugX ? { sizeX: 'hug' } : {}), ...(h === null || hugY ? { sizeY: 'hug' } : {}), ...extra(more) });
      home = g; fn(); home = old;
      return g;
    },
  };
  draw(d);
  return { id, category, name, width, height, doc: e.finish(), root, idTexts };
}
