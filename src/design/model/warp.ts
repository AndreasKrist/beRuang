import { applyTo, boundsOf, localMatrix } from './geometry.ts';
import { segmentsOf, pointOn, isStraight } from './vector.ts';
import type { DesignNode, Point, Rect, VectorPath, VectorPoint, Warp } from './types.ts';

/*
 * Free transform. A layer with a `warp` is drawn flat first and then bent, so words stay words and
 * pictures stay pictures. Everything here works in the layer's own space, from 0,0 to its size.
 */

type Sized = Pick<DesignNode, 'width' | 'height' | 'warp'>;

export const flatWarp = (cols: number, rows: number): Warp => ({
  cols, rows, points: Array.from({ length: cols * rows }, (_, i) => ({ x: (i % cols) / (cols - 1), y: Math.floor(i / cols) / (rows - 1) })),
});

export const isWarp = (w: unknown): w is Warp => {
  const v = w as Warp | undefined;
  return !!v && [2, 3, 4].includes(v.cols) && [2, 3, 4].includes(v.rows) && Array.isArray(v.points) && v.points.length === v.cols * v.rows
    && v.points.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
};

export const isPerspective = (w: Warp): boolean => w.cols === 2 && w.rows === 2;

/** Null when every handle is where it started, so an untouched warp leaves nothing behind. */
export function tidyWarp(w: Warp): Warp | undefined {
  const flat = flatWarp(w.cols, w.rows);
  const points = w.points.map((p) => ({ x: Math.round(p.x * 1e5) / 1e5, y: Math.round(p.y * 1e5) / 1e5 }));
  return points.every((p, i) => Math.abs(p.x - flat.points[i].x) < 1e-4 && Math.abs(p.y - flat.points[i].y) < 1e-4) ? undefined : { ...w, points };
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

/** The perspective that takes the box w x h to four corners: top left, top right, bottom left, bottom right. */
export function perspectiveMatrix({ width: w, height: h, warp }: Sized): Mat3 {
  const [p0, p1, p3, p2] = warp!.points.map((p) => ({ x: p.x * w, y: p.y * h }));
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  const W = w || 1;
  const H = h || 1;
  return [
    (p1.x - p0.x + g * p1.x) / W, (p3.x - p0.x + k * p3.x) / H, p0.x,
    (p1.y - p0.y + g * p1.y) / W, (p3.y - p0.y + k * p3.y) / H, p0.y,
    g / W, k / H, 1,
  ];
}

function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
}

const apply3 = (m: Mat3, p: Point): Point => {
  const w = m[6] * p.x + m[7] * p.y + m[8] || 1e-9;
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
};

/** How much each of `count` evenly spread handles pulls at `t`. The result passes through every handle. */
function weights(count: number, t: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    let out = 1;
    for (let k = 0; k < count; k++) if (k !== i) out *= (t * (count - 1) - k) / (i - k);
    return out;
  });
}

function bend(w: Warp, u: number, v: number): Point {
  const wu = weights(w.cols, u);
  const wv = weights(w.rows, v);
  let x = 0;
  let y = 0;
  for (let r = 0; r < w.rows; r++) {
    for (let c = 0; c < w.cols; c++) {
      const k = wu[c] * wv[r];
      x += w.points[r * w.cols + c].x * k;
      y += w.points[r * w.cols + c].y * k;
    }
  }
  return { x, y };
}

/** Where a spot in the flat layer ends up. */
export function warpPoint(n: Sized, p: Point): Point {
  if (!n.warp) return p;
  if (isPerspective(n.warp)) return apply3(perspectiveMatrix(n), p);
  const at = bend(n.warp, p.x / (n.width || 1), p.y / (n.height || 1));
  return { x: at.x * n.width, y: at.y * n.height };
}

/** The spot in the flat layer that ends up at `p`: what a click there means. */
export function unwarpPoint(n: Sized, p: Point): Point {
  if (!n.warp) return p;
  if (isPerspective(n.warp)) return apply3(invert3(perspectiveMatrix(n)), p);
  // Newton's method: a few steps are plenty for gentle bends, and it stays put on wild ones.
  const target = { x: p.x / (n.width || 1), y: p.y / (n.height || 1) };
  let u = target.x;
  let v = target.y;
  for (let i = 0; i < 12; i++) {
    const at = bend(n.warp, u, v);
    const ex = at.x - target.x;
    const ey = at.y - target.y;
    if (Math.abs(ex) + Math.abs(ey) < 1e-6) break;
    const h = 1e-4;
    const du = bend(n.warp, u + h, v);
    const dv = bend(n.warp, u, v + h);
    const [a, b, c, d] = [(du.x - at.x) / h, (dv.x - at.x) / h, (du.y - at.y) / h, (dv.y - at.y) / h];
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-9) break;
    u = Math.max(-2, Math.min(3, u - (d * ex - b * ey) / det));
    v = Math.max(-2, Math.min(3, v - (a * ey - c * ex) / det));
  }
  return { x: u * n.width, y: v * n.height };
}

/** The edge of a box after bending, as a closed line of points. */
export function warpedEdge(n: Sized, box: Rect = { x: 0, y: 0, width: n.width, height: n.height }): Point[] {
  const steps = !n.warp || isPerspective(n.warp) ? 1 : 12;
  const at = (x: number, y: number) => warpPoint(n, { x: box.x + x * box.width, y: box.y + y * box.height });
  const out: Point[] = [];
  for (let i = 0; i < steps; i++) out.push(at(i / steps, 0));
  for (let i = 0; i < steps; i++) out.push(at(1, i / steps));
  for (let i = 0; i < steps; i++) out.push(at(1 - i / steps, 1));
  for (let i = 0; i < steps; i++) out.push(at(0, 1 - i / steps));
  return out;
}

export const warpedBox = (n: Sized, box: Rect): Rect => (n.warp ? boundsOf(warpedEdge(n, box)) : box);

/** Outlines after bending. Straight lines stay lines in a perspective; everything else becomes short curves. */
export function warpPaths(n: Sized, paths: VectorPath[]): VectorPath[] {
  if (!n.warp) return paths;
  const persp = isPerspective(n.warp);
  return paths.map((path) => {
    const pieces: { straight: boolean; a: Point; b: Point; c: Point; d: Point }[] = [];
    segmentsOf(path).forEach((s, i) => {
      const straight = isStraight(path.points[i], path.points[(i + 1) % path.points.length]);
      if (straight && persp) {
        const a = warpPoint(n, s[0]);
        const d = warpPoint(n, s[3]);
        pieces.push({ straight, a, b: a, c: d, d });
        return;
      }
      const cuts = 4;
      for (let k = 0; k < cuts; k++) {
        const on = (t: number) => {
          const u = (k + t) / cuts;
          return warpPoint(n, straight ? { x: s[0].x + (s[3].x - s[0].x) * u, y: s[0].y + (s[3].y - s[0].y) * u } : pointOn(s, u));
        };
        const [a, p, q, d] = [on(0), on(1 / 3), on(2 / 3), on(1)];
        // The curve that passes through all four.
        const b = { x: (-5 * a.x + 18 * p.x - 9 * q.x + 2 * d.x) / 6, y: (-5 * a.y + 18 * p.y - 9 * q.y + 2 * d.y) / 6 };
        const c = { x: (2 * a.x - 9 * p.x + 18 * q.x - 5 * d.x) / 6, y: (2 * a.y - 9 * p.y + 18 * q.y - 5 * d.y) / 6 };
        pieces.push({ straight: false, a, b, c, d });
      }
    });
    if (!pieces.length) return path;
    const round = (v: number) => Math.round(v * 1000) / 1000 || 0;
    const points: VectorPoint[] = pieces.map((s, i) => {
      const before = i ? pieces[i - 1] : path.closed ? pieces[pieces.length - 1] : null;
      return {
        x: round(s.a.x), y: round(s.a.y),
        ...(before && !before.straight ? { in: { x: round(before.c.x - before.d.x), y: round(before.c.y - before.d.y) } } : {}),
        ...(!s.straight ? { out: { x: round(s.b.x - s.a.x), y: round(s.b.y - s.a.y) } } : {}),
      };
    });
    if (!path.closed) {
      const last = pieces[pieces.length - 1];
      points.push({ x: round(last.d.x), y: round(last.d.y), ...(!last.straight ? { in: { x: round(last.c.x - last.d.x), y: round(last.c.y - last.d.y) } } : {}) });
    }
    return { closed: path.closed, points };
  });
}

/** Triangles that draw a flat picture of the layer bent: spots on screen, and where each comes from in the picture. */
export function warpMesh(n: Sized, box: Rect, cells = 20): { positions: number[]; from: number[]; indices: number[] } {
  const positions: number[] = [];
  const from: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= cells; r++) {
    for (let c = 0; c <= cells; c++) {
      const p = { x: box.x + (box.width * c) / cells, y: box.y + (box.height * r) / cells };
      const q = warpPoint(n, p);
      positions.push(q.x, q.y);
      from.push(p.x, p.y);
      if (r < cells && c < cells) {
        const i = r * (cells + 1) + c;
        indices.push(i, i + 1, i + cells + 1, i + 1, i + cells + 2, i + cells + 1);
      }
    }
  }
  return { positions, from, indices };
}

/** A spot in a layer, on its page, through every turn and bend above it. */
export function pagePoint(nodes: Record<string, DesignNode>, id: string, p: Point): Point {
  let at = p;
  for (let n: DesignNode | undefined = nodes[id]; n; n = nodes[n.parentId]) at = applyTo(localMatrix(n), warpPoint(n, at));
  return at;
}

/** Whether this layer or anything around it is bent, so plain matrices don't tell where it is. */
export const isBent = (nodes: Record<string, DesignNode>, id: string): boolean => {
  for (let n: DesignNode | undefined = nodes[id]; n; n = nodes[n.parentId]) if (n.warp) return true;
  return false;
};
