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
  const moved = ask('https://www.getberuang.com/privacy?x=1');
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), 'https://getberuang.com/privacy?x=1');
  for (const url of ['https://getberuang.com/', 'https://app.getberuang.com/', 'https://beruang-d4h.pages.dev/']) assert.equal(ask(url), pass);
  assert.equal(fs.readFileSync(new URL('../public/_redirects', import.meta.url), 'utf8').trim(), '/* /index.html 200');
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
