import {
  buildGoogleFontsCssUrl,
  parseFontsourceCatalog,
  parseGoogleFontsCss,
  SCRIPT_FALLBACK_FONTS,
  type FontFamily,
  type ScriptKind,
} from '../model/fontCatalog';
import type { CustomFontRecord } from '../model/customFonts';
import { localImages } from '../localDb';

export type { FontFamily, ScriptKind };

/**
 * Open-licensed default fonts that ship with the app (23 bundled families).
 * Full Google Fonts catalog (~1,900+ families) is loaded once on demand, cached locally,
 * and individual font binaries are only downloaded when a design uses them.
 */
const urls = import.meta.glob<string>(
  '../../../node_modules/@fontsource-variable/*/files/*-{latin,latin-ext}-wght-{normal,italic}.woff2',
  { query: '?url', import: 'default', eager: true },
);

/** Complete files from the makers (OFL, see `../fonts/OFL.txt`), for their swashes, alternates and ornaments. Only fetched when used. */
const fullUrls = import.meta.glob<string>('../fonts/*.woff2', { query: '?url', import: 'default', eager: true });
const full = (name: string, slug: string, kind: FontFamily['kind'], min = 400, max = 400, italic = false): FontFamily =>
  ({ name, slug, min, max, kind, variable: max > min, weights: max > min ? undefined : [min], bundled: true, full: true, italic });

export const FONTS: FontFamily[] = [
  { name: 'Archivo', slug: 'archivo', min: 100, max: 900, kind: 'sans', variable: true, bundled: true, italic: true },
  { name: 'Bricolage Grotesque', slug: 'bricolage-grotesque', min: 200, max: 800, kind: 'sans', variable: true, bundled: true, italic: false },
  { name: 'Caveat', slug: 'caveat', min: 400, max: 700, kind: 'hand', variable: true, bundled: true, italic: false },
  { name: 'DM Sans', slug: 'dm-sans', min: 100, max: 1000, kind: 'sans', variable: true, bundled: true, italic: true },
  { name: 'Fraunces', slug: 'fraunces', min: 100, max: 900, kind: 'serif', variable: true, bundled: true, italic: true },
  { name: 'Instrument Sans', slug: 'instrument-sans', min: 400, max: 700, kind: 'sans', variable: true, bundled: true, italic: true },
  { name: 'Inter', slug: 'inter', min: 100, max: 900, kind: 'sans', variable: true, bundled: true, italic: true },
  { name: 'JetBrains Mono', slug: 'jetbrains-mono', min: 100, max: 800, kind: 'mono', variable: true, bundled: true, italic: true },
  { name: 'Lora', slug: 'lora', min: 400, max: 700, kind: 'serif', variable: true, bundled: true, italic: true },
  { name: 'Manrope', slug: 'manrope', min: 200, max: 800, kind: 'sans', variable: true, bundled: true, italic: false },
  { name: 'Outfit', slug: 'outfit', min: 100, max: 900, kind: 'sans', variable: true, bundled: true, italic: false },
  { name: 'Playfair Display', slug: 'playfair-display', min: 400, max: 900, kind: 'serif', variable: true, bundled: true, italic: true },
  { name: 'Plus Jakarta Sans', slug: 'plus-jakarta-sans', min: 200, max: 800, kind: 'sans', variable: true, bundled: true, italic: true },
  { name: 'Space Grotesk', slug: 'space-grotesk', min: 300, max: 700, kind: 'sans', variable: true, bundled: true, italic: false },
  { name: 'Syne', slug: 'syne', min: 400, max: 800, kind: 'sans', variable: true, bundled: true, italic: false },
  full('Allura', 'allura', 'hand'),
  full('Cormorant', 'cormorant', 'serif', 300, 700, true),
  full('EB Garamond', 'eb-garamond', 'serif', 400, 800, true),
  full('Great Vibes', 'great-vibes', 'hand'),
  full('Italianno', 'italianno', 'hand'),
  full('Luxurious Script', 'luxurious-script', 'hand'),
  full('Style Script', 'style-script', 'hand'),
  full('WindSong', 'windsong', 'hand'),
];

export const FALLBACK_FONT = 'Inter';

const CATALOG_CACHE_KEY = 'beruang:gfonts-catalog:v1';
const CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8_000;

let catalogCache: FontFamily[] | null = null;
let catalogPromise: Promise<FontFamily[]> | null = null;
const byName = new Map<string, FontFamily>(FONTS.map((f) => [f.name.toLowerCase(), f]));
const bufferCache = new Map<string, Promise<ArrayBuffer>>();
const customFontsMap = new Map<string, CustomFontRecord>();

/** Registers space-scoped uploaded custom fonts so Skia, FontPicker, and fontkit treat them like native fonts. */
export function registerCustomFonts(fonts: CustomFontRecord[]): void {
  customFontsMap.clear();
  for (const f of fonts) {
    customFontsMap.set(f.family.toLowerCase(), f);
  }
}

export function getCustomFonts(): CustomFontRecord[] {
  return [...customFontsMap.values()].sort((a, b) => a.family.localeCompare(b.family));
}

export function findCustomFont(name: string): CustomFontRecord | undefined {
  return customFontsMap.get(name.toLowerCase());
}

function mergeIntoIndex(list: FontFamily[]): FontFamily[] {
  const merged = new Map<string, FontFamily>();
  for (const f of list) merged.set(f.name.toLowerCase(), f);
  // Keep bundled flags/specs authoritative for the bundled fonts
  for (const b of FONTS) merged.set(b.name.toLowerCase(), { ...merged.get(b.name.toLowerCase()), ...b, bundled: true });
  for (const [k, v] of merged) byName.set(k, v);
  return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function readCachedCatalog(): FontFamily[] | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; fonts?: FontFamily[] };
    if (!parsed?.savedAt || !Array.isArray(parsed.fonts) || Date.now() - parsed.savedAt > CATALOG_TTL_MS) return null;
    return mergeIntoIndex(parsed.fonts);
  } catch {
    return null;
  }
}

function writeCachedCatalog(fonts: FontFamily[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    // Strip subsets to keep localStorage footprint compact (~95 KB)
    const compact = fonts.map(({ subsets: _s, ...rest }) => rest);
    localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), fonts: compact }));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

async function fetchWithTimeout(url: string, ms = FETCH_TIMEOUT_MS): Promise<Response> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  try {
    return await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Loads the full Google Fonts catalog once and caches it in memory + localStorage. Never throws. */
export async function loadGoogleFontsCatalog(): Promise<FontFamily[]> {
  if (catalogCache) return catalogCache;
  const fromStorage = readCachedCatalog();
  if (fromStorage) {
    catalogCache = fromStorage;
    return fromStorage;
  }
  if (catalogPromise) return catalogPromise;
  catalogPromise = (async () => {
    try {
      const res = await fetchWithTimeout('https://api.fontsource.org/v1/fonts', 9_000);
      if (!res.ok) return FONTS;
      const parsed = parseFontsourceCatalog(await res.json());
      if (!parsed.length) return FONTS;
      const merged = mergeIntoIndex(parsed);
      catalogCache = merged;
      writeCachedCatalog(merged);
      return merged;
    } catch {
      return FONTS;
    } finally {
      catalogPromise = null;
    }
  })();
  return catalogPromise;
}

/** Synchronous lookup over uploaded custom fonts + bundled fonts + any cached Google Fonts catalog. */
export const findFont = (name: string): FontFamily | undefined => {
  const custom = findCustomFont(name);
  if (custom) {
    return {
      name: custom.family,
      slug: custom.id,
      min: 100,
      max: 900,
      kind: 'sans',
      variable: true,
      bundled: false,
      italic: true,
    };
  }
  if (!catalogCache) {
    const stored = readCachedCatalog();
    if (stored) catalogCache = stored;
  }
  return byName.get(name.toLowerCase());
};

const bundledUrl = (slug: string, subset: string, italic: boolean): string | undefined =>
  (subset === 'latin' ? fullUrls[`../fonts/${slug}${italic ? '-italic' : ''}.woff2`] : undefined)
  ?? urls[`../../../node_modules/@fontsource-variable/${slug}/files/${slug}-${subset}-wght-${italic ? 'italic' : 'normal'}.woff2`];

export const isBundledFont = (name: string): boolean => Boolean(FONTS.find((f) => f.name === name) || findCustomFont(name));

export const hasItalic = (name: string): boolean => {
  const font = findFont(name);
  if (!font) return true; // Unknown Google Font: allow trying italic, engine gracefully falls back if absent
  if (font.bundled) return !!bundledUrl(font.slug, 'latin', true);
  return font.italic !== false;
};

/** The name a font is registered under, both in the engine and (for the text box) in the page. */
export const fontAlias = (name: string, italic: boolean, weight?: number): string => {
  const needsWeight = weight !== undefined && !isBundledFont(name);
  const w = needsWeight ? ` ${Math.min(1000, Math.max(100, Math.round(weight / 100) * 100 || 400))}` : '';
  return `Design ${name}${w}${italic ? ' Italic' : ''}`;
};

export interface FetchedFontFace {
  bytes: ArrayBuffer;
  weight: string;
  style: string;
  unicodeRange?: string;
}

function fetchBinary(url: string): Promise<ArrayBuffer> {
  let cached = bufferCache.get(url);
  if (!cached) {
    cached = fetchWithTimeout(url, 10_000).then((res) => {
      if (!res.ok) throw new Error(`Font fetch failed (${res.status})`);
      return res.arrayBuffer();
    });
    cached.catch(() => bufferCache.delete(url));
    bufferCache.set(url, cached);
  }
  return cached;
}

async function fetchGoogleCssFaces(
  family: string,
  opts: { weight?: number; minWeight?: number; maxWeight?: number; italic?: boolean; variable?: boolean; text?: string },
  preferredSubsets?: Set<string>,
): Promise<FetchedFontFace[]> {
  const tryUrls = [buildGoogleFontsCssUrl(family, opts)];
  // Fallback without exact weight/italic if Google Fonts rejects a requested axis/weight with 400
  if (opts.weight !== undefined || opts.italic || opts.variable) {
    tryUrls.push(buildGoogleFontsCssUrl(family, { text: opts.text }));
  }

  let rules: ReturnType<typeof parseGoogleFontsCss> = [];
  for (const cssUrl of tryUrls) {
    try {
      const res = await fetchWithTimeout(cssUrl, FETCH_TIMEOUT_MS);
      if (!res.ok) continue;
      rules = parseGoogleFontsCss(await res.text());
      if (rules.length) break;
    } catch {
      // Try next fallback URL or return empty cleanly.
    }
  }
  if (!rules.length) return [];

  let chosen = rules;
  if (preferredSubsets && rules.some((r) => r.subset)) {
    const filtered = rules.filter((r) => !r.subset || preferredSubsets.has(r.subset));
    if (filtered.length) chosen = filtered;
  }
  // Cap per-request binary fetches so unsubsetted mega-fonts never blow bandwidth
  chosen = chosen.slice(0, 8);

  const loaded = await Promise.all(
    chosen.map(async (rule): Promise<FetchedFontFace | null> => {
      try {
        const bytes = await fetchBinary(rule.url);
        return { bytes, weight: rule.weight, style: rule.style, unicodeRange: rule.unicodeRange };
      } catch {
        return null;
      }
    }),
  );
  return loaded.filter((f): f is FetchedFontFace => f !== null);
}

/** Fetches font files for an uploaded custom font, bundled font, OR any Google Font on demand. Never throws. */
export async function fetchFontFaces(name: string, italic: boolean, weight = 400): Promise<FetchedFontFace[]> {
  const custom = findCustomFont(name);
  if (custom) {
    try {
      const localBlob = await localImages.get(`font:${custom.id}`).catch(() => undefined);
      let bytes: ArrayBuffer | null = localBlob ? await localBlob.arrayBuffer() : null;
      if (!bytes && custom.url) {
        bytes = await fetchBinary(custom.url);
      }
      if (bytes) {
        return [{ bytes, weight: '100 900', style: italic ? 'italic' : 'normal' }];
      }
    } catch {
      return [];
    }
    return [];
  }
  const bundled = FONTS.find((f) => f.name === name);
  if (bundled) {
    const files = ['latin', 'latin-ext']
      .map((s) => ({ subset: s, url: bundledUrl(bundled.slug, s, italic) }))
      .filter((x): x is { subset: string; url: string } => !!x.url);
    const loaded = await Promise.all(
      files.map(async (f): Promise<FetchedFontFace | null> => {
        try {
          const bytes = await fetchBinary(f.url);
          return {
            bytes,
            weight: `${bundled.min} ${bundled.max}`,
            style: italic ? 'italic' : 'normal',
            ...(f.subset === 'latin-ext' ? { unicodeRange: 'U+0100-02BA, U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20C0' } : {}),
          };
        } catch {
          return null;
        }
      }),
    );
    return loaded.filter((f): f is FetchedFontFace => f !== null);
  }

  const meta = findFont(name);
  const clampedWeight = meta ? Math.min(meta.max, Math.max(meta.min, weight)) : weight;
  const preferred = new Set(['latin', 'latin-ext', 'arabic', 'devanagari', 'thai', 'vietnamese', 'cyrillic', 'greek']);
  return fetchGoogleCssFaces(
    name,
    {
      weight: clampedWeight,
      minWeight: meta?.min,
      maxWeight: meta?.max,
      italic: italic && (meta ? meta.italic !== false : true),
      variable: Boolean(meta?.variable),
    },
    preferred,
  );
}

/** Backwards-compatible helper returning raw ArrayBuffers (used by `glyphs.ts`). */
export async function fetchFont(name: string, italic: boolean, weight = 400): Promise<ArrayBuffer[]> {
  const faces = await fetchFontFaces(name, italic, weight);
  return faces.map((f) => f.bytes);
}

/** Fetches a fallback font for emoji or non-Latin scripts (Arabic, CJK, Devanagari, Thai). */
export async function fetchScriptFallback(script: ScriptKind, textSubset?: string): Promise<FetchedFontFace[]> {
  const spec = SCRIPT_FALLBACK_FONTS[script];
  if (!spec) return [];
  if (spec.subsetText) {
    if (!textSubset) return [];
    const faces = await fetchGoogleCssFaces(spec.family, spec.weights
      ? { variable: true, minWeight: spec.weights[0], maxWeight: spec.weights[1], text: textSubset }
      : { weight: script === 'emoji' ? undefined : 400, text: textSubset });
    // Secondary fallback to monochrome Noto Emoji if Noto Color Emoji fails
    if (!faces.length && script === 'emoji') {
      return fetchGoogleCssFaces('Noto Emoji', { weight: 400, text: textSubset });
    }
    return faces;
  }
  const subsetName = script === 'arabic' ? 'arabic' : script === 'devanagari' ? 'devanagari' : 'thai';
  const [regular, bold] = await Promise.all([
    fetchGoogleCssFaces(spec.family, { weight: 400 }, new Set([subsetName])),
    fetchGoogleCssFaces(spec.family, { weight: 700 }, new Set([subsetName])),
  ]);
  return [...regular, ...bold];
}
