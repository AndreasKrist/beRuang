import type { ImageAdjustments } from './types.ts';

/* Photo filters. They are only numbers next to the picture: the file itself never changes. */

/** What a slider can do, in the order the panel shows them. Everything runs from -1 to 1 unless it says otherwise. */
export const FILTERS: { key: Exclude<keyof ImageAdjustments, 'map'>; min: number; group: 'light' | 'color' | 'detail' }[] = [
  { key: 'exposure', min: -1, group: 'light' }, { key: 'contrast', min: -1, group: 'light' }, { key: 'highlights', min: -1, group: 'light' }, { key: 'shadows', min: -1, group: 'light' },
  { key: 'saturation', min: -1, group: 'color' }, { key: 'vibrance', min: -1, group: 'color' }, { key: 'temperature', min: -1, group: 'color' }, { key: 'tint', min: -1, group: 'color' }, { key: 'hue', min: -1, group: 'color' },
  { key: 'sharpen', min: 0, group: 'detail' }, { key: 'vignette', min: -1, group: 'detail' },
];
const BASIC = new Set(['exposure', 'contrast', 'saturation']);

export const NO_ADJUST: ImageAdjustments = { exposure: 0, contrast: 0, saturation: 0 };

/** Leaves out what does nothing, and everything when nothing is left. */
export function tidyAdjust(a: ImageAdjustments): ImageAdjustments | undefined {
  const out: ImageAdjustments = { exposure: a.exposure || 0, contrast: a.contrast || 0, saturation: a.saturation || 0 };
  let any = !!(out.exposure || out.contrast || out.saturation);
  for (const { key } of FILTERS) if (!BASIC.has(key) && a[key]) { out[key] = a[key]; any = true; }
  if (a.map && a.map.amount > 0 && a.map.colors.length > 1) { out.map = a.map; any = true; }
  return any ? out : undefined;
}

/** Filters CSS has no words for. */
export const isAdvanced = (a: ImageAdjustments | undefined): boolean => !!a && (!!a.map || FILTERS.some(({ key }) => !BASIC.has(key) && !!a[key]));
