import { describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { NAMES } from '../../convex/claudeChanges';
import { translations } from '../../src/i18n/translations';
import { ALL, APP, ask, BEFORE, call, connect, fill, NOW, open, read } from './claudeFixture';
import { makeUser, start, type T, type User } from './helpers';

/* What a connected Claude can change, and taking it back. docs/claude-connector.md */

type Row = Record<string, unknown> & { clientId: string };
const tasks = (t: T, who: User): Promise<Row[]> => t.run((ctx) => ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', who.userId)).collect()) as unknown as Promise<Row[]>;
const task = async (t: T, who: User, id: string) => (await tasks(t, who)).find((r) => r.clientId === id);
const actions = (t: T) => t.run((ctx) => ctx.db.query('claudeActions').collect());
const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
/** What Claude is told when something isn't done. */
const refused = async (t: T, token: string, name: string, args: object = {}): Promise<string> => {
  const { result, error } = await call(t, token, name, args);
  expect(result?.isError, `${name}: ${JSON.stringify(error ?? result)}`).toBe(true);
  return result.content[0].text;
};
const may = (t: T, who: User, ability: string, on: boolean) => t.mutation(api.mcpAuth.setMay, { sessionToken: who.sessionToken, ability, on });
/** The person saves a task in the app. */
const save = (t: T, who: User, id: string, extra: object) => t.mutation(api.workspace.upsertTodo, { sessionToken: who.sessionToken, spaceId: who.spaceId, id, title: `Task ${id}`, done: false, priority: 'medium', createdAt: 1, today: '2026-12-30', ...extra });
const undo = (t: T, who: User, id: string) => t.mutation(api.claudeActions.undo, { sessionToken: who.sessionToken, id: id as never, today: '2026-12-30' });

async function ready(scope = ALL) {
  const t = start();
  const ana = await makeUser(t, 'ana');
  await fill(t, ana);
  const { access_token: token } = await connect(t, ana, scope);
  await may(t, ana, 'finishTasks', true);
  later();
  return { t, ana, token };
}

describe('a connection from before Claude could change things', () => {
  test('keeps all it had, and the new tools say in words what is missing', async () => {
    const { t, ana, token } = await ready(BEFORE);
    const before = await tasks(t, ana);
    for (const [name, args] of Object.entries({ get_today: {}, list_spaces: {}, list_tasks: {}, get_task: { task_id: 't-now' }, list_thoughts: {}, get_thought: { thought_id: 'th-1' }, list_board: { space_id: ana.spaceId }, search: { query: 'Coffee' }, add_task_note: { task_id: 't-any', kind: 'plan', body: 'x' } })) await read(t, token, name, args);
    for (const [name, args] of Object.entries({ create_tasks: { tasks: [{ space_id: ana.spaceId, title: 'New' }] }, update_task: { task_id: 't-now', title: 'New' }, add_subtasks: { task_id: 't-now', titles: ['a'] }, set_subtask_done: { task_id: 't-now', subtask_id: 's', done: false }, complete_task: { task_id: 't-now', done: true }, undo_last_change: {} })) {
      const res = await ask(t, token, 'tools/call', { name, arguments: args });
      expect([res.status, res.headers.get('WWW-Authenticate')], name).toEqual([200, null]);
      const { result } = await res.json();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/Settings > Claude > "Update permission" \("Perbarui izin"\)/);
    }
    expect((await tasks(t, ana)).map((r) => ({ ...r, claudeNotes: undefined }))).toEqual(before.map((r) => ({ ...r, claudeNotes: undefined })));
  });
});

describe('new tasks', () => {
  test('with everything they can have, marked as made by Claude', async () => {
    const { t, ana, token } = await ready();
    const { result } = await call(t, token, 'create_tasks', { tasks: [
      { space_id: ana.spaceId, title: ' Bikin\nbanner  promo ', due_date: '2027-01-04', due_time: '09:30', important: true, note: 'Ukuran 1080x1080', subtasks: ['Cari foto', 'Buat draf'], source: { label: 'Email dari Carolyn, 30 Des', url: 'https://mail.example.test/a?b=1' }, dedupe_key: 'mail-1' },
      { space_id: ana.spaceId, title: 'Rapat mingguan', repeat: 'weekly:1' },
      { space_id: ana.spaceId, title: 'Tanpa tanggal' },
    ] });
    expect(result.isError).toBeUndefined();
    const { action_id: action, tasks: made } = result.structuredContent;
    expect(made).toMatchObject([{ title: 'Bikin banner promo', due_date: '2027-01-04', due_time: '09:30', status: 'open' }, { due_date: '2027-01-04', repeats: 'weekly:1' }, { title: 'Tanpa tanggal' }]);
    expect(made[0].url).toBe(`${APP}/?task=${made[0].id}`);
    expect(result.content[0].text).toMatch(/Created 3 tasks[\s\S]*Bikin banner promo[\s\S]*undo_last_change/);
    const row = (await task(t, ana, made[0].id))!;
    expect(row).toMatchObject({ priority: 'high', note: 'Ukuran 1080x1080', done: false, source: { label: 'Email dari Carolyn, 30 Des', url: 'https://mail.example.test/a?b=1' }, byClaude: { name: 'Claude', at: Date.now() }, updatedAt: Date.now() });
    expect((row.subtasks as { title: string }[]).map((s) => s.title)).toEqual(['Cari foto', 'Buat draf']);
    expect(JSON.stringify(row), 'the key itself isn’t kept').not.toContain('mail-1');

    const shown = (await t.query(api.workspaceRows.todos, { sessionToken: ana.sessionToken }))!.rows;
    expect(shown.find((r) => r.id === made[0].id)).toMatchObject({ byClaude: { name: 'Claude', at: Date.now() }, source: { label: 'Email dari Carolyn, 30 Des' } });
    expect(shown.filter((r) => made.some((m: { id: string }) => m.id === r.id)).sort((a, b) => b.createdAt - a.createdAt).map((r) => r.title), 'the first one is on top').toEqual(['Bikin banner promo', 'Rapat mingguan', 'Tanpa tanggal']);
    const whole = await read(t, token, 'get_task', { task_id: made[0].id });
    expect(whole.task).toMatchObject({ made_by_claude: true, source: { label: 'Email dari Carolyn, 30 Des' }, subtasks: [{ title: 'Cari foto', done: false, id: expect.any(String) }, {}] });
    expect(whole.links).toMatchObject([{ url: 'https://mail.example.test/a?b=1' }]);
    expect((await actions(t)).map((a) => [a.tool, a.count, String(a._id) === action])).toEqual([['create_tasks', 3, true], ['create_tasks', 3, false], ['create_tasks', 3, false]]);
  });

  test('the same request makes one task, and the same call sent twice too', async () => {
    const { t, ana, token } = await ready();
    const wish = { space_id: ana.spaceId, title: 'Banner', dedupe_key: 'mail-1' };
    const first = await read(t, token, 'create_tasks', { tasks: [wish, { ...wish, title: 'Banner lagi' }] });
    expect([first.created, first.tasks[1].already_there, first.tasks[1].id === first.tasks[0].id]).toEqual([1, true, true]);
    later(5 * 60_000);
    const { result } = await call(t, token, 'create_tasks', { tasks: [{ ...wish, title: 'Another name' }, { space_id: ana.spaceId, title: 'Really new' }] });
    expect(result.structuredContent).toMatchObject({ created: 1, tasks: [{ id: first.tasks[0].id, title: 'Banner', already_there: true }, { title: 'Really new' }] });
    expect(result.content[0].text).toMatch(/Already there/);

    // Without a key: a retry of exactly the same call, but not the same wish ten minutes later.
    const plain = { tasks: [{ space_id: ana.spaceId, title: 'A' }, { space_id: ana.spaceId, title: 'B' }] };
    const one = await read(t, token, 'create_tasks', plain);
    const two = await read(t, token, 'create_tasks', plain);
    expect(two).toMatchObject({ already_done: true, action_id: one.action_id, items: one.tasks.map((x: { id: string }) => ({ id: x.id })) });
    later(10 * 60_000);
    expect((await read(t, token, 'create_tasks', plain)).created).toBe(2);
    expect((await tasks(t, ana)).filter((r) => r.title === 'A')).toHaveLength(2);

    // Gone is gone: then the same request may come again.
    await t.mutation(api.workspace.deleteTodo, { sessionToken: ana.sessionToken, id: first.tasks[0].id });
    expect((await read(t, token, 'create_tasks', { tasks: [wish] })).created).toBe(1);
  });

  test('wrong ones are explained, and then nothing at all is made', async () => {
    const { t, ana, token } = await ready();
    const count = (await tasks(t, ana)).length;
    const good = { space_id: ana.spaceId, title: 'Good' };
    for (const [bad, why] of [
      [{ ...good, due_date: '2026-02-30' }, /not a date/], [{ ...good, due_time: '09:00' }, /needs a day/], [{ ...good, due_date: '2026-12-31', due_time: '24:00' }, /not a time/], [{ ...good, repeat: 'yearly' }, /not a repeat/],
      [{ ...good, space_id: 'nowhere' }, /no space/], [{ ...good, source: { label: 'x', url: 'javascript:alert(1)' } }, /http/], [{ ...good, source: { label: 'x', url: 'file:///etc/passwd' } }, /http/], [{ ...good, title: '\u202e\u200b' }, /no title/],
    ] as const) expect(await refused(t, token, 'create_tasks', { tasks: [good, bad] })).toMatch(why);
    for (const args of [{}, { tasks: [] }, { tasks: Array(21).fill(good) }, { tasks: [{ title: 'x' }] }, { tasks: ['x'] }, { tasks: [{ ...good, ownerId: 'x' }] }, { tasks: [{ ...good, subtasks: Array(51).fill('x') }] }, { tasks: [{ ...good, note: 'n'.repeat(4001) }] }, { tasks: [{ ...good, source: { url: 'https://a.test' } }] }, { tasks: [{ ...good, source: { label: 'x', url: `https://a.test/${'x'.repeat(500)}` } }] }, { tasks: [{ ...good, due_date: 5 }] }]) {
      expect((await call(t, token, 'create_tasks', args)).error?.code, JSON.stringify(args).slice(0, 80)).toBe(-32602);
    }
    expect([(await tasks(t, ana)).length, (await actions(t)).length]).toEqual([count, 0]);
  });

  test('not more than the plan allows', async () => {
    const { t, ana, token } = await ready();
    const { slug } = (await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken })).user!.plan;
    const most = (await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken })).user!.plan.limits.maxTodos!;
    const have = (await tasks(t, ana)).length;
    await t.run(async (ctx) => { for (let i = have; i < most - 2; i++) await ctx.db.insert('todos', { ownerId: ana.userId, clientId: `x${i}`, spaceId: ana.spaceId, title: 'x', done: true, priority: 'low', createdAt: 1 }); for (const c of await ctx.db.query('ownedCounts').collect()) await ctx.db.delete(c._id); });
    const some = (n: number) => ({ tasks: Array.from({ length: n }, (_, i) => ({ space_id: ana.spaceId, title: `N${n}-${i}` })) });
    expect(await refused(t, token, 'create_tasks', some(3)), slug).toMatch(/only 2 more fit/);
    expect((await read(t, token, 'create_tasks', some(2))).created).toBe(2);
    expect(await refused(t, token, 'create_tasks', some(1))).toMatch(/it is full/);
    expect((await tasks(t, ana)).length).toBe(most);
  });
});

describe('changing a task', () => {
  test('only what is named changes, and the words of the person stay', async () => {
    const { t, ana, token } = await ready();
    const before = (await task(t, ana, 't-now'))!;
    const got = await read(t, token, 'update_task', { task_id: 't-now', due_date: '2027-01-02', important: true });
    expect(got).toMatchObject({ changed: true, task: { due_date: '2027-01-02', due_time: '15:00', repeats: 'daily' } });
    expect(await task(t, ana, 't-now')).toEqual({ ...before, dueDate: '2027-01-02', priority: 'high', updatedAt: expect.any(Number) });
    expect((await task(t, ana, 't-now'))!.updatedAt).toBeGreaterThan(before.updatedAt as number);
    expect(await read(t, token, 'update_task', { task_id: 't-now', due_date: '2027-01-02' })).toMatchObject({ changed: false });

    later();
    await read(t, token, 'update_task', { task_id: 't-now', append_note: 'Sudah dicek' });
    expect((await task(t, ana, 't-now'))!.note).toBe(`${before.note}\n\n[Claude, 30 Dec 2026]\nSudah dicek`);
    expect(await refused(t, token, 'update_task', { task_id: 't-now', append_note: 'x'.repeat(3980) })).toMatch(/too full[\s\S]*add_task_note/);
    later();
    await read(t, token, 'update_task', { task_id: 't-now', due_date: null });
    expect(await task(t, ana, 't-now')).toMatchObject({ title: 'Task t-now', subtasks: before.subtasks });
    expect(await task(t, ana, 't-now')).not.toHaveProperty('dueDate');
    expect(await task(t, ana, 't-now')).not.toHaveProperty('dueTime');
    expect(await task(t, ana, 't-now')).not.toHaveProperty('repeat');
    expect(await refused(t, token, 'update_task', { task_id: 't-now', due_time: '10:00' })).toMatch(/needs a day/);
    expect(await refused(t, token, 'update_task', { task_id: 't-now', due_date: null, repeat: 'daily' })).toMatch(/can’t have/);
    await read(t, token, 'update_task', { task_id: 't-now', repeat: 'weekly:5' });
    expect((await task(t, ana, 't-now'))!.dueDate, 'a repeat starts on the first day that fits').toBe('2027-01-01');
    // There is no way to replace a note.
    expect((await call(t, token, 'update_task', { task_id: 't-now', note: 'x' })).error.code).toBe(-32602);
    expect(await refused(t, token, 'update_task', { task_id: 'none', title: 'x' })).toMatch(/no task/);
    expect(await refused(t, token, 'update_task', { task_id: 't-now', title: ' ' })).toMatch(/empty/);

    await t.mutation(api.workspace.upsertSpace, { sessionToken: ana.sessionToken, id: 'work', name: 'Kerja', accent: 'cobalt', motif: 'arch', createdAt: 1 });
    expect((await read(t, token, 'update_task', { task_id: 't-now', space_id: 'work' })).task.space_id).toBe('work');
  });

  test('steps: added at the end or on top, never twice, ticked, and 50 at most', async () => {
    const { t, ana, token } = await ready();
    const titles = async () => ((await task(t, ana, 't-now'))!.subtasks as { title: string }[]).map((s) => s.title);
    const added = await read(t, token, 'add_subtasks', { task_id: 't-now', titles: ['Satu', 'pack', 'Dua', 'satu'] });
    expect([added.added.map((s: { title: string }) => s.title), await titles()]).toEqual([['Satu', 'Dua'], ['Pack', 'Satu', 'Dua']]);
    later();
    await read(t, token, 'add_subtasks', { task_id: 't-now', titles: ['Mulai', 'Lanjut'], mark_first_as_next: true });
    expect(await titles()).toEqual(['Mulai', 'Lanjut', 'Pack', 'Satu', 'Dua']);
    expect(await read(t, token, 'add_subtasks', { task_id: 't-now', titles: ['MULAI'] })).toMatchObject({ changed: false });
    expect(await refused(t, token, 'add_subtasks', { task_id: 't-now', titles: Array.from({ length: 46 }, (_, i) => `n${i}`) })).toMatch(/holds 50/);

    later();
    const ticked = await read(t, token, 'set_subtask_done', { task_id: 't-now', subtask_id: added.added[0].id, done: true });
    expect(ticked).toMatchObject({ subtask: { title: 'Satu', done: true }, subtasks_left: 3 });
    expect(await read(t, token, 'set_subtask_done', { task_id: 't-now', subtask_id: added.added[0].id, done: true })).toMatchObject({ already_done: true });
    later(3 * 60_000);
    expect(await read(t, token, 'set_subtask_done', { task_id: 't-now', subtask_id: added.added[0].id, done: true })).toMatchObject({ changed: false });
    expect(await refused(t, token, 'set_subtask_done', { task_id: 't-now', subtask_id: 'none', done: true })).toMatch(/no sub-task/);
  });

  test('done, with the next one of a task that repeats, and both taken back', async () => {
    const { t, ana, token } = await ready();
    const before = (await task(t, ana, 't-now'))!;
    const got = await read(t, token, 'complete_task', { task_id: 't-now', done: true });
    expect(got.next_task).toMatchObject({ id: 't-now-r20261231', due_date: '2026-12-31' });
    expect(await task(t, ana, 't-now')).toMatchObject({ done: true, doneAt: expect.any(Number) });
    later();
    await read(t, token, 'undo_last_change');
    expect(await task(t, ana, 't-now')).toEqual(before);
    expect(await task(t, ana, 't-now-r20261231')).toBeUndefined();

    // The next one was worked on: it stays when the tick is taken back.
    later();
    const again = await read(t, token, 'complete_task', { task_id: 't-now', done: true });
    await save(t, ana, 't-now-r20261231', { dueDate: '2026-12-31', repeat: 'daily', note: 'mine' });
    expect((await undo(t, ana, again.action_id)).undone).toHaveLength(1);
    expect([(await task(t, ana, 't-now'))!.done, (await task(t, ana, 't-now-r20261231'))!.note]).toEqual([false, 'mine']);

    // Opening one again, and undoing that.
    later();
    const ticked = (await task(t, ana, 't-done'))!;
    expect(ticked.doneAt).toEqual(expect.any(Number));
    expect((await read(t, token, 'complete_task', { task_id: 't-done', done: false })).task.status).toBe('open');
    expect(await task(t, ana, 't-done')).not.toHaveProperty('doneAt');
    await read(t, token, 'undo_last_change');
    expect(await task(t, ana, 't-done')).toEqual(ticked);
  });
});

describe('taking it back', () => {
  test('each change exactly, newest first, by Claude or in the app', async () => {
    const { t, ana, token } = await ready();
    const before = (await task(t, ana, 't-now'))!;
    const ids: string[] = [];
    for (const [name, args] of [
      ['update_task', { task_id: 't-now', title: 'Other', due_date: null, important: true }], ['update_task', { task_id: 't-now', append_note: 'More', due_date: '2027-02-02' }],
      ['add_subtasks', { task_id: 't-now', titles: ['a', 'b'], mark_first_as_next: true }], ['set_subtask_done', { task_id: 't-now', subtask_id: 's', done: false }],
    ] as const) { later(); ids.push((await read(t, token, name, args)).action_id); }
    // An earlier one can't be taken out from under the later ones.
    expect(await refused(t, token, 'undo_last_change', { action_id: ids[0] })).toMatch(/Undo the later change first/);
    later();
    expect((await call(t, token, 'undo_last_change')).result.content[0].text).toMatch(/^Undone \(set_subtask_done\)/);
    expect((await undo(t, ana, ids[2])).undone).toEqual([{ id: 't-now', title: 'Other' }]);
    expect((await undo(t, ana, ids[1])).undone).toHaveLength(1);
    await read(t, token, 'undo_last_change', { action_id: ids[0] });
    expect(await task(t, ana, 't-now')).toEqual(before);
    expect(await refused(t, token, 'undo_last_change', { action_id: ids[0] })).toMatch(/already undone/);
    expect(await refused(t, token, 'undo_last_change')).toMatch(/nothing to undo/);
    expect((await undo(t, ana, ids[0]))).toEqual({ undone: [], kept: [] });
  });

  test('what the person changed since is never overwritten', async () => {
    const { t, ana, token } = await ready();
    const { action_id: id } = await read(t, token, 'update_task', { task_id: 't-any', title: 'By Claude' });
    later();
    await save(t, ana, 't-any', { title: 'By Claude', note: 'my own words' });
    expect(await undo(t, ana, id)).toEqual({ undone: [], kept: [{ id: 't-any', title: 'By Claude', spaceId: ana.spaceId, why: 'changed' }] });
    expect(await refused(t, token, 'undo_last_change')).toMatch(/the user changed it afterwards/);
    expect(await task(t, ana, 't-any')).toMatchObject({ title: 'By Claude', note: 'my own words' });
    // Saving the same again isn't a change.
    const { action_id: next } = await read(t, token, 'update_task', { task_id: 't-far', title: 'Task far' });
    await save(t, ana, 't-far', { title: 'Task far', dueDate: '2027-02-01' });
    expect((await undo(t, ana, next)).undone).toHaveLength(1);
  });

  test('a whole call at once, except what was touched, and with its notes', async () => {
    const { t, ana, token } = await ready();
    const made = await read(t, token, 'create_tasks', { tasks: ['A', 'B', 'C'].map((title) => ({ space_id: ana.spaceId, title })) });
    const [a, b, c] = made.tasks.map((x: { id: string }) => x.id);
    later();
    await save(t, ana, b, { title: 'B with my words' });
    await call(t, token, 'add_task_note', { task_id: a, kind: 'plan', body: 'x' });
    const done = await undo(t, ana, made.action_id);
    expect([done.undone.map((x) => x.id), done.kept]).toEqual([[a, c], [{ id: b, title: 'B', spaceId: ana.spaceId, why: 'changed' }]]);
    expect((await tasks(t, ana)).map((r) => r.clientId).filter((id) => [a, b, c].includes(id))).toEqual([b]);
    expect((await t.run((ctx) => ctx.db.query('taskNotes').collect())).map((n) => n.deletedWithTask)).toEqual([true]);
    // Undoing the undo: what went comes back as it was, and can be undone again.
    const back = () => t.mutation(api.claudeActions.putBack, { sessionToken: ana.sessionToken, id: made.action_id });
    const budi = await makeUser(t, 'budi');
    expect(await t.mutation(api.claudeActions.putBack, { sessionToken: budi.sessionToken, id: made.action_id })).toBe(0);
    expect([await back(), await back()]).toEqual([2, 0]);
    expect(await task(t, ana, a)).toMatchObject({ title: 'A', claudeNotes: 1, byClaude: { name: 'Claude' } });
    expect((await undo(t, ana, made.action_id)).undone.map((x) => x.id)).toEqual([a, c]);
    // Like any deleted task: a late save doesn't bring it back, restoring a backup does.
    await save(t, ana, a, { title: 'A' });
    expect(await task(t, ana, a)).toBeUndefined();
    await save(t, ana, a, { title: 'A', restore: true });
    expect(await task(t, ana, a)).toMatchObject({ title: 'A', claudeNotes: 1 });
  });

  test('a note, and the list in Settings with one line for each call', async () => {
    const { t, ana, token } = await ready();
    const own = { sessionToken: ana.sessionToken };
    await t.run(async (ctx) => { const [c] = await ctx.db.query('mcpConnections').collect(); await ctx.db.insert('taskNotes', { ownerId: ana.userId, taskId: 't-any', spaceId: ana.spaceId, kind: 'plan', title: 'From before', body: 'x', author: 'claude', connectionId: c._id, clientName: 'Claude', createdAt: NOW - 1000 }); });
    await call(t, token, 'add_task_note', { task_id: 't-now', kind: 'plan', body: 'x' });
    later();
    await read(t, token, 'create_tasks', { tasks: ['A', 'B'].map((title) => ({ space_id: ana.spaceId, title })) });
    later();
    await read(t, token, 'update_task', { task_id: 't-now', due_date: '2027-01-05', title: 'New' });
    const list = async () => (await t.query(api.claudeActions.recent, own))!;
    expect(await list()).toMatchObject([
      { tool: 'update_task', title: 'New', fields: ['title', 'dueDate'], undoable: true }, { tool: 'create_tasks', count: 2, title: 'A' },
      { tool: 'add_task_note', targetId: 't-now', undoable: true }, { tool: 'add_task_note', targetId: 't-any', undoable: false },
    ]);
    expect((await undo(t, ana, (await list())[2].id)).undone).toHaveLength(1);
    expect((await task(t, ana, 't-now'))!.claudeNotes).toBeUndefined();
    expect((await list())[2]).toMatchObject({ undone: true, undoable: false });

    const news = (since: number) => t.query(api.claudeActions.news, { ...own, since });
    expect((await news(NOW + 2500))!.lines.map((x) => x.tool)).toEqual(['update_task', 'create_tasks']);
    const [{ id }] = (await t.query(api.mcpAuth.status, own))!.connections;
    await t.mutation(api.mcpAuth.disconnect, { ...own, id: id as never });
    expect(await news(0)).toBeNull();

    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    await t.mutation(internal.claudeActions.clean, {});
    expect(await actions(t)).toEqual([]);
  });
});

describe('what the person allows', () => {
  test('each kind of change can be turned off, and finishing tasks is off to begin with', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const { access_token: token } = await connect(t, ana);
    const status = async () => (await t.query(api.mcpAuth.status, { sessionToken: ana.sessionToken }))!.may;
    expect(await status()).toEqual({ createTasks: true, changeTasks: true, finishTasks: false, writeThoughts: true, addCards: true, planDay: true, suggestContext: true });
    const before = await tasks(t, ana);
    expect(await refused(t, token, 'complete_task', { task_id: 't-now', done: true })).toMatch(/turned this off in beRuang: Settings > Claude > "Mark tasks as done \/ Menandai tugas selesai"/);
    await may(t, ana, 'createTasks', false);
    await may(t, ana, 'changeTasks', false);
    await may(t, ana, 'role', true);
    expect(await status()).toMatchObject({ createTasks: false, changeTasks: false, writeThoughts: true });
    for (const [name, args] of [['create_tasks', { tasks: [{ space_id: ana.spaceId, title: 'x' }] }], ['update_task', { task_id: 't-now', title: 'x' }], ['add_subtasks', { task_id: 't-now', titles: ['x'] }], ['set_subtask_done', { task_id: 't-now', subtask_id: 's', done: false }]] as const) {
      expect(await refused(t, token, name, args)).toMatch(/turned this off/);
    }
    expect(await tasks(t, ana)).toEqual(before);
    await may(t, ana, 'finishTasks', true);
    expect((await read(t, token, 'complete_task', { task_id: 't-any', done: true })).changed).toBeUndefined();
    expect((await task(t, ana, 't-any'))!.done).toBe(true);
  });

  test('nobody changes anything of someone else, not even as a guest in their space', async () => {
    const { t, ana, token: anas } = await ready();
    const budi = await makeUser(t, 'budi');
    await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 }));
    const { action_id: hers } = await read(t, anas, 'create_tasks', { tasks: [{ space_id: ana.spaceId, title: 'Hers', dedupe_key: 'mail-1' }] });
    const { access_token: token } = await connect(t, budi);
    await may(t, budi, 'finishTasks', true);
    await save(t, budi, 'mine', { title: 'Mine' });
    const before = await tasks(t, ana);
    for (const [name, args] of [
      ['create_tasks', { tasks: [{ space_id: ana.spaceId, title: 'x' }] }], ['update_task', { task_id: 't-now', title: 'x' }], ['update_task', { task_id: 'mine', space_id: ana.spaceId }], ['add_subtasks', { task_id: 't-now', titles: ['x'] }],
      ['set_subtask_done', { task_id: 't-now', subtask_id: 's', done: false }], ['complete_task', { task_id: 't-now', done: true }], ['undo_last_change', {}], ['undo_last_change', { action_id: hers }], ['undo_last_change', { action_id: 'made-up' }],
    ] as const) expect(await refused(t, token, name, args), name).not.toMatch(/Hers|Task t-|space-ana secret/);
    const own = await read(t, token, 'create_tasks', { tasks: [{ space_id: budi.spaceId, title: 'Not hers', dedupe_key: 'mail-1' }] });
    expect(own.created, 'the same key of someone else is another key').toBe(1);
    expect(await undo(t, budi, hers)).toEqual({ undone: [], kept: [] });
    expect([await tasks(t, ana), (await t.query(api.claudeActions.recent, { sessionToken: budi.sessionToken }))!.length]).toEqual([before, 1]);
    // A guest sees where a task came from, but not that Claude made it.
    const seen = (await t.query(api.workspaceRows.todos, { sessionToken: budi.sessionToken }))!.rows.find((r) => r.title === 'Hers')!;
    expect(seen.byClaude).toBeUndefined();
    // Someone else's connection of the same person can't undo it either.
    const { access_token: second } = await connect(t, ana);
    expect(await refused(t, second, 'undo_last_change', { action_id: hers })).toMatch(/made no change/);
  });

  test('Claude names the switches the way Settings does', () => {
    for (const [ability, name] of Object.entries(NAMES)) expect(name).toBe(`${translations.en[`claude.may.${ability}` as 'claude.may.planDay']} / ${translations.id[`claude.may.${ability}` as 'claude.may.planDay']}`);
  });

  test('240 changes an hour', async () => {
    const { t, token } = await ready();
    for (let i = 0; i < 240; i++) { if (i % 60 === 0) later(61_000); await call(t, token, 'update_task', { task_id: 't-any', title: `n${i}` }); }
    expect(await refused(t, token, 'update_task', { task_id: 't-any', title: 'more' })).toMatch(/Try again in/);
    expect((await read(t, token, 'get_task', { task_id: 't-any' })).task.title).toBe('n239');
  });

  test('the tools say what they do to what is there, so that Claude can ask first', async () => {
    const { t, token } = await ready();
    const { result } = await (await ask(t, token, 'tools/list')).json();
    const hint = Object.fromEntries(result.tools.map((x: { name: string; annotations: { readOnlyHint: boolean; destructiveHint?: boolean } }) => [x.name, x.annotations.readOnlyHint ? 'reads' : x.annotations.destructiveHint ? 'changes' : 'adds']));
    expect(hint).toMatchObject({ get_task: 'reads', add_task_note: 'adds', create_tasks: 'adds', add_subtasks: 'adds', update_task: 'changes', set_subtask_done: 'changes', complete_task: 'changes', set_day_plan: 'changes', get_week: 'reads', undo_last_change: 'changes' });
    const update = result.tools.find((x: { name: string }) => x.name === 'update_task').inputSchema;
    expect([update.properties.due_date.type, update.required, update.additionalProperties]).toEqual([['string', 'null'], ['task_id'], false]);
    const one = result.tools.find((x: { name: string }) => x.name === 'create_tasks').inputSchema.properties.tasks;
    expect([one.type, one.maxItems, one.items.required, one.items.properties.source.required]).toEqual(['array', 20, ['space_id', 'title'], ['label']]);
    for (const x of result.tools) expect(JSON.stringify(x.inputSchema)).not.toMatch(/"(fields|nullable)"/);
  });
});

describe('an open tab', () => {
  const edit = (changed: string[], was: { notes?: string[]; subtasks?: { id: string; title: string; done: boolean }[] } = {}) => ({ changed, notes: was.notes ?? [''], subtasks: was.subtasks ?? [] });

  test('saves only what was changed in it: Claude’s date and steps stay', async () => {
    const { t, ana, token } = await ready();
    const old = [{ id: 's', title: 'Pack', done: true }];
    await read(t, token, 'update_task', { task_id: 't-now', due_date: '2027-01-08', append_note: 'By Claude' });
    await read(t, token, 'add_subtasks', { task_id: 't-now', titles: ['Step'] });
    const { note } = (await task(t, ana, 't-now')) as { note: string };
    const was = note.split('\n\n[Claude')[0];
    // The tab still has the old date, the old note and the old steps.
    await save(t, ana, 't-now', { dueDate: '2026-12-30', dueTime: '15:00', repeat: 'daily', note: `${was} and what I typed`, subtasks: [{ ...old[0], title: 'Pack all' }], edit: edit(['note', 'subtasks'], { notes: [was], subtasks: old }) });
    const row = (await task(t, ana, 't-now'))!;
    expect(row).toMatchObject({ dueDate: '2027-01-08', dueTime: '15:00', linkedNoteId: 'th-1' });
    expect(row.note).toBe(`${was} and what I typed\n\n[Claude, 30 Dec 2026]\nBy Claude`);
    expect((row.subtasks as { title: string }[]).map((s) => s.title)).toEqual(['Pack all', 'Step']);
    // A tab from before this sends everything, as it always did.
    await save(t, ana, 't-now', { title: 'Old tab' });
    expect(await task(t, ana, 't-now')).not.toHaveProperty('dueDate');
  });

  test('a tick remembers when, and a guest’s space can’t be left with it', async () => {
    const { t, ana } = await ready();
    await save(t, ana, 't-any', { done: true, edit: edit(['done']) });
    expect(await task(t, ana, 't-any')).toMatchObject({ done: true, doneAt: Date.now() });
    later();
    await save(t, ana, 't-any', { title: 'Renamed', done: false, edit: edit(['title']) });
    expect(await task(t, ana, 't-any')).toMatchObject({ title: 'Renamed', done: true, doneAt: Date.now() - 1000, updatedAt: Date.now() });
    await save(t, ana, 't-any', { done: false, edit: edit(['done']) });
    expect(await task(t, ana, 't-any')).not.toHaveProperty('doneAt');
  });
});

test('the first connection turns the news in the app on', async () => {
  const t = start();
  const ana = await makeUser(t, 'ana');
  await open(t, ana);
  const has = async () => (await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken })).user!.hasClaude;
  expect(await has()).toBe(false);
  await connect(t, ana);
  expect(await has()).toBe(true);
});
