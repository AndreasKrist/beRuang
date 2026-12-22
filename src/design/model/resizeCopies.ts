import { copyNodes, pasteNodes, scaleSelection } from './commands.ts';
import { hasChildren, worldBounds, type Edit } from './document.ts';
import { unionRects } from './geometry.ts';
import { inFlow, keepTextSize, stretch } from './layout.ts';
import type { DesignNode } from './types.ts';

export interface TargetSize { name: string; width: number; height: number }

/**
 * Fits one design into another shape. Everything gets as much bigger or smaller as the tighter side allows;
 * then the frame takes its new size. What touches both sides of the frame keeps doing so, like a background.
 * What was given a constraint follows it. The rest keeps its place in proportion, whole and undistorted.
 */
export function resizeFrame(edit: Edit, id: string, width: number, height: number): void {
  const before = edit.nodes[id];
  const factor = Math.min(width / before.width, height / before.height);
  scaleSelection(edit, [id], factor);
  const n = edit.nodes[id];
  const kids = hasChildren(n) && !n.layout ? edit.children(id).filter((k) => !inFlow(edit, k)) : [];
  const [w0, h0] = [n.width, n.height];
  const boxes = new Map(kids.map((k) => [k.id, k]));
  edit.patch(id, { width, height, ...(n.sizeX === 'hug' ? { sizeX: undefined } : {}), ...(n.sizeY === 'hug' ? { sizeY: undefined } : {}) });
  const near = 1.5;
  for (const k of boxes.values()) {
    const turned = !!k.rotation;
    const across = !turned && k.x <= near && k.x + k.width >= w0 - near;
    const down = !turned && k.y <= near && k.y + k.height >= h0 - near;
    const [x, w] = place(k, 'h', k.x, k.width, w0, width, across);
    const [y, h] = place(k, 'v', k.y, k.height, h0, height, down);
    if (Math.abs(w - k.width) > 0.01 || Math.abs(h - k.height) > 0.01) {
      stretch(edit, k.id, { x: 0, y: 0, width: w, height: h });
      keepTextSize(edit, k, w, h);
    }
    edit.patch(k.id, { x, y });
  }
}

function place(k: DesignNode, axis: 'h' | 'v', pos: number, size: number, from: number, to: number, spans: boolean): [number, number] {
  const c = k.constraints[axis];
  if (spans) return [pos, size + to - from];
  if (c === 'right' || c === 'bottom') return [pos + to - from, size];
  if (c === 'left-right' || c === 'top-bottom') return [pos, Math.max(1, size + to - from)];
  if (c === 'scale') return [(pos * to) / from, (size * to) / from];
  if (c === 'center') return [pos + (to - from) / 2, size];
  // How near it is to either side stays the same, compared to all the room there is.
  const free = from - size;
  const share = Math.abs(free) < 0.5 ? 0.5 : pos / free;
  return [share >= 0 && share <= 1 ? share * (to - size) : pos + (share > 1 ? to - from : 0), size];
}

/** Copies of a frame in other sizes, in a row to the right of everything that is there. */
export function resizeCopies(edit: Edit, id: string, sizes: TargetSize[]): string[] {
  const n = edit.nodes[id];
  if (n?.type !== 'frame') return [];
  const all = unionRects(edit.children(n.parentId).map((k) => worldBounds(edit.nodes, k.id)))!;
  let x = all.x + all.width + 80;
  const clip = copyNodes(edit.nodes, edit.images, [id]);
  return sizes.map((size) => {
    const [made] = pasteNodes(edit, clip, n.parentId, { x: 0, y: 0 });
    // A copy of a component is a design of its own.
    edit.patch(made, { name: `${n.name} – ${size.name}`, component: undefined, variant: undefined, print: undefined });
    resizeFrame(edit, made, size.width, size.height);
    edit.patch(made, { x: Math.round(x), y: Math.round(n.y) });
    x += size.width + 80;
    return made;
  });
}
