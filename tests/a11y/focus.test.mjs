import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, openEditor, roundInside, serve, violations } from './browser.mjs';

/* Windows, the list of layers and what is read out: used with nothing but the keyboard, in a real Chrome. */

describe('editor by keyboard', { concurrency: 4 }, () => {
let browser; let server;
before(async () => { [browser, server] = await Promise.all([openBrowser(), serve()]); });
after(async () => { await browser?.close(); await server?.close(); });
const inChrome = (name, fn) => test(name, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
const none = (found) => assert.equal(found.length, 0, `\n${found.join('\n')}`);

const draw = (page) => page.evaluate(async () => {
  const { createNode, solid } = await import('/src/design/model/document.ts');
  ed.edit((e) => {
    const f = e.insert(createNode('frame', { parentId: ed.state.pageId, order: 'V', name: 'Post', width: 800, height: 600 })).id;
    for (const [i, name] of ['Title', 'Box', 'Ring'].entries()) e.insert(createNode(i ? 'rectangle' : 'text', { parentId: f, order: 'ABC'[i], name, text: 'Hello', x: 20 + i * 200, y: 100, fills: [solid('#2653F5')] }));
    e.insert(createNode('rectangle', { parentId: ed.state.pageId, order: 'Z', name: 'Alone', x: 900 }));
    return [f];
  });
  ed.zoomToFit();
});
const focused = (page) => page.evaluate(() => { const a = document.activeElement; return a.getAttribute('aria-label') ?? a.className; });
const picked = (page) => page.evaluate(() => ed.state.selection.map((id) => ed.state.doc.nodes[id].name).join());
const says = (page, text) => page.waitForFunction((t) => [...document.querySelectorAll('p.sr-only[role=status]')].some((p) => new RegExp(t).test(p.textContent)), text, { timeout: 4000 }).catch(async () => assert.fail(`never read out: ${text}, but ${await page.evaluate(() => [...document.querySelectorAll('p.sr-only[role=status]')].map((p) => p.textContent).join(' | '))}`));

inChrome('windows: the focus goes in, stays in, and comes back to what opened them', async () => {
  const wrong = [];
  const page = await openEditor(browser, server.url);
  await draw(page);
  const button = (name) => async () => { const b = page.locator('.de-side--right, .de-toolbar').getByRole('button', { name, exact: true }).first(); await b.focus(); await page.keyboard.press('Enter'); };
  const windows = [
    ['quick actions', '.de-cmd', async () => { await page.locator('.de-canvas').focus(); await page.keyboard.press('Control+/'); }],
    ['all tools', '.de-cmd', button('All tools')],
    ['versions', '.de-versions', button('Version history')],
    ['preview', '.de-player', button('Play prototype')],
    ['page color', '.de-popover', async () => { await page.evaluate(() => ed.select([])); await page.waitForTimeout(100); await page.locator('.de-side--right .de-chip').first().focus(); await page.keyboard.press('Enter'); }],
  ];
  for (const [name, box, open] of windows) {
    await open();
    await page.waitForSelector(box);
    await page.waitForTimeout(150);
    const found = [...await roundInside(page, box), ...await violations(page, name, ['region'])];
    await page.keyboard.press('Escape');
    await page.waitForSelector(box, { state: 'detached', timeout: 2000 }).catch(() => found.push('Escape doesn’t close it'));
    const back = await focused(page);
    if (back === null || back === '' || await page.evaluate(() => document.activeElement === document.body)) found.push('the focus is lost afterwards');
    wrong.push(...found.map((f) => `${name}: ${f}`));
    await page.evaluate(() => document.activeElement.blur());
  }
  // Opened with a button, it is exactly that button that has the focus again.
  await button('Version history')();
  await page.waitForSelector('.de-versions');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.de-versions', { state: 'detached' });
  assert.equal(await focused(page), 'Version history');
  await page.context().close();
  none(wrong);
});

inChrome('windows on the list of designs give the focus back too', async () => {
  const wrong = [];
  const page = await newPage(browser, `${server.url}/?view=design`);
  for (const name of [/New design/i, /Brand kit/i]) {
    const opener = page.locator('.designs button', { hasText: name }).first();
    await opener.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(400);
    const found = [...await roundInside(page, 'dialog[open]'), ...await violations(page, String(name))];
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'detached' });
    if (!await opener.evaluate((el) => el === document.activeElement)) found.push(`the focus went to ${await focused(page)}`);
    wrong.push(...found.map((f) => `${name}: ${f}`));
  }
  await page.context().close();
  none(wrong);
});

inChrome('layers: a tree with arrows, Home, End, Shift, Enter to rename and Space to hide', async () => {
  const page = await openEditor(browser, server.url);
  await draw(page);
  await page.evaluate(() => ed.select([]));
  const tree = page.locator('.de-tree');
  await tree.focus();
  const press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
  await press('ArrowDown');
  assert.equal(await picked(page), 'Alone');
  await press('ArrowDown');
  assert.equal(await picked(page), 'Post');
  const row = (name) => page.locator('[role=treeitem]', { hasText: name });
  assert.equal(await row('Post').getAttribute('aria-expanded'), 'false');
  assert.deepEqual([await row('Post').getAttribute('aria-posinset'), await row('Post').getAttribute('aria-setsize')], ['2', '2']);
  await press('ArrowRight');
  assert.equal(await row('Post').getAttribute('aria-expanded'), 'true');
  await press('ArrowRight');
  assert.equal(await picked(page), 'Ring', 'right on an open frame goes to its first layer');
  assert.equal(await tree.getAttribute('aria-activedescendant'), await row('Ring').getAttribute('id'));
  await press('Shift+ArrowDown', 'Shift+ArrowDown');
  assert.equal(await picked(page), 'Ring,Box,Title');
  await press('Shift+ArrowUp');
  assert.equal(await picked(page), 'Ring,Box', 'and lets go again');
  await press('End');
  assert.equal(await picked(page), 'Title');
  await press('ArrowLeft');
  assert.equal(await picked(page), 'Post', 'left goes to the frame');
  await press('Home');
  assert.equal(await picked(page), 'Alone');

  await press('Enter');
  await page.keyboard.type('Lonely');
  await press('Enter');
  assert.equal(await picked(page), 'Lonely');
  assert.ok(await tree.evaluate((el) => el === document.activeElement), 'the keys go on in the tree');
  await press(' ');
  assert.equal(await page.evaluate(() => ed.state.doc.nodes[ed.state.selection[0]].visible), false);
  await says(page, 'Lonely hidden');
  assert.equal(await row('Lonely').getAttribute('aria-label'), 'Lonely, hidden');
  await press(' ');
  await says(page, 'Lonely shown');
  await press('F2', 'Escape');
  assert.ok(await tree.evaluate((el) => el === document.activeElement), 'also after giving up');
  await page.context().close();
});

inChrome('read out: what is selected, what undo did, and that there is nothing left to undo', async () => {
  const page = await openEditor(browser, server.url);
  await draw(page);
  await page.locator('.de-canvas').focus();
  await page.evaluate(() => ed.select([Object.values(ed.state.doc.nodes).find((n) => n.name === 'Box').id]));
  await says(page, '^Box selected');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+z');
  await says(page, '^Undone: Box');
  await page.keyboard.press('Control+Shift+z');
  await says(page, '^Redone: Box');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await says(page, '^Undone in \\d+ layers');
  await page.keyboard.press('Control+z');
  await says(page, 'Nothing to undo');
  await page.context().close();
});
});
