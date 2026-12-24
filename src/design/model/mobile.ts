import { isInsideInstance } from './components.ts';
import { copyNodes, pasteNodes, reparent, scaleSelection, unwrap, wrap } from './commands.ts';
import { childrenOf, createNode, newId, type Edit } from './document.ts';
import { dressIcon, insertIcon } from './iconLayer.ts';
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
/** The least room between two blocks. */
const BLOCK = 12;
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

/** Room between two blocks under each other: smaller than on a wide screen, but they never touch. */
const between = (gap: number): number => Math.max(16, mobileGap(gap));

const isDivider = (edit: Edit, item: Item): boolean => item.kind === 'one' && ['line', 'rectangle'].includes(edit.nodes[item.id].type) && item.box.width <= 3 && item.box.height > 12;
const boxOf = (n: DesignNode): Rect => transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height });
const right = (b: Rect) => b.x + b.width;
const bottom = (b: Rect) => b.y + b.height;
/** Touches both sides of what it lies in. */
const spans = (box: Rect, old: Rect): boolean => box.x <= old.x + 1 && right(box) >= right(old) - 1;
const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

// ---------------------------------------------------------------- what belongs together

/**
 * One thing to place. `whole` things keep everything in them exactly as it is and only get smaller as one: a phone with a
 * screen in it, a turned picture, a card that already fits. The others are laid out again, together with what lies on them.
 */
interface One { kind: 'one'; id: string; box: Rect; on: Item[]; whole: boolean; /** Layers that lie over this one and go along. */ with: string[] }
/** Things that only make sense together: a number over its label, or two buttons side by side. */
interface Several<K> { kind: K; box: Rect; parts: Item[] }
type Item = One | Several<'column'> | Several<'row'>;

const MOCKUP = /(^|[^a-z])(mock-?up|phone|iphone|android|screen|device|tablet|laptop|browser|ponsel|layar)([^a-z]|$)/i;
/** Letters may not get smaller than this in something that is made smaller as a whole. */
const LEAST_TYPE = 10;
const isCard = (n: DesignNode): boolean => n.fills.some((f) => f.visible) || n.strokes.some((s) => s.visible);

/** A number and what it says, as in "2.4 m" over "people": it can be made narrower, and four of them go two by two. */
const saysNumber = (texts: string[]): boolean => texts.length >= 2 && texts.length <= 3 && /\d/.test(texts[0]) && texts[0].trim().length <= 12 && texts.slice(1).every((t) => t.length <= 60);
function isStatFrame(edit: Edit, n: DesignNode): boolean {
  if ((n.type !== 'frame' && n.type !== 'group') || n.instanceOf || n.component || n.rotation || n.layout?.direction === 'row') return false;
  const kids = edit.children(n.id).filter((k) => k.visible);
  return kids.every((k) => k.type === 'text') && saysNumber((n.layout ? kids : kids.sort((x, y) => x.y - y.y)).map((k) => k.text ?? ''));
}
function isStat(edit: Edit, item: Item): boolean {
  if (item.kind === 'row') return false;
  const parts = item.kind === 'column' ? item.parts : item.on.flatMap((o) => (o.kind === 'column' ? o.parts : [o]));
  if (item.kind === 'one' && !parts.length) return isStatFrame(edit, edit.nodes[item.id]);
  return parts.every((p) => isText(edit, p)) && saysNumber([...parts].sort((x, y) => x.box.y - y.box.y).map((p) => edit.nodes[(p as One).id].text ?? ''));
}

/** Whether a layer goes to the phone as it is. */
function staysWhole(edit: Edit, n: DesignNode, screen: number): boolean {
  if ((n.type !== 'frame' && n.type !== 'group') || isStatFrame(edit, n)) return false;
  if (n.instanceOf || n.component || n.rotation || n.warp || n.icon || n.chart || n.qr || MOCKUP.test(n.name) || boxOf(n).width <= screen) return true;
  const inside = edit.descendants(n.id);
  const least = Math.min(...inside.flatMap((k) => (k.textStyle && k.visible ? [k.textStyle.fontSize] : [])));
  if (n.type === 'frame') return isCard(n) && (n.width <= screen * 1.25 || (n.width <= screen * 1.7 && (least * screen) / n.width >= LEAST_TYPE));
  return !!n.booleanOp || inside.some((k) => k.mask || k.rotation || MOCKUP.test(k.name)) || (least * screen) / n.width >= LEAST_TYPE;
}

const all = (item: Item): string[] => (item.kind === 'one' ? [item.id, ...item.with, ...item.on.flatMap(all)] : item.parts.flatMap(all));
const several = <K extends 'column' | 'row'>(kind: K, parts: Item[]): Several<K> => ({ kind, parts, box: unionRects(parts.map((p) => p.box))! });
const isText = (edit: Edit, i: Item): i is One => i.kind === 'one' && edit.nodes[i.id].type === 'text';

/** Color behind things, like a big blurred circle: nothing to make room for. */
function isGlow(edit: Edit, n: DesignNode, screen: number): boolean {
  if (!['ellipse', 'vector', 'polygon', 'rectangle'].includes(n.type) || n.fills.some((f) => f.visible && f.type === 'image')) return false;
  if (n.effects.some((e) => e.visible && e.type === 'layer-blur' && e.blur >= 20)) return true;
  if (n.type === 'rectangle' || n.width <= screen) return false;
  const b = boxOf(n);
  return childrenOf(edit.nodes, n.parentId).some((k) => k.id !== n.id && k.visible && k.type !== 'vector' && overlap(b.x, right(b), k.x, k.x + k.width) * overlap(b.y, bottom(b), k.y, k.y + k.height) > 0);
}

/** The layers of a frame as the things people see, from back to front. */
function sortOut(edit: Edit, parentId: string, width: number, old: Rect, glows: One[] = []): Item[] {
  const top: One[] = [];
  const holders: One[] = [];
  for (const n of edit.children(parentId)) {
    if (!n.visible) continue;
    if (isGlow(edit, n, width)) { glows.push({ kind: 'one', id: n.id, box: boxOf(n), on: [], whole: true, with: [] }); continue; }
    const item: One = { kind: 'one', id: n.id, box: boxOf(n), on: [], whole: staysWhole(edit, n, width), with: [] };
    const mid = { x: item.box.x + item.box.width / 2, y: item.box.y + item.box.height / 2 };
    const holder = [...holders].reverse().find((h) => mid.x >= h.box.x && mid.x <= right(h.box) && mid.y >= h.box.y && mid.y <= bottom(h.box) && item.box.width <= h.box.width + 1 && item.box.height <= h.box.height + 1);
    (holder ? holder.on : top).push(item);
    // Words can lie on a shape, or on a phone that is a frame of its own.
    if (item.whole || (['rectangle', 'ellipse', 'vector', 'polygon'].includes(n.type) && !n.rotation)) holders.push(item);
  }
  const settle = (list: One[], room: Rect): Item[] => {
    for (const i of list) {
      // A card that already fits is one thing, with its words and pictures where they are.
      if (i.on.length && i.box.width <= width && !spans(i.box, old) && !isStat(edit, i)) i.whole = true;
      if (!i.whole && i.on.length) i.on = settle(i.on as One[], i.box);
    }
    return grouped(edit, pile(edit, list, room));
  };
  return settle(top, old);
}

/** Pictures and phones that lie over each other, turned ones above all, stay in the arrangement they have. */
function pile(edit: Edit, list: One[], room: Rect): One[] {
  const art = list.filter((i) => { const n = edit.nodes[i.id]; return n.type !== 'text' && n.type !== 'line' && !spans(i.box, room) && (i.whole || !i.on.length); });
  const turned = (i: One) => [i.id, ...i.on.flatMap(all)].some((id) => edit.nodes[id].rotation);
  const out = new Set(list);
  for (let again = true; again;) {
    again = false;
    for (const a of art) for (const b of art) {
      if (a === b || !out.has(a) || !out.has(b)) continue;
      // Turned things next to each other are one picture, also when they only nearly touch.
      const fan = turned(a) && turned(b) && overlap(a.box.y, bottom(a.box), b.box.y, bottom(b.box)) > Math.min(a.box.height, b.box.height) * 0.4 && Math.max(a.box.x, b.box.x) - Math.min(right(a.box), right(b.box)) < room.width * 0.08;
      const shared = overlap(a.box.x, right(a.box), b.box.x, right(b.box)) * overlap(a.box.y, bottom(a.box), b.box.y, bottom(b.box));
      const small = Math.min(a.box.width * a.box.height, b.box.width * b.box.height);
      // The corners of the boxes around two turned things overlap sooner than the things themselves.
      if (!fan && (shared <= small * 0.02 || !(a.whole || b.whole || turned(a) || turned(b)))) continue;
      a.with.push(...all(b));
      a.box = unionRects([a.box, b.box])!;
      a.whole = true;
      out.delete(b);
      again = true;
    }
  }
  return list.filter((i) => out.has(i));
}

/** Finds buttons that stand side by side, and columns of a number, or an icon, over its words. */
function grouped(edit: Edit, list: Item[]): Item[] {
  const rest = new Set(list);
  const out: Item[] = [];
  const buttons = list.filter((i): i is One => i.kind === 'one' && i.whole && i.box.height >= 28 && i.box.height <= 96 && i.box.width <= 320);
  for (const b of buttons) {
    if (!rest.has(b)) continue;
    const same = buttons.filter((o) => rest.has(o) && Math.abs(o.box.y - b.box.y) <= 6 && Math.abs(o.box.height - b.box.height) <= 6);
    // Two or three are actions. More of them are chips, which go on in a next line.
    if (same.length < 2 || same.length > 3) continue;
    same.forEach((o) => rest.delete(o));
    out.push(several('row', same.sort((x, y) => x.box.x - y.box.x)));
  }
  const rows = rowsOf([...rest].filter((i) => !isDivider(edit, i) && (isText(edit, i) || (i.box.height <= 96 && i.box.width <= 200))));
  for (let r = 0; r + 1 < rows.length; r++) {
    const heads = rows[r];
    if (heads.length < 2 || !heads.every((h) => rest.has(h))) continue;
    let columns = heads.map((h) => [h]);
    // A logo next to the columns of a footer has nothing under it and stays out.
    const under = (h: Item) => rows[r + 1].some((i) => overlap(i.box.x, right(i.box), h.box.x, right(h.box)) >= Math.min(i.box.width, h.box.width) * 0.5);
    if (rows[r + 1].length >= 2 && rows[r + 1].length < heads.length) columns = columns.filter(([h]) => under(h));
    for (let k = r + 1; k < rows.length; k++) {
      const row = rows[k];
      const above = columns.map((c) => c.at(-1)!);
      const near = Math.min(...row.map((i) => i.box.y)) - Math.max(...above.map((i) => bottom(i.box)));
      const fits = row.length === columns.length && row.every((i, c) => isText(edit, i) && rest.has(i) && overlap(i.box.x, right(i.box), above[c].box.x, right(above[c].box)) >= Math.min(i.box.width, above[c].box.width) * 0.5);
      if (!fits || near > Math.max(32, above[0].box.height * 0.8)) break;
      row.forEach((i, c) => columns[c].push(i));
    }
    if (columns[0].length < 2) continue;
    for (const c of columns) { c.forEach((i) => rest.delete(i)); out.push(several('column', c)); }
  }
  return [...rest, ...out];
}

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

/** The same for things side by side: one column each, from left to right. The corner of a tilted phone may reach over the words next to it. */
function columnsOf(row: Item[]): Item[][] {
  const columns: { items: Item[]; left: number; right: number }[] = [];
  for (const item of [...row].sort((a, b) => a.box.x - b.box.x)) {
    const last = columns.at(-1);
    if (last && last.right - item.box.x > Math.max(1, Math.min(item.box.width, last.right - last.left) * 0.2)) { last.items.push(item); last.right = Math.max(last.right, right(item.box)); } else columns.push({ items: [item], left: item.box.x, right: right(item.box) });
  }
  if (columns.length === 1 && row.length > 2) {
    // They reach over each other by more than that. The tallest is the picture, when the rest goes from top to bottom.
    const tall = row.reduce((a, b) => (b.box.height > a.box.height ? b : a));
    const rest = row.filter((i) => i !== tall);
    const box = unionRects(rest.map((i) => i.box))!;
    if (rowsOf(rest).length > 1) return tall.box.x + tall.box.width / 2 < box.x + box.width / 2 ? [[tall], rest] : [rest, [tall]];
  }
  return columns.map((c) => c.items);
}

// ---------------------------------------------------------------- type

/** The texts that get a size for phones: not those in something that stays whole. */
function looseTexts(edit: Edit, parentId: string, width: number): DesignNode[] {
  const n = edit.nodes[parentId];
  const old = { x: 0, y: 0, width: n.width, height: n.height };
  const from = (item: Item): DesignNode[] => {
    if (item.kind !== 'one') return item.parts.flatMap(from);
    const k = edit.nodes[item.id];
    if (item.whole) return [];
    return [...(k.type === 'text' ? [k] : k.type === 'frame' || k.type === 'group' ? looseTexts(edit, k.id, width) : []), ...item.on.flatMap(from)];
  };
  if (n.layout) return edit.children(parentId).filter((k) => k.visible).flatMap((k) => (k.type === 'text' ? [k] : staysWhole(edit, k, width) ? [] : k.type === 'frame' || k.type === 'group' ? looseTexts(edit, k.id, width) : []));
  return sortOut(edit, parentId, width, old).flatMap(from);
}

/** Smaller letters. A named style gets a twin in the group "Mobile", so the type stays in the system. Returns how many were made. */
function shrinkType(edit: Edit, texts: DesignNode[]): number {
  const twins = new Map<string, string>();
  let made = 0;
  for (const n of texts) {
    if (!n.textStyle) continue;
    const { fontSize, letterSpacing } = n.textStyle;
    const to = mobileSize(fontSize);
    const runs = n.runs?.map((r) => (r.look.fontSize ? { ...r, look: { ...r.look, fontSize: mobileSize(r.look.fontSize) } } : r));
    if (to === fontSize) { if (runs && JSON.stringify(runs) !== JSON.stringify(n.runs)) edit.patch(n.id, { runs }); continue; }
    const look = { fontSize: to, letterSpacing: Math.round(((letterSpacing * to) / fontSize) * 100) / 100 };
    let textStyleId: string | undefined;
    const style = n.textStyleId ? edit.styles.texts[n.textStyleId] : undefined;
    if (style) {
      const name = `Mobile / ${style.name}`;
      textStyleId = twins.get(style.id) ?? sorted(edit.styles.texts).find((s) => s.name === name)?.id;
      if (!textStyleId) { textStyleId = addTextStyle(edit, name, { ...style.look, ...look }, looseOf(style)); made++; }
      twins.set(style.id, textStyleId);
    }
    edit.patch(n.id, { textStyle: { ...n.textStyle, ...look, ...(textStyleId ? boundLook(edit.styles.texts[textStyleId]) : {}) }, textStyleId, ...(runs ? { runs } : {}) });
  }
  return made;
}

// ---------------------------------------------------------------- laying out

/** The type plan from before, and how wide the screen is that everything has to fit on. */
interface Plan { was: Map<string, number>; screen: number }

/** How wide something wants to be now, before it is told to fit. */
function wants(edit: Edit, item: Item, plan: Plan): number {
  if (item.kind === 'column') return Math.max(...item.parts.map((p) => wants(edit, p, plan)));
  if (item.kind === 'row') return item.parts.reduce((s, p) => s + wants(edit, p, plan), BLOCK * (item.parts.length - 1));
  const n = edit.nodes[item.id];
  if (n.type !== 'text' || item.whole) return item.box.width;
  if (n.textResize === 'auto-width') return edit.measure?.(n)?.width ?? n.width;
  return Math.min(n.width, (n.width * n.textStyle!.fontSize) / (plan.was.get(n.id) ?? n.textStyle!.fontSize) + 1);
}

const nowBox = (edit: Edit, item: Item): Rect => unionRects((item.kind === 'one' && !item.with.length ? [item.id] : all(item)).map((id) => boxOf(edit.nodes[id])))!;

/** Gives one thing a width and returns its height. */
function fit(edit: Edit, item: Item, width: number, plan: Plan, grow = false): number {
  if (item.kind === 'column') {
    let y = 0;
    const centered = item.parts.every((p) => Math.abs(p.box.x + p.box.width / 2 - item.box.x - item.box.width / 2) < 3);
    item.parts.forEach((p, k) => {
      if (k) y += Math.max(4, Math.min(BLOCK, mobileGap(p.box.y - bottom(item.parts[k - 1].box))));
      const high = fit(edit, p, Math.min(width, wants(edit, p, plan)), plan);
      const real = nowBox(edit, p).width;
      move(edit, p, centered ? (width - real) / 2 : 0, y);
      y += high;
    });
    return y;
  }
  if (item.kind === 'row') {
    const total = wants(edit, item, plan);
    // Two buttons that nearly fit get a little smaller; otherwise each gets a line of its own.
    const k = Math.min(1, width / total);
    if (k >= 0.8) {
      let x = 0;
      const heights = item.parts.map((p) => { const w = wants(edit, p, plan) * k; const h = fit(edit, p, w, plan); move(edit, p, x, 0); x += w + BLOCK * k; return h; });
      return Math.max(...heights);
    }
    let y = 0;
    item.parts.forEach((p, i) => { if (i) y += BLOCK; const h = fit(edit, p, Math.min(width, wants(edit, p, plan)), plan); move(edit, p, 0, y); y += h; });
    return y;
  }
  const n = edit.nodes[item.id];
  if (item.whole) {
    const now = nowBox(edit, item);
    if (now.width > width + 0.5 || (grow && now.width < width)) scaleSelection(edit, all(item), width / now.width);
    return nowBox(edit, item).height;
  }
  const now = boxOf(n);
  if (item.on.length) {
    edit.patch(n.id, { x: 0, y: 0, width });
    const loose = item.on.filter((o) => !spans(o.box, item.box));
    const pad = { x: loose.length ? Math.min(MARGIN, ...loose.map((o) => Math.max(0, o.box.x - item.box.x))) : 0, top: mobileGap(Math.max(0, Math.min(...item.on.map((o) => o.box.y)) - item.box.y)), bottom: mobileGap(Math.max(0, bottom(item.box) - Math.max(...item.on.map((o) => bottom(o.box))))) };
    const height = pad.top + stack(edit, item.on, item.box, { x: pad.x, y: pad.top, width: width - pad.x * 2 }, plan, true) + pad.bottom;
    edit.patch(n.id, { height });
    return height;
  }
  if (n.type === 'text') {
    if (n.textStyle!.vertical) return now.height;
    if (n.textResize === 'auto-width' && wants(edit, item, plan) <= width) return sizeText(edit, n.id);
    edit.patch(n.id, { width, textResize: 'auto-height' });
    return sizeText(edit, n.id);
  }
  if (n.type === 'frame' && !isInsideInstance(edit.nodes, n.id)) return reflow(edit, n.id, width, plan);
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

/** Moves something to a spot, together with everything that belongs to it. */
function move(edit: Edit, item: Item, x: number, y: number): void {
  const b = nowBox(edit, item);
  const by = { x: Math.round(x) - b.x, y: Math.round(y) - b.y };
  for (const id of all(item)) { const n = edit.nodes[id]; edit.patch(id, { x: n.x + by.x, y: n.y + by.y }); }
}

/** Lays things out under each other from `to`, in the order they had in the box `old`. Returns how high that gets. */
function stack(edit: Edit, items: Item[], old: Rect, to: { x: number; y: number; width: number }, plan: Plan, root = false): number {
  let y = to.y;
  let last: number | null = null;
  let edgeToEdge = false;
  for (const all of rowsOf(items)) {
    let row = all;
    const [top, left, end] = [Math.min(...row.map((i) => i.box.y)), Math.min(...row.map((i) => i.box.x)), Math.max(...row.map((i) => right(i.box)))];
    // Sections that touch go on touching.
    const wide = root && row.length === 1 && spans(row[0].box, old);
    if (last !== null) y += wide && edgeToEdge ? mobileGap(Math.max(0, top - last)) : between(top - last);
    edgeToEdge = wide;
    last = Math.max(...row.map((i) => bottom(i.box)));
    // Lines between columns have nothing to stand between when the columns go somewhere else.
    const lines = row.filter((i): i is One => row.length > 2 && isDivider(edit, i));
    if (lines.length) {
      const rest = row.filter((i) => !lines.includes(i as One));
      if (rest.length > 1 && (rest.every((i) => isStat(edit, i)) || rest.reduce((s, i) => s + wants(edit, i, plan) + 16, 0) > to.width)) { for (const l of lines) edit.patch(l.id, { visible: false }); row = rest; }
    }
    const columns = columnsOf(row);
    if (columns.length > 1 && columns.some((c) => c.length > 1)) {
      // Words next to a picture: first the one column, then the other, each with the room it had inside.
      columns.forEach((c, k) => { if (k) y += 24; y += stack(edit, c, unionRects(c.map((i) => i.box))!, { ...to, y }, plan); });
      continue;
    }
    // A logo next to the columns of a footer: first the logo, then the columns two by two.
    const lists = row.filter((i) => i.kind === 'column');
    if (lists.length > 1 && lists.length < row.length && row.reduce((s, i) => s + wants(edit, i, plan) + 16, 0) > to.width) {
      y += stack(edit, row.filter((i) => i.kind !== 'column'), old, { ...to, y }, plan) + 24;
      row = lists;
    }
    const widths = row.map((i) => wants(edit, i, plan));
    const gaps = row.slice(1).map((i, k) => mobileGap(Math.max(0, i.box.x - right(row[k].box))));
    const small = Math.min(16, ...gaps);
    const total = widths.reduce((s, w) => s + w, 0);
    const centered = Math.abs((left + end) / 2 - (old.x + old.width / 2)) < Math.max(4, old.width * 0.02) && left - old.x > old.width * 0.08;
    const cell = (to.width - 16) / 2;
    if (row.length > 1 && (row.length > 2 || total + small > to.width) && (row.every((i) => isStat(edit, i)) || (row.every((i) => i.kind === 'column') && Math.max(...widths) <= cell * 1.15))) {
      // Numbers with their labels: two by two, each pair in a column as wide as the others.
      for (let k = 0; k < row.length; k += 2) {
        if (k) y += 24;
        const heights = row.slice(k, k + 2).map((i, c) => { const h = fit(edit, i, cell, plan); const { width } = nowBox(edit, i); move(edit, i, to.x + c * (cell + 16) + (centered || isCentered(edit, i) ? (cell - width) / 2 : 0), y); return h; });
        y += Math.max(...heights);
      }
    } else if (row.length > 1 && total + small * (row.length - 1) <= to.width) {
      // Still fits next to each other: the row keeps its look, spread out or together.
      const heights = row.map((i, k) => fit(edit, i, widths[k], plan));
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
        high = Math.max(high, fit(edit, i, widths[k], plan));
        move(edit, i, x, y);
        x += widths[k] + small;
      });
      y += high;
    } else row.forEach((i, k) => {
      if (k) y += Math.max(BLOCK, small);
      const n = i.kind === 'one' ? edit.nodes[i.id] : null;
      // What touches both sides of the old layout still does. Big things take all the room, small ones keep their size.
      const edge = root && spans(i.box, old);
      const big = widths[k] > to.width || (n?.type === 'text' ? n.textResize !== 'auto-width' : row.length > 1 && i.box.width > old.width * 0.2);
      // Cards that stood side by side at nearly the width of the screen fill it now, all the same.
      const card = row.length > 1 && i.kind === 'one' && i.whole && (i.on.length > 0 || isCard(edit.nodes[i.id])) && i.box.height > 96 && widths[k] >= to.width * 0.7;
      const height = fit(edit, i, edge ? to.width + to.x * 2 : big || card ? to.width : widths[k], plan, card);
      const real = nowBox(edit, i).width;
      move(edit, i, edge ? 0 : to.x + (centered || (n?.type === 'text' && n.textStyle!.align === 'center') ? (to.width - real) / 2 : 0), y);
      y += height;
    });
  }
  return y - to.y;
}

const isCentered = (edit: Edit, item: Item): boolean => item.kind === 'column' && item.parts.some((p) => isText(edit, p) && edit.nodes[p.id].textStyle!.align === 'center');

/** Refits a frame and everything in it to a width. Returns its height. */
function reflow(edit: Edit, id: string, width: number, plan: Plan, root = false): number {
  const n = edit.nodes[id];
  if (n.layout) return reflowLayout(edit, id, width, plan);
  const old = { x: 0, y: 0, width: n.width, height: n.height };
  const glows: One[] = [];
  const items = sortOut(edit, id, plan.screen, old, glows);
  const wide = root || width < n.width;
  if (!items.length || !wide) {
    if (width < n.width) edit.patch(id, { width, height: Math.round((n.height * width) / n.width) });
    return edit.nodes[id].height;
  }
  const loose = items.filter((i) => !spans(i.box, old));
  const pad = !loose.length ? 0 : root ? MARGIN : Math.min(MARGIN, ...loose.map((i) => Math.max(0, i.box.x)));
  // What sticks out at the top was meant to be cut off there, not to be made room for.
  const top = mobileGap(Math.max(0, Math.min(...items.map((i) => i.box.y))));
  const end = mobileGap(Math.max(0, n.height - Math.max(...items.map((i) => bottom(i.box)))));
  edit.patch(id, { width });
  const high = stack(edit, items, old, { x: pad, y: top, width: width - pad * 2 }, plan, true);
  // What used to sit at the bottom does so again: there is nothing left for these to hold on to.
  for (const k of edit.children(id)) if (k.constraints.v !== 'top') edit.patch(k.id, { constraints: { ...k.constraints, v: 'top' } });
  const height = Math.round(top + high + end);
  for (const g of glows) {
    const k = width / old.width;
    scaleSelection(edit, [g.id], Math.max(k, 0.4));
    const now = boxOf(edit.nodes[g.id]);
    move(edit, g, (g.box.x + g.box.width / 2) * k - now.width / 2, ((g.box.y + g.box.height / 2) * height) / old.height - now.height / 2);
  }
  edit.patch(id, { height, ...(root ? { sizeY: 'hug' as const } : {}) });
  return height;
}

function reflowLayout(edit: Edit, id: string, width: number, plan: Plan): number {
  const n = edit.nodes[id];
  const l = n.layout!;
  const padding = l.padding.map((p, i) => (i % 2 ? Math.min(p, MARGIN) : mobileGap(p))) as AutoLayout['padding'];
  const inner = Math.max(1, width - padding[1] - padding[3]);
  const kids = edit.children(id).filter((k) => k.visible && !k.absolute);
  const gap = mobileGap(l.gap);
  const as = (k: DesignNode): One => ({ kind: 'one', id: k.id, box: boxOf(k), on: [], whole: staysWhole(edit, k, plan.screen), with: [] });
  // A field that takes what is left gets by with little. A card needs room for what it says.
  const roomy = (k: DesignNode) => k.type === 'frame' && k.height > 96;
  const needs = kids.map((k) => (k.sizeX === 'fill' ? Math.min(roomy(k) ? 260 : 140, k.width) : wants(edit, as(k), plan)));
  let next: AutoLayout = { ...l, padding, gap, ...(l.rowGap !== undefined ? { rowGap: mobileGap(l.rowGap) } : {}) };
  const row = l.mode !== 'grid' && l.direction === 'row';
  const fits = needs.reduce((s, w) => s + w, 0) + gap * Math.max(0, kids.length - 1) <= inner;
  let column = l.mode !== 'grid' && l.direction === 'column';
  const isLine = (k: DesignNode) => isDivider(edit, as(k));
  const pairs = kids.length > 2 && kids.every((k) => isStatFrame(edit, k) || isLine(k));
  if (l.mode === 'grid') {
    const cell = Math.max(...needs, 1);
    next = { ...next, columns: Math.max(1, Math.min(l.columns ?? 2, Math.floor((inner + gap) / (Math.min(cell, 150) + gap)))) };
  } else if (row && !fits && pairs) {
    for (const k of kids) if (isLine(k)) edit.patch(k.id, { visible: false });
    next = { ...next, mode: 'grid', columns: 2, gap: 16, rowGap: 24, wrap: false, align: 'start', justify: l.justify === 'between' ? 'start' : l.justify };
  } else if (row && !fits) {
    if (kids.length > 1 && Math.max(...needs) <= inner * 0.48) next = { ...next, wrap: true, justify: l.justify === 'between' ? 'start' : l.justify };
    else { next = { ...next, direction: 'column', gap: Math.max(BLOCK, gap), wrap: false, justify: 'start', align: l.justify === 'center' ? 'center' : 'start' }; column = true; }
  }
  edit.patch(id, { layout: next, width, ...(n.sizeX === 'hug' ? { sizeX: undefined } : {}), ...(row && !fits ? { sizeY: 'hug' as const } : {}), minWidth: undefined, tokenRefs: n.tokenRefs?.padding || n.tokenRefs?.gap ? { ...n.tokenRefs, padding: undefined, gap: undefined } : n.tokenRefs });
  kids.forEach((kid, i) => {
    let k = kid;
    if (!edit.nodes[k.id].visible) return;
    // In a row that goes on in a next line nothing can fill what is left.
    if (next.wrap && !l.wrap && k.sizeX === 'fill') { edit.patch(k.id, { sizeX: undefined }); k = edit.nodes[k.id]; }
    const stacked = row && column;
    const cells = next.mode === 'grid' ? next.columns ?? 1 : 1;
    const room = (inner - next.gap * (cells - 1)) / cells;
    const item = as(k);
    // A card that plan itself to its row does so in the column as well. Anything else that is whole only gets smaller.
    if (item.whole && !(k.sizeX === 'fill' && k.layout && !k.rotation && !k.instanceOf && !MOCKUP.test(k.name))) {
      if (k.sizeX === 'fill') edit.patch(k.id, { sizeX: undefined });
      if (k.sizeY === 'fill') edit.patch(k.id, { sizeY: undefined });
      if (item.box.width > room + 0.5) scaleSelection(edit, [k.id], room / item.box.width);
      return;
    }
    const fills = k.sizeX === 'fill' || (stacked && k.type !== 'text' && k.width > n.width * 0.25);
    const wide = fills ? room : Math.min(needs[i], room);
    if (!item.whole && k.type === 'frame' && (wide < k.width - 0.5 || stacked)) { const hug = k.sizeX === 'hug' && needs[i] <= room; if (!hug) reflow(edit, k.id, wide, plan); } else if (k.type !== 'text' && !fills && k.width > wide + 0.5) fit(edit, item, wide, plan);
    if (fills || (k.type === 'text' && needs[i] > room)) edit.patch(k.id, { sizeX: 'fill', ...(k.type === 'text' ? { textResize: 'auto-height' as const } : {}) });
    if (stacked && k.sizeY === 'fill') edit.patch(k.id, { sizeY: undefined });
  });
  arrangeFrame(edit, id);
  return edit.nodes[id].height;
}

// ---------------------------------------------------------------- navigation

const BURGER = { name: 'menu', words: '', d: 'M4 6h16M4 12h16M4 18h16' };
const NAV_MOST = 130;

/** Whether this is a word or two to click on, not a button: no fill of its own. */
const isLink = (edit: Edit, n: DesignNode): boolean => {
  if (n.type === 'text') return (n.text ?? '').trim().length <= 24 && !(n.text ?? '').includes('\n') && n.textStyle!.fontSize <= 22;
  if (n.type !== 'frame' && n.type !== 'group') return false;
  return !n.fills.some((f) => f.visible) && !n.strokes.some((s) => s.visible) && edit.children(n.id).length > 0 && edit.children(n.id).every((k) => isLink(edit, k));
};
const linksIn = (edit: Edit, n: DesignNode): number => (n.type === 'text' ? 1 : edit.children(n.id).reduce((s, k) => s + linksIn(edit, k), 0));

/**
 * The bar at the top of a page: its links make place for a menu button. They stay in the design as hidden layers. What is
 * left is the logo and the last button, when there is one.
 */
function foldNav(edit: Edit, id: string, width: number): void {
  const page = edit.nodes[id];
  const bar = edit.children(id).find((n) => n.visible && n.type === 'frame' && !n.instanceOf && n.y <= 40 && n.height <= NAV_MOST && n.width >= page.width * 0.6 && n.width > width);
  const home = bar?.id ?? id;
  // The bar can also be in the first section of the page.
  const below = () => { const first = edit.children(id).find((n) => n.visible && n.type === 'frame' && !n.instanceOf && n.y <= 40 && n.height > NAV_MOST && n.width >= page.width * 0.9); if (first) foldNav(edit, first.id, width); };
  const list = edit.children(home).filter((n) => n.visible && (bar || (n.y < NAV_MOST && n.y + n.height <= NAV_MOST && n.width < page.width * 0.6))).sort((a, b) => a.x - b.x);
  if (list.length < 2) { below(); return; }
  const [logo] = list;
  const links = list.slice(1).filter((n) => isLink(edit, n));
  if (links.reduce((s, n) => s + linksIn(edit, n), 0) < 3) { below(); return; }
  const words = [links[0], ...edit.descendants(links[0].id)].find((n) => n.type === 'text')!;
  const paint = words.fills.find((f) => f.visible) ?? words.fills[0];
  for (const n of links) edit.patch(n.id, { visible: false });
  const others = list.slice(1).filter((n) => !links.includes(n));
  const cta = others.at(-1);
  for (const n of others) if (n !== cta) edit.patch(n.id, { visible: false });
  const middle = logo.y + logo.height / 2;
  const icon = insertIcon(edit, BURGER, 'lucide', home, 0, 0, { size: 28, color: '#16161A', weight: 2 });
  if (paint) dressIcon(edit, icon, { paint: { ...paint, id: newId() } });
  edit.patch(icon, { name: 'Menu' });
  if (bar?.layout) {
    // The room between the parts goes to the first gap, so the button and the menu stand together at the end.
    edit.patch(bar.id, { layout: { ...bar.layout, justify: 'between', wrap: false, gap: Math.min(16, bar.layout.gap) } });
    if (cta) {
      const end = wrap(edit, [cta.id, icon], 'frame')!;
      edit.patch(end, { name: 'Actions', layout: { direction: 'row', gap: 16, padding: [0, 0, 0, 0], justify: 'end', align: 'center', wrap: false }, sizeX: 'hug', sizeY: 'hug', clip: false });
      arrangeFrame(edit, end);
    }
    return;
  }
  // Loose parts: a bar of their own keeps them on one line.
  const parts = [logo.id, ...(cta ? [cta.id] : []), icon];
  const high = Math.max(logo.height, cta?.height ?? 0, 28);
  const holder = edit.insert(createNode('frame', { parentId: home, order: edit.topOrder(home), name: 'Navigation', x: 0, y: Math.max(0, middle - high / 2 - 12), width: edit.nodes[home].width, height: high + 24, fills: [], clip: false })).id;
  reparent(edit, parts, holder);
  edit.patch(holder, { layout: { direction: 'row', gap: 16, padding: [12, MARGIN, 12, MARGIN], justify: 'between', align: 'center', wrap: false }, sizeY: 'hug' });
  if (cta) {
    const end = wrap(edit, [cta.id, icon], 'frame')!;
    edit.patch(end, { name: 'Actions', layout: { direction: 'row', gap: 16, padding: [0, 0, 0, 0], justify: 'end', align: 'center', wrap: false }, sizeX: 'hug', sizeY: 'hug', clip: false });
    arrangeFrame(edit, end);
  }
  arrangeFrame(edit, holder);
}

/** Groups that have to be laid out again become frames, which can have a size of their own. */
function openGroups(edit: Edit, id: string, screen: number): void {
  for (const n of edit.children(id)) {
    let at = n.id;
    if (n.type === 'group' && n.visible && !staysWhole(edit, n, screen)) {
      const kids = edit.children(n.id).map((k) => k.id);
      unwrap(edit, [n.id]);
      const frame = wrap(edit, kids, 'frame');
      if (!frame) continue;
      edit.patch(frame, { name: n.name, fills: [], clip: false, opacity: n.opacity, effects: n.effects });
      at = frame;
    }
    if (edit.nodes[at].type === 'frame' && !staysWhole(edit, edit.nodes[at], screen)) openGroups(edit, at, screen);
  }
}

/** Puts a phone version of a screen next to everything on its page. Returns the new frame, and how many text styles that added. */
export function duplicateAsMobile(edit: Edit, id: string, width = MOBILE_WIDTH): { id: string; styles: number } | null {
  const n = edit.nodes[id];
  if (n?.type !== 'frame' || isInsideInstance(edit.nodes, id)) return null;
  const around = unionRects(childrenOf(edit.nodes, n.parentId).map((k) => shownBounds(edit.nodes, k.id)))!;
  const [made] = pasteNodes(edit, copyNodes(edit.nodes, edit.images, [id]), n.parentId, { x: 0, y: 0 });
  // A copy of a component is a design of its own.
  edit.patch(made, { name: `${n.name} / Mobile`, component: undefined, variant: undefined, instanceOf: undefined, print: undefined, grid: n.grid && { columns: 4, gutter: 16, margin: MARGIN }, minWidth: undefined, maxWidth: undefined, sizeY: n.layout ? 'hug' : undefined });
  openGroups(edit, made, width);
  foldNav(edit, made, width);
  const texts = looseTexts(edit, made, width);
  const plan: Plan = { was: new Map(texts.map((k) => [k.id, k.textStyle!.fontSize])), screen: width };
  const styles = shrinkType(edit, texts);
  reflow(edit, made, width, plan, true);
  edit.patch(made, { x: Math.round(around.x + around.width + 80), y: Math.round(n.y) });
  return { id: made, styles };
}
