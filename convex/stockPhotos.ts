import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation } from './_generated/server';
import { requireSessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';

/*
 * Free photos for the design editor. Wikimedia Commons needs no key, costs nothing and can search by license: only CC0
 * and CC BY come through, checked again on every result. Among its files are some thirty thousand photos from Unsplash,
 * given away as CC0, which are the modern stock photos people expect. With PEXELS_API_KEY set, Pexels is asked first. Everyone shares this server's address
 * there, so answers are kept for a few days. The pictures themselves go straight from Commons to the browser.
 */

const API = 'https://commons.wikimedia.org/w/api.php';
const KEEP_MS = 5 * 24 * 60 * 60 * 1000;
const PAGE = 30;
/** What gets sorted out here afterwards has to be made up for: more at a time, and page after page until there are enough. */
const PICKY_PAGE = 50;
const ENOUGH = 24;
const MOST_PAGES = 8;
const MOST_MS = 9_000;
/** Places from here on are in the second list: photos that have the word somewhere, but not in their name. */
const ELSEWHERE = 100_000;
/** CC0 and CC BY 4.0, 3.0, 2.5 and 2.0 as Commons writes them down. */
const LICENSES = ['Q6938433', 'Q20007257', 'Q14947546', 'Q18810333', 'Q19125117'].map((q) => `P275=${q}`).join('|');
const HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
const PEXELS = 'https://api.pexels.com/v1/search';
/**
 * Three ways to ask for the same files. Commons often calls itself too busy for a question it hasn't had before, for one
 * way of asking and not for another, and with filters for type and size every time. Those are checked on the results.
 */
const UNSPLASH = ['incategory:"Images from Unsplash"', 'insource:Unsplash', 'hastemplate:Unsplash'];
const COLORS = ['red', 'orange', 'yellow', 'green', 'turquoise', 'blue', 'violet', 'pink', 'brown', 'black', 'gray', 'white'] as const;

export interface StockPhoto {
  id: string; title: string; by: string; license: string; licenseUrl: string; source: string;
  width: number; height: number; thumb: string; image: string;
}
/** `next` is the place to go on from. */
export interface Found { photos: StockPhoto[]; more: boolean; next: number | null }
export interface Wanted {
  /** `modern` is stock photography, `commons` everything on Wikimedia Commons. */
  source: 'modern' | 'commons';
  orientation?: 'landscape' | 'portrait' | 'square';
  people?: 'with' | 'without';
  color?: string;
  /** Also old photos, art and people with a name. */
  known?: boolean;
}

const PEOPLE = /\b(wom[ae]n|m[ae]n|girls?|boys?|child(ren)?|kids?|bab(y|ies)|people|persons?|humans?|crowds?|famil(y|ies)|couples?|portraits?|faces?|smiling|bride|groom|friends|mothers?|fathers?|daughters?|sons?|teen(ager)?s?|students?|adults?|hands?|selfies?|models?)\b/i;
/** What gives away a picture of somebody known, or one from long ago. */
const KNOWN = /\b(births|deaths|politicians?|presidents?|ministers?|senators?|governors?|kings?|queens?|princess(es)?|princes?|royalty|actors?|actress(es)?|singers?|musicians?|celebrit(y|ies)|footballers?|players|athletes|journalists|writers|activists|people by name|portraits? of|portrait paintings?|paintings?|drawings?|engravings?|etchings?|lithographs?|illustrations?|sculptures?|statues?|posters?|postcards?|museum|archives?|collections? of|library of congress|bundesarchiv|black[- ]and[- ]white|1[0-8]\d\ds?|19[0-8]\ds?)\b/i;
/** The few of them among stock photos. */
const FAMOUS = /\b(politicians?|presidents?|ministers?|celebrit(y|ies)|actors?|actress(es)?|singers?|people by name)\b/i;
/** "Ada Lovelace in 2015", "Barack Obama": two or three words with capitals and nothing else. */
const NAME = /^\p{Lu}[\p{L}'’.-]+(?: \p{Lu}[\p{L}'’.-]*){1,3}(?: (?:in|at|on) .*\d{4}.*)?$/u;

const plain = (html: unknown, most = 120): string => String(html ?? '')
  .replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, '’').replace(/&(?:nbsp|#160);/g, ' ').replace(/&[a-z#0-9]+;/gi, '')
  .replace(/\s+/g, ' ').trim().slice(0, most);
const onCommons = (url: unknown): string | null => {
  try { const u = new URL(String(url)); return u.protocol === 'https:' && HOSTS.has(u.hostname) ? `${u.origin}${u.pathname}` : null; } catch { return null; }
};
/** "cc-by-4.0" to what people know it as. Null for everything that isn't CC0 or CC BY. */
export function licenseOf(code: unknown): { license: string; licenseUrl: string } | null {
  if (code === 'cc0') return { license: 'CC0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };
  const by = /^cc-by-(\d\.\d)$/.exec(String(code));
  return by ? { license: `CC BY ${by[1]}`, licenseUrl: `https://creativecommons.org/licenses/by/${by[1]}/` } : null;
}

type Meta = Record<string, { value?: unknown } | undefined>;
const shapeOf = (p: { width: number; height: number }): 'landscape' | 'portrait' | 'square' => (p.width > p.height * 1.1 ? 'landscape' : p.height > p.width * 1.1 ? 'portrait' : 'square');

interface Page { pageid?: number; title?: string; index?: number; imageinfo?: { width?: number; height?: number; mime?: string; url?: string; thumburl?: string; descriptionurl?: string; extmetadata?: Meta }[] }

export function readResults(answer: unknown, wanted: Partial<Wanted> = { known: true }): StockPhoto[] {
  const pages = (answer as { query?: { pages?: Page[] } })?.query?.pages;
  if (!Array.isArray(pages)) return [];
  return [...pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap((p): StockPhoto[] => {
    const i = p.imageinfo?.[0];
    const meta = i?.extmetadata ?? {};
    const license = licenseOf(meta.License?.value);
    const [thumb, file] = [onCommons(i?.thumburl), onCommons(i?.url)];
    if (!i || !license || !thumb || !file || !i.width || !i.height || !/^image\/(jpeg|png|webp)$/.test(i.mime ?? '') || i.width <= 1000) return [];
    const title = plain(p.title).replace(/^File:|\.\w+$/g, '');
    const kinds = plain(meta.Categories?.value, 4000).split('|');
    if (wanted.orientation && shapeOf({ width: i.width, height: i.height }) !== wanted.orientation) return [];
    const shown = PEOPLE.test(`${title} ${kinds.join(' ')}`);
    if (wanted.people && shown !== (wanted.people === 'with')) return [];
    // A name only means a person when there is one in the picture; otherwise it is a town or a flower.
    if (!wanted.known && [title, ...kinds].some((k) => (wanted.source === 'modern' ? FAMOUS.test(k) : KNOWN.test(k) || (shown && NAME.test(k))))) return [];
    // Big originals can be tens of megabytes; Commons makes this size itself.
    const image = i.width > 1920 && thumb.includes('/330px-') ? thumb.replace('/330px-', '/1920px-') : file;
    return [{
      id: String(p.pageid ?? p.title), title: plain(meta.ObjectName?.value) || plain(p.title).replace(/^File:|\.\w+$/g, ''), by: plain(meta.Artist?.value, 80) || 'Wikimedia Commons', ...license,
      source: /^https:\/\/commons\.wikimedia\.org\//.test(i.descriptionurl ?? '') ? i.descriptionurl! : 'https://commons.wikimedia.org/', width: i.width, height: i.height, thumb, image,
    }];
  });
}

interface PexelsPhoto { id?: number; width?: number; height?: number; url?: string; photographer?: string; alt?: string; src?: { original?: string; large2x?: string; medium?: string } }
const onPexels = (url: unknown): string | null => { try { const u = new URL(String(url)); return u.protocol === 'https:' && u.hostname === 'images.pexels.com' ? u.href : null; } catch { return null; } };
export function readPexels(answer: unknown, wanted: Wanted): StockPhoto[] {
  const photos = (answer as { photos?: PexelsPhoto[] })?.photos;
  if (!Array.isArray(photos)) return [];
  return photos.flatMap((p): StockPhoto[] => {
    const [thumb, image] = [onPexels(p.src?.medium), onPexels(p.src?.large2x ?? p.src?.original)];
    if (!p.id || !thumb || !image || !p.width || !p.height) return [];
    if (wanted.people && PEOPLE.test(p.alt ?? '') !== (wanted.people === 'with')) return [];
    return [{
      id: `pexels:${p.id}`, title: plain(p.alt) || 'Photo', by: plain(p.photographer, 80) || 'Pexels', license: 'Pexels', licenseUrl: 'https://www.pexels.com/license/',
      source: /^https:\/\/www\.pexels\.com\//.test(p.url ?? '') ? p.url! : 'https://www.pexels.com/', width: p.width, height: p.height, thumb, image,
    }];
  });
}

/** Null when Pexels can't be asked or doesn't answer; then there is still Commons. */
async function fromPexels(words: string, at: number, wanted: Wanted): Promise<Found | null> {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return null;
  const params = new URLSearchParams({ query: words, page: String(at + 1), per_page: String(PAGE), ...(wanted.orientation ? { orientation: wanted.orientation } : {}), ...(wanted.color ? { color: wanted.color } : {}) });
  try {
    const res = await fetch(`${PEXELS}?${params}`, { headers: { Authorization: key }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const answer = await res.json() as { next_page?: string };
    return { photos: readPexels(answer, wanted), more: !!answer.next_page, next: answer.next_page ? at + 1 : null };
  } catch { return null; }
}

const isPicky = (wanted: Wanted): boolean => !wanted.known || !!wanted.orientation || !!wanted.people;

/** One page. Null when Commons doesn't answer, also after asking again. */
async function askCommons(ask: string, offset: number, wanted: Wanted): Promise<{ photos: StockPhoto[]; more: boolean } | null> {
  const picky = isPicky(wanted);
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrnamespace: '6', gsrlimit: String(picky ? PICKY_PAGE : PAGE), gsroffset: String(offset),
    gsrsearch: `${ask} filetype:bitmap filew:>1000 haswbstatement:${LICENSES}`,
    prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '330', iiextmetadatafilter: `License|Artist|ObjectName${picky ? '|Categories' : ''}`,
  });
  for (let tries = 0; tries < 5; tries++) {
    // Commons says "too busy" to several searches at once and is fine a moment later.
    if (tries) await new Promise((r) => setTimeout(r, (wanted.source === 'modern' ? 300 : 800) * tries));
    if (wanted.source === 'modern') params.set('gsrsearch', `${ask} ${UNSPLASH[tries % UNSPLASH.length]}`);
    try {
      const res = await fetch(`${API}?${params}`, { headers: { 'User-Agent': 'beRuang/1.0 (https://getberuang.com)' }, signal: AbortSignal.timeout(8000) });
      const answer = res.ok ? await res.json() as { error?: unknown; continue?: unknown } : null;
      if (!answer || answer.error) continue;
      return { photos: readResults(answer, wanted), more: !!answer.continue };
    } catch { /* Try again. */ }
  }
  return null;
}

/**
 * Goes on from a place until there are enough photos that pass every filter. Commons can't filter by shape or people
 * itself, and of fifty photos of coffee only four are upright. Stock photos with the word in their name come first: among
 * the others are towns and people that only have it in a category.
 */
async function fromCommons(words: string, from: number, wanted: Wanted): Promise<Found | null> {
  const began = Date.now();
  const size = isPicky(wanted) ? PICKY_PAGE : PAGE;
  const modern = wanted.source === 'modern';
  const each = words.split(' ');
  const photos: StockPhoto[] = [];
  let next: number | null = from;
  for (let pages = 0; next !== null && pages < MOST_PAGES && photos.length < ENOUGH && Date.now() - began < MOST_MS; pages++) {
    const named: boolean = modern && next < ELSEWHERE;
    const ask = !modern ? words : named ? each.map((w) => `intitle:${w}`).join(' ') : each.length > 1 ? words : `${words} -intitle:${words}`;
    const offset: number = next % ELSEWHERE;
    const page = await askCommons(ask, offset, wanted);
    if (!page) { if (!pages) return null; break; }
    photos.push(...page.photos.filter((p) => !photos.some((q) => q.id === p.id)));
    next = page.more && offset + size < 10_000 ? next + size : named ? ELSEWHERE : null;
  }
  return { photos, more: next !== null, next };
}

export const begin = internalMutation({
  args: { sessionToken: v.string(), key: v.string() },
  handler: async (ctx, { sessionToken, key }): Promise<string | null> => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `stock:${user.userId}`, user.isTestAccount ? 10 : 30, 60_000, 'You’ve searched a lot just now.');
    const kept = await ctx.db.query('stockSearches').withIndex('by_key', (q) => q.eq('key', key)).first();
    if (kept && kept.createdAt > Date.now() - KEEP_MS) return kept.photos;
    // Only searches that aren't known yet count for everyone together.
    await enforceRateLimit(ctx, 'stock:all', 60, 60_000, 'A lot of people are looking for photos right now.');
    return null;
  },
});

export const keep = internalMutation({
  args: { key: v.string(), photos: v.string() },
  handler: async (ctx, { key, photos }) => {
    const old = await ctx.db.query('stockSearches').withIndex('by_key', (q) => q.eq('key', key)).first();
    if (old) await ctx.db.patch(old._id, { photos, createdAt: Date.now() });
    else await ctx.db.insert('stockSearches', { key, photos, createdAt: Date.now() });
  },
});

export const clean = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const row of await ctx.db.query('stockSearches').withIndex('by_createdAt', (q) => q.lt('createdAt', Date.now() - KEEP_MS)).take(500)) await ctx.db.delete(row._id);
  },
});

export const search = action({
  args: {
    sessionToken: v.string(), query: v.string(), /** From before `from`. */ page: v.optional(v.number()), from: v.optional(v.number()),
    source: v.optional(v.union(v.literal('modern'), v.literal('commons'))),
    orientation: v.optional(v.union(v.literal('landscape'), v.literal('portrait'), v.literal('square'))),
    people: v.optional(v.union(v.literal('with'), v.literal('without'))),
    color: v.optional(v.string()),
    known: v.optional(v.boolean()),
  },
  handler: async (ctx, { sessionToken, query, page = 0, from, source, orientation, people, color, known }): Promise<Found> => {
    // Only words: the search language of Commons has operators that could undo the license filter.
    const words = query.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    // Editors from before there was a choice ask for all of Commons, as they always did.
    const wanted: Wanted = { source: source ?? 'commons', orientation, people, color: (COLORS as readonly string[]).includes(color ?? '') ? color : undefined, known: source ? !!known : true };
    // Only Pexels can search by color itself; for the rest the editor looks at the pictures.
    const native = wanted.source === 'modern' && !!process.env.PEXELS_API_KEY;
    const last = native ? 100 : ELSEWHERE * 2;
    const at = Math.max(0, Math.min(last, Math.floor(from ?? page * (native ? 1 : isPicky(wanted) ? PICKY_PAGE : PAGE)) || 0));
    const key = source ? [native ? 'pexels' : source, orientation ?? '', people ?? '', (native && wanted.color) || '', wanted.known ? 'known' : '', at, words, 2].join(':') : `${at}:${words}:2`;
    const kept = await ctx.runMutation(internal.stockPhotos.begin, { sessionToken, key });
    if (kept) return JSON.parse(kept) as Found;
    if (!words) return { photos: [], more: false, next: null };
    const found = (native ? await fromPexels(words, at, wanted) : null) ?? await fromCommons(words, at, wanted);
    const each = words.split(' ').filter((w) => w.length > 2);
    if (found && !native && wanted.source === 'modern' && !at && !found.more && found.photos.length < 12 && each.length > 1) {
      // Few photos have every word. What has some of them comes after those.
      const near = await askCommons(each.join(' OR '), 0, wanted);
      if (near) found.photos.push(...near.photos.filter((p) => !found.photos.some((q) => q.id === p.id)).slice(0, 40));
    }
    if (!found) throw new ConvexError('The photo search isn’t answering. Try again in a moment.');
    await ctx.runMutation(internal.stockPhotos.keep, { key, photos: JSON.stringify(found) });
    return found;
  },
});
