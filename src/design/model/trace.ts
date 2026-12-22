import { createNode, newId, solid, type Edit } from './document.ts';
import { orderBetween } from './order.ts';
import type { VectorPath } from './types.ts';
import { transformPaths } from './vector.ts';

/* What a traced picture becomes: one shape for each color, on top of each other in a group. */

export type TraceKind = 'logo' | 'art' | 'photo';
/** Settings of imagetracerjs. `most` is the longest side the picture is read at. */
export const TRACE_KINDS: Record<TraceKind, { colors: number; most: number; options: Record<string, number | boolean> }> = {
  logo: { colors: 4, most: 800, options: { ltres: 0.8, qtres: 0.8, pathomit: 12, rightangleenhance: true, blurradius: 0, colorquantcycles: 4 } },
  art: { colors: 12, most: 800, options: { ltres: 1, qtres: 1, pathomit: 10, rightangleenhance: false, blurradius: 2, blurdelta: 24, colorquantcycles: 4 } },
  photo: { colors: 8, most: 600, options: { ltres: 1.5, qtres: 1.5, pathomit: 24, rightangleenhance: false, blurradius: 5, blurdelta: 60, colorquantcycles: 4 } },
};

export interface TraceSegment { type: string; x1: number; y1: number; x2: number; y2: number; x3?: number; y3?: number }
export interface TraceData {
  layers: { segments: TraceSegment[]; isholepath: boolean; holechildren: number[] }[][];
  palette: { r: number; g: number; b: number; a: number }[];
  width: number; height: number;
}
export interface TracedColor { color: string; opacity: number; paths: VectorPath[]; /** How much of the picture, roughly. */ area: number }

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Straight and quadratic pieces as the editor's own points. */
function toPath(segments: TraceSegment[]): VectorPath {
  const points: VectorPath['points'] = [{ x: segments[0].x1, y: segments[0].y1 }];
  for (const s of segments) {
    if (s.type !== 'Q' || s.x3 === undefined || s.y3 === undefined) { points.push({ x: s.x2, y: s.y2 }); continue; }
    const from = points[points.length - 1];
    from.out = { x: r3((2 / 3) * (s.x2 - from.x)), y: r3((2 / 3) * (s.y2 - from.y)) };
    points.push({ x: s.x3, y: s.y3, in: { x: r3((2 / 3) * (s.x2 - s.x3)), y: r3((2 / 3) * (s.y2 - s.y3)) } });
  }
  const last = points[points.length - 1];
  if (points.length > 2 && Math.hypot(last.x - points[0].x, last.y - points[0].y) < 0.01) { points.pop(); if (last.in) points[0].in = last.in; }
  return { closed: true, points };
}
const areaOf = (p: VectorPath): number => Math.abs(p.points.reduce((s, a, i) => { const b = p.points[(i + 1) % p.points.length]; return s + (a.x * b.y - b.x * a.y) / 2; }, 0));

/** Back to front: the colors that cover most come first. Holes are cut out by the shape itself. */
export function readTrace(t: TraceData): TracedColor[] {
  return t.layers.flatMap((layer, i) => {
    const { r, g, b, a } = t.palette[i];
    const paths = layer.filter((p) => p.segments.length > 1).map((p) => toPath(p.segments)).filter((p) => p.points.length > 1);
    if (!paths.length || a < 16) return [];
    const color = `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    return [{ color, opacity: a > 245 ? 1 : Math.round((a / 255) * 100) / 100, paths, area: paths.reduce((s, p) => s + areaOf(p), 0) }];
  }).sort((a, b) => b.area - a.area);
}

/** Puts the shapes exactly over the traced layer and hides it. */
export function insertTrace(edit: Edit, id: string, colors: TracedColor[], width: number, height: number, setPaths: (e: Edit, id: string, paths: VectorPath[], evenOdd: boolean) => void): string | null {
  const n = edit.nodes[id];
  if (!n || !colors.length) return null;
  const siblings = edit.children(n.parentId);
  const above = siblings[siblings.findIndex((k) => k.id === id) + 1];
  const group = edit.insert(createNode('group', { parentId: n.parentId, order: orderBetween(n.order, above?.order ?? null), name: n.name, x: n.x, y: n.y, width: n.width, height: n.height, rotation: n.rotation, skewX: n.skewX, skewY: n.skewY, opacity: n.opacity, blendMode: n.blendMode, lockRatio: true })).id;
  const scale = [n.width / width, 0, 0, n.height / height, 0, 0] as [number, number, number, number, number, number];
  for (const c of colors) {
    const v = edit.insert(createNode('vector', {
      parentId: group, order: edit.topOrder(group), name: c.color, width: n.width, height: n.height, fills: [{ ...solid(c.color), id: newId(), opacity: c.opacity }],
      // A hair of the same color closes the gaps between neighbours.
      strokes: c.opacity === 1 ? [solid(c.color)] : [], strokeWidth: c.opacity === 1 ? Math.max(0.3, r3(scale[0] * 0.8)) : 0, strokeAlign: 'center',
    })).id;
    setPaths(edit, v, transformPaths(c.paths, scale), true);
  }
  edit.patch(id, { visible: false });
  return group;
}
