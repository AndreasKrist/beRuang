import { createNode, newId, type Edit } from '../model/document';
import { IDENTITY, multiply, type Matrix } from '../model/geometry';
import type { DesignNode, Paint, VectorPath } from '../model/types';
import { boundsOfPaths, fromPathText, outlineOf, shapeFrom, transformPaths } from '../model/vector';

/** A drawing read from an SVG file: shapes and nested groups, in the file's own coordinates. */
interface Item { name: string; opacity: number; paths?: VectorPath[]; evenOdd?: boolean; fill?: Paint; stroke?: Paint; strokeWidth?: number; kids?: Item[] }
export interface SvgDrawing { width: number; height: number; items: Item[] }

const SKIP = new Set(['defs', 'clippath', 'mask', 'symbol', 'style', 'script', 'title', 'desc', 'metadata', 'text', 'image', 'filter', 'pattern', 'foreignobject']);
const MOST = 3000;

const size = (value: string | null, whole: number): number => {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? (value!.trim().endsWith('%') ? (n / 100) * whole : n) : 0;
};

function readTransform(text: string | null): Matrix {
  let m: Matrix = IDENTITY;
  for (const [, name, args] of (text ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = args.split(/[\s,]+/).filter(Boolean).map(Number);
    if (v.some((n) => !Number.isFinite(n))) continue;
    const r = ((v[0] ?? 0) * Math.PI) / 180;
    const turn: Matrix = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
    const step: Matrix | null = name === 'matrix' && v.length === 6 ? (v as Matrix)
      : name === 'translate' ? [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]
        : name === 'scale' ? [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]
          : name === 'rotate' ? (v.length > 2 ? multiply(multiply([1, 0, 0, 1, v[1], v[2]], turn), [1, 0, 0, 1, -v[1], -v[2]]) : turn)
            : name === 'skewX' ? [1, 0, Math.tan(r), 1, 0, 0] : name === 'skewY' ? [1, Math.tan(r), 0, 1, 0, 0] : null;
    if (step) m = multiply(m, step);
  }
  return m;
}

/** Any CSS color as #RRGGBB and opacity. The browser does the reading. */
function readColor(text: string, current: string): { color: string; alpha: number } | null {
  const value = text.trim().toLowerCase() === 'currentcolor' ? current : text.trim();
  if (!value || value === 'none' || value === 'transparent' || value.startsWith('url(')) return null;
  const pen = document.createElement('canvas').getContext('2d')!;
  pen.fillStyle = '#010203';
  pen.fillStyle = value;
  const out = pen.fillStyle;
  if (out === '#010203' && value !== '#010203') return null;
  if (out.startsWith('#')) return { color: out.toUpperCase(), alpha: 1 };
  const [r, g, b, a = 1] = (out.match(/[\d.]+/g) ?? []).map(Number);
  return { color: `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`.toUpperCase(), alpha: a };
}

type Style = Record<string, string>;
const INHERITED = ['fill', 'stroke', 'stroke-width', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'color'];

/** Simple class and tag rules; that covers what drawing programs write. */
function readSheet(root: Element): { selector: string; style: Style }[] {
  const text = [...root.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => selectors.split(',').map((s) => ({ selector: s.trim(), style: readStyle(body) })));
}
const readStyle = (text: string): Style => Object.fromEntries(text.split(';').map((d) => d.split(':')).filter((d) => d.length > 1)
  .map(([k, ...v]) => [k.trim(), v.join(':').replace('!important', '').trim()]));

/** Reads an SVG without ever putting it in the page, so nothing in it can run. Null when it isn't one. */
export function readSvg(text: string): SvgDrawing | null {
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.tagName.toLowerCase() !== 'svg' || parsed.querySelector('parsererror')) return null;
  const view = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const hasView = view.length === 4 && view.every(Number.isFinite) && view[2] > 0 && view[3] > 0;
  const width = size(root.getAttribute('width'), hasView ? view[2] : 300) || (hasView ? view[2] : 300);
  const height = size(root.getAttribute('height'), hasView ? view[3] : 150) || (hasView ? view[3] : 150);
  const fit = hasView ? Math.min(width / view[2], height / view[3]) : 1;
  const base: Matrix = hasView ? [fit, 0, 0, fit, (width - view[2] * fit) / 2 - view[0] * fit, (height - view[3] * fit) / 2 - view[1] * fit] : IDENTITY;
  const sheet = readSheet(root);
  let count = 0;

  const gradientColor = (ref: string, style: Style): Paint | undefined => {
    const id = /url\(\s*["']?#([^"')]+)/.exec(ref)?.[1];
    let el = id ? parsed.getElementById(id) : null;
    let stops = el?.querySelectorAll('stop');
    for (let i = 0; el && !stops?.length && i < 4; i++) {
      const link = el.getAttribute('href') ?? el.getAttribute('xlink:href');
      el = link ? parsed.getElementById(link.slice(1)) : null;
      stops = el?.querySelectorAll('stop');
    }
    const shape = id ? parsed.getElementById(id) : null;
    if (!stops?.length || !shape) return undefined;
    const read = [...stops].map((s) => {
      const own = { ...readStyle(s.getAttribute('style') ?? '') };
      const c = readColor(own['stop-color'] ?? s.getAttribute('stop-color') ?? '#000', style.color ?? '#000') ?? { color: '#000000', alpha: 0 };
      const alpha = c.alpha * parseFloat(own['stop-opacity'] ?? s.getAttribute('stop-opacity') ?? '1');
      return { offset: Math.min(1, Math.max(0, size(s.getAttribute('offset'), 1))), color: alpha < 1 ? `${c.color}${Math.round(alpha * 255).toString(16).padStart(2, '0').toUpperCase()}` : c.color };
    });
    if (read.length === 1) read.push({ ...read[0], offset: 1 });
    const at = (key: string, fallback: string) => size(shape.getAttribute(key) ?? fallback, 1);
    const angle = (Math.atan2(at('x2', '100%') - at('x1', '0'), -(at('y2', '0') - at('y1', '0'))) * 180) / Math.PI;
    return {
      id: newId(), visible: true, opacity: 1, stops: read, angle: Math.round(((angle % 360) + 360) % 360),
      type: shape.tagName.toLowerCase() === 'radialgradient' ? 'radial' : 'linear',
    };
  };
  const paint = (value: string | undefined, alpha: string | undefined, style: Style): Paint | undefined => {
    if (!value) return undefined;
    if (value.startsWith('url(')) return gradientColor(value, style);
    const c = readColor(value, style.color ?? '#000');
    return c ? { id: newId(), type: 'solid', color: c.color, opacity: Math.min(1, c.alpha * (parseFloat(alpha ?? '1') || 0)), visible: true } : undefined;
  };

  const read = (el: Element, above: Style, m: Matrix, depth: number): Item | null => {
    const tag = el.tagName.toLowerCase().replace(/^svg:/, '');
    if (SKIP.has(tag) || count > MOST || depth > 60) return null;
    const own: Style = {};
    for (const key of [...INHERITED, 'opacity', 'display', 'visibility']) { const v = el.getAttribute(key); if (v !== null) own[key] = v; }
    for (const rule of sheet) { try { if (el.matches(rule.selector)) Object.assign(own, rule.style); } catch { /* Not a selector. */ } }
    Object.assign(own, readStyle(el.getAttribute('style') ?? ''));
    if (own.display === 'none' || own.visibility === 'hidden') return null;
    const style: Style = { ...above };
    for (const key of INHERITED) if (own[key] && own[key] !== 'inherit') style[key] = own[key];
    const world = multiply(m, readTransform(el.getAttribute('transform')));
    const name = (el.getAttribute('id') ?? '').slice(0, 80);
    const opacity = Math.min(1, Math.max(0, parseFloat(own.opacity ?? '1')));
    const at = (key: string, whole = 100) => size(el.getAttribute(key), whole);

    if (tag === 'use') {
      const target = parsed.getElementById((el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '').slice(1));
      if (!target || target.contains(el)) return null;
      const moved = multiply(world, [1, 0, 0, 1, at('x'), at('y')]);
      if (target.tagName.toLowerCase() === 'symbol') {
        const kids = [...target.children].map((k) => read(k, style, moved, depth + 1)).filter((k): k is Item => !!k);
        return kids.length ? { name: name || 'Group', opacity, kids } : null;
      }
      const item = read(target, style, moved, depth + 1);
      return item && { ...item, opacity: item.opacity * opacity };
    }
    if (tag === 'g' || tag === 'a' || tag === 'svg' || tag === 'switch') {
      const kids = [...el.children].map((k) => read(k, style, world, depth + 1)).filter((k): k is Item => !!k);
      return kids.length ? { name: name || 'Group', opacity, kids } : null;
    }

    const box = (type: 'rectangle' | 'ellipse', x: number, y: number, w: number, h: number, r = 0): VectorPath[] => {
      if (w <= 0 || h <= 0) return [];
      const n = createNode(type, { parentId: '', order: '', width: w, height: h, radius: [r, r, r, r] });
      return transformPaths(outlineOf(n)!.paths, [1, 0, 0, 1, x, y]);
    };
    let paths: VectorPath[] = [];
    if (tag === 'path') paths = fromPathText(el.getAttribute('d') ?? '');
    else if (tag === 'rect') paths = box('rectangle', at('x'), at('y'), at('width', view[2]), at('height', view[3]), at('rx') || at('ry'));
    else if (tag === 'circle') paths = box('ellipse', at('cx') - at('r'), at('cy') - at('r'), at('r') * 2, at('r') * 2);
    else if (tag === 'ellipse') paths = box('ellipse', at('cx') - at('rx'), at('cy') - at('ry'), at('rx') * 2, at('ry') * 2);
    else if (tag === 'line') paths = [{ closed: false, points: [{ x: at('x1'), y: at('y1') }, { x: at('x2'), y: at('y2') }] }];
    else if (tag === 'polygon' || tag === 'polyline') {
      const v = (el.getAttribute('points') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      const points = Array.from({ length: Math.floor(v.length / 2) }, (_, i) => ({ x: v[i * 2], y: v[i * 2 + 1] })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
      if (points.length > 1) paths = [{ closed: tag === 'polygon', points }];
    }
    if (!paths.length) return null;
    const fill = tag === 'line' ? undefined : paint(style.fill ?? '#000', style['fill-opacity'], style);
    const stroke = paint(style.stroke, style['stroke-opacity'], style);
    if (!fill && !stroke) return null;
    count++;
    const scale = Math.sqrt(Math.abs(world[0] * world[3] - world[1] * world[2]));
    return {
      name: name || { path: 'Vector', rect: 'Rectangle', circle: 'Ellipse', ellipse: 'Ellipse', line: 'Line' }[tag] || 'Vector', opacity,
      paths: transformPaths(paths, world), evenOdd: style['fill-rule'] === 'evenodd', fill, stroke, strokeWidth: (parseFloat(style['stroke-width'] ?? '1') || 1) * scale,
    };
  };
  const items = [...root.children].map((k) => read(k, {}, base, 0)).filter((k): k is Item => !!k);
  return items.length ? { width, height, items } : null;
}

/** Adds a drawing as one group (or a single shape) with its top-left corner at x, y in the parent. */
export function placeSvg(edit: Edit, drawing: SvgDrawing, name: string, parentId: string, x: number, y: number): string {
  const put = (item: Item, parent: string): DesignNode | null => {
    const order = edit.topOrder(parent);
    if (item.kids) {
      const group = edit.insert(createNode('group', { parentId: parent, order, name: item.name, opacity: item.opacity, x: 0, y: 0, width: 1, height: 1 }));
      item.kids.forEach((k) => put(k, group.id));
      return group;
    }
    if (!item.paths || !Number.isFinite(boundsOfPaths(item.paths).width)) return null;
    const { shape, box } = shapeFrom(item.paths, item.evenOdd);
    return edit.insert(createNode('vector', {
      parentId: parent, order, name: item.name, opacity: item.opacity, ...box, vector: shape,
      fills: item.fill ? [item.fill] : [], strokes: item.stroke ? [item.stroke] : [], strokeWidth: item.strokeWidth ?? 1, strokeAlign: 'center',
    }));
  };
  const root = edit.insert(createNode('group', { parentId, order: edit.topOrder(parentId), name, x, y, width: 1, height: 1 }));
  drawing.items.forEach((i) => put(i, root.id));
  return root.id;
}
