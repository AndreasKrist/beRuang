import test from 'node:test';
import assert from 'node:assert/strict';
import { detectWikiTrigger, replaceWikiTrigger, resolveThoughtBacklinks } from '../src/utils/wikiLinks.ts';

test('[[ wiki-link trigger detects active query and inserts cleanly', () => {
  const trigger = detectWikiTrigger('Reading about [[portfo', 22);
  assert.deepEqual(trigger, { start: 14, end: 22, query: 'portfo' });

  assert.equal(detectWikiTrigger('Done [[Portfolio]] now', 22), null);
  assert.equal(detectWikiTrigger('Line 1 [[foo\nbar', 16), null);

  const replaced = replaceWikiTrigger('Reading about [[portfo ideas', trigger, 'Portfolio design');
  assert.equal(replaced.nextText, 'Reading about [[Portfolio design]] ideas');
  assert.equal(replaced.nextCaret, 14 + '[[Portfolio design]]'.length);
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
