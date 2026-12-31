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

inChrome('a link to the prices lands on them, though they arrive later, and a paid plan only lists what is more', async () => {
  const cloud = 'http://cloud.localhost:9';
  const own = await serve(cloud);
  const plan = (name, priceMonthly, maxFileSizeKb, features) => ({ id: name, slug: name.toLowerCase(), name, description: '', accent: 'cobalt', priceMonthly, currency: priceMonthly ? 'IDR' : 'USD', billingPeriod: priceMonthly ? 'month' : 'free', maxSpaces: 2, maxStorageMb: 16, maxFiles: 200, maxFileSizeKb, features, isHighlighted: false });
  const plans = [plan('Free', 0, 2048, ['JSON backup & restore']), plan('Kreatif', 14900, 1024, ['JSON Backup & Restore', 'Shared boards'])];
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 860 } });
    await context.route(`${cloud}/**`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
      await new Promise((r) => setTimeout(r, 1200));
      return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { status: 'success', value: plans } });
    });
    const page = await context.newPage();
    await page.goto(`${own.url}/#pricing`, { waitUntil: 'domcontentloaded' });
    await page.locator('#pricing').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    const top = await page.evaluate(() => document.querySelector('#pricing').getBoundingClientRect().top);
    assert.ok(Math.abs(top) < 4, `the prices are ${top} px away at ${width}`);
    const [free, paid] = await page.locator('.landing-plan').allInnerTexts();
    assert.match(free, /Rp 0[\s\S]*JSON backup/);
    assert.match(paid, /Everything in Free, plus:[\s\S]*Shared boards/);
    assert.doesNotMatch(paid, /JSON backup/i);
    await page.mouse.move(200, 400);
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(900);
    assert.ok(await page.evaluate(() => document.querySelector('#pricing').getBoundingClientRect().top) > 200, 'and then the page is theirs');
    await context.close();
  }
  await own.close();
});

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
