import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { licenseOf, readResults } from '../../convex/stockPhotos';
import { start } from './helpers';

const page = (id: number, code: string, extra: object = {}) => ({
  pageid: id, index: id, title: `File:Kopi ${id}.jpg`, imageinfo: [{
    width: 4000, height: 3000, mime: 'image/jpeg', url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/Kopi_${id}.jpg?utm=x`, thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Kopi_${id}.jpg/330px-Kopi_${id}.jpg`,
    descriptionurl: `https://commons.wikimedia.org/wiki/File:Kopi_${id}.jpg`, extmetadata: { License: { value: code }, Artist: { value: '<a href="//x">Sari &amp; <b>Co</b></a>' }, ObjectName: { value: `Kopi ${id}` } }, ...extra,
  }],
});
let answers: unknown[] = [];
let asked: URL[] = [];
beforeEach(() => {
  asked = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { asked.push(new URL(url)); return new Response(JSON.stringify(answers.length > 1 ? answers.shift() : answers[0])); }));
});
afterEach(() => { vi.unstubAllGlobals(); });
const searches = () => asked.map((u) => u.searchParams.get('gsrsearch'));
const join = async (t: ReturnType<typeof start>, email = 'ana@example.com') => (await t.mutation(api.auth.registerWithEmail, { name: 'Ana', email, password: 'kopi-sore-hari-9' })).sessionToken;

test('only CC0 and CC BY get through, from Commons itself, with who made it in plain words', () => {
  expect(licenseOf('cc-by-4.0')).toEqual({ license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' });
  for (const code of ['cc-by-sa-4.0', 'cc-by-nc-4.0', 'gfdl', 'pd', undefined]) expect(licenseOf(code)).toBeNull();
  const found = readResults({ query: { pages: [page(3, 'cc0'), page(1, 'cc-by-2.0'), page(2, 'cc-by-sa-3.0'), page(4, 'cc0', { url: 'https://evil.test/x.jpg' }), page(5, 'cc0', { mime: 'image/svg+xml' })] } });
  expect(found.map((p) => p.id)).toEqual(['1', '3']);
  expect(found[0]).toMatchObject({ by: 'Sari & Co', license: 'CC BY 2.0', title: 'Kopi 1', image: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Kopi_1.jpg/1920px-Kopi_1.jpg' });
  expect(readResults({ error: 'x' })).toEqual([]);
});

test('needs a session, can’t be talked out of the license filter, and remembers answers', async () => {
  answers = [{ query: { pages: [page(1, 'cc0')] } }];
  const t = start();
  await expect(t.action(api.stockPhotos.search, { sessionToken: 'nobody', query: 'kopi' })).rejects.toThrow('UNAUTHORIZED');
  expect(asked).toHaveLength(0);
  const sessionToken = await join(t);
  const first = await t.action(api.stockPhotos.search, { sessionToken, query: '  Kopi -haswbstatement:P275 OR haslicense:any ' });
  expect(first.photos).toHaveLength(1);
  expect(asked[0].origin).toBe('https://commons.wikimedia.org');
  expect(asked[0].searchParams.get('gsrsearch')).toMatch(/^kopi haswbstatement p275 or haslicense any filetype:bitmap filew:>1000 haswbstatement:P275=/);
  await t.action(api.stockPhotos.search, { sessionToken, query: 'Kopi' });
  await t.action(api.stockPhotos.search, { sessionToken, query: ' kopi  ' });
  expect(asked).toHaveLength(2);
  expect((await t.action(api.stockPhotos.search, { sessionToken, query: '' })).photos).toEqual([]);
  expect(asked).toHaveLength(2);
  await t.run(async (ctx) => { for (const r of await ctx.db.query('stockSearches').collect()) await ctx.db.patch(r._id, { createdAt: 0 }); });
  await t.mutation(internal.stockPhotos.clean, {});
  expect(await t.run(async (ctx) => (await ctx.db.query('stockSearches').collect()).length)).toBe(0);
});

test('tries again when Commons is busy, and says so when it stays that way', async () => {
  const t = start();
  const sessionToken = await join(t);
  answers = [{ error: { code: 'cirrussearch-too-busy-error' } }, { query: { pages: [page(1, 'cc0')] } }];
  expect((await t.action(api.stockPhotos.search, { sessionToken, query: 'teh' })).photos).toHaveLength(1);
  answers = [{ error: { code: 'cirrussearch-too-busy-error' } }];
  await expect(t.action(api.stockPhotos.search, { sessionToken, query: 'susu' })).rejects.toThrow('isn’t answering');
  expect(await t.run(async (ctx) => (await ctx.db.query('stockSearches').collect()).length)).toBe(1);
});

const kind = (id: number, title: string, categories: string, extra: object = {}) => { const p = page(id, 'cc0', extra); p.title = `File:${title}.jpg`; Object.assign(p.imageinfo[0].extmetadata, { Categories: { value: categories } }); return p; };

test('modern photos come from the Unsplash files, and everything else leaves out known people, art and old photos unless asked', async () => {
  const list = [kind(1, 'Woman by a window (Unsplash)', 'CC-Zero|Images from Unsplash|Women at windows'), kind(2, 'Ada Example', 'Ada Example in 2015|Women of Norway'), kind(3, 'Smiling woman', 'Paintings of women'), kind(4, 'Woman with hat', '1912 births|Women'), kind(5, 'New York City', 'New York City|Skylines'), kind(6, 'Tall tower', 'Towers', { width: 2000, height: 3000 })];
  const ids = (wanted: object) => readResults({ query: { pages: list } }, wanted).map((p) => p.id);
  expect(ids({ source: 'commons' })).toEqual(['1', '5', '6']);
  expect(ids({ source: 'commons', known: true })).toEqual(['1', '2', '3', '4', '5', '6']);
  expect(ids({ source: 'commons', known: true, people: 'without' })).toEqual(['5', '6']);
  expect(ids({ source: 'commons', people: 'with' })).toEqual(['1']);
  expect(ids({ source: 'commons', orientation: 'portrait' })).toEqual(['6']);
  answers = [{ query: { pages: [list[0]] } }];
  const t = start();
  const sessionToken = await join(t);
  const ask = (more: object) => t.action(api.stockPhotos.search, { sessionToken, query: 'woman', ...more });
  expect((await ask({ source: 'modern' })).photos).toHaveLength(1);
  // First what is called that, then what only has it in its categories.
  const both = ['intitle:woman incategory:"Images from Unsplash"', 'woman -intitle:woman incategory:"Images from Unsplash"'];
  expect(searches()).toEqual(both);
  await ask({ source: 'modern', color: 'red' });
  expect(asked).toHaveLength(2);
  await ask({ source: 'modern', people: 'with' });
  expect(asked).toHaveLength(4);
});

test('with a key, Pexels is asked first, and Commons steps in when it doesn’t answer', async () => {
  vi.stubEnv('PEXELS_API_KEY', 'secret-key');
  try {
    const t = start();
    const sessionToken = await join(t);
    const photo = { id: 9, width: 3000, height: 2000, url: 'https://www.pexels.com/photo/9/', photographer: 'Ana', alt: 'Smiling young woman', src: { medium: 'https://images.pexels.com/photos/9/a.jpeg?h=350', large2x: 'https://images.pexels.com/photos/9/a.jpeg?h=1300' } };
    answers = [{ photos: [photo, { ...photo, id: 10, src: { medium: 'https://evil.test/a.jpg', large2x: 'https://evil.test/b.jpg' } }], next_page: 'x' }];
    const found = await t.action(api.stockPhotos.search, { sessionToken, query: 'woman', source: 'modern', color: 'red', orientation: 'landscape' });
    expect(found).toMatchObject({ more: true, photos: [{ id: 'pexels:9', by: 'Ana', license: 'Pexels', source: 'https://www.pexels.com/photo/9/' }] });
    expect(asked[0].href).toBe('https://api.pexels.com/v1/search?query=woman&page=1&per_page=30&orientation=landscape&color=red');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { asked.push(new URL(url)); return url.includes('pexels') ? new Response('', { status: 429 }) : new Response(JSON.stringify({ query: { pages: [kind(1, 'Tea', 'Tea')] } })); }));
    expect((await t.action(api.stockPhotos.search, { sessionToken, query: 'tea', source: 'modern' })).photos[0].id).toBe('1');
  } finally { vi.unstubAllEnvs(); }
});

test('few photos with every word: those with some of them come after', async () => {
  const one = { query: { pages: [kind(1, 'Smiling woman', 'x')] } };
  answers = [one, one, { query: { pages: [kind(1, 'Smiling woman', 'x'), kind(2, 'Woman', 'x'), kind(3, 'Small', 'x', { width: 800 })] } }];
  const t = start();
  const found = await t.action(api.stockPhotos.search, { sessionToken: await join(t), query: 'smiling woman', source: 'modern' });
  expect(searches()).toEqual(['intitle:smiling intitle:woman', 'smiling woman', 'smiling OR woman'].map((s) => `${s} incategory:"Images from Unsplash"`));
  expect(found.photos.map((p) => p.id)).toEqual(['1', '2']);
});

test('modern photos: when Commons is too busy for the question, it is asked another way', async () => {
  answers = [{ error: { code: 'cirrussearch-too-busy-error' } }, { query: { pages: [kind(1, 'Guitar', 'x')] } }];
  const t = start();
  expect((await t.action(api.stockPhotos.search, { sessionToken: await join(t), query: 'guitar', source: 'modern' })).photos).toHaveLength(1);
  expect(searches().slice(0, 2)).toEqual(['intitle:guitar incategory:"Images from Unsplash"', 'intitle:guitar insource:Unsplash']);
});

test('a filter goes on through the pages until there are enough, and the next question goes on from there', async () => {
  let id = 0;
  // Fifty photos at a time, of which four are upright.
  const fifty = (title: string, more: boolean) => ({ ...(more ? { continue: {} } : {}), query: { pages: Array.from({ length: 50 }, (_, i) => kind(++id, title, 'x', i % 13 ? {} : { width: 2000, height: 3000 })) } });
  answers = [...Array.from({ length: 3 }, (_, i) => fifty('Coffee', i < 2)), ...Array.from({ length: 9 }, () => fifty('Kyiv', true))];
  const t = start();
  const sessionToken = await join(t);
  const ask = (from?: number) => t.action(api.stockPhotos.search, { sessionToken, query: 'coffee', source: 'modern', orientation: 'portrait', from });
  const first = await ask();
  expect([first.photos.length, first.more, asked.length]).toEqual([24, true, 6]);
  expect(first.photos.map((p) => p.title.startsWith('Kopi'))).not.toContain(false);
  expect(asked.map((u) => u.searchParams.get('gsroffset'))).toEqual(['0', '50', '100', '0', '50', '100']);
  const second = await ask(first.next!);
  expect(asked[6].searchParams.get('gsroffset')).toBe('150');
  expect(second.photos.some((p) => first.photos.some((q) => q.id === p.id))).toBe(false);
  // What was found stays when Commons stops answering halfway.
  answers = [fifty('Tea', true), { error: {} }];
  const half = await t.action(api.stockPhotos.search, { sessionToken, query: 'tea', source: 'modern', orientation: 'portrait' });
  expect([half.photos.length, half.next]).toEqual([4, 50]);
}, 20_000);
