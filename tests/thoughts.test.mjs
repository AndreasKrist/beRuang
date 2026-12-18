import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeLegacyToThoughts,
  normalizeSearchTokens,
  normalizeUrlForMatch,
  thoughtHasSource,
  thoughtHeadline,
  thoughtMatchesQuery,
} from '../src/utils/thoughtsMigration.ts';
import { parseBackup } from '../src/utils/workspaceText.ts';

test('legacy notes and quotes migrate cleanly into Thoughts preserving IDs, dates, passages, and links', () => {
  const notes = [
    {
      id: 'note-1',
      spaceId: 's1',
      title: 'Portfolio ideas',
      body: '[ ] Fix hero spacing\n[x] Pick typeface',
      tags: ['design'],
      pinned: true,
      updatedAt: 1000,
    },
  ];
  const commonplace = [
    {
      id: 'cp-quote-1',
      spaceId: 's1',
      kind: 'quote',
      content: 'Less, but better.',
      reflection: 'Applies to our nav bar too.',
      sourceTitle: 'Ten Principles',
      sourceAuthor: 'Dieter Rams',
      sourceUrl: 'https://example.com/rams',
      tags: ['design'],
      tone: 'marigold',
      linkedNoteId: 'note-1',
      createdAt: 2000,
    },
    {
      id: 'cp-thought-1',
      spaceId: 's1',
      kind: 'thought',
      content: 'Warm paper beats pure white at night.',
      sourceTitle: '',
      tags: ['ui'],
      tone: 'paper',
      createdAt: 3000,
    },
  ];

  const res = mergeLegacyToThoughts(notes, commonplace, [], []);
  assert.equal(res.stats.notesIn, 1);
  assert.equal(res.stats.quotesIn, 2);
  assert.equal(res.stats.thoughtsOut, 3);

  const migratedNote = res.thoughts.find((t) => t.id === 'note-1');
  assert.equal(migratedNote.title, 'Portfolio ideas');
  assert.equal(migratedNote.pinned, true);
  assert.equal(thoughtHasSource(migratedNote), false);

  const migratedQuote = res.thoughts.find((t) => t.id === 'cp-quote-1');
  assert.equal(migratedQuote.passage, 'Less, but better.');
  assert.equal(migratedQuote.body, 'Applies to our nav bar too.');
  assert.equal(migratedQuote.sourceAuthor, 'Dieter Rams');
  assert.equal(thoughtHasSource(migratedQuote), true);

  const migratedPersonal = res.thoughts.find((t) => t.id === 'cp-thought-1');
  assert.equal(migratedPersonal.body, 'Warm paper beats pure white at night.');
  assert.equal(migratedPersonal.passage, undefined);

  assert.equal(res.newConnections.length, 1);
  assert.equal(res.newConnections[0].fromId, 'cp-quote-1');
  assert.equal(res.newConnections[0].toId, 'note-1');

  // Running migration twice is idempotent
  const second = mergeLegacyToThoughts(notes, commonplace, res.thoughts, res.newConnections);
  assert.equal(second.stats.notesIn, 0);
  assert.equal(second.stats.quotesIn, 0);
  assert.equal(second.stats.thoughtsOut, 3);
});

test('searching #groceries and groceries both find tagged thoughts and headlines fall back cleanly', () => {
  assert.deepEqual(normalizeSearchTokens('#groceries milk'), ['groceries', 'milk']);
  const th = {
    id: 'th-1',
    spaceId: 's1',
    title: '',
    body: 'Buy oat milk and eggs',
    tags: ['groceries'],
    pinned: false,
    createdAt: 1,
    updatedAt: 1,
  };
  assert.equal(thoughtHeadline(th), 'Buy oat milk and eggs');
  assert.equal(thoughtMatchesQuery(th, '#groceries'), true);
  assert.equal(thoughtMatchesQuery(th, 'groceries'), true);
  assert.equal(thoughtMatchesQuery(th, '#groceries eggs'), true);
  assert.equal(thoughtMatchesQuery(th, 'coffee'), false);
});

test('old JSON backups without thoughts restore cleanly with synthesized thoughts', () => {
  const legacyJson = JSON.stringify({
    spaces: [{ id: 's1', name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: 1 }],
    notes: [{ id: 'note-a', spaceId: 's1', title: 'Old Note', body: 'Hello', tags: [], pinned: false, updatedAt: 10 }],
    commonplace: [{ id: 'cp-a', spaceId: 's1', kind: 'quote', content: 'Stay curious', sourceTitle: 'Book', tags: [], tone: 'paper', createdAt: 20 }],
  });
  const parsed = parseBackup(legacyJson);
  assert.equal(parsed.thoughts.length, 2);
  assert.equal(parsed.thoughts.some((t) => t.id === 'note-a'), true);
  assert.equal(parsed.thoughts.some((t) => t.id === 'cp-a' && t.passage === 'Stay curious'), true);
});

test('URL normalization matches duplicate Instagram/YouTube links even with tracking params', () => {
  assert.equal(
    normalizeUrlForMatch('https://www.instagram.com/reel/ABC123/?igsh=xyz123'),
    normalizeUrlForMatch('https://instagram.com/reel/ABC123')
  );
  assert.equal(
    normalizeUrlForMatch('https://youtu.be/dQw4w9WgXcQ?si=abc'),
    normalizeUrlForMatch('https://youtu.be/dQw4w9WgXcQ')
  );
});
