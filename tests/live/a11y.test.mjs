import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hook, newPage, openBrowser, roundInside, serve, violations } from '../a11y/browser.mjs';
import { createDocument, createNode, Edit, packDocument, solid } from '../../src/design/model/document.ts';
import { missingBackend, startBackend } from './backend.mjs';

/* Pages that only exist with an account or a share link, checked by axe-core and with the keyboard. */

describe('signed in and shared, for everyone', { concurrency: 4, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend;
  /** One account per language: the language belongs to the account, so it changes on all of its pages at once. */
  const who = {};
  const space = 'studio-space';
  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    for (const lang of ['en', 'id']) {
      const me = (await backend.mutation('auth:registerWithEmail', { name: 'Ana', email: `ana-${lang}@example.test`, password: `made-up-${crypto.randomUUID()}` })).sessionToken;
      const as = (path, args) => backend.mutation(path, { sessionToken: me, ...args });
      await as('workspace:upsertSpace', { id: space, name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
      const e = new Edit(createDocument('Poster', `design-shared-${lang}`));
      const page = Object.keys(e.pages)[0];
      const card = e.insert(createNode('frame', { parentId: page, order: 'V', name: 'Card', width: 900, height: 600, fills: [solid('#FFC928')] })).id;
      e.insert(createNode('text', { parentId: card, order: 'C', name: 'Words', x: 60, y: 300, text: 'Halo', textStyle: { fontSize: 60 } }));
      await as('designs:save', { id: `design-shared-${lang}`, spaceId: space, name: 'Poster', parts: [JSON.stringify(packDocument(e.finish()))], base: 0, saveId: 'first-save', imageStorageIds: [] });
      who[lang] = { me, share: (await as('designs:createOrUpdateShareLink', { designId: `design-shared-${lang}`, mode: 'design', access: 'comment' })).token };
    }
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });
  const inChrome = (name, fn) => test(name, { timeout: 100_000 }, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
  const none = (found) => assert.equal(found.length, 0, `\n${found.join('\n')}`);
  const check = async (page, found, name, skip) => { await page.waitForTimeout(300); found.push(...await violations(page, name, skip)); };
  /** Past the tour that new accounts get. */
  const enter = async (where, options = {}) => {
    const page = await newPage(browser, `${server.url}/${where}`, { token: who[options.lang ?? 'en'].me, ...options });
    const skip = page.locator('button', { hasText: /Skip for now|Lewati/ });
    await page.waitForSelector('main, .de-canvas, button:has-text("Skip for now"), button:has-text("Lewati")');
    await page.waitForTimeout(600);
    if (await skip.count()) { await skip.click(); await page.locator('button', { hasText: /Go to Home|Masuk ke Beranda/ }).last().click(); await page.goto(`${server.url}/${where}`, { waitUntil: 'domcontentloaded' }); }
    return page;
  };

  for (const [tag, options] of [['light', {}], ['small, Indonesian', { width: 390, height: 800, lang: 'id' }]]) {
    inChrome(`the share page in every mode, ${tag}`, async () => {
      const found = [];
      const page = await newPage(browser, `${server.url}/design-share/${who[options.lang ?? 'en'].share}`, { ...options, token: who[options.lang ?? 'en'].me });
      await page.waitForSelector('.de-canvas .de-scene');
      const modes = page.locator('[role=group] button[aria-pressed]');
      const count = await modes.count();
      assert.ok(count >= 2, 'there are modes');
      for (let i = 0; i < count; i++) { const b = modes.nth(i); if (!await b.isVisible()) continue; const name = await b.innerText(); await b.click(); await check(page, found, `share page, ${name}`); if (await page.locator('.de-player').count()) { found.push(...await roundInside(page, '.de-player')); await page.keyboard.press('Escape'); } }
      await page.context().close();
      const gone = await newPage(browser, `${server.url}/design-share/${'x'.repeat(24)}`, options);
      await gone.waitForSelector('h1');
      await check(gone, found, 'a link that doesn’t work');
      await gone.context().close();
      none(found);
    });
    inChrome(`home, settings and their windows, ${tag}`, async () => {
      const found = [];
      const page = await enter(`?home=1`, options);
      await check(page, found, 'home');
      await page.keyboard.press('Control+k');
      await page.waitForSelector('dialog[open]');
      await check(page, found, 'find');
      found.push(...await roundInside(page, 'dialog[open]'));
      await page.keyboard.press('Escape');
      for (const view of ['canvas', 'thoughts', 'moodboard', 'design', 'todos', 'connections', 'notes', 'commonplace']) { await page.goto(`${server.url}/?view=${view}&space=${space}`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('main'); await check(page, found, view); }
      for (const name of [/^Settings$|^Pengaturan$/, /How it works|Cara kerja/]) {
        await page.goto(`${server.url}/?home=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('main');
        const button = page.locator('button', { hasText: name }).first();
        // On a phone the list of spaces is a drawer.
        const menu = page.locator('.mobile-menu-btn');
        if (await menu.isVisible() && await button.evaluate((el) => !!el.closest('[inert]') || !el.getClientRects().length)) { await menu.click(); await check(page, found, 'the drawer'); }
        await button.click();
        await check(page, found, String(name));
        if (await page.locator('dialog[open]').count()) { found.push(...(await roundInside(page, 'dialog[open]')).map((w) => `${name}: ${w}`)); await page.keyboard.press('Escape'); }
      }
      await page.context().close();
      none(found);
    });
  }

  inChrome('every other window of the dashboard: axe, the focus stays in and comes back', async () => {
    const found = [];
    const page = await enter(`?view=thoughts&space=${space}`);
    const at = (role, name) => page.getByRole(role, { name }).first();
    const windows = [
      ['ask Bear', null, () => at('button', /^Ask Bear$/)],
      ['share the space', null, () => at('button', /^Share Studio$/)],
      ['guide', null, () => at('button', /How it works/)],
      ['find', null, () => at('button', /Find or add/)],
    ];
    for (const [name, view, opener] of windows) {
      if (view) await page.goto(`${server.url}/?view=${view}&space=${space}`, { waitUntil: 'domcontentloaded' });
      const button = opener();
      await button.scrollIntoViewIfNeeded();
      await button.focus();
      await page.keyboard.press('Enter');
      // The Bear is a panel next to the page: the page stays usable, so the focus may leave it.
      const box = name === 'ask Bear' ? '.bear-panel' : 'dialog[open]';
      await page.waitForSelector(box).catch(() => assert.fail(`${name} didn’t open`));
      await check(page, found, name);
      if (box === 'dialog[open]') found.push(...(await roundInside(page, box)).map((w) => `${name}: ${w}`));
      await page.keyboard.press('Escape');
      await page.waitForSelector(box, { state: 'detached', timeout: 3000 }).catch(() => found.push(`${name}: Escape doesn’t close it`));
      if (!await button.evaluate((el) => el === document.activeElement)) found.push(`${name}: the focus didn’t come back`);
    }
    await page.getByRole('button', { name: 'New space' }).first().click();
    await check(page, found, 'new space');
    await page.context().close();
    none(found);
  });

  inChrome('the Share window of the editor, and the list of versions with something in it', async () => {
    const found = [];
    const page = await enter(`?view=design&space=${space}&design=design-shared-en`);
    await hook(page);
    for (const [name, box] of [['Share', '.de-share-modal'], ['Version history', '.de-versions']]) {
      const opener = page.locator('.de-side--right').getByRole('button', { name, exact: true });
      await opener.focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector(box);
      if (box === '.de-versions') { await page.locator('.de-versions input').fill('First'); await page.keyboard.press('Enter'); await page.waitForSelector('.de-version-row'); }
      await check(page, found, name, ['region']);
      found.push(...await roundInside(page, box));
      await page.keyboard.press('Escape');
      await page.waitForSelector(box, { state: 'detached' });
      if (!await opener.evaluate((el) => el === document.activeElement)) found.push(`${name}: the focus didn’t come back`);
    }
    await page.context().close();
    none(found);
  });
});
