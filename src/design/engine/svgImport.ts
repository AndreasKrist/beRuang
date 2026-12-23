import { createNode, newId, type Edit } from '../model/document';
import { applyTo, IDENTITY, multiply, type Matrix } from '../model/geometry';
import { dataImageToBlob, parseSvgFontFamily, parseSvgFontWeight, parseSvgImageFit, parseSvgTextAlign, readSvgPieces, sanitizeSvgImageHref, type SvgTextSource } from '../model/svgImportHelpers';
import { cropTo } from '../model/crop';
import type { BlendMode, DesignImage, DesignNode, Effect, ImageFit, Paint, TextRun, VectorPath } from '../model/types';
import { boundsOfPaths, fromPathText, outlineOf, shapeFrom, transformPaths } from '../model/vector';

interface SvgTextItem {
  content: string;
  x: number;
  y: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  decoration: 'none' | 'underline' | 'line-through';
  rotation: number;
  runs?: TextRun[];
}

interface SvgImageItem {
  href: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fit: ImageFit;
  rotation: number;
}

/** A drawing read from an SVG file: shapes, editable text, images, and nested groups, in the file's own coordinates. */
interface Item {
  name: string;
  opacity: number;
  paths?: VectorPath[];
  evenOdd?: boolean;
  text?: SvgTextItem;
  image?: SvgImageItem;
  fill?: Paint;
  stroke?: Paint;
  strokeWidth?: number;
  kids?: Item[];
  /** Shows only inside this box, like a frame. In the file's own coordinates. */
  clip?: { x: number; y: number; width: number; height: number };
  /** A picture inside the shape, and where it lies as parts of the shape's box. */
  photo?: { href: string; x: number; y: number; width: number; height: number };
  effects?: Effect[];
  blend?: BlendMode;
  /** Only decides where the ones after it show. */
  mask?: 'alpha' | 'luminance';
}
export interface SvgDrawing { width: number; height: number; items: Item[] }

const SKIP = new Set(['defs', 'clippath', 'mask', 'symbol', 'style', 'script', 'title', 'desc', 'metadata', 'filter', 'pattern', 'foreignobject']);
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
export function readColor(text: string, current: string): { color: string; alpha: number } | null {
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
const INHERITED = [
  'fill', 'stroke', 'stroke-width', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'color',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'text-decoration',
];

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

  /** What an element says about itself, by attribute, stylesheet and `style`, the last one winning. */
  const ownStyle = (el: Element): Style => {
    const own: Style = {};
    for (const key of [...INHERITED, 'opacity', 'display', 'visibility', 'filter', 'mask', 'clip-path', 'mix-blend-mode']) { const v = el.getAttribute(key); if (v !== null) own[key] = v; }
    for (const rule of sheet) { try { if (el.matches(rule.selector)) Object.assign(own, rule.style); } catch { /* Not a selector. */ } }
    return Object.assign(own, readStyle(el.getAttribute('style') ?? ''));
  };
  const inherit = (above: Style, own: Style): Style => {
    const style: Style = { ...above };
    for (const key of INHERITED) if (own[key] && own[key] !== 'inherit') style[key] = own[key];
    return style;
  };

  const linked = (ref: string | undefined, tag: string): Element | null => {
    const id = /url\(\s*["']?#([^"')]+)/.exec(ref ?? '')?.[1];
    const el = id ? parsed.getElementById(id) : null;
    return el?.tagName.toLowerCase() === tag ? el : null;
  };
  /** Shadows and blurs, as Figma and other drawing programs write them: shift, blur, then a color. */
  const readFilter = (ref: string | undefined, scale: number): Effect[] => {
    const filter = linked(ref, 'filter');
    if (!filter) return [];
    const out: Effect[] = [];
    let step = { x: 0, y: 0, blur: 0, inner: false, any: false };
    for (const fe of filter.children) {
      const tag = fe.tagName.toLowerCase();
      if (tag === 'fedropshadow') { const c = readColor(fe.getAttribute('flood-color') ?? '#000', '#000'); if (c) out.push({ id: newId(), type: 'drop-shadow', visible: true, color: c.color, opacity: size(fe.getAttribute('flood-opacity') ?? '1', 1), x: size(fe.getAttribute('dx'), 1) * scale, y: size(fe.getAttribute('dy'), 1) * scale, blur: size(fe.getAttribute('stdDeviation'), 1) * 2 * scale }); } else if (tag === 'feoffset') step = { ...step, x: size(fe.getAttribute('dx'), 1) * scale, y: size(fe.getAttribute('dy'), 1) * scale, any: true };
      else if (tag === 'fegaussianblur') {
        const blur = size(fe.getAttribute('stdDeviation'), 1) * 2 * scale;
        const from = fe.getAttribute('in') ?? '';
        if (/^(shape|SourceGraphic)$/.test(from) || (!from && filter.children.length === 1)) out.push({ id: newId(), type: 'layer-blur', visible: true, blur }); else if (!/Background/.test(from)) step = { ...step, blur, any: true };
      } else if (tag === 'fecomposite' && fe.getAttribute('operator') === 'arithmetic') step.inner = true;
      else if (tag === 'fecolormatrix') {
        const v = (fe.getAttribute('values') ?? '').trim().split(/[\s,]+/).map(Number);
        // The one that only makes everything solid comes before each shadow.
        if (v.length === 20 && v[18] <= 1 && step.any) {
          const channel = (n: number) => Math.round(Math.max(0, Math.min(1, n || 0)) * 255).toString(16).padStart(2, '0');
          out.push({ id: newId(), type: step.inner ? 'inner-shadow' : 'drop-shadow', visible: true, color: `#${channel(v[4])}${channel(v[9])}${channel(v[14])}`.toUpperCase(), opacity: v[18], x: step.x, y: step.y, blur: step.blur });
          step = { x: 0, y: 0, blur: 0, inner: false, any: false };
        }
      }
    }
    return out;
  };
  /** A fill that is a picture: a pattern with one image in it. */
  const readPhoto = (ref: string | undefined): Item['photo'] | null => {
    const pattern = linked(ref, 'pattern');
    if (!pattern) return null;
    const use = pattern.querySelector('use');
    const el = use ? parsed.getElementById((use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '').slice(1)) : pattern.querySelector('image');
    const href = el && sanitizeSvgImageHref(el.getAttribute('href') ?? el.getAttribute('xlink:href'));
    if (!el || !href) return null;
    const m = readTransform((use ?? el).getAttribute('transform'));
    const [w, h] = [size(el.getAttribute('width'), 1), size(el.getAttribute('height'), 1)];
    const unit = pattern.getAttribute('patternContentUnits') === 'objectBoundingBox';
    return unit && w && h ? { href, x: m[4], y: m[5], width: w * m[0], height: h * m[3] } : { href, x: 0, y: 0, width: 1, height: 1 };
  };

  /** What an element shows, with the clip, mask, shadows and mixing that are on the element itself. */
  const read = (el: Element, above: Style, m: Matrix, depth: number): Item | null => {
    const item = readBare(el, above, m, depth);
    if (!item) return null;
    const own = ownStyle(el);
    const world = multiply(m, readTransform(el.getAttribute('transform')));
    const scale = Math.sqrt(Math.abs(world[0] * world[3] - world[1] * world[2])) || 1;
    const effects = readFilter(own.filter, scale);
    if (effects.length) item.effects = effects;
    if (own['mix-blend-mode'] && own['mix-blend-mode'] !== 'normal') item.blend = own['mix-blend-mode'] as BlendMode;
    let out = item;
    const mask = linked(own.mask, 'mask');
    if (mask && depth < 50) {
      const shapes = [...mask.children].map((k) => read(k, {}, world, depth + 1)).filter((k): k is Item => !!k);
      const light = !/alpha/.test(readStyle(mask.getAttribute('style') ?? '')['mask-type'] ?? mask.getAttribute('mask-type') ?? '');
      if (shapes.length) out = { name: 'Mask', opacity: 1, kids: [{ ...(shapes.length === 1 ? shapes[0] : { name: 'Mask', opacity: 1, kids: shapes }), mask: light ? 'luminance' : 'alpha' }, out] };
    }
    const clip = linked(own['clip-path'], 'clippath');
    const rect = clip?.children.length === 1 && clip.children[0].tagName.toLowerCase() === 'rect' ? clip.children[0] : null;
    if (rect && !world[1] && !world[2]) {
      const by = multiply(world, readTransform(rect.getAttribute('transform')));
      const [w, h] = [size(rect.getAttribute('width'), view[2]), size(rect.getAttribute('height'), view[3])];
      const at = applyTo(by, { x: size(rect.getAttribute('x'), view[2]), y: size(rect.getAttribute('y'), view[3]) });
      if (w > 0 && h > 0 && !by[1]) out = { name: out.name, opacity: 1, kids: out.kids && !out.effects && !out.blend && out.opacity === 1 ? out.kids : [out], clip: { x: at.x, y: at.y, width: w * by[0], height: h * by[3] } };
    }
    return out;
  };
  const readBare = (el: Element, above: Style, m: Matrix, depth: number): Item | null => {
    const tag = el.tagName.toLowerCase().replace(/^svg:/, '');
    if (SKIP.has(tag) || count > MOST || depth > 60) return null;
    const own = ownStyle(el);
    if (own.display === 'none' || own.visibility === 'hidden') return null;
    const style = inherit(above, own);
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

    const scale = Math.sqrt(Math.abs(world[0] * world[3] - world[1] * world[2])) || 1;
    const rotation = Math.round(((Math.atan2(world[1], world[0]) * 180) / Math.PI) * 100) / 100;

    if (tag === 'text') {
      const preserve = el.getAttribute('xml:space') === 'preserve' || /pre/.test(own['white-space'] ?? '');
      const { content, x, y, pieces } = readSvgPieces(el as unknown as SvgTextSource, preserve);
      const baseX = size(x, view[2]);
      const baseY = size(y, view[3]);
      if (!content.trim()) return null;
      const letters = (s: Style, from: number) => {
        const em = /^[\d.]+(em|%)$/.exec((s['font-size'] ?? '').trim());
        const line = (s['text-decoration'] ?? '').toLowerCase();
        // A size in em or % counts from the text around it.
        const px = em ? (parseFloat(s['font-size']) / (em[1] === '%' ? 100 : 1)) * from : parseFloat(s['font-size'] ?? '16') || 16;
        return {
          fontFamily: parseSvgFontFamily(s['font-family']), fontWeight: parseSvgFontWeight(s['font-weight']), italic: /italic|oblique/i.test(s['font-style'] ?? ''),
          fontSize: Math.round(Math.max(1, px * scale) * 100) / 100, letterSpacing: Math.round((parseFloat(s['letter-spacing'] ?? '0') || 0) * scale * 100) / 100,
          decoration: line.includes('underline') ? 'underline' as const : line.includes('line-through') ? 'line-through' as const : 'none' as const,
        };
      };
      const plain = letters(style, 16);
      const align = parseSvgTextAlign(style['text-anchor']);
      const fill = paint(style.fill ?? '#000', style['fill-opacity'], style);
      const stroke = paint(style.stroke, style['stroke-opacity'], style);
      // Words in a <tspan> can look different from the rest.
      const runs = pieces.flatMap(({ start, end, path }): TextRun[] => {
        if (!path.length) return [];
        const last = path.reduce((s, part) => inherit(s, ownStyle(part as unknown as Element)), style);
        const look = letters(last, plain.fontSize / scale);
        const ink = last.fill !== style.fill ? paint(last.fill, undefined, last) : undefined;
        const change = Object.fromEntries(Object.entries(look).filter(([key, value]) => value !== plain[key as keyof typeof plain])) as TextRun['look'];
        if (ink?.type === 'solid' && !(fill?.type === 'solid' && fill.color === ink.color)) change.color = ink.color;
        return Object.keys(change).length ? [{ start, end, look: change }] : [];
      });
      const pos = applyTo(world, { x: baseX, y: baseY - (parseFloat(style['font-size'] ?? '16') || 16) * 0.85 });
      count++;
      return {
        name: name || content.trim().split('\n')[0].slice(0, 60) || 'Text',
        opacity,
        fill,
        stroke,
        strokeWidth: (parseFloat(style['stroke-width'] ?? '1') || 1) * scale,
        text: {
          content,
          x: Math.round(pos.x * 100) / 100,
          y: Math.round(pos.y * 100) / 100,
          ...plain,
          align,
          rotation,
          ...(runs.length ? { runs } : {}),
        },
      };
    }

    if (tag === 'image') {
      const href = sanitizeSvgImageHref(el.getAttribute('href') ?? el.getAttribute('xlink:href'));
      const iw = at('width', view[2]);
      const ih = at('height', view[3]);
      if (!href || iw <= 0 || ih <= 0) return null;
      const ix = at('x', view[2]);
      const iy = at('y', view[3]);
      const topLeft = applyTo(world, { x: ix, y: iy });
      const sx = Math.hypot(world[0], world[1]) || 1;
      const sy = Math.hypot(world[2], world[3]) || 1;
      count++;
      return {
        name: name || 'Image',
        opacity,
        image: {
          href,
          x: Math.round(topLeft.x * 100) / 100,
          y: Math.round(topLeft.y * 100) / 100,
          width: Math.max(1, Math.round(iw * sx * 100) / 100),
          height: Math.max(1, Math.round(ih * sy * 100) / 100),
          fit: parseSvgImageFit(el.getAttribute('preserveAspectRatio')),
          rotation,
        },
      };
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
    const photo = readPhoto(style.fill);
    const fill = tag === 'line' || photo ? undefined : paint(style.fill ?? '#000', style['fill-opacity'], style);
    const stroke = paint(style.stroke, style['stroke-opacity'], style);
    if (!fill && !stroke && !photo) return null;
    count++;
    return {
      name: name || { path: 'Vector', rect: 'Rectangle', circle: 'Ellipse', ellipse: 'Ellipse', line: 'Line' }[tag] || 'Vector', opacity,
      paths: transformPaths(paths, world), evenOdd: style['fill-rule'] === 'evenodd', ...(photo ? { photo } : {}), fill, stroke, strokeWidth: (parseFloat(style['stroke-width'] ?? '1') || 1) * scale,
    };
  };
  const items = [...root.children].map((k) => read(k, {}, base, 0)).filter((k): k is Item => !!k);
  return items.length ? { width, height, items } : null;
}

/**
 * A picture the drawing links to. Loaded as an image, which the security policy allows from any https
 * address; reading it as data is only allowed from our own servers. Null when its server says no.
 */
export async function loadLinkedImage(href: string): Promise<Blob | null> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('image-unreachable'));
    setTimeout(() => reject(new Error('image-timeout')), 15_000);
  });
  img.src = href;
  await loaded;
  if (!img.naturalWidth || !img.naturalHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  canvas.getContext('2d')!.drawImage(img, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Collects and stores embedded (`data:image/...`) or linked (`https://...`) images inside an imported SVG. */
export async function resolveSvgImages(
  drawing: SvgDrawing,
  addImage: (file: File) => Promise<DesignImage | null>,
): Promise<Map<string, DesignImage>> {
  const hrefs = new Set<string>();
  const walk = (list: Item[]) => {
    for (const it of list) {
      if (it.image?.href) hrefs.add(it.image.href);
      if (it.photo?.href) hrefs.add(it.photo.href);
      if (it.kids) walk(it.kids);
    }
  };
  walk(drawing.items);
  const resolved = new Map<string, DesignImage>();
  let idx = 0;
  for (const href of hrefs) {
    if (resolved.size >= 24) break;
    try {
      const blob = href.startsWith('data:') ? dataImageToBlob(href) : await loadLinkedImage(href);
      if (!blob?.type.startsWith('image/')) continue;
      const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : blob.type.includes('gif') ? 'gif' : 'jpg';
      const file = new File([blob], `svg-image-${++idx}.${ext}`, { type: blob.type });
      const stored = await addImage(file);
      if (stored) resolved.set(href, stored);
    } catch {
      // Skip unreachable or CORS-blocked external images cleanly so the rest of the SVG still imports.
    }
  }
  return resolved;
}

/** Adds a drawing as one group (or a single shape) with its top-left corner at x, y in the parent. */
export function placeSvg(
  edit: Edit,
  drawing: SvgDrawing,
  name: string,
  parentId: string,
  x: number,
  y: number,
  resolvedImages?: Map<string, DesignImage>,
): string {
  if (resolvedImages) {
    for (const img of resolvedImages.values()) {
      if (!edit.images[img.id]) edit.images = { ...edit.images, [img.id]: img };
    }
  }
  const put = (item: Item, parent: string, ox = 0, oy = 0): DesignNode | null => {
    const made = putBare(item, parent, ox, oy);
    if (made && (item.effects || item.blend || item.mask)) edit.patch(made.id, { ...(item.effects ? { effects: item.effects } : {}), ...(item.blend ? { blendMode: item.blend } : {}), ...(item.mask ? { mask: true, ...(item.mask === 'luminance' ? { maskMode: 'luminance' as const } : {}) } : {}) });
    return made;
  };
  const putBare = (item: Item, parent: string, ox: number, oy: number): DesignNode | null => {
    const order = edit.topOrder(parent);
    if (item.kids && item.clip) {
      const { x: cx, y: cy, width, height } = item.clip;
      const frame = edit.insert(createNode('frame', { parentId: parent, order, name: item.name, opacity: item.opacity, x: cx - ox, y: cy - oy, width, height, fills: [], clip: true }));
      item.kids.forEach((k) => put(k, frame.id, cx, cy));
      return frame;
    }
    if (item.kids) {
      const group = edit.insert(createNode('group', { parentId: parent, order, name: item.name, opacity: item.opacity, x: 0, y: 0, width: 1, height: 1 }));
      item.kids.forEach((k) => put(k, group.id, ox, oy));
      return group;
    }
    if (item.text) {
      const t = item.text;
      const lines = t.content.split('\n');
      const maxLen = Math.max(1, ...lines.map((l) => l.length));
      const estW = Math.max(16, Math.round(maxLen * t.fontSize * 0.6));
      const estH = Math.max(16, Math.round(lines.length * t.fontSize * 1.25));
      const tx = t.align === 'center' ? t.x - estW / 2 : t.align === 'right' ? t.x - estW : t.x;
      return edit.insert(createNode('text', {
        parentId: parent,
        order,
        name: item.name,
        opacity: item.opacity,
        x: Math.round(tx - ox),
        y: Math.round(t.y - oy),
        width: estW,
        height: estH,
        rotation: t.rotation,
        text: t.content,
        ...(t.runs ? { runs: t.runs } : {}),
        textResize: 'auto-width',
        textStyle: {
          fontFamily: t.fontFamily,
          fontWeight: t.fontWeight,
          fontSize: t.fontSize,
          lineHeight: 1.25,
          letterSpacing: t.letterSpacing,
          align: t.align,
          verticalAlign: 'top',
          italic: t.italic,
          decoration: t.decoration,
        },
        fills: item.fill ? [item.fill] : [{ id: newId(), type: 'solid', color: '#16161A', opacity: 1, visible: true }],
        strokes: item.stroke ? [item.stroke] : [],
        strokeWidth: item.strokeWidth ?? 1,
      }));
    }
    if (item.image) {
      const im = item.image;
      const stored = resolvedImages?.get(im.href);
      return edit.insert(createNode('rectangle', {
        parentId: parent,
        order,
        name: item.name,
        opacity: item.opacity,
        x: Math.round(im.x - ox),
        y: Math.round(im.y - oy),
        width: im.width,
        height: im.height,
        rotation: im.rotation,
        fills: stored
          ? [{ id: newId(), type: 'image', imageId: stored.id, fit: im.fit, zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }]
          : [{ id: newId(), type: 'solid', color: '#D5CEBE', opacity: 1, visible: true }],
      }));
    }
    if (!item.paths || !Number.isFinite(boundsOfPaths(item.paths).width)) return null;
    const { shape, box } = shapeFrom(item.paths, item.evenOdd);
    return edit.insert(createNode('vector', {
      parentId: parent, order, name: item.name, opacity: item.opacity, ...box, x: box.x - ox, y: box.y - oy, vector: shape,
      fills: item.photo ? [photoFill(item.photo, box)] : item.fill ? [item.fill] : [], strokes: item.stroke ? [item.stroke] : [], strokeWidth: item.strokeWidth ?? 1, strokeAlign: 'center',
    }));
  };
  const photoFill = (p: NonNullable<Item['photo']>, box: { width: number; height: number }): Paint => {
    const stored = resolvedImages?.get(p.href);
    if (!stored) return { id: newId(), type: 'solid', color: '#D5CEBE', opacity: 1, visible: true };
    return { id: newId(), type: 'image', imageId: stored.id, opacity: 1, visible: true, ...cropTo({ x: p.x * box.width, y: p.y * box.height, width: p.width * box.width, height: p.height * box.height }, stored.width, stored.height, box.width, box.height) };
  };
  const root = edit.insert(createNode('group', { parentId, order: edit.topOrder(parentId), name, x, y, width: 1, height: 1 }));
  drawing.items.forEach((i) => put(i, root.id));
  return root.id;
}
