import type { DesignNode, OpenTypeFeatures, TextStyle } from './types.ts';

export interface FontAxisMeta {
  tag: string;
  name: string;
  min: number;
  default: number;
  max: number;
}

export interface FontTypographyInfo {
  features: string[];
  /** How many shapes a feature can choose from. Missing means one. */
  choices?: Record<string, number>;
  stylisticSets: number[];
  axes: FontAxisMeta[];
}

export const AXIS_LABELS: Record<string, string> = {
  wght: 'Weight',
  wdth: 'Width',
  slnt: 'Slant',
  ital: 'Italic',
  opsz: 'Optical size',
  GRAD: 'Grade',
  SOFT: 'Softness',
  WONK: 'Wonk',
  CASL: 'Casual',
  CRSV: 'Cursive',
  MONO: 'Monospace',
};

/** Converts OpenType feature toggles to Skia `fontFeatures` entries. */
export function openTypeFeatureList(ot?: OpenTypeFeatures): { name: string; value: number }[] {
  if (!ot) return [];
  const out: { name: string; value: number }[] = [];
  if (ot.ligatures !== undefined) {
    const v = ot.ligatures ? 1 : 0;
    out.push({ name: 'liga', value: v }, { name: 'clig', value: v });
    if (ot.ligatures) out.push({ name: 'dlig', value: 1 });
  }
  if (ot.tabularNums !== undefined) out.push({ name: 'tnum', value: ot.tabularNums ? 1 : 0 });
  if (ot.oldstyleNums !== undefined) out.push({ name: 'onum', value: ot.oldstyleNums ? 1 : 0 });
  if (ot.smallCaps !== undefined) out.push({ name: 'smcp', value: ot.smallCaps ? 1 : 0 });
  if (ot.stylisticSet && ot.stylisticSet >= 1 && ot.stylisticSet <= 20) {
    out.push({ name: `ss${String(Math.round(ot.stylisticSet)).padStart(2, '0')}`, value: 1 });
  }
  for (const [name, value] of Object.entries(ot.tags ?? {})) {
    if (/^[a-zA-Z0-9]{4}$/.test(name) && Number.isFinite(value)) out.push({ name, value: Math.max(0, Math.round(value)) });
  }
  return out;
}

/** Puts changes on top of features that are already set. A key that is `undefined` in the change goes back to the font's own way. */
export function mergeOpenType(old: OpenTypeFeatures | undefined, change: OpenTypeFeatures): OpenTypeFeatures {
  const tags = Object.fromEntries(Object.entries({ ...old?.tags, ...change.tags }).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
  const { tags: _tags, ...rest } = { ...old, ...change };
  return { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)), ...(Object.keys(tags).length ? { tags } : {}) };
}

/** What the panel offers when the font has it: a switch, or a choice between numbered alternates. */
export const TYPE_FEATURES = ['swsh', 'cswh', 'salt', 'calt', 'titl', 'ornm', 'dlig', 'hist', 'init', 'fina'] as const;
/** On by themselves in every text engine, so the switch can only turn them off. */
export const ON_BY_DEFAULT = new Set(['calt', 'liga', 'clig', 'init', 'fina']);
export const isCharacterVariant = (tag: string): boolean => /^cv\d\d$/.test(tag);

/** Whether some letters use shapes that plain characters can't stand for, so an export has to take them from the font. */
export const hasSpecialGlyphs = (n: Pick<DesignNode, 'textStyle' | 'runs'>): boolean =>
  [n.textStyle?.openType, ...(n.runs ?? []).map((r) => r.look.openType)].some((ot) => openTypeFeatureList(ot).some((f) => f.value > 0 && f.name !== 'smcp'));

/** Made small caps are this much smaller than the capitals next to them. */
export const SMALL_CAP_SCALE = 0.8;

/**
 * Splits text for fonts without small caps: lowercase letters become capitals, to be drawn smaller.
 * Every piece keeps its length, so positions in the text still mean the same thing.
 */
export function smallCapsRuns(text: string): { start: number; text: string; small: boolean }[] {
  const out: { start: number; text: string; small: boolean }[] = [];
  let at = 0;
  for (const ch of text) {
    const upper = ch.toUpperCase();
    const small = upper !== ch && upper.length === ch.length;
    const last = out[out.length - 1];
    if (last && last.small === small) last.text += small ? upper : ch;
    else out.push({ start: at, text: small ? upper : ch, small });
    at += ch.length;
  }
  return out;
}

/** Formats CSS `font-feature-settings` value, or null when no features are explicitly set. */
export function fontFeatureSettingsCss(ot?: OpenTypeFeatures): string | null {
  // Small caps have their own property, which also makes them when the font has none.
  const list = openTypeFeatureList(ot).filter((f) => f.name !== 'smcp');
  if (!list.length) return null;
  return list.map((f) => `"${f.name}" ${f.value}`).join(', ');
}

/** Merges `fontWeight` and custom variable font axes into Skia `fontVariations`. */
export function fontVariationsList(style: Pick<TextStyle, 'fontWeight' | 'fontAxes'>): { axis: string; value: number }[] {
  const map = new Map<string, number>();
  map.set('wght', style.fontWeight);
  if (style.fontAxes) {
    for (const [tag, value] of Object.entries(style.fontAxes)) {
      if (tag.length === 4 && Number.isFinite(value)) map.set(tag, value);
    }
  }
  return [...map.entries()].map(([axis, value]) => ({ axis, value }));
}

/** Formats CSS `font-variation-settings` value for explicit variable axes, or null when empty. */
export function fontVariationSettingsCss(axes?: Record<string, number>): string | null {
  if (!axes) return null;
  const entries = Object.entries(axes).filter(([tag, val]) => tag.length === 4 && Number.isFinite(val));
  if (!entries.length) return null;
  return entries.map(([tag, val]) => `"${tag}" ${Math.round(val * 100) / 100}`).join(', ');
}
