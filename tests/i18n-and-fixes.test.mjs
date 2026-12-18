import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { searchWorkspace } from '../src/utils/workspaceText.ts';
import { dueLabel } from '../src/utils/dueDates.ts';
import { cleanConvexArgs } from '../src/utils/convexHttpFallback.ts';

const root = path.resolve(import.meta.dirname, '..');

function extractLocaleKeys(source, locale) {
  const startMarker = `  ${locale}: {`;
  const startIdx = source.indexOf(startMarker);
  assert.ok(startIdx >= 0, `Missing locale block ${locale}`);
  const after = source.slice(startIdx + startMarker.length);
  const endMatch = after.match(/\r?\n  \},?\r?\n/);
  assert.ok(endMatch, `Missing closing brace for ${locale}`);
  const block = after.slice(0, endMatch.index);
  const entries = new Map();
  const re = /^\s*'([^']+)':\s*'((?:\\'|[^'])*)',?\s*$/gm;
  let m;
  while ((m = re.exec(block)) !== null) {
    entries.set(m[1], m[2]);
  }
  return entries;
}

test('P2 i18n check: en and id translation dictionaries have identical keys and translated values', () => {
  const src = fs.readFileSync(path.join(root, 'src/i18n/translations.ts'), 'utf8');
  const en = extractLocaleKeys(src, 'en');
  const id = extractLocaleKeys(src, 'id');

  assert.ok(en.size > 150, `Expected >150 translation keys, found ${en.size}`);

  const missingInId = [...en.keys()].filter((k) => !id.has(k));
  const extraInId = [...id.keys()].filter((k) => !en.has(k));
  assert.deepEqual(missingInId, [], `Missing keys in Indonesian: ${missingInId.join(', ')}`);
  assert.deepEqual(extraInId, [], `Extra keys in Indonesian: ${extraInId.join(', ')}`);

  for (const [k, v] of id.entries()) {
    assert.ok(v.trim().length > 0, `Empty Indonesian value for key: ${k}`);
  }

  // Spot-check critical P2 Indonesian translations are not left in English
  const mustTranslate = [
    'tasks.title',
    'tasks.placeholder',
    'tasks.today',
    'tasks.tomorrow',
    'tasks.done',
    'board.title',
    'board.library',
    'board.colors',
    'board.photos',
    'board.searchPlaceholder',
    'board.allProjects',
    'board.detailsTitle',
    'board.seeOnCanvas',
    'find.placeholder',
    'find.recent',
    'find.nothingFound',
    'sidebar.planFree',
    'sidebar.storage',
    'bear.accNone',
    'bear.accGlasses',
    'bear.accScarf',
    'switch.on',
    'switch.off',
    'thoughts.selectPrompt',
  ];
  for (const key of mustTranslate) {
    assert.notEqual(
      id.get(key),
      en.get(key),
      `Key "${key}" in Indonesian is still identical to English ("${en.get(key)}")`
    );
  }
});

test('P2 i18n regression guard: core views do not hardcode English P2 strings', () => {
  const checks = [
    ['src/components/TodosView.tsx', ['>Tasks<', 'What needs doing?', '>Tomorrow<', '>Next week<', '>Important<']],
    ['src/components/MoodboardView.tsx', ['>Board<', '>Library<', '>All projects<', '>See on canvas<', 'Search the board']],
    ['src/components/FindDialog.tsx', ['Find anything', 'Nothing found. Save it as something new?']],
    ['src/components/StudioGuide.tsx', ['six ways to keep things', '>How it works<']],
    ['src/components/SettingsView.tsx', ["data.userEnabled ? 'ON' : 'OFF'", '{acc.label}']],
    ['src/components/SpaceForm.tsx', ['aria-label={`Icon ${i + 1}`}']],
  ];
  for (const [rel, forbidden] of checks) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const needle of forbidden) {
      assert.equal(
        content.includes(needle),
        false,
        `Found untranslated or regression string "${needle}" in ${rel}`
      );
    }
  }
});

test('P2 Indonesian dueLabel formats relative and calendar dates in id-ID', () => {
  const now = new Date(2026, 11, 18, 12, 0);
  assert.equal(dueLabel('2026-12-18', now, 'id'), 'Hari ini');
  assert.equal(dueLabel('2026-12-19', now, 'id'), 'Besok');
  assert.equal(dueLabel('2026-12-17', now, 'id'), 'Kemarin');
  const dec25 = dueLabel('2026-12-25', now, 'id');
  assert.match(dec25, /25.*Des/i);
});

test('P1 #6 Find indexes Board cards by title, collection, tags, kind, and design metadata', () => {
  const state = {
    spaces: [{ id: 's1', name: 'My space', accent: 'cobalt', motif: 'arch', createdAt: 1 }],
    thoughts: [],
    notes: [],
    todos: [],
    commonplace: [],
    drawings: [],
    connections: [],
    canvasItems: [
      {
        id: 'ci-grad',
        spaceId: 's1',
        kind: 'gradient',
        x: 0,
        y: 0,
        width: 300,
        height: 200,
        tone: 'paper',
        title: 'Sunset gradient',
        content: '',
        collection: 'Portfolio',
        tags: ['gradient'],
        metaJson: JSON.stringify({ angle: 135, stops: ['#2653F5', '#EC3D96'], css: 'linear-gradient(135deg, #2653F5, #EC3D96)' }),
        zIndex: 1,
        updatedAt: 100,
      },
      {
        id: 'ci-braun',
        spaceId: 's1',
        kind: 'link',
        x: 0,
        y: 0,
        width: 300,
        height: 200,
        tone: 'orchid',
        title: 'Braun (company) - Wikipedia',
        content: 'https://en.wikipedia.org/wiki/Braun_(company)',
        linkUrl: 'https://en.wikipedia.org/wiki/Braun_(company)',
        tags: ['industrial-design'],
        zIndex: 2,
        updatedAt: 90,
      },
    ],
  };

  const designMatches = searchWorkspace(state, 'design');
  assert.ok(designMatches.some((m) => m.id === 'ci-grad'), 'Find "design" should match Sunset gradient board card');
  assert.ok(designMatches.some((m) => m.id === 'ci-braun'), 'Find "design" should match Braun card via tags');

  const portfolioMatches = searchWorkspace(state, 'portfolio');
  assert.ok(portfolioMatches.some((m) => m.id === 'ci-grad'), 'Find "portfolio" should match Board collection');
});

test('P0 cleanConvexArgs removes undefined fields without mangling nested values', () => {
  const cleaned = cleanConvexArgs({
    sessionToken: 'tok',
    title: 'Hello',
    optional: undefined,
    nested: { a: 1, b: undefined },
    list: [1, undefined, 'x'],
  });
  assert.deepEqual(cleaned, {
    sessionToken: 'tok',
    title: 'Hello',
    nested: { a: 1 },
    list: [1, 'x'],
  });
});
