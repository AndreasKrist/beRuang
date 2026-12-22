import { builtinEntry } from '../../src/design/model/builtinImages.ts';
import { maskTogether, setText } from '../../src/design/model/commands.ts';
import { createDocument, createNode, Edit, newId, solid } from '../../src/design/model/document.ts';
import { styleRange } from '../../src/design/model/richText.ts';
import { tidyWarp } from '../../src/design/model/warp.ts';

/*
 * The "Ethereal Swans" poster, built with the same commands the editor uses. It is the first built-in
 * template and, in tests/design-completeness.test.mjs, the check that all of its techniques work together.
 */

const picture = (asset, more = {}) => ({ id: newId(), type: 'image', imageId: `asset:${asset}`, fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true, ...more });
const PAPER = '#F1EADC';
const INK = '#23253A';
export const PHRASES = {
  title: { en: 'Ethereal\nSwans', id: 'Angsa\nSunyi' },
  note: { en: 'a quiet morning on the lake,\nfolded and kept', id: 'pagi yang tenang di danau,\ndilipat lalu disimpan' },
  date: { en: 'open air exhibition · 12 May', id: 'pameran terbuka · 12 Mei' },
  side: { en: 'paper & water', id: 'kertas & air' },
};

export function etherealSwans(lang = 'en') {
  const doc = createDocument('Ethereal Swans', 'template-ethereal-swans');
  const [pageId] = Object.keys(doc.pages);
  const e = new Edit(doc);
  for (const asset of ['photo-swan-lake', 'texture-folded-paper', 'texture-paper']) { const image = builtinEntry(asset); e.images = { ...e.images, [image.id]: image }; }
  const W = 1123;
  const H = 1587;
  const frame = e.insert(createNode('frame', { parentId: pageId, order: 'V', name: 'Ethereal Swans', width: W, height: H, fills: [solid('#3A3B4A')] })).id;
  const add = (type, props) => e.insert(createNode(type, { parentId: frame, order: e.topOrder(frame), ...props })).id;

  // The lake, and the same lake upside down above it: both meet at the water line, so the holes always show one scene.
  const photo = { x: -70, width: 1262, height: 841, constraints: { h: 'scale', v: 'scale' } };
  add('rectangle', { ...photo, name: 'Lake above', y: 772 - 841, fills: [picture('photo-swan-lake', { flipY: true })] });
  add('rectangle', { ...photo, name: 'Swan on the lake', y: 772, fills: [picture('photo-swan-lake')] });

  // A folded sheet over the top half, seen a little from the side.
  const sheet = add('rectangle', {
    name: 'Folded paper', x: -40, y: -40, width: W + 80, height: 900,
    fills: [solid(PAPER), picture('texture-folded-paper', { blendMode: 'multiply', opacity: 0.95 })],
    effects: [{ id: newId(), type: 'drop-shadow', visible: true, color: '#12131C', opacity: 0.45, x: 0, y: 14, blur: 36 }],
    warp: tidyWarp({ cols: 2, rows: 2, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -0.01, y: 1.02 }, { x: 1.03, y: 0.93 }] }),
  });

  // Six stars cut through the sheet: selected together they are one mask, turned around so it hides instead of shows.
  const holes = [[70, 70, 150, -12], [872, 66, 180, 14], [470, 44, 78, 28], [62, 600, 196, 8], [470, 700, 112, -18], [838, 580, 216, -6]].map(([x, y, size, rotation], i) =>
    add('polygon', { name: `Star ${i + 1}`, x, y, width: size, height: size, rotation, sides: 5, starRatio: 0.42, fills: [solid('#FFFFFF')] }));
  const [group] = maskTogether(e, [sheet, ...holes]);
  e.patch(group, { name: 'Cut paper' });
  const mask = e.children(group).find((n) => n.mask);
  e.patch(mask.id, { maskInvert: true, name: 'Stars' });

  // The pieces that fell out, floating on the water.
  [[90, 1010, 76, 20], [980, 930, 60, -14], [120, 1330, 118, -8], [900, 1300, 96, 24], [1010, 1440, 52, 10]].forEach(([x, y, size, rotation], i) =>
    add('polygon', {
      name: `Paper star ${i + 1}`, x, y, width: size, height: size, rotation, sides: 5, starRatio: 0.42,
      fills: [solid(PAPER), picture('texture-paper', { blendMode: 'multiply' })],
      effects: [{ id: newId(), type: 'drop-shadow', visible: true, color: '#12131C', opacity: 0.4, x: 0, y: 5, blur: 10 }],
    }));

  const text = (name, words, props, style) => add('text', { name, text: words, textResize: 'fixed', fills: [solid(INK)], ...props, textStyle: style });
  const title = text('Title', '', { x: 60, y: 232, width: 1003, height: 450 }, { fontFamily: 'Style Script', fontSize: 236, lineHeight: 0.94, align: 'center' });
  setText(e, title, PHRASES.title[lang]);
  // Long tails on the first letters only.
  const words = PHRASES.title[lang];
  const second = words.indexOf('\n') + 1;
  for (const at of [0, second]) e.patch(title, { runs: styleRange(e.nodes[title], at, at + 1, { openType: { tags: { swsh: 1 } } }) });
  text('Note', PHRASES.note[lang], { x: 566, y: 132, width: 300, height: 74, rotation: -3 }, { fontFamily: 'Caveat', fontSize: 30, lineHeight: 1.1, fontWeight: 500 });
  text('Side note', PHRASES.side[lang], { x: 880, y: 516, width: 200, height: 40, rotation: 7 }, { fontFamily: 'Caveat', fontSize: 30, lineHeight: 1.2, fontWeight: 500 });
  text('Date', PHRASES.date[lang], { x: 262, y: 1506, width: 600, height: 44, fills: [solid(PAPER)] }, { fontFamily: 'Caveat', fontSize: 34, lineHeight: 1.2, fontWeight: 500, align: 'center' });
  return { doc: e.finish(), frame, title, sheet, group, mask: mask.id };
}
