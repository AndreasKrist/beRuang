import { brushStrokeToVector } from './brush.ts';
import { outlineStroke, setNetwork, setPaths, type CombineShapes, type OutlineStroke } from './commands.ts';
import { isInsideInstance } from './components.ts';
import { ancestorsOf, childrenOf, hasChildren, worldBounds, worldMatrix, type Edit, type Nodes } from './document.ts';
import { applyTo, containsRect, intersects, invert } from './geometry.ts';
import { inPolygon } from './hit.ts';
import { cutNetwork, hasFill, localNetwork } from './network.ts';
import type { DesignNode, Point, Rect } from './types.ts';
import { outlineOf, transformPaths } from './vector.ts';

const ERASABLE = ['rectangle', 'ellipse', 'polygon', 'line', 'vector'];

function leaves(nodes: Nodes, parentId: string): DesignNode[] {
  return childrenOf(nodes, parentId).filter((n) => n.visible && !n.locked).flatMap((n) => (hasChildren(n) ? leaves(nodes, n.id) : [n]));
}

/** Rubs out everything under a drawn line. With layers selected, only those. Returns the layers that are left. */
export function eraseAlong(edit: Edit, pageId: string, selection: string[], trail: Point[], width: number, combine: CombineShapes, toStroke: OutlineStroke): string[] {
  const rub = brushStrokeToVector(trail, width, 0.8);
  const xs = trail.map((p) => p.x);
  const ys = trail.map((p) => p.y);
  const area: Rect = { x: Math.min(...xs) - width, y: Math.min(...ys) - width, width: Math.max(...xs) - Math.min(...xs) + width * 2, height: Math.max(...ys) - Math.min(...ys) + width * 2 };
  const chosen = new Set(selection);
  const targets = leaves(edit.nodes, pageId).filter((n) => ERASABLE.includes(n.type) && !n.warp && !isInsideInstance(edit.nodes, n.id)
    && (!chosen.size || chosen.has(n.id) || ancestorsOf(edit.nodes, n.id).some((a) => chosen.has(a))) && intersects(area, worldBounds(edit.nodes, n.id)));
  const left: string[] = [];
  for (const { id } of targets) {
    const n = edit.nodes[id];
    const cut = { paths: transformPaths([rub], invert(worldMatrix(edit.nodes, id))), evenOdd: false };
    const filled = n.type !== 'line' && hasFill(n);
    const before = filled ? outlineOf(n) : toStroke(n);
    // A line that the eraser never touched stays a line.
    if (!before?.paths.length || !combine([before, cut], 'intersect')?.paths.length) continue;
    if (!filled) outlineStroke(edit, [id], toStroke);
    const now = edit.nodes[id];
    const here = { paths: transformPaths([rub], invert(worldMatrix(edit.nodes, id))), evenOdd: false };
    if (now.vector?.network) {
      const net = cutNetwork(localNetwork(now), !!now.vector.evenOdd, here, 'outside', combine);
      if (net) { setNetwork(edit, id, net); left.push(id); } else edit.remove(id);
      continue;
    }
    const rest = combine([outlineOf(now)!, here], 'subtract');
    if (!rest?.paths.length) { edit.remove(id); continue; }
    if (now.type !== 'vector') edit.patch(id, { type: 'vector', radius: [0, 0, 0, 0], sides: undefined, starRatio: undefined, arc: undefined, strokeSides: undefined });
    setPaths(edit, id, rest.paths, rest.evenOdd);
    left.push(id);
  }
  return left;
}

const cross = (a: Point, b: Point, c: Point): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const meet = (a: Point, b: Point, c: Point, d: Point): boolean => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;

/** Whether a loop drawn by hand touches the box of a layer, turned or not. */
export function loopTouches(nodes: Nodes, id: string, loop: Point[]): boolean {
  const n = nodes[id];
  const m = worldMatrix(nodes, id);
  const box = [{ x: 0, y: 0 }, { x: n.width, y: 0 }, { x: n.width, y: n.height }, { x: 0, y: n.height }].map((p) => applyTo(m, p));
  return box.some((p) => inPolygon(loop, p)) || inPolygon(box, loop[0])
    || loop.some((p, i) => box.some((b, k) => meet(p, loop[(i + 1) % loop.length], b, box[(k + 1) % 4])));
}

/** Layers a loop picks, by the same rules as a selection box: whole screens only when they are inside completely. */
export function lassoPick(nodes: Nodes, pageId: string, loop: Point[]): string[] {
  if (loop.length < 3) return [];
  const xs = loop.map((p) => p.x);
  const ys = loop.map((p) => p.y);
  const area = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  const usable = (n: DesignNode) => n.visible && !n.locked;
  return childrenOf(nodes, pageId).filter(usable).flatMap((n) => {
    const b = worldBounds(nodes, n.id);
    if (!intersects(area, b)) return [];
    const inside = containsRect(area, b) && [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].every(([x, y]) => inPolygon(loop, { x, y }));
    if (n.type !== 'frame' || inside) return loopTouches(nodes, n.id, loop) ? [n.id] : [];
    return childrenOf(nodes, n.id).filter((k) => usable(k) && loopTouches(nodes, k.id, loop)).map((k) => k.id);
  });
}
