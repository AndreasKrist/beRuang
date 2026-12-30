import { ConvexError, v } from 'convex/values';
import { isZone } from '../src/utils/zones';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { httpAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from './_generated/server';
import { randomHex, requireSessionUser, sha256Hex } from './auth';
import { appUrl, escapeHtml } from './mail';
import { endConnection, livingUser, makeRoom, mayConnect } from './mcpAuth';
import {
  ACCESS_TTL_MS, CODE_TTL_MS, DOCUMENT_TTL_MS, REFRESH_TTL_MS, REQUEST_TTL_MS, UNUSED_CLIENT_TTL_MS,
  challengeOf, isAllowedRedirect, isChallenge, isDocumentId, isLoopback, isThisResource, matchesRedirect, readScopes, resourceMetadata, senderOf, serverMetadata, siteOf,
} from './oauthRules';
import { enforceRateLimit, limitByNetwork } from './rateLimit';
import { isPrivateOrBlockedHost } from './workspace';

/*
 * Letting Claude in with OAuth 2.1 (docs/claude-connector.md). `http.ts` gives the addresses. The person answers in the
 * app, at /connect, so that no password or session ever reaches this side.
 */

const HOUR = 60 * 60_000;
const DOCUMENT_BYTES = 10 * 1024;
const BODY_CHARS = 20_000;

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate',
};
export const preflight = httpAction(async () => new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } }));

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS, ...headers } });

const metadata = (body: (site: string) => object) => httpAction(async (_ctx, request) => json(body(siteOf(request)), 200, { 'Cache-Control': 'public, max-age=300' }));
export const aboutResource = metadata(resourceMetadata);
export const aboutServer = metadata(serverMetadata);

/** The answer to a request that went wrong, in the words of RFC 6749. */
const refuse = (error: string, error_description: string, status = 400) => json({ error, error_description }, status);
const isBusy = (err: unknown): string | null => (err instanceof ConvexError && typeof err.data === 'string' ? err.data : null);

/* Programs */

export const clientById = internalQuery({
  args: { clientId: v.string() },
  handler: (ctx, { clientId }) => ctx.db.query('oauthClients').withIndex('by_clientId', (q) => q.eq('clientId', clientId)).unique(),
});

/** Who asks, when that came through our own domain (`senderOf`). */
const sender = v.optional(v.string());

/** Before this server reads a document from somewhere else. */
export const limitDocuments = internalMutation({
  args: { sender },
  handler: async (ctx, args) => {
    await limitByNetwork(ctx, 'oauth-document', 30, 10 * 60_000, 'Too many attempts.', args.sender);
    await enforceRateLimit(ctx, 'oauth:documents', 300, HOUR, 'Too many attempts.');
  },
});

const clientFields = { clientId: v.string(), name: v.string(), redirectUris: v.array(v.string()) };

export const saveDocument = internalMutation({
  args: clientFields,
  handler: async (ctx, args): Promise<void> => {
    const old = await ctx.db.query('oauthClients').withIndex('by_clientId', (q) => q.eq('clientId', args.clientId)).unique();
    if (old) await ctx.db.patch(old._id, { ...args, createdAt: Date.now() });
    else await ctx.db.insert('oauthClients', { ...args, kind: 'document', createdAt: Date.now() });
  },
});

export const saveRegistered = internalMutation({
  args: { ...clientFields, sender },
  handler: async (ctx, { sender: from, ...args }): Promise<void> => {
    await limitByNetwork(ctx, 'oauth-register', 30, HOUR, 'Too many attempts.', from);
    await enforceRateLimit(ctx, 'oauth:register', 300, HOUR, 'Too many attempts.');
    await ctx.db.insert('oauthClients', { ...args, kind: 'registered', createdAt: Date.now() });
  },
});

/** What someone reads on the page that asks: no control characters or marks that turn text around. */
const cleanName = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '').trim().slice(0, 80) : '');

/** Reads the document a program's id points to. Null when it isn't there, too big, too slow or about something else. */
async function readDocument(clientId: string): Promise<{ clientId: string; name: string; redirectUris: string[] } | null> {
  if (!isDocumentId(clientId) || isPrivateOrBlockedHost(new URL(clientId).hostname)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    // Not following: a redirect could lead anywhere.
    const res = await fetch(clientId, { redirect: 'manual', signal: controller.signal, headers: { Accept: 'application/json' } });
    const reader = res.status === 200 ? res.body?.getReader() : null;
    if (!reader) return null;
    const decoder = new TextDecoder();
    let text = '';
    for (let size = 0; ;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > DOCUMENT_BYTES) { controller.abort(); return null; }
      text += decoder.decode(value, { stream: true });
    }
    const doc = JSON.parse(text + decoder.decode()) as { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown };
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    const redirectUris = doc.redirect_uris.filter((u): u is string => typeof u === 'string' && isAllowedRedirect(u)).slice(0, 20);
    return redirectUris.length ? { clientId, name: cleanName(doc.client_name) || 'Claude', redirectUris } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function findClient(ctx: ActionCtx, clientId: string, from: string | undefined): Promise<Pick<Doc<'oauthClients'>, 'clientId' | 'name' | 'redirectUris'> | null> {
  if (!clientId || clientId.length > 500) return null;
  const kept = await ctx.runQuery(internal.oauth.clientById, { clientId });
  if (kept && (kept.kind === 'registered' || Date.now() - kept.createdAt < DOCUMENT_TTL_MS)) return kept;
  if (!isDocumentId(clientId)) return null;
  await ctx.runMutation(internal.oauth.limitDocuments, { sender: from });
  const read = await readDocument(clientId);
  if (read) await ctx.runMutation(internal.oauth.saveDocument, read);
  return read;
}

/** RFC 7591. Anyone may register: that alone opens nothing, and codes only go to Claude or to the person's own computer. */
export const register = httpAction(async (ctx, request) => {
  const text = await request.text();
  let body: Record<string, unknown> | null = null;
  try { body = text.length <= BODY_CHARS ? JSON.parse(text) : null; } catch { /* answered below */ }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return refuse('invalid_client_metadata', 'Send a JSON object.');
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every((u) => typeof u === 'string' && isAllowedRedirect(u))) {
    return refuse('invalid_redirect_uri', 'Send 1 to 5 redirect_uris of Claude or of localhost.');
  }
  const client = { clientId: `dcr_${randomHex(16)}`, name: cleanName(body.client_name) || 'MCP client', redirectUris: uris as string[] };
  try {
    await ctx.runMutation(internal.oauth.saveRegistered, { ...client, sender: senderOf(request) });
  } catch (err) {
    const busy = isBusy(err);
    if (busy) return refuse('temporarily_unavailable', busy, 429);
    throw err;
  }
  return json({
    client_id: client.clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: client.name, redirect_uris: client.redirectUris,
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  }, 201);
});

/* Asking for permission */

export const saveRequest = internalMutation({
  args: {
    requestHash: v.string(), clientId: v.string(), clientName: v.string(), redirectUri: v.string(), codeChallenge: v.string(),
    scopes: v.array(v.string()), state: v.optional(v.string()), sender,
  },
  handler: async (ctx, { sender: from, ...args }): Promise<void> => {
    await limitByNetwork(ctx, 'oauth-authorize', 60, 10 * 60_000, 'Too many attempts.', from);
    await ctx.db.insert('oauthRequests', { ...args, expiresAt: Date.now() + REQUEST_TTL_MS });
  },
});

/** Shown instead of going anywhere, when it isn't sure where the person came from. */
const problemPage = (text: string, status = 400) => new Response(
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>beRuang</title><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;color:#16161A;background:#FAF7F0"><h1 style="font-size:22px">This connection can’t be made</h1><p style="line-height:1.5">${escapeHtml(text)}</p></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' } },
);

const goTo = (url: string) => new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });

function backTo(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(k, value);
  return url.toString();
}

export const authorize = httpAction(async (ctx, request) => {
  const asked = new URL(request.url).searchParams;
  const redirectUri = asked.get('redirect_uri') ?? '';
  let client: Awaited<ReturnType<typeof findClient>>;
  try {
    client = await findClient(ctx, asked.get('client_id') ?? '', senderOf(request));
  } catch (err) {
    const busy = isBusy(err);
    if (busy) return problemPage(busy, 429);
    throw err;
  }
  // Until both are known to belong together, nothing is sent back: the address could be anyone's.
  if (!client) return problemPage('beRuang doesn’t know the program that sent you here. Remove the connector and add it again.');
  if (!matchesRedirect(redirectUri, client.redirectUris)) return problemPage('The program that sent you here gave a return address that isn’t allowed.');

  const state = asked.get('state') ?? undefined;
  if (state && state.length > 2000) return problemPage('The request is too long.');
  const fail = (error: string, error_description: string) => goTo(backTo(redirectUri, { error, error_description, state }));
  if (asked.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported.');
  const codeChallenge = asked.get('code_challenge');
  if (asked.get('code_challenge_method') !== 'S256' || !isChallenge(codeChallenge)) return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
  const scopes = readScopes(asked.get('scope'));
  if (!scopes) return fail('invalid_scope', 'None of these scopes exists here.');
  if (!isThisResource(asked.get('resource'))) return fail('invalid_target', 'This server only gives access to its own MCP address.');

  const id = randomHex(32);
  try {
    await ctx.runMutation(internal.oauth.saveRequest, { requestHash: await sha256Hex(id), clientId: client.clientId, clientName: client.name, redirectUri, codeChallenge, scopes, state, sender: senderOf(request) });
  } catch (err) {
    const busy = isBusy(err);
    if (busy) return problemPage(busy, 429);
    throw err;
  }
  return goTo(`${appUrl()}/connect?request=${id}`);
});

/* The person's answer, from the page /connect in the app */

const openRequest = async (ctx: QueryCtx, id: string): Promise<Doc<'oauthRequests'> | null> => {
  if (!/^[0-9a-f]{64}$/.test(id)) return null;
  const hash = await sha256Hex(id);
  const row = await ctx.db.query('oauthRequests').withIndex('by_requestHash', (q) => q.eq('requestHash', hash)).unique();
  return row && !row.usedAt && row.expiresAt > Date.now() ? row : null;
};

export const describeRequest = query({
  args: { sessionToken: v.optional(v.string()), request: v.string() },
  handler: async (ctx, { sessionToken, request }) => {
    const session = await requireSessionUser(ctx, sessionToken).catch(() => null);
    const user = session && (await ctx.db.get(session.userDocId));
    if (!user) return null;
    if (!(await mayConnect(ctx, user))) return { status: 'unavailable' as const };
    const row = await openRequest(ctx, request);
    if (!row) return { status: 'gone' as const };
    return { status: 'open' as const, name: row.clientName, host: new URL(row.redirectUri).hostname, own: isLoopback(row.redirectUri), scopes: row.scopes, email: user.email };
  },
});

export const answerRequest = mutation({
  args: { sessionToken: v.string(), request: v.string(), allow: v.boolean(), timeZone: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, request, allow, timeZone }): Promise<{ redirect: string }> => {
    const session = await requireSessionUser(ctx, sessionToken);
    const user = await ctx.db.get(session.userDocId);
    if (!user || !(await mayConnect(ctx, user))) throw new ConvexError('Connecting Claude isn’t available for this account yet.');
    await enforceRateLimit(ctx, `connect:${session.userId}`, 30, HOUR, 'Too many attempts.');
    const row = await openRequest(ctx, request);
    if (!row) throw new ConvexError('This request has expired. Start again in Claude.');
    const now = Date.now();
    await ctx.db.patch(row._id, { usedAt: now });
    if (!allow) return { redirect: backTo(row.redirectUri, { error: 'access_denied', state: row.state }) };

    const code = randomHex(32);
    await ctx.db.insert('oauthCodes', {
      ownerId: session.userId, codeHash: await sha256Hex(code), clientId: row.clientId, clientName: row.clientName, redirectUri: row.redirectUri,
      codeChallenge: row.codeChallenge, scopes: row.scopes, timeZone: timeZone && isZone(timeZone) ? timeZone : undefined, expiresAt: now + CODE_TTL_MS,
    });
    const client = await ctx.db.query('oauthClients').withIndex('by_clientId', (q) => q.eq('clientId', row.clientId)).unique();
    if (client && !client.usedAt) await ctx.db.patch(client._id, { usedAt: now });
    return { redirect: backTo(row.redirectUri, { code, state: row.state }) };
  },
});

/* Tokens */

interface Issued { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }
type Answer = { ok: true; tokens: Issued } | { ok: false; code: string; about: string };
const no = (code: string, about: string): Answer => ({ ok: false, code, about });

/** Only their hashes are stored: the tokens themselves exist in this answer and nowhere else. */
async function issue(ctx: MutationCtx, connection: { _id: Id<'mcpConnections'>; ownerId: string; scopes: string[] }): Promise<Issued> {
  const now = Date.now();
  const [access, refresh] = [`bra_${randomHex(32)}`, `brr_${randomHex(32)}`];
  const same = { ownerId: connection.ownerId, connectionId: connection._id };
  await ctx.db.insert('mcpTokens', { ...same, kind: 'access', tokenHash: await sha256Hex(access), expiresAt: now + ACCESS_TTL_MS });
  await ctx.db.insert('mcpTokens', { ...same, kind: 'refresh', tokenHash: await sha256Hex(refresh), expiresAt: now + REFRESH_TTL_MS });
  await ctx.db.patch(connection._id, { expiresAt: now + REFRESH_TTL_MS });
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: connection.scopes.join(' ') };
}

/** Refusals are answers, not errors: an error would also undo ending the connection of a stolen code. */
export const exchangeCode = internalMutation({
  args: { codeHash: v.string(), clientId: v.string(), redirectUri: v.string(), challenge: v.union(v.string(), v.null()) },
  handler: async (ctx, { codeHash, clientId, redirectUri, challenge }): Promise<Answer> => {
    const row = await ctx.db.query('oauthCodes').withIndex('by_codeHash', (q) => q.eq('codeHash', codeHash)).unique();
    if (!row) {
      const known = await ctx.db.query('oauthClients').withIndex('by_clientId', (q) => q.eq('clientId', clientId)).unique();
      return known ? no('invalid_grant', 'This code doesn’t exist.') : no('invalid_client', 'This client isn’t known.');
    }
    if (row.clientId !== clientId) return no('invalid_grant', 'This code belongs to another client.');
    if (row.usedAt) {
      if (row.connectionId) await endConnection(ctx, row.connectionId);
      return no('invalid_grant', 'This code was used before.');
    }
    if (row.expiresAt <= Date.now()) return no('invalid_grant', 'This code has expired.');
    if (row.redirectUri !== redirectUri) return no('invalid_grant', 'The redirect_uri is a different one.');
    if (!challenge || row.codeChallenge !== challenge) return no('invalid_grant', 'The code_verifier doesn’t fit.');
    const user = await livingUser(ctx, row.ownerId);
    if (!user) return no('invalid_grant', 'This account can’t be used.');
    const now = Date.now();
    if (!user.claudeSince) await ctx.db.patch(user._id, { claudeSince: now });
    await makeRoom(ctx, row.ownerId);
    const connection = {
      ownerId: row.ownerId, clientId, clientName: row.clientName, host: new URL(row.redirectUri).hostname, scopes: row.scopes, timeZone: row.timeZone,
      createdAt: now, expiresAt: now + REFRESH_TTL_MS,
    };
    const connectionId = await ctx.db.insert('mcpConnections', connection);
    await ctx.db.patch(row._id, { usedAt: now, connectionId });
    return { ok: true, tokens: await issue(ctx, { _id: connectionId, ...connection }) };
  },
});

export const exchangeRefresh = internalMutation({
  args: { tokenHash: v.string(), clientId: v.string(), scopes: v.array(v.string()) },
  handler: async (ctx, { tokenHash, clientId, scopes }): Promise<Answer> => {
    const token = await ctx.db.query('mcpTokens').withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash)).unique();
    if (!token || token.kind !== 'refresh') return no('invalid_grant', 'This refresh token doesn’t exist.');
    const connection = await ctx.db.get(token.connectionId);
    if (!connection || connection.revokedAt || token.expiresAt <= Date.now()) return no('invalid_grant', 'This refresh token has ended.');
    if (connection.clientId !== clientId) return no('invalid_grant', 'This refresh token belongs to another client.');
    if (token.usedAt) {
      // Someone has a copy. Which of the two is the real one can't be known, so both are out.
      await endConnection(ctx, connection._id);
      return no('invalid_grant', 'This refresh token was used before. The connection has ended.');
    }
    if (!(await livingUser(ctx, token.ownerId))) return no('invalid_grant', 'This account can’t be used.');
    if (scopes.some((s) => s !== 'offline_access' && !connection.scopes.includes(s))) return no('invalid_scope', 'More than was allowed.');
    await ctx.db.patch(token._id, { usedAt: Date.now() });
    return { ok: true, tokens: await issue(ctx, connection) };
  },
});

async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('Content-Type') ?? '')) return null;
  const text = await request.text();
  return text.length <= BODY_CHARS ? new URLSearchParams(text) : null;
}

export const token = httpAction(async (ctx, request) => {
  const form = await readForm(request);
  if (!form) return refuse('invalid_request', 'Send application/x-www-form-urlencoded.');
  const get = (name: string) => form.get(name) ?? '';
  const clientId = get('client_id');
  const grant = get('grant_type');
  if (grant !== 'authorization_code' && grant !== 'refresh_token') return grant ? refuse('unsupported_grant_type', 'Use authorization_code or refresh_token.') : refuse('invalid_request', 'grant_type is missing.');
  if (!clientId) return refuse('invalid_request', 'client_id is missing.');
  if (!isThisResource(form.get('resource'))) return refuse('invalid_target', 'Tokens are only for the MCP address of this server.');
  let answer: Answer;
  if (grant === 'authorization_code') {
    if (!get('code') || !get('code_verifier') || !get('redirect_uri')) return refuse('invalid_request', 'code, code_verifier and redirect_uri are required.');
    answer = await ctx.runMutation(internal.oauth.exchangeCode, { codeHash: await sha256Hex(get('code')), clientId, redirectUri: get('redirect_uri'), challenge: await challengeOf(get('code_verifier')) });
  } else {
    if (!get('refresh_token')) return refuse('invalid_request', 'refresh_token is missing.');
    answer = await ctx.runMutation(internal.oauth.exchangeRefresh, { tokenHash: await sha256Hex(get('refresh_token')), clientId, scopes: get('scope').split(/\s+/).filter(Boolean) });
  }
  return answer.ok ? json(answer.tokens, 200, { Pragma: 'no-cache' }) : refuse(answer.code, answer.about, answer.code === 'invalid_client' ? 401 : 400);
});

export const endByToken = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }): Promise<void> => {
    const row = await ctx.db.query('mcpTokens').withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash)).unique();
    if (row) await endConnection(ctx, row.connectionId);
  },
});

/** RFC 7009. The answer is the same whether the token existed or not. */
export const revoke = httpAction(async (ctx, request) => {
  const form = await readForm(request);
  const value = form?.get('token');
  if (!value) return refuse('invalid_request', 'token is missing.');
  await ctx.runMutation(internal.oauth.endByToken, { tokenHash: await sha256Hex(value) });
  return new Response(null, { status: 200, headers: CORS });
});

/** Every day: what ended, and programs nobody ever allowed. */
export const clean = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const MOST = 400;
    const old = [
      ...(await ctx.db.query('oauthRequests').withIndex('by_expiresAt', (q) => q.lt('expiresAt', now)).take(MOST)),
      ...(await ctx.db.query('oauthCodes').withIndex('by_expiresAt', (q) => q.lt('expiresAt', now)).take(MOST)),
      ...(await ctx.db.query('mcpTokens').withIndex('by_expiresAt', (q) => q.lt('expiresAt', now)).take(MOST)),
      ...(await ctx.db.query('mcpConnections').withIndex('by_expiresAt', (q) => q.lt('expiresAt', now)).take(MOST)),
      ...(await ctx.db.query('oauthClients').withIndex('by_kind_usedAt', (q) => q.eq('kind', 'registered').eq('usedAt', undefined).lt('createdAt', now - UNUSED_CLIENT_TTL_MS)).take(MOST)),
    ];
    for (const row of old) await ctx.db.delete(row._id);
    if (old.length >= MOST) await ctx.scheduler.runAfter(10_000, internal.oauth.clean, {});
  },
});
