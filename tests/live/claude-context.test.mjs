import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, serve, violations } from '../a11y/browser.mjs';
import { missingBackend, startBackend } from './backend.mjs';

/* What someone writes for Claude, what Claude suggests for it, and going on with a task, in a real browser on a real backend. */

const SPACE = 'work'; const CALLBACK = 'http://localhost/callback'; const VERIFIER = 'made-up-verifier-that-is-long-enough-for-the-rules-000';

describe('the background for Claude', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let page; let token; let access; let site;
  const shot = async (what, name) => { if (process.env.SHOTS) await what.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
  const tool = async (name, args = {}) => {
    const res = await fetch(`${site}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const { result } = await res.json();
    assert.ok(result && !result.isError, `${name}: ${JSON.stringify(result)}`);
    return result.structuredContent;
  };
  const text = async (spaceId) => (await backend.query('claudeContext:get', { sessionToken: token, ...(spaceId ? { spaceId } : {}) })).text;
  const until = async (what, look) => { for (let i = 0; i < 40; i++) { if (await look()) return; await new Promise((r) => setTimeout(r, 200)); } assert.fail(`never happened: ${what}`); };
  /** The answers of the person who lets Claude in, without the page: another test looks at that one. */
  const letIn = async () => {
    const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
    const { client_id: clientId } = await (await fetch(`${site}/register`, { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK] }) })).json();
    const sent = await fetch(`${site}/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256' })}`, { redirect: 'manual' });
    const { redirect } = await backend.mutation('oauth:answerRequest', { sessionToken: token, request: new URL(sent.headers.get('location')).searchParams.get('request'), allow: true });
    access = (await (await fetch(`${site}/token`, { method: 'POST', headers: form, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code: new URL(redirect).searchParams.get('code'), redirect_uri: CALLBACK, code_verifier: VERIFIER }) })).json()).access_token;
  };

  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    site = backend.url.replace(/\d+$/, (port) => String(Number(port) + 1));
    const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'run', 'mcpAuth:allow', '{"on":true}'], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 60_000 });
    if (run.status !== 0) throw new Error(run.stdout + run.stderr);
    token = (await backend.mutation('auth:registerWithEmail', { name: 'Ana', email: 'ana@example.test', password: `made-up-${crypto.randomUUID()}` })).sessionToken;
    await backend.mutation('workspace:upsertSpace', { sessionToken: token, id: SPACE, name: 'Marketing', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    await backend.mutation('auth:completeOnboarding', { sessionToken: token });
    await backend.mutation('workspace:upsertTodo', { sessionToken: token, id: 'todo-1', spaceId: SPACE, title: 'January page', createdAt: 1, done: false, priority: 'medium' });
    await letIn();
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });
  const inChrome = (name, fn) => test(name, { timeout: 60_000 }, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));

  inChrome('about me and the brief of a space save themselves, and Claude reads them', async () => {
    page = await newPage(browser, `${server.url}/#settings`, { token });
    const me = page.getByRole('textbox', { name: 'About me, for Claude' });
    await me.fill('I run a small studio.');
    await page.getByText('Saved', { exact: true }).waitFor();
    assert.equal(await text(), 'I run a small studio.');
    assert.deepEqual(await violations(page, 'settings'), []);

    // Written here while it changes on another device: neither is lost, and the person chooses.
    const { updatedAt } = await backend.query('claudeContext:get', { sessionToken: token });
    await me.press('End');
    await page.keyboard.type(' Short answers.');
    await backend.mutation('claudeContext:set', { sessionToken: token, text: 'From the phone.', base: updatedAt });
    await page.getByRole('alert').getByText('From the phone.').waitFor();
    assert.equal(await me.inputValue(), 'I run a small studio. Short answers.');
    assert.deepEqual(await violations(page, 'changed elsewhere'), []);
    await page.getByRole('button', { name: 'Keep mine' }).click();
    await until('my version', async () => (await text()) === 'I run a small studio. Short answers.');

    await page.locator('.space-list .space-nav-btn').hover();
    await page.locator('.space-list .space-edit-btn[title*="Edit"]').click();
    await page.getByRole('button', { name: 'Brief for Claude' }).click();
    const dialog = page.getByRole('dialog', { name: 'Brief of Marketing' });
    await dialog.getByRole('textbox', { name: 'Brief for Claude' }).fill('Goal: the January launch.');
    assert.deepEqual(await violations(page, 'brief'), []);
    await shot(page, 'brief');
    // Closed before the pause is over: still saved.
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await until('the brief', async () => (await text(SPACE)) === 'Goal: the January launch.');
    assert.deepEqual(await tool('get_context', { space_id: SPACE }).then((c) => [c.about_me, c.brief]), ['I run a small studio. Short answers.', 'Goal: the January launch.']);
  });

  inChrome('a suggestion waits until it is accepted, edited or rejected', async () => {
    await page.goto(`${server.url}/?view=todos&space=${SPACE}`);
    await page.waitForSelector('.todo-row');
    await page.waitForTimeout(1000);
    const toast = page.locator('.studio-toast');
    await tool('suggest_context_update', { space_id: SPACE, text: 'Carolyn decides on the colors.', reason: 'You said so just now' });
    await toast.getByText('Claude suggests a change to the brief of “Marketing”').waitFor();
    assert.equal(await text(SPACE), 'Goal: the January launch.');
    await toast.getByRole('button', { name: 'Look' }).click();
    const card = page.getByRole('article', { name: 'Claude suggests a change to the brief of “Marketing”' });
    await card.getByText('Why: You said so just now').waitFor();
    assert.deepEqual(await violations(page, 'suggestion'), []);
    await tool('suggest_context_update', { text: 'I run a studio of four.', replaces: 'I run a small studio.', reason: 'Two people joined' });
    const me = page.getByRole('article', { name: 'Claude suggests a change to “About me”' });
    await me.waitFor();
    await page.locator('.context-cards').scrollIntoViewIfNeeded();
    await shot(page, 'suggestions');

    await card.getByRole('button', { name: 'Edit first' }).click();
    await card.getByRole('textbox', { name: 'Your version of the suggestion' }).fill('Carolyn decides on everything.');
    await card.getByRole('button', { name: 'Accept' }).click();
    await card.waitFor({ state: 'detached' });
    assert.equal(await text(SPACE), 'Goal: the January launch.\n\nCarolyn decides on everything.');
    await toast.getByRole('button', { name: 'Undo' }).click();
    await until('the old brief', async () => (await text(SPACE)) === 'Goal: the January launch.');

    await me.getByRole('button', { name: 'Accept' }).click();
    await page.waitForFunction(() => document.querySelector('#context-me').value === 'I run a studio of four. Short answers.');
    await tool('suggest_context_update', { text: 'Never mind.', reason: 'x' });
    await me.getByRole('button', { name: 'Reject' }).click();
    await me.waitFor({ state: 'detached' });
    assert.equal(await text(), 'I run a studio of four. Short answers.');

    // One from before the app was opened is mentioned once.
    await tool('suggest_context_update', { text: 'Later.', reason: 'x' });
    const fresh = await newPage(browser, `${server.url}/?view=todos&space=${SPACE}`, { token });
    await fresh.locator('.studio-toast').getByText('1 suggestion from Claude waiting for you').waitFor();
    await fresh.context().close();
  });

  inChrome('going on with a task, and a prompt that is copied with one press', async () => {
    await tool('add_task_note', { task_id: 'todo-1', kind: 'progress', body: 'The text is done. Next: the pictures.' });
    const prompt = `Build the page.\n\n${'Step with <b>details</b>.\n'.repeat(60)}`;
    await tool('add_task_note', { task_id: 'todo-1', kind: 'prompt', title: 'For Claude Code', body: prompt });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url });
    await page.goto(`${server.url}/?task=todo-1`);
    const copied = async () => (await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r', '');
    await page.getByRole('button', { name: 'Copy prompt: For Claude Code' }).click();
    await page.waitForSelector('text=Prompt copied.');
    assert.equal(await copied(), prompt);
    await page.getByText('Show the prompt').click();
    assert.deepEqual(await violations(page, 'progress and prompt'), []);
    await page.getByText('Show the prompt').click();
    await shot(page, 'progress');
    await page.evaluate(() => { window.open = (to) => { window.opened = to; return {}; }; });
    await page.getByRole('button', { name: 'Go on with Claude' }).click();
    await page.waitForFunction(() => window.opened);
    assert.match(new URL(await page.evaluate(() => window.opened)).searchParams.get('q'), /Go on with the task "January page" \(id: todo-1\).*get_context.*kind progress/);
  });
});
