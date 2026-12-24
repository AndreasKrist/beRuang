import { ancestorsOf, childrenOf, hasChildren, worldBounds, type Nodes } from './document.ts';
import { applyTo, containsRect, intersects, invert, localMatrix, polygonPoints } from './geometry.ts';
import { clipBase, isPlainList, masksOver } from './runs.ts';
import { repeatNodes, repeats } from './repeat.ts';
import { touchesVector } from './vector.ts';
import { widest } from './widths.ts';
import { unwarpPoint } from './warp.ts';
import type { DesignNode, Point, Rect } from './types.ts';

export function inPolygon(points: Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** `p` is in the node's own space. `slop` is how far off a thin line may be clicked. */
function touches(n: DesignNode, p: Point, slop: number): boolean {
  const within = (o: number) => p.x >= -o && p.y >= -o && p.x <= n.width + o && p.y <= n.height + o;
  const stroked = n.strokes.some((s) => s.visible);
  if (n.type === 'line') return within(Math.max(slop, n.strokeWidth / 2));
  if (n.type === 'text' || n.type === 'frame' || n.type === 'group') return within(0);
  if (n.type === 'vector') return within(Math.max(slop, n.strokeWidth * widest(n))) && touchesVector(n, p, stroked ? Math.max(slop, (n.strokeWidth * widest(n)) / 2) : 0, n.fills.some((f) => f.visible));
  const reach = stroked && n.strokeAlign !== 'inside' ? n.strokeWidth : 0;
  if (!within(reach + slop)) return false;
  // An outline without a fill is only solid along its edge.
  const hollow = !n.fills.some((f) => f.visible);
  const rim = Math.max(slop, n.strokeWidth);
  if (n.type === 'ellipse') {
    const rx = n.width / 2;
    const ry = n.height / 2;
    const at = (o: number) => ((p.x - rx) / Math.max(0.1, rx + o)) ** 2 + ((p.y - ry) / Math.max(0.1, ry + o)) ** 2;
    return at(reach) <= 1 && (!hollow || at(-rim) >= 1);
  }
  if (n.type === 'polygon') return inPolygon(polygonPoints(n.width, n.height, n.sides ?? 3, n.starRatio), p);
  return within(reach) && (!hollow || !within(-rim));
}

/** Whether the fill of a layer reaches this spot in its own space. */
export const covers = (n: DesignNode, p: Point): boolean => touches(n.fills.some((f) => f.visible) ? n : { ...n, fills: [{ id: '', type: 'solid', color: '#000000', opacity: 1, visible: true }] }, p, 0);

/** Whether masks let something show at `p`, in their parent's space. */
function maskShows(nodes: Nodes, masks: DesignNode[], p: Point): boolean {
  const covers = (n: DesignNode, at: Point): boolean => {
    const local = unwarpPoint(n, applyTo(invert(localMatrix(n)), at));
    return n.type === 'group' && !n.booleanOp ? childrenOf(nodes, n.id).some((k) => k.visible && covers(k, local)) : touches(n, local, 0);
  };
  const [first] = masks;
  // How light a picture is there can't be told from here, so its whole box counts.
  if (first.maskMode === 'luminance') return first.maskInvert ? true : masks.some((m) => covers(m, p));
  return masks.some((m) => covers(m, p)) !== !!first.maskInvert;
}

/** The layers under a point from the outermost to the one actually hit, or null over empty canvas. */
export function hitPath(nodes: Nodes, pageId: string, point: Point, slop = 0, skip?: Set<string>): string[] | null {
  const visit = (parentId: string, p: Point): string[] | null => {
    const kids = childrenOf(nodes, parentId);
    const plain = isPlainList(kids);
    for (let i = kids.length - 1; i >= 0; i--) {
      const n = kids[i];
      if (!n.visible || n.locked || skip?.has(n.id) || (n.mask && n.maskOff)) continue;
      // Nothing can be clicked where a mask or the layer it is clipped to hides it.
      if (!plain && !n.mask) {
        const masks = masksOver(kids, n.id);
        if (masks.length && !maskShows(nodes, masks, p)) continue;
        const base = n.clipBelow ? clipBase(kids, n.id) : null;
        if (base && !maskShows(nodes, [{ ...base, maskInvert: undefined, maskMode: undefined }], p)) continue;
      }
      for (const form of repeats(n) ? [...repeatNodes(n)].reverse() : [n]) {
        const local = unwarpPoint(form, applyTo(invert(localMatrix(form)), p));
        const own = n.type !== 'group' && touches(n, local, slop);
        if (hasChildren(n) && (own || !n.clip)) {
          const deeper = visit(n.id, local);
          if (deeper) return [n.id, ...deeper];
        }
        if (own) return [n.id];
      }
    }
    return null;
  };
  return visit(pageId, point);
}

/**
 * Which layer a click means. Layers directly inside a top-level frame are picked straight away;
 * anything deeper needs a double-click, or a neighbour that is already selected.
 */
export function pickFrom(nodes: Nodes, path: string[], selection: string[], deep = false): string {
  if (deep) return path[path.length - 1];
  const first = path.length > 1 && nodes[path[0]].type === 'frame' ? 1 : 0;
  for (let i = path.length - 1; i > first; i--) {
    if (selection.some((id) => id === path[i] || nodes[id]?.parentId === nodes[path[i]].parentId)) return path[i];
  }
  return path[first];
}

/** Frames whose layers are drawn from data, like a chart. What is put in one is gone when it is drawn again. */
export const holdsData = (n: DesignNode): boolean => !!(n.chart || n.qr || n.table);

/** The innermost frame (including component slots) under a point, where a new or dropped layer should go. */
export function frameAt(nodes: Nodes, pageId: string, point: Point, skip?: Set<string>): string {
  const visit = (parentId: string, p: Point, inInstance: boolean): string | null => {
    const kids = childrenOf(nodes, parentId);
    for (let i = kids.length - 1; i >= 0; i--) {
      const n = kids[i];
      if (!hasChildren(n) || !n.visible || n.locked || holdsData(n) || skip?.has(n.id)) continue;
      const local = applyTo(invert(localMatrix(n)), p);
      const inside = local.x >= 0 && local.y >= 0 && local.x <= n.width && local.y <= n.height;
      if (!inside) continue;
      const isSlot = Boolean(n.slot);
      const nextInInstance = n.instanceOf ? true : isSlot ? false : inInstance;
      const deeper = visit(n.id, local, nextInInstance);
      if (deeper) return deeper;
      if (!n.instanceOf && n.type === 'frame' && (!inInstance || isSlot)) return n.id;
    }
    return null;
  };
  return visit(pageId, point, false) ?? pageId;
}

/** The frame or page a layer lives in, looking through groups. */
export const homeOf = (nodes: Nodes, id: string): string =>
  ancestorsOf(nodes, id).find((a) => nodes[a]?.type !== 'group') ?? '';

/** Layers touched by a selection box. Top-level frames must be covered completely, or their content is picked instead. */
export function marqueePick(nodes: Nodes, pageId: string, rect: Rect): string[] {
  const usable = (n: DesignNode) => n.visible && !n.locked;
  return childrenOf(nodes, pageId).filter(usable).flatMap((n) => {
    const bounds = worldBounds(nodes, n.id);
    if (n.type !== 'frame' || containsRect(rect, bounds)) return intersects(rect, bounds) ? [n.id] : [];
    if (!intersects(rect, bounds)) return [];
    return childrenOf(nodes, n.id).filter((k) => usable(k) && intersects(rect, worldBounds(nodes, k.id))).map((k) => k.id);
  });
}
