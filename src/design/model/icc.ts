/*
 * Print colors. Reads the tables of a CMYK profile and turns sRGB into real ink amounts, the way color engines
 * do it: relative to the paper, with the darkest ink matched to black so shadows keep their detail.
 */

export type Cmyk = [number, number, number, number];
type Rgb = [number, number, number];

/** A table of colors: curves going in, a grid that is read between its points, curves coming out. */
interface Lut { inputs: number; outputs: number; grid: number; before: Float64Array[]; clut: Float64Array; after: Float64Array[] }

export interface PrintProfile {
  bytes: Uint8Array;
  name: string;
  toCmyk: (r: number, g: number, b: number) => Cmyk;
  /** What these inks look like on a screen. */
  toRgb: (c: Cmyk) => Rgb;
  /** Only black ink, for gray and black in drawings and text: sharper, and no colored edges. */
  toBlack: (r: number, g: number, b: number) => number;
}

const curve = (t: Float64Array, v: number): number => {
  const at = Math.min(1, Math.max(0, v)) * (t.length - 1);
  const i = Math.min(t.length - 2, Math.floor(at));
  return t[i] + (t[i + 1] - t[i]) * (at - i);
};

/** Between the points of the grid, over every corner of the cell around it. */
function readLut(l: Lut, values: number[]): number[] {
  const low: number[] = [];
  const part: number[] = [];
  values.forEach((v, i) => {
    const at = curve(l.before[i], v) * (l.grid - 1);
    const k = Math.min(l.grid - 2, Math.max(0, Math.floor(at)));
    low.push(k);
    part.push(Math.min(1, Math.max(0, at - k)));
  });
  const out = new Array<number>(l.outputs).fill(0);
  for (let corner = 0; corner < 1 << l.inputs; corner++) {
    let weight = 1;
    let at = 0;
    for (let i = 0; i < l.inputs; i++) {
      const up = (corner >> i) & 1;
      weight *= up ? part[i] : 1 - part[i];
      at = at * l.grid + low[i] + up;
    }
    if (weight) for (let o = 0; o < l.outputs; o++) out[o] += weight * l.clut[at * l.outputs + o];
  }
  return out.map((v, o) => curve(l.after[o], v));
}

function parseLut(view: DataView, at: number): Lut {
  if (view.getUint32(at) !== 0x6d667432) throw new Error('icc-table'); // 'mft2'
  const [inputs, outputs, grid] = [view.getUint8(at + 8), view.getUint8(at + 9), view.getUint8(at + 10)];
  const [entries, exits] = [view.getUint16(at + 48), view.getUint16(at + 50)];
  let p = at + 52;
  const take = (n: number) => { const out = new Float64Array(n); for (let i = 0; i < n; i++, p += 2) out[i] = view.getUint16(p) / 65535; return out; };
  const before = Array.from({ length: inputs }, () => take(entries));
  const clut = take(grid ** inputs * outputs);
  return { inputs, outputs, grid, before, clut, after: Array.from({ length: outputs }, () => take(exits)) };
}

const D50 = [0.9642, 1, 0.8249];
const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
const g = (t: number): number => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
/** sRGB for the light profiles are made for (D50, Bradford). */
const xyzOf = (r: number, gr: number, b: number): Rgb => {
  const [R, G, B] = [toLinear(r), toLinear(gr), toLinear(b)];
  return [0.4360747 * R + 0.3850649 * G + 0.1430804 * B, 0.2225045 * R + 0.7168786 * G + 0.0606169 * B, 0.0139322 * R + 0.0971045 * G + 0.7141733 * B];
};
const rgbOf = ([x, y, z]: Rgb): Rgb => [
  3.1338561 * x - 1.6168667 * y - 0.4906146 * z, -0.9787684 * x + 1.9161415 * y + 0.033454 * z, 0.0719453 * x - 0.2289914 * y + 1.4052427 * z,
].map((v) => Math.min(1, Math.max(0, fromLinear(Math.max(0, v))))) as Rgb;
const labOf = (c: Rgb): Rgb => { const [x, y, z] = c.map((v, i) => f(v / D50[i])); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
const xyzOfLab = ([L, a, b]: Rgb): Rgb => { const y = (L + 16) / 116; return [g(y + a / 500) * D50[0], g(y) * D50[1], g(y - b / 200) * D50[2]]; };
// How version 2 profiles write Lab down.
const packLab = ([L, a, b]: Rgb): number[] => [(L / 100) * (65280 / 65535), ((a + 128) * 256) / 65535, ((b + 128) * 256) / 65535];
const unpackLab = ([L, a, b]: number[]): Rgb => [(L * 65535 / 65280) * 100, (a * 65535) / 256 - 128, (b * 65535) / 256 - 128];

export function readProfile(bytes: Uint8Array): PrintProfile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (word(36) !== 'acsp' || word(16) !== 'CMYK' || word(20) !== 'Lab ') throw new Error('icc-kind');
  const tags = new Map(Array.from({ length: view.getUint32(128) }, (_, i) => [word(132 + i * 12), view.getUint32(136 + i * 12)] as const));
  const table = (...names: string[]) => parseLut(view, tags.get(names.find((n) => tags.has(n))!)!);
  const [into, back] = [table('B2A1', 'B2A0'), table('A2B1', 'A2B0')];
  const inks = (lab: Rgb): Cmyk => readLut(into, packLab(lab)).map((v) => Math.min(1, Math.max(0, v))) as Cmyk;
  const seen = (c: Cmyk): Rgb => xyzOfLab(unpackLab(readLut(back, c)));
  // The darkest this paper gets. Black on the screen is matched to it, and everything above in proportion.
  const dark = seen(inks([0, 0, 0]))[1];
  const lift = (c: Rgb): Rgb => c.map((v, i) => v * (1 - dark) + D50[i] * dark) as Rgb;
  const drop = (c: Rgb): Rgb => c.map((v, i) => Math.max(0, (v - D50[i] * dark) / (1 - dark))) as Rgb;
  const grays = Array.from({ length: 101 }, (_, k) => labOf(drop(seen([0, 0, 0, k / 100])))[0]);
  const at = tags.get('desc');
  return {
    bytes,
    name: at === undefined ? 'CMYK' : String.fromCharCode(...bytes.subarray(at + 12, at + 12 + Math.max(0, view.getUint32(at + 8) - 1))),
    toCmyk: (r, gr, b) => inks(labOf(lift(xyzOf(r, gr, b)))),
    toRgb: (c) => rgbOf(drop(seen(c))),
    toBlack: (r, gr, b) => {
      const L = labOf(xyzOf(r, gr, b))[0];
      const i = grays.findIndex((v) => v <= L);
      if (i <= 0) return i < 0 ? 1 : 0;
      return (i - 1 + (grays[i - 1] - L) / (grays[i - 1] - grays[i] || 1)) / 100;
    },
  };
}

/** Gray, or so close to it that nobody means a color. */
export const isGray = (r: number, gr: number, b: number): boolean => Math.max(r, gr, b) - Math.min(r, gr, b) < 0.025;

/** A color of a shape or letter in ink. */
export function inkOf(p: PrintProfile, r: number, gr: number, b: number): Cmyk {
  return isGray(r, gr, b) ? [0, 0, 0, p.toBlack(r, gr, b)] : p.toCmyk(r, gr, b);
}

const STEPS = 33;
const cubes = new WeakMap<PrintProfile, Uint8Array>();
/** Every 33rd of red, green and blue worked out once, so a photo of millions of pixels takes a moment. */
function cubeOf(p: PrintProfile): Uint8Array {
  let cube = cubes.get(p);
  if (!cube) {
    cube = new Uint8Array(STEPS ** 3 * 4);
    let i = 0;
    for (let r = 0; r < STEPS; r++) for (let gr = 0; gr < STEPS; gr++) for (let b = 0; b < STEPS; b++) for (const v of p.toCmyk(r / 32, gr / 32, b / 32)) cube[i++] = Math.round(v * 255);
    cubes.set(p, cube);
  }
  return cube;
}

/** Pixels of three bytes into pixels of four. `skip` is how many bytes of the source go unused after each. */
export function pixelsToCmyk(p: PrintProfile, rgb: Uint8Array, skip = 0): Uint8Array<ArrayBuffer> {
  const cube = cubeOf(p);
  const count = Math.floor(rgb.length / (3 + skip));
  const out = new Uint8Array(count * 4);
  const low = new Uint8Array(256);
  const part = new Float32Array(256);
  for (let v = 0; v < 256; v++) { const at = (v / 255) * (STEPS - 1); low[v] = Math.min(STEPS - 2, Math.floor(at)); part[v] = at - low[v]; }
  let last = -1;
  for (let i = 0, s = 0; i < count; i++, s += 3 + skip) {
    const [r, gr, b] = [rgb[s], rgb[s + 1], rgb[s + 2]];
    const same = (r << 16) | (gr << 8) | b;
    const o = i * 4;
    // Flat areas are the same pixel over and over.
    if (same === last) { out[o] = out[o - 4]; out[o + 1] = out[o - 3]; out[o + 2] = out[o - 2]; out[o + 3] = out[o - 1]; continue; }
    last = same;
    const [fr, fg, fb] = [part[r], part[gr], part[b]];
    const at = ((low[r] * STEPS + low[gr]) * STEPS + low[b]) * 4;
    const [R, G, B] = [STEPS * STEPS * 4, STEPS * 4, 4];
    for (let k = 0; k < 4; k++) {
      const a = at + k;
      const near = (cube[a] * (1 - fb) + cube[a + B] * fb) * (1 - fg) + (cube[a + G] * (1 - fb) + cube[a + G + B] * fb) * fg;
      const far = (cube[a + R] * (1 - fb) + cube[a + R + B] * fb) * (1 - fg) + (cube[a + R + G] * (1 - fb) + cube[a + R + G + B] * fb) * fg;
      out[o + k] = Math.round(near * (1 - fr) + far * fr);
    }
  }
  return out;
}

export const PROOF_STEPS = 32;
/** How every color looks once printed, as a strip of 32 squares: blue goes from square to square, red across, green down. */
export function proofTable(p: PrintProfile): Uint8Array {
  const n = PROOF_STEPS;
  const out = new Uint8Array(n * n * n * 4);
  for (let b = 0; b < n; b++) for (let gr = 0; gr < n; gr++) for (let r = 0; r < n; r++) {
    const o = (gr * n * n + b * n + r) * 4;
    p.toRgb(inkOf(p, r / (n - 1), gr / (n - 1), b / (n - 1))).forEach((v, k) => { out[o + k] = Math.round(v * 255); });
    out[o + 3] = 255;
  }
  return out;
}
