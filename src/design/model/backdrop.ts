import { contrastRatio, type ContrastResult } from './contrast.ts';
import { ancestorsOf, childrenOf, hasChildren, worldBounds, worldMatrix } from './document.ts';
import { applyTo, invert, localMatrix } from './geometry.ts';
import { covers } from './hit.ts';
import { piecesOf } from './richText.ts';
import { isPlainList } from './runs.ts';
import { unwarpPoint } from './warp.ts';
import type { DesignDocument, DesignNode, GradientPaint, Paint, Point } from './types.ts';

/*
 * What color is behind a layer, worked out from the layers themselves: every fill at a few spots, laid over each other
 * the way the canvas does it. A picture has no color that can be known from here, so that comes back as a doubt.
 */

/** Why a color can't be told for sure. */
export type Doubt = 'picture' | 'gradient' | 'blend';
/** Not premultiplied, all from 0 to 1. */
interface Pixel { r: number; g: number; b: number; a: number; doubt?: Doubt }
const CLEAR: Pixel = { r: 0, g: 0, b: 0, a: 0 };

function read(hex: string, opacity = 1): Pixel {
  const n = parseInt(hex.slice(1, 7), 16) || 0;
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: (hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1) * opacity };
}
const hexOf = (p: Pixel): string => `#${[p.r, p.g, p.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

function over(top: Pixel, under: Pixel): Pixel {
  if (top.a <= 0) return under;
  const a = top.a + under.a * (1 - top.a);
  const mix = (t: number, u: number) => (t * top.a + u * under.a * (1 - top.a)) / a;
  const doubt = top.a > 0.995 ? top.doubt : top.doubt ?? under.doubt;
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a, ...(doubt ? { doubt } : {}) };
}

const isGradient = (p: Paint): p is GradientPaint => 'stops' in p;

/** The color of a gradient at a spot of a layer, drawn the way the canvas does. */
function along(p: GradientPaint, n: DesignNode, q: Point): Pixel {
  const a = (p.angle * Math.PI) / 180;
  const [x, y] = [q.x - n.width / 2, q.y - n.height / 2];
  const at = p.type === 'linear' ? 0.5 + (x * Math.sin(a) - y * Math.cos(a)) / (Math.abs(n.width * Math.sin(a)) + Math.abs(n.height * Math.cos(a)) || 1) : p.type === 'angular' ? 0.5 : Math.hypot(x / (n.width || 1), y / (n.height || 1)) * 2;
  const stops = [...p.stops].sort((s, t) => s.offset - t.offset);
  const next = stops.findIndex((s) => s.offset >= at);
  if (next <= 0) return read((next ? stops.at(-1)! : stops[0]).color, p.opacity);
  const [from, to] = [read(stops[next - 1].color), read(stops[next].color)];
  const k = (at - stops[next - 1].offset) / (stops[next].offset - stops[next - 1].offset || 1);
  const mix = (key: 'r' | 'g' | 'b' | 'a') => from[key] + (to[key] - from[key]) * k;
  return { r: mix('r'), g: mix('g'), b: mix('b'), a: mix('a') * p.opacity };
}

function paintColor(p: Paint, stop: number | null, n?: DesignNode, q?: Point): Pixel {
  if (p.type === 'solid') return read(p.color, p.opacity);
  if (isGradient(p) && stop === null) return { ...along(p, n!, q!), doubt: 'gradient' };
  if (isGradient(p)) return { ...read(p.stops[Math.min(stop!, p.stops.length - 1)].color, p.opacity), doubt: 'gradient' };
  return { r: 0.5, g: 0.5, b: 0.5, a: p.opacity * (p.type === 'noise' ? 0.5 : 1), doubt: 'picture' };
}

type Doc = Pick<DesignDocument, 'nodes' | 'pages'>;

/**
 * The color at a spot on the page with everything up to and including layer `id`, but without what lies over it. Every
 * gradient shows its stop number `stop`, or with null what it has at that spot. `own` is the color `id` itself gets there; null leaves it out.
 */
function pixelAt({ nodes, pages }: Doc, id: string, at: Point, stop: number | null, own: Pixel | null): Pixel {
  const chain = new Set([id, ...ancestorsOf(nodes, id)]);
  const pageId = [...chain].at(-1)!;
  let done = false;
  const list = (parentId: string, p: Point, under: Pixel): Pixel => {
    let out = under;
    const kids = childrenOf(nodes, parentId);
    const plain = isPlainList(kids);
    for (const n of kids) {
      if (done) return out;
      if (n.mask && !chain.has(n.id)) continue;
      const next = layer(n, p, out);
      out = !plain && next !== out && !chain.has(n.id) ? { ...next, doubt: next.doubt ?? 'blend' } : next;
    }
    return out;
  };
  const layer = (n: DesignNode, p: Point, under: Pixel): Pixel => {
    if (n.id === id) { done = true; return own ? over({ ...own, a: own.a * n.opacity }, under) : under; }
    if (!n.visible) return under;
    const q = unwarpPoint(n, applyTo(invert(localMatrix(n)), p));
    let out = CLEAR;
    const inside = n.type !== 'text' && n.type !== 'line' && (n.type === 'group' ? !!n.booleanOp && childrenOf(nodes, n.id).some((k) => k.visible && covers(k, applyTo(invert(localMatrix(k)), q))) : covers(n, q));
    if (inside) {
      for (const f of n.fills) {
        if (!f.visible) continue;
        const color = paintColor(f, stop, n, q);
        out = over(f.blendMode && f.blendMode !== 'normal' && color.a > 0 ? { ...color, doubt: 'blend' } : color, out);
      }
    }
    if (hasChildren(n) && !n.booleanOp && (!n.clip || inside || chain.has(n.id))) out = list(n.id, q, out);
    if (out.a <= 0) return under;
    return over({ ...out, a: out.a * n.opacity, ...(n.blendMode !== 'normal' ? { doubt: 'blend' as const } : {}) }, under);
  };
  return list(pageId, at, read(pages[pageId]?.background ?? '#FFFFFF'));
}

const stopsIn = (nodes: DesignDocument['nodes'], pageId: string): number =>
  Math.min(8, Math.max(1, ...childrenOf(nodes, pageId).flatMap(function all(n): number[] { return [...n.fills.map((f) => (f.visible && isGradient(f) ? f.stops.length : 1)), ...childrenOf(nodes, n.id).flatMap(all)]; })));

/** Spots spread over a layer, on the page. */
function spots(nodes: DesignDocument['nodes'], id: string): Point[] {
  const n = nodes[id];
  const m = worldMatrix(nodes, id);
  const all = [0.04, 0.27, 0.5, 0.73, 0.96].flatMap((x) => [0.15, 0.5, 0.85].map((y) => applyTo(m, { x: n.width * x, y: n.height * y })));
  // What a frame cuts off can't be read, whatever is behind it.
  const cuts = ancestorsOf(nodes, id).filter((a) => nodes[a]?.clip).map((a) => ({ back: invert(worldMatrix(nodes, a)), box: nodes[a] }));
  const shown = all.filter((p) => cuts.every(({ back, box }) => { const q = applyTo(back, p); return q.x >= 0 && q.y >= 0 && q.x <= box.width && q.y <= box.height; }));
  return shown.length ? shown : all;
}

/** The color behind the middle of a layer, as good as it can be told. */
export function colorBehind(doc: Doc, id: string): { hex: string; doubt?: Doubt } {
  const b = worldBounds(doc.nodes, id);
  const p = pixelAt(doc, id, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, null, null);
  return { hex: hexOf(p), ...(p.doubt ? { doubt: p.doubt } : {}) };
}

export interface TextContrast {
  /** As they show: with every transparency worked in. */
  fg: string; bg: string; result: ContrastResult;
  /** Only the lowest can be told over a gradient. Over a picture or a blend the number says nothing. */
  doubt?: Doubt;
  /** 24 px, or 18.66 px when bold: then 3:1 is enough. */
  large: boolean;
  /** Enough for text of this size. */
  ok: boolean;
}

/** How well the words of a text can be read on whatever lies behind them: the worst of a few spots, and of all its colors. */
export function textContrast(doc: Doc, id: string): TextContrast | null {
  const n = doc.nodes[id];
  if (n?.type !== 'text' || !n.textStyle) return null;
  const fill = n.fills.filter((f) => f.visible).at(-1);
  if (!fill) return null;
  const pageId = ancestorsOf(doc.nodes, id).at(-1)!;
  const plain = fill.type === 'solid' ? [...new Set(piecesOf(n).map((p) => p.look.color ?? fill.color))].map((c) => read(c, fill.opacity)) : isGradient(fill) ? fill.stops.map((_, i) => paintColor(fill, i)) : null;
  const small = piecesOf(n).some((p) => { const size = p.look.fontSize ?? n.textStyle!.fontSize; return size < ((p.look.fontWeight ?? n.textStyle!.fontWeight) >= 700 ? 18.66 : 24); });
  let worst: TextContrast | null = null;
  let doubt: Doubt | undefined = plain ? undefined : 'picture';
  const stops = stopsIn(doc.nodes, pageId);
  for (const at of spots(doc.nodes, id)) for (let stop = 0; stop < stops; stop++) {
    const under = pixelAt(doc, id, at, stop, null);
    if (under.doubt === 'picture' || under.doubt === 'blend') doubt = under.doubt;
    else if (under.doubt) doubt ??= under.doubt;
    for (const color of plain ?? []) {
      const shown = pixelAt(doc, id, at, stop, color);
      const [fg, bg] = [hexOf(shown), hexOf(under)];
      const result = contrastRatio(fg, bg)!;
      if (!worst || result.ratio < worst.result.ratio) worst = { fg, bg, result, large: !small, ok: small ? result.aa : result.aaLarge };
    }
  }
  if (!worst) worst = { fg: '#808080', bg: '#808080', result: contrastRatio('#808080', '#808080')!, large: !small, ok: false };
  if (plain && fill.type !== 'solid') doubt ??= 'gradient';
  return doubt ? { ...worst, doubt } : worst;
}
