import type { DesignNode, Rect } from './types.ts';

/** A line to draw on the page: at x (vertical) or y (horizontal), from `from` to `to` on the other axis. */
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }
/** Two equal gaps to point out, each running along `axis` at height `at`. */
export interface Gap { axis: 'x' | 'y'; from: number; to: number; at: number }
export interface Snap { dx: number; dy: number; guides: Guide[]; gaps: Gap[] }

type Axis = 'x' | 'y';
const other = (a: Axis): Axis => (a === 'x' ? 'y' : 'x');
const size = (r: Rect, a: Axis) => (a === 'x' ? r.width : r.height);
const end = (r: Rect, a: Axis) => r[a] + size(r, a);
const stops = (r: Rect, a: Axis) => [r[a], r[a] + size(r, a) / 2, end(r, a)];

/** Which of the moving box's stops may snap: all when moving, only the dragged edge when resizing. */
export type Edges = { x: number[]; y: number[] };

function snapAxis(moving: Rect, targets: Rect[], a: Axis, reach: number, edges?: number[]): number | null {
  let best: number | null = null;
  const own = edges ?? stops(moving, a);
  for (const t of targets) {
    for (const s of stops(t, a)) {
      for (const m of own) {
        const d = s - m;
        if (Math.abs(d) <= reach && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
  }
  return best;
}

/** Neighbours that overlap the moving box on the other axis, so a gap between them makes sense. */
function inLine(moving: Rect, targets: Rect[], a: Axis): Rect[] {
  const o = other(a);
  return targets.filter((t) => t[o] < end(moving, o) && end(t, o) > moving[o]).sort((p, q) => p[a] - q[a]);
}

function gapStops(moving: Rect, targets: Rect[], a: Axis): number[] {
  const row = inLine(moving, targets, a);
  const out: number[] = [];
  const before = row.filter((t) => end(t, a) <= moving[a] + size(moving, a) / 2);
  const after = row.filter((t) => t[a] >= moving[a] + size(moving, a) / 2);
  const [l2, l1] = before.slice(-2).length === 2 ? before.slice(-2) : [null, before.at(-1)];
  const [r1, r2] = after;
  if (l1 && r1) out.push((end(l1, a) + r1[a] - size(moving, a)) / 2);
  if (l1 && l2 && l1[a] > end(l2, a)) out.push(end(l1, a) + l1[a] - end(l2, a));
  if (r1 && r2 && r2[a] > end(r1, a)) out.push(r1[a] - (r2[a] - end(r1, a)) - size(moving, a));
  return out;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

function findGuides(box: Rect, targets: Rect[], a: Axis): Guide[] {
  const o = other(a);
  const guides = new Map<number, Guide>();
  for (const m of stops(box, a)) {
    for (const t of targets) {
      if (!stops(t, a).some((s) => near(s, m))) continue;
      const key = Math.round(m * 100);
      const g = guides.get(key) ?? { axis: a, at: m, from: box[o], to: end(box, o) };
      guides.set(key, { ...g, from: Math.min(g.from, t[o]), to: Math.max(g.to, end(t, o)) });
    }
  }
  return [...guides.values()];
}

function findGaps(box: Rect, targets: Rect[], a: Axis): Gap[] {
  const o = other(a);
  const row = [...inLine(box, targets, a), box].sort((p, q) => p[a] - q[a]);
  const at = row.indexOf(box);
  const gap = (i: number) => (row[i] && row[i + 1] && row[i + 1][a] - end(row[i], a) > 0.5 ? row[i + 1][a] - end(row[i], a) : null);
  for (const [p, q] of [[at - 1, at], [at - 2, at - 1], [at, at + 1]]) {
    const first = gap(p);
    const second = gap(q);
    if (first === null || second === null || !near(first, second)) continue;
    const middle = box[o] + size(box, o) / 2;
    return [p, q].map((i) => ({ axis: a, from: end(row[i], a), to: row[i + 1][a], at: middle }));
  }
  return [];
}

/** Finds the smallest nudge that lines a box up with its surroundings, and what to draw to explain it. */
export function snapMove(moving: Rect, targets: Rect[], reach: number): Snap {
  const nudge = (a: Axis): number => {
    const line = snapAxis(moving, targets, a, reach);
    if (line !== null) return line;
    let best: number | null = null;
    for (const s of gapStops(moving, targets, a)) {
      const d = s - moving[a];
      if (Math.abs(d) <= reach && (best === null || Math.abs(d) < Math.abs(best))) best = d;
    }
    return best ?? 0;
  };
  const dx = nudge('x');
  const dy = nudge('y');
  const box = { ...moving, x: moving.x + dx, y: moving.y + dy };
  return {
    dx, dy,
    guides: [...findGuides(box, targets, 'x'), ...findGuides(box, targets, 'y')],
    gaps: [...findGaps(box, targets, 'x'), ...findGaps(box, targets, 'y')],
  };
}

/** Snaps single edges, for drawing and resizing. Pass null for an edge that isn't moving. */
export function snapEdges(x: number | null, y: number | null, targets: Rect[], reach: number): { x: number | null; y: number | null } {
  const none: Rect = { x: 0, y: 0, width: 0, height: 0 };
  return {
    x: x === null ? null : x + (snapAxis(none, targets, 'x', reach, [x]) ?? 0),
    y: y === null ? null : y + (snapAxis(none, targets, 'y', reach, [y]) ?? 0),
  };
}

export function guidesFor(box: Rect, targets: Rect[]): Guide[] {
  return [...findGuides(box, targets, 'x'), ...findGuides(box, targets, 'y')];
}

/** The columns of a frame's grid, in its own space. */
export function columnsOf(n: DesignNode): Rect[] {
  if (!n.grid) return [];
  const { columns, gutter, margin } = n.grid;
  const width = (n.width - margin * 2 - gutter * (columns - 1)) / columns;
  return width > 0 ? Array.from({ length: columns }, (_, i) => ({ x: margin + i * (width + gutter), y: 0, width, height: n.height })) : [];
}
