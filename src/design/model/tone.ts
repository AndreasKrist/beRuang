import type { ImageAdjustments, Point, ToneChannel, ToneLevels } from './types.ts';

/* Levels and curves. Both come down to one table that says what every brightness becomes, per color. */

export const CHANNELS: ToneChannel[] = ['rgb', 'r', 'g', 'b'];
export const NO_LEVELS: ToneLevels = { black: 0, mid: 1, white: 1, low: 0, high: 1 };
export const FLAT_CURVE: Point[] = [{ x: 0, y: 0 }, { x: 1, y: 1 }];

const unit = (v: number): number => Math.min(1, Math.max(0, v));

export const isFlatLevels = (l: ToneLevels | undefined): boolean => !l || (l.black <= 0 && l.white >= 1 && Math.abs(l.mid - 1) < 0.005 && l.low <= 0 && l.high >= 1);
export const isFlatCurve = (c: Point[] | undefined): boolean => !c || c.length < 2 || c.every((p) => Math.abs(p.x - p.y) < 0.002);

/** `mid` above 1 makes the middle lighter, like in every photo editor. */
export function levelsAt(l: ToneLevels, v: number): number {
  const t = unit((v - l.black) / Math.max(1 / 255, l.white - l.black));
  return l.low + t ** (1 / Math.max(0.1, Math.min(10, l.mid))) * (l.high - l.low);
}

/** A smooth line through the points that never swings past them (Fritsch and Carlson). */
export function curveAt(points: Point[]): (x: number) => number {
  const p = [...points].sort((a, b) => a.x - b.x).filter((q, i, all) => !i || q.x - all[i - 1].x > 1e-4);
  if (p.length < 2) return (x) => x;
  const n = p.length;
  const d = Array.from({ length: n - 1 }, (_, i) => (p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x));
  const m = p.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  d.forEach((slope, i) => {
    if (!slope) { m[i] = 0; m[i + 1] = 0; return; }
    const [a, b] = [m[i] / slope, m[i + 1] / slope];
    const s = a * a + b * b;
    if (s > 9) { m[i] = (3 * a * slope) / Math.sqrt(s); m[i + 1] = (3 * b * slope) / Math.sqrt(s); }
  });
  return (x) => {
    if (x <= p[0].x) return p[0].y;
    if (x >= p[n - 1].x) return p[n - 1].y;
    const i = p.findIndex((_, k) => x < p[k + 1].x);
    const h = p[i + 1].x - p[i].x;
    const t = (x - p[i].x) / h;
    return unit((1 + 2 * t) * (1 - t) ** 2 * p[i].y + t * (1 - t) ** 2 * h * m[i] + t * t * (3 - 2 * t) * p[i + 1].y + t * t * (t - 1) * h * m[i + 1]);
  };
}

/** What 0 to 255 become, as one row of RGBA pixels. Null when nothing changes. */
export function toneTable(a: Pick<ImageAdjustments, 'levels' | 'curves'>): Uint8Array | null {
  if (CHANNELS.every((c) => isFlatLevels(a.levels?.[c]) && isFlatCurve(a.curves?.[c]))) return null;
  const step = (c: ToneChannel): ((v: number) => number) => {
    const l = a.levels?.[c];
    const curve = isFlatCurve(a.curves?.[c]) ? null : curveAt(a.curves![c]!);
    return (v) => { const x = isFlatLevels(l) ? v : levelsAt(l!, v); return curve ? curve(unit(x)) : unit(x); };
  };
  const all = step('rgb');
  const each = (['r', 'g', 'b'] as const).map(step);
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const v = all(i / 255);
    each.forEach((f, k) => { out[i * 4 + k] = Math.round(f(v) * 255); });
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Leaves out channels that do nothing. */
export function tidyTone(a: Pick<ImageAdjustments, 'levels' | 'curves'>): Pick<ImageAdjustments, 'levels' | 'curves'> {
  const levels = Object.fromEntries(CHANNELS.flatMap((c) => (isFlatLevels(a.levels?.[c]) ? [] : [[c, a.levels![c]]])));
  const curves = Object.fromEntries(CHANNELS.flatMap((c) => (isFlatCurve(a.curves?.[c]) ? [] : [[c, a.curves![c]]])));
  return { ...(Object.keys(levels).length ? { levels } : {}), ...(Object.keys(curves).length ? { curves } : {}) };
}

/** Black and white points that use the whole range, leaving out the few darkest and lightest pixels. */
export function autoLevels(histogram: number[]): ToneLevels {
  const total = histogram.reduce((s, v) => s + v, 0);
  if (!total) return NO_LEVELS;
  const edge = (list: number[]): number => { let seen = 0; for (let i = 0; i < list.length; i++) { seen += list[i]; if (seen > total * 0.004) return i / (list.length - 1); } return 0; };
  const black = edge(histogram);
  const white = 1 - edge([...histogram].reverse());
  return white - black < 0.04 ? NO_LEVELS : { ...NO_LEVELS, black: Math.round(black * 255) / 255, white: Math.round(white * 255) / 255 };
}
