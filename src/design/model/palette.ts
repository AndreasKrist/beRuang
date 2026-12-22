import { clampChroma, converter, formatHex } from 'culori';

/* A whole palette from one color, worked out in OkLCH: steps that look even, at any hue. */

export type PaletteKind = 'shades' | 'brand' | 'near' | 'opposite' | 'three';
export const PALETTE_KINDS: PaletteKind[] = ['shades', 'brand', 'near', 'opposite', 'three'];

const toOklch = converter('oklch');
/** The closest color a screen can show, keeping how light it is and its hue. */
const hex = (l: number, c: number, h: number): string => formatHex(clampChroma({ mode: 'oklch', l: Math.min(1, Math.max(0, l)), c: Math.max(0, c), h: ((h % 360) + 360) % 360 }, 'oklch')).toUpperCase();

export function paletteFrom(color: string, kind: PaletteKind): string[] {
  const base = toOklch(color);
  if (!base) return [];
  const { l, c } = base;
  const h = base.h ?? 0;
  const own = color.toUpperCase();
  if (kind === 'shades') {
    // The color itself is one of the steps: the one nearest to how light it is.
    const steps = [0.975, 0.94, 0.88, 0.8, 0.71, 0.62, 0.53, 0.44, 0.35, 0.26];
    const mine = steps.reduce((best, s, i) => (Math.abs(s - l) < Math.abs(steps[best] - l) ? i : best), 0);
    // Very light and very dark steps carry less color, or they look dirty.
    return steps.map((s, i) => (i === mine ? own : hex(s, c * Math.min(1, 0.25 + Math.sin(Math.PI * Math.min(1, Math.max(0, (1 - s) * 1.15))) * 0.95), h)));
  }
  if (kind === 'brand') return [own, hex(Math.min(0.32, l * 0.5), c * 0.55, h), hex(0.95, c * 0.18, h), hex(Math.min(0.82, Math.max(0.68, l)), Math.max(0.13, c * 0.9), h + 180), hex(0.22, 0.012, h), hex(0.97, 0.008, h)];
  const turns = { near: [-40, -20, 0, 20, 40], opposite: [0, 0, 180, 180, 0], three: [0, 120, 240, 0, 0] }[kind];
  return turns.map((t, i) => {
    if (t === 0 && (kind === 'near' || i === 0)) return own;
    if (kind === 'opposite') return [own, hex(0.9, c * 0.4, h), hex(l, c, h + 180), hex(0.9, c * 0.4, h + 180), hex(0.25, c * 0.35, h)][i];
    if (kind === 'three') return [own, hex(l, c, h + 120), hex(l, c, h + 240), hex(0.95, c * 0.2, h), hex(0.24, c * 0.3, h)][i];
    return hex(l, c, h + t);
  });
}
