import { setNetwork } from './commands.ts';
import { usableShapes } from './cut.ts';
import { newId, worldBounds, worldMatrix, type Edit, type Nodes } from './document.ts';
import { applyTo, invert } from './geometry.ts';
import { faceAt, facePaths, facesOf, fillAt, fillFace, keepFills, localNetwork, planar, type Face } from './network.ts';
import type { DesignNode, Paint, Point, VectorNetwork, VectorPath } from './types.ts';
import { localPaths, outlineOf, transformPaths } from './vector.ts';

/*
 * The paint bucket: gives one closed area of a drawing a color of its own, also when lines only cross there
 * without sharing a point. A plain rectangle, oval or polygon is a single area.
 */

/** More lines than this are taken as they are: looking for every crossing would take too long. */
const MOST_LINES = 500;
const flats = new WeakMap<VectorNetwork, VectorNetwork>();
function flatNetwork(n: DesignNode): VectorNetwork {
  const net = localNetwork(n);
  let flat = flats.get(net);
  if (!flat) {
    flat = net.segments.length > MOST_LINES ? net : planar(net);
    if (flat !== net) flat = keepFills(flat, { ...n.vector!, paths: localPaths(n), network: net });
    flats.set(net, flat);
  }
  return flat;
}

export interface Area { id: string; /** Its edge, on the page. */ paths: VectorPath[]; face: Face | null }

/** The area under a point on the page, on the topmost shape that has one there. */
export function areaAt(nodes: Nodes, pageId: string, p: Point): Area | null {
  for (const n of usableShapes(nodes, pageId).reverse()) {
    if (n.type === 'line') continue;
    const b = worldBounds(nodes, n.id);
    if (p.x < b.x || p.y < b.y || p.x > b.x + b.width || p.y > b.y + b.height) continue;
    const m = worldMatrix(nodes, n.id);
    const at = applyTo(invert(m), p);
    if (n.type === 'vector') {
      const net = flatNetwork(n);
      const face = faceAt(net, at);
      if (face) return { id: n.id, face, paths: transformPaths(facePaths(net, face), m) };
      continue;
    }
    const o = outlineOf(n)!;
    if (fillAt(o, at) === 'layer') return { id: n.id, face: null, paths: transformPaths(o.paths, m) };
  }
  return null;
}

/** Pours a color into the area under a point, or with `null` lets everything out. Returns the layer. */
export function pourAt(edit: Edit, pageId: string, p: Point, color: string | null): string | null {
  const area = areaAt(edit.nodes, pageId, p);
  if (!area) return null;
  const n = edit.nodes[area.id];
  const fills: Paint[] = color ? [{ id: newId(), type: 'solid', color, opacity: 1, visible: true }] : [];
  if (!area.face) { edit.patch(n.id, { fills }); return n.id; }
  const net = flatNetwork(n);
  // The whole drawing is this one area: then it is simply the fill of the layer.
  if (facesOf(net).length === 1) { setNetwork(edit, n.id, fillFace(net, area.face.key, null)); edit.patch(n.id, { fills }); return n.id; }
  setNetwork(edit, n.id, fillFace(net, area.face.key, fills));
  return n.id;
}
