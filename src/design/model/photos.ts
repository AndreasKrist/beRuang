import { isInsideInstance } from './components.ts';
import { childrenOf, newId, type Edit, type Nodes } from './document.ts';
import { hitPath } from './hit.ts';
import type { DesignNode, ImagePaint, Point } from './types.ts';

/* Pictures as the content of a shape: dropped in, swapped, or still to come. */

export const imagePaint = (imageId: string): ImagePaint => ({ id: newId(), type: 'image', imageId, fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true });

export const hasPhoto = (n: DesignNode): boolean => n.fills.some((p) => p.type === 'image' && p.visible);

/** Waiting for a picture: a shape marked for one that has none yet. */
export const isWaiting = (n: DesignNode): boolean => !!n.placeholder && !hasPhoto(n);

export const canHoldPhoto = (n: DesignNode): boolean =>
  ['rectangle', 'ellipse', 'polygon', 'frame'].includes(n.type) || (n.type === 'vector' && !!n.vector?.paths.some((p) => p.closed)) || (n.type === 'group' && !!n.booleanOp);

/**
 * Puts a picture into a shape. One that has a picture already keeps its size, crop, filters and effects
 * and only changes the picture itself.
 */
export function fillWithImage(edit: Edit, id: string, imageId: string): boolean {
  const n = edit.nodes[id];
  if (!n || !canHoldPhoto(n)) return false;
  const at = n.fills.map((p) => p.type === 'image').lastIndexOf(true);
  const fills = at >= 0
    ? n.fills.map((p, i) => (i === at ? { ...(p as ImagePaint), imageId, visible: true } : p))
    : [imagePaint(imageId)];
  edit.patch(id, { fills });
  return true;
}

/** The shape a picture dropped here would go into, or null to place it as a layer of its own. */
export function photoTarget(nodes: Nodes, pageId: string, at: Point, skip?: Set<string>): string | null {
  const path = hitPath(nodes, pageId, at, 0, skip);
  const id = path?.at(-1);
  if (!id) return null;
  const n = nodes[id];
  // A whole screen or poster is a place to put pictures on, not a picture frame.
  if (!canHoldPhoto(n) || (n.type === 'frame' && childrenOf(nodes, id).length > 0 && !n.placeholder)) return null;
  return id;
}

/** Marks shapes as a place for a picture, or takes the mark away. */
export function togglePlaceholder(edit: Edit, ids: string[]): void {
  const items = ids.filter((id) => edit.nodes[id] && canHoldPhoto(edit.nodes[id]) && !isInsideInstance(edit.nodes, id));
  const on = items.some((id) => !edit.nodes[id].placeholder);
  for (const id of items) edit.patch(id, { placeholder: on || undefined });
}
