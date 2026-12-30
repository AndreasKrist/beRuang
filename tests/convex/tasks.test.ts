import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { buildMorning } from '../../convex/morningMail';
import { declarations, validateTool, type Tool } from '../../convex/bearTools';
import { fixture } from './bearFixture';
import { makeUser, start, type T, type User } from './helpers';

/** Monday 4 January 2027, seven in the evening in Jakarta. */
const NOW = Date.parse('2027-01-04T12:00:00Z');
let mails: { to: string[]; subject: string; text: string; html: string }[] = [];
let answer = 200;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mails = [];
  answer = 200;
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body))); return new Response('{}', { status: answer }); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const todo = (u: User, id: string, extra: object = {}) => ({ sessionToken: u.sessionToken, id, spaceId: u.spaceId, title: id, done: false, priority: 'medium' as const, createdAt: 1, today: '2027-01-04', ...extra });
const save = (t: T, u: User, id: string, extra?: object) => t.mutation(api.workspace.upsertTodo, todo(u, id, extra));
const all = async (t: T, u: User) => Object.fromEntries((await t.query(api.workspaceRows.todos, { sessionToken: u.sessionToken }))!.rows.map((r) => [r.id, r]));

describe('tasks that repeat', () => {
  const gym = { dueDate: '2027-01-04', dueTime: '18:00', repeat: 'weekly:1', note: 'bring water', subtasks: [{ id: 's1', title: 'pack', done: true }] };
  test('a tick makes the next one, once, and taking it back takes the next one away', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await save(t, ana, 'gym', gym);
    await save(t, ana, 'gym', { ...gym, done: true });
    await save(t, ana, 'gym', { ...gym, done: true, note: 'again' });
    let rows = await all(t, ana);
    expect(Object.keys(rows).sort()).toEqual(['gym', 'gym-r20270111']);
    expect(rows['gym-r20270111']).toMatchObject({ title: 'gym', done: false, dueDate: '2027-01-11', dueTime: '18:00', repeat: 'weekly:1', note: 'bring water', subtasks: [{ id: 's1', title: 'pack', done: false }] });

    await save(t, ana, 'gym', gym);
    expect(Object.keys(await all(t, ana))).toEqual(['gym']);
    await save(t, ana, 'gym', { ...gym, done: true });
    // One that was worked on stays.
    await save(t, ana, 'gym-r20270111', { ...gym, title: 'gym', dueDate: '2027-01-11', done: true });
    await save(t, ana, 'gym', gym);
    rows = await all(t, ana);
    expect(Object.keys(rows).sort()).toEqual(['gym', 'gym-r20270111', 'gym-r20270118']);
  });

  test('a time, a repeat and a sub-task are checked, and a strange day of someone’s clock is not believed', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await save(t, ana, 'a', { dueDate: '2027-01-05', dueTime: '25:00', repeat: 'yearly' });
    await save(t, ana, 'b', { dueTime: '10:00', repeat: 'daily' });
    await save(t, ana, 'c', { dueDate: '2027-01-04', repeat: 'daily' });
    await save(t, ana, 'c', { dueDate: '2027-01-04', repeat: 'daily', done: true, today: '2099-01-01' });
    const rows = await all(t, ana);
    expect([rows.a.dueTime, rows.a.repeat, rows.b.dueTime, rows.b.repeat]).toEqual([undefined, undefined, undefined, undefined]);
    expect(rows['c-r20270105']).toBeDefined();
  });

  test('a guest who ticks a shared task makes the next one for the space', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 }));
    await save(t, ana, 'gym', gym);
    await t.mutation(api.workspace.upsertTodo, { ...todo(ana, 'gym', { ...gym, done: true }), sessionToken: budi.sessionToken });
    expect(Object.keys(await all(t, ana)).sort()).toEqual(['gym', 'gym-r20270111']);
  });
});

describe('the morning email', () => {
  const settings = { minutes: 7 * 60, timeZone: 'Asia/Jakarta' };
  const confirm = (t: T, u: User, language: 'en' | 'id' = 'id') => t.run(async (ctx) => {
    await ctx.db.patch(ctx.db.normalizeId('users', u.userId)!, { emailVerified: true, language });
    for (const s of await ctx.db.query('sessions').collect()) await ctx.db.patch(s._id, { expiresAt: NOW + 30 * 86_400_000 });
  });
  /** Lets the clock run, looking every quarter of an hour like the real one. */
  const until = async (t: T, iso: string) => {
    for (let at = Date.now(); at < Date.parse(iso); at += 900_000) {
      vi.setSystemTime(at + 900_000);
      await t.mutation(internal.morningMail.run, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }
  };

  test('comes once each morning at the chosen time, with what is due and what is late, and stops when it is off', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await confirm(t, ana);
    await save(t, ana, 'late one', { dueDate: '2027-01-02' });
    await save(t, ana, 'report <b>', { dueDate: '2027-01-05', dueTime: '15:00' });
    await save(t, ana, 'later', { dueDate: '2027-01-09' });
    await save(t, ana, 'no day');
    await save(t, ana, 'finished', { dueDate: '2027-01-05', done: true });
    // Off until someone asks for it.
    expect(await t.query(api.morningMail.get, { sessionToken: ana.sessionToken })).toMatchObject({ available: true, confirmed: true, on: false, minutes: 420 });
    await until(t, '2027-01-04T13:00:00Z');
    expect(mails).toHaveLength(0);

    await t.mutation(api.morningMail.set, { sessionToken: ana.sessionToken, on: true, ...settings });
    await until(t, '2027-01-04T23:45:00Z');
    expect(mails).toHaveLength(0);
    await until(t, '2027-01-05T06:00:00Z');
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: ['ana@test.test'], subject: '1 tugas hari ini, 1 terlambat' });
    expect(mails[0].text).toMatch(/Terlambat\n- late one[\s\S]*Hari ini\n- 15:00 {2}report/);
    expect(mails[0].text).not.toMatch(/later|no day|finished/);
    expect(mails[0].html).toContain('report &lt;b&gt;');
    expect(mails[0].text).toContain('https://app.getberuang.com/#settings');

    await until(t, '2027-01-06T01:00:00Z');
    expect(mails).toHaveLength(2);
    await t.mutation(api.morningMail.set, { sessionToken: ana.sessionToken, on: false, ...settings });
    await until(t, '2027-01-07T01:00:00Z');
    expect(mails).toHaveLength(2);
  });

  test('nothing due, no email; and a failing send is tried again without sending twice', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await confirm(t, ana, 'en');
    await t.mutation(api.morningMail.set, { sessionToken: ana.sessionToken, on: true, ...settings });
    await until(t, '2027-01-05T01:00:00Z');
    expect(mails).toHaveLength(0);
    await save(t, ana, 'one', { dueDate: '2027-01-06' });
    answer = 500;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await until(t, '2027-01-06T01:00:00Z');
    expect(mails).toHaveLength(3);
    expect(log.mock.calls.flat().join(' ')).not.toContain('@');
    log.mockRestore();
  });

  test('only for a confirmed address of an account that is in use, and gone with it', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const on = { sessionToken: ana.sessionToken, on: true, ...settings };
    await expect(t.mutation(api.morningMail.set, on)).rejects.toThrow('Confirm your email first.');
    await expect(t.mutation(api.morningMail.set, { ...on, timeZone: 'Mars/Base' })).rejects.toThrow('That time');
    await expect(t.mutation(api.morningMail.set, { ...on, sessionToken: 'x'.repeat(40) })).rejects.toThrow();
    expect(await t.query(api.morningMail.get, { sessionToken: 'x'.repeat(40) })).toBeNull();
    await confirm(t, ana);
    await t.mutation(api.morningMail.set, on);
    await save(t, ana, 'one', { dueDate: '2027-01-05' });
    await t.run(async (ctx) => { await ctx.db.patch(ctx.db.normalizeId('users', ana.userId)!, { suspendedAt: 1 }); });
    await until(t, '2027-01-05T01:00:00Z');
    expect(mails).toHaveLength(0);
    vi.stubEnv('RESEND_API_KEY', '');
    await t.run(async (ctx) => { await ctx.db.patch(ctx.db.normalizeId('users', ana.userId)!, { suspendedAt: undefined }); });
    await expect(t.mutation(api.morningMail.set, on)).rejects.toThrow('Emails aren’t available');
  });

  test('reads well with one kind and with many', () => {
    const line = (title: string) => ({ title, time: '', space: '' });
    expect(buildMorning({ name: 'Ana', lang: 'en', late: [line('a')], today: [] }).subject).toBe('1 task late');
    expect(buildMorning({ name: 'Ana', lang: 'id', late: [line('a'), line('b')], today: [] }).subject).toBe('2 tugas terlambat');
    const many = buildMorning({ name: 'Ana', lang: 'id', late: [], today: Array.from({ length: 25 }, (_, i) => line(`t${i}`)) });
    expect(many.subject).toBe('25 tugas hari ini');
    expect(many.text).toContain('dan 5 lagi');
  });
});

describe('Bear and times', () => {
  test('the tools take a time and a repeat, and refuse nonsense', () => {
    for (const name of ['create_task', 'update_task']) expect(Object.keys(declarations.find((d) => d.name === name)!.parameters.properties)).toEqual(expect.arrayContaining(['dueTime', 'repeat']));
    const call = (args: object) => { const c = { name: 'create_task', title: 'x', ...args } as Tool; validateTool(c, '2027-01-04'); return c; };
    expect(call({ dueTime: '15:00' })).toMatchObject({ dueDate: '2027-01-04', dueTime: '15:00' });
    expect(call({ repeat: 'weekly:3' })).toMatchObject({ dueDate: '2027-01-06', repeat: 'weekly:3' });
    expect(() => call({ dueTime: '3pm' })).toThrow();
    expect(() => call({ repeat: 'yearly' })).toThrow();
  });

  test('makes a repeating task, changes only its time, stops the repeat, and undoes each', async () => {
    const f = await fixture();
    vi.stubEnv('GEMINI_API_KEY', 'test');
    let next: object[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: next } }], usageMetadata: {} }))));
    const day = '2027-01-04';
    const plan = async (name: string, args: object, message: string) => {
      next = [{ functionCall: { name, args } }];
      const res = await f.t.action(api.aiRecap.askBearChat, { sessionToken: f.alice.token, current: 'work', message, today: day });
      expect(res, JSON.stringify(res)).toHaveProperty('batch');
      return res.batch!;
    };
    const decide = (id: string, decision: 'confirm' | 'undo') => f.t.mutation(api.bear.decide, { sessionToken: f.alice.token, today: day, batchId: id as never, decision });
    const task = async () => (await f.read())!.todos[0];

    const made = await plan('create_task', { title: 'Olahraga', repeat: 'weekly:1', dueTime: '18:00' }, 'buat tugas olahraga tiap senin jam 6 sore');
    expect(made.steps[0]).toMatchObject({ dueDate: '2027-01-04', dueTime: '18:00', repeat: 'weekly:1' });
    await decide(made.id, 'confirm');
    expect(await task()).toMatchObject({ title: 'Olahraga', dueDate: '2027-01-04', dueTime: '18:00', repeat: 'weekly:1' });

    const moved = await plan('update_task', { task: 'Olahraga', dueTime: '07:00' }, 'pindahkan olahraga ke jam 7');
    await decide(moved.id, 'confirm');
    expect(await task()).toMatchObject({ dueDate: '2027-01-04', dueTime: '07:00', repeat: 'weekly:1' });
    const stopped = await plan('update_task', { task: 'Olahraga', repeat: 'none' }, 'olahraga jangan berulang lagi');
    await decide(stopped.id, 'confirm');
    expect((await task()).repeat).toBeUndefined();
    await decide(stopped.id, 'undo');
    await decide(moved.id, 'undo');
    expect(await task()).toMatchObject({ dueTime: '18:00', repeat: 'weekly:1' });
  });
});
