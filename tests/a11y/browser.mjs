import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

/* The editor in a real browser, without the cloud unless a test brings its own, for tests that need to see and use the page. */

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

/** Chrome or Edge from this computer. Null where there is neither, so the tests can say they were skipped. */
export async function openBrowser(args = []) {
  for (const channel of ['chrome', 'msedge']) {
    const browser = await chromium.launch({ channel, headless: true, args }).catch(() => null);
    if (browser) return browser;
  }
  return null;
}

export async function serve(convexUrl = ' ') {
  process.env.VITE_CONVEX_URL = convexUrl;
  // Test files run side by side: with one shared cache their servers wait for each other for ever.
  const server = await createServer({ logLevel: 'error', cacheDir: `node_modules/.vite-a11y/${basename(process.argv[1], '.test.mjs')}`, server: { port: 0, strictPort: false } });
  await server.listen();
  return { url: `http://localhost:${server.httpServer.address().port}`, close: () => server.close() };
}

/** Opens the editor once, so the server has every file ready before several pages ask for them together. */
export async function warm(browser, server) {
  if (!browser) return;
  const page = await openEditor(browser, server.url);
  await page.context().close();
}

export async function newPage(browser, url, { lang = 'en', width = 1440, height = 900, dark = false, token = '' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce' });
  await context.addInitScript(([l, t]) => { if (t) localStorage.setItem('beruang_session_token_v1', t); localStorage.setItem('beruang:lang', l); localStorage.setItem('beruang:onboarding-done', '1'); }, [lang, token]);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  return page;
}

/** A new design with a bit of everything on it. */
export async function openEditor(browser, base, options) {
  const page = await newPage(browser, `${base}/?view=design`, options);
  await page.locator('.designs button', { hasText: /New design|Desain baru/i }).first().click();
  await page.waitForSelector('.new-design button, .de-canvas .de-scene');
  if (await page.locator('.new-design').count()) await page.locator('.new-design button', { hasText: /Blank design|Desain kosong/i }).click();
  await hook(page);
  return page;
}

/** Waits for the editor and makes it `window.ed`. */
export async function hook(page) {
  await page.waitForSelector('.de-canvas .de-scene');
  await page.evaluate(() => {
    const el = document.querySelector('.de-canvas');
    let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))];
    while (f && !f.memoizedProps?.editor) f = f.return;
    window.ed = f.memoizedProps.editor;
  });
}

/** What axe finds wrong by WCAG 2.2 A and AA, as readable lines. */
export async function violations(page, name, skip = []) {
  if (!await page.evaluate(() => 'axe' in window)) await page.evaluate(axe);
  const found = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'], resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => `${n.target.join(' ')} ${n.html.slice(0, 140)} ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? ''}`) }));
  });
  return found.filter((v) => !skip.includes(v.id)).map((v) => `[${name}] ${v.id} (${v.impact}): ${v.help}\n${v.nodes.slice(0, 6).map((n) => `    ${n}`).join('\n')}${v.nodes.length > 6 ? `\n    and ${v.nodes.length - 6} more` : ''}`);
}
