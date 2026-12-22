import type { DesignNode, Point, VectorPath, VectorPoint } from './types.ts';
import { localPaths, pointOn, segmentsOf } from './vector.ts';

/*
 * Lines that get thicker and thinner. A point's `w` multiplies the layer's stroke width there; between
 * two points it eases from one to the other. Such a stroke is drawn, exported and outlined as a filled
 * shape, so it looks the same everywhere.
 */

export const hasWidths = (n: DesignNode): boolean => n.type === 'vector' && !!n.vector?.paths.some((p) => p.points.some((q) => q.w !== undefined && q.w !== 1));

/** How much thicker than the plain stroke the line gets. */
export const widest = (n: DesignNode): number => (hasWidths(n) ? Math.max(...n.vector!.paths.flatMap((p) => p.points.map((q) => q.w ?? 1))) : 1);

const ease = (t: number): number => t * t * (3 - 2 * t);
export const widthBetween = (a: VectorPoint, b: VectorPoint, t: number): number => (a.w ?? 1) + ((b.w ?? 1) - (a.w ?? 1)) * ease(t);

interface Step extends Point { /** Direction of the line, as a unit vector. */ dx: number; dy: number; half: number }

/** The line as short steps. Where it turns sharply there are two steps on one spot, one for each direction. */
function stepsOf(path: VectorPath, width: number): Step[] {
  const out: Step[] = [];
  segmentsOf(path).forEach((s, i) => {
    const a = path.points[i];
    const b = path.points[(i + 1) % path.points.length];
    const straight = !a.out && !b.in;
    const length = Math.hypot(s[3].x - s[0].x, s[3].y - s[0].y) + Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y) + Math.hypot(s[3].x - s[2].x, s[3].y - s[2].y);
    if (length < 1e-6) return;
    const count = straight && (a.w ?? 1) === (b.w ?? 1) ? 1 : Math.max(8, Math.min(40, Math.ceil(length / 4)));
    for (let k = 0; k <= count; k++) {
      const t = k / count;
      const at = straight ? { x: s[0].x + (s[3].x - s[0].x) * t, y: s[0].y + (s[3].y - s[0].y) * t } : pointOn(s, t);
      const [p, q] = straight ? [s[0], s[3]] : [pointOn(s, Math.max(0, t - 0.001)), pointOn(s, Math.min(1, t + 0.001))];
      const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const step = { ...at, dx: (q.x - p.x) / l, dy: (q.y - p.y) / l, half: (width * widthBetween(a, b, t)) / 2 };
      const last = out[out.length - 1];
      // Smooth points need no second step.
      if (k === 0 && last && last.dx * step.dx + last.dy * step.dy > 0.9995) continue;
      out.push(step);
    }
  });
  return out;
}

const around = (c: Point, r: number, from: number, to: number): Point[] => {
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / 0.35));
  return Array.from({ length: count - 1 }, (_, i) => { const a = from + ((to - from) * (i + 1)) / count; return { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }; });
};

/** One edge of the line, on the left of where it is going (`side` 1) or on the right (-1). */
function edge(steps: Step[], side: 1 | -1, closed: boolean): Point[] {
  const out: Point[] = [];
  const off = (s: Step): Point => ({ x: s.x + s.dy * s.half * side, y: s.y - s.dx * s.half * side });
  steps.forEach((s, i) => {
    const before = i ? steps[i - 1] : closed ? steps[steps.length - 1] : null;
    if (before && Math.hypot(before.x - s.x, before.y - s.y) < 1e-3) {
      const turn = before.dx * s.dy - before.dy * s.dx;
      const angle = (q: Step) => Math.atan2(-q.dx * side, q.dy * side);
      if (turn * side > 1e-4) {
        // The outside of a corner is rounded.
        const from = angle(before);
        let to = angle(s);
        while (to - from > Math.PI) to -= Math.PI * 2;
        while (to - from < -Math.PI) to += Math.PI * 2;
        out.push(...around(s, s.half, from, to));
      } else if (turn * side < -1e-4) out.push({ x: s.x, y: s.y });
    }
    out.push(off(s));
  });
  return out;
}

/** The stroke of a layer with varying width as closed shapes, in the layer's own space. */
export function widthOutline(n: DesignNode): VectorPath[] {
  const cap = n.strokeCap ?? 'round';
  return localPaths(n).flatMap((path): VectorPath[] => {
    const steps = stepsOf(path, n.strokeWidth);
    if (steps.length < 2) return [];
    const left = edge(steps, 1, path.closed);
    const right = edge(steps, -1, path.closed).reverse();
    if (path.closed) return [{ closed: true, points: left }, { closed: true, points: right }];
    const end = (s: Step, way: 1 | -1): Point[] => {
      if (cap === 'round') { const from = Math.atan2(-s.dx * way, s.dy * way); return around(s, s.half, from, from + Math.PI); }
      if (cap === 'square') return [1, -1].map((k) => ({ x: s.x + s.dx * s.half * way + s.dy * s.half * k * way, y: s.y + s.dy * s.half * way - s.dx * s.half * k * way }));
      return [];
    };
    return [{ closed: true, points: [...left, ...end(steps[steps.length - 1], 1), ...right, ...end(steps[0], -1)] }];
  });
}
