/* Whether a small picture has enough of a color, for the color filter of the photo search. */

export const PHOTO_COLORS = { red: '#E0322B', orange: '#FF7A1A', yellow: '#FFC928', green: '#1FA45B', turquoise: '#18B5B0', blue: '#2653F5', violet: '#7B3FE4', pink: '#EC3D96', brown: '#7A4A2A', black: '#16161A', gray: '#8E8E93', white: '#FFFFFF' } as const;
export type PhotoColor = keyof typeof PHOTO_COLORS;

const HUES: Partial<Record<PhotoColor, [from: number, to: number]>> = { red: [345, 14], orange: [14, 42], yellow: [42, 68], green: [68, 165], turquoise: [165, 198], blue: [198, 255], violet: [255, 292], pink: [292, 345] };

function nameOf(r: number, g: number, b: number): PhotoColor {
  const [max, min] = [Math.max(r, g, b) / 255, Math.min(r, g, b) / 255];
  const d = max - min;
  if (max < 0.2) return 'black';
  if (d < 0.1 || d / max < 0.14) return max > 0.86 ? 'white' : 'gray';
  const h = ((max * 255 === r ? ((g - b) / 255 / d) % 6 : max * 255 === g ? (b - r) / 255 / d + 2 : (r - g) / 255 / d + 4) * 60 + 360) % 360;
  if (h >= 8 && h < 48 && max < 0.6) return 'brown';
  for (const [name, range] of Object.entries(HUES)) { const [a, z] = range; if (a < z ? h >= a && h < z : h >= a || h < z) return name as PhotoColor; }
  return 'red';
}

/** `data` as a canvas gives it, four numbers a pixel. */
export function hasColor(data: ArrayLike<number>, color: PhotoColor): boolean {
  let hits = 0;
  for (let i = 0; i < data.length; i += 4) if (nameOf(data[i], data[i + 1], data[i + 2]) === color) hits++;
  return hits / (data.length / 4) >= (color in HUES ? 0.2 : 0.4);
}
