import { childrenOf, createNode, hasChildren, worldMatrix, type Nodes } from './document.ts';
import { localMatrix, multiply, transformRect, unionRects, type Matrix } from './geometry.ts';
import type { DesignDocument, DesignNode, Rect, Repeat } from './types.ts';

/* A layer drawn several times, in a row or around a circle. Only the one layer exists until it is flattened. */

export const MOST_COPIES = 200;
export const repeats = (n: DesignNode): boolean => !!n.repeat && n.repeat.count > 1;

export const newRepeat = (kind: Repeat['kind'], n: Pick<DesignNode, 'width' | 'height'>): Repeat => (kind === 'linear'
  ? { kind, count: 4, spacing: Math.round(n.width + 16), angle: 0 }
  : { kind, count: 8, spacing: Math.round(Math.max(n.width, n.height) * 1.5), angle: 360 });

/** Where each copy goes, in the parent's space. The first one is the layer itself. */
export function repeatSpots(n: DesignNode): Pick<DesignNode, 'x' | 'y' | 'rotation'>[] {
  const r = n.repeat;
  const count = Math.max(1, Math.min(MOST_COPIES, Math.round(r?.count ?? 1)));
  if (!r || count < 2) return [{ x: n.x, y: n.y, rotation: n.rotation }];
  const rad = Math.PI / 180;
  if (r.kind === 'linear') {
    const [dx, dy] = [Math.cos(r.angle * rad) * r.spacing, Math.sin(r.angle * rad) * r.spacing];
    return Array.from({ length: count }, (_, i) => ({ x: n.x + dx * i, y: n.y + dy * i, rotation: n.rotation }));
  }
  // The layer sits at the top of the circle. A full turn leaves the last spot to the first copy.
  const full = Math.abs(r.angle) >= 360;
  const step = r.angle / (full ? count : count - 1);
  return Array.from({ length: count }, (_, i) => {
    const a = step * i;
    const dx = Math.sin(a * rad) * r.spacing;
    const dy = r.spacing - Math.cos(a * rad) * r.spacing;
    return { x: n.x + dx, y: n.y + dy, rotation: n.rotation + (r.upright ? 0 : a) };
  });
}

const made = new WeakMap<DesignNode, DesignNode[]>();
/** The layer once for every copy. Kept, so what is known about a layer stays known. */
export function repeatNodes(n: DesignNode): DesignNode[] {
  let out = made.get(n);
  if (!out) {
    const one = { ...n, repeat: undefined };
    out = repeatSpots(n).map((spot) => ({ ...one, ...spot }));
    made.set(n, out);
  }
  return out;
}

/** The box around a layer on the page with every copy of it, and of what is in it as far as that isn't cut off. */
export function shownBounds(nodes: Nodes, id: string): Rect {
  const boxes: Rect[] = [];
  const visit = (n: DesignNode, parent: Matrix, root: boolean) => {
    for (const form of repeats(n) ? repeatNodes(n) : [n]) {
      const m = multiply(parent, localMatrix(form));
      if (root || repeats(n)) boxes.push(transformRect(m, { x: 0, y: 0, width: n.width, height: n.height }));
      if (hasChildren(n) && !(n.type === 'frame' && n.clip)) for (const k of childrenOf(nodes, n.id)) if (k.visible) visit(k, m, false);
    }
  };
  visit(nodes[id], worldMatrix(nodes, nodes[id].parentId), true);
  return unionRects(boxes)!;
}

/** The same design with every copy as a layer of its own, for files that don't know repeating. */
export function expandRepeats(doc: DesignDocument): DesignDocument {
  if (!Object.values(doc.nodes).some(repeats)) return doc;
  const nodes: DesignDocument['nodes'] = {};
  const copy = (n: DesignNode, id: string, parentId: string, tag: string) => {
    if (!repeats(n)) {
      nodes[id] = { ...n, id, parentId };
      for (const k of childrenOf(doc.nodes, n.id)) copy(k, k.id + tag, id, tag);
      return;
    }
    const { x, y, width, height, order, name, constraints, visible, mask, maskMode, maskInvert, maskOff, clipBelow, absolute, sizeX, sizeY } = n;
    nodes[id] = { ...createNode('group', { parentId, order }), id, x, y, width, height, name, constraints, visible, mask, maskMode, maskInvert, maskOff, clipBelow, absolute, ...(sizeX === 'fill' ? { sizeX } : {}), ...(sizeY === 'fill' ? { sizeY } : {}) };
    repeatNodes(n).forEach((k, i) => {
      const mark = `${tag}~${i}`;
      const kid: DesignNode = { ...k, x: k.x - x, y: k.y - y, order: `${String(i).padStart(4, '0')}V`, constraints: { h: 'left', v: 'top' }, mask: undefined, clipBelow: undefined, absolute: undefined, sizeX: undefined, sizeY: undefined };
      nodes[n.id + mark] = { ...kid, id: n.id + mark, parentId: id };
      for (const c of childrenOf(doc.nodes, n.id)) copy(c, c.id + mark, n.id + mark, mark);
    });
  };
  for (const page of Object.keys(doc.pages)) for (const n of childrenOf(doc.nodes, page)) copy(n, n.id, page, '');
  return { ...doc, nodes };
}
