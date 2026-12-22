import type { DesignNode, PrintSettings, PrintUnit, Rect } from './types.ts';

/* Sizes on paper. A design is always in px; `dpi` says how many of them make an inch. */

/** What a px is in this app without any print settings, and in CSS. */
export const SCREEN_DPI = 96;
const PER_INCH: Record<Exclude<PrintUnit, 'px'>, number> = { in: 1, cm: 2.54, mm: 25.4 };

export const pxPer = (unit: PrintUnit, dpi: number): number => (unit === 'px' ? 1 : dpi / PER_INCH[unit]);
export const toUnit = (px: number, p: Pick<PrintSettings, 'unit' | 'dpi'>): number => px / pxPer(p.unit, p.dpi);
export const fromUnit = (value: number, p: Pick<PrintSettings, 'unit' | 'dpi'>): number => value * pxPer(p.unit, p.dpi);
/** Points, as PDF measures, in one px. */
export const ptPerPx = (n: Pick<DesignNode, 'print'> | undefined): number => 72 / (n?.print?.dpi || SCREEN_DPI);

export const NEW_PRINT: PrintSettings = { unit: 'mm', dpi: SCREEN_DPI };

/** The lines inside and around a frame: a margin to keep to, a safe area, and how far color has to run past the cut. */
export function printGuides(n: DesignNode): { kind: 'margin' | 'safe' | 'bleed'; rect: Rect }[] {
  const p = n.print;
  if (!p) return [];
  const inset = (v: number): Rect => ({ x: v, y: v, width: n.width - v * 2, height: n.height - v * 2 });
  const fits = (v: number | undefined): v is number => !!v && v * 2 < Math.min(n.width, n.height);
  return [
    ...(fits(p.margin) ? [{ kind: 'margin' as const, rect: inset(p.margin) }] : []),
    ...(fits(p.safe) ? [{ kind: 'safe' as const, rect: inset(p.safe) }] : []),
    ...(p.bleed ? [{ kind: 'bleed' as const, rect: inset(-p.bleed * pxPer('mm', p.dpi)) }] : []),
  ];
}
