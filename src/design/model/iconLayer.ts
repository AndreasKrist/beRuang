import { drawPath } from './drawPath.ts';
import { createNode, solid, type Edit } from './document.ts';
import { ICON_SETS, type IconEntry, type IconSet } from './icons.ts';
import type { DesignNode, Paint } from './types.ts';

/* An icon from the library as a layer: a box as big as its grid, with the drawing in it, that remembers which one it is. */

export const ICON_SIZES = [16, 20, 24, 32, 48, 64];
export const ICON_WEIGHT = 2;
export interface IconLook { size: number; color: string; /** Of the line, on a grid of 24. */ weight: number }

const lineAt = (weight: number, size: number): number => Math.round(((weight * size) / 24) * 1000) / 1000;

function draw(edit: Edit, box: string, icon: IconEntry, set: IconSet, size: number, paint: Paint, weight: number): void {
  const { size: grid, line } = ICON_SETS[set];
  drawPath(edit, icon.d, box, 0, 0, size / grid, {
    name: 'Vector', constraints: { h: 'scale', v: 'scale' },
    ...(line ? { fills: [], strokes: [paint], strokeWidth: lineAt(weight, size), strokeCap: 'round', strokeJoin: 'round' } : { fills: [paint], strokes: [] }),
  });
}

/** `x` and `y` are where its middle goes. */
export function insertIcon(edit: Edit, icon: IconEntry, set: IconSet, parentId: string, x: number, y: number, look: IconLook): string {
  const { size, color, weight } = look;
  // The empty box around the drawing stays, so icons line up with each other and with text.
  const { id } = edit.insert(createNode('frame', {
    parentId, order: edit.topOrder(parentId), name: icon.name, x: Math.round(x - size / 2), y: Math.round(y - size / 2), width: size, height: size, fills: [], clip: false, lockRatio: true, icon: { set, name: icon.name, weight },
  }));
  draw(edit, id, icon, set, size, solid(color), weight);
  return id;
}

/** The paint an icon is drawn with, whichever way its set draws. */
export function iconPaint(edit: Pick<Edit, 'nodes'>, id: string): Paint | null {
  for (const k of Object.values(edit.nodes)) if (k.parentId === id && k.type === 'vector') return k.strokes[0] ?? k.fills[0] ?? null;
  return null;
}

/** Another drawing in the same box: size, place, color and line stay. */
export function swapIcon(edit: Edit, id: string, icon: IconEntry, set: IconSet): boolean {
  const n = edit.nodes[id];
  if (!n?.icon) return false;
  const paint = iconPaint(edit, id) ?? solid('#16161A');
  for (const k of edit.children(id)) edit.remove(k.id);
  const named = n.name === n.icon.name;
  edit.patch(id, { icon: { ...n.icon, set, name: icon.name }, ...(named ? { name: icon.name } : {}) });
  draw(edit, id, icon, set, Math.min(n.width, n.height), paint, n.icon.weight);
  return true;
}

export function dressIcon(edit: Edit, id: string, look: { paint?: Paint; weight?: number }): void {
  const n = edit.nodes[id];
  if (!n?.icon) return;
  const { paint, weight } = look;
  if (weight !== undefined) edit.patch(id, { icon: { ...n.icon, weight } });
  for (const k of edit.children(id)) {
    const line = k.strokes.length > 0;
    edit.patch(k.id, { ...(paint ? (line ? { strokes: [paint] } : { fills: [paint] }) : {}), ...(weight !== undefined && line ? { strokeWidth: lineAt(weight, Math.min(n.width, n.height)) } : {}) });
  }
}

/** Keeps the line as thick for its size as it was, after the box got another one. */
export function fitIconLine(edit: Edit, n: DesignNode): void {
  if (!n.icon) return;
  for (const k of edit.children(n.id)) if (k.strokes.length) edit.patch(k.id, { strokeWidth: lineAt(n.icon.weight, Math.min(n.width, n.height)) });
}
