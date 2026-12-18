import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectWikiTrigger,
  extractInlineTags,
  extractWikiLinkTitles,
  replaceWikiTrigger,
  resolveThoughtBacklinks,
  stripWikiBrackets,
} from '../src/utils/wikiLinks.ts';
import { normalizeUrlForMatch, thoughtHeadline } from '../src/utils/thoughtsMigration.ts';
import { searchWorkspace } from '../src/utils/workspaceText.ts';

test('[[ wiki-link trigger detects active query and inserts cleanly', () => {
  const trigger = detectWikiTrigger('Reading about [[portfo', 22);
  assert.deepEqual(trigger, { start: 14, end: 22, query: 'portfo' });

  assert.equal(detectWikiTrigger('Done [[Portfolio]] now', 22), null);
  assert.equal(detectWikiTrigger('Line 1 [[foo\nbar', 16), null);

  const replaced = replaceWikiTrigger('Reading about [[portfo ideas', trigger, 'Portfolio design');
  assert.equal(replaced.nextText, 'Reading about [[Portfolio design]] ideas');
  assert.equal(replaced.nextCaret, 14 + '[[Portfolio design]]'.length);
});

test('inline tags, wiki-link extraction, and bracket stripping work consistently', () => {
  const line = 'Good tools disappear when you use them. Like [[Dieter Rams]] #design #UI_Kit (#minimal) #ff5626';
  assert.deepEqual(extractWikiLinkTitles(line), ['Dieter Rams']);
  assert.deepEqual(extractInlineTags(line), ['design', 'ui_kit', 'minimal']);
  assert.equal(
    stripWikiBrackets('Like [[Dieter Rams]] and [[Alan Kay]]'),
    'Like Dieter Rams and Alan Kay'
  );
  assert.equal(
    thoughtHeadline({ title: '', body: 'Like [[Dieter Rams]]', passage: undefined, sourceTitle: undefined }),
    'Like Dieter Rams'
  );
});

test('normalizeUrlForMatch matches youtu.be, youtube.com/watch, shorts, X/Twitter, and Instagram reels', () => {
  const ytWatch = normalizeUrlForMatch('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc123');
  const ytShortLink = normalizeUrlForMatch('https://youtu.be/dQw4w9WgXcQ?t=42');
  const ytMobile = normalizeUrlForMatch('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share');
  const ytShorts = normalizeUrlForMatch('https://www.youtube.com/shorts/dQw4w9WgXcQ');
  assert.equal(ytWatch, 'youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(ytShortLink, ytWatch);
  assert.equal(ytMobile, ytWatch);
  assert.equal(ytShorts, ytWatch);

  assert.equal(
    normalizeUrlForMatch('https://twitter.com/jack/status/20?s=20&t=xyz'),
    normalizeUrlForMatch('https://x.com/jack/status/20')
  );
  assert.equal(
    normalizeUrlForMatch('https://www.instagram.com/reels/ABC123/?igsh=xyz'),
    normalizeUrlForMatch('https://instagram.com/reel/ABC123/')
  );
});

test('searchWorkspace preserves cardKind for palette icon rendering', () => {
  const results = searchWorkspace(
    {
      spaces: [{ id: 's1', name: 'My space', accent: 'cobalt', motif: 'arch', createdAt: 1 }],
      thoughts: [],
      notes: [],
      todos: [],
      canvasItems: [
        {
          id: 'sw1',
          spaceId: 's1',
          kind: 'swatch',
          x: 0,
          y: 0,
          width: 300,
          height: 180,
          zIndex: 1,
          tone: 'paper',
          title: 'Warm palette',
          content: '',
          swatches: ['#2653F5'],
          updatedAt: 5,
        },
      ],
      drawings: [],
      commonplace: [],
      connections: [],
    },
    'palette'
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].cardKind, 'swatch');
});

test('both sides of a thought connection resolve cleanly even after renaming', () => {
  const thoughts = [
    { id: 'th-a', spaceId: 's1', title: 'Renamed Thought A', body: 'Body A', tags: [], pinned: false, createdAt: 1, updatedAt: 1 },
    { id: 'th-b', spaceId: 's1', title: 'Thought B', body: 'Body B', tags: [], pinned: false, createdAt: 2, updatedAt: 2 },
  ];
  const connections = [
    { id: 'c1', spaceId: 's1', fromId: 'th-a', fromType: 'thought', toId: 'th-b', toType: 'thought', label: 'inspires', createdAt: 3 },
  ];

  const fromA = resolveThoughtBacklinks('th-a', connections, thoughts);
  const fromB = resolveThoughtBacklinks('th-b', connections, thoughts);
  assert.equal(fromA.length, 1);
  assert.equal(fromA[0].otherId, 'th-b');
  assert.equal(fromA[0].label, 'Thought B');
  assert.equal(fromB.length, 1);
  assert.equal(fromB[0].otherId, 'th-a');
  assert.equal(fromB[0].label, 'Renamed Thought A');
});
