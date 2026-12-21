import type { Point, VectorPath, VectorPoint } from './types.ts';

/*
 * Freehand pencil stroke smoothing: Ramer-Douglas-Peucker simplification followed by
 * Catmull-Rom to cubic Bézier handle fitting so hand-drawn strokes become clean, editable vectors.
 */

function perpDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function simplifyPoints(points: Point[], tolerance = 1.5): Point[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let split = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      split = i;
    }
  }
  if (maxDist <= tolerance) return [first, last];
  const left = simplifyPoints(points.slice(0, split + 1), tolerance);
  const right = simplifyPoints(points.slice(split), tolerance);
  return [...left.slice(0, -1), ...right];
}

/** Turns a raw pointer trail into a smooth editable cubic Bézier VectorPath. */
export function smoothFreehandPath(raw: Point[], tolerance = 1.8): VectorPath {
  const deduped: Point[] = [];
  for (const p of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 0.5) deduped.push(p);
  }
  if (deduped.length < 2) {
    const p = deduped[0] ?? { x: 0, y: 0 };
    return { closed: false, points: [{ x: p.x, y: p.y }, { x: p.x + 1, y: p.y }] };
  }
  const pts = simplifyPoints(deduped, tolerance);
  const closed = pts.length > 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < Math.max(10, tolerance * 5);
  const loop = closed ? pts.slice(0, -1) : pts;
  const n = loop.length;
  const tension = 6; // Standard Catmull-Rom / 6 factor for cubic handles
  const r = (v: number) => Math.round(v * 100) / 100 || 0;

  const out: VectorPoint[] = loop.map((curr, i) => {
    const prev = loop[i > 0 ? i - 1 : closed ? n - 1 : 0];
    const next = loop[i < n - 1 ? i + 1 : closed ? 0 : n - 1];
    const vp: VectorPoint = { x: r(curr.x), y: r(curr.y) };
    if (closed || (i > 0 && i < n - 1)) {
      const tx = (next.x - prev.x) / tension;
      const ty = (next.y - prev.y) / tension;
      if (Math.hypot(tx, ty) > 0.25) {
        vp.in = { x: r(-tx), y: r(-ty) };
        vp.out = { x: r(tx), y: r(ty) };
      }
    }
    return vp;
  });

  return { closed, points: out };
}
