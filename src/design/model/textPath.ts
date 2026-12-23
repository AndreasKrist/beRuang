import { worldMatrix, type Nodes } from './document.ts';
import { applyTo, invert, localMatrix, multiply, type Matrix } from './geometry.ts';
import type { DesignNode, Point, Rect, TextPathConfig, VectorPath, VectorPoint } from './types.ts';
import { outlineOf, segmentsOf, transformPaths } from './vector.ts';

export interface PathPolyline {
  pts: Point[];
  cumLen: number[];
  totalLength: number;
  closed: boolean;
}

export interface PathSample {
  x: number;
  y: number;
  /** Tangent angle in radians. */
  angle: number;
}

export interface PlacedGlyph extends PathSample {
  visible: boolean;
}

/** True for layer types that can serve as a Text-on-Path guide (vector path or ellipse). */
export function isTextPathTarget(node: DesignNode | undefined): boolean {
  return !!node && (node.type === 'vector' || node.type === 'ellipse');
}

/** Reverses a vector path's direction (swapping each point's in/out handles). */
export function reverseVectorPath(path: VectorPath): VectorPath {
  const reversed = [...path.points].reverse().map((p) => ({
    x: p.x,
    y: p.y,
    ...(p.out ? { in: { ...p.out } } : {}),
    ...(p.in ? { out: { ...p.in } } : {}),
  }));
  return { closed: path.closed, points: reversed };
}

/** Text that runs along a line instead of standing in its box. */
export const isOnPath = (n: DesignNode): boolean => !!n.textPath && (!!n.textPath.targetId || !!n.textPath.curve);

/** The arc of text that is bent by itself, placed so that the letters just fill the layer's box. */
function curvePath(n: DesignNode): VectorPath | null {
  const cfg = n.textPath!;
  const { fontSize } = n.textStyle!;
  const length = Math.max(1, cfg.length ?? (n.text ?? '').length * fontSize * 0.55);
  const bend = Math.max(0.01, Math.min(1, Math.abs(cfg.curve!)));
  const span = bend * Math.PI * 2 * 0.97;
  const r = length / span;
  // Up: over the top of a circle, to the right. Down: along the bottom, also to the right.
  const way = cfg.curve! > 0 ? 1 : -1;
  const from = -way * (Math.PI / 2) - (way * span) / 2;
  const count = Math.max(1, Math.ceil(span / (Math.PI / 3)));
  const step = (way * span) / count;
  const k = (4 / 3) * Math.tan(step / 4) * r;
  const points: VectorPoint[] = Array.from({ length: count + 1 }, (_, i) => {
    const a = from + step * i;
    const along = { x: -Math.sin(a) * k, y: Math.cos(a) * k };
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, ...(i > 0 ? { in: { x: -along.x, y: -along.y } } : {}), ...(i < count ? { out: along } : {}) };
  });
  const path = { closed: false, points };
  const box = lettersBox(path, length, fontSize, cfg);
  return box && transformPaths([path], [1, 0, 0, 1, -box.x, -box.y])[0];
}

/** Resolves the target layer's primary path in the text layer's own local coordinate space. */
export function resolveTextPathInLocalSpace(nodes: Nodes, textNode: DesignNode): VectorPath | null {
  const cfg = textNode.textPath;
  if (cfg?.curve && !cfg.targetId && textNode.textStyle) return curvePath(textNode);
  if (!cfg?.targetId || cfg.targetId === textNode.id) return null;
  const target = nodes[cfg.targetId];
  if (!isTextPathTarget(target)) return null;
  const outline = outlineOf(target);
  if (!outline?.paths.length) return null;
  const toTextLocal = multiply(invert(worldMatrix(nodes, textNode.id)), worldMatrix(nodes, target.id));
  const [first] = transformPaths([outline.paths[0]], toTextLocal);
  if (!first || first.points.length < 2) return null;
  return cfg.flip ? reverseVectorPath(first) : first;
}

const cubicAt = (p0: Point, c1: Point, c2: Point, p3: Point, t: number): Point => {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p3.y,
  };
};

/** Flattens a cubic Bézier VectorPath into a cumulative arc-length polyline. */
export function buildPathPolyline(path: VectorPath, stepsPerSegment = 24): PathPolyline {
  const segs = segmentsOf(path);
  const pts: Point[] = [];
  if (segs.length === 0) {
    return { pts: [], cumLen: [], totalLength: 0, closed: path.closed };
  }
  pts.push({ x: segs[0][0].x, y: segs[0][0].y });
  for (const [p0, c1, c2, p3] of segs) {
    for (let i = 1; i <= stepsPerSegment; i++) {
      pts.push(cubicAt(p0, c1, c2, p3, i / stepsPerSegment));
    }
  }
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen.push(total);
  }
  return { pts, cumLen, totalLength: total, closed: path.closed };
}

/** Samples position and tangent angle at arc-length distance `dist` along the polyline. */
export function samplePolyline(poly: PathPolyline, dist: number): PathSample {
  const { pts, cumLen, totalLength, closed } = poly;
  if (pts.length === 0) return { x: 0, y: 0, angle: 0 };
  if (pts.length === 1 || totalLength <= 1e-6) return { x: pts[0].x, y: pts[0].y, angle: 0 };

  let d = dist;
  if (closed) {
    d = ((d % totalLength) + totalLength) % totalLength;
  } else {
    d = Math.max(0, Math.min(totalLength, d));
  }

  // Binary search for segment containing d.
  let lo = 0;
  let hi = cumLen.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= d) lo = mid;
    else hi = mid;
  }

  const segLen = cumLen[hi] - cumLen[lo];
  const t = segLen > 1e-6 ? (d - cumLen[lo]) / segLen : 0;
  const a = pts[lo];
  const b = pts[hi];
  const x = a.x + (b.x - a.x) * t;
  const y = a.y + (b.y - a.y) * t;

  // Use a slightly wider chord for smoother tangent angles on tight curves.
  const prev = pts[Math.max(0, lo - 1)];
  const next = pts[Math.min(pts.length - 1, hi + 1)];
  const dx = Math.hypot(b.x - a.x, b.y - a.y) > 1e-4 ? b.x - a.x : next.x - prev.x;
  const dy = Math.hypot(b.x - a.x, b.y - a.y) > 1e-4 ? b.y - a.y : next.y - prev.y;
  return { x, y, angle: Math.atan2(dy, dx) };
}

/** Splits text into user-perceived graphemes so emoji and combining marks stay intact on paths. */
export function splitGraphemes(text: string): string[] {
  if (!text) return [];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return [...seg.segment(text)].map((s) => s.segment);
  }
  return Array.from(text);
}

/** Computes center-anchored positions and tangent rotations for each grapheme along a path. */
export function layoutCharsOnPath(
  poly: PathPolyline,
  widths: number[],
  letterSpacing: number,
  config: Pick<TextPathConfig, 'offset' | 'align'>,
): PlacedGlyph[] {
  if (!widths.length || poly.totalLength <= 1e-6) return [];
  const totalAdvance = widths.reduce((sum, w) => sum + w, 0) + Math.max(0, widths.length - 1) * letterSpacing;
  const base = Math.max(0, Math.min(1, config.offset || 0)) * poly.totalLength;
  const start = config.align === 'center'
    ? base + (poly.totalLength - totalAdvance) / 2
    : config.align === 'end'
      ? base + poly.totalLength - totalAdvance
      : base;

  const placed: PlacedGlyph[] = [];
  let cursor = start;
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    const center = cursor + w / 2;
    const visible = poly.closed || (center >= -w * 0.5 && center <= poly.totalLength + w * 0.5);
    const sample = samplePolyline(poly, center);
    placed.push({ ...sample, visible });
    cursor += w + letterSpacing;
  }
  return placed;
}

/**
 * Where text on a path really is, in its parent's space. The layer's own box says nothing about that,
 * because the path decides. `advance` is how long the words are on one line.
 */
export function textPathBox(nodes: Nodes, n: DesignNode, advance: number): Rect | null {
  const path = resolveTextPathInLocalSpace(nodes, n);
  if (!path || !n.textPath || !n.textStyle || !splitGraphemes(n.text ?? '').length) return null;
  return lettersBox(path, advance, n.textStyle.fontSize, n.textPath, n.textPath.curve ? undefined : localMatrix(n));
}

/** Around letters that stand on a line, after `toParent` when it is given. */
function lettersBox(path: VectorPath, advance: number, fontSize: number, cfg: TextPathConfig, toParent?: Matrix): Rect | null {
  const poly = buildPathPolyline(path);
  if (poly.totalLength <= 1e-3) return null;
  const pieces = Math.max(1, Math.min(200, Math.ceil(advance / Math.max(4, fontSize / 4))));
  const placed = layoutCharsOnPath(poly, Array(pieces).fill(advance / pieces) as number[], 0, cfg).filter((p) => p.visible);
  if (!placed.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const half = advance / pieces / 2;
  for (const p of placed) {
    const cos = Math.cos(p.angle);
    const sin = Math.sin(p.angle);
    // Letters stand on the line: most of them above it, a little below.
    for (const [along, up] of [[-half, fontSize * 0.95], [half, fontSize * 0.95], [-half, -fontSize * 0.25], [half, -fontSize * 0.25]]) {
      const local = { x: p.x + cos * along + sin * up, y: p.y + sin * along - cos * up };
      const at = toParent ? applyTo(toParent, local) : local;
      x1 = Math.min(x1, at.x); y1 = Math.min(y1, at.y); x2 = Math.max(x2, at.x); y2 = Math.max(y2, at.y);
    }
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return { x: round(x1), y: round(y1), width: Math.max(1, round(x2 - x1)), height: Math.max(1, round(y2 - y1)) };
}

/**
 * Names for a list of paths to choose from. Copies are often called the same, so what each one is part of comes
 * with it: the group it belongs to, like a person, or else its frame. Two groups with one name get a number.
 */
export function pathNames(nodes: Record<string, DesignNode>, targets: DesignNode[], nameOf: (n: DesignNode) => string): Map<string, string> {
  const above = (n: DesignNode): DesignNode[] => { const out: DesignNode[] = []; for (let p: DesignNode | undefined = nodes[n.parentId]; p; p = nodes[p.parentId]) out.push(p); return out; };
  const wholeOf = (n: DesignNode): DesignNode | undefined => { const list = above(n); return list.filter((p) => p.type === 'group').at(-1) ?? list.at(-1); };
  const wholes = [...new Set(targets.flatMap((t) => wholeOf(t) ?? []))];
  const called = new Map(wholes.map((w, i) => { const nth = wholes.slice(0, i).filter((o) => nameOf(o) === nameOf(w)).length; return [w.id, nth ? `${nameOf(w)} ${nth + 1}` : nameOf(w)]; }));
  const names = targets.map((t) => { const whole = wholeOf(t); return whole ? `${nameOf(t)} · ${called.get(whole.id)}` : nameOf(t); });
  const twice = (list: string[], name: string) => list.indexOf(name) !== list.lastIndexOf(name);
  // Two of them in one whole: the part they are in tells them apart, or else a number.
  const closer = names.map((name, i) => { const near = above(targets[i])[0]; return twice(names, name) && near && near !== wholeOf(targets[i]) ? `${nameOf(targets[i])} · ${nameOf(near)} · ${called.get(wholeOf(targets[i])!.id)}` : name; });
  const seen = new Map<string, number>();
  return new Map(closer.map((name, i) => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return [targets[i].id, twice(closer, name) ? `${name} ${n}` : name]; }));
}
