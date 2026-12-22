/*
 * Reads which other shapes a font has for one glyph out of its GSUB table. fontkit can apply features but
 * always takes the first alternate, so this looks the choices up itself. Only plain swaps and lists of
 * alternates are read: shapes that depend on the letters around them can't be picked by hand.
 */

export interface GlyphChoice { tag: string; value: number; glyph: number }

type Lazy<T> = { length: number; get?: (i: number) => T; toArray?: () => T[] } & ArrayLike<T>;
const list = <T>(v: Lazy<T> | undefined | null): T[] => (!v ? [] : typeof v.toArray === 'function' ? v.toArray() : Array.from(v));
interface Coverage { version: number; glyphs?: Lazy<number>; rangeRecords?: Lazy<{ start: number; end: number; startCoverageIndex: number }> }
interface SubTable { version?: number; coverage?: Coverage; deltaGlyphID?: number; substitute?: Lazy<number>; alternateSet?: Lazy<Lazy<number>>; lookupType?: number; extension?: SubTable }
interface Gsub {
  featureList?: Lazy<{ tag: string; feature: { lookupListIndexes?: Lazy<number> } }>;
  lookupList?: Lazy<{ lookupType: number; subTables: Lazy<SubTable> }>;
}

function place(c: Coverage | undefined, glyph: number): number {
  if (!c) return -1;
  if (c.glyphs) return list(c.glyphs).indexOf(glyph);
  for (const r of list(c.rangeRecords)) if (glyph >= r.start && glyph <= r.end) return r.startCoverageIndex + glyph - r.start;
  return -1;
}

function swaps(type: number, table: SubTable, glyph: number): number[] {
  if (type === 7 && table.extension) return swaps(table.lookupType ?? 0, table.extension, glyph);
  const at = place(table.coverage, glyph);
  if (at < 0) return [];
  if (type === 1) return [table.deltaGlyphID !== undefined ? (glyph + table.deltaGlyphID) & 0xffff : list(table.substitute)[at]].filter((g) => g !== undefined);
  if (type === 3) return list(list(table.alternateSet)[at]);
  return [];
}

const WANTED = /^(swsh|cswh|salt|titl|ornm|hist|init|fina|smcp|onum|ss\d\d|cv\d\d)$/;

/** Every feature that turns this glyph into another one by itself, in a fixed order and without repeats. */
export function choicesFor(gsub: Gsub | undefined, glyph: number): GlyphChoice[] {
  if (!gsub?.featureList || !gsub.lookupList) return [];
  const lookups = list(gsub.lookupList);
  const out: GlyphChoice[] = [];
  const seen = new Set<number>([glyph]);
  const done = new Set<string>();
  for (const { tag, feature } of [...list(gsub.featureList)].sort((a, b) => (a.tag < b.tag ? -1 : 1))) {
    if (!WANTED.test(tag) || done.has(tag)) continue;
    done.add(tag);
    const found = list(feature.lookupListIndexes).flatMap((i) => {
      const lookup = lookups[i];
      if (!lookup) return [];
      for (const table of list(lookup.subTables)) { const g = swaps(lookup.lookupType, table, glyph); if (g.length) return g; }
      return [];
    });
    found.forEach((g, i) => { if (!seen.has(g)) { seen.add(g); out.push({ tag, value: i + 1, glyph: g }); } });
  }
  return out;
}

/** How many shapes each feature can choose from, for features that offer more than one. */
export function choiceCounts(gsub: Gsub | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!gsub?.featureList || !gsub.lookupList) return out;
  const lookups = list(gsub.lookupList);
  for (const { tag, feature } of list(gsub.featureList)) {
    if (!WANTED.test(tag) || out[tag]) continue;
    let most = 0;
    for (const i of list(feature.lookupListIndexes)) {
      for (const t of list(lookups[i]?.subTables)) {
        const real = lookups[i].lookupType === 7 ? t.extension : t;
        for (const set of list(real?.alternateSet)) most = Math.max(most, set.length);
      }
    }
    if (most > 1) out[tag] = most;
  }
  return out;
}
