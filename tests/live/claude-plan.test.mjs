import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, serve, violations } from '../a11y/browser.mjs';
import { missingBackend, startBackend } from './backend.mjs';
import { claudeAccount, shot, until } from './claudeAccount.mjs';

/* The plan of the day on Home, and the buttons that open Claude, in a real browser on a real backend. */

const SPACE = 'work';
const day = (days = 0) => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + days)).toISOString().slice(0, 10); };

describe('the day with Claude', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let page; let token; let tool;
  const saved = async (id) => (await backend.query('workspace:getWorkspace', { sessionToken: token })).todos.find((x) => x.id === id);
  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    ({ token, tool } = await claudeAccount(backend, { [SPACE]: 'Marketing' }));
    const own = { sessionToken: token, spaceId: SPACE, createdAt: 1, done: false, priority: 'medium' };
    await backend.mutation('workspace:upsertTodo', { ...own, id: 'todo-1', title: 'January page', dueDate: day() });
    await backend.mutation('workspace:upsertTodo', { ...own, id: 'todo-2', title: 'Water the plants', dueDate: day(), repeat: 'daily' });
    await backend.mutation('workspace:upsertThought', { sessionToken: token, id: 'th-1', spaceId: SPACE, title: 'My "idea"', body: 'It starts here', tags: [], pinned: false });
    await backend.mutation('workspace:upsertCanvasItem', { sessionToken: token, id: 'ci-1', spaceId: SPACE, kind: 'ui_snippet', x: 0, y: 0, width: 200, height: 200, zIndex: 1, tone: 'paper', title: 'Mine', content: 'x', updatedAt: 1 });
    page = await newPage(browser, `${server.url}/`, { token });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url });
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });
  const inChrome = (name, fn) => test(name, { timeout: 90_000 }, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
  const small = async (name) => {
    if (!process.env.SHOTS) return;
    await page.setViewportSize({ width: 375, height: 812 }); await page.waitForTimeout(300); await shot(page, name); await page.setViewportSize({ width: 1280, height: 800 });
  };

  inChrome('the plan is on Home, its tasks are ticked there, and it can be undone or removed', async () => {
    const card = page.getByRole('region', { name: 'Today’s plan' });
    const toast = page.locator('.studio-toast');
    const today = page.getByRole('region', { name: 'Today’s tasks' });
    await today.waitFor();
    assert.equal(await card.count(), 0);
    await tool('set_day_plan', { day: day(), items: [{ text: 'Only this' }] });
    await card.getByText('Only this').waitFor();
    await tool('set_day_plan', { day: day(1), items: [{ text: 'Not today' }] });
    await tool('set_day_plan', { day: day(), summary: 'First the page, then the rest.', items: [
      { text: 'Write the first half', task_id: 'todo-1', start: '09:00', end: '10:30', note: 'The numbers are in the thought' }, { text: 'Walk outside', start: '10:30' }, { text: 'Water the plants', task_id: 'todo-2' },
    ] });
    await card.getByText('Write the first half').waitFor();
    assert.equal(await page.getByText('Not today').count(), 0);
    assert.deepEqual(await card.getByRole('checkbox').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label'))), ['January page', 'Water the plants']);
    assert.deepEqual(await violations(page, 'home with a plan'), []);
    await shot(page, 'day-plan'); await small('day-plan-small');

    const box = card.getByRole('checkbox', { name: 'January page' });
    await box.click();
    await until('ticked', async () => (await saved('todo-1')).done);
    assert.equal(await box.getAttribute('aria-checked'), 'true');
    await today.getByText('January page').waitFor({ state: 'detached' });
    await box.press('Space');
    await until('open again', async () => !(await saved('todo-1')).done);
    await card.getByRole('checkbox', { name: 'Water the plants' }).click();
    await until('the next one', async () => (await backend.query('workspace:getWorkspace', { sessionToken: token })).todos.some((x) => x.title === 'Water the plants' && x.dueDate === day(1)));

    await card.getByRole('button', { name: 'Undo' }).click();
    await card.getByText('Only this').waitFor();
    await toast.getByRole('button', { name: 'Bring back' }).click();
    await card.getByText('Walk outside').waitFor();
    await card.getByRole('button', { name: 'Remove plan' }).click();
    await card.waitFor({ state: 'detached' });
    await toast.getByText('Plan removed. Your tasks are still there.').waitFor();
    await toast.getByRole('button', { name: 'Undo' }).click();
    await card.getByText('Walk outside').waitFor();
    await card.getByRole('button', { name: /Write the first half/ }).click();
    await page.locator('#item-todo-1').waitFor();
  });

  /** Chooses with the keyboard, and gives what Claude would open with. */
  const opened = async (fn) => {
    await page.evaluate(() => { window.opened = null; window.open = (to) => { window.opened = to; return {}; }; });
    await fn();
    await page.waitForFunction(() => window.opened);
    const prompt = new URL(await page.evaluate(() => window.opened)).searchParams.get('q');
    await until('the same on the clipboard', async () => (await page.evaluate(() => navigator.clipboard.readText())) === prompt);
    return prompt;
  };
  const items = async () => { await page.getByRole('menuitem').first().waitFor(); return page.getByRole('menuitem').allTextContents(); };
  const focused = () => page.evaluate(() => document.activeElement?.textContent);

  inChrome('Start with Claude is a menu for the keyboard too, with what fits each place', async () => {
    const start = page.getByRole('button', { name: 'Start with Claude' });
    await page.goto(`${server.url}/?task=todo-1`);
    await start.click();
    const menu = page.getByRole('menu', { name: 'Start with Claude' });
    await menu.waitFor();
    assert.deepEqual(await items(), ['Prepare it', 'Break it into steps', 'Write a prompt for Claude Code']);
    assert.deepEqual(await violations(page, 'menu on a task'), []);
    await shot(page, 'menu-task');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    assert.match(await focused(), /Start with Claude/, 'the focus is back on the button');
    assert.ok(await page.locator('#item-todo-1 .todo-edit').isVisible(), 'and only the menu closed');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem');
    const went = [await focused()];
    for (const key of ['ArrowUp', 'ArrowDown', 'End', 'Home', 'ArrowDown']) { await page.keyboard.press(key); went.push(await focused()); }
    assert.deepEqual(went, ['Prepare it', 'Write a prompt for Claude Code', 'Prepare it', 'Write a prompt for Claude Code', 'Prepare it', 'Break it into steps']);
    const split = await opened(() => page.keyboard.press('Enter'));
    assert.match(split, /"January page" \(id: todo-1\).*add_subtasks/);
    await start.click();
    await page.keyboard.press('Tab');
    await menu.waitFor({ state: 'detached' });
    await start.click();
    await page.mouse.click(5, 5);
    await menu.waitFor({ state: 'detached' });
    // A click elsewhere on the page closes the options of the task as well.
    await page.locator('#item-todo-1 .todo-edit').waitFor({ state: 'detached' });
    await page.locator('#item-todo-1 .todo-row__options').click();

    await tool('add_task_note', { task_id: 'todo-1', kind: 'progress', body: 'Half done' });
    assert.match(await opened(() => page.getByRole('button', { name: 'Go on with Claude' }).click()), /last progress note/);
    await start.click();
    assert.equal((await items())[0], 'Go on where it stopped');
    await page.keyboard.press('Escape');

    await page.goto(`${server.url}/`);
    await start.click();
    assert.deepEqual(await items(), ['Plan my day', 'What now?', 'Look back at this week']);
    await small('menu-home-small');
  });

  inChrome('a space, a thought and the Board each ask about themselves', async () => {
    await page.goto(`${server.url}/?space=${SPACE}&view=todos`);
    assert.match(await opened(() => page.getByRole('button', { name: 'Ask Claude about this space' }).click()), /"Marketing" \(space_id: work\).*get_context/);
    await small('tasks-small');
    await page.goto(`${server.url}/?space=${SPACE}&view=thoughts&note=th-1`);
    await page.getByRole('button', { name: 'Start with Claude' }).click();
    assert.deepEqual(await items(), ['Develop this idea', 'Turn it into tasks']);
    assert.deepEqual(await violations(page, 'menu on a thought'), []);
    await shot(page, 'menu-thought');
    assert.match(await opened(() => page.getByRole('menuitem', { name: 'Turn it into tasks' }).click()), /"My "idea"" \(thought_id: th-1\).*create_tasks/);
    await small('thought-small');
    await page.goto(`${server.url}/?space=${SPACE}&view=moodboard`);
    const board = await opened(() => page.getByRole('button', { name: 'Analyse this moodboard' }).click());
    assert.match(board, /space_id: work.*list_board.*get_file/);
    assert.deepEqual(await violations(page, 'board'), []);
    await shot(page, 'board-ask');
  });

  inChrome('Settings have the line for Claude Code with the address of this server', async () => {
    await page.goto(`${server.url}/#settings`);
    const card = page.locator('.settings-card', { hasText: 'Connector URL' });
    await card.getByText('Use it in Claude Code').click();
    const url = await card.getByLabel('Connector URL').inputValue();
    const command = `claude mcp add --transport http beruang ${url}`;
    assert.equal(await card.getByLabel('Run this once in a terminal').inputValue(), command);
    await card.getByRole('button', { name: `Copy: ${command}` }).click();
    await until('the command on the clipboard', async () => (await page.evaluate(() => navigator.clipboard.readText())) === command);
    await card.getByText('Activity', { exact: true }).click();
    await card.getByText(/^Claude wrote a plan for \d+ \w+$/).first().waitFor();
    assert.deepEqual(await violations(page, 'Claude Code in Settings'), []);
    await shot(card, 'claude-code');
  });
});
