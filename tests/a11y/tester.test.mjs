import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { openBrowser, openEditor, serve } from './browser.mjs';

/* What somebody ran into who made real work with the editor, done again with the mouse and the keys. */

describe('building things in Chrome', { concurrency: 3 }, () => {
let browser; let server;
before(async () => { [browser, server] = await Promise.all([openBrowser(), serve()]); });
after(async () => { await browser?.close(); await server?.close(); });
const inChrome = (name, fn) => test(name, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));

const add = (page, list) => page.evaluate(async (list) => {
  const { createNode, solid } = await import('/src/design/model/document.ts');
  const ids = [];
  ed.edit((e) => { for (const { color, into, ...n } of list) { const parentId = into === undefined ? ed.state.pageId : ids[into]; ids.push(e.insert(createNode(n.type, { parentId, order: e.topOrder(parentId), ...(color ? { fills: [solid(color)] } : {}), ...n })).id); } return []; });
  ed.showRect({ x: 0, y: 0, width: 900, height: 600 });
  return ids;
}, list);
const at = async (page, x, y) => { const r = await page.locator('.de-canvas').boundingBox(); const c = await page.evaluate(() => ed.state.camera); return [r.x + (x - c.x) * c.zoom, r.y + (y - c.y) * c.zoom]; };
const node = (page, id) => page.evaluate((id) => ed.state.doc.nodes[id], id);
const picked = (page) => page.evaluate(() => ed.state.selection.map((id) => ed.state.doc.nodes[id]));
const menu = async (page, name) => { await page.locator('.de-canvas').focus(); const r = await page.locator('.de-canvas').boundingBox(); const s = await page.evaluate(async () => { const { worldBounds } = await import('/src/design/model/document.ts'); const b = worldBounds(ed.state.doc.nodes, ed.state.selection[0]); const c = ed.state.camera; return [(b.x + b.width / 2 - c.x) * c.zoom, (b.y + b.height / 2 - c.y) * c.zoom]; }); await page.mouse.click(r.x + s[0], r.y + s[1], { button: 'right' }); await page.getByRole('menuitem', { name }).click(); };

inChrome('a card with title, text, chip and button in the selected frame, by clicks and keys, becomes a component', async () => {
  const page = await openEditor(browser, server.url);
  const [screen] = await add(page, [{ type: 'frame', width: 390, height: 600 }, { type: 'frame', x: 450, width: 390, height: 600 }]);
  const canvas = page.locator('.de-canvas');
  await page.evaluate((id) => ed.select([id]), screen);
  await canvas.focus();
  for (const key of ['f', 'Enter']) await page.keyboard.press(key);
  let [card] = await picked(page);
  assert.deepEqual([card.type, card.parentId], ['frame', screen]);
  for (const words of ['Title', 'Body']) {
    for (const key of ['t', 'Enter']) await page.keyboard.press(key);
    await page.keyboard.type(words);
    await page.keyboard.press('Escape');
    const [text] = await picked(page);
    assert.deepEqual([text.text, text.parentId], [words, card.id]);
  }
  await page.getByRole('tab', { name: 'Assets' }).click();
  for (const name of [/^Chip/, /^Button/]) {
    await page.locator('.de-assets .de-asset-card').filter({ hasText: name }).last().click();
    const [made] = await picked(page);
    assert.ok(made.instanceOf, 'an instance');
    assert.equal(made.parentId, card.id);
  }
  await page.evaluate((id) => ed.select([id]), card.id);
  await canvas.focus();
  await page.keyboard.press('Shift+A');
  await page.getByRole('button', { name: 'Create component' }).first().click();
  card = await node(page, card.id);
  assert.ok(card.component && card.layout && card.sizeY === 'hug');
  await page.context().close();
});

inChrome('move to frame from the menu, cut and paste in place without permission for the clipboard', async () => {
  const page = await openEditor(browser, server.url);
  const [, b, box] = await add(page, [{ type: 'frame', name: 'First', width: 390, height: 500, color: '#FFFFFF' }, { type: 'frame', name: 'Second', x: 450, width: 390, height: 500 }, { type: 'rectangle', name: 'Box', into: 0, x: 50, y: 80, color: '#2653F5' }]);
  await page.evaluate((id) => ed.select([id]), box);
  await menu(page, /Move to frame/);
  const dialog = page.getByRole('dialog', { name: /Move to frame/ });
  await page.keyboard.type('sec');
  assert.equal(await dialog.getByRole('option').count(), 1);
  await page.keyboard.press('Enter');
  let n = await node(page, box);
  assert.deepEqual([n.parentId, n.x, n.y], [b, 50, 80]);
  assert.match(await page.locator('.de-notice').innerText(), /1 layer moved to Second/);
  await menu(page, /^Cut/);
  assert.equal(await node(page, box), undefined);
  await page.evaluate((id) => ed.select([id]), b);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Shift+F10').catch(() => {});
  await page.keyboard.press('Escape');
  await page.evaluate((id) => ed.select([id]), b);
  await menu(page, /Paste in place/);
  await page.waitForFunction(() => ed.state.selection.length === 1 && ed.state.doc.nodes[ed.state.selection[0]].name === 'Box');
  [n] = await picked(page);
  assert.deepEqual([n.parentId, n.x, n.y], [b, 50, 80]);
  await page.context().close();
});

inChrome('the layer list scrolls while something is dragged, drops into closed frames, and between rows without falling into one', async () => {
  const page = await openEditor(browser, server.url);
  const ids = await add(page, [{ type: 'frame', name: 'Bottom', width: 100, height: 100 }, ...Array.from({ length: 60 }, (_, i) => ({ type: 'rectangle', name: `R${i}`, x: i * 5 })), { type: 'rectangle', name: 'Mover' }]);
  const tree = page.getByRole('tree');
  const box = await tree.boundingBox();
  const row = (id) => page.locator(`#de-row-${id}`);
  const from = await row(ids.at(-1)).boundingBox();
  await page.mouse.move(from.x + 60, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  await page.mouse.move(box.x + 80, box.y + box.height - 8, { steps: 6 });
  await page.waitForFunction(() => { const t = document.querySelector('.de-tree'); return t.scrollTop > 0 && t.scrollTop + t.clientHeight >= t.scrollHeight - 2; }, null, { timeout: 10_000 });
  const to = await row(ids[0]).boundingBox();
  // On the edge of a row: a line, not into the frame.
  await page.mouse.move(to.x + 80, to.y + 3, { steps: 3 });
  assert.equal(await row(ids[0]).getAttribute('data-drop'), 'above');
  await page.mouse.move(to.x + 80, to.y + 14, { steps: 3 });
  assert.equal(await row(ids[0]).getAttribute('data-drop'), 'inside');
  assert.equal(await row(ids[0]).getAttribute('data-drop-label'), 'Into this');
  await page.mouse.up();
  assert.equal((await node(page, ids.at(-1))).parentId, ids[0]);
  await page.context().close();
});

inChrome('Enter adds a shape also when a picture is selected or the list has the focus, and after Ctrl+D the keys are about the copy', async () => {
  const page = await openEditor(browser, server.url);
  const [, photo, text] = await add(page, [{ type: 'frame', width: 600, height: 500 }, { type: 'rectangle', into: 0, x: 20, y: 20, fills: [{ id: 'p', type: 'image', imageId: 'x', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }] }, { type: 'text', into: 0, x: 200, y: 20, text: 'Words' }]);
  await page.evaluate((id) => ed.select([id]), photo);
  await page.getByRole('tree').focus();
  for (const key of ['r', 'Enter']) await page.keyboard.press(key);
  const [made] = await picked(page);
  assert.equal(made.type, 'rectangle');
  assert.notEqual(made.id, photo);
  assert.equal(await page.evaluate(() => ed.state.editingCrop), null);
  await page.evaluate((id) => ed.select([id]), text);
  await page.locator(`#de-row-${text}`).click();
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.de-name-input').count(), 0);
  assert.notEqual(await page.evaluate(() => ed.state.editingText), null);
  await page.context().close();
});

inChrome('line breaks stay: with Enter, pasted, and put in by a program without a key', async () => {
  const page = await openEditor(browser, server.url);
  const [id] = await add(page, [{ type: 'text', x: 50, y: 50, text: 'x' }]);
  const words = async (go) => { await page.evaluate((id) => { ed.edit((e) => e.patch(id, { text: 'x' })); ed.select([id]); ed.set({ editingText: id }); }, id); await page.waitForSelector('.de-textbox [contenteditable]'); await go(); const { text } = await node(page, id); await page.keyboard.press('Escape'); return text; };
  assert.equal(await words(async () => { await page.keyboard.type('One'); await page.keyboard.press('Enter'); await page.keyboard.type('Two'); }), 'One\nTwo');
  assert.equal(await words(() => page.keyboard.insertText('One\nTwo\n\nThree')), 'One\nTwo\n\nThree');
  assert.equal(await words(async () => {
    const cdp = await page.context().newCDPSession(page);
    await page.keyboard.insertText('One');
    await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' });
    await page.keyboard.insertText('Two');
  }), 'One\nTwo');
  assert.equal(await words(() => page.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'One\r\nTwo'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })), 'One\nTwo');
  await page.context().close();
});

inChrome('a text style gets a name, and the panel tells about signs no font has, cut off words and what is behind them', async () => {
  const page = await openEditor(browser, server.url);
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const [, , id, over] = await add(page, [{ type: 'frame', width: 600, height: 500 }, { type: 'rectangle', into: 0, width: 300, height: 200, color: '#16161A' }, { type: 'text', into: 0, x: 20, y: 20, width: 90, height: 20, textResize: 'fixed', text: 'Go ✦ with far too many words', color: '#FFFFFF' }, { type: 'text', into: 0, x: 20, y: 300, text: 'Plain', color: '#FFFFFF' }]);
  await page.evaluate((id) => ed.select([id]), id);
  const side = page.locator('.de-side--right');
  await side.getByText(/No font has these characters.*✦/).waitFor();
  assert.match(await side.locator('.de-contrast-pill').innerText(), /^18.*AAA/);
  await side.getByRole('button', { name: 'Fit the height' }).click();
  assert.ok((await node(page, id)).height > 60);
  await page.evaluate((id) => ed.select([id]), over);
  assert.match(await side.locator('.de-contrast-pill').innerText(), /^1:1 Low/i);
  await side.getByRole('button', { name: 'Save as text style' }).click();
  await page.keyboard.type('Lead');
  await page.keyboard.press('Enter');
  const style = await page.evaluate((id) => { const { nodes, styles } = ed.state.doc; return styles.texts[nodes[id].textStyleId]; }, over);
  assert.deepEqual([style.name, style.loose], ['Lead', ['letterSpacing']]);
  await side.getByRole('button', { name: 'Rename text style' }).click();
  await page.keyboard.type('Intro');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate((id) => ed.state.doc.styles.texts[id].name, style.id), 'Intro');
  await side.getByRole('button', { name: /^Font: / }).click();
  await page.getByRole('dialog', { name: 'Font' }).getByText('Used in this file').waitFor();
  await page.context().close();
});
});
