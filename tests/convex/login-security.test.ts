import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { networkOf } from '../../convex/rateLimit';
import { makeUser, start, type T } from './helpers';

const PASSWORD = 'quiet-river-stone';
const from = (t: T, ip: string) => t.withRequestMetadata({ ip, userAgent: 'test' });
const signUp = (t: Pick<T, 'mutation'>, email: string, password = PASSWORD) =>
  t.mutation(api.auth.registerWithEmail, { name: 'Ana', email, password });
const signIn = (t: Pick<T, 'mutation'>, email: string, password = PASSWORD) =>
  t.mutation(api.auth.loginWithEmail, { email, password });

beforeEach(() => { vi.stubEnv('RESEND_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('one connection can’t try passwords on many accounts, and others are not affected', async () => {
  const t = start();
  await signUp(t, 'ana@example.com');
  const bad = from(t, '203.0.113.7');
  for (let i = 0; i < 60; i++) expect(await signIn(bad, `nobody${i}@example.com`, 'x')).toHaveProperty('error');
  await expect(signIn(bad, 'ana@example.com')).rejects.toThrow('Too many sign-in attempts');
  expect(await signIn(from(t, '198.51.100.4'), 'ana@example.com')).toHaveProperty('sessionToken');
}, 60_000);

test('looking up who has an account by signing up is limited', async () => {
  const t = start();
  await signUp(t, 'ana@example.com');
  const bad = from(t, '203.0.113.7');
  let refused = 0;
  for (let i = 0; i < 20; i++) {
    await signUp(bad, i % 2 ? 'ana@example.com' : `new${i}@example.com`).catch(() => { refused++; });
  }
  expect(refused).toBeGreaterThanOrEqual(5);
  expect(await signUp(from(t, '198.51.100.4'), 'budi@example.com')).toHaveProperty('sessionToken');
}, 60_000);

test('the address itself is never stored', async () => {
  const t = start();
  await signIn(from(t, '203.0.113.7'), 'nobody@example.com', 'x');
  const keys = await t.run(async (ctx) => (await ctx.db.query('rateLimits').collect()).map((r) => r.key));
  expect(keys.some((k) => k.startsWith('net:login:'))).toBe(true);
  expect(keys.join()).not.toContain('203.0.113.7');
});

test('an IPv6 block counts as one connection', () => {
  expect(networkOf('2001:db8:1:2::1')).toBe(networkOf('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd'));
  expect(networkOf('2001:db8:1:3::1')).not.toBe(networkOf('2001:db8:1:2::1'));
  expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(networkOf(null)).toBeNull();
});

test('passwords that are easy to guess are refused', async () => {
  const t = start();
  for (const p of ['password123', 'Bismillah123', '11111111', 'ana.maria', 'ana.maria@example.com']) {
    await expect(signUp(t, 'ana.maria@example.com', p)).rejects.toThrow('too easy to guess');
  }
});

test('an older password still works and is stored more strongly after signing in', async () => {
  const t = start();
  const salt = 'ab'.repeat(16);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(PASSWORD), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(`beruang:${salt}`), iterations: 100_000, hash: 'SHA-256' }, key, 256);
  const passwordHash = `pbkdf2:${Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const id = await t.run((ctx) => ctx.db.insert('users', { email: 'old@example.com', name: 'Old', salt, passwordHash, createdAt: 1 }));
  expect(await signIn(t, 'old@example.com', 'wrong-password')).toHaveProperty('error');
  expect(await signIn(t, 'old@example.com')).toHaveProperty('sessionToken');
  expect((await t.run((ctx) => ctx.db.get(id)))!.passwordHash).toMatch(/^pbkdf2-600000:/);
  expect(await signIn(t, 'old@example.com')).toHaveProperty('sessionToken');
});

test('link previews are only fetched for signed-in people', async () => {
  const visit = vi.fn(async () => new Response('<title>Hi</title>', { headers: { 'content-type': 'text/html' } }));
  vi.stubGlobal('fetch', visit);
  const t = start();
  expect((await t.action(api.workspace.fetchLinkTitle, { url: 'https://example.com' })).title).toBeNull();
  expect(visit).not.toHaveBeenCalled();
  const ana = await makeUser(t, 'ana');
  expect((await t.action(api.workspace.fetchLinkTitle, { url: 'https://example.com', sessionToken: ana.sessionToken })).title).toBe('Hi');
});

test('only someone with a confirmed email can become an admin, and it is logged', async () => {
  const t = start();
  const boss = await makeUser(t, 'boss');
  const ana = await makeUser(t, 'ana');
  const patch = (name: string, value: object) => t.run(async (ctx) => {
    const u = (await ctx.db.query('users').collect()).find((x) => x.name === name)!;
    await ctx.db.patch(u._id, value);
    return u._id;
  });
  await patch('boss', { role: 'admin' });
  const targetUserId = await patch('ana', {});
  const promote = () => t.mutation(api.admin.updateUserAccess, { sessionToken: boss.sessionToken, targetUserId, role: 'admin' });
  await expect(t.mutation(api.admin.updateUserAccess, { sessionToken: ana.sessionToken, targetUserId, role: 'admin' })).rejects.toThrow('FORBIDDEN');
  await expect(promote()).rejects.toThrow('confirm their email');
  await patch('ana', { emailVerified: true });
  await promote();
  expect(await t.run(async (ctx) => (await ctx.db.query('adminAuditLogs').collect()).map((l) => l.action))).toEqual(['user.role']);
});
