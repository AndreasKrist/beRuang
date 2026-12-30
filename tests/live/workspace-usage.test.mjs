import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, serve } from '../a11y/browser.mjs';
import { missingBackend, startBackend } from './backend.mjs';
import { meter } from './usage.mjs';

/*
 * How much the database is read and written while someone works on their notes and tasks. One query used to read
 * everything in the account again after every save, so a sentence cost as much as the whole account is big.
 */

const SPACE = 'daily-space';
const THOUGHTS = 300; const TODOS = 150; const CARDS = 60; const PHOTOS = 20; const STROKES = 20;
const WORDS = 'coffee morning idea sketch layout client review color paper quiet window river note plan travel recipe garden music light'.split(' ');
const words = (n, seed) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed * 3) % WORDS.length]).join(' ');

/** Puts rows straight into the tables: saving them one by one would meet the limit of 150 changes a minute. */
function fill(backend, table, rows) {
  const file = join(backend.home, `${table}.jsonl`);
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'import', '--table', table, '--append', '-y', file], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 60_000 });
  if (run.status !== 0) throw new Error(`import ${table}: ${run.stdout}${run.stderr}`);
}

describe('what notes and tasks cost', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let page; let token; let spent;
  const saved = async () => (await backend.query('workspace:getWorkspace', { sessionToken: token }));

  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    token = (await backend.mutation('auth:registerWithEmail', { name: 'Ana', email: 'ana@example.test', password: `made-up-${crypto.randomUUID()}` })).sessionToken;
    const ownerId = (await backend.query('auth:getAuthStatus', { sessionToken: token })).user.id;
    await backend.mutation('workspace:upsertSpace', { sessionToken: token, id: SPACE, name: 'Daily', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    await backend.mutation('auth:completeOnboarding', { sessionToken: token });
    const photos = [];
    for (let i = 0; i < PHOTOS; i++) {
      const to = await backend.mutation('workspace:generateUploadUrl', { sessionToken: token });
      photos.push((await (await fetch(to, { method: 'POST', headers: { 'Content-Type': 'image/webp' }, body: Buffer.from(`RIFF${i}`.padEnd(200, 'x')) })).json()).storageId);
    }
    const old = Date.now() - 40 * 86_400_000;
    fill(backend, 'thoughts', Array.from({ length: THOUGHTS }, (_, i) => ({ ownerId, clientId: `th-${i}`, spaceId: SPACE, title: `Thought ${i}`, body: words(330, i).slice(0, 2000), tags: ['daily', WORDS[i % WORDS.length]], pinned: false, addedByName: 'Ana', addedByUserId: ownerId, createdAt: old + i * 3_600_000, updatedAt: old + i * 3_600_000 })));
    fill(backend, 'todos', Array.from({ length: TODOS }, (_, i) => ({ ownerId, clientId: `todo-${i}`, spaceId: SPACE, title: `Task ${i} ${words(5, i)}`, done: i % 3 === 0, priority: 'medium', createdAt: old + i * 3_600_000 })));
    fill(backend, 'canvasItems', Array.from({ length: CARDS }, (_, i) => ({ ownerId, clientId: `ci-${i}`, spaceId: SPACE, kind: i < PHOTOS ? 'image' : 'sticky', x: i * 20, y: i * 10, width: 260, height: 180, zIndex: i, tone: 'paper', title: `Card ${i}`, content: words(30, i), ...(i < PHOTOS ? { storageId: photos[i] } : {}), tags: [], updatedAt: old })));
    fill(backend, 'userFiles', photos.map((storageId) => ({ ownerId, storageId, sizeBytes: 200, contentType: 'image/webp', createdAt: old })));
    fill(backend, 'drawings', Array.from({ length: STROKES }, (_, i) => ({ ownerId, clientId: `drw-${i}`, spaceId: SPACE, tool: 'pen', color: '#16161A', size: 4, pointsJson: JSON.stringify(Array.from({ length: 200 }, (_, j) => [i * 30 + j * 1.5, 200 + j * 0.7])), createdAt: old + i })));
    fill(backend, 'connections', Array.from({ length: 40 }, (_, i) => ({ ownerId, clientId: `conn-${i}`, spaceId: SPACE, fromId: `th-${i}`, fromType: 'thought', toId: `th-${i + 50}`, toType: 'thought', label: 'linked', createdAt: old })));
    spent = meter(backend);
    page = await newPage(browser, `${server.url}/?view=thoughts&space=${SPACE}`, { token });
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });

  test('20 changes to one thought and 5 tasks ticked off', { timeout: 150_000 }, async (t) => {
    if (!browser) { t.skip('needs Chrome or Edge'); return; }
    // The second visit: a first one also learns how the account is best divided.
    await page.waitForSelector('text=Thought 299');
    await page.waitForTimeout(2500);
    spent.table('the first visit', spent());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('text=Thought 150').first().scrollIntoViewIfNeeded().catch(() => {});
    await page.getByText('Thought 299', { exact: true }).first().click();
    const field = page.locator('[data-row="0"] textarea');
    await field.waitFor();
    await page.waitForTimeout(3000);
    spent.table('opening the app again', spent());

    await field.focus();
    await field.press('Control+End');
    // Far enough apart that each one is saved by itself, before and after: what counts is the cost of a save.
    for (let i = 0; i < 20; i++) { await page.keyboard.type(` more${i}`, { delay: 15 }); await page.waitForTimeout(2100); }
    await page.waitForTimeout(600);
    const typing = spent();
    spent.table('20 changes to one thought', typing);
    assert.equal(typing.calls('workspace:upsertThought'), 20, 'every change was saved and measured');
    // It was 17,500 KB when every save read the whole account again.
    assert.ok(process.env.MEASURE || typing.total < 1_100, `${typing.total} KB`);
    assert.match((await saved()).thoughts.find((x) => x.id === 'th-299').body, / more19$/);
    spent();

    await page.goto(`${server.url}/?view=todos&space=${SPACE}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.todo-check[aria-checked="false"]');
    await page.waitForTimeout(3000);
    const before = (await saved()).todos.filter((x) => x.done).length;
    spent();
    for (let i = 0; i < 5; i++) { await page.locator('.todo-check[aria-checked="false"]').first().click(); await page.waitForTimeout(2100); }
    await page.waitForTimeout(600);
    const ticking = spent();
    spent.table('5 tasks ticked off', ticking);
    assert.equal(ticking.calls('workspace:upsertTodo'), 5, 'every tick was saved and measured');
    // It was 4,300 KB.
    assert.ok(process.env.MEASURE || ticking.total < 380, `${ticking.total} KB`);
    assert.equal((await saved()).todos.filter((x) => x.done).length, before + 5);
  });

  test('words typed offline, or just before the tab closes, are there on the next visit', { timeout: 60_000 }, async (t) => {
    if (!browser) { t.skip('needs Chrome or Edge'); return; }
    const context = page.context();
    const open = async (id) => {
      const p = await context.newPage();
      p.setDefaultTimeout(15_000);
      await p.goto(`${server.url}/?view=thoughts&space=${SPACE}`, { waitUntil: 'domcontentloaded' });
      await p.getByText(`Thought ${id}`, { exact: true }).first().click();
      await p.locator('[data-row="0"] textarea').click();
      await p.keyboard.press('Control+End');
      return p;
    };
    const body = async (id) => (await saved()).thoughts.find((x) => x.id === `th-${id}`).body;
    const until = async (id, end) => { for (let i = 0; i < 40; i++) { if ((await body(id)).endsWith(end)) return; await new Promise((r) => setTimeout(r, 250)); } assert.fail(`${end} never arrived: …${(await body(id)).slice(-60)}`); };

    const quick = await open(298);
    await quick.keyboard.type(' and gone');
    await quick.goto('about:blank');
    await until(298, ' and gone');
    await quick.close();

    const train = await open(297);
    await context.setOffline(true);
    await train.keyboard.type(' on the train');
    await train.waitForTimeout(700);
    await train.goto('about:blank').catch(() => {});
    await train.close();
    assert.ok(!(await body(297)).endsWith(' on the train'));
    await context.setOffline(false);
    const home = await open(296);
    await until(297, ' on the train');
    // And a change made elsewhere shows up by itself.
    await backend.mutation('workspace:upsertThought', { sessionToken: token, id: 'th-296', spaceId: SPACE, title: 'Changed elsewhere', body: 'hello', tags: [], pinned: false });
    await home.waitForSelector('text=Changed elsewhere');
    await home.close();
  });
});
