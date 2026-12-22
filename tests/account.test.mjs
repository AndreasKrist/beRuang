import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onRequest } from '../functions/_middleware.js';
import { clearAccountKeys, needsCleaning, signOutRound, stopAfter } from '../src/utils/deviceData.ts';
import { parseEmailLink } from '../src/utils/emailLinks.ts';
import { cookieText } from '../src/utils/sharedCookie.ts';

test('www moves to the main address for good, everything else is left alone', async () => {
  const pass = new Response('page');
  const ask = (url) => onRequest({ request: new Request(url), next: () => pass });
  const moved = await ask('https://www.getberuang.com/privacy?x=1');
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), 'https://getberuang.com/privacy?x=1');
  for (const url of ['https://getberuang.com/', 'https://app.getberuang.com/', 'https://beruang-d4h.pages.dev/']) assert.equal(await ask(url), pass);
  assert.equal(fs.readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8').trim(), '/* /index.html 200');
});

test('a build file that is missing is a 404 that is never stored', async () => {
  const ask = (path, type) => onRequest({
    request: new Request(`https://design.getberuang.com${path}`),
    next: async () => new Response('x', { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' } }),
  });
  const missing = await ask('/assets/main-old.js', 'text/html; charset=utf-8');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  const there = await ask('/assets/main-new.js', 'application/javascript');
  assert.equal(there.status, 200);
  assert.match(there.headers.get('cache-control'), /immutable/);
  assert.equal((await ask('/some/page', 'text/html')).status, 200);
  const routes = JSON.parse(fs.readFileSync(new URL('../public/_routes.json', import.meta.url), 'utf8'));
  assert.ok(!routes.exclude.some((path) => path.startsWith('/assets')), 'the check has to run for build files');
});

test('language and session cookies reach every subdomain, and only there', () => {
  assert.equal(cookieText('beruang_lang', 'id', 60, 'app.getberuang.com', true), 'beruang_lang=id; Domain=.getberuang.com; Path=/; Max-Age=60; SameSite=Lax; Secure');
  assert.equal(cookieText('beruang_lang', 'id', 60, 'localhost', false), 'beruang_lang=id; Path=/; Max-Age=60; SameSite=Lax');
});

test('signing out visits every subdomain once and ends where it began', () => {
  let url = new URL(signOutRound('design.getberuang.com'));
  const seen = [];
  for (let i = 0; i < 10; i++) {
    seen.push(url.hostname);
    const next = stopAfter(url);
    assert.ok(next);
    url = new URL(next);
    if (url.pathname === '/') break;
  }
  assert.deepEqual(seen, ['app.getberuang.com', 'admin.getberuang.com', 'getberuang.com']);
  assert.equal(url.href, 'https://design.getberuang.com/');
  assert.equal(signOutRound('localhost'), null);
  // A made-up list can't send anyone elsewhere.
  assert.equal(stopAfter({ hostname: 'app.getberuang.com', hash: '#app,evil.example' }), null);
  assert.equal(stopAfter({ hostname: 'app.getberuang.com', hash: '#design,app' }), null);
});

test('sign-out clears the account from storage and keeps settings of the device', () => {
  const store = new Map([
    ['beruang_cached_snapshot_v1', 'x'], ['beruang_session_token_v1', 'x'], ['beruang:space-tokens:u:s', 'x'], ['beruang:offline-thoughts-v1', 'x'],
    ['beruang:lang', 'id'], ['beruang:theme', 'dark'], ['someone-else', 'x'],
  ]);
  clearAccountKeys({
    get length() { return store.size; }, key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
  });
  assert.deepEqual([...store.keys()], ['beruang:lang', 'beruang:theme', 'someone-else']);
  assert.equal(needsCleaning('200', '100'), true);
  assert.equal(needsCleaning('200', null), true);
  assert.equal(needsCleaning('200', '200'), false);
  assert.equal(needsCleaning('', null), false);
});

test('links from emails are read exactly, nothing else is', () => {
  const token = 'a1'.repeat(32);
  assert.deepEqual(parseEmailLink(`#reset-password=${token}`), { kind: 'reset', token });
  assert.deepEqual(parseEmailLink(`#verify-email=${token}`), { kind: 'verify', token });
  assert.equal(parseEmailLink(`#reset-password=${token}0`), null);
  assert.equal(parseEmailLink('#pricing'), null);
});

test('the name field exists only while creating an account', () => {
  const src = fs.readFileSync(new URL('../src/components/VaultLockScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /\{signup && \(\s*<label className="vault-field">\s*<span>\{tr\('auth\.name'\)\}/);
});
