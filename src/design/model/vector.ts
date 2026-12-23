import { polygonPoints, type Matrix } from './geometry.ts';
import { fillAt, localNetwork, networkOutline } from './network.ts';
import type { DesignNode, Point, Rect, VectorPath, VectorPoint, VectorShape } from './types.ts';

/*
 * Freely drawn shapes. Points carry their curve handles as offsets. A shape remembers the size
 * it was drawn at, so resizing a layer only stretches it and never touches the points.
 */

const tidy = (n: number): number => Math.round(n * 1000) / 1000 || 0;
const add = (p: Point, o?: Point): Point => (o ? { x: p.x + o.x, y: p.y + o.y } : p);

type Segment = [Point, Point, Point, Point];

/** Every piece of a path as a cubic curve. Straight pieces have their handles on the ends. */
export function segmentsOf(path: VectorPath): Segment[] {
  const { points, closed } = path;
  const out: Segment[] = [];
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    out.push([a, add(a, a.out), add(b, b.in), b]);
  }
  return out;
}

const none = (o?: Point): boolean => !o || (o.x === 0 && o.y === 0);
export const isStraight = (a: VectorPoint, b: VectorPoint): boolean => none(a.out) && none(b.in);

/** A spot on a piece. On a straight one `t` is how far along it is, as everywhere else, and not the slow start and end a curve has. */
export function pointOn([a, b, c, d]: Segment, t: number): Point {
  if (a.x === b.x && a.y === b.y && c.x === d.x && c.y === d.y) return { x: a.x + (d.x - a.x) * t, y: a.y + (d.y - a.y) * t };
  const u = 1 - t;
  const f = (p: number, q: number, r: number, s: number) => u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s;
  return { x: f(a.x, b.x, c.x, d.x), y: f(a.y, b.y, c.y, d.y) };
}

/** Where a curve turns back, per axis: the only places besides its ends that can stick out. */
function turns(p: number, q: number, r: number, s: number): number[] {
  const a = -p + 3 * q - 3 * r + s;
  const b = 2 * (p - 2 * q + r);
  const c = q - p;
  if (Math.abs(a) < 1e-9) return Math.abs(b) < 1e-9 ? [] : [-c / b].filter((t) => t > 0 && t < 1);
  const root = b * b - 4 * a * c;
  if (root < 0) return [];
  return [(-b + Math.sqrt(root)) / (2 * a), (-b - Math.sqrt(root)) / (2 * a)].filter((t) => t > 0 && t < 1);
}

export function boundsOfPaths(paths: VectorPath[]): Rect {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  const see = (p: Point) => { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); };
  for (const path of paths) {
    path.points.forEach(see);
    for (const s of segmentsOf(path)) {
      for (const t of [...turns(s[0].x, s[1].x, s[2].x, s[3].x), ...turns(s[0].y, s[1].y, s[2].y, s[3].y)]) see(pointOn(s, t));
    }
  }
  return x1 === Infinity ? { x: 0, y: 0, width: 0, height: 0 } : { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

const mapPaths = (paths: VectorPath[], point: (p: Point) => Point, vector: (p: Point) => Point): VectorPath[] =>
  paths.map((path) => ({
    closed: path.closed,
    points: path.points.map((p) => {
      const at = point(p);
      const out: VectorPoint = { x: tidy(at.x), y: tidy(at.y) };
      const round = (o: Point) => { const v = vector(o); return { x: tidy(v.x), y: tidy(v.y) }; };
      if (p.in) out.in = round(p.in);
      if (p.out) out.out = round(p.out);
      if (p.w !== undefined) out.w = p.w;
      return out;
    }),
  }));

export const transformPaths = (paths: VectorPath[], m: Matrix): VectorPath[] => mapPaths(
  paths, (p) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }), (p) => ({ x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y }),
);

/** Packs paths into a shape that starts at 0,0, and says where that corner was. */
export function shapeFrom(paths: VectorPath[], evenOdd = false): { shape: VectorShape; box: Rect } {
  const b = boundsOfPaths(paths);
  // A perfectly straight line has no height, but a layer needs some to be scaled.
  const box = { ...b, width: Math.max(1, b.width), height: Math.max(1, b.height) };
  return { box, shape: { width: tidy(box.width), height: tidy(box.height), evenOdd, paths: transformPaths(paths, [1, 0, 0, 1, -box.x, -box.y]) } };
}

/** The points of a layer at its current size, in its own space. */
export function localPaths(n: Pick<DesignNode, 'vector' | 'width' | 'height'>): VectorPath[] {
  const s = n.vector!;
  const sx = n.width / s.width;
  const sy = n.height / s.height;
  return Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6 ? s.paths : transformPaths(s.paths, [sx, 0, 0, sy, 0, 0]);
}

/** How far a handle reaches to make a quarter circle. */
const ROUND = 0.5522847498;

/** The lines a stroke is drawn along. For most layers that is their outline; where lines branch it is every line once. */
export const linesOf = (n: DesignNode): { paths: VectorPath[]; evenOdd: boolean } | null => (n.type === 'vector' ? { paths: localPaths(n), evenOdd: !!n.vector!.evenOdd } : outlineOf(n));

/** The outline of any shape layer, in its own space. Null for what has no outline: text, groups and lines. */
export function outlineOf(n: DesignNode): { paths: VectorPath[]; evenOdd: boolean } | null {
  const { width: w, height: h } = n;
  if (n.type === 'vector') return (n.vector!.network && networkOutline(localNetwork(n), !!n.vector!.evenOdd)) || { paths: localPaths(n), evenOdd: !!n.vector!.evenOdd };
  if (n.type === 'polygon') return { evenOdd: false, paths: [{ closed: true, points: polygonPoints(w, h, n.sides ?? 3, n.starRatio) }] };
  if (n.type === 'ellipse') {
    const cx = w / 2;
    const cy = h / 2;
    const oval = (rx: number, ry: number): VectorPath => {
      const kx = rx * ROUND;
      const ky = ry * ROUND;
      return {
        closed: true,
        points: [
          { x: cx, y: cy - ry, in: { x: -kx, y: 0 }, out: { x: kx, y: 0 } },
          { x: cx + rx, y: cy, in: { x: 0, y: -ky }, out: { x: 0, y: ky } },
          { x: cx, y: cy + ry, in: { x: kx, y: 0 }, out: { x: -kx, y: 0 } },
          { x: cx - rx, y: cy, in: { x: 0, y: ky }, out: { x: 0, y: -ky } },
        ],
      };
    };
    const a = n.arc;
    const sweep = a ? Math.max(1, Math.min(360, a.sweep)) : 360;
    const inner = a ? Math.max(0, Math.min(0.99, a.innerRatio)) : 0;
    if (!a || (sweep >= 360 && inner <= 0)) return { evenOdd: false, paths: [oval(cx, cy)] };
    if (sweep >= 360) return { evenOdd: true, paths: [oval(cx, cy), oval(cx * inner, cy * inner)] };

    const arcPoints = (rx: number, ry: number, startDeg: number, spanDeg: number): VectorPoint[] => {
      const segs = Math.max(1, Math.ceil(Math.abs(spanDeg) / 90));
      const step = ((spanDeg * Math.PI) / 180) / segs;
      const reach = (4 / 3) * Math.tan(step / 4);
      const pts: VectorPoint[] = [];
      for (let i = 0; i <= segs; i++) {
        const t = (startDeg * Math.PI) / 180 + step * i;
        const cos = Math.cos(t);
        const sin = Math.sin(t);
        const pt: VectorPoint = { x: cx + rx * cos, y: cy + ry * sin };
        if (i > 0) pt.in = { x: reach * rx * sin, y: -reach * ry * cos };
        if (i < segs) pt.out = { x: -reach * rx * sin, y: reach * ry * cos };
        pts.push(pt);
      }
      return pts;
    };
    const outerPts = arcPoints(cx, cy, a.start, sweep);
    if (inner <= 0) {
      return { evenOdd: false, paths: [{ closed: true, points: [...outerPts, { x: cx, y: cy }] }] };
    }
    const innerPts = arcPoints(cx * inner, cy * inner, a.start + sweep, -sweep);
    return { evenOdd: false, paths: [{ closed: true, points: [...outerPts, ...innerPts] }] };
  }
  if (n.type !== 'rectangle' && n.type !== 'frame') return null;
  // Too large corners shrink together, like in CSS.
  const [a, b, c, d] = n.radius;
  const fit = Math.min(1, w / Math.max(a + b, 0.01), w / Math.max(d + c, 0.01), h / Math.max(a + d, 0.01), h / Math.max(b + c, 0.01));
  const points: VectorPoint[] = [];
  const corner = (r: number, x: number, y: number, from: Point, to: Point) => {
    if (r <= 0) { points.push({ x, y }); return; }
    const k = r * ROUND;
    points.push({ x: x + from.x * r, y: y + from.y * r, out: { x: -from.x * k, y: -from.y * k } }, { x: x + to.x * r, y: y + to.y * r, in: { x: -to.x * k, y: -to.y * k } });
  };
  corner(a * fit, 0, 0, { x: 0, y: 1 }, { x: 1, y: 0 });
  corner(b * fit, w, 0, { x: -1, y: 0 }, { x: 0, y: 1 });
  corner(c * fit, w, h, { x: 0, y: -1 }, { x: -1, y: 0 });
  corner(d * fit, 0, h, { x: 1, y: 0 }, { x: 0, y: -1 });
  return { evenOdd: false, paths: [{ closed: true, points }] };
}

// ---------------------------------------------------------------- SVG path text

export function toPathText(paths: VectorPath[]): string {
  const at = (p: Point) => `${tidy(p.x)} ${tidy(p.y)}`;
  return paths.filter((p) => p.points.length > 1).map((path) => {
    const parts = [`M${at(path.points[0])}`];
    segmentsOf(path).forEach((s, i) => {
      const a = path.points[i];
      const b = path.points[(i + 1) % path.points.length];
      const last = path.closed && i === path.points.length - 1;
      if (isStraight(a, b)) { if (!last) parts.push(`L${at(s[3])}`); } else parts.push(`C${at(s[1])} ${at(s[2])} ${at(s[3])}`);
    });
    return parts.join('') + (path.closed ? 'Z' : '');
  }).join('');
}

/** An SVG arc as cubic curves, each at most a quarter turn. */
function arc(from: Point, rx: number, ry: number, turn: number, large: boolean, sweep: boolean, to: Point): [Point, Point, Point][] {
  if (!rx || !ry || (from.x === to.x && from.y === to.y)) return [[from, to, to]];
  const r = (turn * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const dx = (from.x - to.x) / 2;
  const dy = (from.y - to.y) / 2;
  const x = cos * dx + sin * dy;
  const y = -sin * dx + cos * dy;
  const grow = Math.sqrt(Math.max(1, (x * x) / (rx * rx) + (y * y) / (ry * ry)));
  const a = Math.abs(rx) * grow;
  const b = Math.abs(ry) * grow;
  const under = a * a * y * y + b * b * x * x;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (a * a * b * b - under) / under));
  const cx = (k * a * y) / b;
  const cy = (-k * b * x) / a;
  const start = Math.atan2((y - cy) / b, (x - cx) / a);
  let span = Math.atan2((-y - cy) / b, (-x - cx) / a) - start;
  if (sweep && span < 0) span += Math.PI * 2;
  if (!sweep && span > 0) span -= Math.PI * 2;
  const count = Math.max(1, Math.ceil(Math.abs(span) / (Math.PI / 2) - 1e-6));
  const step = span / count;
  const reach = (4 / 3) * Math.tan(step / 4);
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const place = (u: number, v: number): Point => ({ x: mid.x + cos * (cx + a * u) - sin * (cy + b * v), y: mid.y + sin * (cx + a * u) + cos * (cy + b * v) });
  return Array.from({ length: count }, (_, i) => {
    const t = start + step * i;
    const e = t + step;
    return [
      place(Math.cos(t) - reach * Math.sin(t), Math.sin(t) + reach * Math.cos(t)),
      place(Math.cos(e) + reach * Math.sin(e), Math.sin(e) - reach * Math.cos(e)),
      i === count - 1 ? to : place(Math.cos(e), Math.sin(e)),
    ] as [Point, Point, Point];
  });
}

const NEEDS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Reads the `d` of an SVG path. Stops at the first thing it can't read, as browsers do. */
export function fromPathText(d: string): VectorPath[] {
  const paths: VectorPath[] = [];
  let points: VectorPoint[] = [];
  let at: Point = { x: 0, y: 0 };
  let start = at;
  let handle: Point | null = null;
  let kind = '';
  const finish = (closed: boolean) => {
    if (closed && points.length > 1) {
      // Many files draw back to the start before closing; that isn't a point of its own.
      const first = points[0];
      const last = points[points.length - 1];
      if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3 && points.length > 2) {
        points.pop();
        if (last.in) first.in = last.in;
      }
    }
    if (points.length > 1) paths.push({ closed, points });
    points = [];
  };
  const curve = (c1: Point, c2: Point, to: Point) => {
    if (!points.length) points.push({ ...at });
    const from = points[points.length - 1];
    if (Math.hypot(c1.x - from.x, c1.y - from.y) > 1e-6) from.out = { x: c1.x - from.x, y: c1.y - from.y };
    const next: VectorPoint = { x: to.x, y: to.y };
    if (Math.hypot(c2.x - to.x, c2.y - to.y) > 1e-6) next.in = { x: c2.x - to.x, y: c2.y - to.y };
    points.push(next);
    at = to;
  };
  const token = /([MLHVCSQTAZ])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/gi;
  const rest = /\s*,?\s*/y;
  let i = 0;
  const number = (flag = false): number | null => {
    rest.lastIndex = i;
    rest.exec(d);
    i = Math.max(i, rest.lastIndex);
    if (flag) return d[i] === '0' || d[i] === '1' ? Number(d[i++]) : null; // Flags may be written without spaces.
    token.lastIndex = i;
    const m = token.exec(d);
    if (!m || m.index !== i || m[2] === undefined) return null;
    i = token.lastIndex;
    return Number(m[2]);
  };
  let command = '';
  while (i < d.length) {
    while (i < d.length && /[\s,]/.test(d[i])) i++;
    if (i >= d.length) break;
    if (/[a-z]/i.test(d[i])) command = d[i++];
    else if (!command || command === 'Z' || command === 'z') break;
    const up = command.toUpperCase();
    const need = NEEDS[up];
    if (need === undefined) break;
    const v: number[] = [];
    for (let k = 0; k < need; k++) {
      const n = number(up === 'A' && (k === 3 || k === 4));
      if (n === null) { finish(false); return paths; }
      v.push(n);
    }
    const rel = command !== up;
    const base = at;
    const p = (k: number): Point => ({ x: v[k] + (rel ? base.x : 0), y: v[k + 1] + (rel ? base.y : 0) });
    const smooth = (kinds: string): Point => (handle && kinds.includes(kind) ? { x: 2 * at.x - handle.x, y: 2 * at.y - handle.y } : at);
    let keep: Point | null = null;
    if (up === 'M') {
      finish(false);
      at = start = p(0);
      points.push({ ...at });
      command = rel ? 'l' : 'L';
    } else if (up === 'L') { const to = p(0); curve(at, to, to); }
    else if (up === 'H') { const to = { x: v[0] + (rel ? at.x : 0), y: at.y }; curve(at, to, to); }
    else if (up === 'V') { const to = { x: at.x, y: v[0] + (rel ? at.y : 0) }; curve(at, to, to); }
    else if (up === 'C') { keep = p(2); curve(p(0), keep, p(4)); }
    else if (up === 'S') { const c1 = smooth('CS'); keep = p(0); curve(c1, keep, p(2)); }
    else if (up === 'Q' || up === 'T') {
      const q = up === 'Q' ? p(0) : smooth('QT');
      const to = up === 'Q' ? p(2) : p(0);
      keep = q;
      curve({ x: at.x + (2 / 3) * (q.x - at.x), y: at.y + (2 / 3) * (q.y - at.y) }, { x: to.x + (2 / 3) * (q.x - to.x), y: to.y + (2 / 3) * (q.y - to.y) }, to);
    } else if (up === 'A') { for (const [c1, c2, to] of arc(at, v[0], v[1], v[2], !!v[3], !!v[4], p(5))) curve(c1, c2, to); }
    else { finish(true); at = start; }
    handle = keep;
    kind = up;
  }
  finish(false);
  return paths;
}

// ---------------------------------------------------------------- clicking

const flat = new WeakMap<VectorShape, { closed: boolean; line: Point[] }[]>();

/** Curves as short straight pieces, at the size the shape was drawn. */
function flatten(shape: VectorShape): { closed: boolean; line: Point[] }[] {
  let out = flat.get(shape);
  if (!out) {
    out = shape.paths.map((path) => ({
      closed: path.closed,
      line: [path.points[0], ...segmentsOf(path).flatMap((s, i) => {
        const a = path.points[i];
        const b = path.points[(i + 1) % path.points.length];
        return isStraight(a, b) ? [s[3]] : Array.from({ length: 16 }, (_, k) => pointOn(s, (k + 1) / 16));
      })],
    }));
    flat.set(shape, out);
  }
  return out;
}

const toSegment = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/** Whether a point in the layer's own space is on the shape: inside its fill, or within `reach` of its line. */
export function touchesVector(n: DesignNode, p: Point, reach: number, filled: boolean): boolean {
  const s = n.vector!;
  const at = { x: (p.x * s.width) / n.width, y: (p.y * s.height) / n.height };
  const scale = Math.max(0.0001, (n.width / s.width + n.height / s.height) / 2);
  let winding = 0;
  let crossings = 0;
  for (const { line } of flatten(s)) {
    for (let i = 0; i < line.length; i++) {
      const a = line[i];
      const b = line[(i + 1) % line.length];
      if (i < line.length - 1 && toSegment(at, a, b) * scale <= reach) return true;
      if (a.y > at.y === b.y > at.y) continue;
      if (at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) { crossings++; winding += b.y > a.y ? 1 : -1; }
    }
  }
  if (s.network) { const what = fillAt(s, at); return Array.isArray(what) || (what === 'layer' && filled); }
  return filled && (s.evenOdd ? crossings % 2 === 1 : winding !== 0);
}

/** The spot on a path closest to `p`: which piece, and how far along it. */
export function nearestOn(paths: VectorPath[], p: Point): { path: number; segment: number; t: number; distance: number } | null {
  let best: { path: number; segment: number; t: number; distance: number } | null = null;
  paths.forEach((path, pi) => segmentsOf(path).forEach((s, si) => {
    const far = (t: number) => { const q = pointOn(s, t); return Math.hypot(q.x - p.x, q.y - p.y); };
    let near = 0;
    for (let k = 1; k <= 40; k++) if (far(k / 40) < far(near)) near = k / 40;
    // Closer and closer around the best of those spots.
    let [lo, hi] = [Math.max(0, near - 1 / 40), Math.min(1, near + 1 / 40)];
    for (let i = 0; i < 24; i++) { const [a, b] = [lo + (hi - lo) / 3, hi - (hi - lo) / 3]; if (far(a) < far(b)) hi = b; else lo = a; }
    const t = (lo + hi) / 2;
    const distance = far(t);
    if (!best || distance < best.distance) best = { path: pi, segment: si, t, distance };
  }));
  return best;
}

/** Adds a point without changing the line's shape. */
export function splitAt(path: VectorPath, segment: number, t: number): VectorPath {
  const points = path.points.map((p) => ({ ...p }));
  const a = points[segment];
  const b = points[(segment + 1) % points.length];
  const mix = (p: Point, q: Point): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const off = (p: Point, from: Point): Point => ({ x: tidy(p.x - from.x), y: tidy(p.y - from.y) });
  // A new point is as thick as the line was there.
  const thick = a.w === undefined && b.w === undefined ? {} : { w: tidy((a.w ?? 1) + ((b.w ?? 1) - (a.w ?? 1)) * t * t * (3 - 2 * t)) };
  if (isStraight(a, b)) points.splice(segment + 1, 0, { ...mix(a, b), ...thick });
  else {
    const [p0, p1, p2, p3] = segmentsOf(path)[segment];
    const q0 = mix(p0, p1), q1 = mix(p1, p2), q2 = mix(p2, p3);
    const r0 = mix(q0, q1), r1 = mix(q1, q2);
    const at = mix(r0, r1);
    a.out = off(q0, a);
    b.in = off(q2, b);
    points.splice(segment + 1, 0, { ...at, in: off(r0, at), out: off(r1, at), ...thick });
  }
  return { closed: path.closed, points };
}

/** Turns a corner into a smooth point that follows its neighbours, or a smooth point into a corner. */
export function toggleSmooth(path: VectorPath, index: number): VectorPath {
  const p = path.points[index];
  return setPointMode(path, index, p?.in || p?.out ? 'corner' : 'smooth');
}

/** Explicitly converts a point to a sharp corner (no handles) or smooth curve point (mirrored tangents). */
export function setPointMode(path: VectorPath, index: number, mode: 'corner' | 'smooth'): VectorPath {
  if (index < 0 || index >= path.points.length) return path;
  const points = path.points.map((p) => ({ ...p }));
  const p = points[index];
  if (mode === 'corner') {
    delete p.in;
    delete p.out;
  } else {
    const before = points[index - 1] ?? (path.closed ? points[points.length - 1] : p);
    const after = points[index + 1] ?? (path.closed ? points[0] : p);
    const along = { x: (after.x - before.x) / 4, y: (after.y - before.y) / 4 };
    p.in = { x: tidy(-along.x), y: tidy(-along.y) };
    p.out = { x: tidy(along.x), y: tidy(along.y) };
  }
  return { closed: path.closed, points };
}

/** Inserts a new point midway along the segment following `index` without changing the curve shape. */
export function addPointAfter(path: VectorPath, index: number): { path: VectorPath; insertedIndex: number } {
  const segCount = path.closed ? path.points.length : path.points.length - 1;
  if (segCount <= 0) return { path, insertedIndex: 0 };
  const seg = Math.max(0, Math.min(segCount - 1, index));
  return { path: splitAt(path, seg, 0.5), insertedIndex: seg + 1 };
}

/** Deletes a single point from `paths[pathIndex]`, dropping subpaths with fewer than 2 points. */
export function deleteVectorPoint(paths: VectorPath[], pathIndex: number, pointIndex: number): VectorPath[] {
  return paths
    .map((path, i) => (i === pathIndex ? { ...path, points: path.points.filter((_, k) => k !== pointIndex) } : path))
    .filter((path) => path.points.length > 1);
}

/**
 * Splits a path at `pointIndex`:
 * - A closed path opens at `pointIndex` (keeping all points in order with an open seam).
 * - An open path splits into two open subpaths `[0..pointIndex]` and `[pointIndex..end]` (when interior).
 */
export function splitPathAt(paths: VectorPath[], pathIndex: number, pointIndex: number): VectorPath[] {
  const target = paths[pathIndex];
  if (!target || pointIndex < 0 || pointIndex >= target.points.length) return paths;
  const before = paths.slice(0, pathIndex);
  const after = paths.slice(pathIndex + 1);
  if (target.closed) {
    const rotated = [
      ...target.points.slice(pointIndex).map((p) => ({ ...p })),
      ...target.points.slice(0, pointIndex + 1).map((p) => ({ ...p })),
    ];
    delete rotated[0].in;
    delete rotated[rotated.length - 1].out;
    return [...before, { closed: false, points: rotated }, ...after];
  }
  if (pointIndex <= 0 || pointIndex >= target.points.length - 1) return paths;
  const firstPts = target.points.slice(0, pointIndex + 1).map((p) => ({ ...p }));
  const secondPts = target.points.slice(pointIndex).map((p) => ({ ...p }));
  delete firstPts[firstPts.length - 1].out;
  delete secondPts[0].in;
  const parts = [
    ...(firstPts.length > 1 ? [{ closed: false, points: firstPts }] : []),
    ...(secondPts.length > 1 ? [{ closed: false, points: secondPts }] : []),
  ];
  return [...before, ...parts, ...after];
}

function reversePath(path: VectorPath): VectorPath {
  return {
    closed: path.closed,
    points: [...path.points].reverse().map((p) => {
      const next: VectorPoint = { x: p.x, y: p.y };
      if (p.out) next.in = { ...p.out };
      if (p.in) next.out = { ...p.in };
      if (p.w !== undefined) next.w = p.w;
      return next;
    }),
  };
}

/** Loose ends of open lines. */
function endsOf(paths: VectorPath[]): { path: number; index: number; at: Point }[] {
  return paths.flatMap((p, path) => (p.closed || p.points.length < 2 ? [] : [0, p.points.length - 1].map((index) => ({ path, index, at: p.points[index] }))));
}

/**
 * Joins two loose ends: the selected one with the nearest other end, or without one the two that are
 * closest together. The two ends of one line close it. Null when nothing is loose.
 */
export function joinEnds(paths: VectorPath[], selected: { path: number; index: number } | null): { paths: VectorPath[]; point: { path: number; index: number } } | null {
  const ends = endsOf(paths);
  const own = selected && ends.find((e) => e.path === selected.path && e.index === selected.index);
  let best: { a: (typeof ends)[0]; b: (typeof ends)[0]; far: number } | null = null;
  for (const a of own ? [own] : ends) {
    for (const b of ends) {
      if (a === b) continue;
      const far = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y);
      // Equally near: joining another line comes before closing this one.
      if (!best || far < best.far || (far === best.far && best.a.path === best.b.path && a.path !== b.path)) best = { a, b, far };
    }
  }
  if (!best) return null;
  const { a, b, far } = best;
  const touching = far < 1e-3;
  if (a.path === b.path) {
    const points = paths[a.path].points.map((p) => ({ ...p }));
    // Ends that already touch become one point instead of two on top of each other.
    if (touching && points.length > 2) {
      const last = points.pop()!;
      if (last.in) points[0].in = last.in;
    }
    return { paths: paths.map((p, i) => (i === a.path ? { closed: true, points } : p)), point: { path: a.path, index: 0 } };
  }
  // The line keeps the direction it was drawn in when one of the ends is a start.
  const [from, to] = a.index === 0 ? [b, a] : [a, b];
  const first = from.index === 0 ? reversePath(paths[from.path]) : paths[from.path];
  const second = to.index === 0 ? paths[to.path] : reversePath(paths[to.path]);
  const left = first.points.map((p) => ({ ...p }));
  const right = second.points.map((p) => ({ ...p }));
  const seam = left.length - 1;
  if (touching) {
    const next = right.shift()!;
    if (next.out) left[seam].out = next.out;
  }
  const at = Math.min(a.path, b.path);
  const out = paths.filter((_, i) => i !== a.path && i !== b.path);
  out.splice(at, 0, { closed: false, points: [...left, ...right] });
  return { paths: out, point: { path: at, index: seam } };
}

/**
 * Joins open subpaths:
 * - If 2+ open subpaths exist, connects the two closest endpoints (reversing if needed) into one continuous path.
 * - If only 1 open subpath exists with >= 2 points, closes it.
 */
export function joinPaths(paths: VectorPath[], primaryIndex = 0): VectorPath[] {
  const openIndices = paths.map((p, i) => (!p.closed && p.points.length >= 2 ? i : -1)).filter((i) => i >= 0);
  if (!openIndices.length) return paths;
  if (openIndices.length === 1) {
    const idx = openIndices[0];
    return paths.map((p, i) => (i === idx ? { ...p, closed: true } : p));
  }
  const aIdx = openIndices.includes(primaryIndex) ? primaryIndex : openIndices[0];
  const bIdx = openIndices.find((i) => i !== aIdx)!;
  const a = paths[aIdx];
  const b = paths[bIdx];
  const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
  const a0 = a.points[0], a1 = a.points[a.points.length - 1];
  const b0 = b.points[0], b1 = b.points[b.points.length - 1];
  const options: { d: number; pa: VectorPath; pb: VectorPath }[] = [
    { d: dist(a1, b0), pa: a, pb: b },
    { d: dist(a1, b1), pa: a, pb: reversePath(b) },
    { d: dist(a0, b1), pa: b, pb: a },
    { d: dist(a0, b0), pa: reversePath(a), pb: b },
  ];
  options.sort((x, y) => x.d - y.d);
  const { pa, pb } = options[0];
  const left = pa.points.map((p) => ({ ...p }));
  const right = pb.points.map((p) => ({ ...p }));
  const mergedPoints = dist(left[left.length - 1], right[0]) < 1e-3
    ? [...left.slice(0, -1), { ...left[left.length - 1], out: right[0].out }, ...right.slice(1)]
    : [...left, ...right];
  const joined: VectorPath = { closed: false, points: mergedPoints };
  const out: VectorPath[] = [];
  paths.forEach((p, i) => {
    if (i === Math.min(aIdx, bIdx)) out.push(joined);
    else if (i !== Math.max(aIdx, bIdx)) out.push(p);
  });
  return out;
}
