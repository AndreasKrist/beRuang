import { moveBy, pivotOf, rotateBy, toVector } from './commands.ts';
import { isInsideInstance } from './components.ts';
import { hasChildren, topLevel, worldBounds, worldRotation, type Edit } from './document.ts';
import { normalizeAngle, unionRects } from './geometry.ts';
import { ordersBetween } from './order.ts';
import type { DesignNode, HConstraint, Paint, VConstraint } from './types.ts';

export type FlipAxis = 'x' | 'y';

const swap = <T extends string>(value: T, a: T, b: T): T => (value === a ? b : value === b ? a : value);

const mirrorPaint = (p: Paint, axis: FlipAxis): Paint => {
  if (p.type === 'linear') return { ...p, angle: (((axis === 'x' ? -p.angle : 180 - p.angle) % 360) + 360) % 360 };
  if (p.type === 'image') return axis === 'x' ? { ...p, flipX: !p.flipX, panX: -p.panX || 0 } : { ...p, flipY: !p.flipY, panY: -p.panY || 0 };
  return p;
};

/**
 * Mirrors what is inside a layer's box. The geometry itself changes rather than a "flipped"
 * switch, so every other tool keeps working on plain positions. Text moves but stays readable.
 */
function mirrorInside(edit: Edit, id: string, axis: FlipAxis): void {
  let n = edit.nodes[id];
  if (n.instanceOf) return; // Its component decides what's inside.
  if (n.type === 'polygon' && axis === 'y') { toVector(edit, id); n = edit.nodes[id]; }
  const [a, b, c, d] = n.radius;
  const change: Partial<DesignNode> = {
    fills: n.fills.some((p) => p.type !== 'solid') ? n.fills.map((p) => mirrorPaint(p, axis)) : n.fills,
    strokes: n.strokes.some((p) => p.type !== 'solid') ? n.strokes.map((p) => mirrorPaint(p, axis)) : n.strokes,
  };
  if (a !== b || b !== c || c !== d) change.radius = axis === 'x' ? [b, a, d, c] : [d, c, b, a];
  if (n.type === 'line' && axis === 'x' && !!n.arrowStart !== !!n.arrowEnd) { change.arrowStart = n.arrowEnd; change.arrowEnd = n.arrowStart; }
  if (n.vector) {
    const v = n.vector;
    const sx = axis === 'x' ? -1 : 1;
    const sy = axis === 'y' ? -1 : 1;
    const turn = (p?: { x: number; y: number }) => p && { x: p.x * sx || 0, y: p.y * sy || 0 };
    change.vector = {
      ...v, paths: v.paths.map((path) => ({
        closed: path.closed,
        points: path.points.map((p) => ({ x: axis === 'x' ? v.width - p.x : p.x, y: axis === 'y' ? v.height - p.y : p.y, ...(p.in ? { in: turn(p.in) } : {}), ...(p.out ? { out: turn(p.out) } : {}) })),
      })),
    };
  }
  if (n.layout) {
    const [t, r, bottom, l] = n.layout.padding;
    const along = (n.layout.direction === 'row') === (axis === 'x');
    const turnAround = (v: 'start' | 'center' | 'end') => swap(v, 'start', 'end');
    change.layout = {
      ...n.layout, padding: axis === 'x' ? [t, l, bottom, r] : [bottom, r, t, l],
      ...(along ? (n.layout.justify === 'between' ? {} : { justify: turnAround(n.layout.justify) }) : { align: turnAround(n.layout.align) }),
    };
    if (along) {
      const kids = edit.children(id);
      const orders = ordersBetween(null, null, kids.length);
      [...kids].reverse().forEach((k, i) => edit.patch(k.id, { order: orders[i] }));
    }
  }
  if (n.skewX) change.skewX = -n.skewX;
  if (n.skewY) change.skewY = -n.skewY;
  if (n.pivot) change.pivot = axis === 'x' ? { ...n.pivot, x: 1 - n.pivot.x } : { ...n.pivot, y: 1 - n.pivot.y };
  if (n.warp) {
    const { cols, rows, points } = n.warp;
    change.warp = { cols, rows, points: points.map((_, i) => {
      const [c, r] = [i % cols, Math.floor(i / cols)];
      const from = points[(axis === 'y' ? rows - 1 - r : r) * cols + (axis === 'x' ? cols - 1 - c : c)];
      return { x: axis === 'x' ? 1 - from.x : from.x, y: axis === 'y' ? 1 - from.y : from.y };
    }) };
  }
  edit.patch(id, change);
  if (!hasChildren(n)) return;
  for (const k of edit.children(id)) {
    edit.patch(k.id, {
      ...(axis === 'x' ? { x: n.width - k.x - k.width } : { y: n.height - k.y - k.height }),
      rotation: normalizeAngle(-k.rotation),
      constraints: axis === 'x'
        ? { ...k.constraints, h: swap<HConstraint>(k.constraints.h, 'left', 'right') } : { ...k.constraints, v: swap<VConstraint>(k.constraints.v, 'top', 'bottom') },
    });
    mirrorInside(edit, k.id, axis);
  }
}

const boundsOf = (edit: Edit, ids: string[]) => unionRects(ids.map((id) => worldBounds(edit.nodes, id)));

/** Mirrors layers left to right (`x`) or top to bottom (`y`), around the middle of the selection. */
export function flip(edit: Edit, ids: string[], axis: FlipAxis): void {
  const items = topLevel(edit.nodes, ids).filter((id) => !isInsideInstance(edit.nodes, id));
  const all = boundsOf(edit, items);
  if (!all) return;
  for (const id of items) {
    const before = worldBounds(edit.nodes, id);
    const world = worldRotation(edit.nodes, id);
    // Turning the mirrored way around: the parent's own turn counts too.
    edit.patch(id, { rotation: normalizeAngle(edit.nodes[id].rotation - 2 * world) });
    mirrorInside(edit, id, axis);
    const after = worldBounds(edit.nodes, id);
    const goal = axis === 'x' ? all.x + all.width - (before.x - all.x) - before.width : all.y + all.height - (before.y - all.y) - before.height;
    moveBy(edit, [id], axis === 'x' ? { x: goal - after.x, y: before.y - after.y } : { x: before.x - after.x, y: goal - after.y });
  }
}

/** A quarter turn clockwise, around the middle of the selection. */
export function quarterTurn(edit: Edit, ids: string[]): void {
  const items = topLevel(edit.nodes, ids);
  if (items.length === 1 && edit.nodes[items[0]].pivot) { rotateBy(edit, items, 90, pivotOf(edit.nodes, items[0])); return; }
  const all = boundsOf(edit, items);
  if (all) rotateBy(edit, ids, 90, { x: all.x + all.width / 2, y: all.y + all.height / 2 });
}
