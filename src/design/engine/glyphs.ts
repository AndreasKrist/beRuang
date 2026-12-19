import * as fontkit from 'fontkit';
import type { TextStyle, VectorPath } from '../model/types';
import { fromPathText } from '../model/vector';
import { FALLBACK_FONT, fetchFont, hasItalic } from './fonts';

/* Reads letter shapes out of font files. Large, so it only loads when text is turned into shapes. */

type Font = { unitsPerEm: number; hasGlyphForCodePoint: (c: number) => boolean; getGlyph: (id: number) => { path: { toSVG: () => string } }; getVariation: (axes: Record<string, number>) => Font };
const files = new Map<string, Promise<Font[]>>();
const cut = new WeakMap<Font, Map<number, Font>>();

function open(family: string, italic: boolean): Promise<Font[]> {
  const key = `${family}|${italic}`;
  let found = files.get(key);
  if (!found) {
    found = fetchFont(family, italic).then((all) => all.map((bytes) => fontkit.create(new Uint8Array(bytes) as never) as unknown as Font));
    found.catch(() => files.delete(key));
    files.set(key, found);
  }
  return found;
}

/** The glyph Skia chose for a character, from the same file it took it from. */
export async function openGlyphs(style: TextStyle, character: number, glyph: number): Promise<{ unitsPerEm: number; paths: VectorPath[] } | null> {
  const own = await open(style.fontFamily, style.italic && hasItalic(style.fontFamily));
  const font = own.find((f) => f.hasGlyphForCodePoint(character)) ?? (await open(FALLBACK_FONT, false)).find((f) => f.hasGlyphForCodePoint(character)) ?? own[0];
  if (!font) return null;
  const weights = cut.get(font) ?? new Map<number, Font>();
  cut.set(font, weights);
  const weight = weights.get(style.fontWeight) ?? font.getVariation({ wght: style.fontWeight });
  weights.set(style.fontWeight, weight);
  return { unitsPerEm: font.unitsPerEm, paths: fromPathText(weight.getGlyph(glyph).path.toSVG()) };
}
