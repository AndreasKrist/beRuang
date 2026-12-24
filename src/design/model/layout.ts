import { hasChildren, placeLocalBox, type Edit } from './document.ts';
import { localMatrix, transformRect } from './geometry.ts';
import { fitIconLine } from './iconLayer.ts';
import type { AutoLayout, DesignNode, Rect } from './types.ts';

/*
 * Auto layout, following CSS flexbox. Results are written into x, y, width and height,
 * so drawing, hit-testing and export never need to know about it.
 *
 * Widths are settled before heights, because wrapped text gets its height from its width
 * and never the other way round.
 */

type Axis = 'x' | 'y';
type Size = 'width' | 'height';
const sizeOf = (a: Axis): Size => (a === 'x' ? 'width' : 'height');
const sizingOf = (n: DesignNode, a: Axis) => (a === 'x' ? n.sizeX : n.sizeY) ?? 'fixed';

export const DEFAULT_LAYOUT: AutoLayout = { direction: 'row', gap: 10, padding: [10, 10, 10, 10], justify: 'start', align: 'start', wrap: false };

/** Takes part in its parent's auto layout. */
export const inFlow = (edit: Pick<Edit, 'nodes'>, n: DesignNode): boolean => !!edit.nodes[n.parentId]?.layout && !n.absolute;

function constrain(mode: 'start' | 'end' | 'both' | 'center' | 'scale', pos: number, size: number, from: number, to: number): [number, number] {
  switch (mode) {
    case 'start': return [pos, size];
    case 'end': return [pos + to - from, size];
    case 'both': return [pos, Math.max(0, size + to - from)];
    case 'center': return [pos + (to - from) / 2, size];
    case 'scale': return from ? [(pos * to) / from, (size * to) / from] : [pos, size];
  }
}
const H = { left: 'start', right: 'end', 'left-right': 'both', center: 'center', scale: 'scale' } as const;
const V = { top: 'start', bottom: 'end', 'top-bottom': 'both', center: 'center', scale: 'scale' } as const;

/** How much a box turned by `degrees` grows along its own axes when the page is stretched by sx, sy. */
export const scaleAlong = (degrees: number, sx: number, sy: number): [number, number] => {
  const r = (degrees * Math.PI) / 180;
  return [Math.hypot(Math.cos(r) * sx, Math.sin(r) * sy), Math.hypot(Math.sin(r) * sx, Math.cos(r) * sy)];
};

/** Gives a node a new box in its own space. Frames apply their children's constraints, groups scale theirs. */
export function stretch(edit: Edit, id: string, box: Rect): void {
  const n = edit.nodes[id];
  const kids = hasChildren(n) ? edit.children(id) : [];
  placeLocalBox(edit, id, box);
  for (const k of kids) {
    if (inFlow(edit, k)) continue;
    const group = n.type === 'group';
    const [x, width] = constrain(group ? 'scale' : H[k.constraints.h], k.x, k.width, n.width, box.width);
    const [y, height] = constrain(group ? 'scale' : V[k.constraints.v], k.y, k.height, n.height, box.height);
    if (width !== k.width || height !== k.height) {
      // A turned child can't be squashed along the parent's axes without skewing it, so size it along its own.
      const [kx, ky] = scaleAlong(k.rotation, k.width ? width / k.width : 1, k.height ? height / k.height : 1);
      const w = k.rotation ? k.width * kx : width;
      const h = k.rotation ? k.height * ky : height;
      stretch(edit, k.id, { x: 0, y: 0, width: w, height: h });
      keepTextSize(edit, k, w, h);
      edit.patch(k.id, { x: x + (width - w) / 2, y: y + (height - h) / 2 });
    } else edit.patch(k.id, { x, y });
  }
  if (n.icon) fitIconLine(edit, edit.nodes[id]);
}

/** Text that was given a size stops sizing itself in that direction. */
export function keepTextSize(edit: Edit, before: DesignNode, width: number, height: number): void {
  if (before.type !== 'text') return;
  if (Math.abs(height - before.height) > 0.01) edit.patch(before.id, { textResize: 'fixed' });
  else if (Math.abs(width - before.width) > 0.01 && before.textResize === 'auto-width') edit.patch(before.id, { textResize: 'auto-height' });
}

const flowOf = (edit: Edit, id: string) => edit.children(id).filter((k) => k.visible && !k.absolute);
const paddingAlong = (l: AutoLayout, a: Axis) => (a === 'x' ? l.padding[3] + l.padding[1] : l.padding[0] + l.padding[2]);
const mainAxis = (l: AutoLayout): Axis => (l.direction === 'row' ? 'x' : 'y');
const isGrid = (l: AutoLayout): boolean => l.mode === 'grid';
const gridCols = (l: AutoLayout): number => Math.max(1, Math.min(24, Math.round(l.columns ?? 2)));
const rowGapOf = (l: AutoLayout): number => l.rowGap ?? l.gap;

function gridRowsOf(l: AutoLayout, kids: DesignNode[]): DesignNode[][] {
  const cols = gridCols(l);
  const rows: DesignNode[][] = [];
  for (let i = 0; i < kids.length; i += cols) rows.push(kids.slice(i, i + cols));
  return rows;
}

/** Splits a wrapping row into lines that fit. Everything else is a single line. */
function linesOf(l: AutoLayout, kids: DesignNode[], room: number): DesignNode[][] {
  if (!l.wrap || l.direction !== 'row') return [kids];
  const lines: DesignNode[][] = [];
  let used = Infinity;
  for (const k of kids) {
    if (used + l.gap + k.width > room + 0.01) { lines.push([]); used = -l.gap; }
    lines[lines.length - 1].push(k);
    used += l.gap + k.width;
  }
  return lines;
}

const limit = (n: DesignNode, a: Axis, size: number): number => {
  const [min, max] = a === 'x' ? [n.minWidth, n.maxWidth] : [n.minHeight, n.maxHeight];
  return Math.max(min ?? 1, Math.min(max ?? Infinity, size));
};

/** The size a node wants along one axis. For heights, widths must already be settled. */
const wanted = (edit: Edit, id: string, a: Axis): number => limit(edit.nodes[id], a, ownSize(edit, id, a));

/** Divides the room between layers that fill it; one that hits its limit leaves more, or less, for the rest. */
function shareOut(fills: DesignNode[], a: Axis, room: number): Map<string, number> {
  const out = new Map<string, number>();
  let open = fills;
  let left = room;
  while (open.length) {
    const each = Math.max(1, left / open.length);
    const capped = open.filter((n) => limit(n, a, each) !== each);
    if (!capped.length) { open.forEach((n) => out.set(n.id, each)); break; }
    // Settle only one kind of limit at a time, as CSS does, or they could cancel out.
    const over = capped.reduce((s, n) => s + limit(n, a, each) - each, 0);
    const now = capped.filter((n) => (over >= 0 ? limit(n, a, each) > each : limit(n, a, each) < each));
    for (const n of now) { out.set(n.id, limit(n, a, each)); left -= limit(n, a, each); }
    open = open.filter((n) => !out.has(n.id));
  }
  return out;
}

/**
 * How big a frame without auto layout has to be for what is in it, with as much room after it as there is before. Layers
 * that hold on to the far side of the frame, or stretch along with it, follow its size and have no say in it.
 */
function aroundContent(edit: Edit, n: DesignNode, a: Axis): number {
  const kids = edit.children(n.id).filter((k) => k.visible && (a === 'x' ? H[k.constraints.h] : V[k.constraints.v]) === 'start');
  if (!kids.length) return n[sizeOf(a)];
  const boxes = kids.map((k) => transformRect(localMatrix(k), { x: 0, y: 0, width: k.width, height: k.height }));
  const start = Math.max(0, Math.min(...boxes.map((b) => b[a])));
  return Math.max(1, Math.round((Math.max(...boxes.map((b) => b[a] + b[sizeOf(a)])) + start) * 100) / 100);
}

/** A frame that takes its size from what is in it, with or without auto layout. */
export const hugs = (n: DesignNode): boolean => n.type === 'frame' && (n.sizeX === 'hug' || n.sizeY === 'hug');

function ownSize(edit: Edit, id: string, a: Axis): number {
  const n = edit.nodes[id];
  if (n.type === 'text' && edit.measure) {
    if (a === 'x' && n.textResize === 'auto-width') return edit.measure(n)?.width ?? n.width;
    if (a === 'y' && n.textResize !== 'fixed') return edit.measure(n)?.height ?? n.height;
  }
  const l = n.layout;
  if (sizingOf(n, a) !== 'hug') return n[sizeOf(a)];
  if (!l) return n.type === 'frame' ? aroundContent(edit, n, a) : n[sizeOf(a)];
  const kids = flowOf(edit, id);
  if (!kids.length) return n[sizeOf(a)];
  const sizes = (list: DesignNode[]) => list.map((k) => wanted(edit, k.id, a));
  const sum = (list: number[]) => list.reduce((s, v) => s + v, 0);
  if (isGrid(l)) {
    const rows = gridRowsOf(l, kids);
    if (a === 'x') {
      const cols = Math.min(gridCols(l), kids.length);
      const colWidths = Array.from({ length: cols }, (_, ci) =>
        Math.max(...rows.map((r) => (r[ci] ? wanted(edit, r[ci].id, 'x') : 0))),
      );
      return Math.max(1, sum(colWidths) + l.gap * Math.max(0, cols - 1) + paddingAlong(l, 'x'));
    }
    const rowHeights = rows.map((row) => Math.max(...sizes(row)));
    return Math.max(1, sum(rowHeights) + rowGapOf(l) * Math.max(0, rows.length - 1) + paddingAlong(l, 'y'));
  }
  let content: number;
  if (mainAxis(l) === a) content = sum(sizes(kids)) + l.gap * (kids.length - 1);
  else {
    const lines = linesOf(l, kids, n.width - paddingAlong(l, 'x'));
    content = sum(lines.map((line) => Math.max(...sizes(line)))) + l.gap * (lines.length - 1);
  }
  return Math.max(1, content + paddingAlong(l, a));
}

/** Gives a node its final size along one axis, then does the same for everything inside it. */
function assign(edit: Edit, id: string, a: Axis, size: number): void {
  const key = sizeOf(a);
  const n = edit.nodes[id];
  if (Math.abs(n[key] - size) > 1e-6) {
    stretch(edit, id, { x: 0, y: 0, width: n.width, height: n.height, [key]: size });
    if (hasChildren(n) && !n.layout) settleInside(edit, id);
  }
  const l = n.layout;
  if (!l) return;
  const kids = flowOf(edit, id);
  const inner = Math.max(0, size - paddingAlong(l, a));
  if (isGrid(l)) {
    const cols = gridCols(l);
    if (a === 'x') {
      const colW = Math.max(1, (inner - l.gap * (cols - 1)) / cols);
      for (const k of kids) assign(edit, k.id, 'x', sizingOf(k, 'x') === 'fill' ? limit(k, 'x', colW) : wanted(edit, k.id, 'x'));
      return;
    }
    const rows = gridRowsOf(l, kids);
    for (const row of rows) {
      const room = rows.length === 1 && sizingOf(n, 'y') !== 'hug'
        ? inner
        : Math.max(1, ...row.map((k) => wanted(edit, k.id, 'y')));
      for (const k of row) assign(edit, k.id, 'y', sizingOf(k, 'y') === 'fill' ? limit(k, 'y', room) : wanted(edit, k.id, 'y'));
    }
    return;
  }
  if (mainAxis(l) !== a) {
    const lines = linesOf(l, kids, edit.nodes[id].width - paddingAlong(l, 'x'));
    for (const line of lines) {
      const room = lines.length === 1 ? inner : Math.max(...line.map((k) => wanted(edit, k.id, a)));
      for (const k of line) assign(edit, k.id, a, sizingOf(k, a) === 'fill' ? limit(k, a, room) : wanted(edit, k.id, a));
    }
    return;
  }
  const fills = l.wrap ? [] : kids.filter((k) => sizingOf(k, a) === 'fill');
  const want = new Map(kids.filter((k) => !fills.includes(k)).map((k) => [k.id, wanted(edit, k.id, a)]));
  const left = inner - l.gap * (kids.length - 1) - [...want.values()].reduce((s, v) => s + v, 0);
  const shares = shareOut(fills, a, left);
  for (const k of kids) assign(edit, k.id, a, want.get(k.id) ?? shares.get(k.id)!);
}

function place(edit: Edit, id: string): void {
  const n = edit.nodes[id];
  const l = n.layout;
  if (!l) return;
  const start = { x: l.padding[3], y: l.padding[0] };
  const room = { x: n.width - paddingAlong(l, 'x'), y: n.height - paddingAlong(l, 'y') };
  const share = { start: 0, center: 0.5, end: 1 };
  if (isGrid(l)) {
    const cols = gridCols(l);
    const colW = Math.max(1, (room.x - l.gap * (cols - 1)) / cols);
    const rGap = rowGapOf(l);
    const rows = gridRowsOf(l, flowOf(edit, id));
    const j = l.justify === 'between' ? 'start' : l.justify;
    let yAt = start.y;
    for (const row of rows) {
      const rowH = rows.length === 1 && sizingOf(n, 'y') !== 'hug'
        ? room.y
        : Math.max(1, ...row.map((k) => k.height));
      for (let ci = 0; ci < row.length; ci++) {
        const k = row[ci];
        const x = start.x + ci * (colW + l.gap) + (colW - k.width) * share[j];
        const y = yAt + (rowH - k.height) * share[l.align];
        edit.patch(k.id, { x, y });
        place(edit, k.id);
      }
      yAt += rowH + rGap;
    }
    return;
  }
  const main = mainAxis(l);
  const cross: Axis = main === 'x' ? 'y' : 'x';
  const lines = linesOf(l, flowOf(edit, id), room.x);
  let crossAt = start[cross];
  for (const line of lines) {
    const depth = lines.length === 1 ? room[cross] : Math.max(...line.map((k) => k[sizeOf(cross)]));
    const used = line.reduce((s, k) => s + k[sizeOf(main)], 0);
    const spread = l.justify === 'between' && line.length > 1;
    const gap = spread ? Math.max(l.gap, (room[main] - used) / (line.length - 1)) : l.gap;
    const free = room[main] - used - gap * (line.length - 1);
    let at = start[main] + (l.justify === 'between' ? 0 : free * share[l.justify]);
    for (const k of line) {
      const c = crossAt + (depth - k[sizeOf(cross)]) * share[l.align];
      edit.patch(k.id, main === 'x' ? { x: at, y: c } : { x: c, y: at });
      at += k[sizeOf(main)] + gap;
      place(edit, k.id);
    }
    crossAt += depth + l.gap;
  }
}

/** Lays out one frame and the auto layouts nested directly in it. */
export function arrangeFrame(edit: Edit, id: string): void {
  for (const a of ['x', 'y'] as const) assign(edit, id, a, wanted(edit, id, a));
  place(edit, id);
}

/** Auto layouts below a plain frame or group whose size just changed. */
function settleInside(edit: Edit, id: string): void {
  for (const k of edit.children(id)) {
    if (k.layout) arrangeFrame(edit, k.id);
    else if (hasChildren(k)) settleInside(edit, k.id);
  }
}
