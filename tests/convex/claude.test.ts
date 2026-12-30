import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { TOOLS } from '../../convex/mcpTools';
import { makeUser, sha256Hex, start, type T, type User } from './helpers';

/* Connecting Claude and what it can do then, by the same requests Claude sends. docs/claude-connector.md */

const SITE = 'https://site.test';
const APP = 'http://localhost:5173';
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const DOCUMENT = 'https://claude.ai/oauth/claude-code-client-metadata';
const VERIFIER = 'v'.repeat(50);
const ALL = 'beruang.read beruang.notes.write';
/** Wednesday 30 December 2026, two in the afternoon in Jakarta. */
const NOW = Date.parse('2026-12-30T07:00:00Z');

let visited: string[] = [];
let documents: Record<string, () => Response> = {};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('CONVEX_SITE_URL', SITE);
  vi.stubEnv('APP_URL', APP);
  visited = [];
  documents = { [DOCUMENT]: () => Response.json({ client_id: DOCUMENT, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'] }) };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { visited.push(String(url)); return documents[String(url)]?.() ?? new Response('', { status: 404 }); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const challenge = async (verifier = VERIFIER) => {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const form = (t: T, path: string, fields: Record<string, string>) =>
  t.fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
const register = (t: T, body: unknown = { client_name: 'Claude', redirect_uris: [CLAUDE] }) =>
  t.fetch('/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const authorize = async (t: T, fields: Record<string, string>) => t.fetch(`/authorize?${new URLSearchParams({
  response_type: 'code', redirect_uri: CLAUDE, code_challenge: await challenge(), code_challenge_method: 'S256', state: 'st&te=1', scope: `${ALL} offline_access`, resource: `${SITE}/mcp`, ...fields,
})}`);
const open = (t: T, who: User) => t.run(async (ctx) => { await ctx.db.patch(ctx.db.normalizeId('users', who.userId)!, { claudeConnector: true }); });

/** Everything up to the code, as someone who presses Allow. */
async function getCode(t: T, who: User, fields: Record<string, string> = {}) {
  const clientId = fields.client_id ?? (await (await register(t)).json()).client_id as string;
  const sent = await authorize(t, { ...fields, client_id: clientId });
  expect(sent.status).toBe(302);
  const request = new URL(sent.headers.get('Location')!).searchParams.get('request')!;
  const { redirect } = await t.mutation(api.oauth.answerRequest, { sessionToken: who.sessionToken, request, allow: true, timeZone: 'Asia/Makassar' });
  return { clientId, redirect: new URL(redirect), code: new URL(redirect).searchParams.get('code')! };
}
const trade = (t: T, got: { clientId: string; code: string }, extra: Record<string, string> = {}) =>
  form(t, '/token', { grant_type: 'authorization_code', client_id: got.clientId, code: got.code, redirect_uri: CLAUDE, code_verifier: VERIFIER, ...extra });
interface Tokens { access_token: string; refresh_token: string; expires_in: number; scope: string; clientId: string }
async function connect(t: T, who: User, scope = ALL): Promise<Tokens> {
  await open(t, who);
  const got = await getCode(t, who, { scope });
  const res = await trade(t, got);
  expect(res.status).toBe(200);
  return { ...(await res.json()), clientId: got.clientId };
}
const refresh = (t: T, tokens: Tokens, token = tokens.refresh_token) => form(t, '/token', { grant_type: 'refresh_token', client_id: tokens.clientId, refresh_token: token });

const send = (t: T, token: string | null, body: unknown, headers: Record<string, string> = {}) =>
  t.fetch('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const ask = (t: T, token: string | null, method: string, params?: unknown) => send(t, token, { jsonrpc: '2.0', id: 1, method, params });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (t: T, token: string, name: string, args: object = {}): Promise<any> => {
  const res = await ask(t, token, 'tools/call', { name, arguments: args });
  expect(res.status).toBe(200);
  return res.json();
};
const read = async (t: T, token: string, name: string, args: object = {}) => {
  const { result } = await call(t, token, name, args);
  expect(result.isError, JSON.stringify(result)).toBeUndefined();
  expect(result.content[0].text.length).toBeGreaterThan(0);
  return result.structuredContent;
};

const SIGN_IN = `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource", scope="${ALL}"`;

/* Through our own domain: `functions/_mcpSite.js` says so and who asks. */
const FRONT = 'https://mcp.front.test';
const via = (client = '203.0.113.7') => ({ 'Beruang-Via': 'mcp', 'Beruang-Client': client });

describe('our own domain in front', () => {
  beforeEach(() => vi.stubEnv('MCP_ORIGIN', `${FRONT}/`));

  test('each address speaks about itself, and Settings gives the new one', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await open(t, ana);
    for (const [site, headers] of [[FRONT, via()], [SITE, {}]] as const) {
      for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
        expect(await (await t.fetch(path, { headers })).json()).toMatchObject({ resource: `${site}/mcp`, authorization_servers: [site] });
      }
      const about = await (await t.fetch('/.well-known/oauth-authorization-server', { headers })).json();
      expect(about).toMatchObject({ issuer: site, authorization_endpoint: `${site}/authorize`, token_endpoint: `${site}/token`, registration_endpoint: `${site}/register`, revocation_endpoint: `${site}/revoke` });
      expect((await send(t, null, '{}', headers)).headers.get('WWW-Authenticate')).toContain(`resource_metadata="${site}/.well-known/oauth-protected-resource"`);
      expect((await send(t, 'x'.repeat(40), 'not json', headers)).headers.get('WWW-Authenticate')).toContain(`"${site}/`);
    }
    expect((await t.query(api.mcpAuth.status, { sessionToken: ana.sessionToken }))?.url).toBe(`${FRONT}/mcp`);
    vi.stubEnv('MCP_ORIGIN', '');
    expect((await t.query(api.mcpAuth.status, { sessionToken: ana.sessionToken }))?.url).toBe(`${SITE}/mcp`);
    expect(await (await t.fetch('/.well-known/oauth-protected-resource', { headers: via() })).json()).toMatchObject({ resource: `${SITE}/mcp` });
  });

  test('a connection from before keeps working, and the new address lets people in too', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    vi.stubEnv('MCP_ORIGIN', '');
    const old = await connect(t, ana);
    vi.stubEnv('MCP_ORIGIN', FRONT);
    expect((await ask(t, old.access_token, 'ping')).status).toBe(200);
    const renewed = await form(t, '/token', { grant_type: 'refresh_token', client_id: old.clientId, refresh_token: old.refresh_token, resource: `${SITE}/mcp` });
    expect(renewed.status).toBe(200);
    const got = await getCode(t, ana, { resource: `${FRONT}/mcp` });
    const res = await trade(t, got, { resource: `${FRONT}/mcp` });
    expect(res.status).toBe(200);
    const { access_token: token } = await res.json();
    expect((await send(t, token, { jsonrpc: '2.0', id: 1, method: 'ping' }, via())).status).toBe(200);
    expect(new URL((await authorize(t, { client_id: got.clientId, resource: 'https://evil.test/mcp' })).headers.get('Location')!).searchParams.get('error')).toBe('invalid_target');
  });

  test('one person who tries too often doesn’t stop the others', async () => {
    const t = start();
    const from = (client: string) => t.fetch('/register', { method: 'POST', headers: { 'Content-Type': 'application/json', ...via(client) }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CLAUDE] }) });
    for (let i = 0; i < 30; i++) expect((await from('203.0.113.7')).status).toBe(201);
    expect((await from('203.0.113.7')).status).toBe(429);
    expect((await from('203.0.113.8')).status).toBe(201);
  });
});

describe('letting Claude in', () => {
  test('from the first 401 to an answer, and nothing secret is stored', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await open(t, ana);
    const first = await ask(t, null, 'initialize');
    expect(first.status).toBe(401);
    expect(first.headers.get('WWW-Authenticate')).toBe(SIGN_IN);
    expect((await ask(t, 'x'.repeat(40), 'tools/list')).headers.get('WWW-Authenticate')).toBe(SIGN_IN);
    expect((await send(t, 'x'.repeat(40), 'not json')).status).toBe(401);

    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      expect(await (await t.fetch(path)).json()).toMatchObject({ resource: `${SITE}/mcp`, authorization_servers: [SITE], scopes_supported: ALL.split(' ') });
    }
    const about = await (await t.fetch('/.well-known/oauth-authorization-server')).json();
    expect(about).toMatchObject({
      issuer: SITE, authorization_endpoint: `${SITE}/authorize`, token_endpoint: `${SITE}/token`, registration_endpoint: `${SITE}/register`, revocation_endpoint: `${SITE}/revoke`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], scopes_supported: ['beruang.read', 'beruang.notes.write', 'offline_access'], client_id_metadata_document_supported: true,
    });

    const registered = await register(t);
    expect(registered.status).toBe(201);
    const { client_id: clientId, token_endpoint_auth_method: method } = await registered.json();
    expect(method).toBe('none');
    const sent = await authorize(t, { client_id: clientId });
    const page = new URL(sent.headers.get('Location')!);
    expect(`${page.origin}${page.pathname}`).toBe(`${APP}/connect`);
    expect([...page.searchParams.keys()]).toEqual(['request']);
    const request = page.searchParams.get('request')!;
    const asked = { sessionToken: ana.sessionToken, request };
    expect(await t.query(api.oauth.describeRequest, asked)).toMatchObject({ status: 'open', name: 'Claude', host: 'claude.ai', own: false, scopes: ALL.split(' ') });
    expect(await t.query(api.oauth.describeRequest, { request })).toBeNull();

    const { redirect } = await t.mutation(api.oauth.answerRequest, { ...asked, allow: true, timeZone: 'Asia/Makassar' });
    const back = new URL(redirect);
    expect(`${back.origin}${back.pathname}`).toBe(CLAUDE);
    expect(back.searchParams.get('state')).toBe('st&te=1');
    expect(await t.query(api.oauth.describeRequest, asked)).toEqual({ status: 'gone' });
    await expect(t.mutation(api.oauth.answerRequest, { ...asked, allow: true })).rejects.toThrow(/expired/);

    const code = back.searchParams.get('code')!;
    const res = await trade(t, { clientId, code });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const tokens = await res.json();
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: ALL });

    const hello = await (await ask(t, tokens.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } })).json();
    expect(hello.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'beruang', title: 'beRuang', icons: [{ src: `${APP}/icon-512.png`, mimeType: 'image/png', sizes: ['512x512'] }, { src: `${APP}/beruang-icon.svg` }] } });
    const news = await send(t, tokens.access_token, { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect([news.status, await news.text()]).toEqual([202, '']);
    const { result } = await (await ask(t, tokens.access_token, 'tools/list')).json();
    expect(result.tools.map((x: { name: string }) => x.name)).toEqual(['list_spaces', 'get_today', 'list_tasks', 'get_task', 'list_thoughts', 'get_thought', 'list_board', 'search', 'get_file', 'add_task_note']);
    for (const tool of result.tools) expect(tool.annotations).toMatchObject(tool.name === 'add_task_note' ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false } : { readOnlyHint: true });
    expect(await read(t, tokens.access_token, 'list_spaces')).toEqual({ spaces: [{ id: ana.spaceId, name: 'ana' }] });

    const kept = JSON.stringify(await t.run(async (ctx) => Promise.all((['oauthRequests', 'oauthCodes', 'mcpTokens', 'mcpConnections', 'oauthClients', 'rateLimits'] as const).map((table) => ctx.db.query(table).collect()))));
    for (const secret of [request, code, tokens.access_token, tokens.refresh_token, VERIFIER]) expect(kept).not.toContain(secret);
    expect(kept).toContain(await sha256Hex(tokens.access_token));
  });

  test('saying no sends Claude back without a code', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await open(t, ana);
    const { client_id } = await (await register(t)).json();
    const request = new URL((await authorize(t, { client_id })).headers.get('Location')!).searchParams.get('request')!;
    const { redirect } = await t.mutation(api.oauth.answerRequest, { sessionToken: ana.sessionToken, request, allow: false });
    expect(Object.fromEntries(new URL(redirect).searchParams)).toEqual({ error: 'access_denied', state: 'st&te=1' });
  });

  test('only for the owner, test accounts and people it was turned on for', async () => {
    const t = start();
    const [ana, owner] = [await makeUser(t, 'ana'), await makeUser(t, 'owner')];
    const { client_id } = await (await register(t)).json();
    const request = new URL((await authorize(t, { client_id })).headers.get('Location')!).searchParams.get('request')!;
    const see = async (who: User) => [(await t.query(api.oauth.describeRequest, { sessionToken: who.sessionToken, request }))?.status, (await t.query(api.mcpAuth.status, { sessionToken: who.sessionToken }))?.available];
    expect(await see(ana)).toEqual(['unavailable', false]);
    await expect(t.mutation(api.oauth.answerRequest, { sessionToken: ana.sessionToken, request, allow: true })).rejects.toThrow(/available/);
    const patch = (who: User, fields: object) => t.run((ctx) => ctx.db.patch(ctx.db.normalizeId('users', who.userId)!, fields));
    // The address alone is not enough: it has to be confirmed.
    await patch(owner, { email: 'andreaskrist2004@gmail.com' });
    expect(await see(owner)).toEqual(['unavailable', false]);
    await patch(owner, { emailVerified: true });
    expect(await see(owner)).toEqual(['open', true]);
    await patch(ana, { isTestAccount: true });
    expect(await see(ana)).toEqual(['open', true]);
    await patch(ana, { isTestAccount: false });
    await t.mutation(internal.mcpAuth.allow, { on: true });
    expect(await see(ana)).toEqual(['open', true]);
    const { access_token } = await connect(t, ana);
    await t.mutation(internal.mcpAuth.allow, { email: 'ana@test.test', on: false });
    expect((await ask(t, access_token, 'ping')).status).toBe(401);
  });

  test('a program described by a document: only Claude’s own, any port of this computer, read once a day', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await open(t, ana);
    const local = 'http://localhost:3118/callback';
    const got = await getCode(t, ana, { client_id: DOCUMENT, redirect_uri: local });
    expect(got.redirect.origin).toBe('http://localhost:3118');
    expect((await trade(t, got, { redirect_uri: local })).status).toBe(200);
    expect((await authorize(t, { client_id: DOCUMENT, redirect_uri: 'http://127.0.0.1:9/callback' })).status).toBe(302);
    expect(visited).toEqual([DOCUMENT]);
    vi.setSystemTime(NOW + 25 * 3_600_000);
    await authorize(t, { client_id: DOCUMENT, redirect_uri: local });
    expect(visited).toEqual([DOCUMENT, DOCUMENT]);
    visited = [];

    for (const evil of ['https://evil.test/client.json', 'http://claude.ai/x', 'https://claude.ai.evil.test/x', 'https://claude.ai:8443/x', 'https://user@claude.ai/x', 'https://169.254.169.254/latest', 'https://localhost/x']) {
      expect((await authorize(t, { client_id: evil })).status, evil).toBe(400);
    }
    expect(visited).toEqual([]);
    const doc = (about: object | string) => { documents['https://claude.ai/other'] = () => new Response(typeof about === 'string' ? about : JSON.stringify(about)); return authorize(t, { client_id: 'https://claude.ai/other' }); };
    expect((await doc({ client_id: DOCUMENT, redirect_uris: [CLAUDE] })).status, 'about another program').toBe(400);
    expect((await doc({ client_id: 'https://claude.ai/other', redirect_uris: ['https://evil.test/back'] })).status, 'another return address').toBe(400);
    expect((await doc({ client_id: 'https://claude.ai/other', redirect_uris: [CLAUDE], more: 'x'.repeat(11_000) })).status, 'too big').toBe(400);
    expect((await doc('<html>')).status).toBe(400);
    documents['https://claude.ai/other'] = () => new Response(null, { status: 302, headers: { Location: 'https://evil.test/' } });
    expect((await authorize(t, { client_id: 'https://claude.ai/other' })).status, 'a redirect').toBe(400);
    expect((await authorize(t, { client_id: DOCUMENT, redirect_uri: CLAUDE })).status, 'not one of its own').toBe(400);
  });

  test('return addresses that aren’t Claude or this computer are refused everywhere', async () => {
    const t = start();
    for (const uris of [['https://evil.test/cb'], [CLAUDE, 'https://evil.test/cb'], ['https://claude.ai/other'], ['https://localhost/cb'], ['http://localhost.evil.test/cb'], ['http://a@localhost/cb'], ['http://localhost/cb#x'], ['javascript:alert(1)'], [], Array(6).fill(CLAUDE), 'x', undefined]) {
      const res = await register(t, { redirect_uris: uris });
      expect([res.status, (await res.json()).error], JSON.stringify(uris)).toEqual([400, 'invalid_redirect_uri']);
    }
    expect((await t.fetch('/register', { method: 'POST', body: '[' })).status).toBe(400);
    const { client_id } = await (await register(t, { client_name: 'A\u202eB', redirect_uris: ['http://127.0.0.1:1/a'] })).json();
    expect((await authorize(t, { client_id, redirect_uri: CLAUDE })).status, 'allowed, but not told before').toBe(400);
    expect((await authorize(t, { client_id, redirect_uri: 'http://127.0.0.1:2/b' })).status).toBe(400);
    expect((await authorize(t, { client_id, redirect_uri: 'http://127.0.0.1:2/a' })).status).toBe(302);
    expect((await authorize(t, { client_id: 'dcr_unknown' })).status).toBe(400);
  });

  test('PKCE, scopes and the kind of answer are checked before the person is asked', async () => {
    const t = start();
    const { client_id } = await (await register(t)).json();
    const error = async (fields: Record<string, string>) => { const res = await authorize(t, { client_id, ...fields }); const to = new URL(res.headers.get('Location')!); return [to.origin, to.searchParams.get('error'), to.searchParams.get('state')]; };
    expect(await error({ code_challenge_method: 'plain' })).toEqual(['https://claude.ai', 'invalid_request', 'st&te=1']);
    expect((await error({ code_challenge: '' }))[1]).toBe('invalid_request');
    expect((await error({ response_type: 'token' }))[1]).toBe('unsupported_response_type');
    expect((await error({ scope: 'admin' }))[1]).toBe('invalid_scope');
    expect((await error({ resource: 'https://other.test/mcp' }))[1]).toBe('invalid_target');
  });
});

describe('codes and tokens', () => {
  const error = async (res: Response) => [res.status, (await res.json()).error];

  test('a code works once, for a short time, for its own program and with the right verifier', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await open(t, ana);
    const got = await getCode(t, ana);
    expect(await error(await trade(t, got, { code_verifier: 'w'.repeat(50) }))).toEqual([400, 'invalid_grant']);
    expect(await error(await trade(t, got, { code_verifier: 'short' }))).toEqual([400, 'invalid_grant']);
    expect(await error(await trade(t, got, { redirect_uri: 'https://claude.com/api/mcp/auth_callback' }))).toEqual([400, 'invalid_grant']);
    expect(await error(await trade(t, got, { client_id: 'dcr_other' }))).toEqual([400, 'invalid_grant']);
    expect(await error(await trade(t, { ...got, code: 'nope' }))).toEqual([400, 'invalid_grant']);
    expect(await error(await trade(t, { code: 'nope', clientId: 'nobody' }))).toEqual([401, 'invalid_client']);
    const { access_token } = await (await trade(t, got)).json();
    expect((await ask(t, access_token, 'ping')).status).toBe(200);
    // Tried again: someone else has it, so what it opened is closed.
    expect(await error(await trade(t, got))).toEqual([400, 'invalid_grant']);
    expect((await ask(t, access_token, 'ping')).status).toBe(401);

    const late = await getCode(t, ana);
    vi.setSystemTime(NOW + 5 * 60_000 + 1);
    expect(await error(await trade(t, late))).toEqual([400, 'invalid_grant']);
    expect(await error(await form(t, '/token', { grant_type: 'password' }))).toEqual([400, 'unsupported_grant_type']);
    expect(await error(await form(t, '/token', {}))).toEqual([400, 'invalid_request']);
    expect(await error(await t.fetch('/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }))).toEqual([400, 'invalid_request']);
  });

  test('a refresh token is replaced each time, and using an old one ends the whole connection', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const first = await connect(t, ana);
    vi.setSystemTime(NOW + 61 * 60_000);
    expect((await ask(t, first.access_token, 'ping')).status, 'an hour later').toBe(401);
    expect((await ask(t, first.refresh_token, 'ping')).status, 'a refresh token opens nothing itself').toBe(401);
    expect(await error(await form(t, '/token', { grant_type: 'refresh_token', client_id: 'dcr_other', refresh_token: first.refresh_token }))).toEqual([400, 'invalid_grant']);
    const second = { ...first, ...(await (await refresh(t, first)).json()) };
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect((await ask(t, second.access_token, 'ping')).status).toBe(200);
    const third = { ...first, ...(await (await refresh(t, second)).json()) };
    expect((await ask(t, third.access_token, 'ping')).status).toBe(200);

    expect(await error(await refresh(t, first))).toEqual([400, 'invalid_grant']);
    for (const token of [second.access_token, third.access_token]) expect((await ask(t, token, 'ping')).status).toBe(401);
    expect(await error(await refresh(t, third))).toEqual([400, 'invalid_grant']);
  });

  test('60 days without use end it, and the cleanup leaves nothing behind', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const tokens = await connect(t, ana);
    await register(t);
    await t.mutation(internal.oauth.clean, {});
    expect((await ask(t, tokens.access_token, 'ping')).status).toBe(200);
    vi.setSystemTime(NOW + 60 * 86_400_000 + 1000);
    expect(await error(await refresh(t, tokens))).toEqual([400, 'invalid_grant']);
    await t.mutation(internal.oauth.clean, {});
    const left = await t.run(async (ctx) => Promise.all((['oauthRequests', 'oauthCodes', 'mcpTokens', 'mcpConnections', 'oauthClients'] as const).map(async (table) => (await ctx.db.query(table).collect()).length)));
    expect(left, 'only the program that was allowed once').toEqual([0, 0, 0, 0, 1]);
  });

  test('disconnecting, revoking, a suspended account and a new password all work at once', async () => {
    const t = start();
    const [ana, budi] = [await makeUser(t, 'ana'), await makeUser(t, 'budi')];
    const status = async (token: string) => (await ask(t, token, 'ping')).status;
    const one = await connect(t, ana);
    const list = async (who: User) => (await t.query(api.mcpAuth.status, { sessionToken: who.sessionToken }))!.connections;
    const [row] = await list(ana);
    expect(row).toMatchObject({ name: 'Claude', host: 'claude.ai', scopes: ALL.split(' ') });
    await t.mutation(api.mcpAuth.disconnect, { sessionToken: budi.sessionToken, id: row.id as never });
    expect(await status(one.access_token), 'someone else can’t').toBe(200);
    await t.mutation(api.mcpAuth.disconnect, { sessionToken: ana.sessionToken, id: row.id as never });
    expect([await status(one.access_token), (await refresh(t, one)).status, (await list(ana)).length]).toEqual([401, 400, 0]);

    const two = await connect(t, ana);
    expect((await form(t, '/revoke', { token: 'unknown' })).status).toBe(200);
    expect((await form(t, '/revoke', { token: two.refresh_token })).status).toBe(200);
    expect(await status(two.access_token)).toBe(401);

    const three = await connect(t, ana);
    const patch = (fields: object) => t.run((ctx) => ctx.db.patch(ctx.db.normalizeId('users', ana.userId)!, fields));
    await patch({ suspendedAt: 1 });
    expect([await status(three.access_token), (await refresh(t, three)).status]).toEqual([401, 400]);
    await patch({ suspendedAt: undefined, mustConfirmEmail: true, emailVerified: false });
    expect(await status(three.access_token)).toBe(401);
    await patch({ mustConfirmEmail: undefined });
    expect(await status(three.access_token)).toBe(200);

    const { hashNewPassword } = await import('../../convex/auth');
    await patch(await hashNewPassword('made up words 1', 'ana@test.test'));
    expect(await t.mutation(api.authEmail.changePassword, { sessionToken: ana.sessionToken, currentPassword: 'made up words 1', newPassword: 'other words 22' })).toEqual({ ok: true });
    expect([await status(three.access_token), (await list(ana)).length]).toEqual([401, 0]);
  });
});

/** An account with one of everything. */
async function fill(t: T, who: User) {
  const own = { sessionToken: who.sessionToken, spaceId: who.spaceId };
  const file = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
    await ctx.db.insert('userFiles', { ownerId: who.userId, storageId, sizeBytes: 4, fileName: `${who.spaceId}.png`, contentType: 'image/png', createdAt: 1 });
    return storageId;
  });
  const thought = (id: string, extra: object = {}) => t.mutation(api.workspace.upsertThought, { ...own, id, title: `Coffee ${id}`, body: `secret-${who.spaceId} body with https://example.test/page.`, tags: ['idea'], pinned: false, ...extra });
  await thought('th-1', { sourceUrl: 'https://www.tiktok.com/@a/video/1', sourceTitle: 'A clip', sourceAuthor: 'Maker', sourceMeta: 'The caption of the clip', attachments: [{ id: 'a', storageId: file, caption: 'Sketch' }] });
  vi.setSystemTime(Date.now() + 1000);
  await thought('th-2', { pinned: true, tags: ['other'], body: `secret-${who.spaceId} ${'long '.repeat(9000)}`, passage: 'words of someone else' });
  const todo = (id: string, extra: object = {}) => t.mutation(api.workspace.upsertTodo, { ...own, id, title: `Task ${id}`, done: false, priority: 'medium', createdAt: 1, ...extra });
  await todo('t-late', { dueDate: '2026-12-28', priority: 'high' });
  await todo('t-now', { dueDate: '2026-12-30', dueTime: '15:00', note: `secret-${who.spaceId} see https://example.test/note`, linkedNoteId: 'th-1', repeat: 'daily', subtasks: [{ id: 's', title: 'Pack', done: true }] });
  await todo('t-next', { dueDate: '2026-12-31' });
  await todo('t-far', { dueDate: '2027-02-01' });
  await todo('t-any');
  await todo('t-done', { done: true, dueDate: '2026-12-01' });
  await t.mutation(api.workspace.upsertCanvasItem, { ...own, id: 'ci-1', kind: 'link', x: 0, y: 0, width: 200, height: 200, zIndex: 1, tone: 'paper', title: 'Coffee place', content: 'https://example.test/shop', linkUrl: 'https://example.test/shop', metaJson: JSON.stringify({ description: 'Opens at eight' }), updatedAt: 1 });
  await t.mutation(api.workspace.upsertCanvasItem, { ...own, id: 'ci-2', kind: 'sticky', x: 0, y: 0, width: 200, height: 200, zIndex: 1, tone: 'paper', title: 'Only canvas', content: 'x', updatedAt: 1 });
  await t.mutation(api.workspace.createConnection, { ...own, id: 'co-1', fromId: 't-now', fromType: 'todo', toId: 'ci-1', toType: 'canvas_item', label: 'place', createdAt: 1 });
  await t.mutation(api.workspace.createConnection, { ...own, id: 'co-2', fromId: 'th-2', fromType: 'thought', toId: 't-now', toType: 'todo', createdAt: 1 });
  return file;
}

describe('what Claude reads', () => {
  test('every tool gives the right things, in the person’s own day', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const file = await fill(t, ana);
    const { access_token: token } = await connect(t, ana);
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

    const today = await read(t, token, 'get_today');
    expect(today).toMatchObject({ today: '2026-12-30', time_now: '15:00', time_zone: 'Asia/Makassar' });
    expect([ids(today.overdue), ids(today.due_today), ids(today.due_tomorrow), ids(today.recent_thoughts)]).toEqual([['t-late'], ['t-now'], ['t-next'], ['th-2', 'th-1']]);
    expect(today.overdue[0]).toMatchObject({ priority: 'important', space: 'ana', due_date: '2026-12-28' });
    expect(today.recent_thoughts[0].excerpt.length).toBeLessThanOrEqual(200);

    const tasks = async (args: object) => ids((await read(t, token, 'list_tasks', args)).items);
    expect(await tasks({})).toEqual(['t-late', 't-now', 't-next', 't-far', 't-any']);
    expect(await tasks({ due: 'overdue' })).toEqual(['t-late']);
    expect(await tasks({ due: 'today', space_id: ana.spaceId })).toEqual(['t-now']);
    expect(await tasks({ due: 'upcoming' })).toEqual(['t-next', 't-far']);
    expect(await tasks({ due: 'none' })).toEqual(['t-any']);
    expect(await tasks({ status: 'done' })).toEqual(['t-done']);
    expect(await tasks({ status: 'all', important: false })).toEqual(['t-now', 't-next', 't-far', 't-any', 't-done']);
    expect(await tasks({ important: true })).toEqual(['t-late']);
    expect(await tasks({ space_id: 'nowhere' })).toEqual([]);

    const task = await read(t, token, 'get_task', { task_id: 't-now' });
    expect(task.task).toMatchObject({ id: 't-now', due_time: '15:00', repeats: 'daily', subtasks: [{ title: 'Pack', done: true }], space: 'ana' });
    expect(task.linked_thought).toMatchObject({ id: 'th-1', title: 'Coffee th-1' });
    expect(task.connections).toMatchObject([{ type: 'card', id: 'ci-1', title: 'Coffee place', label: 'place' }, { type: 'thought', id: 'th-2' }]);
    expect(task.links).toEqual(expect.arrayContaining([
      { url: 'https://www.tiktok.com/@a/video/1', title: 'A clip', author: 'Maker', description: 'The caption of the clip' },
      { url: 'https://example.test/shop', title: 'Coffee place', description: 'Opens at eight' },
      { url: 'https://example.test/note', from: 'task note' }, { url: 'https://example.test/page', from: 'linked thought' },
    ]));
    expect(task.files).toEqual([{ id: String(file), name: 'space-ana.png', type: 'image/png', bytes: 4, caption: 'Sketch' }]);

    expect(ids((await read(t, token, 'list_thoughts', { tag: '#idea' })).items)).toEqual(['th-1']);
    expect(ids((await read(t, token, 'list_thoughts', { pinned: true })).items)).toEqual(['th-2']);
    const long = await read(t, token, 'get_thought', { thought_id: 'th-2' });
    expect([long.body.length, long.body_was_cut, long.quote]).toEqual([30_000, true, 'words of someone else']);
    expect((await read(t, token, 'get_thought', { thought_id: 'th-1' })).source).toMatchObject({ description: 'The caption of the clip' });

    const board = await read(t, token, 'list_board', { space_id: ana.spaceId });
    expect(board.items).toMatchObject([{ id: 'ci-1', kind: 'link', link: { url: 'https://example.test/shop', description: 'Opens at eight' } }]);
    const found = await read(t, token, 'search', { query: 'Coffee' });
    expect(new Set(ids(found.items))).toEqual(new Set(['th-1', 'th-2', 'ci-1']));

    const { result: picture } = await call(t, token, 'get_file', { file_id: String(file) });
    expect(picture.content[1]).toEqual({ type: 'image', data: 'iVBORw==', mimeType: 'image/png' });
    expect(JSON.stringify(picture)).not.toMatch(/https?:/);
    await t.run(async (ctx) => { const f = await ctx.db.query('userFiles').first(); await ctx.db.patch(f!._id, { sizeBytes: 1024 * 1024 + 1 }); });
    const { result: big } = await call(t, token, 'get_file', { file_id: String(file) });
    expect([big.content.length, big.structuredContent.shown]).toEqual([1, false]);
  });

  test('pages follow each other without a gap or a repeat, and answers stay short', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await t.run(async (ctx) => {
      for (let i = 0; i < 37; i++) await ctx.db.insert('todos', { ownerId: ana.userId, clientId: `t${i}`, spaceId: ana.spaceId, title: `T${i}`, done: i % 9 === 0, priority: i % 4 ? 'medium' : 'high', dueDate: i % 3 ? `2026-12-${10 + (i % 5)}` : undefined, note: 'n'.repeat(4000), createdAt: 1 });
      for (let i = 0; i < 45; i++) await ctx.db.insert('thoughts', { ownerId: ana.userId, clientId: `h${i}`, spaceId: ana.spaceId, title: '', body: 'b'.repeat(i < 5 ? 50_000 : 500), tags: i % 7 ? [] : ['x'], pinned: false, createdAt: 1, updatedAt: 1000 + (i % 6) });
      for (let i = 0; i < 23; i++) await ctx.db.insert('canvasItems', { ownerId: ana.userId, clientId: `c${i}`, spaceId: ana.spaceId, kind: i % 2 ? 'link' : 'sticky', x: 0, y: 0, width: 1, height: 1, zIndex: 1, tone: 'paper', title: '', content: 'c'.repeat(5000), updatedAt: 1 });
    });
    const { access_token: token } = await connect(t, ana);
    const all = async (name: string, args: object) => {
      const got: string[] = [];
      for (let cursor: string | undefined, i = 0; i < 60; i++) {
        vi.setSystemTime(Date.now() + 1000);
        const { result } = await call(t, token, name, { ...args, ...(cursor ? { cursor } : {}) });
        expect(result.content[0].text.length).toBeLessThanOrEqual(20_000);
        expect(JSON.stringify(result.structuredContent).length).toBeLessThanOrEqual(20_000);
        got.push(...result.structuredContent.items.map((r: { id: string }) => r.id));
        cursor = result.structuredContent.next_cursor;
        if (!cursor) return got;
      }
      throw new Error('no end');
    };
    const sorted = (list: string[]) => [...list].sort();
    const want = (n: number, name: string, keep: (i: number) => boolean) => sorted(Array.from({ length: n }, (_, i) => i).filter(keep).map((i) => name + i));
    for (const limit of [1, 4, 10, 50]) {
      expect(sorted(await all('list_tasks', { status: 'all', limit }))).toEqual(want(37, 't', () => true));
      expect(sorted(await all('list_tasks', { important: true, space_id: ana.spaceId, limit }))).toEqual(want(37, 't', (i) => i % 4 === 0 && i % 9 !== 0));
      expect(sorted(await all('list_thoughts', { limit }))).toEqual(want(45, 'h', () => true));
      expect(sorted(await all('list_thoughts', { tag: 'x', limit }))).toEqual(want(45, 'h', (i) => i % 7 === 0));
      expect(sorted(await all('list_board', { space_id: ana.spaceId, limit }))).toEqual(want(23, 'c', (i) => i % 2 === 1));
    }
    expect((await call(t, token, 'list_tasks', { cursor: 'nonsense' })).error.code).toBe(-32602);
  });

  test('nobody reaches anything of someone else, whatever id they guess', async () => {
    const t = start();
    const [ana, budi] = [await makeUser(t, 'ana'), await makeUser(t, 'budi')];
    const file = await fill(t, ana);
    // Budi is a guest in a space of Ana: what is shared in the app isn't open to his Claude.
    await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 }));
    const mine = await connect(t, ana);
    await call(t, mine.access_token, 'add_task_note', { task_id: 't-now', kind: 'plan', body: `secret-${ana.spaceId}` });
    const { access_token: token } = await connect(t, budi);
    const guesses: Record<string, object[]> = {
      list_spaces: [{}], get_today: [{}], list_tasks: [{}, { space_id: ana.spaceId, status: 'all' }], get_task: [{ task_id: 't-now' }], list_thoughts: [{}, { space_id: ana.spaceId }],
      get_thought: [{ thought_id: 'th-1' }], list_board: [{ space_id: ana.spaceId }], search: [{ query: 'Coffee' }, { query: 'secret', space_id: ana.spaceId }],
      get_file: [{ file_id: String(file) }, { file_id: 'th-1' }], add_task_note: [{ task_id: 't-now', kind: 'plan', body: 'x' }],
    };
    expect(Object.keys(guesses).sort()).toEqual(TOOLS.map((x) => x.name).sort());
    for (const [name, all] of Object.entries(guesses)) for (const args of all) {
      const said = JSON.stringify(await call(t, token, name, args));
      expect(said, name).not.toMatch(/secret-space-ana|Coffee (th|place)|Task t-|A clip|space-ana\.png|iVBOR/);
    }
    // A thought of Budi that points to Ana's file, and a link to her task: neither opens anything.
    await t.run(async (ctx) => {
      await ctx.db.insert('thoughts', { ownerId: budi.userId, clientId: 'mine', spaceId: budi.spaceId, body: 'x', attachments: [{ id: 'a', storageId: file }], tags: [], pinned: false, createdAt: 1, updatedAt: 1 });
      await ctx.db.insert('connections', { ownerId: budi.userId, clientId: 'c', spaceId: budi.spaceId, fromId: 'mine', fromType: 'thought', toId: 't-now', toType: 'todo', createdAt: 1 });
    });
    expect(await read(t, token, 'get_thought', { thought_id: 'mine' })).toMatchObject({ files: [], connections: [] });
    expect((await (await ask(t, token, 'prompts/get', { name: 'siapkan_tugas', arguments: { task_id: 't-now' } })).json()).error.code).toBe(-32602);
    expect((await t.query(api.taskNotes.list, { sessionToken: budi.sessionToken, taskId: 't-now' }))!.notes).toEqual([]);
    expect((await t.query(api.workspaceRows.todos, { sessionToken: budi.sessionToken }))!.rows.find((r) => r.id === 't-now')!.claudeNotes).toBeUndefined();
    expect((await t.query(api.workspaceRows.todos, { sessionToken: ana.sessionToken }))!.rows.find((r) => r.id === 't-now')!.claudeNotes).toBe(1);
  });

  test('wrong requests get the right errors', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const { access_token: token } = await connect(t, ana);
    const code = async (res: Response) => (await res.json()).error?.code;
    expect(await code(await ask(t, token, 'resources/list'))).toBe(-32601);
    expect(await code(await send(t, token, '{'))).toBe(-32700);
    expect(await code(await send(t, token, { id: 1, method: 'ping' }))).toBe(-32600);
    expect(await code(await send(t, token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'Mcp-Protocol-Version': '1999-01-01' }))).toBe(-32600);
    for (const [name, args] of [['nope', {}], ['constructor', {}], ['get_task', {}], ['get_task', { task_id: 5 }], ['get_task', { task_id: 'x', __proto__x: 1 }], ['list_tasks', { limit: 51 }], ['list_tasks', { status: 'x' }], ['add_task_note', { task_id: 'x', kind: 'plan', body: 'b'.repeat(20_001) }]] as const) {
      expect((await call(t, token, name, args)).error?.code, name).toBe(-32602);
    }
    expect((await call(t, token, 'get_task', { task_id: 'none' })).result.isError).toBe(true);
    const batch = await (await send(t, token, [{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }])).json();
    expect(batch).toEqual([{ jsonrpc: '2.0', id: 'a', result: {} }]);
    for (const method of ['GET', 'DELETE']) expect((await t.fetch('/mcp', { method })).status).toBe(405);
    const options = await t.fetch('/mcp', { method: 'OPTIONS' });
    for (const header of ['Authorization', 'Content-Type', 'Mcp-Protocol-Version', 'Mcp-Session-Id']) expect(options.headers.get('Access-Control-Allow-Headers')).toContain(header);
    const { result } = await (await ask(t, token, 'prompts/list')).json();
    expect(result.prompts.map((p: { name: string }) => p.name)).toEqual(['siapkan_tugas', 'apa_sekarang']);
  });

  test('120 questions a minute and 30 notes an hour', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const { access_token: token } = await connect(t, ana);
    for (let i = 0; i < 119; i++) await ask(t, token, 'ping');
    expect((await call(t, token, 'list_spaces')).result.isError).toBeUndefined();
    const { result } = await call(t, token, 'list_spaces');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/Try again in \d+ seconds/);
    const note = async (i: number) => (await call(t, token, 'add_task_note', { task_id: i % 2 ? 't-now' : 't-any', kind: 'other', body: `n${i}` })).result.isError;
    for (let i = 0; i < 30; i++) expect(await note(i), `note ${i}`).toBeUndefined();
    expect(await note(30)).toBe(true);
  });
});

describe('notes from Claude', () => {
  test('are only added, can be deleted and taken back, and go with their task', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const before = await t.run((ctx) => ctx.db.query('todos').collect());
    const { access_token: token } = await connect(t, ana);
    const { result } = await call(t, token, 'add_task_note', { task_id: 't-now', kind: 'plan', title: 'Plan', body: '1. **Start**' });
    expect(result.structuredContent).toMatchObject({ task_id: 't-now', url: `${APP}/?task=t-now` });
    await call(t, token, 'add_task_note', { task_id: 't-now', kind: 'draft', body: 'Second' });
    const own = { sessionToken: ana.sessionToken };
    const list = () => t.query(api.taskNotes.list, { ...own, taskId: 't-now' });
    const count = async () => (await t.query(api.workspaceRows.todos, own))!.rows.find((r) => r.id === 't-now')?.claudeNotes;
    let now = (await list())!;
    expect(now.notes).toMatchObject([{ kind: 'draft', body: 'Second' }, { kind: 'plan', title: 'Plan', clientName: 'Claude' }]);
    expect(await count()).toBe(2);
    expect((await t.run((ctx) => ctx.db.query('todos').collect())).map((x) => ({ ...x, claudeNotes: undefined }))).toEqual(before.map((x) => ({ ...x, claudeNotes: undefined })));
    expect((await read(t, token, 'get_task', { task_id: 't-now' })).notes_from_claude).toMatchObject([{ body: 'Second' }, { body: '1. **Start**' }]);
    expect(await t.query(api.taskNotes.recent, own)).toMatchObject([{ taskId: 't-now', kind: 'draft' }, { title: 'Plan' }]);

    const id = now.notes[0].id as never;
    const budi = await makeUser(t, 'budi');
    await expect(t.mutation(api.taskNotes.setDeleted, { sessionToken: budi.sessionToken, id, deleted: true })).rejects.toThrow(/no longer/);
    await t.mutation(api.taskNotes.setDeleted, { ...own, id, deleted: true });
    now = (await list())!;
    expect([now.notes.length, now.deleted.length, await count()]).toEqual([1, 1, 1]);
    expect((await read(t, token, 'get_task', { task_id: 't-now' })).notes_from_claude).toHaveLength(1);
    await t.mutation(api.taskNotes.setDeleted, { ...own, id, deleted: false });
    expect(await count()).toBe(2);
    await t.mutation(api.taskNotes.setDeleted, { ...own, id, deleted: true });

    // Saving the task keeps the count, and the next one of a task that repeats starts without notes.
    const save = (extra: object) => t.mutation(api.workspace.upsertTodo, { ...own, id: 't-now', spaceId: ana.spaceId, title: 'Task t-now', done: false, priority: 'medium', dueDate: '2026-12-30', repeat: 'daily', today: '2026-12-30', createdAt: 1, ...extra });
    await save({ done: true });
    expect(await count()).toBe(1);
    expect((await t.query(api.workspaceRows.todos, own))!.rows.find((r) => r.id === 't-now-r20261231')!.claudeNotes).toBeUndefined();

    await t.mutation(api.workspace.deleteTodo, { ...own, id: 't-now' });
    now = (await list())!;
    expect([now.notes.length, now.deleted.length]).toEqual([0, 1]);
    await save({ restore: true });
    now = (await list())!;
    expect([now.notes.map((n) => n.title), now.deleted.length, await count()], 'the one that was deleted before stays deleted').toEqual([['Plan'], 1, 1]);

    const bytes = async () => (await t.query(api.auth.getAuthStatus, own)).user!.usage.storageBytes;
    expect(await bytes()).toBe(4 + 'Plan1. **Start**'.length + 'Second'.length);
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    await t.mutation(internal.taskNotes.clean, {});
    expect(await t.run(async (ctx) => (await ctx.db.query('taskNotes').collect()).map((n) => n.title))).toEqual(['Plan']);
    expect(await t.run(async (ctx) => (await ctx.db.query('ownedCounts').collect()).find((r) => r.kind === 'taskNoteBytes')!.count)).toBe('Plan1. **Start**'.length);
  });

  test('a connection that may only read is asked for more', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const { access_token: token, scope } = await connect(t, ana, 'beruang.read');
    expect(scope).toBe('beruang.read');
    expect((await read(t, token, 'get_task', { task_id: 't-now' })).task.id).toBe('t-now');
    const res = await ask(t, token, 'tools/call', { name: 'add_task_note', arguments: { task_id: 't-now', kind: 'plan', body: 'x' } });
    expect(res.status).toBe(403);
    expect(res.headers.get('WWW-Authenticate')).toMatch(/^Bearer error="insufficient_scope", scope="beruang\.read beruang\.notes\.write"/);
    expect(await t.run((ctx) => ctx.db.query('taskNotes').collect())).toEqual([]);
  });

  test('a full account takes no more notes', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const { access_token: token } = await connect(t, ana);
    await t.run(async (ctx) => { const f = await ctx.db.query('userFiles').first(); await ctx.db.patch(f!._id, { sizeBytes: 16 * 1024 * 1024 }); });
    const { result } = await call(t, token, 'add_task_note', { task_id: 't-now', kind: 'plan', body: 'x' });
    expect([result.isError, result.content[0].text]).toEqual([true, expect.stringContaining('full')]);
  });

  test('deleting an account takes everything along', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const { access_token: token } = await connect(t, ana);
    await call(t, token, 'add_task_note', { task_id: 't-now', kind: 'plan', body: 'x' });
    await t.run((ctx) => ctx.db.delete(ctx.db.normalizeId('users', ana.userId)!));
    expect((await ask(t, token, 'ping')).status).toBe(401);
    await t.mutation(internal.adminUsers.purgeAccount, { ownerId: ana.userId, step: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    for (const table of ['taskNotes', 'mcpConnections', 'mcpTokens', 'oauthCodes', 'todos', 'ownedCounts'] as const) expect(await t.run(async (ctx) => (await ctx.db.query(table).collect()).length), table).toBe(0);
  });
});
