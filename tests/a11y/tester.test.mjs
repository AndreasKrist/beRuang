import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { openBrowser, openEditor, roundInside, serve, violations } from './browser.mjs';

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

/** A photo search without a server. */
const withPhotos = (page) => page.evaluate(() => {
  const el = document.querySelector('.de-canvas'); let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))]; while (f && !f.memoizedProps?.host) f = f.return;
  const picture = (color) => { const c = document.createElement('canvas'); [c.width, c.height] = [90, 60]; const p = c.getContext('2d'); p.fillStyle = color; p.fillRect(0, 0, 90, 60); return c.toDataURL(); };
  window.asked = [];
  f.memoizedProps.host.searchPhotos = async (query, page, filter) => {
    window.asked.push([query, page, filter]);
    if (query === 'slow') await new Promise((r) => setTimeout(r, 1500));
    if (query === 'broken') throw new Error('The photo search isn’t answering. Try again in a moment.');
    return { more: false, photos: [['blue', '#2653F5'], ['red', '#E0322B']].map(([name, color]) => ({ id: `${query}-${name}`, title: `${query} ${name}`, by: 'Ana', license: 'CC0', licenseUrl: 'https://x.test', source: 'https://x.test', width: 90, height: 60, thumb: picture(color), image: picture(color) })) };
  };
});

inChrome('photos: only answers to the last question show, filters, and another photo in the same crop', async () => {
  const page = await openEditor(browser, server.url);
  await withPhotos(page);
  const [box] = await add(page, [{ type: 'rectangle', width: 300, height: 300, fills: [{ id: 'p', type: 'image', imageId: 'x', fit: 'fill', zoom: 2, panX: 0.5, panY: 0, opacity: 1, visible: true }] }]);
  await page.getByRole('tab', { name: 'Assets' }).click();
  await page.getByRole('button', { name: 'Photos', exact: true }).click();
  const field = page.getByRole('searchbox', { name: /photos/i });
  const shown = () => page.locator('.de-photos li button').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label')));
  await field.fill('tea');
  await page.waitForFunction(() => document.querySelectorAll('.de-photos li').length === 2);
  await field.fill('slow');
  await page.waitForTimeout(900);
  assert.deepEqual(await shown(), [], 'the old answer is gone while the new one is on its way');
  await field.fill('coffee');
  await page.waitForFunction(() => document.querySelectorAll('.de-photos li').length === 2);
  await page.waitForTimeout(1200);
  assert.match((await shown())[0], /coffee blue/, 'the slow answer came too late');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('button', { name: 'Blue', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.de-photos li').length === 1);
  await page.getByLabel('People', { exact: true }).selectOption('with');
  await page.waitForFunction(() => window.asked.at(-1)[2].people === 'with');
  await field.fill('broken');
  await page.getByRole('alert').getByText(/isn’t answering/).waitFor();
  assert.deepEqual(await shown(), []);
  // Another tab and back: everything is still there.
  await field.fill('coffee');
  await page.waitForFunction(() => document.querySelectorAll('.de-photos li').length === 1);
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.getByRole('tab', { name: 'Assets' }).click();
  assert.equal(await field.inputValue(), 'coffee');
  assert.equal(await page.locator('.de-photos li').count(), 1);
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.evaluate((id) => ed.select([id]), box);
  await menu(page, /From photos/);
  await page.getByText(/Its crop stays/).waitFor();
  await page.locator('.de-photos li button').first().click();
  await page.waitForFunction((id) => ed.state.doc.nodes[id].fills[0].imageId !== 'x', box);
  const [fill] = (await node(page, box)).fills;
  assert.deepEqual([fill.zoom, fill.panX], [2, 0.5]);
  // Dragged out of the panel into a frame.
  const [frame] = await add(page, [{ type: 'frame', x: 400, width: 300, height: 300 }]);
  const to = await at(page, 550, 150);
  const r = await page.locator('.de-canvas').boundingBox();
  await page.locator('.de-photos li button').first().dragTo(page.locator('.de-canvas'), { targetPosition: { x: to[0] - r.x, y: to[1] - r.y } });
  await page.waitForFunction((id) => ed.state.doc.nodes[id].fills[0]?.type === 'image', frame);
  await page.context().close();
});

inChrome('icons: size, color and line are set before, the set and the search are remembered, and an icon can be swapped', async () => {
  const page = await openEditor(browser, server.url);
  const [frame] = await add(page, [{ type: 'frame', width: 400, height: 400, color: '#16161A' }]);
  await page.evaluate((id) => ed.select([id]), frame);
  await page.getByRole('tab', { name: 'Assets' }).click();
  await page.getByRole('button', { name: 'Icons', exact: true }).click();
  await page.getByRole('button', { name: 'Tabler', exact: true }).click();
  const field = page.getByRole('searchbox', { name: /icons/i });
  await field.fill('heart');
  await page.getByRole('button', { name: '32', exact: true }).click();
  await page.locator('.de-tiles--icons button').first().click();
  let [icon] = await picked(page);
  assert.deepEqual([icon.parentId, icon.width, icon.icon.set], [frame, 32, 'tabler']);
  const line = () => page.evaluate((id) => { const k = Object.values(ed.state.doc.nodes).find((n) => n.parentId === id); return [k.strokes[0].color, Math.round(k.strokeWidth * 100) / 100]; }, icon.id);
  assert.deepEqual(await line(), ['#FFFFFF', 2.67], 'white on a dark frame');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.locator('.de-side--right').getByRole('button', { name: 'Swap icon…' }).click();
  assert.equal(await field.inputValue(), 'heart');
  assert.equal(await page.getByRole('button', { name: 'Tabler', exact: true }).getAttribute('aria-pressed'), 'true');
  await field.fill('star');
  await page.locator('.de-tiles--icons button').first().click();
  const before = icon;
  [icon] = await picked(page);
  assert.deepEqual([icon.id, icon.width, icon.x], [before.id, 32, before.x]);
  assert.match(icon.icon.name, /star/);
  assert.deepEqual(await line(), ['#FFFFFF', 2.67]);
  await page.context().close();
});

inChrome('crop sliders move the picture the way they go, and the small view can be dragged', async () => {
  const page = await openEditor(browser, server.url);
  await page.setInputFiles('input[type=file][accept="image/*"]', { name: 'wide.svg.png', mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); [c.width, c.height] = [400, 200]; const p = c.getContext('2d'); p.fillStyle = '#2653F5'; p.fillRect(0, 0, 200, 200); p.fillStyle = '#FFC928'; p.fillRect(200, 0, 200, 200); return c.toDataURL('image/png').split(',')[1]; }), 'base64') });
  await page.waitForFunction(() => ed.state.selection.length === 1);
  await page.evaluate(() => ed.edit((e) => e.patch(ed.state.selection[0], { width: 200, height: 200, lockRatio: undefined })));
  await page.locator('.de-side--right .de-section').filter({ has: page.getByRole('heading', { name: 'Fill', exact: true }) }).locator('.de-chip').first().click();
  const pan = () => page.evaluate(() => ed.state.doc.nodes[ed.state.selection[0]].fills[0].panX);
  const dialog = page.getByRole('dialog', { name: 'Fill' });
  const slider = dialog.locator('.de-range input').nth(1);
  await slider.focus();
  await page.keyboard.press('End');
  assert.equal(await pan(), -1, 'to the right shows the left end');
  assert.equal(await dialog.locator('.de-range input').nth(2).isDisabled(), true, 'nothing to move up or down');
  await dialog.locator('.de-crop-view').scrollIntoViewIfNeeded();
  const view = await dialog.locator('.de-crop-view').boundingBox();
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  await page.mouse.down();
  await page.mouse.move(view.x + view.width / 2 - view.width / 4, view.y + view.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.ok(Math.abs(await pan() - -0.5) < 0.05, String(await pan()));
  await page.context().close();
});

inChrome('a long page plays at full width and scrolls, zooms, and exports whole; several frames come as one zip', async () => {
  const page = await openEditor(browser, server.url);
  const [long] = await add(page, [{ type: 'frame', name: 'Landing', width: 1440, height: 6240, color: '#FAF7F0' }, { type: 'rectangle', into: 0, y: 6200, width: 1440, height: 40, color: '#2653F5' }, { type: 'frame', name: 'Phone', x: 1600, width: 390, height: 844 }]);
  await page.evaluate((id) => ed.select([id]), long);
  const got = async (name) => { const wait = page.waitForEvent('download'); await page.locator('.de-side--right').getByRole('button', { name }).click(); const d = await wait; const { readFile } = await import('node:fs/promises'); return [d.suggestedFilename(), await readFile(await d.path())]; };
  await page.locator('.de-side--right').getByLabel('Scale', { exact: true }).selectOption('2');
  const [name, png] = await got(/^Download Landing/);
  assert.deepEqual([name, png.readUInt32BE(16), png.readUInt32BE(20)], ['Landing@2x.png', 2880, 12480]);
  await page.locator('.de-side--right').getByLabel('Scale', { exact: true }).selectOption('0.5');
  const [zip, bytes] = await got(/All 2 frames/);
  const { unzipSync } = await import('fflate');
  assert.match(zip, /\.zip$/);
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(bytes))).sort(), ['Landing@0.5x.png', 'Phone@0.5x.png']);
  await page.locator('.de-side--right').getByRole('button', { name: 'Play prototype' }).click();
  const screen = page.locator('.de-player__screen');
  await page.waitForSelector('.de-player__screen img');
  const width = async () => Math.round((await screen.boundingBox()).width);
  assert.ok(await width() > 1200, `${await width()} wide`);
  const stage = page.locator('.de-player__stage');
  const top = () => stage.evaluate((el) => el.scrollTop);
  for (const key of [' ', 'PageDown', 'ArrowDown']) { const before = await top(); await page.keyboard.press(key === ' ' ? 'Space' : key); assert.ok(await top() > before, key); }
  await stage.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  assert.ok((await screen.boundingBox()).y < -3000);
  await page.keyboard.press('Space');
  await page.getByText('2 / 2').waitFor();
  assert.equal(await top(), 0, 'the next screen starts at its top');
  assert.ok((await screen.boundingBox()).y >= 50, 'a small screen is shown whole');
  const wide = (w) => page.waitForFunction((w) => Math.abs(document.querySelector('.de-player__screen').getBoundingClientRect().width - w) < 1, w);
  await page.keyboard.press('0');
  await wide(390);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await wide(390 * 1.25);
  await page.context().close();
});

inChrome('covers keep the cards of the design list apart, and a new name shows at once', async () => {
  const page = await openEditor(browser, server.url);
  await add(page, [{ type: 'frame', width: 300, height: 4000, color: '#16161A' }, { type: 'rectangle', into: 0, width: 300, height: 100, color: '#FFC928' }]);
  await page.locator('.de-file').getByRole('button', { name: 'Back' }).first().click();
  const cards = page.locator('.design-card');
  await cards.first().locator('img').waitFor();
  for (let i = 0; i < 2; i++) {
    await cards.first().getByRole('button', { name: /^More/ }).click();
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await page.waitForFunction((n) => document.querySelectorAll('.design-card').length === n, i + 2);
  }
  const boxes = await cards.evaluateAll((l) => l.map((c) => { const r = c.getBoundingClientRect(); const a = c.querySelector('.design-card__art').getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom, ratio: a.width / a.height }; }));
  for (const [i, a] of boxes.entries()) { assert.ok(Math.abs(a.ratio - 4 / 3) < 0.02, String(a.ratio)); for (const b of boxes.slice(i + 1)) assert.ok(a.r <= b.x + 1 || b.r <= a.x + 1 || a.b <= b.y + 1 || b.b <= a.y + 1); }
  const shape = await cards.first().locator('img').evaluate((img) => img.naturalHeight / img.naturalWidth);
  assert.ok(shape < 1.4, `the top of a long page, not all of it (${shape})`);
  await cards.first().getByRole('button', { name: /^More/ }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.keyboard.type('Landing two');
  await page.keyboard.press('Enter');
  await page.getByText('Landing two').waitFor({ timeout: 1000 });
  await page.context().close();
});

const field = (page, name) => page.locator('.de-side--right').getByLabel(name, { exact: true });

inChrome('fields: what is typed counts without leaving, stays with its layer, and "+10" works on layers that differ', async () => {
  const page = await openEditor(browser, server.url);
  const [a, b] = await add(page, [{ type: 'rectangle', x: 0, y: 0, width: 100, height: 60, radius: [4, 8, 4, 4], color: '#2653F5' }, { type: 'rectangle', x: 300, y: 0, width: 200, height: 60, color: '#FF5626' }, { type: 'rectangle', x: 300, y: 200, width: 200, height: 60, color: '#FF5626' }]);
  await page.evaluate((id) => ed.select([id]), a);
  await field(page, 'Corner radius').fill('12');
  await page.waitForFunction((id) => ed.state.doc.nodes[id].radius.join() === '12,12,12,12', a, { timeout: 2500 });
  // Typed for one layer, and then another is picked before anything was taken over.
  await field(page, 'Width').fill('140');
  await page.evaluate((id) => ed.select([id]), b);
  assert.deepEqual([(await node(page, a)).width, (await node(page, b)).width], [140, 200]);
  assert.equal(await field(page, 'Width').inputValue(), '200', 'and the field shows the new layer');
  await page.evaluate((ids) => ed.select(ids), [a, b]);
  await field(page, 'Width').fill('+10');
  await page.keyboard.press('Enter');
  assert.deepEqual([(await node(page, a)).width, (await node(page, b)).width], [150, 210]);
  await field(page, 'Width').fill('×2');
  await page.keyboard.press('Enter');
  assert.deepEqual([(await node(page, a)).width, (await node(page, b)).width], [300, 420]);
  // One color wherever it is in the selection.
  await page.evaluate(() => ed.select(Object.keys(ed.state.doc.nodes)));
  const colors = page.getByRole('group', { name: 'Colors in the selection' });
  await colors.getByRole('textbox').first().fill('14B87A');
  const now = await page.evaluate(() => Object.values(ed.state.doc.nodes).map((n) => n.fills[0].color));
  assert.deepEqual(now, ['#2653F5', '#14B87A', '#14B87A']);
  await page.context().close();
});

inChrome('a new gradient has two colors that show, and a stop takes a color and its opacity together', async () => {
  const page = await openEditor(browser, server.url);
  const [a] = await add(page, [{ type: 'rectangle', width: 200, height: 200, color: '#2653F5' }]);
  await page.evaluate((id) => ed.select([id]), a);
  await page.locator('.de-side--right .de-section').filter({ has: page.getByRole('heading', { name: 'Fill', exact: true }) }).locator('.de-chip').first().click();
  const dialog = page.getByRole('dialog', { name: 'Fill' });
  await dialog.getByRole('button', { name: 'Linear' }).click();
  const stops = () => page.evaluate((id) => ed.state.doc.nodes[id].fills[0].stops.map((s) => s.color), a);
  assert.match((await stops())[1], /^#[0-9A-F]{6}$/);
  assert.notEqual((await stops())[1], '#2653F5');
  await dialog.getByRole('button', { name: /stop 2/i }).click();
  await dialog.getByRole('textbox', { name: 'Hex' }).fill('FF5626');
  await dialog.locator('.de-color .de-field input').fill('40');
  await page.keyboard.press('Enter');
  assert.equal((await stops())[1], '#FF562666');
  await dialog.getByRole('textbox', { name: 'Hex' }).fill('14B87A80');
  await page.keyboard.press('Enter');
  assert.equal((await stops())[1], '#14B87A80');
  await page.context().close();
});

inChrome('zoom: steps that can be seen, a selection that fits again when the panels go, and Find that leaves the zoom alone', async () => {
  const page = await openEditor(browser, server.url);
  const [, small] = await add(page, [{ type: 'frame', name: 'Far', x: 3000, y: 2000, width: 400, height: 400 }, { type: 'text', x: 20, y: 20, text: 'tiny', textStyle: { fontSize: 10 } }]);
  const zoom = () => page.evaluate(() => Math.round(ed.state.camera.zoom * 100));
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Shift+0');
  await page.keyboard.press('+');
  assert.equal(await zoom(), 150);
  await page.keyboard.press('-'); await page.keyboard.press('-');
  assert.equal(await zoom(), 75);
  await page.evaluate((id) => ed.select([id]), small);
  await page.keyboard.press('Shift+2');
  assert.equal(await zoom(), 150, 'no closer than this');
  await page.evaluate((id) => ed.select([Object.values(ed.state.doc.nodes).find((n) => n.name === 'Far').id]), small);
  await page.keyboard.press('Shift+2');
  const before = await page.evaluate(() => ed.state.camera);
  await page.keyboard.press('Control+Backslash');
  await page.waitForFunction((x) => ed.state.camera.x !== x, before.x);
  const middle = await page.evaluate(() => ed.state.camera.x + ed.state.viewport.width / 2 / ed.state.camera.zoom);
  assert.ok(Math.abs(middle - 3200) < 2, String(middle));
  await page.keyboard.press('Control+Backslash');
  await page.keyboard.press('Shift+0');
  await page.keyboard.press('Control+f');
  await page.getByRole('searchbox', { name: 'Find' }).fill('tiny');
  await page.keyboard.press('Enter');
  assert.equal(await zoom(), 100);
  assert.ok(await page.evaluate(() => { const c = ed.state.camera; return c.x < 20 && c.x + ed.state.viewport.width > 20; }));
  // Moving something away by its number takes the view along.
  await page.evaluate((id) => ed.select([id]), small);
  await field(page, 'X').fill('9000');
  await page.keyboard.press('Enter');
  assert.ok(await page.evaluate(() => ed.state.camera.x > 7000));
  await page.context().close();
});

inChrome('a file with hundreds of shapes: the path list is only made when it is opened, rows are drawn once, and names need one click', async () => {
  const page = await openEditor(browser, server.url);
  const ids = await add(page, [{ type: 'text', text: 'Around', x: 0, y: 0 }, { type: 'ellipse', name: 'Ring', width: 200, height: 200 }, ...Array.from({ length: 300 }, (_, i) => ({ type: 'ellipse', name: `Dot ${i}`, x: i * 3, width: i % 2 ? 8 : 40, height: i % 2 ? 8 : 40 }))]);
  await page.evaluate((id) => ed.select([id]), ids[0]);
  const side = page.locator('.de-side--right');
  assert.ok(await side.locator('option').count() < 60, 'no list of every shape in the page');
  await side.getByRole('button', { name: 'Put on a path…' }).click();
  const list = page.getByRole('dialog', { name: 'Text on path' });
  await page.keyboard.type('ring');
  assert.equal(await list.getByRole('option').count(), 1);
  await page.keyboard.press('Enter');
  assert.equal((await node(page, ids[0])).textPath.targetId, ids[1]);
  // Picking another layer only touches the two rows it is about.
  await page.evaluate(() => { document.querySelector('.de-tree').scrollTop = 0; });
  await page.waitForTimeout(200);
  const touched = await page.evaluate(async (pair) => {
    ed.select([pair[0]]);
    await new Promise((r) => setTimeout(r, 200));
    const rows = new Set();
    const watch = new MutationObserver((l) => l.forEach((m) => rows.add(m.target.closest?.('.de-row')?.id)));
    watch.observe(document.querySelector('.de-tree'), { attributes: true, childList: true, subtree: true, characterData: true });
    ed.select([pair[1]]);
    await new Promise((r) => setTimeout(r, 200));
    watch.disconnect();
    return [...rows].filter(Boolean).length;
  }, [ids.at(-2), ids.at(-3)]);
  assert.ok(touched <= 2, `${touched} rows changed`);
  await page.locator('.de-file .de-name').click();
  await page.keyboard.type('My  file');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => ed.state.doc.name), 'My  file');
  assert.equal(await page.locator('.de-file .de-name').evaluate((el) => getComputedStyle(el).whiteSpace), 'pre');
  await page.context().close();
});

inChrome('copies in a row that a frame cuts off say so, and two layers with one name don’t sound the same', async () => {
  const page = await openEditor(browser, server.url);
  const [frame, box] = await add(page, [{ type: 'frame', width: 200, height: 200 }, { type: 'rectangle', into: 0, x: 20, y: 20, width: 80, height: 60, strokes: [{ id: 's', type: 'solid', color: '#16161A', opacity: 1, visible: true }], strokeWidth: 3 }, { type: 'rectangle', x: 300, y: 0, width: 50, height: 50, strokes: [{ id: 't', type: 'solid', color: '#EC3D96', opacity: 1, visible: true }], strokeWidth: 9 }]);
  await page.evaluate((id) => ed.select([id]), box);
  await page.locator('.de-side--right').getByRole('button', { name: 'Repeat', exact: true }).click().catch(() => page.locator('.de-side--right .de-section').filter({ has: page.getByRole('heading', { name: 'Repeat', exact: true }) }).locator('header button').click());
  await page.getByText('The frame cuts off some of the copies.').waitFor();
  await page.getByRole('button', { name: 'Show them all' }).click();
  assert.equal((await node(page, frame)).clip, false);
  const line = page.locator('p[role=status][aria-live=polite].sr-only').first();
  const first = await line.textContent();
  await page.evaluate(() => ed.select([Object.values(ed.state.doc.nodes).at(-1).id]));
  await page.waitForTimeout(150);
  assert.notEqual(await line.textContent(), first);
  assert.equal(await field(page, 'Stroke width').inputValue(), '9');
  await page.context().close();
});

inChrome('axe finds nothing wrong in what is new, in light and dark', async () => {
  const found = [];
  await Promise.all([false, true].map(async (dark) => {
    const page = await openEditor(browser, server.url, { dark, lang: dark ? 'id' : 'en' });
    await page.evaluate((dark) => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, dark);
    await withPhotos(page);
    const check = async (name) => { await page.waitForTimeout(150); found.push(...await violations(page, `${name}, ${dark ? 'dark' : 'light'}`)); };
    const ids = await add(page, [{ type: 'frame', name: 'Home', width: 900, height: 600 }, { type: 'rectangle', into: 0, width: 200, height: 200, rotation: 10, color: '#2653F5' }, { type: 'text', into: 0, x: 20, y: 300, width: 60, height: 20, textResize: 'fixed', text: 'One\nTwo', textStyle: { list: 'bullet' } }, { type: 'frame', name: 'Second', x: 1000, width: 300, height: 300 }]);
    const pick = (...list) => page.evaluate((list) => ed.select(list), list);
    await pick(ids[1], ids[2]);
    await check('two layers');
    await pick(ids[2]);
    await page.locator('.de-side--right .de-effects button').nth(6).click();
    await page.locator('.de-side--right .de-with-button .btn').filter({ hasText: /Save as text style|Simpan sebagai style/ }).click();
    await check('text, effect and new style');
    await page.keyboard.press('Escape');
    await menu(page, /Move to frame|Pindahkan ke frame/);
    await check('move to frame');
    found.push(...await roundInside(page, '.de-cmd'));
    await page.keyboard.press('Escape');
    await page.locator('#de-tab-assets').click();
    await page.locator('.de-assets .de-pills button').filter({ hasText: /^(Photos|Foto)$/ }).click();
    await page.locator('.de-assets input[type=search]').fill('tea');
    await page.waitForFunction(() => document.querySelectorAll('.de-photos li').length === 2);
    await page.locator('.de-library button[aria-expanded]').click();
    await check('photos with filters');
    await page.locator('.de-photos li button').first().click();
    await page.waitForFunction(() => Object.values(ed.state.doc.nodes).some((n) => n.fills[0]?.type === 'image'));
    await page.evaluate(() => ed.select([Object.values(ed.state.doc.nodes).find((n) => n.fills[0]?.type === 'image').id]));
    await page.locator('.de-side--right .de-paint-row .de-chip').first().click();
    await check('crop');
    await page.keyboard.press('Escape');
    await page.locator('.de-assets .de-pills button').filter({ hasText: /^(Icons|Ikon)$/ }).click();
    await page.locator('.de-assets input[type=search]').fill('');
    await page.waitForSelector('.de-tiles--icons button');
    await page.locator('.de-tiles--icons button').first().click();
    await check('icons');
    await page.locator('.de-side--right .de-zoom button').nth(2).click();
    await page.waitForSelector('.de-player__screen');
    await check('player');
    await page.context().close();
  }));
  assert.equal(found.length, 0, `\n${found.join('\n')}`);
});
});
