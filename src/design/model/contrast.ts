import type { TextCase } from './types.ts';

/*
 * WCAG 2.1 color contrast calculations and deterministic text-case transformation.
 * Pure TypeScript — zero React/DOM/CanvasKit imports.
 */

export interface ContrastResult {
  ratio: number;
  aa: boolean;
  aaa: boolean;
  aaLarge: boolean;
}

function parseRgba(hex: string): [number, number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(clean)) return null;
  const n = parseInt(clean.slice(0, 6), 16);
  const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) / 255 : 1;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}

function toHex(r: number, g: number, b: number): string {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

/** Alpha-composites `fgHex` (with optional `opacity` 0..1) over an opaque `bgHex` backdrop. */
export function compositeHex(fgHex: string, bgHex: string, opacity = 1): string | null {
  const fg = parseRgba(fgHex);
  const bg = parseRgba(bgHex);
  if (!fg || !bg) return null;
  const a = Math.max(0, Math.min(1, fg[3] * opacity));
  if (a >= 1) return toHex(fg[0], fg[1], fg[2]);
  return toHex(
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  );
}

function luminance([r, g, b]: [number, number, number]): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** Computes WCAG 2.1 contrast ratio between foreground and background `#RRGGBB` colors. */
export function contrastRatio(fgHex: string, bgHex: string): ContrastResult | null {
  const fg = parseRgba(fgHex);
  const bg = parseRgba(bgHex);
  if (!fg || !bg) return null;
  const l1 = luminance([fg[0], fg[1], fg[2]]);
  const l2 = luminance([bg[0], bg[1], bg[2]]);
  const ratio = Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  return {
    ratio,
    aa: ratio >= 4.5,
    aaa: ratio >= 7,
    aaLarge: ratio >= 3,
  };
}

/** Computes the worst-case (lowest) WCAG contrast ratio across multiple background colors (e.g. gradient stops). */
export function worstContrastRatio(fgHex: string, bgHexes: string[]): { bg: string; result: ContrastResult } | null {
  let worst: { bg: string; result: ContrastResult } | null = null;
  for (const raw of bgHexes) {
    const res = contrastRatio(fgHex, raw);
    if (!res) continue;
    const normalized = raw.slice(0, 7).toLowerCase();
    if (!worst || res.ratio < worst.result.ratio) {
      worst = { bg: normalized, result: res };
    }
  }
  return worst;
}

/** Transforms string according to a TextStyle's `textCase` setting. */
export function applyTextCase(text: string, textCase?: TextCase): string {
  if (!textCase || textCase === 'none') return text;
  if (textCase === 'upper') return text.toUpperCase();
  if (textCase === 'lower') return text.toLowerCase();
  return text.replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
}
