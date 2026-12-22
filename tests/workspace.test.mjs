import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PendingDeletes,
  UNDO_MS,
  addPendingSpaceDelete,
  readPendingSpaceDeletes,
  removePendingSpaceDelete,
} from '../src/store/PendingDeletes.ts';
import { dayKey, dueLabel, groupTodos, nextMonday } from '../src/utils/dueDates.ts';
import { friendlyError } from '../src/utils/friendlyError.ts';
import { captionOf, parseBackup, quoteLabel, searchWorkspace, summarizeBackup } from '../src/utils/workspaceText.ts';
import { freeSpot, spotNear } from '../src/utils/canvasGeometry.ts';

const state = () => ({
  spaces: [{ id: 's' }, { id: 'other' }],
  notes: [
    { id: 'n1', spaceId: 's', title: 'Trip to Bali', body: '[ ] book hotel\n[x] flight', tags: ['travel'], updatedAt: 2 },
    { id: 'n2', spaceId: 'other', title: '', body: 'Call the hotel', tags: [], updatedAt: 9 },
  ],
  todos: [{ id: 't1', spaceId: 's', title: 'Pay hotel', done: false, priority: 'medium', createdAt: 1 }],
  canvasItems: [
    { id: 'c1', spaceId: 's', kind: 'note_ref', title: 'Trip to Bali', content: '', updatedAt: 1 },
    { id: 'c2', spaceId: 's', kind: 'image', title: 'Pool', content: 'Compressed WebP (84 KB)', updatedAt: 1 },
  ],
  drawings: [{ id: 'd1', spaceId: 's' }],
  commonplace: [{ id: 'q1', spaceId: 's', content: 'Less, but better', sourceTitle: '', tags: [], createdAt: 1 }],
  connections: [{ id: 'l1', spaceId: 's', fromId: 'n1', toId: 't1' }],
});

test('a deleted note disappears with its links, and undo brings both back unsent', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deletes = new PendingDeletes();
  const sent = [];
  const undo = deletes.schedule('notes', ['n1'], () => sent.push('n1'));
  assert.deepEqual(deletes.filter(state()).notes.map((n) => n.id), ['n2']);
  assert.equal(deletes.filter(state()).connections.length, 0);
  undo();
  assert.deepEqual(deletes.filter(state()), state());
  t.mock.timers.tick(UNDO_MS * 2);
  assert.deepEqual(sent, []);
});

test('a delete is sent exactly once and a late undo cannot resurrect it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deletes = new PendingDeletes();
  let sent = 0;
  const undo = deletes.schedule('todos', ['t1'], () => { sent++; });
  t.mock.timers.tick(UNDO_MS);
  deletes.flush();
  undo();
  assert.equal(sent, 1);
  assert.equal(deletes.filter(state()).todos.length, 0);
});

test('deleting a space hides everything in it and nothing else', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deletes = new PendingDeletes();
  deletes.schedule('spaces', ['s'], () => {});
  const left = deletes.filter(state());
  assert.deepEqual(left.spaces.map((s) => s.id), ['other']);
  assert.deepEqual(left.notes.map((n) => n.id), ['n2']);
  assert.equal(left.todos.length + left.canvasItems.length + left.drawings.length + left.commonplace.length, 0);
});

test('flushing drawings leaves other undo windows open', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deletes = new PendingDeletes();
  const sent = [];
  deletes.schedule('drawings', ['d1'], () => sent.push('d1'));
  const undo = deletes.schedule('notes', ['n1'], () => sent.push('n1'));
  deletes.flush('drawings');
  undo();
  assert.deepEqual(sent, ['d1']);
  assert.equal(deletes.filter(state()).notes.length, 2);
});

test('space delete commits consistently on unload/reload via keepalive hook and durable tombstones, while Undo cancels cleanly', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, v); },
    removeItem: (k) => { store.delete(k); },
  };

  // Case 1: Undo before unload leaves zero tombstones and never sends.
  const deletes1 = new PendingDeletes();
  const events1 = [];
  const undo1 = deletes1.schedule(
    'spaces',
    ['s'],
    () => events1.push('normal'),
    UNDO_MS,
    () => {
      addPendingSpaceDelete('s', 'user-1', storage);
      events1.push('unload');
    }
  );
  undo1();
  deletes1.flushForUnload();
  t.mock.timers.tick(UNDO_MS * 2);
  assert.deepEqual(events1, []);
  assert.deepEqual(readPendingSpaceDeletes('user-1', storage), []);

  // Case 2: Unload/reload during toast runs onUnload once, records tombstone, and hides space on reload until confirmed.
  const deletes2 = new PendingDeletes();
  const events2 = [];
  deletes2.schedule(
    'spaces',
    ['s'],
    () => events2.push('normal'),
    UNDO_MS,
    () => {
      addPendingSpaceDelete('s', 'user-1', storage);
      events2.push('unload');
    }
  );
  deletes2.flushForUnload();
  // Subsequent flush or timer must not double-send
  deletes2.flush();
  t.mock.timers.tick(UNDO_MS * 2);
  assert.deepEqual(events2, ['unload']);
  assert.deepEqual(readPendingSpaceDeletes('user-1', storage), ['s']);
  assert.deepEqual(readPendingSpaceDeletes('user-2', storage), []);

  // Fresh PendingDeletes after reload hides the tombstoned space immediately from frame 0
  const reloaded = new PendingDeletes();
  const hidden = readPendingSpaceDeletes('user-1', storage);
  assert.deepEqual(reloaded.filter(state(), hidden).spaces.map((s) => s.id), ['other']);
  assert.equal(reloaded.filter(state(), hidden).notes.length, 1);

  // Once server delete confirms, tombstone is cleared
  removePendingSpaceDelete('s', storage);
  assert.deepEqual(readPendingSpaceDeletes('user-1', storage), []);
});

test('tasks group by day, with urgent first and no-date last', () => {
  const now = new Date(2026, 11, 17, 23, 30);
  const todo = (id, dueDate, priority = 'medium', done = false) => ({ id, dueDate, priority, done, createdAt: 0 });
  const groups = groupTodos([
    todo('any'), todo('soon', '2026-12-20'), todo('today-low', '2026-12-17', 'low'),
    todo('late', '2026-12-16'), todo('today-high', '2026-12-17', 'high'), todo('done', '2026-01-01', 'high', true),
  ], now);
  const ids = Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.map((t) => t.id)]));
  assert.deepEqual(ids, {
    late: ['late'], today: ['today-high', 'today-low'], soon: ['soon'], anytime: ['any'], done: ['done'],
  });
});

test('due dates read like a person would say them, across month ends', () => {
  const now = new Date(2026, 11, 31);
  assert.equal(dayKey(now, 1), '2027-01-01');
  assert.equal(dueLabel('2026-12-31', now), 'Today');
  assert.equal(dueLabel('2027-01-01', now), 'Tomorrow');
  assert.equal(dueLabel('2026-12-30', now), 'Yesterday');
  assert.match(dueLabel('2027-01-09', now), /9 Jan.* 2027/);
  assert.equal(nextMonday(new Date(2026, 11, 17)), '2026-12-21');
  assert.equal(nextMonday(new Date(2026, 11, 21)), '2026-12-28');
  assert.equal(nextMonday(new Date(2026, 11, 20)), '2026-12-21');
});

test('search covers every space, needs all words and skips mirror cards', () => {
  assert.deepEqual(searchWorkspace(state(), 'hotel').map((f) => f.id), ['n2', 't1', 'n1']);
  assert.deepEqual(searchWorkspace(state(), 'bali HOTEL').map((f) => f.id), ['n1']);
  assert.deepEqual(searchWorkspace(state(), 'webp'), []);
  assert.deepEqual(searchWorkspace(state(), 'less better').map((f) => f.kind), ['commonplace']);
});

test('file details never appear as a caption and a quote without a source has a name', () => {
  assert.equal(captionOf({ content: 'Compressed WebP (84 KB)' }), '');
  assert.equal(captionOf({ content: 'Pool at sunset' }), 'Pool at sunset');
  assert.equal(quoteLabel({ sourceTitle: '', content: 'Less,\n but better' }), 'Less, but better');
});

test('server errors become plain sentences', () => {
  const server = '[CONVEX M(auth:loginWithEmail)] [Request ID: 1f2] Server Error';
  assert.equal(friendlyError(Object.assign(new Error(server), { data: 'Wrong email or password.' })), 'Wrong email or password.');
  assert.equal(friendlyError(new Error(server + '\n  Called by client'), 'Try again.'), 'Try again.');
  assert.equal(friendlyError(new Error(server + '\nUncaught Error: Space not found.\n    at handler (../convex/workspace.ts:1)')), 'Space not found.');
  assert.equal(friendlyError(Object.assign(new Error(server), { data: 'UNAUTHORIZED' })), 'Your session ended. Please sign in again.');
  assert.equal(friendlyError(new Error('That isn’t a beRuang backup.')), 'That isn’t a beRuang backup.');
});

test('backups fill in missing lists and reject other files', () => {
  const legacy = parseBackup('{"spaces":[{"id":"a"}]}');
  assert.deepEqual(legacy.notes, []);
  assert.equal(legacy.designBackup, undefined);
  assert.equal(summarizeBackup(legacy).designs, 0);
  for (const bad of ['', 'hi', '[]', '{}', 'null', '{"spaces":[]}', '{"spaces":[{}]}', '{"spaces":[5,null]}']) assert.throws(() => parseBackup(bad), /isn’t a beRuang backup/);
});

test('backups preserve designs, design systems, and safe images while stripping share tokens', () => {
  const raw = JSON.stringify({
    spaces: [{ id: 's1', name: 'Studio', accent: 'cobalt', motif: 'arch', createdAt: 1 }],
    notes: [],
    todos: [],
    canvasItems: [],
    drawings: [],
    commonplace: [],
    connections: [],
    designBackup: {
      designs: [
        {
          id: 'd1',
          spaceId: 's1',
          name: 'Hero Poster',
          doc: { schemaVersion: 1, id: 'd1', name: 'Hero Poster', pages: {}, nodes: {}, styles: {}, images: {} },
          createdAt: 10,
          updatedAt: 20,
          versions: [{ name: 'v1', docJson: '{}', createdAt: 15 }],
          comments: [{ pageId: 'p1', x: 10, y: 20, text: 'Nice', authorName: 'Ana', resolved: true, replies: [], createdAt: 16 }],
          shareSettings: { enabled: true, mode: 'prototype', token: 'SECRET_SHOULD_BE_STRIPPED' },
        },
      ],
      designSystems: [
        { spaceId: 's1', tokensJson: '{"modes":{},"colors":{},"texts":{}}', libraryJson: '{"items":[]}', updatedAt: 30 },
      ],
      designImages: [
        { id: 'img1', dataUrl: 'data:image/webp;base64,AAAA', name: 'ok.webp' },
        { id: 'xss', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', name: 'bad.svg' },
      ],
    },
  });
  const parsed = parseBackup(raw);
  assert.equal(parsed.designBackup?.designs.length, 1);
  assert.deepEqual(parsed.designBackup?.designs[0].shareSettings, { enabled: true, mode: 'prototype' });
  assert.equal('token' in (parsed.designBackup?.designs[0].shareSettings ?? {}), false);
  assert.equal(parsed.designBackup?.designSystems.length, 1);
  assert.deepEqual(parsed.designBackup?.designImages.map((i) => i.id), ['img1']);
  const summary = summarizeBackup(parsed);
  assert.equal(summary.spaces, 1);
  assert.equal(summary.designs, 1);
  assert.equal(summary.designSystems, 1);
  assert.equal(summary.designImages, 1);
});

test('new cards land on empty paper', () => {
  const cards = [];
  for (let i = 0; i < 12; i++) {
    const spot = freeSpot(cards, 300, 190);
    const overlaps = cards.some((c) => spot.x < c.x + c.width && c.x < spot.x + 300 && spot.y < c.y + c.height && c.y < spot.y + 190);
    assert.equal(overlaps, false);
    cards.push({ ...spot, width: 300, height: 190 });
  }
});

test('a card added where someone is looking moves aside only when it must', () => {
  const box = { x: 100, y: 100, width: 260, height: 170 };
  assert.deepEqual(spotNear([], box), { x: 100, y: 100 });
  const taken = { x: 90, y: 90, width: 300, height: 200 };
  const spot = spotNear([taken], box);
  assert.ok(spot.x >= taken.x + taken.width || spot.x + box.width <= taken.x ||
    spot.y >= taken.y + taken.height || spot.y + box.height <= taken.y);
  assert.ok(Math.hypot(spot.x - box.x, spot.y - box.y) <= 300);
});

test('a string stays tied at both ends, hangs below them and comes to rest', async () => {
  const { makeCord, stepCord, cordPath } = await import('../src/utils/stringPhysics.ts');
  const a = { x: 0, y: 0 }, b = { x: 300, y: 0 };
  const cord = makeCord(a, b);
  let motion = 1;
  for (let i = 0; i < 900; i++) motion = stepCord(cord, a, b, 0.5);
  assert.deepEqual([cord.knots[0].x, cord.knots.at(-1).x], [0, 300]);
  assert.ok(Math.max(...cord.knots.map((k) => k.y)) > 20);
  assert.ok(motion < 0.06, `still moving: ${motion}`);
  // Yanked across the screen, it must stay finite and follow.
  for (let i = 0; i < 200; i++) stepCord(cord, a, { x: 2500, y: -900 }, 1);
  assert.ok(cord.knots.every((k) => Number.isFinite(k.x + k.y)));
  assert.doesNotMatch(cordPath(cord), /NaN|Infinity/);
});
