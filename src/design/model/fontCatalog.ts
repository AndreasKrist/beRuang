/**
 * Pure TypeScript Google Fonts catalog helpers, Unicode script/emoji detection,
 * and CSS2 URL/parser utilities. Zero DOM/Vite/CanvasKit imports so unit tests
 * can exercise every rule directly in Node.
 */

export type FontKind = 'sans' | 'serif' | 'mono' | 'hand' | 'display';

export interface FontFamily {
  name: string;
  slug: string;
  min: number;
  max: number;
  kind: FontKind;
  weights?: number[];
  italic?: boolean;
  variable?: boolean;
  bundled?: boolean;
  /** The complete font from its makers, with the swashes and alternates that Google's web files leave out. */
  full?: boolean;
  subsets?: string[];
}

export type ScriptKind = 'emoji' | 'arabic' | 'cjk-jp' | 'cjk-kr' | 'cjk-sc' | 'devanagari' | 'thai' | SignFont;
/** Arrows, stars, shapes and other signs. No single font has them all, so several are asked, the one that fits text best first. */
export type SignFont = 'signs-text' | 'signs-shapes' | 'signs-more' | 'signs-math';
export const SIGN_FONTS: SignFont[] = ['signs-text', 'signs-shapes', 'signs-more', 'signs-math'];

export interface ScriptFallbackSpec {
  family: string;
  /** True for large scripts (emoji, CJK) where Google Fonts `&text=` subsetting keeps downloads tiny. */
  subsetText: boolean;
  rtl?: boolean;
  /** A variable font, from this weight to that one. */
  weights?: [number, number];
}

export const SCRIPT_FALLBACK_FONTS: Record<ScriptKind, ScriptFallbackSpec> = {
  emoji: { family: 'Noto Color Emoji', subsetText: true },
  arabic: { family: 'Noto Sans Arabic', subsetText: false, rtl: true },
  'cjk-jp': { family: 'Noto Sans JP', subsetText: true },
  'cjk-kr': { family: 'Noto Sans KR', subsetText: true },
  'cjk-sc': { family: 'Noto Sans SC', subsetText: true },
  devanagari: { family: 'Noto Sans Devanagari', subsetText: false },
  thai: { family: 'Noto Sans Thai', subsetText: false },
  'signs-text': { family: 'Inter', subsetText: true, weights: [100, 900] },
  'signs-shapes': { family: 'Noto Sans Symbols 2', subsetText: true },
  'signs-more': { family: 'Noto Sans Symbols', subsetText: true },
  'signs-math': { family: 'Noto Sans Math', subsetText: true },
};

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u;
/** Drawn as text unless the next character asks for the colored picture. */
const ARROW_RE = /[\u2190-\u21FF\u2934\u2935\u2B05-\u2B07]/;
const SIGN_RE = /[\u2070-\u209F\u20D0-\u20FF\u2100-\u2BFF\u2E00-\u2E7F\uA700-\uA71F\u{1D400}-\u{1D7FF}\u{1F100}-\u{1F1E5}\u{1F650}-\u{1F67F}\u{1F700}-\u{1F8FF}]/u;
/** Some signs count as pictographs without being an emoji, like a black star. Those have no colored picture either. */
const isEmoji = (ch: string, next?: string): boolean => EMOJI_RE.test(ch) && (/[\u{1F1E6}-\u{1F1FF}]/u.test(ch) || /\p{Emoji}/u.test(ch)) && (next === '\uFE0F' || !ARROW_RE.test(ch));
const isSign = (ch: string, next?: string): boolean => SIGN_RE.test(ch) && !isEmoji(ch, next) && ch !== '\u20E3';
const some = (text: string, test: (ch: string, next?: string) => boolean): boolean => { const all = [...text]; return all.some((ch, i) => test(ch, all[i + 1])); };
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const DEVANAGARI_RE = /[\u0900-\u097F\uA8E0-\uA8FF]/;
const THAI_RE = /[\u0E00-\u0E7F]/;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;
const HAN_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/;
const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_CHAR_RE = /[A-Za-z\u00C0-\u024F\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

/** Detects emoji and non-Latin scripts present in `text` that need fallback fonts in CanvasKit. */
export function detectScripts(text: string): ScriptKind[] {
  if (!text) return [];
  const out: ScriptKind[] = [];
  if (EMOJI_RE.test(text) && some(text, isEmoji)) out.push('emoji');
  if (ARABIC_RE.test(text)) out.push('arabic');
  if (DEVANAGARI_RE.test(text)) out.push('devanagari');
  if (THAI_RE.test(text)) out.push('thai');
  const hasKana = KANA_RE.test(text);
  const hasHangul = HANGUL_RE.test(text);
  const hasHan = HAN_RE.test(text);
  if (hasKana) out.push('cjk-jp');
  if (hasHangul) out.push('cjk-kr');
  if (hasHan) out.push('cjk-sc');
  if (SIGN_RE.test(text) && some(text, isSign)) out.push(...SIGN_FONTS);
  return out;
}

/** Extracts unique sorted characters belonging to `script` for compact Google Fonts `&text=` subsetting. */
export function extractScriptChars(text: string, script: ScriptKind): string {
  const chars = new Set<string>();
  const all = [...text];
  for (const [i, ch] of all.entries()) {
    if (script.startsWith('signs-')) {
      if (isSign(ch, all[i + 1])) chars.add(ch);
    } else if (script === 'emoji') {
      if (isEmoji(ch, all[i + 1]) || ch === '\u200D' || ch === '\uFE0F' || ch === '\u20E3') chars.add(ch);
    } else if (script === 'arabic') {
      if (ARABIC_RE.test(ch)) chars.add(ch);
    } else if (script === 'devanagari') {
      if (DEVANAGARI_RE.test(ch)) chars.add(ch);
    } else if (script === 'thai') {
      if (THAI_RE.test(ch)) chars.add(ch);
    } else if (script === 'cjk-jp') {
      if (KANA_RE.test(ch) || HAN_RE.test(ch)) chars.add(ch);
    } else if (script === 'cjk-kr') {
      if (HANGUL_RE.test(ch) || HAN_RE.test(ch)) chars.add(ch);
    } else if (script === 'cjk-sc') {
      if (HAN_RE.test(ch)) chars.add(ch);
    }
  }
  return [...chars].sort().join('');
}

/** True when the first strong directional character in `text` is RTL (e.g. Arabic/Hebrew). */
export function isRtlText(text: string): boolean {
  for (const ch of text) {
    if (RTL_CHAR_RE.test(ch)) return true;
    if (LTR_CHAR_RE.test(ch)) return false;
  }
  return false;
}

/** Builds a Google Fonts CSS2 API URL for a family, optional weight/italic, and optional `&text=` subset. */
export function buildGoogleFontsCssUrl(
  family: string,
  opts: { weight?: number; minWeight?: number; maxWeight?: number; italic?: boolean; variable?: boolean; text?: string } = {},
): string {
  const encodedFamily = encodeURIComponent(family.trim()).replace(/%20/g, '+');
  let spec = encodedFamily;
  const italic = Boolean(opts.italic);
  if (opts.variable && opts.minWeight && opts.maxWeight && opts.minWeight < opts.maxWeight) {
    spec += italic ? `:ital,wght@1,${opts.minWeight}..${opts.maxWeight}` : `:wght@${opts.minWeight}..${opts.maxWeight}`;
  } else if (opts.weight !== undefined) {
    const w = Math.min(1000, Math.max(100, Math.round(opts.weight / 100) * 100 || 400));
    spec += italic ? `:ital,wght@1,${w}` : `:wght@${w}`;
  } else if (italic) {
    spec += ':ital@1';
  }
  const params = [`family=${spec}`, 'display=swap'];
  if (opts.text) params.push(`text=${encodeURIComponent(opts.text)}`);
  return `https://fonts.googleapis.com/css2?${params.join('&')}`;
}

export interface ParsedFontFaceRule {
  url: string;
  weight: string;
  style: string;
  unicodeRange?: string;
  subset?: string;
}

/** Parses `@font-face` blocks returned by Google Fonts CSS2 API. */
export function parseGoogleFontsCss(css: string): ParsedFontFaceRule[] {
  const out: ParsedFontFaceRule[] = [];
  const blockRe = /(?:\/\*\s*([a-z0-9_-]+)\s*\*\/\s*)?@font-face\s*\{([^}]+)\}/gi;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(css))) {
    const subset = m[1]?.trim().toLowerCase();
    const body = m[2];
    const urlMatch = /src:\s*url\((['"]?)(https:\/\/[^)'"]+)\1\)/i.exec(body);
    if (!urlMatch) continue;
    const weightMatch = /font-weight:\s*([^;]+)/i.exec(body);
    const styleMatch = /font-style:\s*([^;]+)/i.exec(body);
    const rangeMatch = /unicode-range:\s*([^;]+)/i.exec(body);
    out.push({
      url: urlMatch[2],
      weight: weightMatch ? weightMatch[1].trim() : '400',
      style: styleMatch ? styleMatch[1].trim() : 'normal',
      ...(rangeMatch ? { unicodeRange: rangeMatch[1].trim() } : {}),
      ...(subset ? { subset } : {}),
    });
  }
  return out;
}

function mapCategory(raw: unknown): FontKind {
  if (raw === 'serif') return 'serif';
  if (raw === 'monospace') return 'mono';
  if (raw === 'handwriting') return 'hand';
  if (raw === 'display') return 'display';
  return 'sans';
}

/** Parses Fontsource's `/v1/fonts` JSON into compact Google Fonts catalog entries. */
export function parseFontsourceCatalog(raw: unknown): FontFamily[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: FontFamily[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (r.type !== 'google') continue;
    const name = typeof r.family === 'string' ? r.family.trim() : '';
    const slug = typeof r.id === 'string' ? r.id.trim() : '';
    if (!name || !slug || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const weights = Array.isArray(r.weights)
      ? r.weights.filter((w): w is number => typeof w === 'number' && Number.isFinite(w)).sort((a, b) => a - b)
      : [400];
    const min = weights[0] ?? 400;
    const max = weights[weights.length - 1] ?? 400;
    const styles = Array.isArray(r.styles) ? r.styles : [];
    const subsets = Array.isArray(r.subsets) ? r.subsets.filter((s): s is string => typeof s === 'string') : [];
    out.push({
      name,
      slug,
      min,
      max,
      weights: weights.length ? weights : [400],
      italic: styles.includes('italic'),
      variable: Boolean(r.variable),
      kind: mapCategory(r.category),
      ...(subsets.length ? { subsets } : {}),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Ranked search over the Google Fonts catalog; empty query returns the default bundled list. */
export function searchFontCatalog(
  defaults: FontFamily[],
  catalog: FontFamily[],
  query: string,
  limit = 60,
): FontFamily[] {
  const q = query.trim().toLowerCase();
  if (!q) return defaults;
  const pool = catalog.length >= defaults.length ? catalog : defaults;
  const exact: FontFamily[] = [];
  const starts: FontFamily[] = [];
  const wordMatch: FontFamily[] = [];
  const contains: FontFamily[] = [];

  for (const f of pool) {
    const low = f.name.toLowerCase();
    const kindMatch = f.kind === q || (q === 'handwriting' && f.kind === 'hand') || (q === 'monospace' && f.kind === 'mono');
    if (low === q) exact.push(f);
    else if (low.startsWith(q)) starts.push(f);
    else if (low.includes(` ${q}`) || kindMatch) wordMatch.push(f);
    else if (low.includes(q) || f.subsets?.some((s) => s.toLowerCase() === q)) contains.push(f);
  }
  return [...exact, ...starts, ...wordMatch, ...contains].slice(0, limit);
}
