import { isInsideInstance } from './components.ts';
import { copyNodes, pasteNodes, scaleSelection } from './commands.ts';
import { childrenOf, type Edit } from './document.ts';
import { localMatrix, transformRect, unionRects } from './geometry.ts';
import { arrangeFrame } from './layout.ts';
import { shownBounds } from './repeat.ts';
import { addTextStyle, boundLook, looseOf, sorted } from './styles.ts';
import type { AutoLayout, DesignNode, Rect } from './types.ts';

/*
 * A desktop screen as a phone screen: type gets smaller by a map of sizes, what stood next to each other goes under each
 * other where it no longer fits, and the frame becomes as long as that takes. It is a first version to go on with, made
 * of the same layers, so nothing has to be typed again.
 */

export const MOBILE_WIDTH = 390;
const MARGIN = 20;
/** What a type size on a wide screen becomes on a phone. In between it goes in proportion; small text stays. */
export const TYPE_MAP: [from: number, to: number][] = [[16, 16], [20, 17], [24, 20], [32, 24], [40, 28], [56, 32], [80, 46], [120, 60]];

export function mobileSize(size: number): number {
  if (size <= TYPE_MAP[0][0]) return size;
  const next = TYPE_MAP.findIndex(([from]) => size <= from);
  if (next < 0) return Math.round((size * TYPE_MAP.at(-1)![1]) / TYPE_MAP.at(-1)![0]);
  const [[a, small], [b, big]] = [TYPE_MAP[next - 1], TYPE_MAP[next]];
  return Math.round(small + ((size - a) / (b - a)) * (big - small));
}
/** Room between things shrinks as well, but never to nothing. */
const mobileGap = (gap: number): number => (gap <= 24 ? gap : Math.round(24 + (gap - 24) * 0.4));

/** Smaller letters for everything in the frame. A named style gets a twin for phones, so the type stays in the system. */
function shrinkType(edit: Edit, id: string): void {
  const twins = new Map<string, string>();
  for (const n of edit.descendants(id)) {
    if (n.type !== 'text' || !n.textStyle) continue;
    const { fontSize, letterSpacing } = n.textStyle;
    const to = mobileSize(fontSize);
    const runs = n.runs?.map((r) => (r.look.fontSize ? { ...r, look: { ...r.look, fontSize: mobileSize(r.look.fontSize) } } : r));
    if (to === fontSize) { if (runs && JSON.stringify(runs) !== JSON.stringify(n.runs)) edit.patch(n.id, { runs }); continue; }
    const look = { fontSize: to, letterSpacing: Math.round(((letterSpacing * to) / fontSize) * 100) / 100 };
    let textStyleId: string | undefined;
    const style = n.textStyleId ? edit.styles.texts[n.textStyleId] : undefined;
    if (style) {
      const name = `${style.name} / Mobile`;
      textStyleId = twins.get(style.id) ?? sorted(edit.styles.texts).find((s) => s.name === name)?.id ?? addTextStyle(edit, name, { ...style.look, ...look }, looseOf(style));
      twins.set(style.id, textStyleId);
    }
    edit.patch(n.id, { textStyle: { ...n.textStyle, ...look, ...(textStyleId ? boundLook(edit.styles.texts[textStyleId]) : {}) }, textStyleId, ...(runs ? { runs } : {}) });
  }
}

const boxOf = (n: DesignNode): Rect => transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height });
const right = (b: Rect) => b.x + b.width;
const bottom = (b: Rect) => b.y + b.height;

/** Things that lie next to each other in the old layout, from top to bottom. */
function rowsOf<T extends { box: Rect }>(items: T[]): T[][] {
  const rows: { items: T[]; top: number; bottom: number }[] = [];
  for (const item of [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
    const row = rows.at(-1);
    const shared = row ? Math.min(row.bottom, bottom(item.box)) - Math.max(row.top, item.box.y) : 0;
    if (row && shared > Math.min(row.bottom - row.top, item.box.height) * 0.4) { row.items.push(item); row.bottom = Math.max(row.bottom, bottom(item.box)); } else rows.push({ items: [item], top: item.box.y, bottom: bottom(item.box) });
  }
  return rows.map((r) => r.items.sort((a, b) => a.box.x - b.box.x));
}

/** The same for things side by side: one column each, from left to right. */
function columnsOf(row: Item[]): Item[][] {
  const columns: { items: Item[]; right: number }[] = [];
  for (const item of [...row].sort((a, b) => a.box.x - b.box.x)) {
    const last = columns.at(-1);
    if (last && item.box.x < last.right - 1) { last.items.push(item); last.right = Math.max(last.right, right(item.box)); } else columns.push({ items: [item], right: right(item.box) });
  }
  return columns.map((c) => c.items);
}

/** Touches both sides of what it lies in. */
const spans = (box: Rect, old: Rect): boolean => box.x <= old.x + 1 && right(box) >= right(old) - 1;

/** A layer, and the loose layers that lie on it, like the words on a card. */
interface Item { id: string; box: Rect; on: Item[] }

function nest(edit: Edit, parentId: string): Item[] {
  const top: Item[] = [];
  const holders: Item[] = [];
  for (const n of edit.children(parentId)) {
    if (!n.visible) continue;
    const item: Item = { id: n.id, box: boxOf(n), on: [] };
    const mid = { x: item.box.x + item.box.width / 2, y: item.box.y + item.box.height / 2 };
    const holder = [...holders].reverse().find((h) => mid.x >= h.box.x && mid.x <= right(h.box) && mid.y >= h.box.y && mid.y <= bottom(h.box) && item.box.width <= h.box.width + 1 && item.box.height <= h.box.height + 1);
    (holder ? holder.on : top).push(item);
    if (['rectangle', 'ellipse', 'vector', 'polygon'].includes(n.type) && !n.rotation) holders.push(item);
  }
  return top;
}

/** How wide a layer wants to be now, before it is told to fit. */
function wants(edit: Edit, item: Item, before: number): number {
  const n = edit.nodes[item.id];
  if (n.type !== 'text') return item.box.width;
  if (n.textResize === 'auto-width') return edit.measure?.(n)?.width ?? n.width;
  return Math.min(n.width, (n.width * n.textStyle!.fontSize) / before + 1);
}

/** Gives one thing a width and returns its height. */
function fit(edit: Edit, item: Item, width: number, sizes: Map<string, number>): number {
  const n = edit.nodes[item.id];
  const now = boxOf(n);
  if (item.on.length) {
    edit.patch(n.id, { x: 0, y: 0, width });
    const loose = item.on.filter((o) => !spans(o.box, item.box));
    const pad = { x: loose.length ? Math.min(MARGIN, ...loose.map((o) => Math.max(0, o.box.x - item.box.x))) : 0, top: mobileGap(Math.max(0, Math.min(...item.on.map((o) => o.box.y)) - item.box.y)), bottom: mobileGap(Math.max(0, bottom(item.box) - Math.max(...item.on.map((o) => bottom(o.box))))) };
    const height = pad.top + stack(edit, item.on, item.box, { x: pad.x, y: pad.top, width: width - pad.x * 2 }, sizes, true) + pad.bottom;
    edit.patch(n.id, { height });
    return height;
  }
  if (n.type === 'text') {
    if (n.textStyle!.vertical) return now.height;
    if (n.textResize === 'auto-width' && wants(edit, item, sizes.get(n.id) ?? 0) <= width) return sizeText(edit, n.id);
    edit.patch(n.id, { width, textResize: 'auto-height' });
    return sizeText(edit, n.id);
  }
  if (n.type === 'frame' && !n.instanceOf && !isInsideInstance(edit.nodes, n.id) && !n.rotation && !n.chart && !n.qr) return reflow(edit, n.id, width, sizes);
  if (n.type === 'line' && !n.rotation) { edit.patch(n.id, { width: Math.min(n.width, width) }); return now.height; }
  if (now.width > width + 0.5) {
    if (n.type === 'rectangle' && !n.rotation) edit.patch(n.id, { width, height: Math.round((n.height * width) / n.width) });
    else scaleSelection(edit, [n.id], width / now.width);
  }
  return boxOf(edit.nodes[n.id]).height;
}

function sizeText(edit: Edit, id: string): number {
  const n = edit.nodes[id];
  const size = edit.measure?.(n);
  if (!size) {
    // Without fonts to measure with, a guess that errs on the roomy side.
    const { fontSize, lineHeight } = n.textStyle!;
    const lines = (n.text ?? '').split('\n').reduce((sum, l) => sum + (n.textResize === 'auto-width' ? 1 : Math.max(1, Math.ceil((l.length * fontSize * 0.55) / n.width))), 0);
    const height = Math.round(lines * fontSize * lineHeight);
    edit.patch(id, { height });
    return height;
  }
  edit.patch(id, { height: size.height, ...(n.textResize === 'auto-width' ? { width: size.width } : {}) });
  return size.height;
}

/** Moves a layer to a spot, together with everything that lies on it. */
function move(edit: Edit, item: Item, x: number, y: number): void {
  const b = boxOf(edit.nodes[item.id]);
  const by = { x: Math.round(x) - b.x, y: Math.round(y) - b.y };
  const carry = (i: Item) => { const n = edit.nodes[i.id]; edit.patch(i.id, { x: n.x + by.x, y: n.y + by.y }); i.on.forEach(carry); };
  carry(item);
}

/** Lays things out under each other from `to`, in the order they had in the box `old`. Returns how high that gets. */
function stack(edit: Edit, items: Item[], old: Rect, to: { x: number; y: number; width: number }, sizes: Map<string, number>, root = false): number {
  let y = to.y;
  let last: number | null = null;
  for (const row of rowsOf(items)) {
    const [top, left, end] = [Math.min(...row.map((i) => i.box.y)), Math.min(...row.map((i) => i.box.x)), Math.max(...row.map((i) => right(i.box)))];
    if (last !== null) y += mobileGap(Math.max(0, top - last));
    last = Math.max(...row.map((i) => bottom(i.box)));
    const columns = columnsOf(row);
    if (columns.length > 1 && columns.some((c) => c.length > 1)) {
      // Words next to a picture: first the one column, then the other, each with the room it had inside.
      columns.forEach((c, k) => { if (k) y += 24; y += stack(edit, c, unionRects(c.map((i) => i.box))!, { ...to, y }, sizes); });
      continue;
    }
    const widths = row.map((i) => wants(edit, i, sizes.get(i.id) ?? 1));
    const gaps = row.slice(1).map((i, k) => mobileGap(Math.max(0, i.box.x - right(row[k].box))));
    const small = Math.min(16, ...gaps);
    const total = widths.reduce((s, w) => s + w, 0);
    const centered = Math.abs((left + end) / 2 - (old.x + old.width / 2)) < Math.max(4, old.width * 0.02) && left - old.x > old.width * 0.08;
    if (row.length > 1 && total + small * (row.length - 1) <= to.width) {
      // Still fits next to each other: the row keeps its look, spread out or together.
      const heights = row.map((i, k) => fit(edit, i, widths[k], sizes));
      const high = Math.max(...heights);
      const spread = !centered && left - old.x < old.width * 0.12 && right(old) - end < old.width * 0.12;
      const most = (to.width - total) / (row.length - 1);
      const gap = spread ? most : Math.min(most, Math.max(small, ...gaps));
      let x = to.x + (centered ? (to.width - total - gap * (row.length - 1)) / 2 : 0);
      row.forEach((i, k) => { move(edit, i, x, y + (high - heights[k]) / 2); x += widths[k] + gap; });
      y += high;
    } else if (row.length > 2 && Math.max(...widths) <= to.width * 0.45) {
      // Many small things, like chips or links, go on in a next line.
      let x = to.x;
      let high = 0;
      row.forEach((i, k) => {
        if (x > to.x && x + widths[k] > to.x + to.width + 0.5) { x = to.x; y += high + small; high = 0; }
        high = Math.max(high, fit(edit, i, widths[k], sizes));
        move(edit, i, x, y);
        x += widths[k] + small;
      });
      y += high;
    } else row.forEach((i, k) => {
      if (k) y += small;
      const n = edit.nodes[i.id];
      // What touches both sides of the old layout still does. Big things take all the room, small ones keep their size.
      const whole = root && spans(i.box, old);
      const big = widths[k] > to.width || (n.type === 'text' ? n.textResize !== 'auto-width' : row.length > 1 && i.box.width > old.width * 0.2);
      const height = fit(edit, i, whole ? to.width + to.x * 2 : big ? to.width : widths[k], sizes);
      const real = boxOf(edit.nodes[i.id]).width;
      move(edit, i, whole ? 0 : to.x + (centered || (n.type === 'text' && n.textStyle!.align === 'center') ? (to.width - real) / 2 : 0), y);
      y += height;
    });
  }
  return y - to.y;
}

/** Refits a frame and everything in it to a width. Returns its height. */
function reflow(edit: Edit, id: string, width: number, sizes: Map<string, number>, root = false): number {
  const n = edit.nodes[id];
  if (n.layout) return reflowLayout(edit, id, width, sizes);
  const items = nest(edit, id);
  const wide = root || width < n.width;
  if (!items.length || !wide) {
    if (width < n.width) edit.patch(id, { width, height: Math.round((n.height * width) / n.width) });
    return edit.nodes[id].height;
  }
  const old = { x: 0, y: 0, width: n.width, height: n.height };
  const loose = items.filter((i) => !spans(i.box, old));
  const pad = !loose.length ? 0 : Math.min(MARGIN, ...loose.map((i) => Math.max(0, i.box.x)));
  const top = mobileGap(Math.max(0, Math.min(...items.map((i) => i.box.y))));
  const end = mobileGap(Math.max(0, n.height - Math.max(...items.map((i) => bottom(i.box)))));
  edit.patch(id, { width });
  const high = stack(edit, items, old, { x: pad, y: top, width: width - pad * 2 }, sizes, true);
  // What used to sit at the bottom does so again: there is nothing left for these to hold on to.
  for (const k of edit.children(id)) if (k.constraints.v !== 'top') edit.patch(k.id, { constraints: { ...k.constraints, v: 'top' } });
  const height = Math.round(top + high + end);
  edit.patch(id, { height, ...(root ? { sizeY: 'hug' as const } : {}) });
  return height;
}

function reflowLayout(edit: Edit, id: string, width: number, sizes: Map<string, number>): number {
  const n = edit.nodes[id];
  const l = n.layout!;
  const padding = l.padding.map((p, i) => (i % 2 ? Math.min(p, MARGIN) : mobileGap(p))) as AutoLayout['padding'];
  const inner = Math.max(1, width - padding[1] - padding[3]);
  const kids = edit.children(id).filter((k) => k.visible && !k.absolute);
  const gap = mobileGap(l.gap);
  const needs = kids.map((k) => (k.sizeX === 'fill' ? Math.min(140, k.width) : wants(edit, { id: k.id, box: boxOf(k), on: [] }, sizes.get(k.id) ?? 1)));
  let next: AutoLayout = { ...l, padding, gap, ...(l.rowGap !== undefined ? { rowGap: mobileGap(l.rowGap) } : {}) };
  const row = l.mode !== 'grid' && l.direction === 'row';
  const fits = needs.reduce((s, w) => s + w, 0) + gap * Math.max(0, kids.length - 1) <= inner;
  let column = l.mode !== 'grid' && l.direction === 'column';
  if (l.mode === 'grid') {
    const cell = Math.max(...needs, 1);
    next = { ...next, columns: Math.max(1, Math.min(l.columns ?? 2, Math.floor((inner + gap) / (Math.min(cell, 150) + gap)))) };
  } else if (row && !fits) {
    if (kids.length > 1 && Math.max(...needs) <= inner * 0.48) next = { ...next, wrap: true, justify: l.justify === 'between' ? 'start' : l.justify };
    else { next = { ...next, direction: 'column', wrap: false, justify: 'start', align: l.justify === 'center' ? 'center' : 'start' }; column = true; }
  }
  edit.patch(id, { layout: next, width, ...(n.sizeX === 'hug' ? { sizeX: undefined } : {}), ...(row && !fits ? { sizeY: 'hug' as const } : {}), minWidth: undefined, tokenRefs: n.tokenRefs?.padding || n.tokenRefs?.gap ? { ...n.tokenRefs, padding: undefined, gap: undefined } : n.tokenRefs });
  kids.forEach((k, i) => {
    const stacked = row && column;
    const room = l.mode === 'grid' ? (inner - gap * ((next.columns ?? 1) - 1)) / (next.columns ?? 1) : inner;
    const fills = k.sizeX === 'fill' || (stacked && k.type !== 'text' && k.width > n.width * 0.25);
    const wide = fills ? room : Math.min(needs[i], room);
    if (k.type === 'frame' && !k.instanceOf && (wide < k.width - 0.5 || stacked)) { const hug = k.sizeX === 'hug' && needs[i] <= room; if (!hug) reflow(edit, k.id, wide, sizes); } else if (k.type !== 'text' && !fills && k.width > wide + 0.5) fit(edit, { id: k.id, box: boxOf(k), on: [] }, wide, sizes);
    else if (k.type === 'text' && needs[i] > room) edit.patch(k.id, { textResize: 'auto-height' });
    if (fills || (k.type === 'text' && needs[i] > room)) edit.patch(k.id, { sizeX: 'fill', ...(k.type === 'text' ? { textResize: 'auto-height' as const } : {}) });
    if (stacked && k.sizeY === 'fill') edit.patch(k.id, { sizeY: undefined });
  });
  arrangeFrame(edit, id);
  return edit.nodes[id].height;
}

/** Puts a phone version of a screen next to everything on its page. Returns the new frame. */
export function duplicateAsMobile(edit: Edit, id: string, width = MOBILE_WIDTH): string | null {
  const n = edit.nodes[id];
  if (n?.type !== 'frame' || isInsideInstance(edit.nodes, id)) return null;
  const all = unionRects(childrenOf(edit.nodes, n.parentId).map((k) => shownBounds(edit.nodes, k.id)))!;
  const [made] = pasteNodes(edit, copyNodes(edit.nodes, edit.images, [id]), n.parentId, { x: 0, y: 0 });
  // A copy of a component is a design of its own.
  edit.patch(made, { name: `${n.name} / Mobile`, component: undefined, variant: undefined, instanceOf: undefined, print: undefined, grid: n.grid && { columns: 4, gutter: 16, margin: MARGIN }, minWidth: undefined, maxWidth: undefined });
  const sizes = new Map(edit.descendants(made).flatMap((k) => (k.textStyle ? [[k.id, k.textStyle.fontSize] as const] : [])));
  shrinkType(edit, made);
  reflow(edit, made, width, sizes, true);
  edit.patch(made, { x: Math.round(all.x + all.width + 80), y: Math.round(n.y) });
  return made;
}
