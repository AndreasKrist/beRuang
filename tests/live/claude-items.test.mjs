import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, serve, violations } from '../a11y/browser.mjs';
import { missingBackend, startBackend } from './backend.mjs';
import { claudeAccount, shot, until } from './claudeAccount.mjs';

/* Thoughts, prompts and cards from Claude in the app, in a real browser on a real backend. */

const [SPACE, OTHER] = ['work', 'home'];

describe('thoughts, prompts and cards from Claude', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let page; let token; let tool;
  const saved = async (kind, id) => (await backend.query('workspace:getWorkspace', { sessionToken: token }))[kind].find((x) => x.id === id);
  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    ({ token, tool } = await claudeAccount(backend, { [SPACE]: 'Marketing', [OTHER]: 'Home' }));
    await backend.mutation('workspace:upsertTodo', { sessionToken: token, id: 'todo-1', spaceId: SPACE, title: 'January page', createdAt: 1, done: false, priority: 'medium' });
    await backend.mutation('workspace:upsertThought', { sessionToken: token, id: 'th-1', spaceId: SPACE, title: 'My idea', body: 'It starts here', tags: [], pinned: false });
    page = await newPage(browser, `${server.url}/?space=${SPACE}&view=thoughts&note=th-1`, { token });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url });
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });
  const inChrome = (name, fn) => test(name, { timeout: 60_000 }, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
  const copied = async () => (await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r', '');

  inChrome('typing in a thought while Claude adds to its end: both stay, and the cursor too', async () => {
    const toast = page.locator('.studio-toast');
    const field = page.locator('[data-row="0"] textarea');
    await field.click();
    await page.keyboard.press('Control+End');
    await page.waitForTimeout(800);
    await page.keyboard.type(' and g');
    await tool('append_to_thought', { thought_id: 'th-1', text: 'Something from Claude' });
    await page.waitForFunction(() => document.querySelector('[data-row="0"] textarea').value.includes('from Claude'));
    await page.keyboard.type('oes on');
    await until('both', async () => /^It starts here and goes on\n\n\[Claude, .*\]\nSomething from Claude$/.test((await saved('thoughts', 'th-1')).body), () => saved('thoughts', 'th-1'));
    await toast.getByText('Claude added to the thought “My idea”').waitFor();
    await toast.getByRole('button', { name: 'Undo' }).click();
    await toast.getByText('You changed this after Claude').waitFor();

    const { thought } = await tool('create_thought', { space_id: SPACE, title: 'From a talk', body: '[ ] Call Budi', tags: ['talk'] });
    const card = page.locator('.thought-card', { hasText: 'From a talk' });
    await card.getByText('by Claude', { exact: true }).waitFor();
    assert.deepEqual(await violations(page, 'thoughts'), []);
    await toast.getByText('Claude saved the thought “From a talk”').waitFor({ timeout: 15_000 });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await card.waitFor({ state: 'detached' });
    await toast.getByRole('button', { name: 'Bring back' }).click();
    await card.waitFor();
    assert.equal((await saved('thoughts', thought.id)).body, '[ ] Call Budi');
  });

  inChrome('prompts: found from every space, copied with one press, opened in Claude, and in their task', async () => {
    const long = `Build the page.\n\n${'Step by step.\n'.repeat(900)}`;
    await tool('save_prompt', { space_id: SPACE, title: 'Build it', body: long, for: 'claude-code', task_id: 'todo-1' });
    await tool('save_prompt', { space_id: OTHER, title: 'Ask well', body: 'Ask me three questions first.', for: 'claude' });
    await page.getByRole('button', { name: 'Prompts', exact: true }).click();
    await page.locator('.thought-card', { hasText: 'Ask well' }).click();
    assert.equal(await page.locator('.thought-card').count(), 2);
    const bar = page.locator('.prompt-bar');
    await bar.getByRole('button', { name: 'Copy prompt' }).click();
    await until('the prompt on the clipboard', async () => (await copied()) === 'Ask me three questions first.');
    await page.evaluate(() => { window.open = (to) => { window.opened = to; return {}; }; });
    await bar.getByRole('button', { name: 'Open in Claude' }).click();
    await page.waitForFunction(() => window.opened);
    assert.equal(new URL(await page.evaluate(() => window.opened)).searchParams.get('q'), 'Ask me three questions first.');
    assert.deepEqual(await violations(page, 'prompts'), []);
    await shot(page, 'prompts');
    // For Claude Code there is only copying.
    await page.locator('.thought-card', { hasText: 'Build it' }).click();
    await bar.getByText('For Claude Code').waitFor();
    assert.equal(await bar.getByRole('button', { name: 'Open in Claude' }).count(), 0);

    await page.goto(`${server.url}/?task=todo-1`);
    await page.getByRole('heading', { name: 'Prompts for this task' }).waitFor();
    await page.getByRole('button', { name: 'Copy prompt: Build it' }).click();
    await until('the long prompt', async () => (await copied()) === long);
    assert.deepEqual(await violations(page, 'task with a prompt'), []);
    await shot(page, 'task-prompt');
  });

  inChrome('cards: on top of the Board, and the app looks up what a link is', async () => {
    const own = { sessionToken: token, spaceId: SPACE, width: 200, height: 200, zIndex: 1, tone: 'paper', updatedAt: 1 };
    await backend.mutation('workspace:upsertCanvasItem', { ...own, id: `ci-${(Date.now() - 5000).toString(36)}-old`, kind: 'ui_snippet', x: 0, y: 0, title: 'Mine', content: 'x' });
    const { card } = await tool('add_board_card', { space_id: SPACE, kind: 'link', link_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', content: 'The light' });
    await tool('add_board_card', { space_id: SPACE, kind: 'color', title: 'Warm', swatches: ['#FF5626', '#FFC928'] });
    await page.goto(`${server.url}/?space=${SPACE}&view=moodboard`);
    await page.locator('.masonry-pin').nth(2).waitFor();
    assert.deepEqual(await page.locator('.masonry-pin').evaluateAll((all) => all.map((p) => (p.innerText.includes('Warm') ? 'color' : p.innerText.includes('The light') ? 'link' : 'mine'))), ['color', 'link', 'mine']);
    assert.equal(await page.locator('.masonry-pin').getByText('by Claude', { exact: true }).count(), 2);
    // Without the internet the title may stay the address, but it was asked for once and written down.
    await until('the preview', async () => Boolean((await saved('canvasItems', card.id)).metaJson), () => saved('canvasItems', card.id));
    assert.deepEqual(await violations(page, 'board'), []);
    await shot(page, 'board');
    await page.goto(`${server.url}/#settings`);
    await page.getByText('Activity', { exact: true }).click();
    await page.getByRole('button', { name: 'Undo: Claude added “Warm” to the Board' }).click();
    await until('gone', async () => !(await backend.query('workspace:getWorkspace', { sessionToken: token })).canvasItems.some((c) => c.title === 'Warm'));
    await page.getByRole('button', { name: 'Bring back: Claude added “Warm” to the Board' }).click();
    await page.getByRole('button', { name: 'Open: Warm' }).click();
    await page.locator('.masonry-pin').first().waitFor({ state: 'attached' });
  });
});
