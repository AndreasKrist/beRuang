import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectMultiplicity,
  detectQuizRequest,
  extractFallbackTopicFromMessage,
  extractQuotedTitles,
  formatClarifyingQuestion,
  formatNotFoundMessage,
  isExplicitWildcardRequest,
  matchesTopic,
  resolveCandidates,
  resolveChecklistCandidates,
  resolveSpaceMatch,
  scoreItem,
  stripWikiLinks,
} from '../convex/bearMatching.ts';
import { parseBearText, plainBearText } from '../src/utils/bearText.ts';
import { placeSizeBadge } from '../src/design/ui/badgeLayout.ts';
import { formatPlanDisplayName } from '../src/utils/planLimits.ts';
import {
  applyResilientHttpResult,
  createResilientSnapshot,
  resolveResilientDisplay,
} from '../src/utils/resilientQueryState.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const sampleNotes = [
  { id: 'n1', spaceId: 'work', spaceName: 'Work', title: '[[Dieter Rams]]', body: 'Ten principles for good design.', tags: ['design'], timestamp: 1000 },
  { id: 'n2', spaceId: 'work', spaceName: 'Work', title: 'Jack first tweet', body: 'just setting up my twttr', tags: ['social'], timestamp: 2000 },
  { id: 'n3', spaceId: 'ideas', spaceName: 'Ideas', title: 'Braun Radio Notes', body: 'Inspired by Dieter Rams simplicity.', tags: ['industrial'], timestamp: 1500 },
  { id: 'n4', spaceId: 'travel', spaceName: 'Travel', title: 'Weekend Packing List', body: '[ ] Passport\n[ ] Charger\n[ ] Toothbrush', tags: ['trip'], timestamp: 1200 },
];

test('Item matching: singular request targets one exact note and excludes unrelated notes (EN & ID)', () => {
  assert.equal(detectMultiplicity('Move my Dieter Rams note to Ideas'), 'one');
  assert.equal(detectMultiplicity('Pindahkan catatan Dieter Rams milikku ke Ideas'), 'one');
  assert.equal(detectMultiplicity('Tag my Dieter Rams notes #design'), 'many');
  assert.equal(detectMultiplicity('Beri tag #desain pada semua catatan Dieter Rams'), 'many');

  // Unrelated note scores 0
  assert.equal(scoreItem(sampleNotes[1], 'Dieter Rams').score, 0);

  // Singular targets only the exact title match, never Jack first tweet
  const singular = resolveCandidates(sampleNotes, 'Dieter Rams', { mode: 'one' });
  assert.equal(singular.status, 'ok');
  assert.equal(singular.items.length, 1);
  assert.equal(singular.items[0].id, 'n1');

  // Plural targets genuine matches only, never Jack first tweet
  const plural = resolveCandidates(sampleNotes, 'Dieter Rams', { mode: 'many' });
  assert.equal(plural.status, 'ok');
  assert.deepEqual(plural.items.map((i) => i.id), ['n1', 'n3']);
  assert.ok(!plural.items.some((i) => i.id === 'n2'));
});

test('Item matching: ambiguous close scores ask one short question in EN and ID; none says so plainly', () => {
  const closeNotes = [
    { id: 'a', spaceId: 'work', spaceName: 'Work', title: '[[Dieter Rams]] Principles', body: 'Less, but better', timestamp: 2000 },
    { id: 'b', spaceId: 'ideas', spaceName: 'Ideas', title: 'Dieter Rams Quotes', body: 'Good design is thorough', timestamp: 1000 },
    { id: 'c', spaceId: 'work', spaceName: 'Work', title: 'Jack first tweet', body: 'Unrelated post', timestamp: 3000 },
  ];
  const res = resolveCandidates(closeNotes, 'Dieter Rams', { mode: 'one' });
  assert.equal(res.status, 'ambiguous');
  assert.equal(res.candidates.length, 2);
  assert.ok(!res.candidates.some((c) => c.item.id === 'c'));

  const qEn = formatClarifyingQuestion('note', res.candidates.map((c) => ({ label: c.item.title, space: c.item.spaceName })), 'en');
  assert.match(qEn, /Which note did you mean/i);
  assert.match(qEn, /Dieter Rams Principles/);
  assert.match(qEn, /Dieter Rams Quotes/);
  assert.ok(!qEn.includes('[['), 'clarifying question must not show raw wiki brackets');

  const qId = formatClarifyingQuestion('note', res.candidates.map((c) => ({ label: c.item.title, space: c.item.spaceName })), 'id');
  assert.match(qId, /Catatan mana yang kamu maksud/i);
  assert.ok(!qId.includes('[['));

  const none = resolveCandidates(closeNotes, 'Quantum Mechanics', { mode: 'one' });
  assert.equal(none.status, 'none');
  assert.match(formatNotFoundMessage('note', 'Quantum Mechanics', 'en'), /Quantum Mechanics/);
  assert.match(formatNotFoundMessage('note', 'Quantum Mechanics', 'id'), /Quantum Mechanics/);
});

test('Loose fuzzy matching across checklists and spaces in EN and ID + wildcard guard', () => {
  // Loose wording "packing checklist" matches "Weekend Packing List"
  const packEn = resolveCandidates(sampleNotes, 'packing checklist', { mode: 'one' });
  assert.equal(packEn.status, 'ok');
  assert.equal(packEn.items[0].id, 'n4');

  // Indonesian loose wording + typo tolerance
  const packId = resolveCandidates(sampleNotes, 'daftar paking', { mode: 'one' });
  assert.equal(packId.status, 'ok');
  assert.equal(packId.items[0].id, 'n4');

  // Wildcard guard prevents "*" from sweeping unrelated notes on specific requests
  assert.equal(isExplicitWildcardRequest('Move my Dieter Rams note to Ideas'), false);
  assert.equal(isExplicitWildcardRequest('Tag all my notes #work'), true);
  assert.match(extractFallbackTopicFromMessage('Move my Dieter Rams note') ?? '', /Dieter Rams/i);

  // Space resolution: generic "board"/"papan" resolves to current space, partial title matches
  const spaces = [
    { clientId: 'sp-1', name: 'Studio Work' },
    { clientId: 'sp-2', name: 'Personal Ideas' },
  ];
  const boardEn = resolveSpaceMatch(spaces, 'board', 'sp-1');
  assert.equal(boardEn.status, 'ok');
  assert.equal(boardEn.space.clientId, 'sp-1');

  const boardId = resolveSpaceMatch(spaces, 'papan', 'sp-2');
  assert.equal(boardId.status, 'ok');
  assert.equal(boardId.space.clientId, 'sp-2');

  const partialSpace = resolveSpaceMatch(spaces, 'ideas', 'sp-1');
  assert.equal(partialSpace.status, 'ok');
  assert.equal(partialSpace.space.clientId, 'sp-2');
});

test('Quiz routing detects EN and ID quiz requests and matches topics by text and tags', () => {
  assert.deepEqual(detectQuizRequest('quiz me on Dieter Rams'), { isQuiz: true, topic: 'Dieter Rams' });
  assert.deepEqual(detectQuizRequest('Test me on my design notes'), { isQuiz: true, topic: 'design' });
  assert.deepEqual(detectQuizRequest('kuis aku tentang Dieter Rams'), { isQuiz: true, topic: 'Dieter Rams' });
  assert.deepEqual(detectQuizRequest('tanya aku soal desain'), { isQuiz: true, topic: 'desain' });
  assert.deepEqual(detectQuizRequest('kuis aku tentang ruang ini'), { isQuiz: true, topic: undefined });
  assert.equal(detectQuizRequest('Move my Dieter Rams note').isQuiz, false);

  // matchesTopic checks BOTH text and tags
  assert.equal(matchesTopic(['Good principles', 'Less is more'], ['dieterrams', 'design'], 'design'), true);
  assert.equal(matchesTopic(['Jack first tweet', 'setting up twttr'], ['social'], 'Dieter Rams'), false);
});

test('Bear link rendering strips raw [[...]] brackets and resolves known workspace notes', () => {
  const notes = [
    { id: 'th-1', spaceId: 'sp-work', title: 'Dieter Rams', body: 'Ten principles' },
    { id: 'th-2', spaceId: 'sp-ideas', title: 'Braun Design', body: 'Radios' },
  ];
  assert.equal(stripWikiLinks('Move [[Dieter Rams]] to Ideas'), 'Move Dieter Rams to Ideas');
  assert.equal(plainBearText('See [[Dieter Rams]] and [[Unknown Note]]'), 'See Dieter Rams and Unknown Note');

  const parts = parseBearText('Check [[Dieter Rams]] and [[Missing Note]] now', notes);
  assert.equal(parts.length, 5);
  assert.deepEqual(parts[1], { type: 'link', title: 'Dieter Rams', target: { id: 'th-1', spaceId: 'sp-work' } });
  assert.deepEqual(parts[3], { type: 'link', title: 'Missing Note', target: undefined });
});

test('Generic "I couldn\'t prepare that" error is replaced with specific reasons in EN and ID', () => {
  const batchSrc = fs.readFileSync(path.join(repoRoot, 'src/components/BearBatch.tsx'), 'utf8');
  assert.ok(!/couldn[’']t prepare that/i.test(batchSrc), 'Generic "I couldn\'t prepare that" must be removed');
  assert.ok(batchSrc.includes('no_access:'), 'Must have specific no_access error');
  assert.ok(batchSrc.includes('same_space:'), 'Must have specific same_space error');
  assert.ok(batchSrc.includes('ai_error:'), 'Must have specific ai_error error');
  assert.ok(batchSrc.includes('limit:'), 'Must have specific limit error');
  assert.ok(batchSrc.includes('missing:'), 'Must have specific missing error');
  assert.ok(batchSrc.includes('which:'), 'Must have specific ambiguous error');
});

test('Exact title wins over looser author/body matches (even when headline-only or quoted)', () => {
  const pool = [
    {
      id: 'quote-1',
      spaceId: 'work',
      spaceName: 'Work',
      title: 'Ten principles still hold up.',
      body: 'Good design is as little design as possible.',
      sourceAuthor: 'Dieter Rams',
      timestamp: 5000,
    },
    {
      id: 'exact-title',
      spaceId: 'work',
      spaceName: 'Work',
      title: 'Dieter Rams',
      body: 'Notes on Braun and functionalism.',
      timestamp: 1000,
    },
  ];
  const quoted = extractQuotedTitles('tag the note "Dieter Rams" #rams');
  assert.deepEqual(quoted, ['Dieter Rams']);
  assert.equal(detectMultiplicity('tag the note "Dieter Rams" #rams', 'many'), 'one');

  const res = resolveCandidates(pool, 'Dieter Rams', {
    mode: 'one',
    quotedTitles: quoted,
    preferExactTitle: true,
  });
  assert.equal(res.status, 'ok');
  assert.deepEqual(res.items.map((i) => i.id), ['exact-title']);

  // Also wins when the note's title lives on the first line of body (title unset)
  const headlinePool = [
    pool[0],
    {
      id: 'headline-note',
      spaceId: 'work',
      spaceName: 'Work',
      title: undefined,
      body: 'Dieter Rams\nNotes on Braun and functionalism.',
      timestamp: 1000,
    },
  ];
  const resHeadline = resolveCandidates(headlinePool, 'Dieter Rams', {
    mode: 'one',
    quotedTitles: quoted,
    preferExactTitle: true,
  });
  assert.equal(resHeadline.status, 'ok');
  assert.deepEqual(resHeadline.items.map((i) => i.id), ['headline-note']);
});

test('Loose checklist matching finds likely checklist by title/items/tags, asks when ambiguous, refuses unrelated', () => {
  const travelOne = [
    {
      id: 'cl-travel-1',
      spaceId: 'work',
      spaceName: 'Work',
      title: 'Passport · Charger',
      body: '[ ] Passport\n[ ] Charger',
      tags: ['travel'],
      timestamp: 1000,
    },
  ];

  // "packing checklist" loosely matches "Passport · Charger" (#travel)
  const matched = resolveChecklistCandidates(travelOne, 'packing checklist', { preferredSpaceId: 'work' });
  assert.equal(matched.status, 'ok');
  assert.deepEqual(matched.items.map((i) => i.id), ['cl-travel-1']);

  // Unrelated checklist description does NOT falsely match
  const unrelated = resolveChecklistCandidates(travelOne, 'physics homework checklist', { preferredSpaceId: 'work' });
  assert.equal(unrelated.status, 'none');

  // Multiple plausible checklists ask a clarifying question listing both
  const travelTwo = [
    ...travelOne,
    {
      id: 'cl-travel-2',
      spaceId: 'work',
      spaceName: 'Work',
      title: 'Clothes · Adapter',
      body: '[ ] Jacket\n[ ] Adapter',
      tags: ['travel'],
      timestamp: 2000,
    },
  ];
  const ambig = resolveChecklistCandidates(travelTwo, 'packing checklist', { preferredSpaceId: 'work' });
  assert.equal(ambig.status, 'ambiguous');
  assert.equal(ambig.candidates.length, 2);
  const questionEn = formatClarifyingQuestion(
    'checklist',
    ambig.candidates.map((c) => ({ label: c.item.title, space: c.item.spaceName })),
    'en'
  );
  assert.match(questionEn, /Which checklist did you mean/i);
  assert.match(questionEn, /Passport · Charger/);
  assert.match(questionEn, /Clothes · Adapter/);
});

test('Resilient query snapshot never flashes stale cached numbers during refetch or reconnect', () => {
  const key = '{"sessionToken":"tok"}';
  let snap = createResilientSnapshot(key);

  // Live starts at 40, drops to 39, then 38
  snap = resolveResilientDisplay(snap, key, { remaining: 40 });
  assert.equal(snap.value?.remaining, 40);
  snap = resolveResilientDisplay(snap, key, { remaining: 39 });
  assert.equal(snap.value?.remaining, 39);
  snap = resolveResilientDisplay(snap, key, { remaining: 38 });
  assert.equal(snap.value?.remaining, 38);

  // While live is momentarily undefined (saving/reconnect), keep 38 instead of jumping back to 40
  snap = resolveResilientDisplay(snap, key, undefined);
  assert.equal(snap.value?.remaining, 38);

  // An out-of-order stale HTTP response (seq 1 when latestHttpSeq is 2) is dropped
  const seq1 = snap.latestHttpSeq + 1;
  const seq2 = seq1 + 1;
  snap = { ...snap, latestHttpSeq: seq2 };
  snap = applyResilientHttpResult(snap, key, seq1, undefined, { remaining: 40 });
  assert.equal(snap.value?.remaining, 38);

  // The latest HTTP response (seq 2) updates cleanly to 37
  snap = applyResilientHttpResult(snap, key, seq2, undefined, { remaining: 37 });
  assert.equal(snap.value?.remaining, 37);

  // When live is authoritative, an HTTP result is ignored
  snap = resolveResilientDisplay(snap, key, { remaining: 36 });
  snap = applyResilientHttpResult(snap, key, seq2, { remaining: 36 }, { remaining: 40 });
  assert.equal(snap.value?.remaining, 36);
});

test('Plan display name matches sidebar localization in EN and ID', () => {
  assert.equal(formatPlanDisplayName({ slug: 'free', name: 'Free' }, 'en'), 'Free');
  assert.equal(formatPlanDisplayName({ slug: 'free', name: 'Free' }, 'id'), 'Gratis');
  assert.equal(formatPlanDisplayName({ name: 'Free' }, 'id'), 'Gratis');
  assert.equal(formatPlanDisplayName({ slug: 'silver', name: 'Gokil' }, 'id'), 'Gokil');
  assert.equal(formatPlanDisplayName({ slug: 'silver', name: 'Gokil' }, 'en'), 'Gokil');
});

test('Design Editor size badge avoids colliding with the bottom toolbar', () => {
  const viewport = { width: 1000, height: 800 };
  const toolbar = { x: 250, y: 734, width: 500, height: 48 };
  // Frame extending near the bottom toolbar: default y = 735 + 8 = 743 would hide behind toolbar (y=734..782)
  const framePts = [
    { x: 300, y: 120 },
    { x: 700, y: 120 },
    { x: 700, y: 735 },
    { x: 300, y: 735 },
  ];
  const pos = placeSizeBadge(framePts, 80, viewport, toolbar);
  // Badge bottom (pos.y + 18) must be strictly above the toolbar top (734)
  assert.ok(pos.y + 18 <= toolbar.y, `Expected badge above toolbar (${toolbar.y}), got y=${pos.y}`);
  assert.ok(pos.y >= 8, 'Badge must remain inside viewport');

  // Frame well above toolbar keeps normal placement right below frame
  const highPts = [
    { x: 300, y: 100 },
    { x: 700, y: 100 },
    { x: 700, y: 400 },
    { x: 300, y: 400 },
  ];
  const normal = placeSizeBadge(highPts, 80, viewport, toolbar);
  assert.equal(normal.y, 408);
});

test('Design Editor mobile layout & dark mode CSS rules are present and safe', () => {
  const css = fs.readFileSync(path.join(repoRoot, 'src/styles/design.css'), 'utf8');
  assert.ok(css.includes('.de-mobile-bar'), 'Mobile top bar must exist');
  assert.ok(css.includes('[data-mobile-open]'), 'Mobile bottom sheets for Layers & Properties must exist');
  assert.ok(css.includes(':root[data-theme="dark"] .de-toolbar'), 'Dark mode toolbar shadow override must exist');
  assert.ok(!css.includes('100vw'), 'Never use 100vw (causes horizontal scroll)');
});

test('A1: Design quota tooltip only shows limit warning at or over limit and updates reactively on create/delete', () => {
  const viewSrc = fs.readFileSync(path.join(repoRoot, 'src/design/DesignView.tsx'), 'utf8');
  assert.ok(!viewSrc.includes('title={quotaLimitMessage ?? quotaLabel}'), 'Tooltip must not show limit warning when below limit');
  assert.ok(viewSrc.includes("say('designQuotaTooltip'"), 'Below-limit tooltip should use usage copy');
  assert.ok(viewSrc.includes('onDesignsChanged?.(1)'), 'Creating/duplicating a design should notify count increment');
  assert.ok(viewSrc.includes('onDesignsChanged?.(-1)'), 'Deleting a design should notify count decrement');
});

test('A3: Backup & restore copy accurately describes merge behavior and shows spaces, items, and designs counts', () => {
  const trSrc = fs.readFileSync(path.join(repoRoot, 'src/i18n/translations.ts'), 'utf8');
  assert.ok(!trSrc.includes('Replace this workspace?'), 'Restore warning must not say workspace will be replaced');
  assert.ok(!trSrc.includes('Ganti seluruh ruang kerjamu?'), 'ID restore warning must not say workspace will be replaced');
  assert.match(trSrc, /'settings\.backupSummary':.*\{spaces\}.*\{items\}.*\{designs\}/);
  assert.match(trSrc, /'settings\.restoreSummary':.*\{spaces\}.*\{items\}.*\{designs\}/);
});
