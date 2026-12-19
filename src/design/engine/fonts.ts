/**
 * Open-licensed fonts that ship with the app. Only their addresses are in the bundle;
 * a font is downloaded the first time a design uses it.
 */
const urls = import.meta.glob<string>(
  '../../../node_modules/@fontsource-variable/*/files/*-{latin,latin-ext}-wght-{normal,italic}.woff2',
  { query: '?url', import: 'default', eager: true },
);

export interface FontFamily { name: string; slug: string; min: number; max: number; kind: 'sans' | 'serif' | 'mono' | 'hand' }

export const FONTS: FontFamily[] = [
  { name: 'Archivo', slug: 'archivo', min: 100, max: 900, kind: 'sans' },
  { name: 'Bricolage Grotesque', slug: 'bricolage-grotesque', min: 200, max: 800, kind: 'sans' },
  { name: 'Caveat', slug: 'caveat', min: 400, max: 700, kind: 'hand' },
  { name: 'DM Sans', slug: 'dm-sans', min: 100, max: 1000, kind: 'sans' },
  { name: 'Fraunces', slug: 'fraunces', min: 100, max: 900, kind: 'serif' },
  { name: 'Instrument Sans', slug: 'instrument-sans', min: 400, max: 700, kind: 'sans' },
  { name: 'Inter', slug: 'inter', min: 100, max: 900, kind: 'sans' },
  { name: 'JetBrains Mono', slug: 'jetbrains-mono', min: 100, max: 800, kind: 'mono' },
  { name: 'Lora', slug: 'lora', min: 400, max: 700, kind: 'serif' },
  { name: 'Manrope', slug: 'manrope', min: 200, max: 800, kind: 'sans' },
  { name: 'Outfit', slug: 'outfit', min: 100, max: 900, kind: 'sans' },
  { name: 'Playfair Display', slug: 'playfair-display', min: 400, max: 900, kind: 'serif' },
  { name: 'Plus Jakarta Sans', slug: 'plus-jakarta-sans', min: 200, max: 800, kind: 'sans' },
  { name: 'Space Grotesk', slug: 'space-grotesk', min: 300, max: 700, kind: 'sans' },
  { name: 'Syne', slug: 'syne', min: 400, max: 800, kind: 'sans' },
];

export const FALLBACK_FONT = 'Inter';

export const findFont = (name: string): FontFamily | undefined => FONTS.find((f) => f.name === name);

const fontUrl = (slug: string, subset: string, italic: boolean): string | undefined =>
  urls[`../../../node_modules/@fontsource-variable/${slug}/files/${slug}-${subset}-wght-${italic ? 'italic' : 'normal'}.woff2`];

export const hasItalic = (name: string): boolean => {
  const font = findFont(name);
  return !!font && !!fontUrl(font.slug, 'latin', true);
};

/** The name a font is registered under, both in the engine and (for the text box) in the page. */
export const fontAlias = (name: string, italic: boolean): string => `Design ${name}${italic ? ' Italic' : ''}`;

export async function fetchFont(name: string, italic: boolean): Promise<ArrayBuffer[]> {
  const font = findFont(name);
  if (!font) return [];
  const files = ['latin', 'latin-ext'].map((s) => fontUrl(font.slug, s, italic)).filter((u): u is string => !!u);
  return Promise.all(files.map(async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Font ${name} could not be loaded`);
    return res.arrayBuffer();
  }));
}
