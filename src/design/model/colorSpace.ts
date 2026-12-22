export interface OklchColor {
  /** Perceptual lightness 0..1 */
  l: number;
  /** Chroma 0..0.4 (sRGB max ~0.32, Display P3 up to ~0.37) */
  c: number;
  /** Hue angle in degrees 0..360 */
  h: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** Converts linear sRGB [0..1] to OKLab [L, a, b] (Björn Ottosson exact matrices). */
function linearSrgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

/** Converts OKLab [L, a, b] to unclamped linear sRGB [r, g, b]. */
function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}

/** Converts linear sRGB (possibly out-of-gamut) to linear Display P3 (D65). */
function linearSrgbToLinearP3(r: number, g: number, b: number): [number, number, number] {
  return [
    0.8224619687 * r + 0.1775380313 * g,
    0.0331941989 * r + 0.9668058011 * g,
    0.0170826307 * r + 0.0723974407 * g + 0.9105199286 * b,
  ];
}

function oklchToOklab({ l, c, h }: OklchColor): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  return [clamp01(l), Math.max(0, c) * Math.cos(rad), Math.max(0, c) * Math.sin(rad)];
}

/** True if the OKLCH color fits inside the standard sRGB gamut. */
export function isInSrgbGamut(color: OklchColor, eps = 0.0005): boolean {
  const [L, a, b] = oklchToOklab(color);
  const [r, g, bl] = oklabToLinearSrgb(L, a, b);
  return r >= -eps && r <= 1 + eps && g >= -eps && g <= 1 + eps && bl >= -eps && bl <= 1 + eps;
}

/** True if the OKLCH color fits inside the Display P3 gamut. */
export function isInP3Gamut(color: OklchColor, eps = 0.0005): boolean {
  const [L, a, b] = oklchToOklab(color);
  const [sr, sg, sb] = oklabToLinearSrgb(L, a, b);
  const [pr, pg, pb] = linearSrgbToLinearP3(sr, sg, sb);
  return pr >= -eps && pr <= 1 + eps && pg >= -eps && pg <= 1 + eps && pb >= -eps && pb <= 1 + eps;
}

/** Converts #RRGGBB hex to OKLCH. */
export function hexToOklch(hex: string): OklchColor {
  const clean = hex.replace(/^#/, '');
  const n = parseInt(clean.slice(0, 6), 16) || 0;
  const r = srgbToLinear(((n >> 16) & 255) / 255);
  const g = srgbToLinear(((n >> 8) & 255) / 255);
  const b = srgbToLinear((n & 255) / 255);
  const [L, a, bl] = linearSrgbToOklab(r, g, b);
  const C = Math.hypot(a, bl);
  const H = C < 1e-6 ? 0 : ((Math.atan2(bl, a) * 180) / Math.PI + 360) % 360;
  return {
    l: Math.round(clamp01(L) * 10000) / 10000,
    c: Math.round(C * 10000) / 10000,
    h: Math.round(H * 100) / 100,
  };
}

/** Converts OKLCH to #RRGGBB hex, smoothly gamut-mapping chroma into sRGB while preserving L and H. */
export function oklchToHex(color: OklchColor): string {
  const L = clamp01(color.l);
  const H = ((color.h % 360) + 360) % 360;
  let C = Math.max(0, color.c);
  if (L <= 0) return '#000000';
  if (L >= 1) return '#FFFFFF';

  if (!isInSrgbGamut({ l: L, c: C, h: H }, 0)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (isInSrgbGamut({ l: L, c: mid, h: H }, 0)) lo = mid;
      else hi = mid;
    }
    C = lo;
  }

  const [la, a, b] = oklchToOklab({ l: L, c: C, h: H });
  const [lr, lg, lb] = oklabToLinearSrgb(la, a, b);
  const toByte = (v: number) => Math.round(linearToSrgb(v) * 255).toString(16).padStart(2, '0');
  return `#${toByte(lr)}${toByte(lg)}${toByte(lb)}`.toUpperCase();
}

/** Converts OKLCH to Display P3 [r, g, b] in [0..1] (gamma-encoded, gamut-clamped to P3). */
export function oklchToDisplayP3(color: OklchColor): [number, number, number] {
  const L = clamp01(color.l);
  const H = ((color.h % 360) + 360) % 360;
  let C = Math.max(0, color.c);
  if (!isInP3Gamut({ l: L, c: C, h: H }, 0)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (isInP3Gamut({ l: L, c: mid, h: H }, 0)) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  const [la, a, b] = oklchToOklab({ l: L, c: C, h: H });
  const [sr, sg, sb] = oklabToLinearSrgb(la, a, b);
  const [pr, pg, pb] = linearSrgbToLinearP3(sr, sg, sb);
  return [linearToSrgb(pr), linearToSrgb(pg), linearToSrgb(pb)];
}

/** Formats as CSS `oklch(L C H)` or `oklch(L C H / A)`. */
export function formatOklch(color: OklchColor, alpha = 1): string {
  const l = Math.round(clamp01(color.l) * 1000) / 1000;
  const c = Math.round(Math.max(0, color.c) * 1000) / 1000;
  const h = Math.round((((color.h % 360) + 360) % 360) * 10) / 10;
  if (alpha < 1) {
    const a = Math.round(clamp01(alpha) * 1000) / 1000;
    return `oklch(${l} ${c} ${h} / ${a})`;
  }
  return `oklch(${l} ${c} ${h})`;
}

/** Formats as CSS `color(display-p3 r g b)` or `color(display-p3 r g b / a)`. */
export function formatDisplayP3(color: OklchColor, alpha = 1): string {
  const [r, g, b] = oklchToDisplayP3(color).map((v) => Math.round(v * 10000) / 10000);
  if (alpha < 1) {
    const a = Math.round(clamp01(alpha) * 1000) / 1000;
    return `color(display-p3 ${r} ${g} ${b} / ${a})`;
  }
  return `color(display-p3 ${r} ${g} ${b})`;
}

/** Parses `oklch(0.62 0.21 260)`, `oklch(62% 0.21 260deg)`, or `0.62 0.21 260`. */
export function parseOklch(text: string): OklchColor | null {
  const cleaned = text.trim().replace(/^oklch\(/i, '').replace(/\)$/, '').split('/')[0].trim();
  const parts = cleaned.split(/[\s,]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const parseL = (s: string): number => (s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s));
  const parseH = (s: string): number => {
    if (s.endsWith('turn')) return parseFloat(s) * 360;
    if (s.endsWith('rad')) return (parseFloat(s) * 180) / Math.PI;
    return parseFloat(s);
  };
  const l = parseL(parts[0]);
  const c = parseFloat(parts[1]);
  const h = parseH(parts[2]);
  if (!Number.isFinite(l) || !Number.isFinite(c) || !Number.isFinite(h)) return null;
  if (l < 0 || l > 1 || c < 0 || c > 0.5) return null;
  return { l, c, h: ((h % 360) + 360) % 360 };
}

/** Detects whether the current browser + display supports wide-gamut Display P3 colors. */
export function supportsDisplayP3(): boolean {
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || !CSS.supports) return false;
  return CSS.supports('color', 'color(display-p3 1 0 0)') && (window.matchMedia?.('(color-gamut: p3)').matches ?? false);
}
