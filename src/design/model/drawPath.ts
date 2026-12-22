import { createNode, type Edit } from './document.ts';
import type { DesignNode } from './types.ts';
import { fromPathText, shapeFrom } from './vector.ts';

/** A drawing from path data, at its own size times `scale`, with the corner of its grid at x, y. */
export function drawPath(edit: Edit, d: string, parentId: string, x: number, y: number, scale: number, look: Partial<DesignNode>, evenOdd = false): string {
  const { shape: vector, box: b } = shapeFrom(fromPathText(d), evenOdd);
  return edit.insert(createNode('vector', {
    parentId, order: edit.topOrder(parentId), x: x + b.x * scale, y: y + b.y * scale, width: b.width * scale, height: b.height * scale,
    vector, strokeAlign: 'center', ...look,
  })).id;
}
