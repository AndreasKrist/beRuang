import { needsBaking, shadesOf } from './effects.ts';
import { isAdvanced } from './adjust.ts';
import { childrenOf, hasChildren, type Nodes } from './document.ts';
import { invert, localMatrix, multiply, transformRect, unionRects } from './geometry.ts';
import { repeatNodes, repeats } from './repeat.ts';
import { widest } from './widths.ts';
import { runsOf, type Run } from './runs.ts';
import { hasSpecialGlyphs } from './typography.ts';
import type { DesignDocument, DesignNode, Paint, Rect } from './types.ts';
import { isPerspective, warpedBox } from './warp.ts';

/*
 * Some looks have no word in SVG, CSS or PDF. Those layers go into the file as a picture, drawn by the
 * same engine as the canvas, so an export never silently looks different. This file decides which ones.
 */

export type ExportTarget = 'svg' | 'code' | 'pdf';
/** `self` is a layer without what's in it, `all` includes that, `run` is a mask or clip with everything it shows. */
export interface PictureJob { key: string; kind: 'self' | 'all' | 'run'; ids: string[]; parentId: string; effects: boolean }

export const jobKey = (kind: PictureJob['kind'], id: string): string => `${id}:${kind}`;
const shown = (paints: Paint[]): Paint[] => paints.filter((p) => p.visible && p.opacity > 0);
export const isShape = (n: DesignNode): boolean => n.type !== 'text' && n.type !== 'group';

/** How far a layer's shadows, blur and outer strokes reach past its box. */
export function overflowOf(n: DesignNode): number {
  const sw = n.strokeSides ? Math.max(n.strokeWidth, ...n.strokeSides) : n.strokeWidth * widest(n);
  let reach = shown(n.strokes).length
    ? sw * (n.type === 'line' ? (n.arrowStart || n.arrowEnd ? 5 : 1) : n.strokeAlign === 'outside' ? 1 : 0.5)
    : 0;
  for (const e of n.effects) if (e.visible && e.type === 'layer-blur') reach += e.blur * 1.5;
  for (const e of shadesOf(n)) if (!e.inner) reach = Math.max(reach, e.blur * 1.5 + e.spread + Math.max(Math.abs(e.x), Math.abs(e.y)));
  return reach;
}

/** Everything a layer paints, in its own space: its box with effects, bends, and what sticks out of it. */
export function visualBox(nodes: Nodes, n: DesignNode, bare = false): Rect {
  const own = { x: 0, y: 0, width: n.width, height: n.height };
  const parts = [own];
  if (!bare && hasChildren(n) && !n.clip) {
    for (const k of childrenOf(nodes, n.id)) if (k.visible) parts.push(transformRect(localMatrix(k), visualBox(nodes, k)));
  }
  const inner = warpedBox(n, unionRects(parts)!);
  // Letters with long swashes reach well outside the lines they stand on.
  const o = overflowOf(n) + (n.type === 'text' ? n.textStyle!.fontSize * (hasSpecialGlyphs(n) ? 0.8 : 0) : 0);
  const box = { x: inner.x - o, y: inner.y - o, width: inner.width + o * 2, height: inner.height + o * 2 };
  if (!repeats(n)) return box;
  const back = invert(localMatrix(n));
  return unionRects(repeatNodes(n).map((k) => transformRect(multiply(back, localMatrix(k)), box)))!;
}

/** A bent shape in plain colors is just another shape. */
export const bendsAsPath = (n: DesignNode): boolean => !!n.warp && isShape(n) && n.type !== 'line' && n.type !== 'frame'
  && shown(n.fills).every((p) => p.type === 'solid') && !shown(n.strokes).length && !n.effects.some((e) => e.visible);

const paintNeeds = (p: Paint, target: ExportTarget, n: DesignNode): boolean => {
  if (p.blendMode === 'plus-lighter') return true;
  if (p.type === 'solid') return false;
  if (p.type === 'image') return target !== 'code' ? !!p.adjust || n.type === 'text' : isAdvanced(p.adjust);
  if (target === 'code') return false;
  if (p.type === 'noise' || p.type === 'pattern' || p.type === 'angular' || p.type === 'diamond') return true;
  if (target === 'svg') return false;
  return p.type === 'radial' || p.stops.length > 2 || p.stops.some((s) => s.color.length === 9);
};

/** Whether this layer has to be a picture in this kind of file. */
export function needsPicture(doc: DesignDocument, n: DesignNode, target: ExportTarget): 'self' | 'all' | null {
  if (n.warp && !bendsAsPath(n) && !(target === 'code' && isPerspective(n.warp))) return 'all';
  if (needsBaking(n)) return 'all';
  const kids = hasChildren(n) && childrenOf(doc.nodes, n.id).some((k) => k.visible);
  if (target === 'pdf') {
    const effects = n.effects.filter((e) => e.visible);
    if (effects.length && (n.type === 'group' || (kids && effects.some((e) => e.type === 'layer-blur')))) return 'all';
    if (effects.length) return 'self';
    if (n.type === 'text' && (shown(n.strokes).length > 0 && n.strokeWidth > 0 || shown(n.fills).some((p) => p.type !== 'solid'))) return 'self';
  }
  if (n.type === 'group' && !n.booleanOp) return null;
  return shown(n.fills).some((p) => paintNeeds(p, target, n)) ? 'self' : null;
}

/** A mask PDF can cut along: one plain shape that hides or shows, nothing in between. */
const cutsClean = (n: DesignNode): boolean => isShape(n) && n.type !== 'line' && n.opacity >= 1
  && shown(n.fills).some((p) => p.type === 'solid' && p.opacity >= 1) && !shown(n.strokes).length && !n.effects.some((e) => e.visible)
  && (!n.warp || bendsAsPath(n));

export function runNeedsPicture(run: Run, target: ExportTarget): boolean {
  if (target !== 'pdf' || run.kind === 'plain') return false;
  if (run.kind === 'clip') return !cutsClean(run.base) || run.base.effects.some((e) => e.visible);
  const [first] = run.masks;
  if (first.maskInvert || first.maskMode === 'luminance') return true;
  return !run.masks.every(cutsClean) || (run.masks.length > 1 && run.masks.some((m) => m.type === 'vector'));
}

export const runId = (run: Exclude<Run, { kind: 'plain' }>): string => (run.kind === 'mask' ? run.masks[0].id : run.base.id);

/** PDF can't blur or brighten what's behind a layer, so such a page is one picture. */
export function pageIsPicture(doc: DesignDocument, id: string): boolean {
  const n = doc.nodes[id];
  if (!n?.visible) return false;
  if (n.blendMode === 'plus-lighter' || n.effects.some((e) => e.visible && e.type === 'background-blur')) return true;
  return hasChildren(n) && childrenOf(doc.nodes, id).some((k) => pageIsPicture(doc, k.id));
}

/** Every picture an export of this layer needs. */
export function pictureJobs(doc: DesignDocument, id: string, target: ExportTarget): PictureJob[] {
  const out: PictureJob[] = [];
  const visit = (n: DesignNode) => {
    if (!n.visible || n.opacity <= 0) return;
    const kind = needsPicture(doc, n, target);
    // SVG and CSS draw shadows and blur themselves, around the picture.
    if (kind) out.push({ key: jobKey(kind, n.id), kind, ids: [n.id], parentId: n.parentId, effects: target === 'pdf' || needsBaking(n) });
    if (kind === 'all' || !hasChildren(n) || (n.type === 'group' && n.booleanOp)) return;
    for (const run of runsOf(childrenOf(doc.nodes, n.id))) {
      if (run.kind === 'plain') { visit(run.node); continue; }
      const nodes = run.kind === 'mask' ? [...run.masks, ...run.content] : [run.base, ...run.clipped];
      if (runNeedsPicture(run, target)) out.push({ key: jobKey('run', runId(run)), kind: 'run', ids: nodes.map((k) => k.id), parentId: n.id, effects: true });
      else nodes.forEach(visit);
    }
  };
  if (doc.nodes[id]) visit({ ...doc.nodes[id], visible: true });
  return out;
}

/** Names of the layers that become pictures, for the note next to the export button. */
export function pictureNames(doc: DesignDocument, ids: string[], target: ExportTarget): { page: boolean; names: string[] } {
  const page = target === 'pdf' && ids.some((id) => pageIsPicture(doc, id));
  const names = ids.flatMap((id) => pictureJobs(doc, id, target)).map((j) => doc.nodes[j.ids[0]].name);
  return { page, names: [...new Set(names)] };
}

/** SVG can't blur what is behind a layer, and no picture of the layer alone could show it either. */
export const losesBackdrop = (doc: DesignDocument, id: string): boolean => {
  const n = doc.nodes[id];
  return !!n?.visible && (n.effects.some((e) => e.visible && e.type === 'background-blur') || (hasChildren(n) && childrenOf(doc.nodes, id).some((k) => losesBackdrop(doc, k.id))));
};
