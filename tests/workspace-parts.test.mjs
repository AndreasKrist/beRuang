import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinParts, recut, stretches } from '../src/store/workspaceParts.ts';
import { draftPlan, PAUSE_MS, sameContent, WorkspaceEdits } from '../src/store/WorkspaceEdits.ts';

const row = (i, size = 2000) => ({ id: `th-${i}`, spaceId: 's', title: '', body: 'x'.repeat(size), createdAt: i, updatedAt: i });
const all = Array.from({ length: 300 }, (_, i) => ({ at: 1000 + i, row: row(i) }));
/** What the server answers for each part. */
const ask = (rows, cuts) => stretches(cuts).map(({ after = -Infinity, upTo = Infinity }) => { const mine = rows.filter((r) => r.at > after && r.at <= upTo); return { rows: mine.map((r) => r.row), at: mine.map((r) => r.at), skipped: 0 }; });

test('a big account is divided into small parts that are together everything, once each', () => {
  const cuts = recut(ask(all, []), []);
  const parts = ask(all, cuts);
  assert.ok(parts.length >= 12 && parts.length <= 26, `${parts.length} parts`);
  assert.ok(Math.max(...parts.map((p) => p.rows.length)) <= 25);
  assert.equal(joinParts('thoughts', parts).length, 300);
  assert.equal(recut(parts, cuts), null, 'and stays as it is');
});

test('a small one stays whole, a part that grows is divided, and one huge row is left alone', () => {
  assert.equal(recut(ask(all.slice(0, 8), []), []), null);
  const cuts = recut(ask(all, []), []);
  const grown = [...all, ...Array.from({ length: 60 }, (_, i) => ({ at: 5000 + i, row: row(1000 + i) }))];
  const more = recut(ask(grown, cuts), cuts);
  assert.ok(more.length > cuts.length);
  assert.equal(recut(ask([{ at: 1, row: row(1, 90_000) }], []), []), null);
  // While a new row is on its way to the server nothing is divided.
  const [first, ...rest] = ask(all, []);
  assert.equal(recut([{ ...first, rows: [...first.rows, row(999)], at: [] }, ...rest], []), null);
});

test('rows come out in the order the app shows them, and never twice', () => {
  const parts = [{ rows: [row(1), row(2)], at: [1, 2], skipped: 0 }, { rows: [row(3), row(2)], at: [3, 4], skipped: 0 }];
  assert.deepEqual(joinParts('thoughts', parts).map((r) => r.id), ['th-3', 'th-2', 'th-1']);
});

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); } }; };
const saved = { ...row(1), updatedAt: 100 };

test('typing is saved after a pause, and not at all when it changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const edits = new WorkspaceEdits({ storage: null });
  edits.known = () => saved;
  const sent = [];
  for (const body of ['a', 'ab', 'abc']) { edits.queue('thoughts', { ...saved, body, updatedAt: 200 }, async () => sent.push(body)); t.mock.timers.tick(PAUSE_MS - 100); }
  assert.deepEqual(sent, []);
  t.mock.timers.tick(200);
  assert.deepEqual(sent, ['abc']);
  await Promise.resolve(); await Promise.resolve();
  edits.queue('thoughts', { ...saved, updatedAt: 300 }, async () => sent.push('the same'));
  t.mock.timers.tick(PAUSE_MS);
  assert.deepEqual(sent, ['abc']);
  assert.equal(edits.isPending(saved.id), false);
});

test('taking a change back while it is being saved is saved too', async () => {
  const edits = new WorkspaceEdits({ storage: null });
  edits.known = () => saved;
  const sent = [];
  const slow = Promise.withResolvers();
  edits.queue('thoughts', { ...saved, body: 'changed' }, () => { sent.push('changed'); return slow.promise; });
  void edits.flush();
  edits.queue('thoughts', { ...saved }, async () => sent.push('back'));
  await edits.flush();
  assert.deepEqual(sent, ['changed', 'back']);
  slow.resolve();
});

test('what wasn’t sent comes back on the next visit, once, and only to the same person', () => {
  const storage = store();
  const first = new WorkspaceEdits({ storage, tab: 'one' });
  first.takeDrafts('ana');
  first.known = () => saved;
  first.queue('thoughts', { ...saved, body: 'typed on the train' }, () => new Promise(() => {}));
  first.remember('todos', { id: 'todo-1', spaceId: 's', title: 'new', done: false, priority: 'medium', createdAt: 1 });
  first.keep();
  assert.equal(new WorkspaceEdits({ storage, tab: 'one' }).takeDrafts('budi').length, 0);
  // Another tab may still be busy with them.
  assert.equal(new WorkspaceEdits({ storage, tab: 'two' }).takeDrafts('ana').length, 0);
  const next = new WorkspaceEdits({ storage, tab: 'one' });
  const drafts = next.takeDrafts('ana');
  assert.deepEqual(drafts.map((d) => [d.key, d.created ?? false]), [['thoughts:th-1', false], ['todos:todo-1', true]]);
  assert.equal(drafts[0].value.body, 'typed on the train');
  assert.equal(next.takeDrafts('ana').length, 0);
});

test('a saved change is forgotten on this device', async () => {
  const storage = store();
  const edits = new WorkspaceEdits({ storage, tab: 'one' });
  edits.queue('thoughts', { ...saved, body: 'x' }, async () => {});
  edits.keep();
  assert.ok(storage.getItem('beruang_unsaved_edits_v1'));
  await edits.flush();
  assert.equal(storage.getItem('beruang_unsaved_edits_v1'), null);
});

test('a draft never overwrites something newer, and words are never dropped', () => {
  const draft = { key: 'thoughts:th-1', tab: 'one', at: 1, collection: 'thoughts', value: { ...saved, body: 'mine' }, base: 100 };
  assert.equal(draftPlan(draft, saved), 'send');
  assert.equal(draftPlan(draft, { ...saved, body: 'mine', updatedAt: 500 }), 'drop');
  assert.equal(draftPlan(draft, { ...saved, body: 'theirs', updatedAt: 500 }), 'copy');
  assert.equal(draftPlan({ ...draft, collection: 'canvasItems' }, { ...saved, body: 'theirs', updatedAt: 500 }), 'drop');
  assert.equal(draftPlan(draft, undefined), 'drop', 'deleted elsewhere');
  assert.equal(draftPlan({ ...draft, created: true }, undefined), 'send');
  assert.ok(sameContent({ a: 1, tags: [], b: undefined }, { a: 1, updatedAt: 9 }));
});
