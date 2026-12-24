import { repeats, repeatSpots } from './repeat.ts';
import {
  ancestorsOf, BASE_NAMES, childrenOf, createNode, Edit, hasChildren, newId, pageOf, placeLocalBox, topLevel, worldBounds, worldMatrix, worldRotation,
  type Nodes,
} from './document.ts';
import { applyTo, applyVector, containsRect, invert, localMatrix, multiply, normalizeAngle, round, transformRect, unionRects } from './geometry.ts';
import { canAcceptChildren, claimSlot, componentAbove, detach, instanceRoot, instanceSlotAbove, isInsideInstance, isInstanceSlot, linkCopies, makeComponent } from './components.ts';
import { DEFAULT_LAYOUT, inFlow, keepTextSize, scaleAlong, stretch } from './layout.ts';
import { orderBetween, ordersBetween } from './order.ts';
import { moveRuns } from './richText.ts';
import { clipBase } from './runs.ts';
import { warpPaths } from './warp.ts';
import { outlineOf, shapeFrom, transformPaths } from './vector.ts';
import type { AutoLayout, DesignDocument, DesignImage, DesignNode, Effect, Point, Rect, TextRun, VectorNetwork, VectorPath } from './types.ts';
import { bendNetwork, bothNetworks, hasFill, linesApart, localNetwork, mapOwnFills, ownFills, shapeOfNetwork, transformNetwork } from './network.ts';

/* Every function here takes an Edit and changes it. Ids are trusted to exist on the same page. */

/** Moves by a distance on the page, whatever the parent's rotation. */
export function moveBy(edit: Edit, ids: string[], delta: Point): void {
  for (const id of topLevel(edit.nodes, ids)) {
    const n = edit.nodes[id];
    const d = applyVector(invert(worldMatrix(edit.nodes, n.parentId)), delta);
    edit.patch(id, { x: round(n.x + d.x, 4), y: round(n.y + d.y, 4) });
  }
}

/** Moves layers into another frame, group or page without them jumping on screen. `before` is the sibling to land under. */
export function reparent(edit: Edit, ids: string[], parentId: string, before: string | null = null): void {
  const moving = topLevel(edit.nodes, ids)
    // What's in an instance is decided by its component, unless inside a replaceable slot.
    .filter((id) => id !== parentId && !ancestorsOf(edit.nodes, parentId).includes(id) && !isInsideInstance(edit.nodes, id));
  if (!moving.length || !canAcceptChildren(edit.nodes, parentId)) return;
  const set = new Set(moving);
  // Leaving a fresh slot marks it customized so main-component sync doesn't resurrect moved children.
  for (const id of moving) {
    const oldSlot = instanceSlotAbove(edit.nodes, id);
    if (oldSlot && oldSlot !== parentId && !edit.nodes[oldSlot]?.slotOverridden) {
      claimSlot(edit, oldSlot, false);
    }
  }
  // Dropping into a fresh instance slot replaces its default placeholder content.
  if (isInstanceSlot(edit.nodes, parentId) && !edit.nodes[parentId].slotOverridden) {
    const replacing = moving.some((id) => edit.nodes[id].parentId !== parentId);
    claimSlot(edit, parentId, replacing, set);
  } else {
    const destSlot = instanceSlotAbove(edit.nodes, parentId);
    if (destSlot && !edit.nodes[destSlot]?.slotOverridden) claimSlot(edit, destSlot, false);
  }
  const siblings = edit.children(parentId).filter((n) => !set.has(n.id));
  const found = before === null ? -1 : siblings.findIndex((n) => n.id === before);
  const at = found < 0 ? siblings.length : found;
  const orders = ordersBetween(siblings[at - 1]?.order ?? null, siblings[at]?.order ?? null, moving.length);
  const toParent = invert(worldMatrix(edit.nodes, parentId));
  const parentRotation = worldRotation(edit.nodes, parentId);
  moving.forEach((id, i) => {
    const n = edit.nodes[id];
    if (n.parentId === parentId) {
      edit.patch(id, { order: orders[i] });
      return;
    }
    const center = applyTo(multiply(toParent, worldMatrix(edit.nodes, id)), { x: n.width / 2, y: n.height / 2 });
    edit.patch(id, {
      parentId, order: orders[i],
      x: round(center.x - n.width / 2, 4), y: round(center.y - n.height / 2, 4),
      rotation: normalizeAngle(worldRotation(edit.nodes, id) - parentRotation),
    });
  });
}

/**
 * Moves layers into a frame somewhere else, also on another page. They keep the place they had in their old frame when
 * that is in the new one as well; otherwise they come to lie in the middle of it.
 */
export function moveInto(edit: Edit, ids: string[], parentId: string): string[] {
  const moving = topLevel(edit.nodes, ids).filter((id) => id !== parentId && !ancestorsOf(edit.nodes, parentId).includes(id) && !isInsideInstance(edit.nodes, id));
  if (!moving.length || !canAcceptChildren(edit.nodes, parentId)) return [];
  const homes = new Set(moving.map((id) => edit.nodes[id].parentId));
  const old = new Map(moving.map((id) => [id, edit.nodes[id]]));
  reparent(edit, moving, parentId);
  const to = edit.nodes[parentId];
  if (!to) return moving;
  const boxes = [...old.values()];
  const box = unionRects(boxes.map((n) => transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height })))!;
  const fits = homes.size === 1 && !!edit.nodes[[...homes][0]] && box.x + box.width > 0 && box.y + box.height > 0 && box.x < to.width && box.y < to.height;
  if (fits) for (const n of boxes) edit.patch(n.id, { x: n.x, y: n.y, rotation: n.rotation });
  else {
    const now = unionRects(moving.map((id) => { const n = edit.nodes[id]; return transformRect(localMatrix(n), { x: 0, y: 0, width: n.width, height: n.height }); }))!;
    const inside = now.x >= 0 && now.y >= 0 && now.x + now.width <= to.width && now.y + now.height <= to.height;
    const by = inside ? { x: 0, y: 0 } : { x: Math.round((to.width - now.width) / 2 - now.x), y: Math.round((to.height - now.height) / 2 - now.y) };
    for (const id of moving) edit.patch(id, { x: edit.nodes[id].x + by.x, y: edit.nodes[id].y + by.y });
  }
  return moving;
}

/** Resizes a node inside its own space. A size set by hand is fixed from then on. */
export function resizeLocal(edit: Edit, id: string, box: Rect): void {
  const n = edit.nodes[id];
  stretch(edit, id, box);
  keepTextSize(edit, n, box.width, box.height);
  if (n.sizeX && Math.abs(box.width - n.width) > 0.01) edit.patch(id, { sizeX: undefined });
  if (n.sizeY && Math.abs(box.height - n.height) > 0.01) edit.patch(id, { sizeY: undefined });
}

/** Sets width and/or height: the top-left corner stays put. */
export function setSize(edit: Edit, id: string, size: { width?: number; height?: number }): void {
  const n = edit.nodes[id];
  const line = n.type === 'line';
  if (n.lockRatio && !line && n.width && n.height && (size.width === undefined) !== (size.height === undefined)) {
    size = size.width !== undefined ? { width: size.width, height: (n.height * size.width) / n.width } : { width: (n.width * size.height!) / n.height, height: size.height };
  }
  resizeLocal(edit, id, {
    x: 0, y: 0, width: Math.max(1, size.width ?? n.width), height: line ? 0 : Math.max(1, size.height ?? n.height),
  });
}

/** Stretches several layers together from one page rectangle to another. */
export function resizeMany(edit: Edit, ids: string[], from: Rect, to: Rect): void {
  const sx = from.width ? to.width / from.width : 1;
  const sy = from.height ? to.height / from.height : 1;
  for (const id of topLevel(edit.nodes, ids)) {
    const n = edit.nodes[id];
    const center = applyTo(worldMatrix(edit.nodes, id), { x: n.width / 2, y: n.height / 2 });
    const target = { x: to.x + (center.x - from.x) * sx, y: to.y + (center.y - from.y) * sy };
    const [kx, ky] = scaleAlong(worldRotation(edit.nodes, id), sx, sy);
    const width = n.width * kx;
    const height = n.height * ky;
    resizeLocal(edit, id, { x: 0, y: 0, width, height });
    const local = applyTo(invert(worldMatrix(edit.nodes, n.parentId)), target);
    edit.patch(id, { x: round(local.x - width / 2, 4), y: round(local.y - height / 2, 4) });
  }
}

/** Proportionally scales layers and their subtrees — including font sizes, strokes, radii, layout spacing, and shadows. */
export function scaleSelection(edit: Edit, ids: string[], factor: number, anchor?: Point): void {
  const k = Math.max(0.05, Math.min(20, factor));
  if (Math.abs(k - 1) < 1e-4) return;
  const roots = topLevel(edit.nodes, ids);
  const bounds = unionRects(roots.map((id) => worldBounds(edit.nodes, id)));
  if (!bounds) return;
  const origin = anchor ?? { x: bounds.x, y: bounds.y };
  const s = (v: number) => round(v * k, 2);

  const scaleNode = (id: string, isRoot: boolean): void => {
    const n = edit.nodes[id];
    if (!n) return;
    const patch: Partial<DesignNode> = {
      width: Math.max(1, s(n.width)),
      height: n.type === 'line' ? 0 : Math.max(1, s(n.height)),
      // Without a stroke this is only the width the next one starts with.
      strokeWidth: n.strokeWidth > 0 && n.strokes.length ? Math.max(0.5, s(n.strokeWidth)) : n.strokeWidth,
      strokeDash: n.strokeDash > 0 ? s(n.strokeDash) : 0,
      radius: n.radius.map((r) => (r > 0 ? s(r) : 0)) as DesignNode['radius'],
    };
    if (!isRoot) {
      patch.x = s(n.x);
      patch.y = s(n.y);
    }
    if (n.minWidth !== undefined) patch.minWidth = Math.max(1, s(n.minWidth));
    if (n.maxWidth !== undefined) patch.maxWidth = Math.max(1, s(n.maxWidth));
    if (n.minHeight !== undefined) patch.minHeight = Math.max(1, s(n.minHeight));
    if (n.maxHeight !== undefined) patch.maxHeight = Math.max(1, s(n.maxHeight));
    if (n.layout) {
      patch.layout = {
        ...n.layout,
        gap: s(n.layout.gap),
        ...(n.layout.rowGap !== undefined ? { rowGap: s(n.layout.rowGap) } : {}),
        padding: n.layout.padding.map((p) => s(p)) as AutoLayout['padding'],
      };
    }
    if (n.print) patch.print = { ...n.print, ...(n.print.margin ? { margin: s(n.print.margin) } : {}), ...(n.print.safe ? { safe: s(n.print.safe) } : {}) };
    if (n.effects.length) {
      patch.effects = n.effects.map((e): Effect =>
        e.type === 'texture' ? { ...e, size: Math.max(1, s(e.size)) }
          : e.type === 'outer-glow' || e.type === 'inner-glow' ? { ...e, blur: s(e.blur), spread: s(e.spread) }
            : e.type === 'drop-shadow' || e.type === 'inner-shadow'
              ? { ...e, x: s(e.x), y: s(e.y), blur: s(e.blur) }
              : { ...e, blur: s(e.blur) },
      );
    }
    if (n.type === 'text' && n.textStyle) {
      patch.textStyle = {
        ...n.textStyle,
        fontSize: Math.max(1, s(n.textStyle.fontSize)),
        letterSpacing: s(n.textStyle.letterSpacing),
      };
      if (n.textStyleId) patch.textStyleId = undefined;
      if (n.runs?.length) {
        patch.runs = n.runs.map((run): TextRun => ({
          ...run,
          look: {
            ...run.look,
            ...(run.look.fontSize !== undefined ? { fontSize: Math.max(1, s(run.look.fontSize)) } : {}),
            ...(run.look.letterSpacing !== undefined ? { letterSpacing: s(run.look.letterSpacing) } : {}),
          },
        }));
      }
    }
    if (n.tokenRefs) patch.tokenRefs = undefined;
    edit.patch(id, patch);
    for (const child of edit.children(id)) scaleNode(child.id, false);
  };

  for (const id of roots) {
    const n = edit.nodes[id];
    const center = applyTo(worldMatrix(edit.nodes, id), { x: n.width / 2, y: n.height / 2 });
    const target = { x: origin.x + (center.x - origin.x) * k, y: origin.y + (center.y - origin.y) * k };
    scaleNode(id, true);
    const updated = edit.nodes[id];
    const local = applyTo(invert(worldMatrix(edit.nodes, updated.parentId)), target);
    edit.patch(id, { x: round(local.x - updated.width / 2, 4), y: round(local.y - updated.height / 2, 4) });
  }
}

export function addPageGuide(edit: Edit, pageId: string, axis: 'x' | 'y', at: number): string {
  const page = edit.pages[pageId];
  if (!page) return '';
  const id = newId();
  const guides = [...(page.guides ?? []), { id, axis, at: Math.round(at) }];
  edit.patchPage(pageId, { guides });
  return id;
}

export function movePageGuide(edit: Edit, pageId: string, guideId: string, at: number): void {
  const page = edit.pages[pageId];
  if (!page?.guides) return;
  edit.patchPage(pageId, { guides: page.guides.map((g) => (g.id === guideId ? { ...g, at: Math.round(at) } : g)) });
}

export function removePageGuide(edit: Edit, pageId: string, guideId: string): void {
  const page = edit.pages[pageId];
  if (!page?.guides) return;
  const next = page.guides.filter((g) => g.id !== guideId);
  edit.patchPage(pageId, { guides: next.length ? next : undefined });
}

/** Replaces a solid color hex across all layers in the document (returns count of modified layers). */
export function replaceColorAcrossDoc(edit: Edit, fromHex: string, toHex: string): number {
  const src = fromHex.trim().toLowerCase();
  const dst = toHex.trim().toUpperCase();
  if (!/^#[0-9a-f]{6}$/.test(src) || !/^#[0-9A-F]{6}$/.test(dst) || src === dst.toLowerCase()) return 0;
  let count = 0;
  for (const n of Object.values(edit.nodes)) {
    let changed = false;
    const swap = (paints: DesignNode['fills']) =>
      paints.map((p) => {
        if (p.type === 'solid' && !p.style && p.color.toLowerCase() === src) {
          changed = true;
          return { ...p, color: dst };
        }
        return p;
      });
    const fills = swap(n.fills);
    const strokes = swap(n.strokes);
    const own = ownFills(n).length ? mapOwnFills(n.vector!, (p) => swap([p])[0]) : undefined;
    let runs = n.runs;
    if (runs?.some((r) => r.look.color?.toLowerCase() === src)) {
      changed = true;
      runs = runs.map((r) => (r.look.color?.toLowerCase() === src ? { ...r, look: { ...r.look, color: dst } } : r));
    }
    if (changed) {
      edit.patch(n.id, { fills, strokes, ...(own ? { vector: own } : {}), ...(runs !== n.runs ? { runs } : {}) });
      count++;
    }
  }
  return count;
}

/** Replaces a font family across all text layers and named text styles in the document. */
export function replaceFontAcrossDoc(edit: Edit, fromFont: string, toFont: string): number {
  if (!fromFont || !toFont || fromFont === toFont) return 0;
  let count = 0;
  let stylesChanged = false;
  const texts = { ...edit.styles.texts };
  for (const [id, st] of Object.entries(texts)) {
    if (st.look.fontFamily === fromFont) {
      texts[id] = { ...st, look: { ...st.look, fontFamily: toFont } };
      stylesChanged = true;
    }
  }
  if (stylesChanged) edit.styles = { ...edit.styles, texts };
  for (const n of Object.values(edit.nodes)) {
    if (n.type !== 'text' || !n.textStyle) continue;
    let changed = false;
    const textStyle = n.textStyle.fontFamily === fromFont ? { ...n.textStyle, fontFamily: toFont } : n.textStyle;
    if (textStyle !== n.textStyle) changed = true;
    let runs = n.runs;
    if (runs?.some((r) => r.look.fontFamily === fromFont)) {
      changed = true;
      runs = runs.map((r) => (r.look.fontFamily === fromFont ? { ...r, look: { ...r.look, fontFamily: toFont } } : r));
    }
    if (changed) {
      edit.patch(n.id, { textStyle, ...(runs !== n.runs ? { runs } : {}) });
      count++;
    }
  }
  return count;
}

/** Turns layers around a point on the page. */
export function rotateBy(edit: Edit, ids: string[], degrees: number, pivot: Point): void {
  const r = (degrees * Math.PI) / 180;
  for (const id of topLevel(edit.nodes, ids)) {
    const n = edit.nodes[id];
    const c = applyTo(worldMatrix(edit.nodes, id), { x: n.width / 2, y: n.height / 2 });
    const dx = c.x - pivot.x;
    const dy = c.y - pivot.y;
    const turned = { x: pivot.x + dx * Math.cos(r) - dy * Math.sin(r), y: pivot.y + dx * Math.sin(r) + dy * Math.cos(r) };
    const local = applyTo(invert(worldMatrix(edit.nodes, n.parentId)), turned);
    edit.patch(id, {
      x: round(local.x - n.width / 2, 4), y: round(local.y - n.height / 2, 4), rotation: normalizeAngle(n.rotation + degrees),
    });
  }
}

/** Where on the page a layer turns around. */
export const pivotOf = (nodes: Nodes, id: string): Point => {
  const { width, height, pivot } = nodes[id];
  return applyTo(worldMatrix(nodes, id), { x: width * (pivot?.x ?? 0.5), y: height * (pivot?.y ?? 0.5) });
};

/** Gives a layer this rotation, around its own pivot. Several turn together around their middle, as if they were one. */
export function turnTo(edit: Edit, ids: string[], rotation: number): void {
  const items = topLevel(edit.nodes, ids);
  if (items.length > 1) {
    const now = edit.nodes[items[0]].rotation;
    const from = items.every((id) => edit.nodes[id].rotation === now) ? now : 0;
    const b = unionRects(items.map((id) => worldBounds(edit.nodes, id)))!;
    rotateBy(edit, items, normalizeAngle(rotation) - from, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
    return;
  }
  for (const id of ids) {
    const n = edit.nodes[id];
    if (n.pivot) rotateBy(edit, [id], normalizeAngle(rotation) - n.rotation, pivotOf(edit.nodes, id));
    else edit.patch(id, { rotation: normalizeAngle(rotation) });
  }
}

/** Layers inside an instance can't be removed (only hidden), except content inside a slot. */
export function removeAll(edit: Edit, ids: string[]): void {
  for (const id of topLevel(edit.nodes, ids)) {
    if (isInsideInstance(edit.nodes, id)) edit.patch(id, { visible: false });
    else {
      const slotId = instanceSlotAbove(edit.nodes, id);
      if (slotId && !edit.nodes[slotId]?.slotOverridden) claimSlot(edit, slotId, false);
      edit.remove(id);
    }
  }
}

/** Wraps layers in a group or frame, placed where the frontmost one was. Returns the new id. */
export function wrap(edit: Edit, ids: string[], type: 'group' | 'frame'): string | null {
  const items = topLevel(edit.nodes, ids).filter((id) => !isInsideInstance(edit.nodes, id));
  const bounds = unionRects(items.map((id) => worldBounds(edit.nodes, id)));
  if (!bounds) return null;
  const front = edit.nodes[items.at(-1)!];
  const { parentId } = front;
  const siblings = edit.children(parentId);
  const next = siblings[siblings.findIndex((s) => s.id === front.id) + 1];
  const center = applyTo(invert(worldMatrix(edit.nodes, parentId)), { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  const box = edit.insert(createNode(type, {
    parentId, order: orderBetween(front.order, next?.order ?? null),
    x: center.x - bounds.width / 2, y: center.y - bounds.height / 2, width: bounds.width, height: bounds.height,
    rotation: normalizeAngle(-worldRotation(edit.nodes, parentId)),
    fills: [],
  }));
  reparent(edit, items, box.id);
  return box.id;
}

/** Dissolves groups and frames; returns the freed children. */
export function unwrap(edit: Edit, ids: string[]): string[] {
  const freed: string[] = [];
  for (const id of topLevel(edit.nodes, ids)) {
    const box = edit.nodes[id];
    if (!hasChildren(box) || isInsideInstance(edit.nodes, id)) { freed.push(id); continue; }
    detach(edit, [id]);
    const kids = edit.children(id).map((k) => k.id);
    reparent(edit, kids, box.parentId, id);
    edit.remove(id);
    freed.push(...kids);
  }
  return freed;
}

export type Arrange = 'front' | 'forward' | 'backward' | 'back';

export function arrange(edit: Edit, ids: string[], how: Arrange): void {
  const byParent = new Map<string, string[]>();
  for (const id of topLevel(edit.nodes, ids)) {
    const p = edit.nodes[id].parentId;
    byParent.set(p, [...(byParent.get(p) ?? []), id]);
  }
  for (const [parent, moving] of byParent) {
    const set = new Set(moving);
    const all = edit.children(parent);
    const rest = all.filter((n) => !set.has(n.id));
    const restBelow = (id: string) => all.slice(0, all.findIndex((n) => n.id === id)).filter((n) => !set.has(n.id)).length;
    const at = {
      front: rest.length,
      forward: restBelow(moving.at(-1)!) + 1,
      backward: Math.max(0, restBelow(moving[0]) - 1),
      back: 0,
    }[how];
    reparent(edit, moving, parent, rest[at]?.id ?? null);
  }
}

export type AlignTo = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** One layer aligns to its frame, several align to each other. */
export function align(edit: Edit, ids: string[], to: AlignTo): void {
  const items = topLevel(edit.nodes, ids);
  const boxes = items.map((id) => worldBounds(edit.nodes, id));
  let t = unionRects(boxes);
  if (items.length === 1) {
    const parent = edit.nodes[edit.nodes[items[0]].parentId];
    if (!parent) return;
    t = worldBounds(edit.nodes, parent.id);
  }
  if (!t) return;
  const target = t;
  items.forEach((id, i) => {
    const b = boxes[i];
    moveBy(edit, [id], {
      left: { x: target.x - b.x, y: 0 },
      center: { x: target.x + target.width / 2 - b.x - b.width / 2, y: 0 },
      right: { x: target.x + target.width - b.x - b.width, y: 0 },
      top: { x: 0, y: target.y - b.y },
      middle: { x: 0, y: target.y + target.height / 2 - b.y - b.height / 2 },
      bottom: { x: 0, y: target.y + target.height - b.y - b.height },
    }[to]);
  });
}

/** Evens out the gaps. Without `gap`, the outer two layers stay where they are. */
export function distribute(edit: Edit, ids: string[], axis: 'x' | 'y', gap?: number): void {
  const size = axis === 'x' ? 'width' : 'height';
  const items = topLevel(edit.nodes, ids)
    .map((id) => ({ id, box: worldBounds(edit.nodes, id) }))
    .sort((a, b) => a.box[axis] - b.box[axis]);
  if (items.length < (gap === undefined ? 3 : 2)) return;
  const last = items.at(-1)!.box;
  const span = last[axis] + last[size] - items[0].box[axis];
  const step = gap ?? (span - items.reduce((sum, i) => sum + i.box[size], 0)) / (items.length - 1);
  let at = items[0].box[axis];
  for (const { id, box } of items) {
    moveBy(edit, [id], axis === 'x' ? { x: at - box.x, y: 0 } : { x: 0, y: at - box.y });
    at += box[size] + step;
  }
}

export interface Clip {
  roots: string[]; nodes: DesignNode[]; images: DesignImage[];
  /** Where each of the roots was in its own frame, to put it in the same place in another one. */
  places?: { parentId: string; x: number; y: number; rotation: number }[];
}

const withDescendants = (nodes: Nodes, id: string): DesignNode[] =>
  childrenOf(nodes, id).flatMap((c) => [c, ...withDescendants(nodes, c.id)]);

/** Roots are stored in page space, so they can be pasted under any parent. */
export function copyNodes(nodes: Nodes, images: Record<string, DesignImage>, ids: string[]): Clip {
  const roots = topLevel(nodes, ids);
  const list = roots.flatMap((id) => {
    const n = nodes[id];
    const c = applyTo(worldMatrix(nodes, id), { x: n.width / 2, y: n.height / 2 });
    const root = { ...n, x: c.x - n.width / 2, y: c.y - n.height / 2, rotation: normalizeAngle(worldRotation(nodes, id)) };
    return [root, ...withDescendants(nodes, id)];
  });
  const used = new Set(list.flatMap((n) => [...n.fills, ...n.strokes]).flatMap((p) => (p.type === 'image' || (p.type === 'pattern' && p.imageId) ? [p.imageId!] : [])));
  return {
    roots, nodes: list, images: Object.values(images).filter((i) => used.has(i.id)),
    places: roots.map((id) => { const { parentId, x, y, rotation } = nodes[id]; return { parentId, x, y, rotation }; }),
  };
}

/** Adds copies with fresh ids, on top of `parentId` (or right above `above`). `same-place` keeps where they were in their old frame. Returns the new roots. */
export function pasteNodes(edit: Edit, clip: Clip, parentId: string, offset: Point | 'same-place', above?: string): string[] {
  const ids = new Map(clip.nodes.map((n) => [n.id, newId()]));
  const roots = new Set(clip.roots);
  // Nothing can be added to a non-slot instance layer, so land next to the instance instead.
  if (!canAcceptChildren(edit.nodes, parentId)) {
    const instance = instanceRoot(edit.nodes, parentId);
    if (instance) parentId = edit.nodes[instance].parentId;
  }
  if (isInstanceSlot(edit.nodes, parentId) && !edit.nodes[parentId].slotOverridden) {
    claimSlot(edit, parentId, true);
  } else {
    const destSlot = instanceSlotAbove(edit.nodes, parentId);
    if (destSlot && !edit.nodes[destSlot]?.slotOverridden) claimSlot(edit, destSlot, false);
  }
  for (const image of clip.images) {
    if (!edit.images[image.id]) edit.images = { ...edit.images, [image.id]: image };
  }
  const siblings = edit.children(parentId);
  const at = above ? siblings.findIndex((s) => s.id === above) : siblings.length - 1;
  const orders = ordersBetween(siblings[at]?.order ?? null, siblings[at + 1]?.order ?? null, clip.roots.length);
  const toParent = invert(worldMatrix(edit.nodes, parentId));
  const rotation = worldRotation(edit.nodes, parentId);
  for (const n of clip.nodes) {
    const id = ids.get(n.id)!;
    const place = offset === 'same-place' && roots.has(n.id) ? clip.places?.[clip.roots.indexOf(n.id)] : undefined;
    if (place) edit.insert({ ...n, id, parentId, order: orders[clip.roots.indexOf(n.id)], x: place.x, y: place.y, rotation: place.rotation });
    else if (roots.has(n.id)) {
      const by = offset === 'same-place' ? { x: 0, y: 0 } : offset;
      const c = applyTo(toParent, { x: n.x + n.width / 2 + by.x, y: n.y + n.height / 2 + by.y });
      edit.insert({
        ...n, id, parentId, order: orders[clip.roots.indexOf(n.id)],
        x: round(c.x - n.width / 2, 4), y: round(c.y - n.height / 2, 4), rotation: normalizeAngle(n.rotation - rotation),
      });
    } else if (ids.has(n.parentId)) edit.insert({ ...n, id, parentId: ids.get(n.parentId)! });
  }
  linkCopies(edit, clip.nodes, ids);
  return clip.roots.map((id) => ids.get(id)!);
}

const BOOLEAN_NAMES: Record<BooleanOp, string> = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };
const GIVEN_NAMES = new Set([...Object.values(BASE_NAMES), ...Object.values(BOOLEAN_NAMES), 'Star', 'Arrow', 'Image', 'Pencil', 'Brush', 'Component', 'Mask', 'Person']);

/**
 * What a copy is called. A name we gave, or one that counts already, goes on counting: "Rectangle" gives "Rectangle 2",
 * and that one "Rectangle 3". A name somebody chose says that it is a copy: "Card copy", then "Card copy 2".
 */
export function copyName(name: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  const counted = /^(.+) (\d+)$/.exec(name);
  // The number of "iPhone 14" belongs to the name. One that counts comes after a name we gave, or one that is there without it.
  const base = counted && (names.has(counted[1]) || GIVEN_NAMES.has(counted[1]) || / copy$/.test(counted[1])) ? counted[1] : name;
  const counts = base !== name || GIVEN_NAMES.has(base) || / copy$/.test(base);
  if (!counts && !names.has(`${base} copy`)) return `${base} copy`;
  const from = counts ? base : `${base} copy`;
  let last = 1;
  for (const n of names) if (n.startsWith(`${from} `) && /^\d{1,6}$/.test(n.slice(from.length + 1))) last = Math.max(last, Number(n.slice(from.length + 1)));
  return `${from} ${last + 1}`;
}

/** A frame nobody named goes by the first words in it: "Sign in copy" says more than "Frame 7". */
function titleOf(nodes: Nodes, id: string): string | null {
  const n = nodes[id];
  if (n.type !== 'frame' || !/^Frame( \d+)?$/.test(n.name)) return null;
  const words = withDescendants(nodes, id).find((k) => k.type === 'text' && k.visible && k.text?.trim());
  return words?.text!.trim().split('\n')[0].slice(0, 40).trim() || null;
}

/** Puts a copy right above each original, with a number after its name. */
export function duplicate(edit: Edit, ids: string[], offset: Point): string[] {
  const { nodes, images } = edit.base;
  const roots = topLevel(nodes, ids);
  const names = new Set(roots.length ? edit.descendants(pageOf(nodes, roots[0])).map((n) => n.name) : []);
  return roots.flatMap((id) => {
    const [made] = pasteNodes(edit, copyNodes(nodes, images, [id]), nodes[id].parentId, offset, id);
    // A text without a name of its own goes by its words.
    if (nodes[id].type === 'text' && nodes[id].name === BASE_NAMES.text) return [made];
    const name = copyName(titleOf(nodes, id) ?? nodes[id].name, names);
    names.add(name);
    edit.patch(made, { name });
    return [made];
  });
}

export function addPage(edit: Edit, name: string): string {
  const last = Object.values(edit.pages).map((p) => p.order).sort().at(-1) ?? null;
  const id = newId();
  edit.pages = { ...edit.pages, [id]: { id, name, order: orderBetween(last, null), background: '#E7E5E1' } };
  return id;
}

/** The last page can't be removed. */
export function removePage(edit: Edit, id: string): void {
  if (Object.keys(edit.pages).length < 2) return;
  for (const n of edit.children(id)) edit.remove(n.id);
  const { [id]: _gone, ...rest } = edit.pages;
  edit.pages = rest;
}

/** Reads direction, spacing and order from where the children already are. */
function guessLayout(edit: Edit, id: string): AutoLayout {
  const n = edit.nodes[id];
  const kids = edit.children(id);
  if (!kids.length) return DEFAULT_LAYOUT;
  const spread = (key: 'x' | 'y', size: 'width' | 'height') => {
    const sorted = [...kids].sort((a, b) => a[key] - b[key]);
    const gaps = sorted.slice(1).map((k, i) => k[key] - sorted[i][key] - sorted[i][size]);
    return { sorted, gap: gaps.length ? gaps.reduce((s, g) => s + g, 0) / gaps.length : 0 };
  };
  const row = spread('x', 'width');
  const column = spread('y', 'height');
  const down = column.gap > row.gap;
  const { sorted, gap } = down ? column : row;
  const orders = ordersBetween(null, null, kids.length);
  sorted.forEach((k, i) => edit.patch(k.id, { order: orders[i] }));
  const left = Math.min(...kids.map((k) => k.x));
  const top = Math.min(...kids.map((k) => k.y));
  const right = n.width - Math.max(...kids.map((k) => k.x + k.width));
  const bottom = n.height - Math.max(...kids.map((k) => k.y + k.height));
  const centered = down
    ? kids.every((k) => Math.abs(k.x + k.width / 2 - left - (n.width - right - left) / 2) < 1)
    : kids.every((k) => Math.abs(k.y + k.height / 2 - top - (n.height - bottom - top) / 2) < 1);
  const whole = (v: number) => Math.max(0, Math.round(v));
  return {
    direction: down ? 'column' : 'row', gap: kids.length > 1 ? whole(gap) : DEFAULT_LAYOUT.gap,
    padding: [whole(top), whole(Math.min(right, left)), whole(Math.min(bottom, top)), whole(left)],
    justify: 'start', align: centered && kids.length > 1 ? 'center' : 'start', wrap: false,
  };
}

/** What makes a frame look like the shape that was drawn as its background. */
const boxLook = ({ fills, strokes, strokeWidth, strokeSides, strokeAlign, strokeDash, radius, effects, tokenRefs }: DesignNode): Partial<DesignNode> =>
  ({ fills, strokes, strokeWidth, strokeSides, strokeAlign, strokeDash, radius, effects, ...(tokenRefs ? { tokenRefs } : {}) });

/** The shape at the back, when everything else that is selected lies on it: a button or card drawn from loose parts. */
function backingOf(edit: Edit, items: string[]): string | null {
  if (items.length < 2) return null;
  const n = edit.nodes[items[0]];
  if (n.type !== 'rectangle' || n.rotation || n.warp || n.mask || n.repeat || n.opacity < 1 || n.blendMode !== 'normal') return null;
  const box = worldBounds(edit.nodes, n.id);
  return items.slice(1).every((id) => edit.nodes[id].parentId === n.parentId && containsRect(box, worldBounds(edit.nodes, id))) ? n.id : null;
}

/** Puts layers in a frame of their own. A shape behind all of them becomes that frame; a lone text gets the room of a button. */
function boxAround(edit: Edit, items: string[]): string {
  const back = backingOf(edit, items);
  const id = wrap(edit, items, 'frame')!;
  if (back) {
    const n = edit.nodes[back];
    edit.patch(id, { ...boxLook(n), ...(n.name === BASE_NAMES.rectangle ? {} : { name: n.name }) });
    edit.remove(back);
  } else if (items.length === 1 && edit.nodes[items[0]].type === 'text') {
    const [x, y] = [16, 10];
    const { x: left, y: top, width, height } = edit.nodes[id];
    edit.patch(id, { x: left - x, y: top - y, width: width + x * 2, height: height + y * 2 });
    const text = edit.nodes[items[0]];
    edit.patch(text.id, { x: text.x + x, y: text.y + y });
  }
  return id;
}

/** Turns frames into auto layouts. Anything else is wrapped in a new one first. */
export function addLayout(edit: Edit, ids: string[]): string[] {
  const items = topLevel(edit.nodes, ids).filter((id) => !instanceRoot(edit.nodes, id));
  if (!items.length) return ids;
  const wrapped = !items.every((id) => edit.nodes[id].type === 'frame');
  const boxes = wrapped ? [boxAround(edit, items)] : items;
  for (const id of boxes) {
    const layout = guessLayout(edit, id);
    // A big screen keeps its size; a box around a few layers hugs them.
    const hug = wrapped || !edit.pages[edit.nodes[id].parentId];
    edit.patch(id, { layout, sizeX: hug ? 'hug' : undefined, sizeY: hug ? 'hug' : undefined });
  }
  return boxes;
}

/** Layers stay exactly where auto layout put them. */
export function removeLayout(edit: Edit, ids: string[]): void {
  for (const id of ids) {
    if (!edit.nodes[id]?.layout) continue;
    edit.patch(id, { layout: undefined, sizeX: edit.nodes[id].sizeX === 'fill' ? 'fill' : undefined, sizeY: edit.nodes[id].sizeY === 'fill' ? 'fill' : undefined });
    for (const k of edit.children(id)) edit.touch(k.id);
  }
}

/** Where in an auto layout a layer dropped at `point` (in the frame's space) belongs: the sibling it goes before. */
export function dropBefore(nodes: Nodes, frameId: string, point: Point, moving: Set<string>): string | null {
  const l = nodes[frameId].layout!;
  const kids = childrenOf(nodes, frameId).filter((k) => !moving.has(k.id) && k.visible && !k.absolute);
  const hit = kids.find((k) => {
    if (l.mode === 'grid') {
      const rg = l.rowGap ?? l.gap;
      return point.y < k.y - rg / 2 || (point.y <= k.y + k.height + rg / 2 && point.x < k.x + k.width / 2);
    }
    if (l.direction === 'column') return point.y < k.y + k.height / 2;
    if (!l.wrap) return point.x < k.x + k.width / 2;
    return point.y < k.y - l.gap / 2 || (point.y <= k.y + k.height + l.gap / 2 && point.x < k.x + k.width / 2);
  });
  return hit?.id ?? null;
}

export const isInFlow = (nodes: Nodes, id: string): boolean => !!nodes[id] && inFlow({ nodes }, nodes[id]);

/** One component from the whole selection, or one for each when only frames are selected. Anything that isn't a frame yet gets one around it. */
export function createComponents(edit: Edit, ids: string[]): string[] {
  let items = topLevel(edit.nodes, ids);
  if (items.length > 1 && items.some((id) => edit.nodes[id].type !== 'frame') && items.every((id) => !instanceRoot(edit.nodes, id) && !componentAbove(edit.nodes, id))) {
    const back = backingOf(edit, items);
    const made = wrap(edit, items, 'frame')!;
    // The background of a card grows with it.
    if (back) edit.patch(back, { constraints: { h: 'left-right', v: 'top-bottom' } });
    edit.patch(made, { name: 'Component' });
    items = [made];
  }
  return items.map((id) => {
    if (instanceRoot(edit.nodes, id) || componentAbove(edit.nodes, id)) return id;
    const n = edit.nodes[id];
    const frame = n.type === 'frame' ? id : wrap(edit, [id], 'frame')!;
    if (frame !== id) edit.patch(frame, { name: n.name === 'Group' ? 'Component' : n.name });
    if (n.type === 'group') unwrap(edit, [id]);
    makeComponent(edit, frame);
    return frame;
  });
}

const BASIC = new Set<DesignNode['type']>(['rectangle', 'ellipse', 'polygon']);

/** Replaces the points of a shape, given in the layer's own space. The layer moves and grows to fit them. A basic shape becomes a drawn one. */
export function setPaths(edit: Edit, id: string, paths: VectorPath[], evenOdd?: boolean): void {
  if (BASIC.has(edit.nodes[id].type)) toVector(edit, id);
  const { shape, box } = shapeFrom(paths, evenOdd ?? edit.nodes[id].vector?.evenOdd);
  placeLocalBox(edit, id, box);
  edit.patch(id, { vector: shape, sizeX: undefined, sizeY: undefined });
}

/** The same for a shape as a network, where lines may branch and areas have colors of their own. */
export function setNetwork(edit: Edit, id: string, net: VectorNetwork, evenOdd?: boolean): void {
  if (BASIC.has(edit.nodes[id].type)) toVector(edit, id);
  const { shape, box } = shapeOfNetwork(net, evenOdd ?? edit.nodes[id].vector?.evenOdd);
  placeLocalBox(edit, id, box);
  edit.patch(id, { vector: shape, sizeX: undefined, sizeY: undefined });
}

/** Turns a basic shape into a drawn one, so its points can be edited. */
export function toVector(edit: Edit, id: string): boolean {
  const n = edit.nodes[id];
  const outline = n.type === 'frame' ? null : outlineOf(n);
  if (n.warp && bakeWarp(edit, id)) return true;
  if (!outline || isInsideInstance(edit.nodes, id)) return n.type === 'vector';
  if (n.type === 'vector') return true;
  // Keep the layer's box even where the outline doesn't reach it, like a triangle's.
  edit.patch(id, { type: 'vector', radius: [0, 0, 0, 0], sides: undefined, starRatio: undefined });
  setPaths(edit, id, outline.paths, outline.evenOdd);
  return true;
}

const drawn = new WeakMap<DesignNode, DesignNode>();
/**
 * A layer whose points can be edited, as a drawn shape. A rectangle, ellipse or polygon comes as the shape it turns
 * into with the first change to its points; until then the document keeps it as it is. Null for anything else.
 */
export function withPoints(doc: DesignDocument, id: string | null | undefined): DesignNode | null {
  const n = id ? doc.nodes[id] : undefined;
  if (!n || isInsideInstance(doc.nodes, n.id)) return null;
  if (!BASIC.has(n.type)) return n.vector?.paths.length ? n : null;
  let made = drawn.get(n);
  if (!made) {
    const edit = new Edit(doc);
    toVector(edit, n.id);
    drawn.set(n, made = edit.nodes[n.id]);
  }
  return made.vector ? made : null;
}

/** A straight line as a drawn one with two points. Arrowheads become part of it. */
export function lineToVector(edit: Edit, id: string): void {
  const n = edit.nodes[id];
  if (n?.type !== 'line' || isInsideInstance(edit.nodes, id)) return;
  const size = n.strokeWidth * 4;
  const head = (tip: number, dir: 1 | -1): VectorPath => ({ closed: false, points: [{ x: tip - dir * size, y: -size * 0.8 }, { x: tip, y: 0 }, { x: tip - dir * size, y: size * 0.8 }] });
  const paths: VectorPath[] = [{ closed: false, points: [{ x: 0, y: 0 }, { x: n.width, y: 0 }] }, ...(n.arrowStart ? [head(0, -1)] : []), ...(n.arrowEnd ? [head(n.width, 1)] : [])];
  edit.patch(id, { type: 'vector', arrowStart: undefined, arrowEnd: undefined, strokeAlign: 'center', strokeCap: n.strokeCap ?? 'butt', strokeJoin: n.strokeJoin ?? 'miter' });
  setPaths(edit, id, paths);
}

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';
/** Combines outlines given as page-space paths, back to front. */
export type CombineShapes = (shapes: { paths: VectorPath[]; evenOdd: boolean }[], op: BooleanOp) => { paths: VectorPath[]; evenOdd: boolean } | null;
/** Converts a layer's stroke into filled vector paths in the layer's local space. */
export type OutlineStroke = (n: DesignNode) => { paths: VectorPath[]; evenOdd: boolean } | null;

export const canCombine = (nodes: Nodes, ids: string[]): boolean => {
  const items = topLevel(nodes, ids);
  const isShape = (n: DesignNode) => ['rectangle', 'ellipse', 'polygon', 'vector'].includes(n.type) || (n.type === 'group' && Boolean(n.booleanOp));
  return items.length > 1 && items.every((id) => nodes[id] && isShape(nodes[id]) && !isInsideInstance(nodes, id));
};

function resolvedOutline(nodes: Nodes, id: string, combine: CombineShapes): { paths: VectorPath[]; evenOdd: boolean } | null {
  const n = nodes[id];
  if (!n) return null;
  if (n.type === 'group' && n.booleanOp) {
    const kids = childrenOf(nodes, id).filter((k) => k.visible);
    const shapes = kids
      .map((k) => resolvedOutline(nodes, k.id, combine))
      .filter((s): s is { paths: VectorPath[]; evenOdd: boolean } => Boolean(s?.paths.length));
    if (!shapes.length) return null;
    return shapes.length === 1 ? shapes[0] : combine(shapes, n.booleanOp);
  }
  const o = outlineOf(n);
  if (!o) return null;
  return { paths: transformPaths(o.paths, worldMatrix(nodes, id)), evenOdd: o.evenOdd };
}

const GIVEN_BOOLEAN = new RegExp(`^(${Object.values(BOOLEAN_NAMES).join('|')})( \\d+)?$`);

/** Combines the same shapes another way. The name follows, unless somebody gave the group a name of its own. */
export function setBooleanOp(edit: Edit, id: string, op: BooleanOp): void {
  const n = edit.nodes[id];
  if (!n?.booleanOp || n.booleanOp === op) return;
  const given = GIVEN_BOOLEAN.exec(n.name);
  edit.patch(id, { booleanOp: op, ...(given ? { name: BOOLEAN_NAMES[op] + (given[2] ?? '') } : {}) });
}

/** A drawn shape that encloses nothing and isn't filled. */
const isLine = (n: DesignNode): boolean => n.type === 'vector' && !hasFill(n) && !linesApart(localNetwork(n), true).rest.segments.length;

/** Creates a non-destructive boolean group keeping source shapes editable as children. */
export function createBooleanGroup(edit: Edit, ids: string[], op: BooleanOp): string | null {
  const items = topLevel(edit.nodes, ids);
  if (!canCombine(edit.nodes, ids)) return null;
  // The one at the back gives the looks, unless it is only a line: that has no fill to give.
  const back = edit.nodes[items.find((id) => !isLine(edit.nodes[id])) ?? items[0]];
  const groupId = wrap(edit, items, 'group');
  if (!groupId) return null;
  edit.patch(groupId, {
    name: BOOLEAN_NAMES[op],
    booleanOp: op,
    fills: back.fills.map((p) => ({ ...p, id: newId() })),
    strokes: back.strokes.map((p) => ({ ...p, id: newId() })),
    strokeWidth: back.strokeWidth,
    strokeAlign: back.strokeAlign,
    strokeDash: back.strokeDash,
    strokeCap: back.strokeCap,
    strokeJoin: back.strokeJoin,
    effects: back.effects.map((e) => ({ ...e, id: newId() })),
  });
  return groupId;
}

/** Flattens a non-destructive boolean group into one editable vector shape, removing its source children. */
export function flattenBoolean(edit: Edit, id: string, combine: CombineShapes): string | null {
  const n = edit.nodes[id];
  if (!n || n.type !== 'group' || !n.booleanOp || isInsideInstance(edit.nodes, id)) return null;
  const result = resolvedOutline(edit.nodes, id, combine);
  if (!result?.paths.length) return null;
  const { parentId, order, name, fills, strokes, strokeWidth, strokeAlign, strokeDash, strokeCap, strokeJoin, effects, opacity, blendMode, visible, locked } = n;
  const made = edit.insert(createNode('vector', {
    parentId, order, name, fills, strokes, strokeWidth, strokeAlign, strokeDash, strokeCap, strokeJoin, effects, opacity, blendMode, visible, locked,
    x: 0, y: 0, width: 1, height: 1, rotation: 0,
  }));
  setPaths(edit, made.id, transformPaths(result.paths, invert(worldMatrix(edit.nodes, parentId))), result.evenOdd);
  // Lines that enclose nothing are no part of the result, but they aren't lost either.
  for (const kid of edit.descendants(id)) if (kid.type === 'vector' && kid.visible) freeLines(edit, kid.id, false, parentId);
  edit.remove(id);
  return made.id;
}

/**
 * Takes the lines that enclose nothing out of a drawn shape, into a layer of their own with the same stroke. Returns
 * that layer: the shape itself when it is nothing but such lines, null when there are none. With `strict`, an open line
 * without a fill is one too; otherwise it counts as closed, because that is how it is combined with others.
 */
function freeLines(edit: Edit, id: string, strict: boolean, parentId = edit.nodes[id].parentId): string | null {
  const n = edit.nodes[id];
  const { lines, rest } = linesApart(localNetwork(n), strict && !hasFill(n));
  if (!lines.segments.length) return null;
  const moves = parentId !== n.parentId;
  if (!rest.segments.length && !moves) return id;
  const next = edit.children(parentId).find((k) => k.order > n.order && !moves);
  const { id: _i, vector: _v, source: _s, overrides: _o, mask: _m, clipBelow: _c, ...look } = n;
  const made = edit.insert(createNode('vector', { ...look, parentId, order: moves ? edit.topOrder(parentId) : orderBetween(n.order, next?.order ?? null), fills: [], x: 0, y: 0, width: 1, height: 1, rotation: 0, textStyle: undefined }));
  setNetwork(edit, made.id, transformNetwork(lines, multiply(invert(worldMatrix(edit.nodes, parentId)), worldMatrix(edit.nodes, id))));
  if (rest.segments.length && !moves) setNetwork(edit, id, rest);
  return made.id;
}

/** How the lines of a layer are drawn, to tell whether two layers can be one. */
const strokeLook = (n: DesignNode): string => JSON.stringify([
  n.strokes.filter((p) => p.visible && p.opacity > 0).map(({ id: _i, ...p }) => p), n.strokeWidth, n.strokeAlign, n.strokeDash, n.strokeCap ?? 'butt', n.strokeJoin ?? 'miter', n.arrowStart, n.arrowEnd,
  n.opacity, n.blendMode, n.effects.map(({ id: _i, ...e }) => e), n.parentId,
]);

/**
 * Flattens several shapes into one drawn shape. Open lines stay: in the same shape when they look the same and nothing
 * is filled, or else as layers of their own. Returns what is left.
 */
export function flattenShapes(edit: Edit, ids: string[], combine: CombineShapes): string[] {
  if (!canCombine(edit.nodes, ids)) return ids;
  const lines: string[] = [];
  const areas: string[] = [];
  for (const id of topLevel(edit.nodes, ids)) {
    const line = edit.nodes[id].type === 'vector' ? freeLines(edit, id, true) : null;
    if (line) lines.push(line);
    if (line !== id) areas.push(id);
  }
  if (areas.length > 1) {
    const made = combineShapes(edit, areas, 'union', combine);
    if (made) areas.splice(0, areas.length, made);
  } else if (areas.length) {
    const [id] = areas;
    if (edit.nodes[id].type === 'group') areas[0] = flattenBoolean(edit, id, combine) ?? id; else toVector(edit, id);
  }
  const [to] = areas.length === 1 ? areas : lines;
  const target = to ? edit.nodes[to] : undefined;
  if (!target?.vector || target.warp || hasFill(target)) return [...areas, ...lines];
  const look = strokeLook(target);
  const kept = lines.filter((id) => {
    if (id === to || edit.nodes[id].warp || strokeLook(edit.nodes[id]) !== look) return true;
    const place = multiply(invert(worldMatrix(edit.nodes, to)), worldMatrix(edit.nodes, id));
    setNetwork(edit, to, bothNetworks(localNetwork(edit.nodes[to]), transformNetwork(localNetwork(edit.nodes[id]), place)));
    edit.remove(id);
    return false;
  });
  return [...new Set([...areas, ...kept])];
}

/** Merges shapes into one drawn shape that looks like the one at the back. Returns its id. */
export function combineShapes(edit: Edit, ids: string[], op: BooleanOp, combine: CombineShapes): string | null {
  const items = topLevel(edit.nodes, ids);
  if (!canCombine(edit.nodes, ids)) return null;
  const shapes = items
    .map((id) => resolvedOutline(edit.nodes, id, combine))
    .filter((s): s is { paths: VectorPath[]; evenOdd: boolean } => Boolean(s?.paths.length));
  const result = shapes.length ? combine(shapes, op) : null;
  if (!result?.paths.length) return null;
  const back = edit.nodes[items[0]];
  const front = edit.nodes[items.at(-1)!];
  const { parentId } = back;
  const { radius: _r, sides: _s, starRatio: _q, vector: _v, id: _i, type: _t, source: _f, overrides: _o, ...look } = back;
  const order = front.parentId === parentId ? front.order : back.order;
  const made = edit.insert(createNode('vector', { ...look, parentId, order, name: BOOLEAN_NAMES[op], x: 0, y: 0, width: 1, height: 1, rotation: 0, textStyle: undefined }));
  setPaths(edit, made.id, transformPaths(result.paths, invert(worldMatrix(edit.nodes, parentId))), result.evenOdd);
  items.forEach((id) => edit.remove(id));
  return made.id;
}

const holdsContent = (n: DesignNode): boolean => n.type === 'text' || n.type === 'frame' || (n.type === 'group' && !n.booleanOp && !n.mask) || n.fills.some((p) => p.visible && p.type === 'image');

/**
 * The backmost layer becomes a mask for the others, in a group of their own. With pictures or text among
 * them, all the plain shapes mask together instead. A single layer is switched on or off.
 */
export function maskWith(edit: Edit, ids: string[]): string[] {
  const items = topLevel(edit.nodes, ids).filter((id) => !isInsideInstance(edit.nodes, id));
  if (!items.length) return ids;
  if (items.length === 1) {
    const on = !edit.nodes[items[0]].mask;
    edit.patch(items[0], { mask: on || undefined, ...(on ? { clipBelow: undefined } : { maskMode: undefined, maskInvert: undefined, maskOff: undefined }) });
    return items;
  }
  const shapes = items.filter((id) => !holdsContent(edit.nodes[id]));
  return maskGroup(edit, items, shapes.length > 1 && shapes.length < items.length ? shapes : [items[0]]);
}

/** Everything selected works together as one mask for the layers above it, without merging the shapes. */
export function maskTogether(edit: Edit, ids: string[]): string[] {
  const items = topLevel(edit.nodes, ids).filter((id) => !isInsideInstance(edit.nodes, id));
  if (!items.length) return ids;
  const shapes = items.filter((id) => !holdsContent(edit.nodes[id]));
  if (shapes.length && shapes.length < items.length) return maskGroup(edit, items, shapes);
  const mask = items.length > 1 ? wrap(edit, items, 'group')! : items[0];
  edit.patch(mask, { mask: true, clipBelow: undefined, ...(items.length > 1 ? { name: 'Mask' } : {}) });
  return [mask];
}

function maskGroup(edit: Edit, items: string[], shapes: string[]): string[] {
  const group = wrap(edit, items, 'group')!;
  const mask = shapes.length > 1 ? wrap(edit, shapes, 'group')! : shapes[0];
  const kids = edit.children(group);
  if (kids[0].id !== mask) edit.patch(mask, { order: orderBetween(null, kids[0].order) });
  edit.patch(mask, { mask: true, clipBelow: undefined, ...(shapes.length > 1 ? { name: 'Mask' } : {}) });
  edit.patch(group, { name: 'Mask' });
  return [group];
}

/** Whether these layers have something below them to be clipped to. */
export const canClipBelow = (nodes: Nodes, ids: string[]): boolean =>
  topLevel(nodes, ids).some((id) => !nodes[id].mask && !isInsideInstance(nodes, id) && !!clipBase(childrenOf(nodes, nodes[id].parentId), id));

/** Shows layers only where the layer below them is, or lets them free again. */
export function toggleClipBelow(edit: Edit, ids: string[]): void {
  const items = topLevel(edit.nodes, ids).filter((id) => canClipBelow(edit.nodes, [id]));
  const on = items.some((id) => !edit.nodes[id].clipBelow);
  for (const id of items) edit.patch(id, { clipBelow: on || undefined });
}

/** Bakes a bend into the points of a shape, so it can be edited as an ordinary drawing. */
export function bakeWarp(edit: Edit, id: string): boolean {
  const n = edit.nodes[id];
  const outline = n.warp && n.type !== 'frame' ? outlineOf(n) : null;
  if (!outline || isInsideInstance(edit.nodes, id)) return false;
  const paths = warpPaths(n, outline.paths);
  const net = n.vector?.network && bendNetwork(localNetwork(n), (list) => warpPaths(n, list));
  edit.patch(id, { type: 'vector', radius: [0, 0, 0, 0], sides: undefined, starRatio: undefined, arc: undefined, warp: undefined });
  if (net) setNetwork(edit, id, net, outline.evenOdd); else setPaths(edit, id, paths, outline.evenOdd);
  return true;
}

/** Changes the words of a text layer and keeps its looks on the right ones. */
export function setText(edit: Edit, id: string, text: string, caret?: number): void {
  const n = edit.nodes[id];
  edit.patch(id, { text, runs: moveRuns(n.text ?? '', text, n.runs, caret) });
}

/** Swaps a text layer for its outlines, one shape per color. Returns the new layer. */
export function replaceWithShapes(edit: Edit, id: string, shapes: { color?: string; paths: VectorPath[] }[]): string | null {
  const n = edit.nodes[id];
  if (!n || !shapes.length || isInsideInstance(edit.nodes, id)) return null;
  const siblings = edit.children(n.parentId);
  const orders = ordersBetween(n.order, siblings[siblings.findIndex((k) => k.id === id) + 1]?.order ?? null, shapes.length);
  const { text, textStyle: _s, textResize: _r, textStyleId: _i, runs: _u, id: _id, type: _t, ...look } = n;
  const made = shapes.map((shape, i) => {
    const v = edit.insert(createNode('vector', {
      ...look, order: orders[i], name: (n.name === 'Text' ? text?.trim().slice(0, 60) : n.name) || 'Text', strokeAlign: 'center',
      fills: shape.color ? [{ id: newId(), type: 'solid', color: shape.color, opacity: 1, visible: true }] : n.fills,
    }));
    setPaths(edit, v.id, shape.paths);
    return v.id;
  });
  edit.remove(id);
  return made.length > 1 ? wrap(edit, made, 'group') : made[0];
}

export const canOutlineStroke = (nodes: Nodes, ids: string[]): boolean =>
  topLevel(nodes, ids).some((id) => {
    const n = nodes[id];
    return !!n && !isInsideInstance(nodes, id)
      && ['rectangle', 'ellipse', 'polygon', 'line', 'vector'].includes(n.type)
      && n.strokeWidth > 0 && n.strokes.some((p) => p.visible && p.opacity > 0);
  });

/** Converts strokes of selected layers into filled vector paths (like Figma Outline Stroke). */
export function outlineStroke(edit: Edit, ids: string[], toStrokePaths: OutlineStroke): string[] {
  const out: string[] = [];
  for (const id of topLevel(edit.nodes, ids)) {
    const n = edit.nodes[id];
    if (!n || isInsideInstance(edit.nodes, id) || n.strokeWidth <= 0) continue;
    const strokes = n.strokes.filter((p) => p.visible && p.opacity > 0);
    if (!strokes.length) continue;
    const result = toStrokePaths(n);
    if (!result?.paths.length) continue;
    const hasFill = n.type !== 'line' && n.fills.some((p) => p.visible && p.opacity > 0);
    const strokeFills = strokes.map((p) => ({ ...p, id: newId() }));
    if (!hasFill) {
      edit.patch(id, {
        type: 'vector',
        fills: strokeFills,
        strokes: [],
        strokeWidth: 0,
        strokeDash: 0,
        arrowStart: undefined,
        arrowEnd: undefined,
        radius: [0, 0, 0, 0],
        sides: undefined,
        starRatio: undefined,
        arc: undefined,
      });
      setPaths(edit, id, result.paths, result.evenOdd);
      out.push(id);
    } else {
      const siblings = edit.children(n.parentId);
      const nextSibling = siblings[siblings.findIndex((k) => k.id === id) + 1];
      const order = orderBetween(n.order, nextSibling?.order ?? null);
      const made = edit.insert(createNode('vector', {
        parentId: n.parentId,
        order,
        name: `${n.name} (Stroke)`,
        x: n.x,
        y: n.y,
        width: Math.max(1, n.width),
        height: Math.max(1, n.height),
        rotation: n.rotation,
        opacity: n.opacity,
        blendMode: n.blendMode,
        fills: strokeFills,
        strokes: [],
        strokeWidth: 0,
        strokeDash: 0,
      }));
      setPaths(edit, made.id, result.paths, result.evenOdd);
      edit.patch(id, { strokes: [], strokeWidth: 0, strokeDash: 0 });
      out.push(made.id);
    }
  }
  return out.length ? out : ids;
}

/** Smart Tidy Up: aligns 2+ selected layers along their dominant axis with clean uniform spacing. */
export function tidyUpSelection(edit: Edit, ids: string[]): void {
  const items = topLevel(edit.nodes, ids).filter((id) => !inFlow(edit, edit.nodes[id]));
  if (items.length < 2) return;
  const boxes = items.map((id) => ({ id, b: worldBounds(edit.nodes, id) }));
  const total = unionRects(boxes.map((x) => x.b));
  if (!total) return;
  const horizontal = total.width >= total.height;
  boxes.sort((a, b) => (horizontal ? a.b.x - b.b.x : a.b.y - b.b.y));

  // Median positive gap between consecutive layers (fallback 16px when overlapping)
  const rawGaps: number[] = [];
  for (let i = 1; i < boxes.length; i++) {
    const prev = boxes[i - 1].b;
    const cur = boxes[i].b;
    const g = horizontal ? cur.x - (prev.x + prev.width) : cur.y - (prev.y + prev.height);
    if (g >= 0) rawGaps.push(g);
  }
  rawGaps.sort((a, b) => a - b);
  const gap = rawGaps.length ? Math.round(rawGaps[Math.floor(rawGaps.length / 2)]) : 16;

  // Align cross-axis centers to the average center of all selected items
  const avgCross = boxes.reduce((s, x) => s + (horizontal ? x.b.y + x.b.height / 2 : x.b.x + x.b.width / 2), 0) / boxes.length;
  let cursor = horizontal ? boxes[0].b.x : boxes[0].b.y;
  for (const { id, b } of boxes) {
    const dx = horizontal ? cursor - b.x : (avgCross - b.width / 2) - b.x;
    const dy = horizontal ? (avgCross - b.height / 2) - b.y : cursor - b.y;
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) moveBy(edit, [id], { x: round(dx, 2), y: round(dy, 2) });
    cursor += (horizontal ? b.width : b.height) + gap;
  }
}

/** Turns the copies into real layers in a group. */
export function flattenRepeat(edit: Edit, id: string): string | null {
  const n = edit.nodes[id];
  if (!n || !repeats(n) || isInsideInstance(edit.nodes, id)) return null;
  const spots = repeatSpots(n);
  edit.patch(id, { repeat: undefined });
  // `duplicate` looks at the document as it was before this change, so what it copies still repeats.
  const ids = [id];
  for (const spot of spots.slice(1)) {
    const [twin] = duplicate(edit, [id], { x: 0, y: 0 });
    edit.patch(twin, { ...spot, repeat: undefined, order: edit.topOrder(n.parentId) });
    ids.push(twin);
  }
  return wrap(edit, ids, 'group');
}
