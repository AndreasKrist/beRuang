import { canAcceptChildren } from './components.ts';
import { ancestorsOf, childrenOf, pageOf, worldBounds, worldMatrix, type Nodes } from './document.ts';
import { applyTo, containsRect, invert } from './geometry.ts';
import { frameAt, holdsData } from './hit.ts';
import type { DesignNode, Point } from './types.ts';

/* Which frame something new, pasted or moved belongs in. */

/** A small frame with nothing but shapes, like an icon that was just added: not a place to put things in. */
function isDrawing(nodes: Nodes, n: DesignNode): boolean {
  if (n.icon) return true;
  if (Math.min(n.width, n.height) >= 100 || n.layout || n.component || n.fills.some((p) => p.visible)) return false;
  const shapesOnly = (id: string): boolean => childrenOf(nodes, id).every((k) => k.type !== 'text' && k.type !== 'frame' && (k.type !== 'group' || shapesOnly(k.id)));
  return childrenOf(nodes, n.id).length > 0 && shapesOnly(n.id);
}

/** Whether a frame takes new layers. One that is drawn from data, or that follows a component, doesn't. */
export const isPlace = (nodes: Nodes, id: string): boolean => {
  const n = nodes[id];
  return n?.type === 'frame' && !n.locked && !isDrawing(nodes, n) && canAcceptChildren(nodes, id) && ![id, ...ancestorsOf(nodes, id)].some((a) => nodes[a] && holdsData(nodes[a]));
};

/** The selected frame, or else the frame the selected layer is in. The page when there is neither. */
export function placeFor(nodes: Nodes, pageId: string, ids: string[]): string {
  const [first] = ids;
  if (!nodes[first]) return pageId;
  const chain = ids.length === 1 ? [first, ...ancestorsOf(nodes, first)] : ancestorsOf(nodes, first);
  return chain.find((id) => !nodes[id] || isPlace(nodes, id)) ?? pageId;
}

/**
 * Where something drawn at this point goes. A selected frame gets it, also over what lies in it. Next to a selected
 * layer it is the innermost frame under the pointer, unless that one only happens to lie over the frame of the layer.
 */
export function drawParent(nodes: Nodes, pageId: string, ids: string[], point: Point): string {
  const under = frameAt(nodes, pageId, point);
  const home = placeFor(nodes, pageId, ids);
  const box = nodes[home];
  if (!box) return under;
  const at = applyTo(invert(worldMatrix(nodes, home)), point);
  if (at.x < 0 || at.y < 0 || at.x > box.width || at.y > box.height) return under;
  if (ids.length === 1 && ids[0] === home) return home;
  return ancestorsOf(nodes, under).includes(home) ? under : home;
}

/** Every frame these layers can be moved into: not where they are already, nor themselves or what is in them. */
export function framesFor(nodes: Nodes, ids: string[]): DesignNode[] {
  const homes = new Set(ids.map((id) => nodes[id]?.parentId));
  const moving = new Set(ids);
  return Object.values(nodes).filter((n) => isPlace(nodes, n.id) && !moving.has(n.id) && !(homes.size === 1 && homes.has(n.id)) && !ancestorsOf(nodes, n.id).some((a) => moving.has(a)));
}

/** "Page 1 / Home / Card", without the layer itself. */
export const pathOf = (nodes: Nodes, id: string, nameOf: (id: string) => string): string => ancestorsOf(nodes, id).reverse().map(nameOf).join(' / ');

/** Loose layers that lie on top of this one, like the words on a card that isn't a frame. */
export function restingOn(nodes: Nodes, id: string): string[] {
  const n = nodes[id];
  if (!n || !['rectangle', 'ellipse', 'polygon', 'vector'].includes(n.type)) return [];
  const box = worldBounds(nodes, id);
  const all = childrenOf(nodes, n.parentId);
  return all.slice(all.findIndex((k) => k.id === id) + 1).filter((k) => k.visible && !k.locked && containsRect(box, worldBounds(nodes, k.id))).map((k) => k.id);
}

export const samePage = (nodes: Nodes, a: string, b: string): boolean => (nodes[a] ? pageOf(nodes, a) : a) === (nodes[b] ? pageOf(nodes, b) : b);
