import test from 'node:test';
import assert from 'node:assert/strict';
import { changedFields, mergeNote, mergeSubtasks, mergeTask } from '../src/utils/taskMerge.ts';
import { draftPlan, PAUSE_MS, WorkspaceEdits } from '../src/store/WorkspaceEdits.ts';

/* One task changed in an open tab and by Claude at the same time (src/utils/taskMerge.ts). */

const step = (id, title = id, done = false) => ({ id, title, done });
const base = { id: 't', spaceId: 's', title: 'Report', done: false, priority: 'medium', note: 'mine', subtasks: [step('a')], dueDate: '2027-01-01', createdAt: 1 };
const CLAUDE = '\n\n[Claude, 30 Dec 2026]\nadded';
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

test('a note keeps what was typed here and what Claude put behind it, once', () => {
  assert.equal(mergeNote('mine too', `mine${CLAUDE}`, ['mine']), `mine too${CLAUDE}`);
  assert.equal(mergeNote(`mine too${CLAUDE}`, `mine${CLAUDE}`, ['mine']), `mine too${CLAUDE}`, 'it was already on screen');
  assert.equal(mergeNote('rewritten', `mine${CLAUDE}`, [`mine${CLAUDE}`, 'mine']), 'rewritten', 'taken out on purpose');
  assert.equal(mergeNote('mine too', 'mine', ['mine']), 'mine too');
  assert.equal(mergeNote('from here', 'something else entirely', ['mine']), 'from here', 'the last one to type wins, as always');
  assert.equal(mergeNote('typed', '[Claude, 30 Dec 2026]\nadded', ['']), 'typed\n\n[Claude, 30 Dec 2026]\nadded');
  assert.equal(mergeNote('', `mine${CLAUDE}`, ['mine']), CLAUDE.trimStart());
  assert.equal(mergeNote('x'.repeat(3995), `mine${CLAUDE}`, ['mine']), 'x'.repeat(3995), 'too long: the words of the person stay');
  // The own save arrived in the meantime, with or without something of Claude.
  assert.equal(mergeNote('hello', 'hell', ['', 'hell']), 'hello');
  assert.equal(mergeNote('hello', `hell${CLAUDE}`, ['', 'hell']), `hello${CLAUDE}`);
});

test('steps: typed, ticked, added and removed here, and added or ticked elsewhere', () => {
  const were = [step('a'), step('b'), step('c')];
  const titles = (list) => list.map((s) => `${s.done ? 'x' : ''}${s.title}`);
  assert.deepEqual(titles(mergeSubtasks([step('a', 'A'), step('c'), step('new')], [step('first'), step('a', 'a', true), step('b'), step('c'), step('last')], were)), ['first', 'xA', 'c', 'last', 'new']);
  assert.deepEqual(titles(mergeSubtasks([step('a', 'a', true)], [step('a'), step('z')], [step('a')])), ['xa', 'z']);
  assert.deepEqual(titles(mergeSubtasks([step('mine')], [], [])), ['mine']);
  assert.deepEqual(titles(mergeSubtasks([step('a', 'typed')], [], [step('a')])), ['typed'], 'what was typed isn’t lost with the row');
  assert.deepEqual(mergeSubtasks([], [step('a')], [step('a')]), []);
});

test('only fields that were changed here count', () => {
  const theirs = { ...base, dueDate: '2027-02-02', title: 'By Claude' };
  assert.deepEqual(changedFields(base, { ...base, note: 'x', linkedNoteId: undefined }), ['note']);
  assert.deepEqual(changedFields({ ...base, note: undefined, subtasks: undefined }, { ...base, note: '', subtasks: [] }), []);
  assert.deepEqual(mergeTask(theirs, { ...base, priority: 'high', title: 'old' }, { changed: ['priority'], notes: [], subtasks: [] }), { ...theirs, priority: 'high' });
  assert.equal(mergeTask(theirs, { ...base, dueDate: undefined }, { changed: ['dueDate'], notes: [], subtasks: [] }).dueDate, undefined);
});

/** A tab with one task, and a server that can be changed behind its back. */
function tab(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const edits = new WorkspaceEdits({ storage: null });
  const it = { server: { ...base }, live: { ...base }, sent: [], waiting: [] };
  edits.known = () => it.live;
  it.edits = edits;
  it.see = () => edits.overlay('todos', [it.live])[0];
  it.save = (value) => edits.queue('todos', value, (edit) => new Promise((ok, no) => {
    it.sent.push(edit);
    it.waiting.push({ ok: () => { it.server = edit ? mergeTask(it.server, value, edit) : value; it.live = it.server; ok(); }, lost: () => no(new Error('offline')) });
  }));
  it.type = (change) => it.save({ ...it.see(), ...change });
  it.claude = (change) => { it.server = { ...it.server, ...change }; it.live = it.server; };
  it.pause = () => t.mock.timers.tick(PAUSE_MS);
  return it;
}

test('typing a note while Claude moves the task: both are kept, and seen at once', async (t) => {
  const it = tab(t);
  it.type({ note: 'mine and' });
  it.claude({ dueDate: '2027-03-03', note: `mine${CLAUDE}`, subtasks: [step('a'), step('claude')] });
  assert.deepEqual([it.see().dueDate, it.see().note, it.see().subtasks.length], ['2027-03-03', `mine and${CLAUDE}`, 2]);
  it.type({ note: it.see().note.replace('mine and', 'mine and more') });
  it.pause();
  assert.deepEqual(it.sent[0].changed, ['note']);
  it.waiting[0].ok();
  await settle();
  assert.deepEqual(it.server, { ...base, dueDate: '2027-03-03', note: `mine and more${CLAUDE}`, subtasks: [step('a'), step('claude')] });
  assert.equal(it.edits.isPending('t'), false);
});

test('changed and changed back while the first save is still on its way', async (t) => {
  const it = tab(t);
  it.type({ priority: 'high', subtasks: [step('a', 'a', true)] });
  it.pause();
  it.type({ priority: 'medium', subtasks: [step('a')], note: 'mine!' });
  // Sent before the first one is answered, like when the page closes.
  void it.edits.flush();
  it.waiting[0].ok();
  it.waiting[1].ok();
  await settle();
  assert.deepEqual([it.server.priority, it.server.subtasks, it.server.note], ['medium', [step('a')], 'mine!']);
});

test('what is typed after a save that arrived starts from that save', async (t) => {
  const it = tab(t);
  it.type({ note: 'one' });
  it.pause();
  it.type({ note: 'one two', title: 'New' });
  it.waiting[0].ok();
  await settle();
  it.claude({ note: `one${CLAUDE}`, title: 'By Claude', dueDate: '2027-04-04' });
  it.pause();
  it.waiting[1].ok();
  await settle();
  assert.deepEqual([it.server.note, it.server.title, it.server.dueDate], [`one two${CLAUDE}`, 'New', '2027-04-04']);
});

test('a save that got lost is tried again with everything in it', async (t) => {
  const it = tab(t);
  it.type({ note: 'offline' });
  it.pause();
  it.waiting[0].lost();
  await settle();
  it.claude({ title: 'By Claude' });
  it.type({ priority: 'high' });
  it.pause();
  it.waiting[1].ok();
  await settle();
  assert.deepEqual([it.server.note, it.server.priority, it.server.title], ['offline', 'high', 'By Claude']);
});

test('a task that is still being made is sent whole, and one from an earlier visit says what it changed', () => {
  const edits = new WorkspaceEdits({ storage: null });
  edits.remember('todos', base);
  edits.known = () => base;
  let got = 'nothing';
  edits.queue('todos', { ...base, note: 'x' }, async (edit) => { got = edit; });
  void edits.flush();
  assert.equal(got, undefined);

  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const first = new WorkspaceEdits({ storage, tab: 'one' });
  first.takeDrafts('ana');
  first.known = () => ({ ...base, updatedAt: 1 });
  first.queue('todos', { ...base, note: 'on the train' }, async () => {});
  first.leave();
  const [draft] = new WorkspaceEdits({ storage, tab: 'two' }).takeDrafts('ana');
  assert.deepEqual(draft.edit.changed, ['note']);
  const server = { ...base, dueDate: '2027-05-05', updatedAt: 99 };
  assert.equal(draftPlan(draft, server), 'send', 'not dropped because Claude changed the date since');
  const second = new WorkspaceEdits({ storage: null });
  second.known = () => server;
  second.queue('todos', draft.value, async (edit) => { got = edit; }, draft.edit);
  assert.deepEqual([second.overlay('todos', [server])[0].dueDate, second.overlay('todos', [server])[0].note], ['2027-05-05', 'on the train']);
  void second.flush();
  assert.deepEqual(got.changed, ['note']);
});

test('a thought: what Claude adds to its end stays while someone types in it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const edits = new WorkspaceEdits({ storage: null });
  let live = { id: 'th', spaceId: 's', title: 'T', body: 'mine', tags: [], pinned: false, createdAt: 1, updatedAt: 1 };
  edits.known = () => live;
  const sent = [];
  const type = (change) => { const value = { ...edits.overlay('thoughts', [live])[0], ...change }; edits.queue('thoughts', value, (edit) => new Promise((ok) => sent.push({ body: value.body, was: edit?.notes, ok }))); };
  type({ body: 'mine and' });
  live = { ...live, body: `mine${CLAUDE}`, updatedAt: 2 };
  assert.equal(edits.overlay('thoughts', [live])[0].body, `mine and${CLAUDE}`);
  type({ title: 'New' });
  t.mock.timers.tick(PAUSE_MS);
  assert.equal(mergeNote(sent[0].body, live.body, sent[0].was, 50_000), `mine and${CLAUDE}`);
  // Taking Claude's part out on purpose works too, also before the save is answered.
  type({ body: 'mine and' });
  void edits.flush();
  assert.equal(mergeNote(sent[1].body, `mine and${CLAUDE}`, sent[1].was, 50_000), 'mine and');
  sent.forEach((s) => s.ok());
  await settle();
  assert.equal(edits.isPending('th'), false);
});
