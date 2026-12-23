import { brushStrokeToVector } from './brush.ts';
import { setNetwork, setPaths, type CombineShapes } from './commands.ts';
import { isInsideInstance } from './components.ts';
import { cropTo, imageBox } from './crop.ts';
import { ancestorsOf, childrenOf, createNode, hasChildren, worldBounds, worldMatrix, type Edit, type Nodes } from './document.ts';
import { applyTo, boundsOf, intersects, invert, localMatrix, normalizeAngle } from './geometry.ts';
import { cutNetwork, hasFill, keepFills, localNetwork, partsOf, piecesOf, splitSegment, splitVertex, toChains } from './network.ts';
import { ordersBetween } from './order.ts';
import type { DesignNode, ImagePaint, Paint, Point, VectorNetwork, VectorPath } from './types.ts';
import { boundsOfPaths, isStraight, linesOf, nearestOn, outlineOf, pointOn, segmentsOf, splitAt, transformPaths } from './vector.ts';

/*
 * The knife draws a line and everything it crosses falls apart along it. The scissors open a path at one
 * spot. Every piece is a layer of its own that looks like the one it came from.
 */

const CUTTABLE = ['rectangle', 'ellipse', 'polygon', 'line', 'vector'];
type Shape = { paths: VectorPath[]; evenOdd: boolean };
const shapeOf = (net: VectorNetwork, evenOdd = false): Shape & { net: VectorNetwork } => ({ paths: toChains(net).paths, evenOdd, net });
/** A spot on a path. `t` 0 is the point the segment starts at. */
interface Spot { segment: number; t: number }

function leaves(nodes: Nodes, parentId: string): DesignNode[] {
  return childrenOf(nodes, parentId).filter((n) => n.visible && !n.locked).flatMap((n) => (hasChildren(n) ? leaves(nodes, n.id) : [n]));
}
export const usableShapes = (nodes: Nodes, pageId: string): DesignNode[] => leaves(nodes, pageId).filter((n) => CUTTABLE.includes(n.type) && !n.warp && !isInsideInstance(nodes, n.id));
const isFilled = (n: DesignNode): boolean => n.type !== 'line' && hasFill(n) && !!outlineOf(n)?.paths.some((p) => p.closed);

// ---------------------------------------------------------------- pieces

/** Pictures stay where they were: a piece shows its own part of them. */
function keepPictures(edit: Edit, before: DesignNode, x: number, y: number, width: number, height: number): Paint[] {
  return before.fills.map((p) => {
    const image = p.type === 'image' && p.fit === 'fill' ? edit.images[p.imageId] : undefined;
    if (!image) return p;
    const at = imageBox(p as ImagePaint, image.width, image.height, before.width, before.height);
    return { ...p, ...cropTo({ ...at, x: at.x - x, y: at.y - y }, image.width, image.height, width, height) } as Paint;
  });
}

/** Swaps a layer for several, each with some of its paths (in the space of the layer). The first keeps the id. */
function toPieces(edit: Edit, n: DesignNode, pieces: (Shape & { net?: VectorNetwork })[]): string[] {
  const siblings = edit.children(n.parentId);
  const orders = ordersBetween(n.order, siblings[siblings.findIndex((k) => k.id === n.id) + 1]?.order ?? null, pieces.length - 1);
  const { id: _id, type: _type, ...look } = n;
  return pieces.map((shape, i) => {
    const plain = { radius: [0, 0, 0, 0] as DesignNode['radius'], sides: undefined, starRatio: undefined, arc: undefined, strokeSides: undefined };
    const id = i === 0 ? n.id : edit.insert(createNode('vector', { ...look, order: orders[i - 1], name: `${n.name} ${i + 1}` })).id;
    edit.patch(id, { type: 'vector', ...plain });
    const b = boundsOfPaths(shape.paths);
    if (shape.net) setNetwork(edit, id, shape.net, shape.evenOdd); else setPaths(edit, id, shape.paths, shape.evenOdd);
    edit.patch(id, { fills: keepPictures(edit, n, b.x, b.y, Math.max(1, b.width), Math.max(1, b.height)) });
    return id;
  });
}

const inside = (path: VectorPath, p: Point): boolean => {
  const line = segmentsOf(path).flatMap((s) => Array.from({ length: 12 }, (_, k) => pointOn(s, k / 12)));
  let odd = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [a, b] = [line[i], line[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
};

/** Parts that don't touch each other, each with its own holes. */
export function islands(shape: Shape): Shape[] {
  if (shape.paths.length < 2) return [shape];
  const around = shape.paths.map((p, i) => shape.paths.flatMap((q, k) => (k !== i && inside(q, p.points[0]) ? [k] : [])));
  const outers = shape.paths.map((_, i) => i).filter((i) => around[i].length % 2 === 0);
  return outers.map((o) => ({ evenOdd: true, paths: [shape.paths[o], ...shape.paths.filter((_, i) => around[i].length === around[o].length + 1 && around[i].includes(o))] }));
}

// ---------------------------------------------------------------- knife

/** Everything on one side of the drawn line, which goes on straight past both of its ends. */
export function sideOf(trail: Point[], reach: number): VectorPath {
  const last = trail.length - 1;
  const step = Math.min(last, 4);
  const past = (end: Point, from: Point): Point => {
    const l = Math.hypot(end.x - from.x, end.y - from.y) || 1;
    return { x: end.x + ((end.x - from.x) / l) * reach, y: end.y + ((end.y - from.y) / l) * reach };
  };
  const [a, b] = [past(trail[0], trail[step]), past(trail[last], trail[last - step])];
  const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const r = Math.max(reach, Math.hypot(a.x - c.x, a.y - c.y));
  const from = Math.atan2(b.y - c.y, b.x - c.x);
  let to = Math.atan2(a.y - c.y, a.x - c.x);
  if (to <= from) to += Math.PI * 2;
  const ring = Array.from({ length: 24 }, (_, i) => { const t = from + ((to - from) * i) / 23; return { x: c.x + Math.cos(t) * r * 1.5, y: c.y + Math.sin(t) * r * 1.5 }; });
  return { closed: true, points: [a, ...trail, b, ...ring] };
}

const side = (a: Point, b: Point, p: Point): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

/** Where a drawn line crosses a path, in the order of the path. */
export function crossings(path: VectorPath, trail: Point[]): Spot[] {
  const out: Spot[] = [];
  segmentsOf(path).forEach((s, segment) => {
    const straight = isStraight(path.points[segment], path.points[(segment + 1) % path.points.length]);
    const at = (t: number): Point => (straight ? { x: s[0].x + (s[3].x - s[0].x) * t, y: s[0].y + (s[3].y - s[0].y) * t } : pointOn(s, t));
    const steps = straight ? 1 : 32;
    for (let k = 0; k < steps; k++) {
      const [t0, t1] = [k / steps, (k + 1) / steps];
      const [p, q] = [at(t0), at(t1)];
      for (let i = 0; i < trail.length - 1; i++) {
        const [a, b] = [trail[i], trail[i + 1]];
        if (side(a, b, p) >= 0 === side(a, b, q) >= 0 || side(p, q, a) >= 0 === side(p, q, b) >= 0) continue;
        let [lo, hi] = [t0, t1];
        const first = side(a, b, p) >= 0;
        for (let n = 0; n < 30; n++) { const mid = (lo + hi) / 2; if (side(a, b, at(mid)) >= 0 === first) lo = mid; else hi = mid; }
        out.push({ segment, t: (lo + hi) / 2 });
      }
    }
  });
  return out.sort((a, b) => a.segment - b.segment || a.t - b.t).filter((c, i, all) => !i || c.segment !== all[i - 1].segment || c.t - all[i - 1].t > 1e-4);
}

/** Opens a path at these spots. A ring cut once is one open line; every other cut makes one more. */
export function cutPath(path: VectorPath, spots: Spot[]): VectorPath[] {
  if (!spots.length) return [path];
  let whole = path;
  const at: number[] = [];
  // From the back, so the segments still to be cut keep their numbers.
  for (let i = spots.length - 1; i >= 0; i--) {
    const { segment, t } = spots[i];
    if (t <= 1e-4 || t >= 1 - 1e-4) { at.unshift((segment + (t > 0.5 ? 1 : 0)) % path.points.length); continue; }
    const next = spots[i + 1];
    whole = splitAt(whole, segment, next?.segment === segment && next.t < 1 - 1e-4 ? t / next.t : t);
    for (let k = 0; k < at.length; k++) if (at[k] > segment) at[k] += 1;
    at.unshift(segment + 1);
  }
  const { points } = whole;
  const cuts = [...new Set(at)].filter((i) => path.closed || (i > 0 && i < points.length - 1)).sort((a, b) => a - b);
  if (!cuts.length) return [path];
  const part = (from: number, to: number): VectorPath => {
    const list = Array.from({ length: to - from + 1 }, (_, i) => ({ ...points[(from + i) % points.length] }));
    delete list[0].in;
    delete list[list.length - 1].out;
    return { closed: false, points: list };
  };
  if (path.closed) return cuts.map((c, i) => part(c, i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + points.length));
  return [0, ...cuts].map((c, i) => part(c, cuts[i] ?? points.length - 1));
}

/** A straight line stays a line. Its arrowheads stay on the ends they are on. */
function cutLine(edit: Edit, n: DesignNode, ts: number[]): string[] {
  const m = localMatrix(n);
  const stops = [0, ...ts, 1];
  const siblings = edit.children(n.parentId);
  const orders = ordersBetween(n.order, siblings[siblings.findIndex((k) => k.id === n.id) + 1]?.order ?? null, ts.length);
  const { id: _id, type: _type, ...look } = n;
  return stops.slice(1).map((to, i) => {
    const from = stops[i];
    const [a, b] = [from, to].map((t) => applyTo(m, { x: n.width * t, y: 0 }));
    const width = Math.max(0.01, n.width * (to - from));
    const place = { x: (a.x + b.x) / 2 - width / 2, y: (a.y + b.y) / 2, width, height: 0, rotation: normalizeAngle(n.rotation), arrowStart: i === 0 ? n.arrowStart : undefined, arrowEnd: i === ts.length ? n.arrowEnd : undefined };
    if (i === 0) { edit.patch(n.id, place); return n.id; }
    return edit.insert(createNode('line', { ...look, ...place, order: orders[i - 1], name: `${n.name} ${i + 1}` })).id;
  });
}

/** Cuts along a drawn line, in page space. With layers selected, only those. Returns every piece. */
export function cutAlong(edit: Edit, pageId: string, selection: string[], trail: Point[], combine: CombineShapes): string[] {
  if (trail.length < 2) return [];
  const chosen = new Set(selection);
  const swept = boundsOf(trail);
  const area = { x: swept.x - 1, y: swept.y - 1, width: swept.width + 2, height: swept.height + 2 };
  const targets = usableShapes(edit.nodes, pageId).filter((n) => (!chosen.size || chosen.has(n.id) || ancestorsOf(edit.nodes, n.id).some((a) => chosen.has(a))) && intersects(area, worldBounds(edit.nodes, n.id)));
  const made: string[] = [];
  for (const n of targets) {
    const back = invert(worldMatrix(edit.nodes, n.id));
    const line = trail.map((p) => applyTo(back, p));
    if (n.type === 'line') {
      const ts = crossings({ closed: false, points: [{ x: 0, y: 0 }, { x: n.width, y: 0 }] }, line).map((c) => c.t);
      if (ts.length) made.push(...cutLine(edit, n, ts));
      continue;
    }
    const outline = outlineOf(n);
    if (!outline?.paths.length) continue;
    if (!isFilled(n)) {
      if (n.vector?.network) {
        // Every crossing becomes an end on both sides.
        let net = localNetwork(n);
        const { paths, segments, vertices } = toChains(net);
        const spots = new Map<number, number[]>();
        paths.forEach((p, i) => crossings(p, line).forEach((c) => { const id = segments[i][c.segment]; const s = net.segments.find((o) => o.id === id)!; spots.set(id, [...(spots.get(id) ?? []), s.a === vertices[i][c.segment] ? c.t : 1 - c.t]); }));
        if (!spots.size) continue;
        for (const [id, ts] of spots) { let end = 1; for (const t of ts.sort((a, b) => b - a)) { const cut = splitSegment(net, id, t / end); net = splitVertex(cut.net, cut.vertex)?.net ?? cut.net; end = t; } }
        const pieces = partsOf(keepFills(net, { paths, network: localNetwork(n), evenOdd: n.vector.evenOdd }));
        if (pieces.length > 1) made.push(...toPieces(edit, n, pieces.map((p) => shapeOf(p, !!n.vector!.evenOdd)))); else setNetwork(edit, n.id, net);
        continue;
      }
      const parts = outline.paths.map((p) => cutPath(p, crossings(p, line)));
      if (parts.every((list, i) => list[0] === outline.paths[i])) continue;
      made.push(...toPieces(edit, n, parts.flat().map((p) => ({ paths: [p], evenOdd: false }))));
      continue;
    }
    // A line that ends in the middle still cuts all the way through; one that never touches doesn't cut.
    if (!combine([outline, { paths: [brushStrokeToVector(line, 0.5, 0.2)], evenOdd: false }], 'intersect')?.paths.length) continue;
    const reach = Math.hypot(n.width, n.height) * 2 + Math.hypot(boundsOf(line).width, boundsOf(line).height);
    const half = { paths: [sideOf(line, reach)], evenOdd: false };
    if (n.vector?.network) {
      const net = localNetwork(n);
      const halves = (['inside', 'outside'] as const).map((keep) => cutNetwork(net, !!n.vector!.evenOdd, half, keep, combine));
      if (!halves[0] || !halves[1]) continue;
      const whole = piecesOf(net).length === 1;
      made.push(...toPieces(edit, n, halves.flatMap((h) => (whole ? piecesOf(h!) : [h!])).map((p) => shapeOf(p, !!n.vector!.evenOdd))));
      continue;
    }
    const [one, two] = [combine([outline, half], 'intersect'), combine([outline, half], 'subtract')];
    if (!one?.paths.length || !two?.paths.length) continue;
    // A word turned into shapes falls into two halves, not into every letter it is made of.
    const single = islands(outline).length === 1;
    made.push(...toPieces(edit, n, single ? [...islands(one), ...islands(two)] : [one, two]));
  }
  return made;
}

// ---------------------------------------------------------------- scissors

/** The nearest path to a point on the page, no further away than `reach`. */
export function pathNear(nodes: Nodes, pageId: string, p: Point, reach: number): { id: string; path: number; spot: Spot; at: Point } | null {
  let best: { id: string; path: number; spot: Spot; at: Point; distance: number } | null = null;
  const near = { x: p.x - reach, y: p.y - reach, width: reach * 2, height: reach * 2 };
  for (const n of usableShapes(nodes, pageId).reverse()) {
    if (!intersects(near, worldBounds(nodes, n.id))) continue;
    const paths = transformPaths(n.type === 'line' ? [{ closed: false, points: [{ x: 0, y: 0 }, { x: n.width, y: 0 }] }] : linesOf(n)?.paths ?? [], worldMatrix(nodes, n.id));
    const hit = nearestOn(paths, p);
    if (!hit) continue;
    const s = segmentsOf(paths[hit.path])[hit.segment];
    const far = (t: number) => { const q = pointOn(s, t); return Math.hypot(q.x - p.x, q.y - p.y); };
    // A click close to a point means that point.
    const t = [0, 1].find((end) => far(end) < reach * 0.75) ?? hit.t;
    const distance = far(t);
    if (distance <= reach && (!best || distance < best.distance - 1e-6)) best = { id: n.id, path: hit.path, spot: { segment: hit.segment, t }, at: pointOn(s, t), distance };
  }
  return best;
}

/** Cuts the path under a point. A closed shape opens there, a line falls into two layers. */
export function cutAt(edit: Edit, pageId: string, p: Point, reach: number): string[] {
  const hit = pathNear(edit.nodes, pageId, p, reach);
  if (!hit) return [];
  const n = edit.nodes[hit.id];
  if (n.type === 'line') {
    const along = hit.spot.t;
    return along > 1e-3 && along < 1 - 1e-3 ? cutLine(edit, n, [along]) : [];
  }
  if (n.vector?.network) {
    const net = localNetwork(n);
    const { segments, vertices } = toChains(net);
    const line = net.segments.find((s) => s.id === segments[hit.path][hit.spot.segment])!;
    const t = line.a === vertices[hit.path][hit.spot.segment] ? hit.spot.t : 1 - hit.spot.t;
    const at = t <= 1e-4 ? { net, vertex: line.a } : t >= 1 - 1e-4 ? { net, vertex: line.b } : splitSegment(net, line.id, t);
    const cut = splitVertex(at.net, at.vertex);
    if (!cut) return [];
    const open = keepFills(cut.net, { paths: [], network: net, evenOdd: n.vector.evenOdd });
    if (partsOf(open).length === partsOf(net).length) { setNetwork(edit, n.id, open); return [n.id]; }
    return toPieces(edit, n, piecesOf(open).map((p) => shapeOf(p, !!n.vector!.evenOdd)));
  }
  const outline = outlineOf(n)!;
  const path = outline.paths[hit.path];
  const parts = cutPath(path, [hit.spot]);
  if (parts[0] === path) return [];
  const others = outline.paths.filter((_, i) => i !== hit.path);
  return toPieces(edit, n, parts.map((q, i) => ({ paths: i ? [q] : [q, ...others], evenOdd: outline.evenOdd })));
}

