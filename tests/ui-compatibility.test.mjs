import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { watchMedia } from '../src/utils/media.ts';
import { copyText } from '../src/utils/clipboard.ts';

const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
const [light, dark] = css.split(':root').slice(1).map(block =>
  Object.fromEntries([...block.matchAll(/--color-([\w-]+): (#[\da-f]{6});/gi)].map(([, name, hex]) => [name, hex]))
);

function luminance(hex) {
  return hex.slice(1).match(/../g).reduce((sum, channel, i) => {
    const n = parseInt(channel, 16) / 255;
    const linear = n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}

for (const [name, colors] of [['light', light], ['dark', { ...light, ...dark }]]) {
  test(name + ' workspace has readable text on paper, panels, accented cards and buttons', () => {
    const check = (text, background, least = 4.5) => {
      const a = luminance(colors[text]);
      const b = luminance(colors[background]);
      const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      assert.ok(ratio >= least, text + ' on ' + background + ' has contrast ' + ratio.toFixed(2));
    };
    for (const bg of ['surface', 'paper', 'panel', 'panel-hover']) {
      for (const fg of ['ink', 'ink-muted', 'ink-subtle', 'danger']) check(fg, bg);
    }
    for (const bg of ['surface', 'paper', 'panel']) check('line-strong', bg, 3);
    for (const tone of ['cobalt', 'marigold', 'mint', 'vermilion', 'orchid']) {
      for (const fg of ['ink', 'ink-muted', tone + '-ink']) check(fg, tone + '-soft');
    }
    for (const bg of ['marigold', 'mint', 'vermilion']) check('on-bright', bg);
    for (const bg of ['cobalt', 'cobalt-hover']) check('ink-inverse', bg);
  });
}

test('the bear and logo keep their own colors instead of flipping with the theme', () => {
  const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  assert.equal(dark['on-bright'], undefined);
  assert.match(read('styles/app.css'), /\.bear-avatar \{[^}]*color: var\(--color-on-bright\)/);
  const logoBear = read('components/BrandMark.tsx').split('{/* Doorway')[1].split('{!compact')[0];
  assert.doesNotMatch(logoBear, /var\(--color-(ink|paper)\)/);
});

test('media changes subscribe and unsubscribe in older WebKit', () => {
  const listeners = new Set();
  const media = { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) };
  let changes = 0;
  const stop = watchMedia(media, () => changes++);
  listeners.forEach(fn => fn());
  assert.equal(changes, 1);
  stop();
  assert.equal(listeners.size, 0);
});

test('clipboard success waits for the browser and blocked copies report a failure', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const messages = [];
  const attempt = () => copyText('sample', 'Copied', message => messages.push(message));
  const nav = {};
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: nav });
  try {
    await attempt();
    nav.clipboard = { writeText: async () => { throw new Error('Blocked'); } };
    await attempt();
    assert.equal(messages.length, 2);
    assert.ok(messages.every(m => m.includes('unavailable')));
    let complete;
    nav.clipboard.writeText = () => new Promise(resolve => { complete = resolve; });
    const result = attempt();
    assert.equal(messages.length, 2);
    complete();
    await result;
    assert.equal(messages[2], 'Copied');
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else delete globalThis.navigator;
  }
});
