import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocument, worldBounds } from '../src/design/model/document.ts';
import { addFigma, gradientLine, imageRefs } from '../src/design/model/figmaLayers.ts';
import { fillGroups, localNetwork } from '../src/design/model/network.ts';

/* Figma files, as its REST API sends them, turned into layers. The samples are written by hand after its documentation. */

const at = (x, y, deg = 0) => { const r = (deg * Math.PI) / 180; const [c, s] = [Math.cos(r), Math.sin(r)]; return [[c, -s, x], [s, c, y]]; };
/** A layer with the box Figma would give it, counted from the frame it is in. */
const layer = (type, id, x, y, w, h, more = {}) => ({ id, name: more.name ?? type, type, size: { x: w, y: h }, relativeTransform: at(x, y), ...more });
/** Fills in where everything is on the page. */
const placed = (n, ox = 0, oy = 0) => {
  const [x, y] = [ox + n.relativeTransform[0][2], oy + n.relativeTransform[1][2]];
  const inner = n.type === 'GROUP' ? [ox, oy] : [x, y];
  return { ...n, absoluteBoundingBox: n.absoluteBoundingBox ?? { x, y, width: n.size.x, height: n.size.y }, ...(n.children ? { children: n.children.map((k) => placed(k, ...inner)) } : {}) };
};
const red = { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } };
const bring = (nodes, { pages = false, images = new Map(), at: spot = { x: 0, y: 0 } } = {}) => {
  const base = createDocument('t');
  const out = addFigma(base, { roots: [{ page: 'Page 1', nodes }] }, { images, pageId: Object.keys(base.pages)[0], at: spot, pages });
  return { ...out, by: (name) => Object.values(out.doc.nodes).find((n) => n.name === name), all: Object.values(out.doc.nodes) };
};

test('frames, groups and shapes stand where they stood, with their looks', () => {
  const card = placed(layer('FRAME', '1:1', 500, 300, 400, 300, { name: 'Card', fills: [{ ...red, opacity: 0.5 }], cornerRadius: 12, clipsContent: true, opacity: 0.9, blendMode: 'MULTIPLY', strokes: [red], strokeWeight: 2, strokeAlign: 'INSIDE',
    effects: [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 10 }, { type: 'NOISE' }],
    children: [
      layer('GROUP', '1:2', 50, 60, 200, 100, { name: 'Pair', children: [
        layer('RECTANGLE', '1:3', 50, 60, 100, 100, { name: 'Box', fills: [red], rectangleCornerRadii: [1, 2, 3, 4], constraints: { horizontal: 'LEFT_RIGHT', vertical: 'BOTTOM' } }),
        layer('ELLIPSE', '1:4', 200, 60, 50, 50, { name: 'Pie', fills: [red], arcData: { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0.5 } }),
      ] }),
      layer('RECTANGLE', '1:5', 300, 200, 50, 50, { name: 'Hidden', visible: false, locked: true }),
      layer('SLICE', '1:6', 0, 0, 5, 5),
      layer('STICKY', '1:7', 0, 0, 5, 5),
    ] }));
  const { by, skipped, doc, ids, layers } = bring([card], { at: { x: 1000, y: 0 } });
  const frame = by('Card');
  assert.deepEqual(ids, [frame.id]);
  assert.deepEqual([frame.x, frame.y, frame.width, frame.radius, frame.clip, frame.opacity, frame.blendMode], [1000, 0, 400, [12, 12, 12, 12], true, 0.9, 'multiply']);
  assert.deepEqual([frame.fills[0].color, frame.fills[0].opacity, frame.strokeWidth, frame.strokeAlign], ['#FF0000', 0.5, 2, 'inside']);
  assert.deepEqual(frame.effects.map(({ type, y, blur, opacity }) => [type, y, blur, opacity]), [['drop-shadow', 4, 10, 0.25]]);
  const box = worldBounds(doc.nodes, by('Box').id);
  assert.deepEqual([box.x, box.y], [1050, 60], 'a layer in a group counts from the frame');
  assert.deepEqual([by('Box').radius, by('Box').constraints], [[1, 2, 3, 4], { h: 'left-right', v: 'bottom' }]);
  assert.deepEqual(by('Pie').arc, { start: 0, sweep: 180, innerRatio: 0.5 });
  assert.deepEqual([by('Hidden').visible, by('Hidden').locked], [false, true]);
  assert.deepEqual(skipped, { figEffect: 1, figSlice: 1, figWidget: 1 });
  assert.equal(layers, 5);
});

test('turned layers keep their middle, and lines and mirrored drawings are what they were', () => {
  const turned = { ...layer('RECTANGLE', '1', 0, 0, 100, 20, { name: 'Turned' }), relativeTransform: at(100, 100, 90), absoluteBoundingBox: { x: 80, y: 100, width: 20, height: 100 } };
  const mirrored = { ...layer('VECTOR', '2', 0, 0, 10, 10, { name: 'Mirrored', fills: [red], fillGeometry: [{ path: 'M0 0L10 0L0 10Z', windingRule: 'NONZERO' }] }), relativeTransform: [[-1, 0, 210], [0, 1, 200]], absoluteBoundingBox: { x: 200, y: 200, width: 10, height: 10 } };
  const { by, doc } = bring([turned, mirrored, { ...layer('LINE', '3', 0, 300, 80, 0, { name: 'Line', strokes: [red], strokeWeight: 3, strokeCap: 'LINE_ARROW' }), absoluteBoundingBox: { x: 0, y: 300, width: 80, height: 0 } }], { at: { x: 0, y: 100 } });
  const n = by('Turned');
  assert.deepEqual([n.rotation, n.width, n.height], [90, 100, 20]);
  const b = worldBounds(doc.nodes, n.id);
  assert.deepEqual([b.x, b.y, b.width, b.height].map(Math.round), [80, 100, 20, 100]);
  const m = worldBounds(doc.nodes, by('Mirrored').id);
  assert.deepEqual([m.x, m.y].map(Math.round), [200, 200]);
  assert.deepEqual([by('Line').type, by('Line').strokeWidth, by('Line').arrowEnd], ['line', 3, true]);
});

test('auto layout: direction, gaps, sizes that hug or fill, and what stays out of it', () => {
  const row = placed(layer('FRAME', '1', 0, 0, 320, 60, { name: 'Row', layoutMode: 'HORIZONTAL', itemSpacing: 8, paddingLeft: 10, paddingRight: 10, paddingTop: 5, paddingBottom: 5, primaryAxisAlignItems: 'SPACE_BETWEEN', counterAxisAlignItems: 'CENTER', layoutSizingVertical: 'HUG', children: [
    layer('RECTANGLE', '2', 10, 5, 50, 50, { name: 'A' }), layer('RECTANGLE', '3', 68, 5, 242, 50, { name: 'B', layoutSizingHorizontal: 'FILL' }), layer('RECTANGLE', '4', 300, 0, 20, 20, { name: 'Badge', layoutPositioning: 'ABSOLUTE' }),
  ] }));
  const grid = placed(layer('FRAME', '5', 0, 100, 100, 100, { name: 'Grid', layoutMode: 'GRID', gridColumnCount: 3, gridColumnGap: 4, gridRowGap: 6, children: [] }));
  const { by } = bring([row, grid]);
  assert.deepEqual(by('Row').layout, { direction: 'row', gap: 8, padding: [5, 10, 5, 10], justify: 'between', align: 'center', wrap: false });
  assert.deepEqual([by('Row').sizeY, by('B').sizeX, by('B').x, by('B').width, by('Badge').absolute, by('Badge').x], ['hug', 'fill', 68, 242, true, 300]);
  assert.deepEqual([by('Grid').layout.mode, by('Grid').layout.columns, by('Grid').layout.gap, by('Grid').layout.rowGap], ['grid', 3, 4, 6]);
});

test('text: the font, what differs inside it, and lists', () => {
  const words = placed(layer('TEXT', '1', 0, 0, 200, 40, { name: 'Words', characters: 'Hello big world', fills: [red], characterStyleOverrides: [0, 0, 0, 0, 0, 0, 7, 7, 7], styleOverrideTable: { 7: { fontWeight: 700, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1, a: 1 } }] } },
    style: { fontFamily: 'Inter', fontWeight: 400, fontSize: 20, lineHeightPx: 30, letterSpacing: 0.5, textAlignHorizontal: 'CENTER', textAlignVertical: 'BOTTOM', textCase: 'UPPER', textAutoResize: 'HEIGHT' } }));
  const { by } = bring([words, placed(layer('TEXT', '2', 0, 90, 200, 40, { name: 'List', characters: 'a\nb', lineTypes: ['ORDERED', 'ORDERED'], style: { fontSize: 10 } }))]);
  const n = by('Words');
  const { fontFamily, fontSize, lineHeight, align, verticalAlign, textCase, letterSpacing } = n.textStyle;
  assert.deepEqual([fontFamily, fontSize, lineHeight, align, verticalAlign, textCase, letterSpacing, n.textResize], ['Inter', 20, 1.5, 'center', 'bottom', 'upper', 0.5, 'auto-height']);
  assert.deepEqual(n.runs, [{ start: 6, end: 9, look: { fontWeight: 700, color: '#0000FF' } }]);
  assert.equal(by('List').textStyle.list, 'number');
});

test('drawings: areas with their own color, strokes without an inside, and boolean groups', () => {
  const two = layer('VECTOR', '1', 10, 10, 100, 50, { name: 'Two', fills: [red], strokes: [red], strokeWeight: 1, fillOverrideTable: { 3: { fills: [{ type: 'SOLID', color: { r: 0, g: 1, b: 0, a: 1 } }] } },
    fillGeometry: [{ path: 'M0 0L50 0L50 50L0 50Z', windingRule: 'NONZERO' }, { path: 'M50 0L100 0L100 50L50 50Z', windingRule: 'NONZERO', overrideID: 3 }] });
  const line = layer('VECTOR', '2', 0, 100, 100, 10, { name: 'Stroke', fills: [], strokes: [red], strokeWeight: 4, strokeGeometry: [{ path: 'M0 0L100 0L100 4L0 4Z' }] });
  const bool = layer('BOOLEAN_OPERATION', '3', 0, 200, 60, 40, { name: 'Cut', booleanOperation: 'SUBTRACT', fills: [red], children: [layer('RECTANGLE', '4', 0, 200, 40, 40), layer('RECTANGLE', '5', 20, 200, 40, 40)] });
  const { by, doc } = bring([two, line, bool].map((n) => placed(n)).map((n, i) => (i === 2 ? { ...n, children: n.children.map((k) => ({ ...k, absoluteBoundingBox: { x: k.relativeTransform[0][2], y: 200, width: 40, height: 40 } })) } : n)), { at: { x: 0, y: 10 } });
  const groups = fillGroups(localNetwork(by('Two')));
  assert.deepEqual(groups.map((g) => g.fills?.[0].color), [undefined, '#00FF00']);
  assert.deepEqual([by('Stroke').fills[0].color, by('Stroke').strokes.length, by('Stroke').height], ['#FF0000', 0, 4]);
  assert.equal(by('Cut').booleanOp, 'subtract');
  assert.deepEqual([worldBounds(doc.nodes, by('Cut').id).y, by('Cut').width], [200, 60]);
});

test('components: a copy stays linked with its changes, one that was rebuilt becomes plain layers', () => {
  const inner = (id, label, more = {}) => [layer('RECTANGLE', `${id}1:2`, 0, 0, 100, 40, { name: 'Back', fills: [red] }), layer('TEXT', `${id}1:3`, 10, 10, 60, 20, { name: 'Label', characters: label, style: { fontSize: 14, textAutoResize: 'NONE' }, ...more })];
  const main = placed(layer('COMPONENT', '1:1', 0, 0, 100, 40, { name: 'Button', children: inner('', 'Press') }));
  const copy = placed(layer('INSTANCE', '2:1', 200, 0, 100, 40, { name: 'Save', componentId: '1:1', children: inner('I2:1;', 'Save') }));
  const rebuilt = placed(layer('INSTANCE', '3:1', 400, 0, 100, 40, { name: 'Odd', componentId: '1:1', children: inner('I3:1;', 'Odd').slice(1) }));
  const moved = placed(layer('INSTANCE', '4:1', 600, 0, 100, 40, { name: 'Moved', componentId: '1:1', children: inner('I4:1;', 'Moved', { relativeTransform: at(40, 10) }) }));
  const { by, all, skipped, doc } = bring([main, copy, rebuilt, moved]);
  assert.equal(by('Button').component, true);
  assert.equal(by('Save').instanceOf, by('Button').id);
  const label = all.find((n) => n.text === 'Save');
  assert.deepEqual([label.source, label.overrides], [all.find((n) => n.text === 'Press').id, ['text']]);
  assert.deepEqual([by('Odd').instanceOf, by('Moved').instanceOf], [undefined, undefined]);
  assert.equal(worldBounds(doc.nodes, all.find((n) => n.text === 'Moved').id).x, 640, 'it stands where it stood in Figma');
  assert.equal(skipped.figInstance, 2);
});

test('variants: the names of a set become its choices', () => {
  const set = placed(layer('COMPONENT_SET', '1', 0, 0, 200, 40, { name: 'Button', children: [layer('COMPONENT', '2', 0, 0, 80, 40, { name: 'Size=Small, State=Default' }), layer('COMPONENT', '3', 100, 0, 100, 40, { name: 'Size=Large, State=Hover' })] }));
  const { by, all } = bring([set]);
  assert.equal(by('Button').variantSet, true);
  assert.deepEqual(all.filter((n) => n.variant).map((n) => n.variant), [{ Size: 'Small', State: 'Default' }, { Size: 'Large', State: 'Hover' }]);
});

test('pictures: found before the import, cropped as they were, and missed ones said so', () => {
  const photo = { type: 'IMAGE', imageRef: 'abc', scaleMode: 'STRETCH', imageTransform: [[0.5, 0, 0.5], [0, 0.5, 0]] };
  const nodes = [placed(layer('RECTANGLE', '1', 0, 0, 100, 100, { name: 'Photo', fills: [photo] })), placed(layer('RECTANGLE', '2', 0, 0, 100, 100, { name: 'Gone', fills: [{ type: 'IMAGE', imageRef: 'zzz', scaleMode: 'FILL' }] }))];
  assert.deepEqual(imageRefs(nodes), ['abc', 'zzz']);
  const { by, skipped, doc } = bring(nodes, { images: new Map([['abc', { id: 'img', width: 400, height: 400, name: 'p' }]]) });
  const [fill] = by('Photo').fills;
  assert.deepEqual([fill.type, fill.imageId, fill.fit, fill.zoom, fill.panX, fill.panY], ['image', 'img', 'fill', 2, 1, -1], 'the top right quarter');
  assert.ok(doc.images.img);
  assert.deepEqual([by('Gone').fills[0].type, skipped.figImage], ['solid', 1]);
});

test('gradients: along any line, with what falls outside cut off', () => {
  const stops = [{ offset: 0, color: '#000000' }, { offset: 1, color: '#FFFFFF' }];
  assert.deepEqual(gradientLine([{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }], stops, 100, 50), { angle: 180, stops });
  assert.deepEqual(gradientLine([{ x: 0, y: 0.5 }, { x: 0.5, y: 0.5 }], stops, 100, 50), { angle: 90, stops: [{ offset: 0, color: '#000000' }, { offset: 0.5, color: '#FFFFFF' }] });
  assert.deepEqual(gradientLine([{ x: -1, y: 0.5 }, { x: 1, y: 0.5 }], stops, 100, 50).stops, [{ offset: 0, color: '#808080' }, { offset: 1, color: '#FFFFFF' }]);
});

test('whole pages come as pages of their own, and strange data never breaks the import', () => {
  const { doc } = bring([placed(layer('FRAME', '1', 30, 40, 10, 10, { name: 'A' }))], { pages: true });
  assert.deepEqual(Object.values(doc.pages).map((p) => p.name), ['Page 1', 'Page 1']);
  assert.deepEqual([Object.values(doc.nodes)[0].x, Object.values(doc.nodes)[0].y], [30, 40]);
  const odd = bring([{ id: '1', type: 'FRAME' }, { id: '2', type: 'VECTOR', fillGeometry: [{ path: 'nonsense' }] }, { id: '3', type: 'TEXT', characters: null }, { id: '4', type: 'GROUP', children: [] }, { id: '5', type: 'RECTANGLE', size: { x: NaN, y: 4 }, fills: [{ type: 'WHAT' }] }]);
  assert.ok(odd.all.every((n) => [n.x, n.y, n.width, n.height].every(Number.isFinite)));
});

// ---------------------------------------------------------------- web pages

const { addWeb, readFamily, readGradient, readShadows, splitList } = await import('../src/design/model/webLayers.ts');
const color = (css) => { const m = /^rgba?\(([^)]+)\)$/.exec(css.trim()); if (/^#[0-9a-f]{6}$/i.test(css.trim())) return { color: css.trim().toUpperCase(), alpha: 1 }; if (!m) return null; const [r, g, b, a = 1] = m[1].split(',').map(Number); return a ? { color: `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase(), alpha: a } : null; };
const web = (tag, x, y, width, height, css = {}, kids = [], more = {}) => ({ name: tag, tag, x, y, width, height, css: { display: 'block', position: 'static', opacity: '1', ...css }, kids, ...more });
const words = (content, x, y, width, css = {}, lines = 1) => ({ ...web('text', x, y, width, 20 * lines), text: { content, runs: [], css: { 'font-size': '16px', 'line-height': '20px', color: 'rgb(0, 0, 0)', ...css }, lines } });
const blue = { 'background-color': 'rgb(38, 83, 245)' };
const bringWeb = (root) => { const base = createDocument('t'); const out = addWeb(base, root, { color, images: new Map(), pageId: Object.keys(base.pages)[0], at: { x: 0, y: 0 } }); return { ...out, by: (name) => Object.values(out.doc.nodes).find((n) => n.name === name), all: Object.values(out.doc.nodes) }; };

test('CSS values: gradients, shadows, lists and families', () => {
  assert.deepEqual(splitList('a, b(c, d), e'), ['a', 'b(c, d)', 'e']);
  const g = readGradient('linear-gradient(to right, rgb(255, 0, 0), rgb(0, 255, 0) 25%, rgba(0, 0, 255, 0.5))', color, 100, 50);
  assert.deepEqual([g.type, g.angle, g.stops], ['linear', 90, [{ color: '#FF0000', offset: 0 }, { color: '#00FF00', offset: 0.25 }, { color: '#0000FF80', offset: 1 }]]);
  assert.deepEqual(readGradient('linear-gradient(rgb(0, 0, 0), rgb(9, 9, 9), rgb(1, 1, 1))', color, 10, 10).stops.map((s) => s.offset), [0, 0.5, 1]);
  assert.equal(readGradient('linear-gradient(to top right, rgb(0, 0, 0), rgb(1, 1, 1))', color, 100, 100).angle, 45);
  assert.equal(readGradient('radial-gradient(circle at center, rgb(0, 0, 0), rgb(1, 1, 1))', color, 10, 10).type, 'radial');
  assert.equal(readGradient('repeating-linear-gradient(rgb(0, 0, 0), rgb(1, 1, 1))', color, 10, 10), null);
  const [under, top] = readShadows('rgba(0, 0, 0, 0.1) 0px 4px 6px -1px, rgb(255, 0, 0) 1px 2px 3px 0px inset', color);
  assert.deepEqual([under.type, under.x, under.y, under.blur, top.type, top.y, top.blur, top.opacity], ['inner-shadow', 1, 2, 3, 'drop-shadow', 4, 6, 0.1]);
  assert.deepEqual([readFamily('"Plus Jakarta Sans", sans-serif'), readFamily('system-ui, Arial'), readFamily('Georgia, serif')], ['Plus Jakarta Sans', 'Inter', 'Lora']);
});

test('a flex row becomes auto layout with the same places, and its text keeps its look', () => {
  const row = web('nav', 0, 0, 400, 60, { ...blue, display: 'flex', 'flex-direction': 'row', 'column-gap': '12px', 'align-items': 'center', 'justify-content': 'flex-start', 'padding-left': '20px', 'padding-right': '20px', 'padding-top': '10px', 'padding-bottom': '10px' }, [
    web('logo', 20, 10, 40, 40, blue), web('box', 72, 20, 268, 20, { ...blue, 'flex-grow': '1' }), words('Sign in', 352, 20, 28, { 'font-weight': '700', color: 'rgb(255, 255, 255)' }),
  ]);
  const { by, all } = bringWeb(web('page', 0, 0, 400, 300, blue, [row]));
  const nav = by('nav');
  assert.deepEqual(nav.layout, { direction: 'row', gap: 12, padding: [10, 20, 10, 20], justify: 'start', align: 'center', wrap: false });
  assert.deepEqual([by('box').sizeX, by('box').x, by('box').width, nav.sizeY], ['fill', 72, 268, 'hug']);
  const text = all.find((n) => n.type === 'text');
  assert.deepEqual([text.text, text.textStyle.fontWeight, text.fills[0].color, text.textStyle.lineHeight, text.textResize], ['Sign in', 700, '#FFFFFF', 1.25, 'auto-width']);
});

test('a stack with equal room between becomes a column, one that is uneven keeps its places', () => {
  const stack = (gaps) => { let y = 0; return web('stack', 0, 0, 300, 400, blue, gaps.map((g, i) => { const k = web(`k${i}`, 0, y, 300, 40, blue); y += 40 + g; return k; })); };
  const even = bringWeb(web('page', 0, 0, 300, 400, blue, [stack([16, 16, 16])]));
  assert.deepEqual([even.by('stack').layout?.direction, even.by('stack').layout?.gap, even.by('k1').sizeX, even.by('k2').y], ['column', 16, 'fill', 112]);
  const uneven = bringWeb(web('page', 0, 0, 300, 400, blue, [stack([5, 60, 0])]));
  assert.deepEqual([uneven.by('stack').layout, uneven.by('k1').y, uneven.by('k2').y], [undefined, 45, 145]);
});

test('boxes: borders, corners, order from z-index, and wrappers that show nothing are left out', () => {
  const sides = (w) => Object.fromEntries(['top', 'right', 'bottom', 'left'].flatMap((s, i) => [[`border-${s}-width`, `${w[i]}px`], [`border-${s}-style`, w[i] ? 'solid' : 'none'], [`border-${s}-color`, 'rgb(255, 0, 0)']]));
  const { by, all } = bringWeb(web('page', 0, 0, 300, 300, blue, [
    web('front', 0, 0, 50, 50, { ...blue, position: 'absolute', 'z-index': '3' }), web('line', 0, 100, 100, 50, sides([0, 0, 2, 0])),
    web('wrap', 0, 200, 100, 50, {}, [web('inner', 0, 200, 100, 50, {}, [web('round', 0, 200, 40, 40, { ...blue, ...Object.fromEntries(['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => [`border-${c}-radius`, '50%'])) })])]),
    web('empty', 0, 280, 100, 10),
  ]));
  assert.deepEqual([by('wrap'), by('inner'), by('empty')], [undefined, undefined, undefined]);
  assert.deepEqual(by('round').radius, [20, 20, 20, 20]);
  assert.deepEqual([by('line').strokeSides, by('line').strokes[0].color, by('line').fills], [[0, 0, 2, 0], '#FF0000', []]);
  const top = all.filter((n) => n.parentId === by('page').id).sort((a, b) => (a.order < b.order ? -1 : 1)).at(-1);
  assert.equal(top.name, 'front');
});
