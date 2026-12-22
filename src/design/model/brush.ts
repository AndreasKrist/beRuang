import { simplifyPoints } from './pencil.ts';
import type { Point, VectorPath, VectorPoint } from './types.ts';

/*
 * Pressure-free vector Brush tool (3.15): converts a freehand pointer trail into a clean,
 * closed, filled, editable VectorPath ribbon with rounded end caps.
 */

const r = (v: number): number => Math.round(v * 100) / 100 || 0;

/** Chaikin corner-cutting smoothing so brush curves feel organic without noisy vertices. */
function chaikin(pts: Point[], passes = 2): Point[] {
  let cur = pts;
  for (let pass = 0; pass < passes; pass++) {
    if (cur.length < 3) break;
    const next: Point[] = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      next.push(
        { x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 },
        { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 },
      );
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

/** Expands a pointer trail into a closed editable filled vector ribbon of `width` pixels. */
export function brushStrokeToVector(raw: Point[], width = 14, tolerance = 1.8): VectorPath {
  const half = Math.max(1, width / 2);
  const deduped: Point[] = [];
  for (const p of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 1) deduped.push(p);
  }

  // Single tap -> clean circle dot of diameter `width`
  if (deduped.length < 2) {
    const c = deduped[0] ?? { x: 0, y: 0 };
    const k = half * 0.55228475;
    return {
      closed: true,
      points: [
        { x: r(c.x), y: r(c.y - half), in: { x: r(-k), y: 0 }, out: { x: r(k), y: 0 } },
        { x: r(c.x + half), y: r(c.y), in: { x: 0, y: r(-k) }, out: { x: 0, y: r(k) } },
        { x: r(c.x), y: r(c.y + half), in: { x: r(k), y: 0 }, out: { x: r(-k), y: 0 } },
        { x: r(c.x - half), y: r(c.y), in: { x: 0, y: r(k) }, out: { x: 0, y: r(-k) } },
      ],
    };
  }

  const spine = chaikin(simplifyPoints(deduped, tolerance), 1);
  const left: Point[] = [];
  const right: Point[] = [];

  for (let i = 0; i < spine.length; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(spine.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    left.push({ x: spine[i].x + nx * half, y: spine[i].y + ny * half });
    right.push({ x: spine[i].x - nx * half, y: spine[i].y - ny * half });
  }

  // Rounded semicircular caps at end & start
  const capArc = (center: Point, fromAngle: number, steps = 4): Point[] => {
    const pts: Point[] = [];
    for (let s = 1; s < steps; s++) {
      const a = fromAngle + (Math.PI * s) / steps;
      pts.push({ x: center.x + Math.cos(a) * half, y: center.y + Math.sin(a) * half });
    }
    return pts;
  };

  const lastCenter = spine[spine.length - 1];
  const lastLeft = left[left.length - 1];
  const endAngle = Math.atan2(lastLeft.y - lastCenter.y, lastLeft.x - lastCenter.x);

  const firstCenter = spine[0];
  const firstRight = right[0];
  const startAngle = Math.atan2(firstRight.y - firstCenter.y, firstRight.x - firstCenter.x);

  const outline = simplifyPoints(
    [...left, ...capArc(lastCenter, endAngle, 4), ...right.reverse(), ...capArc(firstCenter, startAngle, 4)],
    Math.max(0.6, tolerance * 0.45),
  );

  const n = outline.length;
  const points: VectorPoint[] = outline.map((curr, i) => {
    const prev = outline[(i - 1 + n) % n];
    const next = outline[(i + 1) % n];
    const tx = (next.x - prev.x) / 6;
    const ty = (next.y - prev.y) / 6;
    const vp: VectorPoint = { x: r(curr.x), y: r(curr.y) };
    if (Math.hypot(tx, ty) > 0.25) {
      vp.in = { x: r(-tx), y: r(-ty) };
      vp.out = { x: r(tx), y: r(ty) };
    }
    return vp;
  });

  return { closed: true, points };
}
