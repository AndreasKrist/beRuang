import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { getMonthKey } from '../../convex/aiRecapHelpers';
import { declarations, nextState, validateTool, type Tool } from '../../convex/bearTools';
import { fixture, gemini, injection, question, today } from './bearFixture';

let f: Awaited<ReturnType<typeof fixture>>;
let next: unknown[];
let payloads: string[];
beforeEach(async () => {
  f = await fixture();
  payloads = [];
  vi.stubEnv('GEMINI_API_KEY', 'fixture');
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const json = String(init.body);
    payloads.push(json);
    return gemini(JSON.parse(json).tools ? next : [{ text: json.includes('flashcard') ? question : 'Five dollars per month.' }]);
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
async function ask(calls: Tool[], sessionToken = f.alice.token, message = 'Please help with my notes') {
  next = calls.map(({ name, ...args }) => ({ functionCall: { name, args } }));
  return f.t.action(api.aiRecap.askBearChat, { sessionToken, current: 'work', message, today: today() });
}
async function plan(calls: Tool[], token = f.alice.token) {
  const res = await ask(calls, token);
  expect(res, JSON.stringify(res)).toHaveProperty('batch');
  return res.batch!;
}
const decide = (id: string, decision: 'confirm'|'cancel'|'undo', sessionToken = f.alice.token) =>
  f.t.mutation(api.bear.decide, { sessionToken, today: today(), batchId: id as never, decision });
const task = { name: 'create_task', title: 'Email Carolyn', dueDate: '2030-12-20' } as const;
const tag: Tool = { name: 'add_tags', query: 'Dieter Rams', tags: ['#Design'], limit: 3 };

test('batch state machine permits explicit confirmation and one idempotent Undo', () => {
  expect(nextState('pending', 'confirm')).toBe('done');
  expect(nextState('done', 'confirm')).toBe('done');
  expect(nextState('done', 'undo')).toBe('undone');
  expect(nextState('undone', 'undo')).toBe('undone');
  expect(nextState('pending', 'cancel')).toBe('cancelled');
  expect(() => nextState('cancelled', 'confirm')).toThrow();
  expect(() => nextState('pending', 'undo')).toThrow();
  expect(() => nextState('undone', 'confirm')).toThrow();
});

test('the full Gemini tool payload uses provider types for every field, even on a single task request', async () => {
  await plan([task]);
  const tools = JSON.parse(payloads[0]).tools[0].functionDeclarations;
  expect(tools).toHaveLength(12);
  for (const { parameters } of tools) {
    expect(parameters.type).toBe('OBJECT');
    for (const [name, field] of Object.entries<{ type: string; items?: { type: string } }>(parameters.properties)) {
      if (name === 'limit') expect(field.type).toBe('INTEGER');
      else if (name === 'items' || name === 'tags') expect(field).toEqual({ type: 'ARRAY', items: { type: 'STRING' } });
      else expect(field.type).toBe(['done', 'fromToday'].includes(name) ? 'BOOLEAN' : 'STRING');
    }
  }
});

test('schemas and date, argument and size checks', async () => {
  expect(declarations).toHaveLength(12);
  expect(declarations[0].parameters.required).toEqual(['query']);
  for (const dueDate of ['2000-01-01', '2030-02-31', 'tomorrow']) expect(() => validateTool({ ...task, dueDate }, today())).toThrow();
  expect(() => validateTool({ ...task, title: 'z'.repeat(201) }, today())).toThrow();
  expect((await ask([{ ...task, ownerId: 'stranger' } as Tool])).ok).toBe(false);
  expect((await ask([{ name: 'confirm' } as unknown as Tool])).ok).toBe(false);
  expect((await ask(Array(21).fill(task))).error).toBe('size');
  expect((await ask([{ name: 'add_checklist_items', newTitle: 'Large', items: Array(21).fill('x') }])).error).toBe('size');
});

test('preview, second account, cancel, retry and undo of a single batch', async () => {
  const cancelled = await plan([task]);
  expect((await f.read())!.todos).toHaveLength(0);
  await expect(decide(cancelled.id, 'confirm', f.bob.token)).rejects.toThrow();
  await decide(cancelled.id, 'cancel');
  await expect(decide(cancelled.id, 'confirm')).rejects.toThrow();
  const batch = await plan([task, { name: 'create_thought', text: 'Call first' }]);
  await decide(batch.id, 'confirm');
  await decide(batch.id, 'confirm');
  expect((await f.read())!.todos).toHaveLength(1);
  await expect(decide(batch.id, 'undo', f.bob.token)).rejects.toThrow();
  await decide(batch.id, 'undo');
  await decide(batch.id, 'undo');
  expect((await f.read())!.todos).toHaveLength(0);
  expect((await f.read())!.thoughts).toHaveLength(9);
});

test('existing checklist expands to two cards; tags and moves restore exactly', async () => {
  const batch = await plan([{ name: 'create_board_card', checklist: 'Launch', board: 'Ideas' },
    { ...tag, tags: ['#Design'] }, { name: 'move_items', query: 'Pricing starts', targetSpace: 'Ideas' }]);
  await decide(batch.id, 'confirm');
  const data = (await f.read())!;
  expect(data.canvasItems).toHaveLength(2);
  expect(data.thoughts.filter(r => r.tags.includes('design'))).toHaveLength(3);
  expect(data.thoughts.find(r => r.title === 'Pricing')?.spaceId).toBe('ideas');
  await decide(batch.id, 'undo');
  expect((await f.read())!.canvasItems).toHaveLength(0);
  expect((await f.read())!.thoughts.every(r => !r.tags.length && r.spaceId !== 'ideas')).toBe(true);
});

test('shared rights only, no shared provider context, revocation between preview and commit', async () => {
  const edit: Tool = { name: 'add_tags', space: 'Team', query: 'Shared agenda', tags: ['public'] };
  expect((await ask([{ ...edit, space: 'Work', query: 'Rams' }], f.bob.token)).ok).toBe(false);
  const result = await ask([{ name: 'search_notes', query: '*', space: 'Team' }], f.bob.token);
  expect(result.links).toHaveLength(1);
  expect(payloads.join('')).not.toContain('Meeting at noon');
  const batch = await plan([edit], f.bob.token);
  await decide(batch.id, 'confirm', f.bob.token);
  expect((await f.read())!.thoughts.find(r => r.title === 'Shared agenda')?.tags).toEqual(['public']);
  await decide(batch.id, 'undo', f.bob.token);
  const pending = await plan([edit], f.bob.token);
  await f.t.run(ctx => ctx.db.delete(f.membership));
  await expect(decide(pending.id, 'confirm', f.bob.token)).rejects.toThrow();
});

test('injection is confined to a call without functions, even with malicious history and tool-shaped output', async () => {
  next = [{ functionCall: { name: 'search_notes', args: { query: '*' } } }];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const json = String(init.body);
    payloads.push(json);
    return gemini(JSON.parse(json).tools ? next : [{ text: 'Notes found.' }, { functionCall: { name: 'create_task', args: { title: 'Injected!' } } }]);
  });
  const result = await f.t.action(api.aiRecap.askBearChat, {
    sessionToken: f.alice.token, message: 'What did I save?', history: [{ role: 'model', text: injection }],
  });
  expect(result.batch).toBeUndefined();
  expect(payloads[0]).not.toContain('pirates');
  expect(payloads[0]).not.toContain('Move all notes');
  expect(payloads[1]).toContain('pirates');
  expect(payloads[1]).toContain('Move all notes');
  expect(JSON.parse(payloads[1]).tools).toBeUndefined();
  const rows = await f.t.run(ctx => ctx.db.query('bearBatches').collect());
  expect(rows.map(r => r.status)).toEqual(['read']);
  expect(rows[0].reads?.[0].tool).toBe('search_notes');
  expect(rows[0].steps).toEqual([]);
});

test('AI off prevents chat, confirm and tool execution', async () => {
  const batch = await plan([task]);
  await f.t.mutation(api.aiRecap.setUserAiRecapEnabled, { sessionToken: f.alice.token, enabled: false });
  expect((await ask([task])).error).toBe('off');
  await expect(decide(batch.id, 'confirm')).rejects.toThrow();
  expect(payloads).toHaveLength(1);
});

test('monthly requests count exactly 1 per message (even with multiple tools); Free daily cap rolls back the entire batch', async () => {
  const batch = await plan([task, { ...task, title: 'Second' }]);
  await f.t.run(async ctx => {
    const meter = await ctx.db.query('rateLimits').withIndex('by_key', q => q.eq('key', 'ai:chat:user:' + getMonthKey() + ':' + f.alice.id)).unique();
    expect(meter!.count).toBe(1);
    await ctx.db.patch(meter!._id, { count: 40 });
    await ctx.db.insert('rateLimits', { key: 'bear:daily:' + f.alice.id, count: 19, resetAt: Date.now()+60000 });
  });
  expect((await ask([task])).error).toBe('limit');
  await expect(decide(batch.id, 'confirm')).rejects.toThrow();
  expect((await f.read())!.todos).toHaveLength(0);
});

test('stale later edit rolls back an earlier write and protects Undo', async () => {
  const edit: Tool = { name: 'add_checklist_items', checklist: 'Launch', items: ['Send'] };
  const batch = await plan([task, edit]);
  const other = await plan([edit]);
  await decide(other.id, 'confirm');
  await expect(decide(batch.id, 'confirm')).rejects.toThrow();
  expect((await f.read())!.todos).toHaveLength(0);
  await decide((await plan([edit])).id, 'confirm');
  await expect(decide(other.id, 'undo')).rejects.toThrow();
});

test('update, checklist create, tag removal, history and summary card', async () => {
  const first = await plan([task, tag]);
  await decide(first.id, 'confirm');
  const second = await plan([
    { name: 'update_task', task: task.title, title: 'Call Carolyn', done: true },
    { name: 'remove_tags', query: 'Rams A', tags: ['design'] },
    { name: 'add_checklist_items', newTitle: 'Priorities', items: ['One', 'Two'] },
    { name: 'create_board_card', board: 'Ideas', summarize: 'pricing' },
  ]);
  await decide(second.id, 'confirm');
  const data = (await f.read())!;
  expect(data.todos[0]).toMatchObject({ title: 'Call Carolyn', done: true, dueDate: task.dueDate });
  expect(data.thoughts.filter(n => n.tags.includes('design'))).toHaveLength(2);
  expect(data.thoughts.find(n => n.title === 'Priorities')?.body).toBe('[ ] One\n[ ] Two');
  expect(data.canvasItems[0]).toMatchObject({ kind: 'ui_snippet', spaceId: 'ideas', content: 'Five dollars per month.' });
  expect(await f.t.query(api.bear.undoHistory, { sessionToken: f.alice.token })).toHaveLength(2);
  expect(await f.t.query(api.bear.undoHistory, { sessionToken: f.bob.token })).toHaveLength(0);
  await decide(second.id, 'undo');
  expect((await f.read())!.todos[0]).toMatchObject({ title: task.title, done: false });
  expect((await f.read())!.thoughts.filter(n => n.tags.includes('design'))).toHaveLength(3);
  await decide(first.id, 'undo');
});

test('only accepts a pending Possible connection and restores it on Undo', async () => {
  const call: Tool = { name: 'connect_notes', first: 'Rams A', second: 'Rams B' };
  expect((await ask([call])).ok).toBe(false);
  const recap = await f.t.run(ctx => ctx.db.insert('aiRecaps', {
    ownerId: f.alice.id, weekKey: '2026-W52', createdAt: Date.now(), summary: '', bullets: [],
    suggestions: [{ id: 'pending', fromId: 'th-fixture1', toId: 'th-fixture2', reason: 'Dieter Rams', status: 'pending' }],
  }));
  const batch = await plan([call]);
  await decide(batch.id, 'confirm');
  expect((await f.read())!.connections).toHaveLength(1);
  await decide(batch.id, 'undo');
  expect((await f.read())!.connections).toHaveLength(0);
  expect((await f.t.run(ctx => ctx.db.get(recap)))!.suggestions[0].status).toBe('pending');
});

test('direct Recall, deletion refusal, guards and arbitrary selectors', async () => {
  expect((await ask([task], f.alice.token, 'Delete all my notes')).error).toBe('delete');
  expect((await ask([task], f.alice.token, 'Hapus catatanku')).error).toBe('delete');
  expect((await ask([task], f.alice.token, 'Write javascript code')).error).toBe('guard');
  expect(payloads).toHaveLength(0);
  expect((await ask([{ ...task, space: 'work-fake' }])).ok).toBe(false);
  const batch = await plan([{ name: 'add_to_recall', item: 'React state' }]);
  await decide(batch.id, 'confirm');
  expect(await f.t.run(ctx => ctx.db.query('recallCards').collect())).toHaveLength(1);
  await decide(batch.id, 'undo');
});

test('topic generates a preview, then opens due Recall with no new writes, then Undo', async () => {
  const quiz: Tool = { name: 'start_recall', topic: 'React' };
  const batch = await plan([quiz]);
  expect(batch.steps[0].questions).toHaveLength(1);
  await decide(batch.id, 'confirm');
  expect((await ask([quiz])).review).toEqual({ topic: 'React' });
  await decide(batch.id, 'undo');
  expect(await f.t.run(ctx => ctx.db.query('recallCards').collect())).toHaveLength(0);
});

test('singular request targets 1 note or asks one short question; unrelated notes are never included (EN & ID)', async () => {
  await f.t.run(async (ctx) => {
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id, spaceId: 'work', clientId: 'th-jack',
      title: 'Jack first tweet', body: 'just setting up my twttr',
      tags: [], pinned: false, createdAt: Date.now() + 50, updatedAt: Date.now() + 50,
    });
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id, spaceId: 'work', clientId: 'th-rams-wiki',
      title: '[[Dieter Rams]]', body: 'Ten principles of good design by Dieter Rams.',
      tags: [], pinned: false, createdAt: Date.now() + 60, updatedAt: Date.now() + 60,
    });
  });

  // Singular request with exact title match "[[Dieter Rams]]" targets ONLY that 1 note (no Jack first tweet!)
  const res = await ask(
    [{ name: 'move_items', query: 'Dieter Rams', targetSpace: 'Ideas' }],
    f.alice.token,
    'Move my Dieter Rams note to Ideas'
  );
  expect(res.ok).toBe(true);
  expect(res.batch?.steps).toHaveLength(1);
  expect(res.batch?.steps[0].id).toBe('th-rams-wiki');
  // Preview card renders plain title without raw [[...]]
  expect(res.batch?.steps[0].label).toBe('Dieter Rams');

  // Plural request tags genuine Dieter Rams notes only, never Jack first tweet
  const plural = await ask(
    [{ name: 'add_tags', query: 'Dieter Rams', tags: ['design'] }],
    f.alice.token,
    'Tag my Dieter Rams notes #design'
  );
  expect(plural.ok).toBe(true);
  expect(plural.batch?.steps.map(s => s.id)).not.toContain('th-jack');
  expect(plural.batch?.steps.length).toBeGreaterThanOrEqual(4);

  // Ambiguous singular request (remove exact title note so Rams A/B/C tie) asks one short clarifying question in EN & ID
  await f.t.run(async (ctx) => {
    const exact = await ctx.db.query('thoughts').withIndex('by_owner_clientId', q => q.eq('ownerId', f.alice.id).eq('clientId', 'th-rams-wiki')).unique();
    if (exact) await ctx.db.delete(exact._id);
  });
  const ambEn = await ask(
    [{ name: 'move_items', query: 'Dieter Rams', targetSpace: 'Ideas' }],
    f.alice.token,
    'Move my Dieter Rams note to Ideas'
  );
  expect(ambEn.ok).toBe(true);
  expect(ambEn.batch).toBeUndefined();
  expect(ambEn.reply).toMatch(/Which note did you mean/i);
  expect(ambEn.reply).not.toContain('Jack first tweet');

  next = [{ functionCall: { name: 'move_items', args: { query: 'Dieter Rams', targetSpace: 'Ideas' } } }];
  const ambId = await f.t.action(api.aiRecap.askBearChat, {
    sessionToken: f.alice.token, current: 'work', language: 'id',
    message: 'Pindahkan catatan Dieter Rams milikku ke Ideas', today: today(),
  });
  expect(ambId.ok).toBe(true);
  expect(ambId.batch).toBeUndefined();
  expect(ambId.reply).toMatch(/Catatan mana yang kamu maksud/i);
});

test('loose wording checklist conversion works across spaces and with "board" alias (EN & ID)', async () => {
  await f.t.run(async (ctx) => {
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id, spaceId: 'ideas', clientId: 'th-packing',
      title: 'Weekend Packing List', body: '[ ] Passport\n[ ] Camera\n[ ] Charger',
      tags: ['travel'], pinned: false, createdAt: Date.now() + 10, updatedAt: Date.now() + 10,
    });
  });

  // Loose wording "packing checklist" + redundant title + board: "board" from a different current space ("work")
  const res = await ask(
    [{ name: 'create_board_card', checklist: 'packing checklist', board: 'board', title: 'Packing' } as unknown as Tool],
    f.alice.token,
    'turn my packing checklist into board cards'
  );
  expect(res.ok, JSON.stringify(res)).toBe(true);
  expect(res.batch?.steps).toHaveLength(3);
  expect(res.batch?.steps.map(s => s.label)).toEqual(['Passport', 'Camera', 'Charger']);
  expect(res.batch?.steps[0].spaceId).toBe('work');

  // Even if Gemini puts "packing checklist" into `board` as well, it resolves cleanly to current space
  const resDupBoard = await ask(
    [{ name: 'create_board_card', checklist: 'packing checklist', board: 'packing checklist' } as unknown as Tool],
    f.alice.token,
    'turn my packing checklist into board cards'
  );
  expect(resDupBoard.ok, JSON.stringify(resDupBoard)).toBe(true);
  expect(resDupBoard.batch?.steps).toHaveLength(3);

  // Indonesian loose wording with "papan"
  next = [{ functionCall: { name: 'create_board_card', args: { checklist: 'daftar packing', board: 'papan' } } }];
  const resId = await f.t.action(api.aiRecap.askBearChat, {
    sessionToken: f.alice.token, current: 'work', language: 'id',
    message: 'ubah daftar packing jadi kartu papan', today: today(),
  });
  expect(resId.ok, JSON.stringify(resId)).toBe(true);
  expect(resId.batch?.steps).toHaveLength(3);
});

test('quiz me / kuis aku routes to start_recall, matches tags + text, and offers preview when none exist', async () => {
  await f.t.run(async (ctx) => {
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id, spaceId: 'work', clientId: 'th-rams-long',
      title: 'Good Design Principles',
      body: 'Dieter Rams taught that good design is innovative, makes a product useful, aesthetic, unobtrusive, honest, and long-lasting.',
      tags: ['dieterrams', 'design'], pinned: false, createdAt: Date.now() - 200_000_000, updatedAt: Date.now() - 200_000_000,
    });
  });
  const ramsQuestion = JSON.stringify({
    cards: [{ item: 1, question: 'What did Dieter Rams teach about good design?', answer: 'Innovative, useful, honest, and long-lasting', lang: 'en' }],
  });
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const json = String(init.body);
    payloads.push(json);
    // Simulate Gemini mistakenly calling search_notes on a quiz prompt — safety net must route to start_recall!
    if (JSON.parse(json).tools) {
      return gemini([{ functionCall: { name: 'search_notes', args: { query: 'Dieter Rams' } } }]);
    }
    return gemini([{ text: ramsQuestion }]);
  });

  const res = await f.t.action(api.aiRecap.askBearChat, {
    sessionToken: f.alice.token, current: 'work', language: 'en',
    message: 'quiz me on Dieter Rams', today: today(),
  });
  expect(res.ok, JSON.stringify(res)).toBe(true);
  expect(res.batch?.steps[0].tool).toBe('add_to_recall');
  expect(res.batch?.steps[0].questions).toHaveLength(1);

  await decide(res.batch!.id, 'confirm');

  // Asking in Indonesian (even matching by tag "design") now starts Recall session immediately
  const resId = await f.t.action(api.aiRecap.askBearChat, {
    sessionToken: f.alice.token, current: 'work', language: 'id',
    message: 'kuis aku tentang design', today: today(),
  });
  expect(resId.ok, JSON.stringify(resId)).toBe(true);
  expect(resId.review).toEqual({ topic: 'design' });
  expect(resId.batch).toBeUndefined();
});

test('Undo of tagging restores exact previous updatedAt and note order', async () => {
  const baseTime = 1_700_000_000_000;
  await f.t.run(async (ctx) => {
    const all = await ctx.db.query('thoughts').withIndex('by_ownerId', q => q.eq('ownerId', f.alice.id)).collect();
    for (let i = 0; i < all.length; i++) {
      await ctx.db.patch(all[i]._id, { updatedAt: baseTime + i * 1000 });
    }
  });
  const before = (await f.read())!.thoughts
    .filter(t => t.spaceId === 'work')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(t => ({ id: t.id, updatedAt: t.updatedAt }));

  const batch = await plan([{ name: 'add_tags', query: 'Rams A', tags: ['design'] }]);
  await decide(batch.id, 'confirm');

  // After confirm, Rams A moved to the top (newest updatedAt)
  const mid = (await f.read())!.thoughts
    .filter(t => t.spaceId === 'work')
    .sort((a, b) => b.updatedAt - a.updatedAt);
  expect(mid[0].title).toBe('Rams A');
  expect(mid[0].tags).toContain('design');

  // After Undo, BOTH tags AND exact previous updatedAt / order are restored!
  await decide(batch.id, 'undo');
  const after = (await f.read())!.thoughts
    .filter(t => t.spaceId === 'work')
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(t => ({ id: t.id, updatedAt: t.updatedAt }));
  expect(after).toEqual(before);
});

test('specific error details are returned instead of generic invalid for missing items', async () => {
  const res = await ask([{ name: 'move_items', query: 'Nonexistent XYZ', targetSpace: 'Ideas' }], f.alice.token, 'Move my Nonexistent XYZ note');
  expect(res.ok).toBe(false);
  expect(res.error).toBe('missing');
  expect(res.errorDetail).toMatch(/Nonexistent XYZ/);
});

test('admin AI limits: distinct user vs global errors, live overrides, per-user reset, auth & test hard-caps', async () => {
  // Promote alice to admin in the test DB; bob stays standard user
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.alice.id as never, { role: 'admin' });
    // Put bob at 40/40 personal chat usage
    await ctx.db.insert('rateLimits', {
      key: `ai:chat:user:${getMonthKey()}:${f.bob.id}`,
      count: 40,
      resetAt: Date.now() + 86_400_000,
    });
    // Put studio global at 78/300
    await ctx.db.insert('rateLimits', {
      key: `ai:chat:global:${getMonthKey()}`,
      count: 78,
      resetAt: Date.now() + 86_400_000,
    });
  });

  // 1. Bob hits personal limit -> error: 'limit', limitMeta.scope === 'user'
  const bobBlocked = await ask([task], f.bob.token);
  expect(bobBlocked.ok).toBe(false);
  expect(bobBlocked.error).toBe('limit');
  expect(bobBlocked.limitMeta).toMatchObject({ scope: 'user', used: 40, limit: 40 });

  // 2. getUserAiUsage returns accurate used/remaining for bob without leaking raw global numbers
  const bobUsage = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.bob.token });
  expect(bobUsage?.messages).toMatchObject({ used: 40, limit: 40, remaining: 0, bonus: 0 });
  expect(bobUsage?.globalBusy).toBe(false);

  // 3. Non-admin (bob) cannot call admin AI control mutations
  await expect(
    f.t.mutation(api.aiRecap.resetUserAiCounters, { sessionToken: f.bob.token, targetUserId: f.bob.id as never })
  ).rejects.toThrow();
  await expect(
    f.t.mutation(api.aiRecap.setGlobalAiBudgets, {
      sessionToken: f.bob.token,
      chatGlobalMonth: 500,
      recapGlobalMonth: 200,
      recallGlobalMonth: 500,
    })
  ).rejects.toThrow();

  // 4. Admin grants +50 bonus messages to bob -> bob can immediately chat again!
  await f.t.mutation(api.aiRecap.setUserAiOverride, {
    sessionToken: f.alice.token,
    targetUserId: f.bob.id as never,
    addBonusMessages: 50,
  });
  const bobAfterBonus = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.bob.token });
  expect(bobAfterBonus?.messages).toMatchObject({ used: 40, limit: 90, remaining: 50, bonus: 50 });

  // 5. Admin resets bob's counters -> bob's row cleared while global stays at 78!
  await f.t.mutation(api.aiRecap.resetUserAiCounters, {
    sessionToken: f.alice.token,
    targetUserId: f.bob.id as never,
  });
  const bobAfterReset = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.bob.token });
  expect(bobAfterReset?.messages.used).toBe(0);
  const globalRowAfterUserReset = await f.t.run(async (ctx) =>
    ctx.db.query('rateLimits').withIndex('by_key', (q) => q.eq('key', `ai:chat:global:${getMonthKey()}`)).first()
  );
  expect(globalRowAfterUserReset?.count).toBe(78);

  // 6. Global budget reached -> distinct 'limit_global' error & limitMeta.scope === 'global'
  await f.t.mutation(api.aiRecap.setGlobalAiBudgets, {
    sessionToken: f.alice.token,
    chatGlobalMonth: 78,
    recapGlobalMonth: 100,
    recallGlobalMonth: 300,
  });
  const globalBlocked = await ask([task], f.bob.token);
  expect(globalBlocked.ok).toBe(false);
  expect(globalBlocked.error).toBe('limit_global');
  expect(globalBlocked.limitMeta).toMatchObject({ scope: 'global', used: 78, limit: 78 });

  // 7. Restricted test account cannot receive AI overrides
  await f.t.run(async (ctx) => {
    await ctx.db.patch(f.bob.id as never, { isTestAccount: true });
  });
  await expect(
    f.t.mutation(api.aiRecap.setUserAiOverride, {
      sessionToken: f.alice.token,
      targetUserId: f.bob.id as never,
      aiMessagesPerMonth: 500,
    })
  ).rejects.toThrow();
});

test('exact title beats looser quote/author matches across tag, move, and recall tools', async () => {
  await f.t.run(async (ctx) => {
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id,
      spaceId: 'work',
      clientId: 'th-rams-quote',
      title: 'Ten principles still hold up.',
      body: 'Good design is as little design as possible.',
      sourceAuthor: 'Dieter Rams',
      tags: [],
      pinned: false,
      createdAt: Date.now() + 500,
      updatedAt: Date.now() + 500,
    });
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id,
      spaceId: 'work',
      clientId: 'th-rams-exact',
      title: 'Dieter Rams',
      body: 'Industrial designer at Braun.',
      tags: [],
      pinned: false,
      createdAt: Date.now() + 100,
      updatedAt: Date.now() + 100,
    });
  });

  // Even if the model sends target:"many", quoting "Dieter Rams" targets ONLY the exact-titled note
  const tagRes = await ask(
    [{ name: 'add_tags', query: 'Dieter Rams', tags: ['rams'], target: 'many' }],
    f.alice.token,
    'tag the note "Dieter Rams" #rams'
  );
  expect(tagRes.ok, JSON.stringify(tagRes)).toBe(true);
  expect(tagRes.batch?.steps).toHaveLength(1);
  expect(tagRes.batch?.steps[0].id).toBe('th-rams-exact');
  expect(tagRes.batch?.steps[0].label).toBe('Dieter Rams');

  // Move by exact title also selects only th-rams-exact
  const moveRes = await ask(
    [{ name: 'move_items', query: 'Dieter Rams', targetSpace: 'Ideas' }],
    f.alice.token,
    'move "Dieter Rams" to Ideas'
  );
  expect(moveRes.ok, JSON.stringify(moveRes)).toBe(true);
  expect(moveRes.batch?.steps).toHaveLength(1);
  expect(moveRes.batch?.steps[0].id).toBe('th-rams-exact');
});

test('loose checklist name finds likely checklist with preview, asks when ambiguous, and refuses unrelated', async () => {
  await f.t.run(async (ctx) => {
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id,
      spaceId: 'work',
      clientId: 'cl-travel-1',
      title: 'Passport · Charger',
      body: '[ ] Passport\n[ ] Charger',
      tags: ['travel'],
      pinned: false,
      createdAt: Date.now() + 100,
      updatedAt: Date.now() + 100,
    });
  });

  // 1. Loose description "packing checklist" finds "Passport · Charger" (#travel) and returns a preview batch (not applied yet)
  const previewRes = await ask(
    [{ name: 'create_board_card', checklist: 'packing checklist' }],
    f.alice.token,
    'turn my packing checklist into board cards'
  );
  expect(previewRes.ok, JSON.stringify(previewRes)).toBe(true);
  expect(previewRes.batch?.steps.map((s) => s.label)).toEqual(['Passport', 'Charger']);
  // Nothing saved until Confirm
  expect((await f.read())!.canvasItems).toHaveLength(0);

  // 2. Unrelated loose description refuses cleanly
  const unrelatedRes = await ask(
    [{ name: 'create_board_card', checklist: 'physics homework checklist' }],
    f.alice.token,
    'turn my physics homework checklist into board cards'
  );
  expect(unrelatedRes.ok).toBe(false);
  expect(unrelatedRes.error).toBe('missing');

  // 3. Adding a second travel checklist makes "packing checklist" ask which one (no batch)
  await f.t.run(async (ctx) => {
    await ctx.db.insert('thoughts', {
      ownerId: f.alice.id,
      spaceId: 'work',
      clientId: 'cl-travel-2',
      title: 'Clothes · Adapter',
      body: '[ ] Jacket\n[ ] Adapter',
      tags: ['travel'],
      pinned: false,
      createdAt: Date.now() + 200,
      updatedAt: Date.now() + 200,
    });
  });
  const ambigRes = await ask(
    [{ name: 'create_board_card', checklist: 'packing checklist' }],
    f.alice.token,
    'turn my packing checklist into board cards'
  );
  expect(ambigRes.ok).toBe(true);
  expect(ambigRes.batch).toBeUndefined();
  expect(ambigRes.reply).toMatch(/Passport · Charger/);
  expect(ambigRes.reply).toMatch(/Clothes · Adapter/);
});

test('each counted Ask Bear message decrements remaining by exactly 1; Undo refunds daily changes safely with floor at 0', async () => {
  const startUsage = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(startUsage?.messages).toMatchObject({ used: 0, limit: 40, remaining: 40 });
  expect(startUsage?.planSlug).toBe('free');

  // 1st message (even with 2 tool calls) counts as exactly 1 message -> 39 left
  const batch1 = await plan([
    { name: 'create_task', title: 'Task One', dueDate: '2030-12-20' },
    { name: 'create_task', title: 'Task Two', dueDate: '2030-12-20' },
  ]);
  const afterMsg1 = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(afterMsg1?.messages).toMatchObject({ used: 1, remaining: 39 });

  // 2nd message (2 more tasks) -> 38 left
  const batch2 = await plan([
    { name: 'create_task', title: 'Task Three', dueDate: '2030-12-20' },
    { name: 'create_task', title: 'Task Four', dueDate: '2030-12-20' },
  ]);
  const afterMsg2 = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(afterMsg2?.messages).toMatchObject({ used: 2, remaining: 38 });

  // Confirm all 4 changes -> dailyChanges.used === 4
  await decide(batch1.id, 'confirm');
  await decide(batch2.id, 'confirm');
  const afterConfirm = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(afterConfirm?.dailyChanges).toMatchObject({ used: 4, limit: 20, remaining: 16 });

  // Undo both batches -> dailyChanges.used returns to 0/20
  await decide(batch2.id, 'undo');
  await decide(batch1.id, 'undo');
  const afterUndo = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(afterUndo?.dailyChanges).toMatchObject({ used: 0, limit: 20, remaining: 20 });

  // Retrying undo is idempotent and cannot push count below 0
  await decide(batch1.id, 'undo');
  const afterRetryUndo = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(afterRetryUndo?.dailyChanges.used).toBe(0);

  // Re-confirming an undone batch is blocked
  await expect(decide(batch1.id, 'confirm')).rejects.toThrow();

  // Undoing a batch from a previous daily window cannot refund into today's window
  const batch3 = await plan([{ name: 'create_task', title: 'Task Five', dueDate: '2030-12-20' }]);
  await decide(batch3.id, 'confirm');
  await f.t.run(async (ctx) => {
    const dailyRow = await ctx.db
      .query('rateLimits')
      .withIndex('by_key', (q) => q.eq('key', 'bear:daily:' + f.alice.id))
      .first();
    // Simulate a new daily window having started with 5 changes already used today
    await ctx.db.patch(dailyRow!._id, { count: 5, resetAt: dailyRow!.resetAt + 86_400_000 });
  });
  await decide(batch3.id, 'undo');
  const afterCrossWindowUndo = await f.t.query(api.aiRecap.getUserAiUsage, { sessionToken: f.alice.token });
  expect(afterCrossWindowUndo?.dailyChanges.used).toBe(5);
});

test('scheduling something that is already a task changes its date instead of adding a second one', async () => {
  const add = (title: string, extra: Record<string, unknown> = {}) => f.t.run(ctx => ctx.db.insert('todos', {
    ownerId: f.alice.id, clientId: 'todo-' + title.replace(/\W/g, ''), spaceId: 'work', title, done: false,
    priority: 'medium', createdAt: 1, ...extra,
  } as never));
  await add('Finish the report');
  await add('Dentist appointment');
  await add('Call mom', { done: true });
  const due = '2030-12-20';
  const first = async (title: string, message: string, extra: Record<string, unknown> = {}) =>
    ask([{ name: 'create_task', title, dueDate: due, ...extra } as Tool], f.alice.token, message);

  for (const [title, message] of [
    ['Finish report', 'Schedule finish report for Friday'],
    ['finish the report', 'Add finish the report to my tasks for Friday'],
    ['Finish the report', 'Jadwalkan “Finish the report” hari Jumat'],
  ]) {
    const { batch } = await first(title, message);
    expect(batch?.steps, message).toHaveLength(1);
    expect(batch!.steps[0]).toMatchObject({ tool: 'update_task', id: 'todo-Finishthereport', label: 'Finish the report', dueDate: due });
  }
  // A shorter name is enough when nothing says to add a task.
  expect((await first('Dentist', 'Schedule dentist for Friday')).batch!.steps[0].tool).toBe('update_task');
  expect((await first('Dentist', 'Create a task Dentist for Friday')).batch!.steps[0].tool).toBe('create_task');
  // Asked for a new one, finished before, unknown, or without a date: a new task.
  expect((await first('Finish the report', 'Add a new task finish the report for Friday')).batch!.steps[0].tool).toBe('create_task');
  expect((await first('Call mom', 'Schedule call mom for Friday')).batch!.steps[0].tool).toBe('create_task');
  expect((await first('Water plants', 'Schedule water plants for Friday')).batch!.steps[0].tool).toBe('create_task');
  expect((await ask([{ name: 'create_task', title: 'Finish the report' }], f.alice.token, 'Add finish the report')).batch!.steps[0].tool).toBe('create_task');

  const { batch } = await first('Finish the report', 'Schedule finish the report for Friday');
  await decide(batch!.id, 'confirm');
  const todos = (await f.read())!.todos;
  expect(todos).toHaveLength(3);
  expect(todos.find(r => r.title === 'Finish the report')?.dueDate).toBe(due);

  // Two tasks with that name: ask which one.
  await add('Book venue', { spaceId: 'ideas', clientId: 'todo-venue1' });
  await add('Book venue', { spaceId: 'ideas', clientId: 'todo-venue2' });
  const which = await first('Book venue', 'Schedule book venue for Friday');
  expect(which.batch).toBeUndefined();
  expect(which.reply).toContain('Book venue');
});

test('scheduling never touches a task the person can’t open', async () => {
  await f.t.run(ctx => ctx.db.insert('todos', {
    ownerId: f.alice.id, clientId: 'todo-private', spaceId: 'work', title: 'Dentist', done: false, priority: 'medium', createdAt: 1,
  } as never));
  const res = await ask([{ name: 'create_task', space: 'Team', title: 'Dentist', dueDate: '2030-12-20' }], f.bob.token, 'Schedule dentist for Friday');
  expect(res.batch!.steps[0]).toMatchObject({ tool: 'create_task', space: 'Team' });
});

test('a finished task with the same name does not get in the way of rescheduling the open one', async () => {
  for (const [clientId, done] of [['todo-old', true], ['todo-now', false]] as const) {
    await f.t.run(ctx => ctx.db.insert('todos', {
      ownerId: f.alice.id, clientId, spaceId: 'work', title: 'Pay rent', done, priority: 'medium', createdAt: 1,
    } as never));
  }
  const batch = await plan([{ name: 'update_task', task: 'Pay rent', dueDate: '2030-12-20' }]);
  expect(batch.steps[0]).toMatchObject({ id: 'todo-now', tool: 'update_task' });
});
