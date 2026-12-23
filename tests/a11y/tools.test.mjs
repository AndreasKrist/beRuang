import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { openBrowser, openEditor, serve } from './browser.mjs';

/* Things that only show in a real browser: tools used with keys and mouse, and whether the page keeps answering. */

describe('design tools in Chrome', { concurrency: 3 }, () => {
let browser; let slow; let server;
before(async () => { [browser, slow, server] = await Promise.all([openBrowser(), openBrowser(['--disable-gpu', '--disable-3d-apis']), serve()]); });
after(async () => { await Promise.all([browser?.close(), slow?.close()]); await server?.close(); });
const inChrome = (name, fn) => test(name, async (t) => (browser && slow ? fn(t) : t.skip('needs Chrome or Edge')));

const add = (page, list) => page.evaluate(async (list) => {
  const { createNode, solid } = await import('/src/design/model/document.ts');
  const ids = [];
  ed.edit((e) => { for (const { color, ...n } of list) ids.push(e.insert(createNode(n.type, { parentId: ed.state.pageId, order: e.topOrder(ed.state.pageId), ...(color ? { fills: [solid(color)] } : {}), ...n })).id); return []; });
  ed.showRect({ x: 0, y: 0, width: 600, height: 400 });
  return ids;
}, list);
/** Where a spot on the page is on the screen. */
const at = async (page, x, y) => { const r = await page.locator('.de-canvas').boundingBox(); const c = await page.evaluate(() => ed.state.camera); return [r.x + (x - c.x) * c.zoom, r.y + (y - c.y) * c.zoom]; };
const node = (page, id) => page.evaluate((id) => ed.state.doc.nodes[id], id);

inChrome('scissors: Shift+C, then a click on an edge or a line, and Ctrl+Z', async () => {
  const page = await openEditor(browser, server.url);
  const [box, line] = await add(page, [{ type: 'rectangle', x: 100, y: 50, width: 200, height: 100, color: '#2653F5' }, { type: 'line', x: 100, y: 300, width: 300, height: 0 }]);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Shift+C');
  assert.equal(await page.evaluate(() => ed.state.tool), 'scissors');
  await page.mouse.click(...await at(page, 150, 50));
  const cut = await node(page, box);
  assert.deepEqual([cut.type, cut.vector.paths[0].closed, cut.vector.paths[0].points.length], ['vector', false, 6]);
  assert.equal(await page.evaluate(() => ed.state.tool), 'scissors', 'ready for the next cut');
  await page.mouse.click(...await at(page, 200, 300));
  const lines = await page.evaluate(() => Object.values(ed.state.doc.nodes).filter((n) => n.type === 'line').map((n) => Math.round(n.width)));
  assert.deepEqual(lines.sort(), [100, 200], 'cut where it was clicked');
  const before = await page.evaluate(() => Object.keys(ed.state.doc.nodes).length);
  await page.mouse.click(...await at(page, 500, 200));
  assert.equal(await page.evaluate(() => Object.keys(ed.state.doc.nodes).length), before, 'a click next to everything does nothing');
  await page.keyboard.press('Control+z');
  assert.equal(Math.round((await node(page, line)).width), 300);
  await page.keyboard.press('Control+z');
  assert.equal((await node(page, box)).type, 'rectangle');
  await page.context().close();
});

inChrome('vector network: branch off with the pen, fill one side with the paint bucket, bend a line, and undo it all', async () => {
  const page = await openEditor(browser, server.url);
  const [box] = await add(page, [{ type: 'rectangle', x: 100, y: 50, width: 200, height: 200, color: '#FFC928' }]);
  await page.evaluate((id) => { ed.select([id]); }, box);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Control+e');
  await page.getByRole('button', { name: 'Edit points', exact: true }).click();
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('p');
  const click = async (x, y) => page.mouse.click(...await at(page, x, y));
  await click(100, 50);
  await click(300, 250);
  let n = await node(page, box);
  assert.deepEqual([n.type, n.vector.network?.segments.length], ['vector', 5], 'a line from corner to corner in the same shape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+B');
  assert.equal(await page.evaluate(() => ed.state.tool), 'bucket');
  await page.mouse.move(...await at(page, 250, 100));
  await click(250, 100);
  n = await node(page, box);
  assert.deepEqual(n.vector.network.regions.map((r) => r.fills[0].color), ['#2653F5']);
  // What is on the screen: the poured color on one side, the old one on the other.
  await page.keyboard.press('v');
  await page.evaluate(() => ed.select([]));
  await page.mouse.move(5, 5);
  await page.waitForTimeout(500);
  const shot = await page.screenshot();
  const seen = await page.evaluate(async ([b64, spots]) => { const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' })); const c = new OffscreenCanvas(img.width, img.height).getContext('2d'); c.drawImage(img, 0, 0); return spots.map(([x, y]) => [...c.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3)); }, [shot.toString('base64'), [await at(page, 250, 100), await at(page, 150, 200)]]);
  assert.deepEqual(seen, [[38, 83, 245], [255, 201, 40]]);
  await page.evaluate((id) => { ed.select([id]); ed.set({ editingVector: id }); }, box);
  await page.mouse.move(...await at(page, 200, 50));
  await page.mouse.down();
  await page.mouse.move(...await at(page, 200, 20), { steps: 5 });
  await page.mouse.up();
  n = await node(page, box);
  assert.ok(n.height > 215 && n.vector.network.regions.length === 1, 'bent upwards, and still colored');
  await page.locator('.de-canvas').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z'); // bend, color, line, shape
  assert.equal((await node(page, box)).type, 'rectangle');
  await page.context().close();
});

inChrome('points of a rectangle: double-click or the button shows them, the first change makes it a vector, one undo goes back', async () => {
  const page = await openEditor(browser, server.url);
  const [box, oval, star] = await add(page, [{ type: 'rectangle', x: 100, y: 50, width: 200, height: 100, color: '#2653F5' }, { type: 'ellipse', x: 100, y: 200, width: 100, height: 100 }, { type: 'polygon', x: 300, y: 200, width: 100, height: 100, rotation: 20 }]);
  const editing = () => page.evaluate(() => ed.state.editingVector);
  await page.mouse.dblclick(...await at(page, 200, 100));
  assert.deepEqual([await editing(), (await node(page, box)).type, await page.evaluate(() => ed.state.canUndo)], [box, 'rectangle', true]);
  const steps = await page.evaluate(() => { const { doc } = ed.state; window.was = doc; return doc.nodes; });
  assert.equal(steps[box].vector, undefined);
  await page.mouse.move(...await at(page, 300, 50));
  await page.mouse.down();
  await page.mouse.move(...await at(page, 340, 30), { steps: 5 });
  await page.mouse.up();
  const n = await node(page, box);
  assert.deepEqual([n.type, n.x, n.y, n.width, n.height], ['vector', 100, 30, 240, 120]);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Control+z');
  assert.ok(await page.evaluate(() => JSON.stringify(ed.state.doc.nodes) === JSON.stringify(window.was.nodes)), 'one undo, and everything is as it was');
  await page.keyboard.press('Escape');
  assert.equal(await editing(), null);
  for (const id of [oval, star]) {
    await page.evaluate((i) => ed.select([i]), id);
    await page.getByRole('button', { name: 'Edit points', exact: true }).click();
    assert.equal(await editing(), id);
    await page.getByRole('button', { name: 'Add point', exact: true }).click();
    assert.equal((await node(page, id)).type, 'vector');
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.locator('.de-canvas').focus();
    await page.keyboard.press('Control+z');
    assert.notEqual((await node(page, id)).type, 'vector');
  }
  await page.context().close();
});

inChrome('Ctrl+E on shapes with an open pen line between them keeps the line on the page', async () => {
  const page = await openEditor(browser, server.url);
  await add(page, [{ type: 'rectangle', x: 100, y: 50, width: 100, height: 100, color: '#2653F5' }, { type: 'ellipse', x: 150, y: 50, width: 100, height: 100, color: '#2653F5' }]);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('p');
  for (const [x, y] of [[300, 60], [400, 140], [500, 60]]) await page.mouse.click(...await at(page, x, y));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+e');
  const all = await page.evaluate(() => Object.values(ed.state.doc.nodes).map((n) => [n.name, n.type, n.vector?.paths.map((p) => p.closed), n.strokes.length]));
  assert.deepEqual(all.sort(), [['Union', 'vector', [true], 0], ['Vector', 'vector', [false], 1]]);
  assert.equal(await page.evaluate(() => ed.state.selection.length), 2);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => Object.keys(ed.state.doc.nodes).length), 3);
  await page.context().close();
});

inChrome('a photo is called an image, and the turning point goes off with another layer', async () => {
  const page = await openEditor(browser, server.url);
  const fills = [{ id: 'f', type: 'image', imageId: 'x', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }];
  const [photo, box] = await add(page, [{ type: 'rectangle', width: 200, height: 100, fills }, { type: 'rectangle', x: 300, width: 100, height: 100, color: '#2653F5' }]);
  const title = page.locator('.de-props__title');
  await page.evaluate((id) => ed.select([id]), photo);
  assert.equal(await title.innerText(), 'Image');
  await page.evaluate((id) => { ed.select([id]); ed.set({ showPivot: true }); }, box);
  assert.equal(await title.innerText(), 'Rectangle');
  const pivot = page.getByRole('button', { name: 'Point it turns around', exact: true });
  assert.equal(await pivot.getAttribute('aria-pressed'), 'true');
  await page.evaluate((id) => ed.select([id]), photo);
  assert.equal(await pivot.getAttribute('aria-pressed'), 'false');
  await page.context().close();
});

inChrome('people from the library are not bigger than the frames on the page', async () => {
  const page = await openEditor(browser, server.url);
  await add(page, [{ type: 'frame', name: 'Post', width: 1080, height: 1080, color: '#FFFFFF' }]);
  await page.evaluate(() => { ed.zoomTo(0.12); ed.pan(-260, 0); });
  await page.locator('.de-left-tabs button').nth(2).click();
  await page.locator('.de-assets__search .de-pills button', { hasText: /^People$/ }).click();
  await page.locator('.de-peeps button', { hasText: 'Standing' }).click();
  await page.waitForTimeout(400);
  await page.locator('.de-peeps .btn--primary').click();
  const n = await page.evaluate(() => ed.state.doc.nodes[ed.state.selection[0]]);
  assert.ok(n.width <= 1080 && n.height <= 1080, `${n.width} x ${n.height}`);
  await page.context().close();
});

for (const [name, which] of [['with a graphics card, if there is one', () => browser], ['without a graphics card', () => slow]]) {
  inChrome(`halftone and bokeh never hold up the page, ${name}`, async () => {
    const page = await openEditor(which(), server.url);
    await page.evaluate(async () => {
      const el = document.querySelector('.de-canvas');
      let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))];
      while (f && !f.memoizedProps?.engine) f = f.return;
      const { engine } = f.memoizedProps;
      const [c, { createNode }] = [document.createElement('canvas'), await import('/src/design/model/document.ts')];
      [c.width, c.height] = [800, 533];
      const g = c.getContext('2d');
      for (let i = 0; i < 300; i++) { g.fillStyle = `hsl(${i * 47} 70% ${20 + (i % 7) * 11}%)`; g.fillRect((i * 97) % 800, (i * 61) % 533, 60, 50); }
      const raw = engine.ck.MakeImageFromCanvasImageSource(c);
      engine.images.set('pic', raw.makeCopyWithDefaultMipmaps());
      ed.edit((e) => { e.images = { ...e.images, pic: { id: 'pic', name: 'pic', width: 800, height: 533 } }; window.pic = e.insert(createNode('rectangle', { parentId: ed.state.pageId, order: 'V', width: 800, height: 533, fills: [{ id: 'f', type: 'image', imageId: 'pic', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }] })).id; return []; });
      ed.showRect({ x: 0, y: 0, width: 800, height: 533 });
      window.engine = engine;
    });
    const { worst, file } = await page.evaluate(async () => {
      const set = (radius, kind) => ed.edit((e) => { e.patch(pic, { fills: [{ ...e.nodes[pic].fills[0], adjust: { exposure: 0, contrast: 0, saturation: 0, halftone: { kind, size: 10, angle: 45, ink: '#16161A', paper: '#FFFFFF' }, bokeh: { radius, lights: 0.5, focus: 0.2 } } }] }); }, 'slide');
      // The very first time the graphics card has to learn the effect, once.
      set(4, 'dots');
      await new Promise((r) => setTimeout(r, 900));
      let worst = 0;
      let last = performance.now();
      const watch = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 5);
      for (let i = 1; i <= 20; i++) { set(i * 4, i % 2 ? 'color' : 'dots'); await new Promise((r) => setTimeout(r, 25)); }
      // Making a file of it is the other thing that used to stand still.
      const blob = await engine.exportNode(ed.state.doc, pic, 1, 'png');
      await new Promise((r) => setTimeout(r, 1500));
      clearInterval(watch);
      return { worst: Math.round(worst), file: blob.size };
    });
    assert.ok(worst < 700, `the page stood still for ${worst} ms`);
    assert.ok(file > 20_000, 'and the file has the dots in it');
    await page.context().close();
  });
}
});
