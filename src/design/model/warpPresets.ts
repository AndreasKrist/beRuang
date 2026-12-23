import type { Point, Warp } from './types.ts';
import { flatWarp, tidyWarp } from './warp.ts';

/* Ready-made bends. Each fills in the handles of a 4 x 4 bend, so it can be changed by hand afterwards. */

export type WarpPreset = 'arc' | 'arch' | 'bulge' | 'flag' | 'wave' | 'rise' | 'taper' | 'squeeze' | 'twist';
/** Where a spot of the box goes. `a` runs from -1 to 1; `w` and `h` are the size of the box. */
type Bend = (u: number, v: number, a: number, w: number, h: number) => Point;

const hump = (t: number): number => 1 - (2 * t - 1) ** 2;
const BENDS: Record<WarpPreset, Bend> = {
  // Around a circle, like a badge: letters turn along.
  arc: (u, v, a, w, h) => {
    const angle = a * Math.PI * 0.9;
    if (Math.abs(angle) < 0.01) return { x: u, y: v };
    const r = w / angle;
    const [t, reach] = [(u - 0.5) * angle, r + (0.5 - v) * h];
    // Put back in the middle of the box, so it doesn't wander off.
    const sag = r - r * Math.cos(angle / 2);
    return { x: 0.5 + (reach * Math.sin(t)) / w, y: 0.5 + (r - reach * Math.cos(t) - sag / 2) / h };
  },
  arch: (u, v, a) => ({ x: u, y: v - a * 0.8 * (hump(u) - 0.5) }),
  bulge: (u, v, a) => ({ x: u, y: 0.5 + (v - 0.5) * (1 + a * (a > 0 ? 1.2 : 0.8) * hump(u)) }),
  flag: (u, v, a) => ({ x: u, y: v + a * 0.45 * Math.sin(u * Math.PI * 2) }),
  wave: (u, v, a) => ({ x: u + a * 0.06 * Math.sin(v * Math.PI * 2), y: v + a * 0.4 * Math.sin(u * Math.PI * 2 + (v - 0.5) * 1.6) }),
  rise: (u, v, a) => ({ x: u, y: v - a * 1.1 * (u * u * (3 - 2 * u) - 0.5) }),
  taper: (u, v, a) => ({ x: u, y: 0.5 + (v - 0.5) * (1 + a * 1.4 * (u - 0.5)) }),
  squeeze: (u, v, a) => ({ x: 0.5 + (u - 0.5) * (1 - a * 0.55 * hump(v)), y: v }),
  // The middle turns, less and less towards the ends, which stay where they are.
  twist: (u, v, a, w, h) => {
    const [x, y] = [(u - 0.5) * w, (v - 0.5) * h];
    const t = a * 1.35 * (1 - Math.min(1, Math.hypot(x, y) / (Math.hypot(w, h) / 2)));
    return { x: 0.5 + (x * Math.cos(t) - y * Math.sin(t)) / w, y: 0.5 + (x * Math.sin(t) + y * Math.cos(t)) / h };
  },
};
export const WARP_PRESETS = Object.keys(BENDS) as WarpPreset[];

export function presetWarp(preset: WarpPreset, amount: number, size: { width: number; height: number }): Warp | undefined {
  const flat = flatWarp(4, 4);
  const w = tidyWarp({ ...flat, points: flat.points.map((p) => BENDS[preset](p.x, p.y, Math.max(-1, Math.min(1, amount)), size.width || 1, size.height || 1)) });
  return w && { ...w, preset, amount };
}

/** A few lines that show the bend, for its button. In a box of `w` by `h`. */
export function presetPicture(preset: WarpPreset, w: number, h: number): string {
  return [0, 1 / 3, 2 / 3, 1].map((v) => Array.from({ length: 13 }, (_, i) => { const p = BENDS[preset](i / 12, v, 0.6, w, h * 0.6); return `${i ? 'L' : 'M'}${(p.x * w).toFixed(1)} ${(h * 0.2 + p.y * h * 0.6).toFixed(1)}`; }).join('')).join('');
}
