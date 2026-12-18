import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSocialEmbed, safeExternalThumbUrl } from '../src/utils/linkPreview.ts';

test('parseSocialEmbed handles YouTube watch, shorts, and youtu.be with instant thumbnails', () => {
  const watch = parseSocialEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(watch?.platform, 'youtube');
  assert.equal(watch?.instantThumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(watch?.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(watch?.aspect, 'landscape');

  const short = parseSocialEmbed('https://youtube.com/shorts/AbCdEf12345?feature=share');
  assert.equal(short?.platform, 'youtube');
  assert.equal(short?.label, 'YouTube Short');
  assert.equal(short?.aspect, 'portrait');
  assert.equal(short?.instantThumbnailUrl, 'https://i.ytimg.com/vi/AbCdEf12345/hqdefault.jpg');

  const shortLink = parseSocialEmbed('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(shortLink?.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
});

test('parseSocialEmbed builds official Instagram reel/post embed URLs and TikTok embed URLs', () => {
  const reel = parseSocialEmbed('https://www.instagram.com/reel/C8xYz123AbC/?igsh=123');
  assert.equal(reel?.platform, 'instagram');
  assert.equal(reel?.embedUrl, 'https://www.instagram.com/reel/C8xYz123AbC/embed/');
  assert.equal(reel?.aspect, 'portrait');

  const post = parseSocialEmbed('https://instagram.com/p/C8xYz123AbC/');
  assert.equal(post?.platform, 'instagram');
  assert.equal(post?.embedUrl, 'https://www.instagram.com/p/C8xYz123AbC/embed/');
  assert.equal(post?.aspect, 'square');

  const tt = parseSocialEmbed('https://www.tiktok.com/@design/video/7351234567890123456');
  assert.equal(tt?.platform, 'tiktok');
  assert.equal(tt?.embedUrl, 'https://www.tiktok.com/embed/v2/7351234567890123456');
});

test('safeExternalThumbUrl allows only public https URLs', () => {
  assert.equal(safeExternalThumbUrl('https://i.ytimg.com/vi/abc/hqdefault.jpg'), 'https://i.ytimg.com/vi/abc/hqdefault.jpg');
  assert.equal(safeExternalThumbUrl('http://example.com/a.jpg'), null);
  assert.equal(safeExternalThumbUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalThumbUrl('https://localhost/a.jpg'), null);
  assert.equal(safeExternalThumbUrl('https://127.0.0.1/a.jpg'), null);
});
