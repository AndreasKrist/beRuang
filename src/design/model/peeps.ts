import { createNode, solid, type Edit } from './document.ts';
import { drawPath } from './drawPath.ts';
import { unionRects } from './geometry.ts';
import type { Rect } from './types.ts';
import { boundsOfPaths, fromPathText } from './vector.ts';

/*
 * People from Open Peeps by Pablo Stanley (CC0): a body, and a head made of hair, a face, and maybe a beard
 * and glasses. Everything is drawn on the same grid, so any head fits any body.
 */

export type PeepPart = 'body' | 'hair' | 'face' | 'beard' | 'glasses';
export const PEEP_PARTS: PeepPart[] = ['body', 'hair', 'face', 'beard', 'glasses'];
export type PeepPose = 'bust' | 'standing' | 'sitting';
/** `paths` are lines (`l`), surfaces (`b`), or a color of their own, back to front. */
export interface PeepDrawing { name: string; paths: { color: string; d: string }[] }
export interface PeepSet { body: PeepDrawing[]; hair: PeepDrawing[]; face: PeepDrawing[]; beard: PeepDrawing[]; glasses: PeepDrawing[] }
/** Which drawing of each part. -1 is none. */
export type Peep = Record<PeepPart, number>;
export interface PeepColors { line: string; skin: string; clothes: string }
export const PEEP_COLORS: PeepColors = { line: '#16161A', skin: '#FFFFFF', clothes: '#FFFFFF' };

const KINDS: Record<string, PeepPart> = { hair: 'hair', face: 'face', facialHair: 'beard', accessories: 'glasses', bust: 'body', standing: 'body', sitting: 'body' };

/** One drawing a line: `kind|name|path|path`. */
export function readPeeps(text: string): Partial<PeepSet> {
  const out: Partial<PeepSet> = {};
  for (const line of text.split('\n')) {
    const [kind, name, ...paths] = line.split('|');
    const part = KINDS[kind];
    if (!part || !paths.length) continue;
    (out[part] ??= []).push({ name, paths: paths.map((p) => { const n = p[0] === '#' ? p.indexOf('M') : 1; return { color: p.slice(0, n), d: p.slice(n) }; }) });
  }
  return out;
}

/** The hair drawing also has the shape of the head, so that is where the skin is. */
const surface = (part: PeepPart, c: PeepColors): string => (part === 'body' ? c.clothes : part === 'hair' ? c.skin : '#FFFFFF');
export const peepColor = (part: PeepPart, color: string, c: PeepColors): string => (color === 'l' ? c.line : color === 'b' ? surface(part, c) : color.toUpperCase());

export const piecesOfPeep = (set: PeepSet, peep: Peep): { part: PeepPart; drawing: PeepDrawing }[] =>
  PEEP_PARTS.flatMap((part) => { const drawing = set[part][peep[part]]; return drawing ? [{ part, drawing }] : []; });

const boxes = new WeakMap<PeepDrawing, Rect>();
function boxOf(d: PeepDrawing): Rect {
  let box = boxes.get(d);
  if (!box) { box = boundsOfPaths(d.paths.flatMap((p) => fromPathText(p.d))); boxes.set(d, box); }
  return box;
}
export const peepBox = (set: PeepSet, peep: Peep): Rect => unionRects(piecesOfPeep(set, peep).map((p) => boxOf(p.drawing)))!;

/** A person made up by a number, always the same one for the same number. Beards and glasses only now and then. */
export function somePeep(set: PeepSet, seed: number, body = -1): Peep {
  let s = (seed + 1) * 2654435761 % 4294967296;
  const next = (n: number): number => { s = (s * 1664525 + 1013904223) % 4294967296; return Math.floor((s / 4294967296) * n); };
  next(1);
  return { body: body >= 0 ? body : next(set.body.length), hair: next(set.hair.length), face: next(set.face.length), beard: next(5) ? -1 : next(set.beard.length), glasses: next(4) ? -1 : next(set.glasses.length) };
}

const NAMES: Record<PeepPart, string> = { body: 'Body', hair: 'Hair', face: 'Face', beard: 'Beard', glasses: 'Glasses' };

/** How tall a person can be with some air around it, whether it is wide or tall. */
export const peepHeight = (box: { width: number; height: number }, space: { width: number; height: number }): number => Math.max(1, Math.round(0.75 * Math.min(space.height, (space.width * box.height) / box.width)));

/** Puts a person into the design as groups of vectors: one group per part, so hair or clothes can be recolored or swapped by hand. */
export function insertPeep(edit: Edit, set: PeepSet, peep: Peep, colors: PeepColors, parentId: string, x: number, y: number, height: number): string {
  const box = peepBox(set, peep);
  const k = height / box.height;
  const group = (parent: string, name: string) => edit.insert(createNode('group', { parentId: parent, order: edit.topOrder(parent), name, lockRatio: true })).id;
  const person = group(parentId, 'Person');
  for (const { part, drawing } of piecesOfPeep(set, peep)) {
    const into = drawing.paths.length > 1 ? group(person, NAMES[part]) : person;
    for (const p of drawing.paths) {
      drawPath(edit, p.d, into, x - box.x * k, y - box.y * k, k, { name: into === person ? NAMES[part] : p.color === 'l' ? 'Line' : 'Fill', fills: [solid(peepColor(part, p.color, colors))], strokes: [] }, true);
    }
  }
  return person;
}
