import type { Bokeh, Rect } from './types.ts';

/*
 * Blur like a camera's. Every pixel looks at 96 others, which is far too much to do for each frame or for each
 * dot of a halftone. So it is worked out once, away from the page (see engine/lensWorker.ts), and then kept.
 */

/** Where the picture lies in its layer, and how large that layer is. */
export interface LensPlace { box: Rect; width: number; height: number }
export interface LensJob extends LensPlace { px: Uint8ClampedArray; cols: number; rows: number; bokeh: Bokeh }

const SPOTS = 96;
/** Pixels to work with: a rough picture while a slider moves, a good one when it stops. */
export const LENS_QUICK = 60_000;
export const LENS_FINE = 900_000;

export const smooth = (from: number, to: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - from) / (to - from))); return t * t * (3 - 2 * t); };

/** A wide blur has no small details, so it can be worked out small. Spots of this many pixels still look round. */
const WIDEST = 32;

/** The size to work at: never more than the picture has, than `most` pixels, or than a blur of `radius` picture pixels needs. */
export function lensSize(width: number, height: number, most: number, radius = 0): { cols: number; rows: number } {
  const k = Math.min(1, Math.sqrt(most / Math.max(1, width * height)), radius > 0 ? WIDEST / radius : 1);
  return { cols: Math.max(1, Math.round(width * k)), rows: Math.max(1, Math.round(height * k)) };
}

/** Pixels come in and go out with their see-through part multiplied in. Bright spots count for more, and so stay round. */
export function lensBlur({ px, cols, rows, bokeh, box, width, height }: LensJob): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px.length);
  const { radius, lights, focus } = bokeh;
  const [ux, uy] = [box.width / cols, box.height / rows];
  const [dx, dy] = [new Float32Array(SPOTS), new Float32Array(SPOTS)];
  for (let i = 0; i < SPOTS; i++) {
    const reach = Math.sqrt((i + 0.5) / SPOTS);
    dx[i] = (reach * Math.cos(i * 2.39996323)) / ux;
    dy[i] = (reach * Math.sin(i * 2.39996323)) / uy;
  }
  // How much a spot counts, worked out once for every brightness.
  const pull = new Float32Array(256);
  for (let i = 0; i < 256; i++) pull[i] = 1 + lights * 60 * (i / 255) ** 7;
  for (let y = 0; y < rows; y++) {
    const v = ((box.y + (y + 0.5) * uy) / (height || 1) - 0.5) * 2;
    for (let x = 0; x < cols; x++) {
      const at = (y * cols + x) * 4;
      let r = radius;
      if (focus > 0) { const u = ((box.x + (x + 0.5) * ux) / (width || 1) - 0.5) * 2; r *= smooth(focus, focus + 0.45, Math.sqrt(u * u + v * v)); }
      if (r < 0.3) { out[at] = px[at]; out[at + 1] = px[at + 1]; out[at + 2] = px[at + 2]; out[at + 3] = px[at + 3]; continue; }
      let [sr, sg, sb, sa, total] = [0, 0, 0, 0, 0];
      for (let i = 0; i < SPOTS; i++) {
        let sx = Math.round(x + r * dx[i]);
        let sy = Math.round(y + r * dy[i]);
        sx = sx < 0 ? 0 : sx >= cols ? cols - 1 : sx;
        sy = sy < 0 ? 0 : sy >= rows ? rows - 1 : sy;
        const k = (sy * cols + sx) * 4;
        const w = pull[(px[k] * 54 + px[k + 1] * 183 + px[k + 2] * 19) >> 8];
        sr += px[k] * w; sg += px[k + 1] * w; sb += px[k + 2] * w; sa += px[k + 3] * w;
        total += w;
      }
      out[at] = sr / total; out[at + 1] = sg / total; out[at + 2] = sb / total; out[at + 3] = sa / total;
    }
  }
  return out;
}
