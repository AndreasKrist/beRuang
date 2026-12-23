import type { Matrix } from './geometry.ts';
import type { DesignNode, NetSegment, NetVertex, Paint, Point, VectorNetwork, VectorPath, VectorPoint, VectorShape } from './types.ts';
import { boundsOfPaths, isStraight, pointOn, segmentsOf, splitAt } from './vector.ts';

/*
 * Drawn shapes as a network: points, and lines between any two of them, so a point can have three or more lines
 * and every closed area can have a color of its own. A shape only keeps a network when lines and one fill rule
 * can't say the same; `paths` is always there as well (every line exactly once), which is what strokes are drawn
 * from and what an older version of the editor understands.
 */

export type { NetSegment, NetVertex, VectorNetwork };
const tidy = (n: number): number => Math.round(n * 1000) / 1000 || 0;
const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const emptyNetwork = (): VectorNetwork => ({ vertices: [], segments: [], regions: [] });
const copyOf = (net: VectorNetwork): VectorNetwork => ({ vertices: net.vertices.map((v) => ({ ...v })), segments: net.segments.map((s) => ({ ...s })), regions: net.regions.map((r) => ({ ...r })) });
const nextId = (list: { id: number }[]): number => list.reduce((most, x) => Math.max(most, x.id), 0) + 1;

/** Which chain and place a point has in `paths`, and back. */
export interface Chains { paths: VectorPath[]; /** For every path, the id of the vertex at each point. */ vertices: number[][]; /** And the line that follows it. */ segments: number[][] }

// ---------------------------------------------------------------- to and from paths

/** Lines that only touch at their ends become one network. With `merge`, points and lines on top of each other are one. */
export function fromPaths(paths: VectorPath[], merge = 0): VectorNetwork {
  const net = emptyNetwork();
  const vertexAt = (p: VectorPoint): number => {
    const known = merge ? net.vertices.find((v) => far(v, p) <= merge) : undefined;
    if (known) return known.id;
    net.vertices.push({ id: net.vertices.length + 1, x: p.x, y: p.y, ...(p.w === undefined ? {} : { w: p.w }) });
    return net.vertices.length;
  };
  for (const path of paths) {
    const ids = path.points.map(vertexAt);
    for (let i = 0; i < path.points.length - (path.closed ? 0 : 1); i++) {
      const j = (i + 1) % path.points.length;
      const [p, q] = [path.points[i], path.points[j]];
      const s: NetSegment = { id: net.segments.length + 1, a: ids[i], b: ids[j], ...(p.out ? { ao: { ...p.out } } : {}), ...(q.in ? { bo: { ...q.in } } : {}) };
      if (merge) {
        if (s.a === s.b && isShort(net, s, merge)) continue;
        const mid = pointOn(curveOf(net, s), 0.5);
        if (net.segments.some((o) => ((o.a === s.a && o.b === s.b) || (o.a === s.b && o.b === s.a)) && far(pointOn(curveOf(net, o), 0.5), mid) <= merge * 2)) continue;
      }
      net.segments.push(s);
    }
  }
  return net;
}
const isShort = (net: VectorNetwork, s: NetSegment, merge: number): boolean => { const c = curveOf(net, s); return [0.25, 0.5, 0.75].every((t) => far(pointOn(c, t), c[0]) <= merge); };

const vertexMap = (net: VectorNetwork): Map<number, NetVertex> => new Map(net.vertices.map((v) => [v.id, v]));
const find = (net: VectorNetwork, id: number): NetVertex => net.vertices.find((v) => v.id === id)!;
/** A line of the network as a cubic curve, from `a` to `b`. */
export function curveOf(net: VectorNetwork, s: NetSegment, at?: Map<number, NetVertex>): [Point, Point, Point, Point] {
  const a = at?.get(s.a) ?? find(net, s.a);
  const b = at?.get(s.b) ?? find(net, s.b);
  return [a, s.ao ? { x: a.x + s.ao.x, y: a.y + s.ao.y } : a, s.bo ? { x: b.x + s.bo.x, y: b.y + s.bo.y } : b, b];
}

/** The lines at every point. A line that comes back to its own point counts twice. */
function linesAt(net: VectorNetwork): Map<number, NetSegment[]> {
  const out = new Map<number, NetSegment[]>(net.vertices.map((v) => [v.id, []]));
  for (const s of net.segments) { out.get(s.a)?.push(s); out.get(s.b)?.push(s); }
  return out;
}

/** Every line exactly once, in as few and as long runs as possible. Where lines branch, each run ends. */
export function toChains(net: VectorNetwork): Chains {
  const out: Chains = { paths: [], vertices: [], segments: [] };
  const at = linesAt(net);
  const by = vertexMap(net);
  const used = new Set<number>();
  const plain = (id: number): boolean => at.get(id)!.length === 2;
  const walk = (start: number, first: NetSegment) => {
    const ids = [start];
    const lines: number[] = [];
    const points: VectorPoint[] = [pointAt(by.get(start)!)];
    let from = start;
    let s: NetSegment | undefined = first;
    while (s) {
      used.add(s.id);
      const forward: boolean = s.a === from;
      const [leave, arrive] = forward ? [s.ao, s.bo] : [s.bo, s.ao];
      const to: number = forward ? s.b : s.a;
      if (leave) points[points.length - 1].out = { ...leave };
      lines.push(s.id);
      if (to === start && (plain(start) || lines.length > 1 || s.a === s.b)) {
        if (arrive) points[0].in = { ...arrive };
        // Round and back at the start: closed. A single point with a loop needs a second one to be drawn.
        if (points.length === 1) {
          const [p] = points;
          const half = splitAt({ closed: false, points: [{ x: p.x, y: p.y, ...(p.out ? { out: p.out } : {}) }, { x: p.x, y: p.y, ...(p.in ? { in: p.in } : {}) }] }, 0, 0.5).points;
          out.paths.push({ closed: true, points: [{ ...half[0], ...(half[2].in ? { in: half[2].in } : {}) }, half[1]] });
          out.vertices.push([start, start]);
          out.segments.push([s.id, s.id]);
          return;
        }
        out.paths.push({ closed: true, points });
        out.vertices.push(ids);
        out.segments.push(lines);
        return;
      }
      const next = pointAt(by.get(to)!);
      if (arrive) next.in = { ...arrive };
      points.push(next);
      ids.push(to);
      from = to;
      s = plain(to) ? at.get(to)!.find((o) => !used.has(o.id)) : undefined;
    }
    out.paths.push({ closed: false, points });
    out.vertices.push(ids);
    out.segments.push(lines);
  };
  // Runs keep the order and the direction they were drawn in: from a loose or branching end, else from the first point.
  for (const v of net.vertices) if (!plain(v.id)) for (const s of at.get(v.id)!) if (!used.has(s.id) && (s.a === v.id || !startsElsewhere(s, plain, used, at))) walk(v.id, s);
  for (const v of net.vertices) for (const s of at.get(v.id)!) if (!used.has(s.id)) walk(v.id, s.a === v.id ? s : at.get(v.id)!.find((o) => o.a === v.id && !used.has(o.id)) ?? s);
  return ordered(out, net);
}
const pointAt = (v: NetVertex): VectorPoint => ({ x: v.x, y: v.y, ...(v.w === undefined ? {} : { w: v.w }) });
/** Following a run against its direction: whether it has a proper start at its other end. */
function startsElsewhere(s: NetSegment, plain: (id: number) => boolean, used: Set<number>, at: Map<number, NetSegment[]>): boolean {
  let now = s;
  const seen = new Set<number>();
  while (!seen.has(now.id)) {
    seen.add(now.id);
    if (!plain(now.a)) return true;
    const next = at.get(now.a)!.find((o) => o.id !== now.id && !used.has(o.id));
    if (!next || next.b !== now.a) return false;
    now = next;
  }
  return false;
}
/** Runs in the order of their first line. */
function ordered(c: Chains, net: VectorNetwork): Chains {
  const place = new Map(net.segments.map((s, i) => [s.id, i]));
  const order = c.paths.map((_, i) => i).sort((i, j) => Math.min(...c.segments[i].map((s) => place.get(s)!)) - Math.min(...c.segments[j].map((s) => place.get(s)!)));
  return { paths: order.map((i) => c.paths[i]), vertices: order.map((i) => c.vertices[i]), segments: order.map((i) => c.segments[i]) };
}

// ---------------------------------------------------------------- areas

interface Half { s: NetSegment; /** Along the line, or against it. */ along: boolean }
/** A closed area: a loop around it, and the loops of what lies inside it and is not part of it. */
export interface Face { key: string; outer: Half[]; holes: Half[][]; /** A spot well inside. */ spot: Point; /** Not really closed: an open line, filled as if its ends were joined. */ open?: boolean }

const flatCurve = (c: [Point, Point, Point, Point], along: boolean): Point[] => {
  const straight = c[0].x === c[1].x && c[0].y === c[1].y && c[2].x === c[3].x && c[2].y === c[3].y;
  const list = straight ? [c[0], c[3]] : Array.from({ length: 17 }, (_, k) => pointOn(c, k / 16));
  return along ? list : list.reverse();
};
const flatLoop = (net: VectorNetwork, loop: Half[], at: Map<number, NetVertex>): Point[] => loop.flatMap((h) => flatCurve(curveOf(net, h.s, at), h.along).slice(0, -1));
const areaOf = (line: Point[]): number => line.reduce((sum, p, i) => { const q = line[(i + 1) % line.length]; return sum + p.x * q.y - q.x * p.y; }, 0) / 2;
const isInside = (lines: Point[][], p: Point): boolean => {
  let odd = false;
  for (const line of lines) for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [a, b] = [line[i], line[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
};
/** The middle of the widest stretch inside, on a few lines across. */
function spotIn(lines: Point[][]): Point | null {
  const ys = [...new Set(lines.flat().map((p) => p.y))].sort((a, b) => a - b);
  let best: { at: Point; size: number } | null = null;
  const bands = ys.slice(1).map((y, i) => [ys[i], y]).filter(([a, b]) => b - a > 1e-6).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0])).slice(0, 12);
  for (const [top, bottom] of bands) {
    const y = (top + bottom) / 2;
    const xs = lines.flatMap((line) => line.flatMap((a, i) => { const b = line[(i + 1) % line.length]; return a.y > y !== b.y > y ? [((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x] : []; })).sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const size = Math.min(xs[i + 1] - xs[i], (bottom - top) * 4);
      if (!best || size > best.size) best = { at: { x: (xs[i] + xs[i + 1]) / 2, y }, size };
    }
  }
  return best && best.size > 1e-6 ? best.at : null;
}

const known = new WeakMap<VectorNetwork, Face[]>();
/** Every closed area. An open line without branches counts as closed, because that is how it is filled. */
export function facesOf(net: VectorNetwork): Face[] {
  const old = known.get(net);
  if (old) return old;
  const at = vertexMap(net);
  const lines = linesAt(net);
  // Which lines hang together.
  const part = new Map<number, number>();
  const parts: NetSegment[][] = [];
  for (const v of net.vertices) {
    if (part.has(v.id)) continue;
    const list = new Set<NetSegment>();
    const todo = [v.id];
    part.set(v.id, parts.length);
    while (todo.length) for (const s of lines.get(todo.pop()!)!) { list.add(s); for (const id of [s.a, s.b]) if (!part.has(id)) { part.set(id, parts.length); todo.push(id); } }
    parts.push([...list]);
  }
  interface Loop { part: number; halves: Half[]; flat: Point[]; area: number; outside: boolean; open?: boolean }
  const loops: Loop[] = [];
  parts.forEach((segments, pi) => {
    if (!segments.length) return;
    const branched = segments.some((s) => lines.get(s.a)!.length > 2 || lines.get(s.b)!.length > 2);
    if (!branched) {
      const mine = new Set(segments.map((s) => s.id));
      const chains = toChains({ vertices: net.vertices.filter((v) => part.get(v.id) === pi), segments: net.segments.filter((s) => mine.has(s.id)), regions: [] });
      if (segments.length < 2 && !segments[0].ao && !segments[0].bo) return;
      const by = new Map(segments.map((s) => [s.id, s]));
      const halves = [...new Set(chains.segments[0])].map((id, i) => ({ s: by.get(id)!, along: by.get(id)!.a === chains.vertices[0][i] }));
      const flat = flatLoop(net, halves, at);
      const { s, along } = halves[halves.length - 1];
      if (!chains.paths[0].closed) flat.push(at.get(along ? s.b : s.a)!);
      const area = areaOf(flat);
      loops.push({ part: pi, halves, flat, area, outside: false, open: !chains.paths[0].closed }, { part: pi, halves: back(halves), flat: [...flat].reverse(), area: -area, outside: true });
      return;
    }
    // Lines that lead nowhere don't enclose anything.
    const live = new Set(segments);
    for (let again = true; again;) {
      again = false;
      const count = new Map<number, number>();
      for (const s of live) for (const id of [s.a, s.b]) count.set(id, (count.get(id) ?? 0) + 1);
      for (const s of live) if (count.get(s.a) === 1 || count.get(s.b) === 1) { live.delete(s); again = true; }
    }
    // Around every point, the lines in the order of the direction they leave in.
    const leaving = new Map<number, { h: Half; angle: number }[]>();
    for (const s of live) for (const along of [true, false]) {
      const c = curveOf(net, s, at);
      const list = flatCurve(c, along);
      const from = list[0];
      const reach = Math.max(1e-6, list.reduce((sum, p, i) => sum + (i ? far(p, list[i - 1]) : 0), 0));
      const near = pointOn(along ? c : [c[3], c[2], c[1], c[0]], Math.min(0.05, 2 / reach + 0.004));
      const id = along ? s.a : s.b;
      const e = { h: { s, along }, angle: Math.atan2(near.y - from.y, near.x - from.x) };
      const all = leaving.get(id);
      if (all) all.push(e); else leaving.set(id, [e]);
    }
    for (const list of leaving.values()) list.sort((a, b) => a.angle - b.angle);
    const seen = new Set<string>();
    const name = (h: Half) => `${h.s.id}${h.along ? '+' : '-'}`;
    const mine: Loop[] = [];
    for (const s of live) for (const along of [true, false]) {
      let h: Half = { s, along };
      if (seen.has(name(h))) continue;
      const halves: Half[] = [];
      while (!seen.has(name(h))) {
        seen.add(name(h));
        halves.push(h);
        const now: Half = h;
        const list = leaving.get(now.along ? now.s.b : now.s.a)!;
        const i = list.findIndex((e) => e.h.s === now.s && e.h.along !== now.along);
        h = list[(i + list.length - 1) % list.length].h;
      }
      const flat = flatLoop(net, halves, at);
      mine.push({ part: pi, halves, flat, area: areaOf(flat), outside: false });
    }
    // Going round the outside gives the only loop that turns the other way.
    const outer = mine.reduce((a, b) => (b.area < a.area ? b : a), mine[0]);
    if (outer) outer.outside = true;
    loops.push(...mine);
  });
  const areas = loops.filter((l) => !l.outside && Math.abs(l.area) > 1e-9);
  const holes = new Map<Loop, Loop[]>();
  for (const l of loops.filter((o) => o.outside)) {
    const around = areas.filter((a) => a.part !== l.part && Math.abs(a.area) > Math.abs(l.area) && l.flat.every((p) => isInside([a.flat], p))).sort((a, b) => Math.abs(a.area) - Math.abs(b.area))[0];
    if (around) holes.set(around, [...(holes.get(around) ?? []), l]);
  }
  const faces = areas.flatMap((l): Face[] => {
    const inner = holes.get(l) ?? [];
    const spot = spotIn([l.flat, ...inner.map((h) => h.flat)]);
    if (!spot) return [];
    const turn = (o: Loop, plus: boolean) => (o.area > 0 === plus ? o.halves : back(o.halves));
    // Loops around each other run in opposite directions, so either fill rule leaves the hole open.
    const nested = inner.length > 0 || [...holes.values()].some((list) => list.some((h) => h.part === l.part));
    return [{ key: [...new Set(l.halves.map((h) => h.s.id))].sort((a, b) => a - b).join(), outer: nested ? turn(l, true) : l.halves, holes: inner.map((h) => turn(h, false)), spot, ...(l.open ? { open: true } : {}) }];
  });
  known.set(net, faces);
  return faces;
}
const back = (list: Half[]): Half[] => [...list].reverse().map((h) => ({ s: h.s, along: !h.along }));

/** Loops of halves as closed paths. Lines that two of the areas share are left out, so no seam shows between them. */
function outline(net: VectorNetwork, faces: Face[]): VectorPath[] {
  const at = vertexMap(net);
  const all = faces.flatMap((f) => [f.outer, ...f.holes]);
  const times = new Map<number, number>();
  for (const loop of all) for (const h of loop) times.set(h.s.id, (times.get(h.s.id) ?? 0) + 1);
  const pathOf = (loop: Half[]): VectorPath => {
    const points: VectorPoint[] = loop.map((h) => { const v = at.get(h.along ? h.s.a : h.s.b)!; const out = h.along ? h.s.ao : h.s.bo; return { x: v.x, y: v.y, ...(out ? { out: { ...out } } : {}) }; });
    const last = loop[loop.length - 1];
    const end = at.get(last.along ? last.s.b : last.s.a)!;
    const open = far(end, points[0]) > 1e-9;
    if (open) points.push({ x: end.x, y: end.y });
    loop.forEach((h, i) => { const into = h.along ? h.s.bo : h.s.ao; if (into) points[(i + 1) % points.length].in = { ...into }; });
    if (points.length === 1) {
      const [p] = points;
      const half = splitAt({ closed: false, points: [{ x: p.x, y: p.y, ...(p.out ? { out: p.out } : {}) }, { x: p.x, y: p.y, ...(p.in ? { in: p.in } : {}) }] }, 0, 0.5).points;
      return { closed: true, points: [{ ...half[0], ...(half[2].in ? { in: half[2].in } : {}) }, half[1]] };
    }
    return { closed: true, points };
  };
  const out: VectorPath[] = [];
  const rest: Half[] = [];
  for (const loop of all) {
    if (loop.every((h) => times.get(h.s.id) === 1)) out.push(pathOf(loop));
    else rest.push(...loop.filter((h) => times.get(h.s.id) === 1));
  }
  const from = new Map<number, Half[]>();
  for (const h of rest) { const id = h.along ? h.s.a : h.s.b; from.set(id, [...(from.get(id) ?? []), h]); }
  const taken = new Set<Half>();
  for (const first of rest) {
    if (taken.has(first)) continue;
    const loop: Half[] = [];
    let h: Half | undefined = first;
    while (h && !taken.has(h)) { taken.add(h); loop.push(h); const end: number = h.along ? h.s.b : h.s.a; h = from.get(end)?.find((o) => !taken.has(o)); }
    if (loop.length) out.push(pathOf(loop));
  }
  return out;
}

export interface FillGroup { paths: VectorPath[]; evenOdd: boolean; /** Missing: the fills of the layer itself. */ fills?: Paint[] }
const groups = new WeakMap<VectorNetwork, FillGroup[]>();
const regionOf = (net: VectorNetwork, face: Face) => net.regions.find((r) => r.around.join() === face.key);

/** What to fill and with what: everything in the layer's own fills together, then each area with a color of its own. */
export function fillGroups(net: VectorNetwork, evenOdd = false): FillGroup[] {
  const old = groups.get(net);
  if (old && (old[0]?.evenOdd ?? evenOdd) === evenOdd) return old;
  const faces = facesOf(net);
  const plain = faces.filter((f) => !regionOf(net, f));
  const own = new Map<string, { fills: Paint[]; faces: Face[] }>();
  for (const f of faces) {
    const r = regionOf(net, f);
    if (!r?.fills.length) continue;
    // Neighbours in the same color are drawn as one, so there is no seam between them.
    const key = JSON.stringify(r.fills.map(({ id: _id, ...p }) => p));
    const same = own.get(key);
    if (same) same.faces.push(f); else own.set(key, { fills: r.fills, faces: [f] });
  }
  const out: FillGroup[] = [...(plain.length ? [{ paths: outline(net, plain), evenOdd }] : []), ...[...own.values()].map((g) => ({ paths: outline(net, g.faces), evenOdd, fills: g.fills }))];
  groups.set(net, out);
  return out;
}

/** The edge of everything that is filled, for combining shapes, masks and clicks. Null when nothing is closed. */
export function networkOutline(net: VectorNetwork, evenOdd = false): { paths: VectorPath[]; evenOdd: boolean } | null {
  const faces = facesOf(net).filter((f) => regionOf(net, f)?.fills.length !== 0);
  return faces.length ? { paths: outline(net, faces), evenOdd } : null;
}

const flatPath = (path: VectorPath): Point[] => segmentsOf(path).flatMap((s) => flatCurve(s, true).slice(0, -1)).concat(path.closed ? [] : path.points.slice(-1));
function winding(paths: Point[][], p: Point): { odd: boolean; turns: number } {
  let odd = false;
  let turns = 0;
  for (const line of paths) for (let i = 0; i < line.length; i++) {
    const [a, b] = [line[i], line[(i + 1) % line.length]];
    if (a.y > p.y === b.y > p.y || p.x >= ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) continue;
    odd = !odd;
    turns += b.y > a.y ? 1 : -1;
  }
  return { odd, turns };
}
const filledAt = (paths: Point[][], evenOdd: boolean, p: Point): boolean => { const w = winding(paths, p); return evenOdd ? w.odd : w.turns !== 0; };

/** What is at a spot: a color of its own, the layer's fills, a hole, or nothing at all. */
export function fillAt(shape: Pick<VectorShape, 'paths' | 'network' | 'evenOdd'>, p: Point): Paint[] | 'layer' | 'hole' | 'outside' {
  const { network: net } = shape;
  if (!net) {
    const lines = shape.paths.map(flatPath);
    return filledAt(lines, !!shape.evenOdd, p) ? 'layer' : lines.some((l) => filledAt([l], true, p)) ? 'hole' : 'outside';
  }
  const at = vertexMap(net);
  const found = facesOf(net).filter((f) => isInside([flatLoop(net, f.outer, at), ...f.holes.map((h) => flatLoop(net, h, at))], p));
  if (!found.length) return 'outside';
  const own = found.map((f) => regionOf(net, f)).find((r) => r?.fills.length);
  if (own) return own.fills;
  return found.some((f) => !regionOf(net, f)) ? 'layer' : 'hole';
}
/** The closed area under a point. */
export function faceAt(net: VectorNetwork, p: Point): Face | null {
  const at = vertexMap(net);
  return facesOf(net).filter((f) => isInside([flatLoop(net, f.outer, at), ...f.holes.map((h) => flatLoop(net, h, at))], p)).sort((a, b) => a.outer.length - b.outer.length)[0] ?? null;
}
export const facePaths = (net: VectorNetwork, face: Face): VectorPath[] => outline(net, [face]);

/** After lines changed: every area keeps the color it had, by its lines when they are the same ones, or else by where it is. */
export function keepFills(next: VectorNetwork, before: Pick<VectorShape, 'paths' | 'network' | 'evenOdd'>): VectorNetwork {
  const old = new Map(before.network?.regions.map((r) => [r.around.join(), r.fills]));
  const oldFaces = new Set(before.network ? facesOf(before.network).map((f) => f.key) : []);
  const bare: VectorNetwork = { ...next, regions: [] };
  const regions = facesOf(bare).flatMap((f) => {
    const around = f.key.split(',').map(Number);
    if (oldFaces.has(f.key)) { const fills = old.get(f.key); return fills ? [{ around, fills }] : []; }
    const was = fillAt(before, f.spot);
    // An area that came open doesn't keep a color of its own.
    if (f.open && Array.isArray(was)) return [];
    return was === 'hole' ? [{ around, fills: [] }] : was === 'layer' || was === 'outside' ? [] : [{ around, fills: was }];
  });
  return { ...bare, regions };
}

// ---------------------------------------------------------------- shapes

const networks = new WeakMap<VectorShape, VectorNetwork>();
/** The network of any drawn shape. One from before networks is turned into one here, with the same areas filled. */
export function networkOf(shape: VectorShape): VectorNetwork {
  if (shape.network) return shape.network;
  let net = networks.get(shape);
  if (!net) networks.set(shape, net = keepFills(fromPaths(shape.paths), shape));
  return net;
}

export const transformNetwork = (net: VectorNetwork, m: Matrix): VectorNetwork => {
  const turn = (o?: Point) => o && { x: tidy(m[0] * o.x + m[2] * o.y), y: tidy(m[1] * o.x + m[3] * o.y) };
  return {
    vertices: net.vertices.map((v) => ({ ...v, x: tidy(m[0] * v.x + m[2] * v.y + m[4]), y: tidy(m[1] * v.x + m[3] * v.y + m[5]) })),
    segments: net.segments.map(({ id, a, b, ao, bo }) => ({ id, a, b, ...(ao ? { ao: turn(ao) } : {}), ...(bo ? { bo: turn(bo) } : {}) })),
    regions: net.regions,
  };
};

/** Whether lines and one fill rule can say the same as this network. Then that is what gets saved. */
function plainRule(net: VectorNetwork, paths: VectorPath[], evenOdd: boolean): boolean | null {
  if (net.regions.some((r) => r.fills.length)) return null;
  for (const list of linesAt(net).values()) if (list.length > 2) return null;
  const lines = paths.map(flatPath);
  const faces = facesOf(net);
  return [evenOdd, !evenOdd].find((rule) => faces.every((f) => filledAt(lines, rule, f.spot) === !regionOf(net, f))) ?? null;
}

/** Packs a network into a shape that starts at 0,0, and says where that corner was. */
export function shapeOfNetwork(net: VectorNetwork, evenOdd = false): { shape: VectorShape; box: { x: number; y: number; width: number; height: number } } {
  const lines = linesAt(net);
  const used: VectorNetwork = { ...net, vertices: net.vertices.filter((v) => lines.get(v.id)!.length) };
  const b = boundsOfPaths(toChains(used).paths);
  const box = { ...b, width: Math.max(1, b.width), height: Math.max(1, b.height) };
  // Colors of areas that are gone go too.
  const keys = new Set(facesOf({ ...used, regions: [] }).map((f) => f.key));
  const moved = transformNetwork({ ...used, regions: used.regions.filter((r) => keys.has(r.around.join())) }, [1, 0, 0, 1, -box.x, -box.y]);
  const { paths } = toChains(moved);
  const size = { width: tidy(box.width), height: tidy(box.height) };
  const rule = plainRule(moved, paths, evenOdd);
  return { box, shape: rule === null ? { ...size, evenOdd, paths, network: moved } : { ...size, evenOdd: rule, paths } };
}

// ---------------------------------------------------------------- changing it

export const moveVertices = (net: VectorNetwork, ids: number[], d: Point): VectorNetwork => ({ ...net, vertices: net.vertices.map((v) => (ids.includes(v.id) ? { ...v, x: v.x + d.x, y: v.y + d.y } : v)) });

/** Pulls the handle a line has at one of its ends. `twin` is the line on the other side that should turn along. */
export function setHandle(net: VectorNetwork, segment: number, end: 'a' | 'b', handle: Point | undefined, twin?: { segment: number; end: 'a' | 'b' }): VectorNetwork {
  const key = (e: 'a' | 'b') => (e === 'a' ? 'ao' : 'bo');
  return { ...net, segments: net.segments.map((s) => {
    if (s.id === segment) return { ...s, [key(end)]: handle };
    if (!twin || s.id !== twin.segment || !handle) return s;
    const old = s[key(twin.end)];
    const [size, length] = [old ? Math.hypot(old.x, old.y) : 0, Math.hypot(handle.x, handle.y)];
    return size && length ? { ...s, [key(twin.end)]: { x: (-handle.x / length) * size, y: (-handle.y / length) * size } } : s;
  }) };
}

/** A new point on a line, which keeps its shape. */
export function splitSegment(net: VectorNetwork, id: number, t: number): { net: VectorNetwork; vertex: number } {
  const s = net.segments.find((o) => o.id === id)!;
  const [a, b] = [find(net, s.a), find(net, s.b)];
  const [p, m, q] = splitAt({ closed: false, points: [{ ...pointAt(a), ...(s.ao ? { out: s.ao } : {}) }, { ...pointAt(b), ...(s.bo ? { in: s.bo } : {}) }] }, 0, t).points;
  const vertex = nextId(net.vertices);
  const fresh = nextId(net.segments);
  const first: NetSegment = { id, a: s.a, b: vertex, ...(p.out ? { ao: p.out } : {}), ...(m.in ? { bo: m.in } : {}) };
  const second: NetSegment = { id: fresh, a: vertex, b: s.b, ...(m.out ? { ao: m.out } : {}), ...(q.in ? { bo: q.in } : {}) };
  return {
    vertex,
    net: {
      vertices: [...net.vertices, { id: vertex, x: m.x, y: m.y, ...(m.w === undefined ? {} : { w: m.w }) }],
      segments: net.segments.flatMap((o) => (o.id === id ? [first, second] : [o])),
      regions: net.regions.map((r) => (r.around.includes(id) ? { ...r, around: [...r.around, fresh].sort((x, y) => x - y) } : r)),
    },
  };
}

/** Bends a line so that it goes through a point, `t` along it. */
export function bendSegment(net: VectorNetwork, id: number, t: number, to: Point): VectorNetwork {
  const s = net.segments.find((o) => o.id === id)!;
  const c = curveOf(net, s);
  const spot = pointOn(c, t);
  // A straight line gets handles first, a third along, so it bends instead of kinking.
  const [h1, h2] = s.ao || s.bo ? [c[1], c[2]] : [{ x: c[0].x + (c[3].x - c[0].x) / 3, y: c[0].y + (c[3].y - c[0].y) / 3 }, { x: c[3].x - (c[3].x - c[0].x) / 3, y: c[3].y - (c[3].y - c[0].y) / 3 }];
  const k = Math.max(0.12, Math.min(0.88, t));
  const [w1, w2] = [3 * (1 - k) ** 2 * k, 3 * (1 - k) * k * k];
  // Both handles share the way, the nearer one takes more of it.
  const share = 1 / (w1 * w1 + w2 * w2);
  const d = { x: to.x - spot.x, y: to.y - spot.y };
  const off = (h: Point, p: Point, w: number): Point => ({ x: h.x - p.x + d.x * w * share, y: h.y - p.y + d.y * w * share });
  return { ...net, segments: net.segments.map((o) => (o.id === id ? { ...o, ao: off(h1, c[0], w1), bo: off(h2, c[3], w2) } : o)) };
}

export function addVertex(net: VectorNetwork, p: Point): { net: VectorNetwork; vertex: number } {
  const vertex = nextId(net.vertices);
  return { vertex, net: { ...net, vertices: [...net.vertices, { id: vertex, x: p.x, y: p.y }] } };
}
/** A line between two points. Null when there already is a straight one, or it would go nowhere. */
export function connect(net: VectorNetwork, a: number, b: number, ao?: Point, bo?: Point): VectorNetwork | null {
  if (a === b && !ao && !bo) return null;
  if (!ao && !bo && net.segments.some((s) => !s.ao && !s.bo && ((s.a === a && s.b === b) || (s.a === b && s.b === a)))) return null;
  return { ...net, segments: [...net.segments, { id: nextId(net.segments), a, b, ...(ao ? { ao } : {}), ...(bo ? { bo } : {}) }] };
}

/** Removes lines, and points nothing is left at. */
export function deleteSegments(net: VectorNetwork, ids: number[]): VectorNetwork {
  const segments = net.segments.filter((s) => !ids.includes(s.id));
  const used = new Set(segments.flatMap((s) => [s.a, s.b]));
  return { ...net, segments, vertices: net.vertices.filter((v) => used.has(v.id)) };
}

/** Removes points. The line goes on where one had two neighbours; where lines branched, they go too. */
export function deleteVertices(net: VectorNetwork, ids: number[]): VectorNetwork {
  let next = copyOf(net);
  for (const id of ids) {
    const at = linesAt(next).get(id);
    if (!at) continue;
    const [s, o] = at;
    if (at.length === 2 && s.id !== o.id) {
      const [from, ao] = s.a === id ? [s.b, s.bo] : [s.a, s.ao];
      const [to, bo] = o.a === id ? [o.b, o.bo] : [o.a, o.ao];
      const double = next.segments.some((x) => x.id !== s.id && x.id !== o.id && ((x.a === from && x.b === to) || (x.a === to && x.b === from)) && !x.ao && !x.bo) && !ao && !bo;
      const forward = s.b === id;
      const joined: NetSegment = forward ? { id: s.id, a: from, b: to, ...(ao ? { ao } : {}), ...(bo ? { bo } : {}) } : { id: s.id, a: to, b: from, ...(bo ? { ao: bo } : {}), ...(ao ? { bo: ao } : {}) };
      next.segments = next.segments.flatMap((x) => (x.id === o.id ? [] : x.id === s.id ? (from === to && !ao && !bo || double ? [] : [joined]) : [x]));
    } else next.segments = next.segments.filter((x) => x.a !== id && x.b !== id);
    next.vertices = next.vertices.filter((v) => v.id !== id);
    next = deleteSegments(next, []);
  }
  return next;
}

/** Takes the lines at a point apart: each gets an end of its own there. Returns the point the last one got. */
export function splitVertex(net: VectorNetwork, id: number): { net: VectorNetwork; vertex: number } | null {
  if ((linesAt(net).get(id)?.length ?? 0) < 2) return null;
  const v = find(net, id);
  const vertices = [...net.vertices];
  let first = true;
  let last = id;
  const own = (): number => { if (first) { first = false; return id; } last = nextId(vertices); vertices.push({ ...v, id: last }); return last; };
  const segments = net.segments.map((s) => (s.a === id || s.b === id ? { ...s, ...(s.b === id ? { b: own() } : {}), ...(s.a === id ? { a: own() } : {}) } : s));
  return { net: { ...net, vertices, segments }, vertex: last };
}

/** Makes one point out of two. Straight lines that end up on top of each other become one. */
export function mergeVertices(net: VectorNetwork, keep: number, gone: number): VectorNetwork {
  const swap = (id: number) => (id === gone ? keep : id);
  const segments: NetSegment[] = [];
  for (const s of net.segments) {
    const next = { ...s, a: swap(s.a), b: swap(s.b) };
    if (next.a === next.b && !next.ao && !next.bo) continue;
    if (!next.ao && !next.bo && segments.some((o) => !o.ao && !o.bo && ((o.a === next.a && o.b === next.b) || (o.a === next.b && o.b === next.a)))) continue;
    segments.push(next);
  }
  return { ...net, vertices: net.vertices.filter((v) => v.id !== gone), segments };
}

/** A corner without handles, or a smooth point whose handles follow its two neighbours. Points where lines branch only turn into corners. */
export function setVertexMode(net: VectorNetwork, id: number, mode: 'corner' | 'smooth'): VectorNetwork {
  const at = linesAt(net).get(id) ?? [];
  if (mode === 'corner') return { ...net, segments: net.segments.map((s) => (s.a === id || s.b === id ? { ...s, ...(s.a === id ? { ao: undefined } : {}), ...(s.b === id ? { bo: undefined } : {}) } : s)) };
  if (!at.length || at.length > 2 || at[0] === at[1]) return net;
  const other = (s: NetSegment) => find(net, s.a === id ? s.b : s.a);
  const v = find(net, id);
  const [p, q] = [other(at[0]), at[1] ? other(at[1]) : v];
  const along = { x: tidy((q.x - p.x) / 4), y: tidy((q.y - p.y) / 4) };
  const give = (s: NetSegment, h: Point): NetSegment => ({ ...s, ...(s.a === id ? { ao: h } : { bo: h }) });
  return { ...net, segments: net.segments.map((s) => (s.id === at[0].id ? give(s, { x: -along.x || 0, y: -along.y || 0 }) : s.id === at[1]?.id ? give(s, along) : s)) };
}

/** The spot on the lines closest to `p`. */
export function nearestLine(net: VectorNetwork, p: Point): { segment: number; t: number; at: Point; distance: number } | null {
  const by = vertexMap(net);
  let best: { segment: number; t: number; at: Point; distance: number } | null = null;
  for (const s of net.segments) {
    const c = curveOf(net, s, by);
    const d = (t: number) => far(pointOn(c, t), p);
    let near = 0;
    for (let k = 1; k <= 40; k++) if (d(k / 40) < d(near)) near = k / 40;
    let [lo, hi] = [Math.max(0, near - 1 / 40), Math.min(1, near + 1 / 40)];
    for (let i = 0; i < 24; i++) { const [a, b] = [lo + (hi - lo) / 3, hi - (hi - lo) / 3]; if (d(a) < d(b)) hi = b; else lo = a; }
    const t = (lo + hi) / 2;
    if (!best || d(t) < best.distance) best = { segment: s.id, t, at: pointOn(c, t), distance: d(t) };
  }
  return best;
}

type Curve = [Point, Point, Point, Point];
const cutCurve = (c: Curve, t: number): [Curve, Curve] => {
  const mix = (p: Point, q: Point): Point => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  const [a, b, d] = [mix(c[0], c[1]), mix(c[1], c[2]), mix(c[2], c[3])];
  const [e, f] = [mix(a, b), mix(b, d)];
  const m = mix(e, f);
  return [[c[0], a, e, m], [m, f, d, c[3]]];
};
const boxOf = (c: Curve) => ({ x1: Math.min(...c.map((p) => p.x)), x2: Math.max(...c.map((p) => p.x)), y1: Math.min(...c.map((p) => p.y)), y2: Math.max(...c.map((p) => p.y)) });
/** Where two curves cross, as parts of each. */
function crossings(p: Curve, q: Curve): [number, number][] {
  const out: [number, number][] = [];
  const isLine = (c: Curve) => isStraight({ ...c[0], out: { x: c[1].x - c[0].x, y: c[1].y - c[0].y } }, { ...c[3], in: { x: c[2].x - c[3].x, y: c[2].y - c[3].y } });
  if (isLine(p) && isLine(q)) {
    const [d, e] = [{ x: p[3].x - p[0].x, y: p[3].y - p[0].y }, { x: q[3].x - q[0].x, y: q[3].y - q[0].y }];
    const k = d.x * e.y - d.y * e.x;
    if (Math.abs(k) < 1e-9) return out;
    const f = { x: q[0].x - p[0].x, y: q[0].y - p[0].y };
    const [t, u] = [(f.x * e.y - f.y * e.x) / k, (f.x * d.y - f.y * d.x) / k];
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [[t, u]] : out;
  }
  // A line behaves like one with its handles spread out, so both halves of a cut are equally long.
  const spread = (c: Curve): Curve => (isLine(c) ? [c[0], { x: c[0].x + (c[3].x - c[0].x) / 3, y: c[0].y + (c[3].y - c[0].y) / 3 }, { x: c[3].x - (c[3].x - c[0].x) / 3, y: c[3].y - (c[3].y - c[0].y) / 3 }, c[3]] : c);
  let budget = 6000;
  const look = (a: Curve, b: Curve, t0: number, t1: number, u0: number, u1: number) => {
    if (budget-- < 0) return;
    const [x, y] = [boxOf(a), boxOf(b)];
    if (x.x2 < y.x1 || y.x2 < x.x1 || x.y2 < y.y1 || y.y2 < x.y1) return;
    if (Math.max(x.x2 - x.x1, x.y2 - x.y1, y.x2 - y.x1, y.y2 - y.y1) < 0.002) {
      const spot: [number, number] = [(t0 + t1) / 2, (u0 + u1) / 2];
      if (!out.some((o) => Math.abs(o[0] - spot[0]) < 0.004 && Math.abs(o[1] - spot[1]) < 0.004)) out.push(spot);
      return;
    }
    const [a1, a2] = cutCurve(a, 0.5);
    const [b1, b2] = cutCurve(b, 0.5);
    const [t, u] = [(t0 + t1) / 2, (u0 + u1) / 2];
    look(a1, b1, t0, t, u0, u); look(a1, b2, t0, t, u, u1); look(a2, b1, t, t1, u0, u); look(a2, b2, t, t1, u, u1);
  };
  look(spread(p), spread(q), 0, 1, 0, 1);
  return out;
}

/** Puts a point wherever lines cross or end on each other, so what they enclose together is an area of its own. */
export function planar(net: VectorNetwork): VectorNetwork {
  const by = vertexMap(net);
  const cuts = new Map<number, number[]>();
  const add = (id: number, t: number) => { if (t > 1e-3 && t < 1 - 1e-3) cuts.set(id, [...(cuts.get(id) ?? []), t]); };
  const curves = net.segments.map((s) => curveOf(net, s, by));
  const boxes = curves.map(boxOf);
  for (let i = 0; i < curves.length; i++) for (let j = i + 1; j < curves.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    if (a.x2 < b.x1 || b.x2 < a.x1 || a.y2 < b.y1 || b.y2 < a.y1) continue;
    for (const [t, u] of crossings(curves[i], curves[j])) { add(net.segments[i].id, t); add(net.segments[j].id, u); }
  }
  if (!cuts.size) return net;
  let next = net;
  for (const [id, ts] of cuts) {
    // From the far end, so what is left keeps its number and only gets shorter.
    let end = 1;
    for (const t of [...ts].sort((a, b) => b - a)) { if (end - t < 1e-3) continue; next = splitSegment(next, id, t / end).net; end = t; }
  }
  // Points that are now on one spot are one point.
  const spots: NetVertex[] = [];
  for (const v of [...next.vertices]) {
    const same = spots.find((o) => far(o, v) < 0.02);
    if (same) next = mergeVertices(next, same.id, v.id); else spots.push(v);
  }
  return next;
}

/** Gives one area a color of its own, or takes it out with an empty list. `null` goes back to the fills of the layer. */
export function fillFace(net: VectorNetwork, key: string, fills: Paint[] | null): VectorNetwork {
  const rest = net.regions.filter((r) => r.around.join() !== key);
  return { ...net, regions: fills ? [...rest, { around: key.split(',').map(Number), fills }] : rest };
}

/** The parts that aren't connected to each other. */
export function partsOf(net: VectorNetwork): VectorNetwork[] {
  const lines = linesAt(net);
  const seen = new Set<number>();
  const out: VectorNetwork[] = [];
  for (const v of net.vertices) {
    if (seen.has(v.id)) continue;
    const ids = new Set([v.id]);
    const todo = [v.id];
    while (todo.length) for (const s of lines.get(todo.pop()!)!) for (const id of [s.a, s.b]) if (!ids.has(id)) { ids.add(id); todo.push(id); }
    ids.forEach((id) => seen.add(id));
    const segments = net.segments.filter((s) => ids.has(s.a));
    const mine = new Set(segments.map((s) => s.id));
    if (segments.length) out.push({ vertices: net.vertices.filter((x) => ids.has(x.id)), segments, regions: net.regions.filter((r) => r.around.every((id) => mine.has(id))) });
  }
  return out;
}

// ---------------------------------------------------------------- layers

const scaled = new WeakMap<VectorShape, { sx: number; sy: number; net: VectorNetwork }>();
/** The network of a drawn layer at its current size, in its own space. */
export function localNetwork(n: Pick<DesignNode, 'vector' | 'width' | 'height'>): VectorNetwork {
  const s = n.vector!;
  const [sx, sy] = [n.width / s.width, n.height / s.height];
  const net = networkOf(s);
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6) return net;
  const old = scaled.get(s);
  if (old && old.sx === sx && old.sy === sy) return old.net;
  const next = transformNetwork(net, [sx, 0, 0, sy, 0, 0]);
  scaled.set(s, { sx, sy, net: next });
  return next;
}

/** What to paint in a drawn layer, area by area, or null when it is one shape in one set of fills like any other. */
export const areasOf = (n: DesignNode): FillGroup[] | null => (n.type === 'vector' && n.vector?.network ? fillGroups(localNetwork(n), !!n.vector.evenOdd) : null);
/** Colors that single areas have for themselves. */
export const ownFills = (n: DesignNode): Paint[] => (n.type === 'vector' && n.vector?.network ? n.vector.network.regions.flatMap((r) => r.fills) : []);
/** Whether anything inside is painted, by the layer or by one of its areas. */
export const hasFill = (n: DesignNode): boolean => [...n.fills, ...ownFills(n)].some((p) => p.visible && p.opacity > 0);
/** Changes the colors that areas have for themselves. */
export const mapOwnFills = (s: VectorShape, change: (p: Paint) => Paint): VectorShape =>
  (s.network ? { ...s, network: { ...s.network, regions: s.network.regions.map((r) => ({ ...r, fills: r.fills.map(change) })) } } : s);

/** Mirrors or turns a shape inside its own box. */
export function remapShape(s: VectorShape, m: Matrix): VectorShape {
  if (!s.network) return s;
  const network = transformNetwork(s.network, m);
  return { ...s, network, paths: toChains(network).paths };
}

/** Bends every line with `bend`, which gives a line back as one or more pieces. Areas keep their colors. */
export function bendNetwork(net: VectorNetwork, bend: (paths: VectorPath[]) => VectorPath[]): VectorNetwork {
  const out = emptyNetwork();
  const by = vertexMap(net);
  const became = new Map<number, number[]>();
  const placed = new Map<number, NetVertex>();
  let vertex = nextId(net.vertices);
  let line = 1;
  for (const s of net.segments) {
    const [a, b] = [by.get(s.a)!, by.get(s.b)!];
    const [path] = bend([{ closed: false, points: [{ ...pointAt(a), ...(s.ao ? { out: s.ao } : {}) }, { ...pointAt(b), ...(s.bo ? { in: s.bo } : {}) }] }]);
    const last = path.points.length - 1;
    const ids = path.points.map((p, i) => {
      const old = i === 0 ? s.a : i === last ? s.b : 0;
      if (old && placed.has(old)) return old;
      const v: NetVertex = { id: old || vertex++, x: p.x, y: p.y, ...(old && by.get(old)!.w !== undefined ? { w: by.get(old)!.w } : {}) };
      if (old) placed.set(old, v);
      out.vertices.push(v);
      return v.id;
    });
    const made: number[] = [];
    for (let i = 0; i < last; i++) {
      const [p, q] = [path.points[i], path.points[i + 1]];
      made.push(line);
      out.segments.push({ id: line++, a: ids[i], b: ids[i + 1], ...(p.out ? { ao: p.out } : {}), ...(q.in ? { bo: q.in } : {}) });
    }
    became.set(s.id, made);
  }
  out.regions = net.regions.map((r) => ({ ...r, around: r.around.flatMap((id) => became.get(id) ?? []).sort((x, y) => x - y) }));
  return out;
}

/** Joins what lies on top of each other: points on one spot, points in the middle of a line, and double lines. */
export function weld(net: VectorNetwork, near = 0.05): VectorNetwork {
  let next = net;
  for (const v of net.vertices) {
    for (const s of [...next.segments]) {
      if (s.a === v.id || s.b === v.id) continue;
      const box = boxOf(curveOf(next, s));
      if (v.x < box.x1 - near || v.x > box.x2 + near || v.y < box.y1 - near || v.y > box.y2 + near) continue;
      const hit = nearestLine({ ...next, segments: [s] }, v)!;
      const c = curveOf(next, s);
      if (hit.distance > near || far(hit.at, c[0]) <= near || far(hit.at, c[3]) <= near) continue;
      next = splitSegment(next, s.id, hit.t).net;
    }
  }
  const spots: NetVertex[] = [];
  for (const v of [...next.vertices]) {
    const same = spots.find((o) => far(o, v) <= near);
    if (same) next = mergeVertices(next, same.id, v.id); else spots.push(v);
  }
  const by = vertexMap(next);
  const kept: NetSegment[] = [];
  for (const s of next.segments) {
    const mid = pointOn(curveOf(next, s, by), 0.5);
    if (s.a === s.b && isShort(next, s, near)) continue;
    if (kept.some((o) => ((o.a === s.a && o.b === s.b) || (o.a === s.b && o.b === s.a)) && far(pointOn(curveOf(next, o, by), 0.5), mid) <= near * 2)) continue;
    kept.push(s);
  }
  const used = new Set(kept.flatMap((s) => [s.a, s.b]));
  return { ...next, segments: kept, vertices: next.vertices.filter((v) => used.has(v.id)) };
}

/** Lines that aren't at the edge of any closed area. */
export function looseLines(net: VectorNetwork): VectorNetwork {
  const edges = new Set(facesOf(net).flatMap((f) => [f.outer, ...f.holes].flat().map((h) => h.s.id)));
  return deleteSegments({ ...net, regions: [] }, [...edges]);
}

/** Sorts the lines that enclose nothing from the rest. With `open`, an open line counts as one of them, however it is bent. */
export function linesApart(net: VectorNetwork, open: boolean): { lines: VectorNetwork; rest: VectorNetwork } {
  const edges = new Set(facesOf(net).filter((f) => !(open && f.open)).flatMap((f) => [f.outer, ...f.holes].flat().map((h) => h.s.id)));
  return { lines: deleteSegments({ ...net, regions: [] }, [...edges]), rest: deleteSegments(net, net.segments.filter((s) => !edges.has(s.id)).map((s) => s.id)) };
}

/** Two networks in one, next to each other. */
export function bothNetworks(a: VectorNetwork, b: VectorNetwork): VectorNetwork {
  const [v, s] = [nextId(a.vertices), nextId(a.segments)];
  return {
    vertices: [...a.vertices, ...b.vertices.map((x) => ({ ...x, id: x.id + v }))],
    segments: [...a.segments, ...b.segments.map((x) => ({ ...x, id: x.id + s, a: x.a + v, b: x.b + v }))],
    regions: [...a.regions, ...b.regions.map((r) => ({ ...r, around: r.around.map((id) => id + s) }))],
  };
}

/**
 * Cuts something out of every area, or keeps only what is inside it. Each piece keeps its color. Lines that
 * enclose nothing are cut where they meet the edge of the cutter.
 */
export function cutNetwork(net: VectorNetwork, evenOdd: boolean, cutter: { paths: VectorPath[]; evenOdd: boolean }, keep: 'inside' | 'outside', combine: (shapes: { paths: VectorPath[]; evenOdd: boolean }[], op: 'subtract' | 'intersect') => { paths: VectorPath[]; evenOdd: boolean } | null): VectorNetwork | null {
  const parts = fillGroups(net, evenOdd).flatMap((g) => { const r = combine([{ paths: g.paths, evenOdd: g.evenOdd }, cutter], keep === 'inside' ? 'intersect' : 'subtract'); return r?.paths.length ? [{ ...r, fills: g.fills, lines: r.paths.map(flatPath) }] : []; });
  const edge = cutter.paths.map(flatPath);
  const cuts = fromPaths(cutter.paths);
  const arms = looseLines(net);
  // Lines are cut where they cross the edge, and every piece is on one side of it.
  const crossed = arms.segments.length ? planar({ vertices: [...arms.vertices, ...cuts.vertices.map((v) => ({ ...v, id: v.id + 1e6 }))], segments: [...arms.segments, ...cuts.segments.map((s) => ({ ...s, id: s.id + 1e6, a: s.a + 1e6, b: s.b + 1e6 }))], regions: [] }) : arms;
  const by = vertexMap(crossed);
  const loose = crossed.segments.filter((s) => { const c = curveOf(crossed, s, by); const mid = pointOn(c, 0.5); return nearestLine(arms, mid)!.distance < 0.05 && filledAt(edge, cutter.evenOdd, mid) === (keep === 'inside'); });
  const paths = [...parts.flatMap((p) => p.paths), ...loose.map((s): VectorPath => { const [a, b, c, d] = curveOf(crossed, s, by); return { closed: false, points: [{ x: a.x, y: a.y, ...(s.ao ? { out: { x: b.x - a.x, y: b.y - a.y } } : {}) }, { x: d.x, y: d.y, ...(s.bo ? { in: { x: c.x - d.x, y: c.y - d.y } } : {}) }] }; })];
  if (!paths.length) return null;
  const bare = weld(fromPaths(paths));
  const regions = facesOf(bare).flatMap((f) => {
    const p = parts.find((part) => filledAt(part.lines, part.evenOdd, f.spot));
    const around = f.key.split(',').map(Number);
    return !p ? [{ around, fills: [] }] : p.fills ? [{ around, fills: p.fills }] : [];
  });
  return { ...bare, regions };
}

/** Parts that aren't connected, except that what lies inside a part stays with it. */
export function piecesOf(net: VectorNetwork): VectorNetwork[] {
  const parts = partsOf(net);
  if (parts.length < 2) return parts;
  const edges = parts.map((p) => networkOutline({ ...p, regions: [] })?.paths.map(flatPath) ?? []);
  const home = parts.map((p, i) => edges.findIndex((e, k) => k !== i && e.length > 0 && p.vertices.every((v) => filledAt(e, false, v))));
  const root = (i: number, depth = 0): number => (home[i] < 0 || depth > parts.length ? i : root(home[i], depth + 1));
  const together = new Map<number, VectorNetwork>();
  parts.forEach((p, i) => { const to = root(i); const old = together.get(to); together.set(to, old ? { vertices: [...old.vertices, ...p.vertices], segments: [...old.segments, ...p.segments], regions: [...old.regions, ...p.regions] } : p); });
  return [...together.values()];
}

/** A network someone else's file claims to have: everything in it has to exist. */
export function isNetwork(v: unknown): v is VectorNetwork {
  const net = v as VectorNetwork;
  if (!net || !Array.isArray(net.vertices) || !Array.isArray(net.segments) || !Array.isArray(net.regions)) return false;
  const ids = new Set(net.vertices.map((x) => x?.id));
  const isPoint = (p?: Point) => p === undefined || (Number.isFinite(p?.x) && Number.isFinite(p?.y));
  return ids.size === net.vertices.length && net.vertices.every((x) => Number.isInteger(x.id) && Number.isFinite(x.x) && Number.isFinite(x.y))
    && new Set(net.segments.map((s) => s?.id)).size === net.segments.length && net.segments.every((s) => Number.isInteger(s.id) && ids.has(s.a) && ids.has(s.b) && isPoint(s.ao) && isPoint(s.bo))
    && net.regions.every((r) => Array.isArray(r?.around) && Array.isArray(r.fills));
}
