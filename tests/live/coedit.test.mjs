import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hook, newPage, openBrowser, serve } from '../a11y/browser.mjs';
import { createDocument, createNode, Edit, packDocument, solid } from '../../src/design/model/document.ts';
import { missingBackend, startBackend } from './backend.mjs';

/*
 * Two people in one design, each with an account, a browser and a connection of their own, against a real Convex
 * backend on this computer. Everything is done with the mouse and keyboard, as they would.
 */

const why = missingBackend();
describe('editing together', { concurrency: 1, skip: why ?? false }, () => {
  let browsers; let server; let backend; let ana; let budi; let start; let a; let b;
  const ids = {};

  const account = async (name) => ({ name, token: (await backend.mutation('auth:registerWithEmail', { name, email: `${name.toLowerCase()}@example.test`, password: `made-up-${crypto.randomUUID()}` })).sessionToken });
  const enter = async (browser, who) => {
    const page = await newPage(browser, `${server.url}/?view=design&space=${start.space}&design=${start.doc.id}`, { token: who.token, width: 1360, height: 820 });
    page.problems = [];
    page.on('pageerror', (e) => page.problems.push(e.message));
    await page.waitForSelector('.de-canvas .de-scene, button:has-text("Skip for now")');
    // New accounts are shown around first.
    if (await page.locator('button', { hasText: 'Skip for now' }).count()) {
      await page.locator('button', { hasText: 'Skip for now' }).click();
      await page.locator('button', { hasText: 'Go to Home' }).click();
      await page.goto(`${server.url}/?view=design&space=${start.space}&design=${start.doc.id}`, { waitUntil: 'domcontentloaded' });
    }
    await hook(page);
    await unfold(page);
    return page;
  };
  /** Opens the frame in the list of layers. */
  const unfold = (page) => page.locator('.de-tree [role=treeitem]', { hasText: 'Card' }).locator('.de-twist').click();

  before(async () => {
    [browsers, backend] = await Promise.all([Promise.all([openBrowser(), openBrowser()]), startBackend()]);
    if (!browsers[0]) return;
    server = await serve(backend.url);
    [ana, budi] = await Promise.all([account('Ana'), account('Budi')]);
    // Else the tour for new accounts can be there again after a reload, when the server is busy.
    for (const who of [ana, budi]) await backend.mutation('auth:completeOnboarding', { sessionToken: who.token });
    const space = 'studio-space';
    await backend.mutation('workspace:upsertSpace', { sessionToken: ana.token, id: space, name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    const invite = await backend.mutation('sharing:createOrToggleInvite', { sessionToken: ana.token, spaceId: space, active: true });
    await backend.mutation('sharing:acceptSpaceInvite', { sessionToken: budi.token, token: invite.token });

    const e = new Edit(createDocument('Poster', 'design-together'));
    const page = Object.keys(e.pages)[0];
    const add = (name, type, parentId, order, props) => { ids[name] = e.insert(createNode(type, { parentId, order, name, ...props })).id; return ids[name]; };
    const card = add('Card', 'frame', page, 'V', { width: 900, height: 600, fills: [solid('#FFC928')] });
    add('Box', 'rectangle', card, 'A', { x: 60, y: 60, width: 160, height: 120, fills: [solid('#2653F5')] });
    add('Ring', 'ellipse', card, 'B', { x: 400, y: 60, width: 160, height: 120, fills: [solid('#FF5626')] });
    add('Words', 'text', card, 'C', { x: 60, y: 300, text: 'Halo', textStyle: { fontSize: 60 } });
    add('Gone', 'rectangle', card, 'D', { x: 660, y: 60, width: 160, height: 120, fills: [solid('#14B87A')] });
    start = { space, doc: e.finish() };
    await backend.mutation('designs:save', { sessionToken: ana.token, id: start.doc.id, spaceId: space, name: 'Poster', parts: [JSON.stringify(packDocument(start.doc))], base: 0, saveId: 'first-save', imageStorageIds: [] });
    a = await enter(browsers[0], ana);
    b = await enter(browsers[1], budi);
  }, { timeout: 170_000 });
  after(async () => { await Promise.all((browsers ?? []).map((x) => x?.close())); await server?.close(); await backend?.stop(); });

  const together = (name, fn) => test(name, { timeout: 60_000 }, async (t) => (browsers[0] ? fn(t) : t.skip('needs Chrome or Edge')));
  const node = (page, name) => page.evaluate((id) => ed.state.doc.nodes[id], ids[name]);
  const until = async (page, fn, arg, what) => { const at = Date.now(); await page.waitForFunction(fn, arg, { timeout: 8_000, polling: 20 }).catch(() => assert.fail(`never seen: ${what}`)); return Date.now() - at; };
  const spot = async (page, x, y) => { const r = await page.locator('.de-canvas').boundingBox(); const c = await page.evaluate(() => ed.state.camera); return [r.x + (x - c.x) * c.zoom, r.y + (y - c.y) * c.zoom]; };
  const pull = async (page, from, to) => { await page.mouse.move(...await spot(page, ...from)); await page.mouse.down(); await page.mouse.move(...await spot(page, ...to), { steps: 8 }); };
  const pick = async (page, name) => { await page.locator('.de-tree [role=treeitem]', { hasText: name }).first().click(); await until(page, (id) => ed.state.selection.join() === id, ids[name], `${name} selected`); };
  /** Both show the same, and so does what the server keeps. */
  const same = async () => {
    const look = (page) => page.evaluate(() => JSON.stringify(Object.entries(ed.state.doc.nodes).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, n]) => [k, Object.entries(n).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1))])));
    for (let i = 0; i < 60; i++) { if (await look(a) === await look(b)) return; await a.waitForTimeout(100); }
    assert.equal(await look(a), await look(b), 'both have the same design');
  };

  together('each sees the other: in the list of people, by the mouse, and what is selected', async () => {
    await Promise.all([until(a, () => ed.state.peers.length === 1, null, 'Budi'), until(b, () => ed.state.peers.length === 1, null, 'Ana')]);
    assert.match(await a.locator('.de-people button').getAttribute('aria-label'), /Budi/);
    assert.match(await b.locator('.de-people button').getAttribute('aria-label'), /Ana/);
    await b.mouse.move(...await spot(b, 300, 250));
    await b.mouse.move(...await spot(b, 320, 260));
    await until(a, () => { const p = ed.state.peers[0]; return p?.cursor[0] === 320 && p.cursor[1] === 260; }, null, 'where Budi’s mouse is');
    await a.waitForTimeout(400);
    const label = a.locator('.de-peer', { hasText: 'Budi' });
    const [at, want] = [await label.boundingBox(), await spot(a, 320, 260)];
    assert.ok(Math.hypot(at.x - want[0], at.y - want[1]) < 4, `the pointer is at ${at.x}, ${at.y} instead of ${want}`);
    await pick(b, 'Ring');
    await until(a, (id) => ed.state.peers[0]?.selection.join() === id, ids.Ring, 'what Budi selected');
  });

  together('a move shows while the mouse is still down, and stays', async () => {
    await pick(a, 'Box');
    await pull(a, [140, 120], [240, 200]);
    await until(b, (id) => ed.state.doc.nodes[id].x > 120, ids.Box, 'the drag');
    await a.mouse.up();
    const { x, y } = await node(a, 'Box');
    assert.ok(x > 120 && y > 100, `moved to ${x}, ${y}`);
    await until(b, ([id, x, y]) => { const n = ed.state.doc.nodes[id]; return n.x === x && n.y === y; }, [ids.Box, x, y], 'where Box ended');
  });

  together('typed text arrives, and only one person types in a text at a time', async () => {
    await pick(b, 'Words');
    await b.locator('.de-canvas').focus();
    await b.keyboard.press('Enter');
    await until(b, (id) => ed.state.editingText === id, ids.Words, 'the text opened');
    await until(a, (id) => ed.state.peers[0]?.editing === id, ids.Words, 'that Budi is typing');
    await b.keyboard.press('Control+a');
    await b.keyboard.type('Selamat pagi, Ana');
    await pick(a, 'Words');
    await a.locator('.de-canvas').focus();
    await a.keyboard.press('Enter');
    await until(a, () => ed.state.editingText === null, null, 'that the text is taken');
    await b.keyboard.press('Escape');
    await until(a, (id) => ed.state.doc.nodes[id].text === 'Selamat pagi, Ana', ids.Words, 'the new words');
    const [wide, wider] = await Promise.all([node(a, 'Words'), node(b, 'Words')]);
    assert.equal(wide.width, wider.width, 'and the box fits them for both');
  });

  together('a deleted layer goes for both, also from what the other has selected', async () => {
    await pick(b, 'Gone');
    await pick(a, 'Gone');
    await a.locator('.de-canvas').focus();
    await a.keyboard.press('Delete');
    await until(b, (id) => !ed.state.doc.nodes[id] && !ed.state.selection.includes(id), ids.Gone, 'the layer went');
    assert.equal(await b.locator('.de-tree [role=treeitem]', { hasText: 'Gone' }).count(), 0);
  });

  together('two people drag two layers at the very same time: both moves survive', async () => {
    const before = { box: await node(a, 'Box'), ring: await node(a, 'Ring') };
    await Promise.all([pick(a, 'Box'), pick(b, 'Ring')]);
    const mid = (n) => [n.x + n.width / 2, n.y + n.height / 2];
    const [box, ring] = [mid(before.box), mid(before.ring)];
    await Promise.all([pull(a, box, [box[0] + 60, box[1] + 90]), pull(b, ring, [ring[0] + 90, ring[1] + 60])]);
    await Promise.all([a.mouse.up(), b.mouse.up()]);
    const [boxNow, ringNow] = [await node(a, 'Box'), await node(b, 'Ring')];
    assert.ok(boxNow.y > before.box.y + 40 && ringNow.x > before.ring.x + 40, 'both moved something');
    await until(b, ([id, y]) => ed.state.doc.nodes[id].y === y, [ids.Box, boxNow.y], 'Ana’s move at Budi’s');
    await until(a, ([id, x]) => ed.state.doc.nodes[id].x === x, [ids.Ring, ringNow.x], 'Budi’s move at Ana’s');
    await same();
  });

  together('one layer changed in two ways at once keeps both, and undo only takes back your own', async () => {
    const [{ x }, { fills }] = [await node(a, 'Box'), await node(b, 'Box')];
    await Promise.all([pick(a, 'Box'), pick(b, 'Box')]);
    await a.locator('.de-canvas').focus();
    await Promise.all([a.keyboard.press('Shift+ArrowRight'), b.evaluate((id) => ed.edit((e) => e.patch(id, { fills: [{ ...e.nodes[id].fills[0], color: '#EC3D96' }] })), ids.Box)]);
    for (const page of [a, b]) await until(page, ([id, x]) => { const n = ed.state.doc.nodes[id]; return n.x === x && n.fills[0].color === '#EC3D96'; }, [ids.Box, x + 10], 'both changes');
    await a.keyboard.press('Control+z');
    for (const page of [a, b]) await until(page, ([id, x]) => { const n = ed.state.doc.nodes[id]; return n.x === x && n.fills[0].color === '#EC3D96'; }, [ids.Box, x], 'only the move undone');
    assert.notEqual(fills[0].color, '#EC3D96');
  });

  together('work done without a connection comes through when it is back', async () => {
    await b.context().setOffline(true);
    await pick(b, 'Ring');
    await b.locator('.de-canvas').focus();
    await b.keyboard.press('Shift+ArrowDown');
    await pick(a, 'Box');
    await a.locator('.de-canvas').focus();
    await a.keyboard.press('Shift+ArrowLeft');
    const [ring, box] = [await node(b, 'Ring'), await node(a, 'Box')];
    await a.waitForTimeout(600);
    assert.notEqual((await node(a, 'Ring')).y, ring.y, 'Ana can’t know yet');
    await b.context().setOffline(false);
    const wait = (page, id, key, v, what) => page.waitForFunction(([id, key, v]) => ed.state.doc.nodes[id][key] === v, [id, key, v], { timeout: 25_000, polling: 50 }).catch(() => assert.fail(`never seen: ${what}`));
    await Promise.all([wait(a, ids.Ring, 'y', ring.y, 'the offline change'), wait(b, ids.Box, 'x', box.x, 'what happened meanwhile')]);
    await same();
  });

  together('opened again, everything is still there', async () => {
    const [box, ring, words] = await Promise.all(['Box', 'Ring', 'Words'].map((n) => node(a, n)));
    await b.reload({ waitUntil: 'domcontentloaded' });
    await hook(b);
    await unfold(b);
    const again = await Promise.all(['Box', 'Ring', 'Words'].map((n) => node(b, n)));
    assert.deepEqual(again.map((n) => [n.x, n.y, n.text]), [box, ring, words].map((n) => [n.x, n.y, n.text]));
    await until(a, () => ed.state.peers.length === 1, null, 'Budi once, not twice');
  });

  together('someone taken out of the space can’t change it any more', async () => {
    const { members } = await backend.query('sharing:getSpaceSharing', { sessionToken: ana.token, spaceId: start.space });
    await backend.mutation('sharing:removeSpaceMember', { sessionToken: ana.token, spaceId: start.space, memberUserId: (members.find((m) => m.name === 'Budi') ?? members[0]).memberUserId });
    const { x } = await node(a, 'Box');
    await b.evaluate((id) => window.ed?.edit((e) => e.patch(id, { x: 5 })), ids.Box).catch(() => {});
    // Which of the two depends on whether there was still something of Budi's to send.
    const told = b.waitForFunction(() => /can’t change this design any more|no longer/.test(document.body.innerText), null, { timeout: 8_000 }).then(() => true, () => false);
    await until(a, () => ed.state.peers.length === 0, null, 'that Budi is gone');
    assert.ok(await told, 'Budi is told');
    await a.waitForTimeout(1000);
    assert.equal((await node(a, 'Box')).x, x);
    assert.deepEqual([a.problems, b.problems], [[], []]);
  });
});
