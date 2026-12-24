import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hook, newPage, openBrowser, serve } from '../a11y/browser.mjs';
import { createDocument, createNode, Edit, packDocument, solid } from '../../src/design/model/document.ts';
import { missingBackend, startBackend } from './backend.mjs';
import { usageOf } from './usage.mjs';

/*
 * How much the database is read and written while people work on a design. The free plan of Convex has 1 GB a month for
 * everything together, and one day of editing once took all of it: the picture for the list of designs was in the row
 * that every move of a mouse looked up.
 */

describe('what editing costs', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browsers; let server; let backend; let page; let other; let doc;
  const SPACE = 'studio-space';
  /** As big as the cover of a real design, about 40 KB. */
  const cover = `data:image/webp;base64,${'A'.repeat(40_000)}`;
  const account = async (name) => (await backend.mutation('auth:registerWithEmail', { name, email: `${name.toLowerCase()}@example.test`, password: `made-up-${crypto.randomUUID()}` })).sessionToken;
  const enter = async (browser, token) => {
    const url = `${server.url}/?view=design&space=${SPACE}&design=${doc.id}`;
    const p = await newPage(browser, url, { token });
    await p.waitForSelector('.de-canvas .de-scene, button:has-text("Skip for now")');
    if (await p.locator('button', { hasText: 'Skip for now' }).count()) {
      await p.locator('button', { hasText: 'Skip for now' }).click();
      await p.locator('button', { hasText: 'Go to Home' }).click();
      await p.goto(url, { waitUntil: 'domcontentloaded' });
    }
    await hook(p);
    return p;
  };
  /** Since the last time this was asked, in KB, the most expensive first. */
  let last = {};
  const spent = () => {
    const now = usageOf(backend);
    const rows = Object.entries(now).map(([name, u]) => { const o = last[name] ?? { calls: 0, read: 0, write: 0 }; return { name, calls: u.calls - o.calls, read: Math.round((u.read - o.read) / 1000), write: Math.round((u.write - o.write) / 1000) }; }).filter((r) => r.calls > 0).sort((a, b) => b.read + b.write - a.read - a.write);
    last = now;
    return { total: rows.reduce((s, r) => s + r.read + r.write, 0), rows, of: (name) => rows.find((r) => r.name.endsWith(name)) ?? { calls: 0, read: 0, write: 0 } };
  };
  const table = (what, s) => console.log(`# ${what}: ${s.total} KB\n${s.rows.slice(0, 8).map((r) => `#   ${r.name.padEnd(28)} ${String(r.calls).padStart(4)} calls ${String(r.read).padStart(6)} KB read ${String(r.write).padStart(6)} KB written`).join('\n')}`);

  before(async () => {
    [browsers, backend] = await Promise.all([Promise.all([openBrowser(), openBrowser()]), startBackend()]);
    if (!browsers[0]) return;
    server = await serve(backend.url);
    const [ana, budi] = await Promise.all([account('Ana'), account('Budi')]);
    await backend.mutation('workspace:upsertSpace', { sessionToken: ana, id: SPACE, name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    const invite = await backend.mutation('sharing:createOrToggleInvite', { sessionToken: ana, spaceId: SPACE, active: true });
    await backend.mutation('sharing:acceptSpaceInvite', { sessionToken: budi, token: invite.token });
    const make = (id, count) => {
      const e = new Edit(createDocument(id, id));
      const p = Object.keys(e.pages)[0];
      for (let i = 0; i < count; i++) e.insert(createNode(i % 2 ? 'text' : 'rectangle', { id: `n${i}`, parentId: p, order: e.topOrder(p), name: `Layer ${i}`, x: (i % 30) * 40, y: Math.floor(i / 30) * 40, width: 30, height: 30, ...(i % 2 ? { text: `Words ${i}`, textStyle: { fontSize: 11 + (i % 5) } } : {}), fills: [solid('#2653F5')] }));
      return e.finish();
    };
    doc = make('design-main', 500);
    for (const d of [doc, ...[1, 2, 3, 4].map((i) => make(`design-other-${i}`, 5))]) await backend.mutation('designs:save', { sessionToken: ana, id: d.id, spaceId: SPACE, name: d.name, parts: [JSON.stringify(packDocument(d))], base: 0, saveId: `first-${d.id}`, imageStorageIds: [], preview: cover });
    page = await enter(browsers[0], ana);
    other = budi;
  }, { timeout: 170_000 });
  after(async () => { await Promise.all((browsers ?? []).map((b) => b?.close())); await server?.close(); await backend?.stop(); });

  const move = (p, i) => p.evaluate((i) => { const id = `n${i * 2}`; ed.select([id]); ed.edit((e) => e.patch(id, { x: e.nodes[id].x + 5 })); }, i);

  test('alone: a change every second and a half', { timeout: 90_000 }, async (t) => {
    if (!browsers[0]) { t.skip('needs Chrome or Edge'); return; }
    await page.waitForTimeout(1500);
    spent();
    for (let i = 0; i < 20; i++) { await move(page, i); await page.waitForTimeout(1300); }
    await page.waitForTimeout(1500);
    const s = spent();
    table('alone, 20 changes in half a minute', s);
    assert.ok(process.env.MEASURE || s.total < 400, `${s.total} KB`);
  });

  test('together: both move the mouse, one of them changes something', { timeout: 90_000 }, async (t) => {
    if (!browsers[0]) { t.skip('needs Chrome or Edge'); return; }
    const second = await enter(browsers[1], other);
    await page.waitForFunction(() => ed.state.peers.length === 1);
    await page.waitForTimeout(500);
    spent();
    for (let i = 0; i < 20; i++) {
      await Promise.all([page, second].map(async (p, k) => { for (let j = 0; j < 4; j++) { await p.mouse.move(400 + i * 15 + j * 9, 300 + k * 60 + j * 7); await p.waitForTimeout(240); } }));
      if (i % 3 === 0) await move(page, 40 + i);
    }
    const s = spent();
    table('together, 20 seconds', s);
    assert.ok(process.env.MEASURE || s.total < 1_800, `${s.total} KB`);
  });
});
