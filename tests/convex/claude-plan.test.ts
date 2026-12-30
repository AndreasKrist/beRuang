import { describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { ask, BEFORE, call, connect, fill, read } from './claudeFixture';
import { makeUser, start, type T, type User } from './helpers';

/* The plan of a day, the look back at a week, and what Claude's own menu offers. docs/claude-connector.md */

const [TODAY, TOMORROW] = ['2026-12-30', '2026-12-31'];
const DAY = 86_400_000;
const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const refused = async (t: T, token: string, name: string, args: object = {}): Promise<string> => {
  const { result, error } = await call(t, token, name, args);
  expect(result?.isError, `${name}: ${JSON.stringify(error ?? result)}`).toBe(true);
  return result.content[0].text;
};
const plan = (t: T, who: User, day = TODAY) => t.query(api.dayPlans.forDay, { sessionToken: who.sessionToken, day });
const undo = (t: T, who: User, id: string) => t.mutation(api.claudeActions.undo, { sessionToken: who.sessionToken, id: id as never });
const back = (t: T, who: User, id: string) => t.mutation(api.claudeActions.putBack, { sessionToken: who.sessionToken, id: id as never });
const steps = (...texts: string[]) => texts.map((text) => ({ text }));

async function ready(scope?: string) {
  const t = start();
  const ana = await makeUser(t, 'ana');
  await fill(t, ana);
  const { access_token: token } = await connect(t, ana, scope);
  later();
  return { t, ana, token };
}

describe('the plan of a day', () => {
  test('is saved for today or tomorrow, shown to the person, and read back with how its tasks are', async () => {
    const { t, ana, token } = await ready();
    expect(await read(t, token, 'get_day_plan')).toEqual({ day: TODAY, today: TODAY, has_plan: false });
    const items = [{ text: ' Write\nthe report ', task_id: 't-now', start: '15:00', end: '16:00', note: 'Before the call' }, { text: 'Walk' }];
    const saved = await read(t, token, 'set_day_plan', { day: TODAY, summary: 'One big thing', items });
    expect(saved).toMatchObject({ day: TODAY, steps: 2, replaced_earlier_plan: false });
    expect(await plan(t, ana)).toEqual({ day: TODAY, summary: 'One big thing', clientName: 'Claude', actionId: saved.action_id, updatedAt: expect.any(Number), items: [{ text: 'Write the report', taskId: 't-now', start: '15:00', end: '16:00', note: 'Before the call' }, { text: 'Walk' }] });
    expect(await read(t, token, 'get_day_plan')).toMatchObject({ has_plan: true, items: [{ task: 'Task t-now', task_id: 't-now', status: 'open' }, { text: 'Walk' }] });
    await t.run(async (ctx) => { for (const row of await ctx.db.query('todos').collect()) if (row.clientId === 't-now') await ctx.db.patch(row._id, { done: true }); });
    const { result } = await call(t, token, 'get_day_plan', { day: TODAY });
    expect(result.content[0].text).toContain('1. 15:00–16:00 **Write the report**\n   Task: Task t-now · done (task id: t-now)\n   Before the call\n2. **Walk**');
    await read(t, token, 'set_day_plan', { day: TOMORROW, items: steps('Rest') });
    expect((await plan(t, ana, TOMORROW))!.items).toEqual(steps('Rest'));
    expect((await plan(t, ana))!.items).toHaveLength(2);
    expect((await t.query(api.claudeActions.recent, { sessionToken: ana.sessionToken }))!.map((l) => [l.tool, l.title, l.undoable])).toEqual([['set_day_plan', TOMORROW, true], ['set_day_plan', TODAY, true]]);
    expect((await read(t, token, 'get_day_plan', { day: TOMORROW })).has_plan).toBe(true);
  });

  test('wrong ones are explained and change nothing', async () => {
    const { t, ana, token } = await ready();
    for (const day of ['2026-12-29', '2027-01-01', 'today']) expect(await refused(t, token, 'set_day_plan', { day, items: steps('x') })).toMatch(/today \(2026-12-30\) or tomorrow \(2026-12-31\)/);
    const wrong = (item: object) => refused(t, token, 'set_day_plan', { day: TODAY, items: [{ text: 'ok' }, { text: 'x', ...item }] });
    expect(await wrong({ text: '​' })).toMatch(/Step 2 has no text/);
    expect(await wrong({ start: '25:00' })).toMatch(/not a time/);
    expect(await wrong({ end: '10:00' })).toMatch(/needs a start/);
    expect(await wrong({ start: '10:00', end: '10:00' })).toMatch(/earlier/);
    expect(await wrong({ task_id: 'none' })).toMatch(/no task with the id/);
    for (const args of [{ day: TODAY, items: [] }, { day: TODAY, items: steps(...Array(13).fill('x')) }, { day: TODAY, items: steps('x'), summary: 'x'.repeat(501) }, { items: steps('x') }]) expect((await call(t, token, 'set_day_plan', args)).error.code).toBe(-32602);
    expect(await refused(t, token, 'get_day_plan', { day: '30 Dec' })).toMatch(/not a date/);
    expect(await plan(t, ana)).toBeNull();
    await t.mutation(api.mcpAuth.setMay, { sessionToken: ana.sessionToken, ability: 'planDay', on: false });
    expect(await refused(t, token, 'set_day_plan', { day: TODAY, items: steps('x') })).toMatch(/turned this off.*Menulis rencana hari/);
  });

  test('a new one takes the place of the last, and undoing goes back one at a time', async () => {
    const { t, ana, token } = await ready();
    const one = await read(t, token, 'set_day_plan', { day: TODAY, items: steps('One') });
    const first = await plan(t, ana);
    later();
    const two = await read(t, token, 'set_day_plan', { day: TODAY, items: steps('Two') });
    expect(two.replaced_earlier_plan).toBe(true);
    expect((await undo(t, ana, one.action_id)).kept).toMatchObject([{ why: 'newer' }]);
    expect((await undo(t, ana, two.action_id)).undone).toEqual([{ id: TODAY, title: TODAY }]);
    expect(await plan(t, ana)).toEqual(first);
    expect([await back(t, ana, two.action_id), await back(t, ana, two.action_id)]).toEqual([1, 0]);
    expect((await plan(t, ana))!.items).toEqual(steps('Two'));
    await read(t, token, 'undo_last_change');
    await read(t, token, 'undo_last_change');
    expect(await plan(t, ana)).toBeNull();
    expect(await t.run((ctx) => ctx.db.query('dayPlans').collect())).toEqual([]);

    // Another plan since then stays.
    later(3 * 60_000);
    await read(t, token, 'set_day_plan', { day: TODAY, items: steps('Three') });
    expect(await back(t, ana, two.action_id)).toBe(0);
    expect((await plan(t, ana))!.items).toEqual(steps('Three'));
  });

  test('the person can take it away and back, and Claude then sees none', async () => {
    const { t, ana, token } = await ready();
    const { action_id: action } = await read(t, token, 'set_day_plan', { day: TODAY, items: steps('One') });
    const away = (removed: boolean, who = ana) => t.mutation(api.dayPlans.setRemoved, { sessionToken: who.sessionToken, day: TODAY, removed });
    await away(true);
    expect(await plan(t, ana)).toBeNull();
    expect(await read(t, token, 'get_day_plan')).toMatchObject({ has_plan: false });
    expect((await undo(t, ana, action)).kept).toMatchObject([{ why: 'gone' }]);
    await away(false);
    expect((await plan(t, ana))!.items).toEqual(steps('One'));
    await away(true);
    later();
    const next = await read(t, token, 'set_day_plan', { day: TODAY, items: steps('Two') });
    expect(next.replaced_earlier_plan).toBe(false);
    expect((await undo(t, ana, next.action_id)).undone).toHaveLength(1);
    expect(await plan(t, ana)).toBeNull();
  });

  test('is only for its owner, and goes after 30 days or with the account', async () => {
    const { t, ana, token } = await ready();
    const budi = await makeUser(t, 'budi');
    await fill(t, budi);
    const { access_token: other } = await connect(t, budi);
    const { action_id: action } = await read(t, token, 'set_day_plan', { day: TODAY, items: steps('Private') });
    expect(await plan(t, budi)).toBeNull();
    expect((await undo(t, budi, action)).undone).toEqual([]);
    await t.mutation(api.dayPlans.setRemoved, { sessionToken: budi.sessionToken, day: TODAY, removed: true });
    expect(await read(t, other, 'get_day_plan')).toMatchObject({ has_plan: false });
    await read(t, other, 'set_day_plan', { day: TODAY, items: steps('His') });
    expect((await plan(t, ana))!.items).toEqual(steps('Private'));
    // A task of someone else is no task here.
    await t.run(async (ctx) => { for (const row of await ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', budi.userId)).collect()) if (row.clientId === 't-any') await ctx.db.patch(row._id, { clientId: 'only-his' }); });
    later();
    expect(await refused(t, token, 'set_day_plan', { day: TODAY, items: [{ text: 'x', task_id: 'only-his' }] })).toMatch(/no task/);

    vi.setSystemTime(Date.now() + 30 * DAY);
    await t.mutation(internal.claudeActions.clean, {});
    expect(await t.run((ctx) => ctx.db.query('dayPlans').collect())).toHaveLength(2);
    vi.setSystemTime(Date.now() + DAY);
    await t.mutation(internal.claudeActions.clean, {});
    expect(await t.run((ctx) => ctx.db.query('dayPlans').collect())).toEqual([]);
  });
});

describe('looking back at the week', () => {
  test('has what was done, what is late, what comes and what nobody touched', async () => {
    const { t, ana, token } = await ready();
    const set = (id: string, fields: object) => t.run(async (ctx) => { for (const row of await ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', ana.userId)).collect()) if (row.clientId === id) await ctx.db.patch(row._id, fields); });
    await set('t-done', { doneAt: Date.now() - 2 * DAY });
    await set('t-any', { updatedAt: Date.now() - 20 * DAY });
    await set('t-far', { updatedAt: Date.now() - 15 * DAY, spaceId: 'elsewhere' });
    await t.mutation(api.workspace.upsertTodo, { sessionToken: ana.sessionToken, spaceId: ana.spaceId, id: 't-older', title: 'Long done', done: true, priority: 'medium', createdAt: 1 });
    await set('t-older', { doneAt: Date.now() - 8 * DAY });
    const week = await read(t, token, 'get_week');
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    expect([week.today, week.from, week.to]).toEqual([TODAY, '2026-12-23', '2027-01-06']);
    expect([ids(week.done), ids(week.overdue), ids(week.next_7_days), ids(week.unchanged_14_days)]).toEqual([['t-done'], ['t-late'], ['t-now', 't-next'], ['t-any', 't-far']]);
    expect(week.done[0]).toMatchObject({ done_on: '2026-12-28', title: 'Task t-done' });
    expect(week.unchanged_14_days[0]).toMatchObject({ last_change: '2026-12-10' });
    expect(ids(week.recent_thoughts)).toEqual(['th-2', 'th-1']);
    const here = await read(t, token, 'get_week', { space_id: ana.spaceId });
    expect([ids(here.unchanged_14_days), ids(here.overdue), here.recent_thoughts.length]).toEqual([['t-any'], ['t-late'], 2]);
    expect(await refused(t, token, 'get_week', { space_id: 'elsewhere' })).toMatch(/no space/);

    // From before changes had a time of their own: when it was made counts.
    vi.setSystemTime(Date.now() + 16 * DAY);
    await t.run(async (ctx) => { for (const row of await ctx.db.query('sessions').collect()) await ctx.db.patch(row._id, { expiresAt: Date.now() + DAY }); });
    const { access_token: again } = await connect(t, ana);
    await set('t-now', { updatedAt: undefined });
    expect(ids((await read(t, again, 'get_week')).unchanged_14_days)[0]).toBe('t-now');
  });

  test('stays short, says when there is more, and never shows someone else’s', async () => {
    const { t, ana, token } = await ready();
    const budi = await makeUser(t, 'budi');
    await fill(t, budi);
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) for (const [kind, fields] of Object.entries({ late: { dueDate: '2026-12-20' }, soon: { dueDate: '2027-01-02' }, still: { updatedAt: Date.now() - 20 * DAY }, done: { done: true, doneAt: Date.now() - i * 1000 } }))
        await ctx.db.insert('todos', { ownerId: ana.userId, spaceId: ana.spaceId, clientId: `${kind}-${i}`, title: `${kind} ${i} ${'long '.repeat(40)}`, done: false, priority: 'medium', note: 'x'.repeat(500), createdAt: 1, updatedAt: Date.now(), ...fields });
    });
    const { result } = await call(t, token, 'get_week');
    const week = result.structuredContent;
    expect([week.done.length, week.overdue.length, week.next_7_days.length, week.unchanged_14_days.length]).toEqual([25, 15, 20, 15]);
    expect([week.more_done, week.more_overdue, week.more_next, week.more_unchanged]).toEqual([true, true, true, true]);
    expect(week.done[0].id).toBe('done-0');
    expect(JSON.stringify(week).length).toBeLessThanOrEqual(20_000);
    expect(result.content[0].text.length).toBeLessThanOrEqual(20_000);
    expect(JSON.stringify(week)).not.toContain(budi.spaceId);
  });
});

describe('Claude’s own menu', () => {
  test('every prompt is there in both languages, short enough, and only uses tools that exist', async () => {
    const { t, ana, token } = await ready();
    const { result: { prompts } } = await (await ask(t, token, 'prompts/list')).json();
    expect(prompts.map((p: { name: string }) => p.name)).toEqual(['rencana_hari', 'apa_sekarang', 'siapkan_tugas', 'pecah_tugas', 'lanjutkan_tugas', 'prompt_claude_code', 'request_jadi_tugas', 'review_mingguan']);
    const { result: { tools } } = await (await ask(t, token, 'tools/list')).json();
    const known = new Set(tools.map((x: { name: string }) => x.name));
    const uses: Record<string, string[]> = {
      rencana_hari: ['get_today', 'get_context', 'set_day_plan'], apa_sekarang: ['get_today', 'get_day_plan'], siapkan_tugas: ['get_task', 'add_task_note', 'add_subtasks'], pecah_tugas: ['get_task', 'add_subtasks'],
      lanjutkan_tugas: ['get_task', 'get_context', 'add_task_note'], prompt_claude_code: ['get_task', 'get_context', 'save_prompt'], request_jadi_tugas: ['create_tasks'], review_mingguan: ['get_week', 'update_task', 'create_thought'],
    };
    for (const lang of ['en', 'id'] as const) {
      await t.run((ctx) => ctx.db.patch(ctx.db.normalizeId('users', ana.userId)!, { language: lang }));
      for (const { name, arguments: wants } of prompts) {
        const args = wants?.some((a: { required: boolean }) => a.required) ? { task_id: 't-now' } : {};
        const { result } = await (await ask(t, token, 'prompts/get', { name, arguments: args })).json();
        const text: string = result.messages[0].content.text;
        expect(text.length, name).toBeLessThan(10_000);
        for (const tool of uses[name]) { expect(text, `${name} ${lang}`).toContain(tool); expect(known.has(tool), tool).toBe(true); }
        if (args.task_id) expect(text).toContain('"Task t-now" (id: t-now)');
        expect(/\b(aku|jangan|lalu)\b/i.test(text), `${name} in ${lang}`).toBe(lang === 'id');
      }
    }
    for (const name of ['pecah_tugas', 'prompt_claude_code']) {
      expect((await (await ask(t, token, 'prompts/get', { name })).json()).error.code).toBe(-32602);
      expect((await (await ask(t, token, 'prompts/get', { name, arguments: { task_id: 'none' } })).json()).error.message).toMatch(/no task/);
    }
  });

  test('a connection from before reads the plan and the week, and is told how to write one', async () => {
    const { t, token } = await ready(BEFORE);
    expect(await read(t, token, 'get_day_plan')).toMatchObject({ has_plan: false });
    expect((await read(t, token, 'get_week')).overdue).toHaveLength(1);
    expect(await refused(t, token, 'set_day_plan', { day: TODAY, items: steps('x') })).toMatch(/Perbarui izin/);
  });
});
