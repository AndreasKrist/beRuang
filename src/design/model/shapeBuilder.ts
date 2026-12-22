import { canCombine, combineShapes, type CombineShapes } from './commands.ts';
import { childrenOf, newId, worldBounds, worldMatrix, type Edit } from './document.ts';
import { buildPathPolyline } from './textPath.ts';
import type { DesignNode, Point } from './types.ts';
import { outlineOf, transformPaths } from './vector.ts';

/*
 * Interactive Shape Builder (3.15): click or drag across overlapping shapes to merge (Union)
 * or Alt+click/drag to subtract (Difference) regions directly on the canvas.
 */

function pointInPolygon(pt: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const cross = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-9) + xi;
    if (cross) inside = !inside;
  }
  return inside;
}

/** True when page-space point `pt` lies inside a shape layer's filled outline. */
export function pointInShapeNode(nodes: Record<string, DesignNode>, id: string, pt: Point): boolean {
  const n = nodes[id];
  if (!n || !n.visible || n.locked) return false;
  if (!['rectangle', 'ellipse', 'polygon', 'vector'].includes(n.type)) return false;
  const b = worldBounds(nodes, id);
  if (pt.x < b.x - 1 || pt.y < b.y - 1 || pt.x > b.x + b.width + 1 || pt.y > b.y + b.height + 1) return false;
  const outline = outlineOf(n);
  if (!outline?.paths.length) return false;
  const worldPaths = transformPaths(outline.paths, worldMatrix(nodes, id));
  let hits = 0;
  for (const path of worldPaths) {
    const poly = buildPathPolyline(path, 12);
    if (poly.pts.length >= 3 && pointInPolygon(pt, poly.pts)) hits++;
  }
  return outline.evenOdd ? hits % 2 === 1 : hits > 0;
}

/** Finds all shape layers on the page (preferring selected shapes) touched by any point in `trail`. */
export function shapesHitByTrail(
  nodes: Record<string, DesignNode>,
  pageId: string,
  selection: string[],
  trail: Point[],
): string[] {
  const pool: string[] = [];
  if (selection.length >= 2) {
    for (const id of selection) {
      if (nodes[id] && ['rectangle', 'ellipse', 'polygon', 'vector'].includes(nodes[id].type)) pool.push(id);
    }
  }
  if (pool.length < 2) {
    const walk = (parentId: string) => {
      for (const child of childrenOf(nodes, parentId)) {
        if (!child.visible || child.locked) continue;
        if (['rectangle', 'ellipse', 'polygon', 'vector'].includes(child.type)) pool.push(child.id);
        if (child.type === 'frame' || child.type === 'group') walk(child.id);
      }
    };
    walk(pageId);
  }
  const hit = new Set<string>();
  for (const pt of trail) {
    for (const id of pool) {
      if (!hit.has(id) && pointInShapeNode(nodes, id, pt)) hit.add(id);
    }
  }
  return [...hit];
}

/**
 * Applies a Shape Builder action at a click/drag trail:
 * - `merge`: unions all touched shapes (at least 2) into a single editable vector.
 * - `subtract`: subtracts top-most hit shape(s) from the base hit shape (or removes the clicked shape
 *   from the other selected shapes when clicking a non-overlapping part).
 */
export function shapeBuilderApply(
  e: Edit,
  pageId: string,
  selection: string[],
  trail: Point[],
  mode: 'merge' | 'subtract',
  combine: CombineShapes,
): string | null {
  const touched = shapesHitByTrail(e.nodes, pageId, selection, trail);
  if (mode === 'merge') {
    if (touched.length < 2 || !canCombine(e.nodes, touched)) return null;
    const picture = touched.map((id) => e.nodes[id]).filter((n) => n.fills.some((p) => p.type === 'image' && p.visible)).at(-1);
    const made = combineShapes(e, touched, 'union', combine);
    // The merged shape looks like the one at the back. A photo further up would be lost, so it becomes the fill.
    if (made && picture && !e.nodes[made].fills.some((p) => p.type === 'image' && p.visible)) e.patch(made, { fills: picture.fills.map((p) => ({ ...p, id: newId() })) });
    return made;
  }
  // Subtract mode (Alt+Click / Alt+Drag)
  if (touched.length >= 2 && canCombine(e.nodes, touched)) {
    return combineShapes(e, touched, 'subtract', combine);
  }
  if (touched.length === 1 && selection.length >= 2) {
    const cutId = touched[0];
    const baseIds = selection.filter((id) => id !== cutId && !!e.nodes[id]);
    const ordered = [...baseIds, cutId];
    if (ordered.length >= 2 && canCombine(e.nodes, ordered)) {
      return combineShapes(e, ordered, 'subtract', combine);
    }
  }
  return null;
}
