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
