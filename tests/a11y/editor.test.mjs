import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, openEditor, serve, violations, warm } from './browser.mjs';

/*
 * The design editor checked by axe-core in a real Chrome, in every panel, and used with nothing but a keyboard.
 * What this can't tell is how it sounds: see "Aksesibilitas" in design/design-editor-roadmap.md.
 */

describe('design editor', { concurrency: 5 }, () => {
let browser; let server;
before(async () => { [browser, server] = await Promise.all([openBrowser(), serve()]); await warm(browser, server); });
after(async () => { await browser?.close(); await server?.close(); });
const inChrome = (name, fn) => test(name, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));

const fill = (page) => page.evaluate(async () => {
  const { createNode, solid } = await import('/src/design/model/document.ts');
  const { insertChart, newChart } = await import('/src/design/model/charts.ts');
  const { insertQr } = await import('/src/design/model/qr.ts');
  ed.edit((e) => {
    const f = e.insert(createNode('frame', { parentId: ed.state.pageId, order: 'V', name: 'Post', width: 800, height: 600 })).id;
    e.insert(createNode('text', { parentId: f, order: 'A', name: 'Title', text: 'Hello', x: 20, y: 20 }));
    e.insert(createNode('rectangle', { parentId: f, order: 'B', name: 'Box', x: 20, y: 100, fills: [solid('#2653F5')] }));
    insertChart(e, newChart('pie', [['', 'S'], ['Jan', '4'], ['Feb', '0']]), f, 200, 100, 300, 260, 'Chart');
    insertQr(e, { text: 'a', level: 'M', soft: false, quiet: true }, f, 520, 100, 200, 'QR');
    return [f];
  });
  ed.zoomToFit();
});
const pick = (page, name) => page.evaluate((n) => ed.select(n ? [Object.values(ed.state.doc.nodes).find((k) => k.name === n).id] : []), name);
const picked = (page) => page.evaluate(() => ed.state.selection.map((id) => ed.state.doc.nodes[id].name).join());
const check = async (page, found, name, skip) => { await page.waitForTimeout(300); found.push(...await violations(page, name, skip)); };
const none = (found) => assert.equal(found.length, 0, `\n${found.join('\n')}`);

for (const [tag, options] of [['light', {}], ['dark', { dark: true }], ['small, Indonesian', { width: 1000, height: 800, lang: 'id' }]]) {
  inChrome(`axe: the settings of every kind of layer, ${tag}`, async () => {
    const found = [];
    const page = await openEditor(browser, server.url, options);
    await fill(page);
    for (const name of ['', 'Post', 'Title', 'Box', 'Chart', 'QR']) { await pick(page, name); await check(page, found, `settings of ${name || 'the page'}`); }
    await pick(page, 'Box');
    await page.locator('.de-props .de-chip').first().click();
    await check(page, found, 'color picker');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+/');
    await check(page, found, 'quick actions');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+D');
    await check(page, found, 'inspect');
    await page.context().close();
    none(found);
  });
  inChrome(`axe: every tab and library, ${tag}`, async () => {
    const found = [];
    const page = await openEditor(browser, server.url, options);
    await fill(page);
    for (const i of [0, 1, 3, 2]) { await page.locator('.de-left-tabs button').nth(i).click(); await check(page, found, `left tab ${i + 1}`); }
    const parts = page.locator('.de-assets__search .de-pills button');
    for (let i = 0, n = await parts.count(); i < n; i++) { await parts.nth(i).click(); await page.waitForTimeout(250); await check(page, found, `library "${await parts.nth(i).innerText()}"`); }
    // A menu is a layer over the page for a moment, not a part of it.
    await page.locator('.de-zoom > button[aria-haspopup=menu]').click();
    await check(page, found, 'zoom menu', ['region']);
    await page.context().close();
    none(found);
  });
}

inChrome('axe: the list of designs and the window for a new one', async () => {
  const found = [];
  const page = await newPage(browser, `${server.url}/?view=design`);
  await page.waitForSelector('.designs');
  await check(page, found, 'designs');
  await page.locator('.designs button', { hasText: /New design/i }).first().click();
  await check(page, found, 'new design');
  none(found);
});

inChrome('keyboard: F6 visits every part, arrows work in tabs and tools, Enter adds a shape', async () => {
  const page = await openEditor(browser, server.url);
  const where = () => page.evaluate(() => { const a = document.activeElement; return a.closest('.de-side--left') ? 'left' : a.closest('.de-toolbar') ? 'tools' : a.closest('.de-side--right') ? 'right' : a.closest('.de-canvas') ? 'canvas' : a.tagName; });
  await page.locator('.de-canvas').focus();
  const seen = [];
  for (let i = 0; i < 4; i++) { await page.keyboard.press('F6'); seen.push(await where()); }
  assert.deepEqual(seen, ['tools', 'right', 'left', 'canvas']);
  await page.keyboard.press('r');
  await page.keyboard.press('Enter');
  assert.equal(await picked(page), 'Rectangle');
  const x = () => page.evaluate(() => ed.state.doc.nodes[ed.state.selection[0]].x);
  const from = await x();
  await page.keyboard.press('Shift+ArrowRight');
  assert.equal(await x(), from + 10);
  await page.waitForFunction(() => /Rectangle/.test(document.querySelector('p.sr-only[role=status]')?.textContent ?? ''));
  await page.keyboard.press('Shift+F6');
  assert.equal(await where(), 'left');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.querySelector('.de-left-tabs [aria-selected=true]').id), 'de-tab-tokens');
  await page.keyboard.press('Home');
  await page.locator('.de-tree').focus();
  await page.keyboard.press('ContextMenu');
  assert.equal(await page.locator('[role=menu]').count(), 1, 'the menu key opens the menu of the layer');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+/');
  await page.keyboard.type('ellipse');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => ed.state.tool), 'ellipse');
});

inChrome('keyboard: Tab gets everywhere, out again, and it always shows where you are', async () => {
  const page = await openEditor(browser, server.url);
  await fill(page);
  await pick(page, 'Box');
  // Fades would still be running when the look is read.
  await page.addStyleTag({ content: '* { transition: none !important; }' });
  await page.locator('.de-file button').first().focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const stops = [];
  for (let i = 0; i < 260; i++) {
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const look = (n) => { const s = getComputedStyle(n); return [s.outlineStyle, s.outlineWidth, s.boxShadow, s.borderColor, s.backgroundColor].join(); };
      const box = [el, el.closest('label, .de-select, .de-field') ?? el, el.parentElement];
      const on = box.map(look).join();
      el.blur();
      const off = box.map(look).join();
      el.focus({ preventScroll: true });
      const r = el.getBoundingClientRect();
      return { name: `${el.tagName}.${el.className?.baseVal ?? el.className} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}"`, area: (el.closest('.de-side--left, .de-toolbar, .de-side--right, .de-canvas')?.className ?? '').split(' ').find((c) => /^de-(side--|toolbar$|canvas)/.test(c)) ?? '', shows: on !== off, size: r.width * r.height, stuck: el.classList.contains('de-canvas') };
    });
    if (at) stops.push(at);
    if (at?.stuck) await page.keyboard.press('Escape');
    if (stops.length > 40 && at?.name === stops[0].name) break;
    await page.keyboard.press('Tab');
    await page.waitForTimeout(15);
  }
  assert.deepEqual([...new Set(stops.map((s) => s.area))].filter((a) => a.startsWith('de-')).sort(), ['de-canvas', 'de-side--left', 'de-side--right', 'de-toolbar']);
  assert.deepEqual(stops.filter((s) => !s.shows).map((s) => s.name), [], 'these don’t show that they have the focus');
  assert.deepEqual(stops.filter((s) => s.size < 4).map((s) => s.name), [], 'these can’t be seen');
});
});
