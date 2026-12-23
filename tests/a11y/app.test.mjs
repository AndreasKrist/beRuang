import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, serve, violations } from './browser.mjs';

/* The app around the design editor, checked by axe-core: every view of the dashboard and the windows that open on it. */

describe('dashboard', { concurrency: 4 }, () => {
let browser; let server;
before(async () => { [browser, server] = await Promise.all([openBrowser(), serve()]); });
after(async () => { await browser?.close(); await server?.close(); });
const inChrome = (name, fn) => test(name, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
const check = async (page, found, name) => { await page.waitForTimeout(400); found.push(...await violations(page, name)); };
const none = (found) => assert.equal(found.length, 0, `\n${found.join('\n')}`);

const VIEWS = ['canvas', 'thoughts', 'moodboard', 'design', 'todos', 'connections', 'notes', 'commonplace'];
for (const [tag, options] of [['light', {}], ['dark', { dark: true }], ['small, Indonesian', { width: 390, height: 800, lang: 'id' }]]) {
  inChrome(`axe: every view, ${tag}`, async () => {
    const found = [];
    const page = await newPage(browser, `${server.url}/`, options);
    await check(page, found, 'first page');
    for (const view of VIEWS) { await page.goto(`${server.url}/?view=${view}`, { waitUntil: 'domcontentloaded' }); await check(page, found, view); }
    await page.context().close();
    none(found);
  });
}
});
