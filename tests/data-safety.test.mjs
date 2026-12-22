import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PendingDeletes,
  SETTLE_MS,
  UNDO_MS,
  addPendingItemDeletes,
  readPendingItemDeletes,
  removePendingItemDeletes,
} from '../src/store/PendingDeletes.ts';
import { removeItems } from '../src/store/removeItems.ts';
import { fitToWorkspace } from '../src/utils/backupClean.ts';
import { RestoreStopped, saveOne } from '../src/utils/restoreRunner.ts';
import { createResilientSnapshot, resolveResilientDisplay } from '../src/utils/resilientQueryState.ts';
import { countSpaceItems, spaceThoughts } from '../src/utils/spaceItems.ts';
import { parseBackup, summarizeBackup } from '../src/utils/workspaceText.ts';

const thought = (id, spaceId = 's') => ({ id, spaceId, title: id, body: '', tags: [], pinned: false, createdAt: 1, updatedAt: 1 });
const card = (id, extra = {}) => ({ id, spaceId: 's', kind: 'sticky', x: 0, y: 0, width: 260, height: 180, zIndex: 1, tone: 'paper', title: '', content: '', updatedAt: 1, ...extra });
const workspace = () => ({
  spaces: [{ id: 's', name: 'S', accent: 'mint', motif: 'arch', createdAt: 1 }],
  thoughts: [thought('th1'), thought('th2')],
  notes: [],
  todos: [{ id: 't1', spaceId: 's', title: 'Buy', done: false, priority: 'low', createdAt: 1 }],
  canvasItems: [card('c1', { kind: 'note_ref', refNoteId: 'th1' }), card('c2')],
  drawings: [],
  commonplace: [],
  connections: [
    { id: 'l1', spaceId: 's', fromId: 'c1', fromType: 'canvas_item', toId: 'c2', toType: 'canvas_item', createdAt: 1 },
    { id: 'l2', spaceId: 's', fromId: 'th2', fromType: 'thought', toId: 't1', toType: 'todo', createdAt: 1 },
  ],
});
const memory = () => {
  const store = new Map();
  return { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
};
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('a deleted thought takes its canvas card and that card’s links along, and undo brings all of it back', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deletes = new PendingDeletes();
  const undo = deletes.schedule('thoughts', ['th1'], () => {});
  const left = deletes.filter(workspace());
  assert.deepEqual(left.thoughts.map((x) => x.id), ['th2']);
  assert.deepEqual(left.canvasItems.map((x) => x.id), ['c2']);
  assert.deepEqual(left.connections.map((x) => x.id), ['l2']);
  assert.equal(undo(), true);
  assert.deepEqual(deletes.filter(workspace()), workspace());
});

test('the sidebar number follows the lists while a delete can still be undone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deletes = new PendingDeletes();
  assert.equal(countSpaceItems(workspace(), 's'), 4);
  deletes.schedule('thoughts', ['th1'], () => {});
  const left = deletes.filter(workspace());
  assert.equal(spaceThoughts(left, 's').length, 1);
  assert.equal(countSpaceItems(left, 's'), 3);
});

test('a confirmed delete stays hidden from old answers, a failed one comes back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const good = new PendingDeletes();
  good.schedule('thoughts', ['th1'], () => Promise.resolve(true), 0);
  await settle();
  t.mock.timers.tick(5000);
  assert.equal(good.filter(workspace()).thoughts.length, 1);
  t.mock.timers.tick(SETTLE_MS);
  assert.equal(good.filter(workspace()).thoughts.length, 2);

  const bad = new PendingDeletes();
  bad.schedule('thoughts', ['th1'], () => Promise.resolve(false), 0);
  await settle();
  t.mock.timers.tick(500);
  assert.equal(bad.filter(workspace()).thoughts.length, 2);

  const restored = new PendingDeletes();
  restored.schedule('thoughts', ['th1'], () => true, 0);
  restored.forgetSent();
  assert.equal(restored.filter(workspace()).thoughts.length, 2);
});

test('flushing resolves only once the server has answered', async () => {
  const deletes = new PendingDeletes();
  let answer;
  deletes.schedule('todos', ['t1'], () => new Promise((done) => { answer = done; }), UNDO_MS);
  let done = false;
  const flushed = deletes.flush().then(() => { done = true; });
  await settle();
  assert.equal(done, false);
  answer(true);
  await flushed;
  assert.equal(done, true);
});

test('an unconfirmed delete is remembered per account across a reload', () => {
  const storage = memory();
  addPendingItemDeletes('thoughts', ['th1'], 'ana', storage, 1000);
  addPendingItemDeletes('todos', ['t1'], 'budi', storage, 1000);
  assert.deepEqual(readPendingItemDeletes('ana', storage, 2000).map((r) => r.id), ['th1']);
  const hidden = readPendingItemDeletes('ana', storage, 2000).map((r) => r.id);
  assert.equal(new PendingDeletes().filter(workspace(), [], hidden).canvasItems.length, 1);
  removePendingItemDeletes('thoughts', ['th1'], storage, 2000);
  assert.deepEqual(readPendingItemDeletes('ana', storage, 2000), []);
  assert.deepEqual(readPendingItemDeletes('budi', storage, 1000 + 8 * 86_400_000), [], 'gives up after a week');
});

test('removing a migrated thought also removes the old note it came from', () => {
  const state = { ...workspace(), notes: [{ id: 'th1', spaceId: 's', title: '', body: '', tags: [], pinned: false, updatedAt: 1 }] };
  assert.equal(removeItems(state, ['th1']).notes.length, 0);
});

test('one broken item in a backup is listed and the others survive', () => {
  const good = workspace();
  const backup = parseBackup(JSON.stringify({
    ...good,
    thoughts: [...good.thoughts, null, { id: 'x' }, { ...thought('th3'), body: 42 }, { ...thought('th4'), sourceUrl: 'nope', tags: [1, 'ok'] }, thought('th1')],
    todos: [...good.todos, { id: 't2', spaceId: 's' }],
    canvasItems: [...good.canvasItems, card('c3', { kind: 'hologram', title: 'Odd one' }), card('c4', { x: null, tone: 'neon' })],
    drawings: [{ id: 'd1', spaceId: 's', points: [[1, 2], ['a', 3]], extra: 'field' }, { id: 'd2', spaceId: 's', points: [] }],
    connections: [...good.connections, { id: 'l3', spaceId: 's', fromId: 'a', toId: 'a' }],
  }));
  assert.deepEqual(backup.thoughts.map((x) => x.id).sort(), ['th1', 'th2', 'th4']);
  const repaired = backup.thoughts.find((x) => x.id === 'th4');
  assert.equal(repaired.sourceUrl, undefined);
  assert.deepEqual(repaired.tags, ['ok']);
  assert.equal(backup.todos.length, 1);
  const c4 = backup.canvasItems.find((x) => x.id === 'c4');
  assert.deepEqual([c4.x, c4.tone], [0, 'paper']);
  assert.deepEqual(backup.drawings.map((d) => d.points), [[[1, 2]]]);
  assert.equal('extra' in backup.drawings[0], false);
  assert.equal(backup.skipped.length, 7);
  assert.deepEqual(backup.skipped.find((x) => x.kind === 'card'), { kind: 'card', label: 'Odd one', reason: 'broken' });
  assert.equal(summarizeBackup(backup).skipped.length, 7);
});

test('a restore leaves out what has nowhere to go, and never copies a friend’s space', () => {
  const backup = parseBackup(JSON.stringify({
    ...workspace(),
    spaces: [...workspace().spaces, { id: 'friend', name: 'Theirs' }],
    thoughts: [thought('th1'), thought('lost', 'nowhere'), thought('f1', 'friend')],
    canvasItems: [card('c1', { kind: 'note_ref', refNoteId: 'th1' }), card('c9', { kind: 'note_ref', refNoteId: 'gone' })],
  }));
  const fit = fitToWorkspace(backup, { spaces: [{ id: 'friend', isShared: true }], thoughts: [] });
  assert.deepEqual(fit.state.spaces.map((x) => x.id), ['s']);
  assert.deepEqual(fit.state.thoughts.map((x) => x.id), ['th1']);
  assert.deepEqual(fit.state.canvasItems.map((x) => x.id), ['c1']);
  assert.deepEqual(fit.skipped.map((x) => x.reason).sort(), ['no-space', 'no-thought', 'shared']);
});

test('a restore waits its turn, reports a refusal, and stops when the connection is gone', async () => {
  const naps = [];
  const sleep = async (ms) => { naps.push(ms); };
  const failing = (...errors) => { let i = 0; return async () => { if (i < errors.length) throw new Error(errors[i++]); }; };
  assert.equal(await saveOne(failing('Too many changes at once. Try again in 12 seconds.'), sleep), null);
  assert.deepEqual(naps, [13_000]);
  assert.equal(await saveOne(failing('Space not found.'), sleep), 'no-space');
  assert.equal(await saveOne(failing('You’ve reached your Free plan limit of 5 spaces. Delete one to make room.'), sleep), 'limit');
  assert.equal(await saveOne(failing('Invalid stroke coordinate.'), sleep), 'refused');
  assert.equal(await saveOne(failing('Failed to fetch', 'Failed to fetch'), sleep), null);
  await assert.rejects(saveOne(failing(...Array(9).fill('Failed to fetch')), sleep), RestoreStopped);
  await assert.rejects(saveOne(failing('UNAUTHORIZED'), sleep), RestoreStopped);
});

test('live data that hasn’t changed gives the same snapshot, so the page doesn’t render in a loop', () => {
  const live = { count: 1 };
  const first = resolveResilientDisplay(createResilientSnapshot('{}'), '{}', live);
  assert.equal(resolveResilientDisplay(first, '{}', live), first);
  assert.notEqual(resolveResilientDisplay(first, '{}', { count: 1 }), first);
  assert.notEqual(resolveResilientDisplay(first, '{"a":1}', live), first);
});
