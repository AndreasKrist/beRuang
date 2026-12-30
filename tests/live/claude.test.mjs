import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { onRequest } from '../../functions/_middleware.js';
import { newPage, openBrowser, serve, violations } from '../a11y/browser.mjs';
import { missingBackend, startBackend } from './backend.mjs';
import { fill, meter, WORDS, words } from './usage.mjs';

/*
 * Claude and beRuang on a real backend: someone allows it in the browser, it reads and writes a note over HTTP the way
 * Claude does, and the note shows up next to the task. All of it through our own domain, like in production. And what each question costs in an account as big as a real one.
 */

const SPACE = 'daily-space';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const VERIFIER = 'made-up-verifier-that-is-long-enough-for-the-rules-000';
/** KB read for one question, on average. A list of 25 thoughts of 2 KB is the most there is; the spec asked for at most 150. */
const MOST_KB = 90;

/** mcp.getberuang.com on this computer: the same function, with Convex next to it. */
async function serveFront(upstream) {
  const front = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const answer = await onRequest({ request, env: { MCP_HOST: '127.0.0.1', MCP_UPSTREAM: upstream }, next: async () => new Response(readFileSync(`public${new URL(request.url).pathname}`)) });
    // What Node already unpacked can't be called packed any more.
    const headers = Object.fromEntries([...answer.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)));
    res.writeHead(answer.status, headers).end(Buffer.from(await answer.arrayBuffer()));
  });
  // Measuring stops everything for a while, and a connection closed in between can't be used any more.
  front.keepAliveTimeout = 0;
  await new Promise((done) => front.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${front.address().port}`, close: () => { front.closeAllConnections(); front.close(); } };
}

describe('Claude', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let page; let token; let site; let front; let direct; let access; let spent;
  const convex = (...args) => {
    const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', ...args], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 60_000 });
    if (run.status !== 0) throw new Error(`convex ${args[0]}: ${run.stdout}${run.stderr}`);
  };
  const post = (path, body, headers = {}) => fetch(`${site}${path}`, { method: 'POST', headers, body });
  const rpc = async (method, params) => {
    const res = await post('/mcp', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` });
    assert.equal(res.status, 200, method);
    return (await res.json()).result;
  };
  const tool = async (name, args = {}) => {
    const result = await rpc('tools/call', { name, arguments: args });
    assert.ok(result && !result.isError, `${name}: ${JSON.stringify(result)}`);
    return result.structuredContent;
  };

  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    direct = /^(?:VITE_)?CONVEX_SITE_URL=(\S+)/m.exec(readFileSync(join(backend.home, '.env.local'), 'utf8'))?.[1] ?? backend.url.replace(/\d+$/, (port) => String(Number(port) + 1));
    front = await serveFront(direct);
    site = front.url;
    convex('env', 'set', 'APP_URL', server.url);
    convex('env', 'set', 'MCP_ORIGIN', site);
    token = (await backend.mutation('auth:registerWithEmail', { name: 'Ana', email: 'ana@example.test', password: `made-up-${crypto.randomUUID()}` })).sessionToken;
    convex('run', 'mcpAuth:allow', JSON.stringify({ email: 'ana@example.test', on: true }));
    const ownerId = (await backend.query('auth:getAuthStatus', { sessionToken: token })).user.id;
    await backend.mutation('workspace:upsertSpace', { sessionToken: token, id: SPACE, name: 'Daily', accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    await backend.mutation('auth:completeOnboarding', { sessionToken: token });
    const old = Date.now() - 40 * 86_400_000;
    const day = (i) => new Date(Date.now() + (i - 20) * 86_400_000).toISOString().slice(0, 10);
    fill(backend, 'thoughts', Array.from({ length: 300 }, (_, i) => ({ ownerId, clientId: `th-${i}`, spaceId: SPACE, title: `Thought ${i}`, body: words(330, i).slice(0, 2000), tags: ['daily', WORDS[i % WORDS.length]], pinned: false, createdAt: old + i * 3_600_000, updatedAt: old + i * 3_600_000 })));
    fill(backend, 'todos', Array.from({ length: 150 }, (_, i) => ({ ownerId, clientId: `todo-${i}`, spaceId: SPACE, title: `Task ${i} ${words(5, i)}`, done: i % 3 === 0, priority: i % 5 ? 'medium' : 'high', ...(i % 4 ? { dueDate: day(i % 40) } : {}), ...(i === 1 ? { linkedNoteId: 'th-1', note: 'Call them first' } : {}), createdAt: old + i * 3_600_000 })));
    fill(backend, 'canvasItems', Array.from({ length: 60 }, (_, i) => ({ ownerId, clientId: `ci-${i}`, spaceId: SPACE, kind: i % 2 ? 'link' : 'image', x: i * 20, y: i * 10, width: 260, height: 180, zIndex: i, tone: 'paper', title: `Card ${i}`, content: words(30, i), tags: [], updatedAt: old })));
    fill(backend, 'connections', Array.from({ length: 6 }, (_, i) => ({ ownerId, clientId: `conn-${i}`, spaceId: SPACE, fromId: 'todo-1', fromType: 'todo', toId: i % 2 ? `th-${i + 50}` : `ci-${i}`, toType: i % 2 ? 'thought' : 'canvas_item', createdAt: old })));
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); front?.close(); await backend?.stop(); });

  test('someone allows Claude in the browser, and it gets in with that', { timeout: 60_000 }, async (t) => {
    if (!browser) { t.skip('needs Chrome or Edge'); return; }
    const first = await post('/mcp', '{}');
    assert.deepEqual([first.status, first.headers.get('www-authenticate')], [401, `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource", scope="beruang.read beruang.notes.write"`]);
    const { resource, authorization_servers: [issuer] } = await (await fetch(`${site}/.well-known/oauth-protected-resource`)).json();
    assert.deepEqual([resource, issuer], [`${site}/mcp`, site]);
    const about = await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json();
    const { client_id: clientId } = await (await fetch(about.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK] }) })).json();
    const ask = `${about.authorization_endpoint}?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, state: 'abc', scope: 'beruang.read beruang.notes.write offline_access', resource, code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256' })}`;

    // Signed out first: the request waits behind the sign-in.
    const stranger = await newPage(browser, ask, { lang: 'id' });
    await stranger.waitForSelector('input[type="password"]');
    assert.match(stranger.url(), /\/connect\?request=[0-9a-f]{64}$/);
    await stranger.context().close();

    page = await newPage(browser, ask, { token });
    await page.getByRole('heading', { name: 'Allow Claude to open your beRuang?' }).waitFor();
    const text = await page.locator('main').innerText();
    for (const part of ['claude.ai', 'ana@example.test', 'Read your spaces, tasks, thoughts, links and files', 'Add notes to tasks (marked as from Claude)']) assert.ok(text.includes(part), part);
    assert.deepEqual(await violations(page, 'connect'), []);
    let back = '';
    await page.route('https://claude.ai/**', (route) => { back = route.request().url(); return route.fulfill({ body: 'back at Claude' }); });
    await page.getByRole('button', { name: 'Allow' }).click();
    await page.waitForSelector('text=back at Claude');
    const answer = new URL(back);
    assert.equal(answer.searchParams.get('state'), 'abc');
    const res = await post('/token', new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code: answer.searchParams.get('code'), redirect_uri: CALLBACK, code_verifier: VERIFIER }));
    assert.equal(res.status, 200);
    access = (await res.json()).access_token;
    const hello = await rpc('initialize', { protocolVersion: '2025-11-25' });
    assert.deepEqual([hello.protocolVersion, hello.serverInfo.icons[0].src], ['2025-11-25', `${server.url}/icon-512.png`]);
    // The address from before our domain still answers, about itself and with the same connection.
    assert.equal((await (await fetch(`${direct}/.well-known/oauth-protected-resource`)).json()).resource, `${direct}/mcp`);
    assert.equal((await fetch(`${direct}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${access}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' })).status, 200);
    await page.goBack().catch(() => {});
    await page.goto(ask.replace('state=abc', 'state=def').replace(clientId, 'dcr_nobody'));
    assert.match(await page.locator('body').innerText(), /can’t be made/);
  });

  test('a note from Claude next to its task: read, kept, deleted and taken back', { timeout: 90_000 }, async (t) => {
    if (!access) { t.skip('needs Chrome or Edge'); return; }
    const body = '# Call list\n1. **Ring** the client\n- [ ] Ask about [the site](https://example.test/)\n\n<img src=x onerror="window.hacked=1">';
    const { url } = await tool('add_task_note', { task_id: 'todo-1', kind: 'plan', title: 'First steps', body });
    assert.equal(url, `${server.url}/?task=todo-1`);

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url });
    await page.goto(url);
    const note = page.locator('.claude-note');
    await note.waitFor();
    const text = await note.innerText();
    for (const part of ['Plan', 'First steps', 'Claude', 'Ring the client', '<img src=x']) assert.ok(text.includes(part), part);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.deepEqual(await note.locator('a').evaluateAll((all) => all.map((a) => [a.href, a.target, a.rel])), [['https://example.test/', '_blank', 'noopener noreferrer']]);
    assert.equal(await page.locator('#item-todo-1 .task-mark', { hasText: '1 note from Claude' }).count(), 1);
    assert.doesNotMatch(page.url(), /task=/);
    assert.deepEqual(await violations(page, 'from Claude'), []);

    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    await note.getByRole('button', { name: /^Copy/ }).click();
    await page.waitForSelector('text=Copied.');
    assert.equal((await clipboard()).replaceAll('\r', ''), body);
    await note.getByRole('button', { name: /^Use as task note/ }).click();
    await page.waitForFunction(() => document.querySelector('.todo-note').value.includes('Call them first') && document.querySelector('.todo-note').value.includes('**Ring**'));
    await page.locator('.studio-toast button').click();
    await page.waitForFunction(() => document.querySelector('.todo-note').value === 'Call them first');

    await note.getByRole('button', { name: /^Delete/ }).click();
    await note.waitFor({ state: 'detached' });
    await page.locator('#item-todo-1 .task-mark', { hasText: 'from Claude' }).waitFor({ state: 'detached' });
    assert.deepEqual((await tool('get_task', { task_id: 'todo-1' })).notes_from_claude, []);
    await page.locator('.studio-toast button').click();
    await note.waitFor();
    await note.getByRole('button', { name: /^Delete/ }).click();
    await page.getByRole('button', { name: '1 deleted note' }).click();
    await page.getByRole('button', { name: /^Restore/ }).click();
    await note.waitFor();

    // The button on the task: the prompt is copied, and Claude opens with it.
    await page.evaluate(() => { window.open = (to) => { window.opened = to; return {}; }; });
    await page.getByRole('button', { name: 'Start with Claude' }).click();
    await page.waitForFunction(() => window.opened);
    const opened = new URL(await page.evaluate(() => window.opened));
    assert.equal(opened.origin + opened.pathname, 'https://claude.ai/new');
    assert.match(opened.searchParams.get('q'), /Prepare the task "Task 1 .*" \(id: todo-1\)/);
    assert.equal(await clipboard(), opened.searchParams.get('q'));
    await page.getByRole('button', { name: 'Copy context for another AI' }).click();
    await page.waitForSelector('text=Paste it into ChatGPT');
    assert.match(await clipboard(), /^# Task 1 [\s\S]*Call them first[\s\S]*Thought 1/);
  });

  test('what each question reads', { timeout: 120_000 }, async (t) => {
    if (!access) { t.skip('needs Chrome or Edge'); return; }
    await page.goto('about:blank');
    spent = meter(backend);
    const questions = {
      get_today: ['getToday', () => ({})], list_tasks: ['listTasks', () => ({})], get_task: ['getTask', () => ({ task_id: 'todo-1' })],
      search: ['search', (i) => ({ query: `${WORDS[i]} ${WORDS[i + 3]}` })], list_thoughts: ['listThoughts', () => ({})],
      get_thought: ['getThought', (i) => ({ thought_id: `th-${i}` })], list_board: ['listBoard', () => ({ space_id: SPACE })], list_spaces: ['listSpaces', () => ({})],
    };
    for (const [name, [, args]] of Object.entries(questions)) for (let i = 0; i < 10; i++) {
      // Each one a little different, so that no answer comes from Convex's cache.
      if (i) await backend.mutation('workspace:upsertSpace', { sessionToken: token, id: SPACE, name: `Daily ${name} ${i}`, accent: 'cobalt', motif: 'arch', createdAt: 1 });
      const got = await tool(name, args(i));
      assert.ok(JSON.stringify(got).length < 20_000);
      if (name === 'list_tasks' || name === 'list_thoughts') assert.equal(got.count, 25);
    }
    const all = spent();
    spent.table('10 of each question', all);
    for (const [name, [fn]] of Object.entries(questions)) {
      const row = all.rows.find((r) => r.name === `mcpData:${fn}`);
      assert.equal(row?.calls, 10, `every ${name} was measured`);
      console.log(`# ${name}: ${(row.read / 10).toFixed(1)} KB read each`);
      assert.ok(process.env.MEASURE || row.read / 10 <= MOST_KB, `${name}: ${row.read / 10} KB`);
    }
    const admit = all.rows.find((r) => r.name === 'mcpAuth:admit');
    console.log(`# letting each one in: ${(admit.read / admit.calls).toFixed(1)} KB read, ${(admit.write / admit.calls).toFixed(1)} KB written`);
  });

  test('Settings show the connection and what Claude wrote, and end it at once', { timeout: 60_000 }, async (t) => {
    if (!access) { t.skip('needs Chrome or Edge'); return; }
    await page.goto(`${server.url}/#settings`);
    const card = page.locator('.settings-card', { hasText: 'Connector URL' });
    await card.waitFor();
    assert.equal(await card.getByLabel('Connector URL').inputValue(), `${site}/mcp`);
    const add = card.getByRole('link', { name: 'Add to Claude' });
    const form = new URL(await add.getAttribute('href'));
    assert.deepEqual([form.origin + form.pathname, Object.fromEntries(form.searchParams)], ['https://claude.ai/customize/connectors', { modal: 'add-custom-connector', connectorName: 'beRuang', connectorUrl: `${site}/mcp` }]);
    assert.deepEqual([await add.getAttribute('target'), await add.getAttribute('rel')], ['_blank', 'noopener noreferrer']);
    await card.getByText('Recent notes from Claude').click();
    await card.getByText('First steps').waitFor();
    await card.getByText('How to connect').click();
    assert.deepEqual(await violations(page, 'settings'), []);
    if (process.env.SHOTS) await card.screenshot({ path: `${process.env.SHOTS}/claude-card.png` });
    await card.getByRole('button', { name: /^Task 1 / }).click();
    await page.locator('.claude-note').waitFor();
    await page.goto('about:blank');
    await page.goto(`${server.url}/#settings`);
    await card.getByRole('button', { name: 'Disconnect: Claude' }).click();
    await card.getByText('Not connected').waitFor();
    if (process.env.SHOTS) { await page.setViewportSize({ width: 375, height: 812 }); await card.screenshot({ path: `${process.env.SHOTS}/claude-card-small.png` }); await page.setViewportSize({ width: 1280, height: 800 }); }
    const res = await post('/mcp', '{"jsonrpc":"2.0","id":1,"method":"ping"}', { Authorization: `Bearer ${access}` });
    assert.equal(res.status, 401);

    // Without a connection the button on a task explains it first, and leads here.
    await page.goto(`${server.url}/?task=todo-1`);
    await page.getByRole('button', { name: 'Start with Claude' }).click();
    await page.getByRole('heading', { name: 'Connect Claude first' }).waitFor();
    assert.deepEqual(await violations(page, 'connect first'), []);
    await page.getByRole('button', { name: 'Show me how' }).click();
    await card.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.includes('Claude'));
  });
});
