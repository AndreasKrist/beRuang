import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecapPrompt,
  getIsoWeekKey,
  selectPrivateThoughtsForRecap,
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
