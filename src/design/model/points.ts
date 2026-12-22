import type { Point, VectorPath } from './types.ts';
import { setPointMode } from './vector.ts';

/* Changes to several points of a drawn shape at once. */

export interface PointRef { path: number; index: number }
export const samePoint = (a: PointRef | null, b: PointRef | null): boolean => !!a && !!b && a.path === b.path && a.index === b.index;
export const hasPoint = (list: PointRef[], p: PointRef): boolean => list.some((q) => samePoint(p, q));

const change = (paths: VectorPath[], list: PointRef[], make: (p: VectorPath['points'][number]) => VectorPath['points'][number]): VectorPath[] =>
  paths.map((path, pi) => ({ closed: path.closed, points: path.points.map((p, i) => (hasPoint(list, { path: pi, index: i }) ? make(p) : p)) }));

export const movePoints = (paths: VectorPath[], list: PointRef[], d: Point): VectorPath[] => change(paths, list, (p) => ({ ...p, x: p.x + d.x, y: p.y + d.y }));
export const widenPoints = (paths: VectorPath[], list: PointRef[], w: number): VectorPath[] => change(paths, list, ({ w: _old, ...p }) => (w === 1 ? p : { ...p, w: Math.max(0, w) }));

/** Lines without at least two points go away. */
export const deletePoints = (paths: VectorPath[], list: PointRef[]): VectorPath[] =>
  paths.map((path, pi) => ({ ...path, points: path.points.filter((_, i) => !hasPoint(list, { path: pi, index: i })) })).filter((path) => path.points.length > 1);

export const setPointModes = (paths: VectorPath[], list: PointRef[], mode: 'corner' | 'smooth'): VectorPath[] =>
  list.reduce((all, p) => all.map((path, i) => (i === p.path ? setPointMode(path, p.index, mode) : path)), paths);

export type PointAlign = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export function alignPoints(paths: VectorPath[], list: PointRef[], to: PointAlign): VectorPath[] {
  const points = list.map((p) => paths[p.path]?.points[p.index]).filter(Boolean);
  if (points.length < 2) return paths;
  const axis = to === 'left' || to === 'center' || to === 'right' ? 'x' : 'y';
  const all = points.map((p) => p[axis]);
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const at = to === 'left' || to === 'top' ? low : to === 'right' || to === 'bottom' ? high : (low + high) / 2;
  return change(paths, list, (p) => ({ ...p, [axis]: at }));
}
