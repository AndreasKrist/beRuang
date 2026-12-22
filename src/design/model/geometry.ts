import type { DesignNode, Point, Rect } from './types.ts';

/** Affine matrix [a, b, c, d, e, f], same layout as CSS matrix(). */
export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return IDENTITY;
  return [
    m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export const applyTo = (m: Matrix, p: Point): Point =>
  ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** Directions only: ignores the translation. */
export const applyVector = (m: Matrix, p: Point): Point =>
  ({ x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y });

export function localMatrix(n: Pick<DesignNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'skewX' | 'skewY'>): Matrix {
  if (!n.rotation && !n.skewX && !n.skewY) return [1, 0, 0, 1, n.x, n.y];
  const r = (n.rotation * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const kx = Math.tan(((n.skewX ?? 0) * Math.PI) / 180);
  const ky = Math.tan(((n.skewY ?? 0) * Math.PI) / 180);
  const a = cos - sin * ky;
  const b = sin + cos * ky;
  const c = cos * kx - sin;
  const d = sin * kx + cos;
  const hw = n.width / 2;
  const hh = n.height / 2;
  return [a, b, c, d, n.x + hw - a * hw - c * hh, n.y + hh - b * hw - d * hh];
}

/** The same turn and slant for CSS, which writes them down one by one. */
export const turnCss = (n: Pick<DesignNode, 'rotation' | 'skewX' | 'skewY'>): string[] => [
  ...(n.rotation ? [`rotate(${n.rotation}deg)`] : []),
  ...(n.skewX || n.skewY ? [`skew(${n.skewX ?? 0}deg, ${n.skewY ?? 0}deg)`] : []),
];

export const corners = (r: Rect): Point[] => [
  { x: r.x, y: r.y }, { x: r.x + r.width, y: r.y },
  { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height },
];

export function boundsOf(points: Point[]): Rect {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of points) {
    if (p.x < x1) x1 = p.x;
    if (p.y < y1) y1 = p.y;
    if (p.x > x2) x2 = p.x;
    if (p.y > y2) y2 = p.y;
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export const unionRects = (rects: Rect[]): Rect | null =>
  rects.length ? boundsOf(rects.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y + r.height }])) : null;

export const transformRect = (m: Matrix, r: Rect): Rect => boundsOf(corners(r).map((p) => applyTo(m, p)));

export const intersects = (a: Rect, b: Rect): boolean =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

export const containsRect = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

export const rectFrom = (a: Point, b: Point): Rect =>
  ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });

export const round = (n: number, places = 2): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f || 0;
};

export const normalizeAngle = (deg: number): number => {
  const a = ((deg % 360) + 360) % 360;
  return round(a > 180 ? a - 360 : a);
};

/** Corner points of a polygon or star that fills a width x height box. */
export function polygonPoints(width: number, height: number, sides: number, starRatio = 1): Point[] {
  const star = starRatio < 1;
  const count = star ? sides * 2 : sides;
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2 - Math.PI / 2;
    const r = star && i % 2 ? starRatio : 1;
    return { x: (width / 2) * (1 + Math.cos(a) * r), y: (height / 2) * (1 + Math.sin(a) * r) };
  });
}
