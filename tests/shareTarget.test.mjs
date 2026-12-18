import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySourceUrl, extractSharedPayload } from '../src/utils/shareTarget.ts';
import { resolvePathname } from '../src/utils/routes.ts';

test('share target classifies Instagram, X, YouTube, TikTok, and normal websites from the URL alone', () => {
  assert.equal(classifySourceUrl('https://www.instagram.com/reel/C9xYz123/?igsh=abc'), 'Instagram Reel');
  assert.equal(classifySourceUrl('https://instagram.com/p/C9xYz123/'), 'Instagram post');
  assert.equal(classifySourceUrl('https://x.com/someone/status/123456'), 'X post');
  assert.equal(classifySourceUrl('https://twitter.com/someone/status/123456'), 'X post');
  assert.equal(classifySourceUrl('https://youtu.be/dQw4w9WgXcQ?si=xyz'), 'YouTube video');
  assert.equal(classifySourceUrl('https://www.youtube.com/shorts/abc123'), 'YouTube Short');
  assert.equal(classifySourceUrl('https://www.tiktok.com/@user/video/123'), 'TikTok');
  assert.equal(classifySourceUrl('https://www.paulgraham.com/read.html'), 'paulgraham.com');
});

test('extractSharedPayload finds URLs sent inside Android text parameter', () => {
  const fromAndroid = extractSharedPayload({
    title: '',
    text: 'Watch this reel https://www.instagram.com/reel/ABC123/?igsh=123',
    url: '',
  });
  assert.ok(fromAndroid);
  assert.equal(fromAndroid.url, 'https://www.instagram.com/reel/ABC123/?igsh=123');
  assert.equal(fromAndroid.sourceLabel, 'Instagram Reel');
  assert.equal(fromAndroid.extraText, 'Watch this reel');

  const fromChrome = extractSharedPayload({
    title: 'How to Think',
    text: '',
    url: 'https://example.org/think',
  });
  assert.ok(fromChrome);
  assert.equal(fromChrome.url, 'https://example.org/think');
  assert.equal(fromChrome.title, 'How to Think');
  assert.equal(fromChrome.sourceLabel, 'example.org');

  assert.equal(extractSharedPayload({}), null);
});

test('/share route resolves cleanly without 404', () => {
  assert.equal(resolvePathname('/share'), 'share');
  assert.equal(resolvePathname('/share/'), 'share');
});
