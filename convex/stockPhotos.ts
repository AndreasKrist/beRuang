import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { action, internalMutation } from './_generated/server';
import { requireSessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';

/*
 * Free photos for the design editor, from Wikimedia Commons: no key, no cost, and it can search by license.
 * Only CC0 and CC BY come through, checked again on every result. Everyone shares this server's address
 * there, so answers are kept for a few days. The pictures themselves go straight from Commons to the browser.
 */

const API = 'https://commons.wikimedia.org/w/api.php';
const KEEP_MS = 5 * 24 * 60 * 60 * 1000;
const PAGE = 30;
/** CC0 and CC BY 4.0, 3.0, 2.5 and 2.0 as Commons writes them down. */
const LICENSES = ['Q6938433', 'Q20007257', 'Q14947546', 'Q18810333', 'Q19125117'].map((q) => `P275=${q}`).join('|');
const HOSTS = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);

export interface StockPhoto {
  id: string; title: string; by: string; license: string; licenseUrl: string; source: string;
  width: number; height: number; thumb: string; image: string;
}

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
interface Page { pageid?: number; title?: string; index?: number; imageinfo?: { width?: number; height?: number; mime?: string; url?: string; thumburl?: string; descriptionurl?: string; extmetadata?: Meta }[] }

export function readResults(answer: unknown): StockPhoto[] {
  const pages = (answer as { query?: { pages?: Page[] } })?.query?.pages;
  if (!Array.isArray(pages)) return [];
  return [...pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap((p): StockPhoto[] => {
    const i = p.imageinfo?.[0];
    const meta = i?.extmetadata ?? {};
    const license = licenseOf(meta.License?.value);
    const [thumb, file] = [onCommons(i?.thumburl), onCommons(i?.url)];
    if (!i || !license || !thumb || !file || !i.width || !i.height || !/^image\/(jpeg|png|webp)$/.test(i.mime ?? '')) return [];
    // Big originals can be tens of megabytes; Commons makes this size itself.
    const image = i.width > 1920 && thumb.includes('/330px-') ? thumb.replace('/330px-', '/1920px-') : file;
    return [{
      id: String(p.pageid ?? p.title), title: plain(meta.ObjectName?.value) || plain(p.title).replace(/^File:|\.\w+$/g, ''), by: plain(meta.Artist?.value, 80) || 'Wikimedia Commons', ...license,
      source: /^https:\/\/commons\.wikimedia\.org\//.test(i.descriptionurl ?? '') ? i.descriptionurl! : 'https://commons.wikimedia.org/', width: i.width, height: i.height, thumb, image,
    }];
  });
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
  args: { sessionToken: v.string(), query: v.string(), page: v.optional(v.number()) },
  handler: async (ctx, { sessionToken, query, page = 0 }): Promise<{ photos: StockPhoto[]; more: boolean }> => {
    // Only words: the search language of Commons has operators that could undo the license filter.
    const words = query.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    const at = Math.max(0, Math.min(9, Math.floor(page) || 0));
    const key = `${at}:${words}`;
    const kept = await ctx.runMutation(internal.stockPhotos.begin, { sessionToken, key });
    if (kept) return JSON.parse(kept) as { photos: StockPhoto[]; more: boolean };
    if (!words) return { photos: [], more: false };
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', generator: 'search', gsrnamespace: '6', gsrlimit: String(PAGE), gsroffset: String(at * PAGE),
      gsrsearch: `${words} filetype:bitmap filew:>1000 haswbstatement:${LICENSES}`,
      prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '330', iiextmetadatafilter: 'License|Artist|ObjectName',
    });
    for (let tries = 0; tries < 3; tries++) {
      // Commons says "too busy" to several searches at once and is fine a moment later.
      if (tries) await new Promise((r) => setTimeout(r, 700 * tries));
      try {
        const res = await fetch(`${API}?${params}`, { headers: { 'User-Agent': 'beRuang/1.0 (https://getberuang.com)' }, signal: AbortSignal.timeout(8000) });
        const answer = res.ok ? await res.json() as { error?: unknown; continue?: unknown } : null;
        if (!answer || answer.error) continue;
        const found = { photos: readResults(answer), more: !!answer.continue };
        await ctx.runMutation(internal.stockPhotos.keep, { key, photos: JSON.stringify(found) });
        return found;
      } catch { /* Try again. */ }
    }
    throw new ConvexError('The photo search isn’t answering. Try again in a moment.');
  },
});
