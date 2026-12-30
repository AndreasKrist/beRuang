import { afterEach, beforeEach, expect, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { type T, type User } from './helpers';

/* Connecting Claude, and an account for it to look at, by the same requests Claude sends. For every test about it. */

export const SITE = 'https://site.test';
export const APP = 'http://localhost:5173';
export const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
export const DOCUMENT = 'https://claude.ai/oauth/claude-code-client-metadata';
export const VERIFIER = 'v'.repeat(50);
/** What a new connection gets, and what one from before `beruang.write` has. */
export const ALL = 'beruang.read beruang.notes.write beruang.write';
export const BEFORE = 'beruang.read beruang.notes.write';
/** Wednesday 30 December 2026, two in the afternoon in Jakarta. */
export const NOW = Date.parse('2026-12-30T07:00:00Z');

export let visited: string[] = [];
export let documents: Record<string, () => Response> = {};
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

export const challenge = async (verifier = VERIFIER) => {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
export const form = (t: T, path: string, fields: Record<string, string>) =>
  t.fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() });
export const register = (t: T, body: unknown = { client_name: 'Claude', redirect_uris: [CLAUDE] }) =>
  t.fetch('/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export const authorize = async (t: T, fields: Record<string, string>) => t.fetch(`/authorize?${new URLSearchParams({
  response_type: 'code', redirect_uri: CLAUDE, code_challenge: await challenge(), code_challenge_method: 'S256', state: 'st&te=1', scope: `${ALL} offline_access`, resource: `${SITE}/mcp`, ...fields,
})}`);
export const open = (t: T, who: User) => t.run(async (ctx) => { await ctx.db.patch(ctx.db.normalizeId('users', who.userId)!, { claudeConnector: true }); });

/** Everything up to the code, as someone who presses Allow. */
export async function getCode(t: T, who: User, fields: Record<string, string> = {}) {
  const clientId = fields.client_id ?? (await (await register(t)).json()).client_id as string;
  const sent = await authorize(t, { ...fields, client_id: clientId });
  expect(sent.status).toBe(302);
  const request = new URL(sent.headers.get('Location')!).searchParams.get('request')!;
  const { redirect } = await t.mutation(api.oauth.answerRequest, { sessionToken: who.sessionToken, request, allow: true, timeZone: 'Asia/Makassar' });
  return { clientId, redirect: new URL(redirect), code: new URL(redirect).searchParams.get('code')! };
}
export const trade = (t: T, got: { clientId: string; code: string }, extra: Record<string, string> = {}) =>
  form(t, '/token', { grant_type: 'authorization_code', client_id: got.clientId, code: got.code, redirect_uri: CLAUDE, code_verifier: VERIFIER, ...extra });
export interface Tokens { access_token: string; refresh_token: string; expires_in: number; scope: string; clientId: string }
export async function connect(t: T, who: User, scope = ALL): Promise<Tokens> {
  await open(t, who);
  const got = await getCode(t, who, { scope });
  const res = await trade(t, got);
  expect(res.status).toBe(200);
  return { ...(await res.json()), clientId: got.clientId };
}
export const refresh = (t: T, tokens: Tokens, token = tokens.refresh_token) => form(t, '/token', { grant_type: 'refresh_token', client_id: tokens.clientId, refresh_token: token });

export const send = (t: T, token: string | null, body: unknown, headers: Record<string, string> = {}) =>
  t.fetch('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
export const ask = (t: T, token: string | null, method: string, params?: unknown) => send(t, token, { jsonrpc: '2.0', id: 1, method, params });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const call = async (t: T, token: string, name: string, args: object = {}): Promise<any> => {
  const res = await ask(t, token, 'tools/call', { name, arguments: args });
  expect(res.status).toBe(200);
  return res.json();
};
export const read = async (t: T, token: string, name: string, args: object = {}) => {
  const { result } = await call(t, token, name, args);
  expect(result.isError, JSON.stringify(result)).toBeUndefined();
  expect(result.content[0].text.length).toBeGreaterThan(0);
  return result.structuredContent;
};

export const SIGN_IN = `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource", scope="${ALL}"`;

/** An account with one of everything. */
export async function fill(t: T, who: User) {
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
