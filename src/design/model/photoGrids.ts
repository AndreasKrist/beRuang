import { createNode, solid, type Edit } from './document.ts';
import { imagePaint } from './photos.ts';
import type { AutoLayout } from './types.ts';

/*
 * Collages. Rows and columns of auto layout with a photo place in every cell, so they keep their gaps and
 * shape at any size. A number is a cell; a list is a row or column inside the other direction.
 */
type Cells = (number | Cells)[];
export interface PhotoGrid { id: string; count: 2 | 3 | 4 | 6; direction: 'row' | 'column'; cells: Cells; /** How wide for one high. */ ratio: number }

export const PHOTO_GRIDS: PhotoGrid[] = [
  { id: '2-side', count: 2, direction: 'row', cells: [1, 1], ratio: 1 },
  { id: '2-stack', count: 2, direction: 'column', cells: [1, 1], ratio: 1 },
  { id: '3-row', count: 3, direction: 'row', cells: [1, 1, 1], ratio: 1.5 },
  { id: '3-left', count: 3, direction: 'row', cells: [2, [1, 1]], ratio: 1.25 },
  { id: '3-top', count: 3, direction: 'column', cells: [2, [1, 1]], ratio: 0.9 },
  { id: '4-even', count: 4, direction: 'column', cells: [[1, 1], [1, 1]], ratio: 1 },
  { id: '4-left', count: 4, direction: 'row', cells: [3, [1, 1, 1]], ratio: 1.3 },
  { id: '4-mix', count: 4, direction: 'row', cells: [[3, 2], [2, 3]], ratio: 1 },
  { id: '6-even', count: 6, direction: 'column', cells: [[1, 1, 1], [1, 1, 1]], ratio: 1.5 },
  { id: '6-mix', count: 6, direction: 'row', cells: [[2, 1], [1, 2], [2, 1]], ratio: 1.2 },
];

const share = (c: number | Cells): number => (typeof c === 'number' ? c : 1);

/** Where each cell is, as parts of the whole, without gaps. For the little pictures of the grids. */
export function gridCells(g: PhotoGrid): { x: number; y: number; width: number; height: number }[] {
  const walk = (cells: Cells, row: boolean, x: number, y: number, w: number, h: number): { x: number; y: number; width: number; height: number }[] => {
    const all = cells.reduce<number>((s, c) => s + share(c), 0);
    let at = 0;
    return cells.flatMap((c) => {
      const part = share(c) / all;
      const box = row ? { x: x + w * at, y, width: w * part, height: h } : { x, y: y + h * at, width: w, height: h * part };
      at += part;
      return typeof c === 'number' ? [box] : walk(c, !row, box.x, box.y, box.width, box.height);
    });
  };
  return walk(g.cells, g.direction === 'row', 0, 0, 1, 1);
}

/** `images` go into the first cells; the rest wait for a photo. */
export function insertPhotoGrid(edit: Edit, g: PhotoGrid, parentId: string, x: number, y: number, width: number, name: string, images: string[] = []): string {
  const height = Math.round(width / g.ratio);
  const gap = Math.max(2, Math.round(width * 0.02));
  let next = 0;
  const layout = (direction: AutoLayout['direction']): AutoLayout => ({ direction, gap, padding: [0, 0, 0, 0], justify: 'start', align: 'start', wrap: false });
  const fill = (box: string, cells: Cells, row: boolean, w: number, h: number) => {
    const all = cells.reduce<number>((s, c) => s + share(c), 0);
    const room = (row ? w : h) - gap * (cells.length - 1);
    // Cells of one size share the room by themselves; others keep the size they were drawn at.
    const even = cells.every((c) => share(c) === share(cells[0]));
    cells.forEach((c, i) => {
      const size = Math.round((room * share(c)) / all);
      const last = i === cells.length - 1;
      const [cw, ch] = row ? [size, h] : [w, size];
      const grow = { sizeX: row && !even && !last ? 'fixed' as const : 'fill' as const, sizeY: !row && !even && !last ? 'fixed' as const : 'fill' as const };
      const base = { parentId: box, order: edit.topOrder(box), width: cw, height: ch, ...grow };
      if (typeof c === 'number') {
        const image = images[next++];
        edit.insert(createNode('rectangle', { ...base, name: 'Image', placeholder: true, fills: image ? [imagePaint(image)] : [solid(['#E4DDCF', '#D8CFBD', '#CDD5E6', '#E6D3CB'][next % 4])] }));
      } else {
        const inner = edit.insert(createNode('frame', { ...base, name: row ? 'Column' : 'Row', fills: [], clip: false, layout: layout(row ? 'column' : 'row') })).id;
        fill(inner, c, !row, cw, ch);
      }
    });
  };
  const id = edit.insert(createNode('frame', { parentId, order: edit.topOrder(parentId), name, x, y, width, height, fills: [], clip: false, layout: layout(g.direction) })).id;
  fill(id, g.cells, g.direction === 'row', width, height);
  return id;
}
