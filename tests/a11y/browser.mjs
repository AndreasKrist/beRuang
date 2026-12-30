import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { build } from 'vite';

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

const HERE = 'tests';
const NO_CLOUD = ' ';
/** Stands for the address of the backend in the built files. Each server puts its own in. */
const CLOUD_MARK = 'https://cloud-of-this-test.invalid';

/** Builds the app once, as it is shipped but readable, together with the source files that tests import inside the page. */
export async function buildApp() {
  const outDir = mkdtempSync(join(tmpdir(), 'beruang-app-'));
  const wanted = new Set(readdirSync(HERE, { recursive: true }).filter((f) => f.endsWith('.mjs')).flatMap((f) => [...readFileSync(join(HERE, f), 'utf8').matchAll(/import\('\/(src\/[^']+)'\)/g)].map((m) => m[1])));
  process.env.VITE_CONVEX_URL = CLOUD_MARK;
  await build({
    logLevel: 'error',
    build: {
      outDir, emptyOutDir: true, minify: false, reportCompressedSize: false,
      rollupOptions: { preserveEntrySignatures: 'exports-only', input: { main: 'index.html', signout: 'signout.html', ...Object.fromEntries([...wanted].map((f) => [f, f])) }, output: { entryFileNames: (c) => (c.name.startsWith('src/') ? '[name].js' : 'assets/[name].[hash].js') } },
    },
  });
  return outDir;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };

/** The built app on a port of its own, with or without a backend. `run.mjs` builds it once for all files. */
export async function serve(convexUrl = NO_CLOUD) {
  const own = process.env.BERUANG_TEST_APP ? null : await buildApp();
  const root = own ?? process.env.BERUANG_TEST_APP;
  const kept = new Map();
  // The rules of the real site, so nothing passes here that is blocked there. Only the backend of the test is let in as well.
  const policy = /Content-Security-Policy: (.+)/.exec(readFileSync('public/_headers', 'utf8'))[1].trim().replace('connect-src ', `connect-src ${convexUrl.trim()} ${convexUrl.trim().replace(/^http/, 'ws')} `);
  // Pages adds these to the ones for every page.
  const more = [...readFileSync('public/_headers', 'utf8').replaceAll('\r', '').matchAll(/^(\/.+\/)\*\n(?: {2}.+\n)*? {2}Content-Security-Policy: (.+)$/gm)].map((m) => ({ under: m[1], policy: m[2] }));
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = join(root, path.endsWith('.ts') ? `${path}.js` : path);
    // Like the real site: every other address is the app itself.
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) { if (extname(path) && path !== '/') { res.writeHead(404).end(); return; } file = join(root, 'index.html'); }
    let body = kept.get(file);
    if (!body) { body = readFileSync(file); if (/\.(js|html)$/.test(file)) body = Buffer.from(body.toString('utf8').replaceAll(CLOUD_MARK, convexUrl)); kept.set(file, body); }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Security-Policy': [policy, ...more.filter((m) => path.startsWith(m.under)).map((m) => m.policy)] }).end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://localhost:${server.address().port}`, close: async () => { server.closeAllConnections(); server.close(); if (own) rmSync(own, { recursive: true, force: true }); } };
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
  await page.waitForSelector('.de-canvas .de-scene').catch(async (e) => { throw new Error(`The editor didn’t open. The page says: ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 400)}`, { cause: e }); });
  await page.evaluate(() => {
    const el = document.querySelector('.de-canvas');
    let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))];
    while (f && !f.memoizedProps?.editor) f = f.return;
    window.ed = f.memoizedProps.editor;
  });
}

/** What axe finds wrong by WCAG 2.2 A and AA, as readable lines. */
export async function violations(page, name, skip = []) {
  // axe finds out by its corners whether a window is open over the page, and takes the page for open when it still moves.
  await page.evaluate(async () => {
    await document.fonts.ready;
    const at = () => JSON.stringify([...document.querySelectorAll('dialog[open]')].map((d) => d.getBoundingClientRect()));
    for (let last = '', same = 0, i = 0; same < 3 && i < 60; i++) { const now = at(); same = now === last ? same + 1 : 0; last = now; await new Promise((r) => requestAnimationFrame(r)); }
  });
  if (!await page.evaluate(() => 'axe' in window)) await page.evaluate(axe);
  const found = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'], resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => `${n.target.join(' ')} ${n.html.slice(0, 140)} ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? ''}`) }));
  });
  return found.filter((v) => !skip.includes(v.id)).map((v) => `[${name}] ${v.id} (${v.impact}): ${v.help}\n${v.nodes.slice(0, 6).map((n) => `    ${n}`).join('\n')}${v.nodes.length > 6 ? `\n    and ${v.nodes.length - 6} more` : ''}`);
}

/** Tab goes round inside a window, in both directions, and never gets out. Returns what was wrong. */
export async function roundInside(page, selector) {
  const wrong = [];
  const where = () => page.evaluate((s) => { const a = document.activeElement; const el = [...document.querySelectorAll(s)].at(-1); return { inside: !!el?.contains(a), on: `${a.tagName}.${a.className} ${a.getAttribute('aria-label') ?? a.textContent?.slice(0, 30) ?? ''}` }; }, selector);
  const start = await where();
  if (!start.inside) wrong.push(`the focus starts outside, on ${start.on}`);
  const stops = await page.evaluate((s) => [...[...document.querySelectorAll(s)].at(-1).querySelectorAll('a[href], button:not(:disabled), input, select, textarea, [tabindex="0"]')].filter((e) => e.getClientRects().length).length, selector);
  for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < Math.min(stops, 40) + 2; i++) {
    await page.keyboard.press(key);
    const now = await where();
    // Between the last and the first control of a real <dialog>, Chrome itself is a stop of its own.
    if (!now.inside && !/^BODY/.test(now.on)) { wrong.push(`${key} got out, to ${now.on}`); break; }
  }
  return wrong;
}
