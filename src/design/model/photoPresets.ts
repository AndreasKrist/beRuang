import { NO_ADJUST } from './adjust.ts';
import type { ImageAdjustments } from './types.ts';

/** One-click photo looks. Each only sets the sliders, so all of it can be changed afterwards. */
export interface PhotoPreset { id: string; en: string; idn: string; adjust: Partial<ImageAdjustments> }
export const PHOTO_PRESETS: PhotoPreset[] = [
  { id: 'original', en: 'Original', idn: 'Asli', adjust: {} },
  { id: 'warm', en: 'Warm', idn: 'Hangat', adjust: { exposure: 0.06, temperature: 0.4, vibrance: 0.2 } },
  { id: 'cool', en: 'Cool', idn: 'Sejuk', adjust: { temperature: -0.4, contrast: 0.06, vibrance: 0.15 } },
  { id: 'vivid', en: 'Vivid', idn: 'Cerah', adjust: { contrast: 0.14, vibrance: 0.6, saturation: 0.12, sharpen: 0.2 } },
  { id: 'film', en: 'Film', idn: 'Film', adjust: { contrast: -0.08, saturation: -0.18, shadows: 0.35, highlights: -0.2, temperature: 0.12, tint: -0.1, vignette: 0.2 } },
  { id: 'retro', en: 'Retro', idn: 'Retro', adjust: { contrast: -0.12, saturation: -0.3, temperature: 0.45, tint: 0.15, shadows: 0.4, vignette: 0.3 } },
  { id: 'fade', en: 'Fade', idn: 'Pudar', adjust: { contrast: -0.28, saturation: -0.25, shadows: 0.55, exposure: 0.05 } },
  { id: 'sunset', en: 'Sunset', idn: 'Senja', adjust: { temperature: 0.55, tint: 0.35, contrast: 0.08, vibrance: 0.3, vignette: 0.2 } },
  { id: 'forest', en: 'Forest', idn: 'Hutan', adjust: { temperature: 0.08, tint: -0.45, contrast: 0.1, shadows: -0.1, saturation: -0.08 } },
  { id: 'dusk', en: 'Dusk', idn: 'Petang', adjust: { exposure: -0.18, temperature: -0.3, tint: 0.25, contrast: 0.12, vignette: 0.35 } },
  { id: 'mono', en: 'Mono', idn: 'Mono', adjust: { saturation: -1, contrast: 0.08 } },
  { id: 'noir', en: 'Noir', idn: 'Noir', adjust: { saturation: -1, contrast: 0.42, exposure: -0.08, vignette: 0.45 } },
];
export const presetAdjust = (p: PhotoPreset): ImageAdjustments => ({ ...NO_ADJUST, ...p.adjust });

/** Dark to light. Two colors make a duotone, three a gradient map. */
export const COLOR_MAPS: string[][] = [
  ['#1B1464', '#FFC928'], ['#0F3D2A', '#FAF7F0'], ['#2653F5', '#FFD9EA'], ['#5B0E2D', '#FF9A6B'], ['#16161A', '#FF5626'], ['#0B2327', '#7FE7D0'],
  ['#16161A', '#EC3D96', '#FFF0C2'], ['#1B1464', '#EC3D96', '#FFC928'], ['#0B2327', '#14B87A', '#FAF7F0'], ['#2A1A0E', '#B5673F', '#F6E3D3'],
];
