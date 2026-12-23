import * as fontkit from 'fontkit';
import type { TextStyle, VectorPath } from '../model/types';
import { AXIS_LABELS, type FontAxisMeta, type FontTypographyInfo } from '../model/typography';
import { boundsOfPaths, fromPathText } from '../model/vector';
import { choiceCounts, choicesFor } from './alternates';
import { FALLBACK_FONT, fetchFont, hasItalic, isBundledFont } from './fonts';

/* Reads letter shapes and OpenType/variable-font metadata out of font files. */

type VariationAxisSpec = { name?: string; min?: number; default?: number; max?: number };
type Font = {
  familyName?: string | null;
  subfamilyName?: string | null;
  getName?: (key: string, lang?: string) => string | null;
  unitsPerEm: number;
  hasGlyphForCodePoint: (c: number) => boolean;
  getGlyph: (id: number) => { path: { toSVG: () => string } };
  getVariation?: (axes: Record<string, number>) => Font;
  variationAxes?: Record<string, VariationAxisSpec>;
  availableFeatures?: string[];
  GSUB?: Parameters<typeof choicesFor>[0];
  glyphForCodePoint: (c: number) => { id: number };
};
const files = new Map<string, Promise<Font[]>>();
const cut = new WeakMap<Font, Map<string, Font>>();
const typoCache = new Map<string, Promise<FontTypographyInfo>>();

function open(family: string, italic: boolean, weight = 400): Promise<Font[]> {
  const key = `${family}|${italic}|${isBundledFont(family) ? 0 : weight}`;
  let found = files.get(key);
  if (!found) {
    found = fetchFont(family, italic, weight).then((all) => all.map((bytes) => fontkit.create(new Uint8Array(bytes) as never) as unknown as Font));
    found.catch(() => files.delete(key));
    files.set(key, found);
  }
  return found;
}

/** Reads available OpenType features, stylistic sets (ss01-ss20), and variable font axes for a font family. */
export function inspectFontTypography(family: string, italic: boolean, weight = 400): Promise<FontTypographyInfo> {
  const key = `${family}|${italic && hasItalic(family)}|${isBundledFont(family) ? 0 : weight}`;
  let pending = typoCache.get(key);
  if (!pending) {
    pending = open(family, italic && hasItalic(family), weight)
      .then((fonts) => {
        const featureSet = new Set<string>();
        const axisMap = new Map<string, FontAxisMeta>();
        const choices: Record<string, number> = {};
        for (const f of fonts) {
          for (const feat of f.availableFeatures ?? []) featureSet.add(feat);
          try { Object.assign(choices, choiceCounts(f.GSUB)); } catch { /* A damaged table only costs the numbers. */ }
          for (const [tag, spec] of Object.entries(f.variationAxes ?? {})) {
            if (tag.length !== 4 || axisMap.has(tag)) continue;
            const min = typeof spec?.min === 'number' ? spec.min : 0;
            const max = typeof spec?.max === 'number' ? spec.max : 1000;
            const def = typeof spec?.default === 'number' ? spec.default : min;
            if (max > min) {
              axisMap.set(tag, {
                tag,
                name: spec?.name || AXIS_LABELS[tag] || tag,
                min,
                default: def,
                max,
              });
            }
          }
        }
        const features = [...featureSet].sort();
        const stylisticSets = features
          .map((t) => /^ss(\d{2})$/.exec(t))
          .filter((m): m is RegExpExecArray => !!m)
          .map((m) => Number(m[1]))
          .filter((n) => n >= 1 && n <= 20)
          .sort((a, b) => a - b);
        return { features, stylisticSets, axes: [...axisMap.values()], choices };
      })
      .catch(() => ({ features: [], stylisticSets: [], axes: [] }));
    typoCache.set(key, pending);
  }
  return pending;
}

/**
 * The name a font file gives itself, like "Brand Display Bold". Regular and bold are separate files
 * here, so the style is part of the name unless the file holds all weights. Null when it has no name.
 */
export function readFontName(bytes: Uint8Array): string | null {
  try {
    const font = fontkit.create(bytes as never) as unknown as Font;
    const name = (key: string) => { try { return font.getName?.(key) ?? null; } catch { return null; } };
    const family = (name('preferredFamily') || font.familyName || '').trim();
    if (!family) return null;
    const style = (name('preferredSubfamily') || font.subfamilyName || '').trim();
    const variable = Object.keys(font.variationAxes ?? {}).length > 0;
    return variable || !style || /^(regular|normal|book|roman)$/i.test(style) || family.toLowerCase().endsWith(style.toLowerCase()) ? family : `${family} ${style}`;
  } catch {
    return null;
  }
}

export interface GlyphShape { tag: string; value: number; path: string; box: [number, number, number, number] }

/** Every shape the font has for one character, the normal one first. */
export async function glyphShapes(style: TextStyle, character: number): Promise<GlyphShape[]> {
  const fonts = await open(style.fontFamily, style.italic && hasItalic(style.fontFamily), style.fontWeight);
  const font = fonts.find((f) => f.hasGlyphForCodePoint(character));
  if (!font) return [];
  const base = font.glyphForCodePoint(character).id;
  const drawn = (glyph: number, tag: string, value: number): GlyphShape | null => {
    const path = font.getGlyph(glyph).path.toSVG();
    if (!path) return null;
    const b = boundsOfPaths(fromPathText(path));
    return { tag, value, path, box: [b.x, b.y, b.width, b.height] };
  };
  const all = [drawn(base, '', 0), ...choicesFor(font.GSUB, base).map((c) => drawn(c.glyph, c.tag, c.value))];
  return all.filter((g): g is GlyphShape => !!g);
}

const parsedFiles = new WeakMap<ArrayBuffer, Font | null>();
function parsed(bytes: ArrayBuffer): Font | null {
  let font = parsedFiles.get(bytes);
  if (font === undefined) {
    try { font = fontkit.create(new Uint8Array(bytes) as never) as unknown as Font; } catch { font = null; }
    parsedFiles.set(bytes, font);
  }
  return font;
}

/** The glyph Skia chose for a character, from the same file it took it from. */
export async function openGlyphs(style: TextStyle, character: number, glyph: number, others: ArrayBuffer[] = []): Promise<{ unitsPerEm: number; paths: VectorPath[] } | null> {
  const own = await open(style.fontFamily, style.italic && hasItalic(style.fontFamily), style.fontWeight);
  const font = own.find((f) => f.hasGlyphForCodePoint(character)) ?? (await open(FALLBACK_FONT, false)).find((f) => f.hasGlyphForCodePoint(character)) ?? others.map(parsed).find((f) => f?.hasGlyphForCodePoint(character));
  // The same number in another font is another letter. Rather no outline at all than a wrong one.
  if (!font) return /[\s\p{C}]/u.test(String.fromCodePoint(character)) ? { unitsPerEm: 1000, paths: [] } : null;
  let variant = font;
  if (font.variationAxes && typeof font.getVariation === 'function') {
    const coords: Record<string, number> = {};
    if ('wght' in font.variationAxes) coords.wght = style.fontAxes?.wght ?? style.fontWeight;
    for (const [tag, val] of Object.entries(style.fontAxes ?? {})) {
      if (tag in font.variationAxes && Number.isFinite(val)) coords[tag] = val;
    }
    const vKey = JSON.stringify(coords);
    if (Object.keys(coords).length > 0) {
      const cache = cut.get(font) ?? new Map<string, Font>();
      cut.set(font, cache);
      variant = cache.get(vKey) ?? font.getVariation(coords);
      cache.set(vKey, variant);
    }
  }
  return { unitsPerEm: font.unitsPerEm, paths: fromPathText(variant.getGlyph(glyph).path.toSVG()) };
}
