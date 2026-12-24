import type { Editor } from './editorStore';
import { ancestorsOf, childrenOf, worldBounds, worldMatrix } from './model/document';
import { applyTo, intersects, invert } from './model/geometry';
import { frameAt, holdsData } from './model/hit';
import { placeFor } from './model/place';
import type { Point, Rect } from './model/types';

export interface Spot { parentId: string; x: number; y: number; /** How wide something may be there. */ room: number; space: { width: number; height: number } }

export const viewOf = (editor: Editor): Rect => {
  const { camera: c, viewport: v } = editor.state;
  return { x: c.x, y: c.y, width: v.width / c.zoom, height: v.height / c.zoom };
};

/**
 * Where a new thing goes: the selected frame, or the one the selected layer is in. When nothing in a frame is selected,
 * the frame in the middle of the screen, or the page. It lands in the middle of the part of the frame that can be seen;
 * a selected frame that is off the screen is brought into view first.
 */
export function spotFor(editor: Editor): Spot {
  const { doc: { nodes }, pageId, selection } = editor.state;
  const chosen = placeFor(nodes, pageId, selection);
  if (nodes[chosen] && !intersects(worldBounds(nodes, chosen), viewOf(editor))) editor.bringIntoView(worldBounds(nodes, chosen));
  const view = viewOf(editor);
  const center: Point = { x: Math.round(view.x + view.width / 2), y: Math.round(view.y + view.height / 2) };
  // Without a frame to go by, something small is not a place to put things in. Neither is a chart.
  const roomy = (id: string): string => {
    const data = nodes[id] && [id, ...ancestorsOf(nodes, id)].filter((a) => nodes[a] && holdsData(nodes[a])).at(-1);
    let at = data ? nodes[data].parentId : id;
    while (nodes[at] && Math.min(nodes[at].width, nodes[at].height) < 100) at = nodes[at].parentId;
    return at;
  };
  const parentId = nodes[chosen] ? chosen : roomy(frameAt(nodes, pageId, center));
  const parent = nodes[parentId];
  const at = { ...center };
  if (parent) {
    const m = worldMatrix(nodes, parentId);
    const middle = applyTo(m, { x: parent.width / 2, y: parent.height / 2 });
    const seen = middle.x >= view.x && middle.y >= view.y && middle.x <= view.x + view.width && middle.y <= view.y + view.height;
    if (seen) { at.x = parent.width / 2; at.y = parent.height / 2; } else {
      const b = worldBounds(nodes, parentId);
      const [x1, x2] = [Math.max(b.x, view.x), Math.min(b.x + b.width, view.x + view.width)];
      const [y1, y2] = [Math.max(b.y, view.y), Math.min(b.y + b.height, view.y + view.height)];
      const local = applyTo(invert(m), { x: (x1 + x2) / 2, y: (y1 + y2) / 2 });
      at.x = Math.round(local.x);
      at.y = Math.round(local.y);
    }
  }
  // Next to frames, things shouldn't be bigger than those, however far the page is zoomed out.
  const frame = parent ?? childrenOf(nodes, pageId).filter((n) => n.type === 'frame' && n.visible && Math.min(n.width, n.height) >= 100 && intersects(worldBounds(nodes, n.id), view)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
  const space = parent ? { width: parent.width, height: parent.height } : { width: Math.min(view.width, frame?.width ?? Infinity), height: Math.min(view.height, frame?.height ?? Infinity) };
  const room = Math.round(Math.min(space.width, space.height));
  // Step aside when the same spot was just used.
  const middles = childrenOf(nodes, parentId).map((n) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2, big: parent && n.width >= parent.width }));
  const step = Math.max(8, Math.round(room * 0.04));
  while (middles.some((m) => !m.big && Math.abs(m.x - at.x) < 2 && Math.abs(m.y - at.y) < 2)) { at.x += step; at.y += step; }
  return { parentId, ...at, room, space };
}
