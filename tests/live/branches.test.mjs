import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { hook, newPage, openBrowser, roundInside, serve, violations } from '../a11y/browser.mjs';
import { createDocument, createNode, Edit, packDocument, solid } from '../../src/design/model/document.ts';
import { missingBackend, startBackend } from './backend.mjs';

/* A branch from beginning to end, against a real Convex backend: made, worked in, compared, merged, also by a guest with a link. */

describe('branches', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let ana; let budi; let a; let share;
  const space = 'studio-space';
  const MAIN = 'design-poster';
  const ids = {};
  const account = async (name) => (await backend.mutation('auth:registerWithEmail', { name, email: `${name.toLowerCase()}@example.test`, password: `made-up-${crypto.randomUUID()}` })).sessionToken;
  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    [ana, budi] = await Promise.all([account('Ana'), account('Budi')]);
    await backend.mutation('workspace:upsertSpace', { sessionToken: ana, id: space, name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    const e = new Edit(createDocument('Poster', MAIN));
    const page = Object.keys(e.pages)[0];
    const add = (name, type, parentId, order, props) => { ids[name] = e.insert(createNode(type, { parentId, order, name, ...props })).id; return ids[name]; };
    const card = add('Card', 'frame', page, 'V', { width: 600, height: 400, fills: [solid('#FFC928')] });
    add('Box', 'rectangle', card, 'A', { x: 40, y: 40, width: 120, height: 100, fills: [solid('#2653F5')] });
    add('Ring', 'ellipse', card, 'B', { x: 240, y: 40, width: 120, height: 100, fills: [solid('#FF5626')] });
    add('Old', 'rectangle', card, 'C', { x: 440, y: 40, width: 120, height: 100, fills: [solid('#14B87A')] });
    await backend.mutation('designs:save', { sessionToken: ana, id: MAIN, spaceId: space, name: 'Poster', parts: [JSON.stringify(packDocument(e.finish()))], base: 0, saveId: 'first-save', imageStorageIds: [] });
    share = (await backend.mutation('designs:createOrUpdateShareLink', { sessionToken: ana, designId: MAIN, mode: 'design', access: 'edit' })).token;
    a = await newPage(browser, `${server.url}/?view=design&space=${space}&design=${MAIN}`, { token: ana });
    a.problems = [];
    a.on('pageerror', (x) => a.problems.push(x.message));
    await a.waitForSelector('.de-canvas .de-scene, button:has-text("Skip for now")');
    if (await a.locator('button', { hasText: 'Skip for now' }).count()) { await a.locator('button', { hasText: 'Skip for now' }).click(); await a.locator('button', { hasText: 'Go to Home' }).click(); await a.goto(`${server.url}/?view=design&space=${space}&design=${MAIN}`, { waitUntil: 'domcontentloaded' }); }
    await hook(a);
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });
  const inChrome = (name, fn) => test(name, { timeout: 60_000 }, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
  const node = (page, name) => page.evaluate((id) => ed.state.doc.nodes[id], ids[name]);
  const patch = (page, name, change) => page.evaluate(([id, c]) => ed.edit((e) => e.patch(id, c)), [ids[name], change]);
  const window_ = (page) => page.locator('.branches');
  const show = async (page) => { await page.locator('.de-file').getByRole('button', { name: 'Branches', exact: true }).click(); await window_(page).waitFor(); };
  /** Waits until another design is open, and takes hold of it. */
  const opened = async (page, inBranch) => { await page.waitForFunction((b) => !!document.querySelector('.de-canvas .de-scene') && !!document.querySelector('.de-branch') === b && !document.querySelector('.branches'), inBranch, { timeout: 20_000 }); await hook(page); };

  inChrome('made from the design, and opened right away', async () => {
    await show(a);
    assert.deepEqual([...await violations(a, 'branches'), ...await roundInside(a, '.branches')], []);
    await window_(a).getByRole('textbox').fill('Pink');
    await window_(a).getByRole('button', { name: 'New branch' }).click();
    await opened(a, true);
    assert.equal(await a.locator('.de-branch').innerText(), 'Pink');
    assert.equal(Object.keys(await a.evaluate(() => ed.state.doc.nodes)).length, 4);
  });

  inChrome('work in the branch stays in the branch, while the design goes on', async () => {
    await patch(a, 'Box', { fills: [solid('#EC3D96')] });
    await patch(a, 'Ring', { x: 300 });
    await a.evaluate((id) => ed.edit((e) => e.remove(id)), ids.Old);
    await a.evaluate(async (card) => { const { createNode } = await import('/src/design/model/document.ts'); ed.edit((e) => { e.insert(createNode('rectangle', { id: 'fresh-one', parentId: card, order: 'Z', name: 'Fresh', x: 40, y: 240, width: 80, height: 80 })); }); }, ids.Card);
    await show(a);
    await window_(a).getByRole('listitem').filter({ hasText: 'Main design' }).getByRole('button', { name: 'Open' }).click();
    await opened(a, false);
    assert.deepEqual([(await node(a, 'Box')).fills[0].color, !!(await node(a, 'Old')), await a.evaluate(() => !!ed.state.doc.nodes['fresh-one'])], ['#2653F5', true, false]);
    // Meanwhile, in the design: one layer the branch changed too, and one it didn't.
    await patch(a, 'Ring', { y: 90 });
    await patch(a, 'Card', { cornerRadius: undefined, opacity: 0.9 });
  });

  inChrome('compared side by side: what was added, removed and changed, and a choice where both did something', async () => {
    await show(a);
    await window_(a).getByRole('listitem').filter({ hasText: 'Pink' }).getByRole('button', { name: 'Compare' }).click();
    await a.waitForSelector('.branches__view img');
    await a.waitForFunction(() => document.querySelectorAll('.branches__view img').length === 2, null, { timeout: 15_000 });
    const list = await a.locator('.branches__changes').innerText();
    for (const want of [/1 layer changed on both sides/, /3 other changes/, /Ring/, /Box\s+changed/, /Old\s+removed/, /Fresh\s+added/]) assert.match(list, want);
    const marks = (side) => a.locator('.branches__view').nth(side).locator('.branches__mark').evaluateAll((all) => all.map((m) => m.dataset.kind).sort());
    assert.deepEqual([await marks(0), await marks(1)], [['changed', 'changed', 'removed'], ['added', 'changed', 'changed']]);
    assert.deepEqual([...await violations(a, 'comparing'), ...await roundInside(a, '.branches')], []);
    const merge = window_(a).getByRole('button', { name: 'Merge into the design' });
    assert.ok(await merge.isDisabled(), 'not before the choice is made');
    if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/branches.png` });
    await window_(a).getByLabel(/Keep the branch’s/).check();
    assert.ok(await merge.isEnabled());
    await merge.click();
    await window_(a).waitFor({ state: 'detached' });
    const [box, ring, card] = await Promise.all(['Box', 'Ring', 'Card'].map((n) => node(a, n)));
    assert.deepEqual([box.fills[0].color, ring.x, ring.y, card.opacity, await node(a, 'Old') ?? null, await a.evaluate(() => !!ed.state.doc.nodes['fresh-one'])], ['#EC3D96', 300, 40, 0.9, null, true], 'the ring is the one of the branch, as a whole');
    await a.locator('.de-canvas').focus();
    await a.keyboard.press('Control+z');
    assert.equal((await node(a, 'Box')).fills[0].color, '#2653F5', 'one undo takes the merge back');
    const unmerged = async (want) => { for (let i = 0; i < 40; i++) { const now = await backend.query('designBranches:list', { sessionToken: ana, designId: MAIN }); if (!now.branches[0].mergedAt === want) return; await a.waitForTimeout(150); } assert.fail(want ? 'still merged after undo' : 'not merged after redo'); };
    await unmerged(true);
    await a.keyboard.press('Control+Shift+z');
    await unmerged(false);
    await show(a);
    await window_(a).getByText(/^Merged/).waitFor();
    assert.equal(await window_(a).getByRole('button', { name: 'Compare' }).count(), 0);
    await a.keyboard.press('Escape');
    await a.locator('.de-canvas').focus();
    await a.keyboard.press('Control+z');
    await unmerged(true);
    // And now merged for the second time, with the window as people see it.
    await show(a);
    await window_(a).getByRole('listitem').filter({ hasText: 'Pink' }).getByRole('button', { name: 'Compare' }).click();
    await window_(a).getByLabel(/Keep the branch’s/).check();
    await window_(a).getByRole('button', { name: 'Merge into the design' }).click();
    await window_(a).waitFor({ state: 'detached' });
    assert.equal((await node(a, 'Box')).fills[0].color, '#EC3D96');
    await unmerged(false);
  });

  inChrome('a guest whose link allows editing makes a branch too, and merges it from inside the branch', async () => {
    const g = await newPage(browser, `${server.url}/design-share/${share}`, { token: budi });
    await g.locator('.de-public__actions button', { hasText: /^\s*Edit/ }).click();
    await hook(g);
    // What was merged last has to be here first. Branching off before that rightly gives a conflict later.
    await g.waitForFunction((id) => ed.state.doc.nodes[id].fills[0].color === '#EC3D96', ids.Box, { timeout: 10_000 });
    await show(g);
    assert.equal(await window_(g).getByRole('button', { name: /Delete branch/ }).count(), 0, 'deleting is for the space');
    await window_(g).getByRole('button', { name: 'New branch' }).click();
    await opened(g, true);
    await patch(g, 'Box', { rotation: 45 });
    await show(g);
    await window_(g).getByRole('listitem').filter({ hasText: 'Branch 2' }).getByRole('button', { name: 'Compare' }).click();
    await window_(g).getByRole('button', { name: 'Merge into the design' }).click();
    await opened(g, false);
    assert.equal((await node(g, 'Box')).rotation, 45);
    await a.waitForFunction((id) => ed.state.doc.nodes[id].rotation === 45, ids.Box, { timeout: 10_000 });
    await g.context().close();
  });

  inChrome('deleted by the people in the space, after asking once more', async () => {
    await show(a);
    await window_(a).getByRole('button', { name: 'Delete branch Pink' }).click();
    await window_(a).getByRole('button', { name: 'Delete for good?' }).click();
    await a.waitForFunction(() => !/Pink/.test(document.querySelector('.branches').innerText));
    const focus = () => a.evaluate(() => { const f = document.activeElement; return f.closest('.branches__list li')?.innerText.match(/Branch 2/)?.[0] ?? f.id; });
    await a.waitForFunction(() => document.activeElement.closest('.branches__list li'), null, { timeout: 5000 });
    assert.equal(await focus(), 'Branch 2', 'on to the next one in the list');
    await window_(a).getByRole('button', { name: 'Delete branch Branch 2' }).focus();
    await a.keyboard.press('Enter');
    await a.keyboard.press('Enter');
    await a.waitForFunction(() => document.activeElement.id === 'branches-title', null, { timeout: 5000 }).catch(async () => assert.fail(`the focus is on ${await focus()}`));
    assert.deepEqual(a.problems, []);
  });
});
