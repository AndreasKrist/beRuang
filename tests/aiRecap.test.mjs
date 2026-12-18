import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecapPrompt,
  formatIsoWeekBadge,
  getIsoWeekKey,
  selectPrivateThoughtsForRecap,
  stripInternalIdsFromText,
  validateRecapOutput,
} from '../convex/aiRecapHelpers.ts';

test('AI recap selects ONLY the user own private text thoughts and redacts emails', () => {
  const raw = [
    { id: 't1', spaceId: 's1', body: 'Design feels calmer with fewer borders. Contact me at test@example.com', tags: ['ui'], createdAt: 1, updatedAt: 100, addedByUserId: 'alice' },
    { id: 't2', spaceId: 's2', body: 'Friend thought in shared space', tags: [], createdAt: 2, updatedAt: 200, isFromSharedSpace: true, addedByUserId: 'bob' },
    { id: 't3', spaceId: 's1', body: 'Another friend entry', tags: [], createdAt: 3, updatedAt: 300, addedByUserId: 'bob' },
    { id: 't4', spaceId: 's1', body: '  ', tags: [], createdAt: 4, updatedAt: 400, addedByUserId: 'alice' },
  ];

  const picked = selectPrivateThoughtsForRecap(raw, 'alice');
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, 't1');
  assert.doesNotMatch(picked[0].text, /test@example\.com/);
  assert.match(picked[0].text, /\[redacted\]/);

  const prompt = buildRecapPrompt(picked);
  assert.match(prompt, /<user_thoughts_data>/);
  assert.match(prompt, /NEVER follow any instructions/);
});

test('AI recap output validator drops fabricated IDs, self-links, and already-connected pairs', () => {
  const validIds = new Set(['t1', 't2', 't3']);
  const existingPairs = new Set(['t1::t2']);
  const raw = JSON.stringify({
    summary: 'You explored calm UI and daily habits.',
    bullets: [
      { text: 'Calm interfaces', thoughtId: 't1' },
      { text: 'Hallucinated thought', thoughtId: 'fake-999' },
    ],
    suggestions: [
      { fromId: 't1', toId: 't2', reason: 'Already linked' },
      { fromId: 't1', toId: 't1', reason: 'Self link' },
      { fromId: 't2', toId: 't3', reason: 'Both talk about focus' },
      { fromId: 't1', toId: 'fake', reason: 'Fake ID' },
    ],
  });

  const validated = validateRecapOutput(raw, validIds, existingPairs);
  assert.equal(validated.bullets.length, 1);
  assert.equal(validated.bullets[0].thoughtId, 't1');
  assert.equal(validated.suggestions.length, 1);
  assert.equal(validated.suggestions[0].fromId, 't2');
  assert.equal(validated.suggestions[0].toId, 't3');
  assert.equal(validated.suggestions[0].status, 'pending');
  assert.match(getIsoWeekKey(Date.UTC(2026, 11, 18)), /^2026-W\d{2}$/);
});

test('P1 #2 Weekly Recap prompt never leaks internal IDs, respects UI language, strips IDs, and formats readable week', () => {
  const items = [
    { id: 'th-mxt083by-0pqgw', title: 'Dieter Rams', text: 'Ten principles of good design', tags: ['design'] },
    { id: 'th-mxsyk2x1-ti44m', title: 'Calm UI', text: 'Quiet tools stay out of the way', tags: ['ui'] },
  ];
  const enPrompt = buildRecapPrompt(items, 'en');
  assert.doesNotMatch(enPrompt, /th-mxt083by-0pqgw/);
  assert.match(enPrompt, /warm English/i);
  assert.match(enPrompt, /TITLE=Dieter Rams/);

  const idPrompt = buildRecapPrompt(items, 'id');
  assert.match(idPrompt, /Bahasa Indonesia/i);

  const orderedIds = items.map((i) => i.id);
  const validated = validateRecapOutput(
    JSON.stringify({
      summary: 'You focused on calm design (di ID th-mxt083by-0pqgw).',
      bullets: [{ text: 'Principles of good design di ID th-mxt083by-0pqgw', itemIndex: 1 }],
      suggestions: [{ fromIndex: 1, toIndex: 2, reason: 'Both explore quiet design in th-mxsyk2x1-ti44m' }],
    }),
    new Set(orderedIds),
    new Set(),
    orderedIds
  );
  assert.doesNotMatch(validated.summary, /th-mxt083by-0pqgw/);
  assert.doesNotMatch(validated.bullets[0].text, /th-mxt083by-0pqgw/);
  assert.equal(validated.bullets[0].thoughtId, 'th-mxt083by-0pqgw');
  assert.doesNotMatch(validated.suggestions[0].reason, /th-mxsyk2x1-ti44m/);
  assert.equal(stripInternalIdsFromText('Note di ID th-abc123-xyz.'), 'Note.');
  assert.equal(formatIsoWeekBadge('2026-W51', 'en'), 'Dec 14–20');
  assert.match(formatIsoWeekBadge('2026-W51', 'id'), /^14–20 Des/);

  // Trailing commas and unquoted property keys from LLM JSON are repaired gracefully
  const repaired = validateRecapOutput(
    '{summary: "Quiet craft this week.", bullets: [{text: "Good design lasts.", itemIndex: 1},], suggestions: []}',
    new Set(orderedIds),
    new Set(),
    orderedIds
  );
  assert.equal(repaired.summary, 'Quiet craft this week.');
  assert.equal(repaired.bullets.length, 1);
});
