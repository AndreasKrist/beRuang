import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { onRequest } from '../functions/_middleware.js';
import { addToClaudeUrl, claudeUrl } from '../src/utils/openClaude.ts';
import { nowPrompt, taskPrompt } from '../src/utils/claudePrompt.ts';
import { readMarkdown } from '../src/utils/markdown.ts';
import { resolvePathname, shouldSyncWorkspaceUrl } from '../src/utils/routes.ts';
import { taskContext } from '../src/utils/taskContext.ts';

/** Markdown with its marks written in one plain way, to see at a glance what was understood. */
const inline = (parts) => parts.map((p) => (p.type === 'text' ? p.text : p.type === 'code' ? `<code ${p.text}>` : p.type === 'link' ? `<a ${p.url} ${inline(p.parts)}>` : `<${p.type} ${inline(p.parts)}>`)).join('');
const one = (text) => { const [b, ...more] = readMarkdown(text); assert.equal(more.length, 0, text); return inline(b.parts); };

test('words in a note from Claude: marks, links and nothing that could run', () => {
  for (const [from, to] of [
    ['**Bold** and *soft* and ~~old~~', '<strong Bold> and <em soft> and <del old>'],
    ['**a *b* c**', '<strong a <em b> c>'], ['__x__ _y_', '<strong x> <em y>'],
    ['snake_case_name and 2*3*4 and 2 * 3 * 4', 'snake_case_name and 2<em 3>4 and 2 * 3 * 4'],
    ['`**no**` ``a`b``', '<code **no**> <code a`b>'],
    ['[Site](https://a.test/x_(y)) end', '<a https://a.test/x_(y) Site> end'],
    ['See https://a.test/b_c_d. (https://b.test/)', 'See <a https://a.test/b_c_d https://a.test/b_c_d>. (<a https://b.test/ https://b.test/>)'],
    ['[bad](javascript:alert(1)) [data](data:text/html,x)', 'bad data'],
    ['![shot](https://a.test/i.png)', '<a https://a.test/i.png shot>'],
    ['<img src=x onerror=alert(1)> <script>', '<img src=x onerror=alert(1)> <script>'],
    ['** not bold ** and *', '** not bold ** and *'],
  ]) assert.equal(one(from), to, from);
});

test('blocks of a note from Claude', () => {
  const blocks = readMarkdown('# Plan #\nFirst line\nsecond\n\n1. One\n   more\n2. Two\n   - [ ] open\n   - [x] done\n\n3. Three\n\n> said\n> twice\n\n---\n```js\n# not a heading\n<b>\n```\n| A | B |\n|---|:-:|\n| 1 | **2** |\nEnd');
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'text', 'list', 'quote', 'line', 'code', 'table', 'text']);
  assert.equal(inline(blocks[1].parts), 'First line\nsecond');
  assert.deepEqual(blocks[2].items.map((i) => [i.depth, i.mark, i.done, inline(i.parts)]), [[0, '1.', null, 'One\nmore'], [0, '2.', null, 'Two'], [1, null, false, 'open'], [1, null, true, 'done'], [0, '3.', null, 'Three']]);
  assert.equal(blocks[5].text, '# not a heading\n<b>');
  assert.deepEqual(blocks[6].rows.map((r) => r.map(inline)), [['A', 'B'], ['1', '<strong 2>']]);
  assert.deepEqual(readMarkdown(''), []);
  assert.equal(readMarkdown('```\nnever closed').length, 1);
});

test('long and strange texts are read quickly', () => {
  for (const text of ['*'.repeat(20_000), '_a'.repeat(10_000), '['.repeat(20_000), '**a '.repeat(5_000), '`'.repeat(20_000), '[a]('.repeat(5_000), '~~a'.repeat(6_000), '- '.repeat(10_000)]) {
    const from = performance.now();
    readMarkdown(text);
    assert.ok(performance.now() - from < 1500, `${text.slice(0, 6)}: ${Math.round(performance.now() - from)} ms`);
  }
});

test('the prompt for a task fits into an address, in both languages', () => {
  const task = { id: 'todo-1', title: `Siapkan "rapat"\n& ${'x'.repeat(400)}` };
  for (const lang of ['en', 'id']) {
    const prompt = taskPrompt(task, lang);
    for (const word of ['get_task', 'add_task_note', 'id: todo-1', '(4)']) assert.ok(prompt.includes(word), word);
    assert.ok(prompt.length < 1500 && !prompt.includes('\n'));
    for (const place of ['browser', 'desktop']) assert.equal(new URL(claudeUrl(place, prompt)).searchParams.get('q'), prompt);
    assert.match(nowPrompt(lang), /get_today/);
  }
  assert.ok(claudeUrl('desktop', 'x').startsWith('claude://claude.ai/new?q='));
  assert.ok(claudeUrl('browser', 'x').startsWith('https://claude.ai/new?q='));
  // The form of claude.com/docs/connectors/building/directory-vs-custom, "Custom connector install link".
  assert.equal(addToClaudeUrl('https://mcp.getberuang.com/mcp'), 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=beRuang&connectorUrl=https%3A%2F%2Fmcp.getberuang.com%2Fmcp');
});

test('the context for another AI has everything around a task, and stays short', () => {
  const thought = (id, extra) => ({ id, spaceId: 's', title: id, body: '', tags: [], pinned: false, createdAt: 1, updatedAt: 1, ...extra });
  const todo = { id: 't', spaceId: 's', title: '**Plan** trip', done: false, priority: 'high', dueDate: '2027-01-02', dueTime: '09:00', repeat: 'daily', note: 'see https://a.test/x.', subtasks: [{ id: '1', title: 'Pack', done: true }], linkedNoteId: 'one', createdAt: 1 };
  const state = {
    spaces: [], notes: [], drawings: [], commonplace: [], todos: [todo],
    thoughts: [thought('one', { body: 'long '.repeat(3000), sourceUrl: 'https://b.test/', sourceTitle: 'Clip', sourceMeta: 'The caption' }), thought('two', { body: 'near' }), thought('other', { body: 'far away' })],
    canvasItems: [{ id: 'card', spaceId: 's', title: 'Hotel', content: 'https://c.test/', linkUrl: 'https://c.test/', metaJson: '{"description":"With a pool"}' }],
    connections: [{ id: 'a', fromId: 't', toId: 'card' }, { id: 'b', fromId: 'two', toId: 't' }],
  };
  const text = taskContext(state, todo, 'en');
  for (const part of ['# Plan trip', 'Due: 2027-01-02 09:00', 'Every day', '- [x] Pack', '- https://b.test/ (Clip · The caption)', '- https://c.test/ (Hotel · With a pool)', '- https://a.test/x\n', '### one', '### two\nnear']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes('far away'));
  assert.ok(text.length <= 12_000);
  assert.match(taskContext(state, todo, 'id'), /Tenggat: .*\nBerulang: Tiap hari/);
});

test('the page that asks for permission has an address of its own, that stays as it is', () => {
  assert.equal(resolvePathname('/connect'), 'connect');
  assert.equal(resolvePathname('/connect/'), 'connect');
  assert.equal(resolvePathname('/connect/x'), 'not_found');
  assert.equal(shouldSyncWorkspaceUrl('connect'), false);
  // It holds the id of a request, like the other pages without the analytics script.
  const block = readFileSync('public/_headers', 'utf8').replaceAll('\r', '').split(/\n\s*\n/).find((b) => b.startsWith('/connect\n'));
  assert.ok(block && !block.includes('cloudflareinsights'));
  assert.match(readFileSync('public/_headers', 'utf8'), /frame-ancestors 'none'/);
});

test('nothing for Claude on the server asks an AI', () => {
  for (const file of readdirSync('convex').filter((f) => /^(mcp|oauth|taskNotes|http|claude|dayPlans)/.test(f))) {
    assert.doesNotMatch(readFileSync(`convex/${file}`, 'utf8'), /generativelanguage|gemini|api\.anthropic|api\.openai|from '\.\/(aiRecap|aiGuard|bear)/i, file);
  }
});

/* mcp.getberuang.com (functions/_mcpSite.js) */

const FRONT = 'https://mcp.getberuang.com';
/** Asks our domain something. What it sends on to Convex is kept in `sent`. */
async function askFront(path, init = {}, answer = () => Response.json({ ok: 1 })) {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, options) => { sent.push({ url: String(url), method: options.method, redirect: options.redirect, headers: Object.fromEntries(options.headers), body: options.body ? await new Response(options.body).text() : null }); return answer(); };
  try {
    const res = await onRequest({ request: new Request(FRONT + path, init), env: {}, next: async () => new Response('file') });
    return { res, sent };
  } finally { globalThis.fetch = real; }
}

test('our domain passes on what is for Claude, and only what Convex needs of it', async () => {
  const { res, sent } = await askFront('/mcp?a=1', { method: 'POST', body: '{"id":1}', headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json', 'Mcp-Protocol-Version': '2025-11-25', Cookie: 'beruang_session=secret', 'CF-Connecting-IP': '203.0.113.7', 'Beruang-Client': '1.1.1.1' } },
    () => new Response('{}', { status: 401, headers: { 'WWW-Authenticate': 'Bearer y' } }));
  assert.deepEqual([res.status, res.headers.get('www-authenticate'), res.headers.get('x-content-type-options')], [401, 'Bearer y', 'nosniff']);
  assert.deepEqual(sent, [{
    url: 'https://fiery-chinchilla-634.convex.site/mcp?a=1', method: 'POST', redirect: 'manual', body: '{"id":1}',
    headers: { authorization: 'Bearer x', 'beruang-client': '203.0.113.7', 'beruang-via': 'mcp', 'content-type': 'application/json', 'mcp-protocol-version': '2025-11-25' },
  }]);
  const moved = await askFront('/authorize?state=a%26b', {}, () => new Response(null, { status: 302, headers: { Location: 'https://app.getberuang.com/connect?request=1' } }));
  assert.deepEqual([moved.res.status, moved.res.headers.get('location'), moved.sent[0].url.endsWith('/authorize?state=a%26b')], [302, 'https://app.getberuang.com/connect?request=1', true]);
  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/token', '/register', '/revoke']) assert.equal((await askFront(path)).sent.length, 1, path);
  assert.equal((await askFront('/mcp', { method: 'OPTIONS' })).sent[0].method, 'OPTIONS');
  assert.equal((await askFront('/mcp', { method: 'POST', body: '{}' }, () => { throw new TypeError('down'); })).res.status, 502);
});

test('our domain shows the icon and a page, and never the app', async () => {
  const home = await askFront('/');
  assert.match(await home.res.text(), /<link rel="icon" href="\/favicon\.ico"/);
  assert.match(home.res.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(await (await askFront('/favicon.ico')).res.text(), 'file');
  for (const path of ['/index.html', '/connect?request=1', '/signout', '/assets/main.js', '/mcp/', '/api/query', '/.well-known/openid-configuration']) {
    const { res, sent } = await askFront(path);
    assert.deepEqual([res.status, sent.length], [404, 0], path);
  }
  assert.equal((await askFront('/', { method: 'POST', body: 'x' })).res.status, 404);
  assert.match(readFileSync('index.html', 'utf8'), /<link rel="icon" href="\/favicon\.ico"/);
  const ico = readFileSync('public/favicon.ico');
  assert.deepEqual([ico.readUInt16LE(2), Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i])], [1, [16, 32, 48, 64, 128]]);
});
