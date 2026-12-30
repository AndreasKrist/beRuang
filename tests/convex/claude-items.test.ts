import { describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { ALL, APP, ask, BEFORE, call, connect, fill, read } from './claudeFixture';
import { makeUser, start, type T, type User } from './helpers';

/* Thoughts, cards for the Board and prompts from Claude, and taking them back. docs/claude-connector.md */

type Row = Record<string, unknown> & { clientId: string };
const rows = async (t: T, table: 'thoughts' | 'canvasItems' | 'connections', who: User) => (await t.run((ctx) => ctx.db.query(table).withIndex('by_ownerId', (q) => q.eq('ownerId', who.userId)).collect())) as unknown as Row[];
const one = async (t: T, table: 'thoughts' | 'canvasItems', who: User, id: string) => (await rows(t, table, who)).find((r) => r.clientId === id);
const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const refused = async (t: T, token: string, name: string, args: object = {}): Promise<string> => {
  const { result, error } = await call(t, token, name, args);
  expect(result?.isError, `${name}: ${JSON.stringify(error ?? result)}`).toBe(true);
  return result.content[0].text;
};
const undo = (t: T, who: User, id: string) => t.mutation(api.claudeActions.undo, { sessionToken: who.sessionToken, id: id as never });
const back = (t: T, who: User, id: string) => t.mutation(api.claudeActions.putBack, { sessionToken: who.sessionToken, id: id as never });
const save = (t: T, who: User, id: string, extra: object) => t.mutation(api.workspace.upsertThought, { sessionToken: who.sessionToken, spaceId: who.spaceId, id, body: '', tags: [], pinned: false, ...extra });

async function ready(scope = ALL) {
  const t = start();
  const ana = await makeUser(t, 'ana');
  await fill(t, ana);
  const { access_token: token } = await connect(t, ana, scope);
  later();
  return { t, ana, token, space: ana.spaceId };
}

describe('thoughts', () => {
  test('a new one with everything, marked, and once for each key', async () => {
    const { t, ana, token, space } = await ready();
    const wish = { space_id: space, title: ' Launch\nideas ', body: '# Ideas\n- one', tags: ['#Launch', 'launch', 'Q1'], source: { title: 'A page', url: 'https://example.test/page' }, dedupe_key: 'page-1' };
    const { thought, action_id: action } = await read(t, token, 'create_thought', wish);
    expect(thought).toMatchObject({ title: 'Launch ideas', url: `${APP}/?space=${space}&view=thoughts&note=${thought.id}` });
    expect(await one(t, 'thoughts', ana, thought.id)).toMatchObject({ title: 'Launch ideas', body: '# Ideas\n- one', tags: ['launch', 'q1'], pinned: false, sourceTitle: 'A page', sourceUrl: 'https://example.test/page', byClaude: { name: 'Claude' }, addedByName: 'ana' });
    expect((await t.query(api.workspaceRows.thoughts, { sessionToken: ana.sessionToken }))!.rows.find((r) => r.id === thought.id)).toMatchObject({ byClaude: { name: 'Claude' } });
    expect(await read(t, token, 'get_thought', { thought_id: thought.id })).toMatchObject({ made_by_claude: true, source: { url: 'https://example.test/page' } });
    later(10 * 60_000);
    expect(await read(t, token, 'create_thought', { ...wish, title: 'Again' })).toMatchObject({ already_there: true, thought: { id: thought.id } });
    expect((await rows(t, 'thoughts', ana)).length).toBe(3);

    // What the app finds out about the link by itself is no change of the person.
    await save(t, ana, thought.id, { title: 'Launch ideas', body: '# Ideas\n- one', tags: ['launch', 'q1'], sourceUrl: 'https://example.test/page', sourceTitle: 'Found title', sourceAuthor: 'Someone', sourceMeta: 'About it' });
    expect((await undo(t, ana, action)).undone).toEqual([{ id: thought.id, title: 'Launch ideas' }]);
    expect(await one(t, 'thoughts', ana, thought.id)).toBeUndefined();
    await save(t, ana, thought.id, { body: 'late save' });
    expect(await one(t, 'thoughts', ana, thought.id), 'gone like any deleted thought').toBeUndefined();
    expect([await back(t, ana, action), await back(t, ana, action)]).toEqual([1, 0]);
    expect(await one(t, 'thoughts', ana, thought.id)).toMatchObject({ body: '# Ideas\n- one', sourceTitle: 'Found title', byClaude: { name: 'Claude' } });
    await save(t, ana, thought.id, { title: 'Launch ideas', body: 'my own words', tags: ['launch', 'q1'], sourceUrl: 'https://example.test/page' });
    expect((await undo(t, ana, action)).kept).toMatchObject([{ why: 'changed' }]);
  });

  test('adding to one never touches what is there, also while it is open somewhere', async () => {
    const { t, ana, token } = await ready();
    const old = (await one(t, 'thoughts', ana, 'th-1'))!;
    const first = await read(t, token, 'append_to_thought', { thought_id: 'th-1', text: ' More ' });
    const added = `${old.body}\n\n[Claude, 30 Dec 2026]\nMore`;
    expect(await one(t, 'thoughts', ana, 'th-1')).toEqual({ ...old, body: added, updatedAt: expect.any(Number) });
    later();
    const second = await read(t, token, 'append_to_thought', { thought_id: 'th-1', text: 'Even more' });
    expect(await refused(t, token, 'undo_last_change', { action_id: first.action_id })).toMatch(/Undo the later change first/);
    expect((await undo(t, ana, second.action_id)).undone).toHaveLength(1);
    expect((await undo(t, ana, first.action_id)).undone).toHaveLength(1);
    expect(await one(t, 'thoughts', ana, 'th-1')).toEqual(old);

    // A tab that still has the old text saves what was typed there.
    later();
    const again = await read(t, token, 'append_to_thought', { thought_id: 'th-1', text: 'From Claude' });
    const same = { title: 'Coffee th-1', tags: ['idea'] };
    await save(t, ana, 'th-1', { ...same, body: `${old.body} and mine`, bodyWas: [old.body] });
    expect((await one(t, 'thoughts', ana, 'th-1'))!.body).toBe(`${old.body} and mine\n\n[Claude, 30 Dec 2026]\nFrom Claude`);
    expect((await undo(t, ana, again.action_id)).kept).toMatchObject([{ id: 'th-1', why: 'changed' }]);
    expect(await refused(t, token, 'append_to_thought', { thought_id: 'none', text: 'x' })).toMatch(/no thought/);
    await save(t, ana, 'th-1', { ...same, body: 'x'.repeat(49_990) });
    expect(await refused(t, token, 'append_to_thought', { thought_id: 'th-1', text: 'long enough' })).toMatch(/holds 50000/);
    expect((await one(t, 'thoughts', ana, 'th-1'))!.body).toHaveLength(49_990);
  });

  test('wrong ones, and no room', async () => {
    const { t, ana, token, space } = await ready();
    const good = { space_id: space, title: 'x', body: 'y' };
    for (const args of [{ ...good, body: ' ' }, { ...good, title: '' }, { space_id: space, title: 'x' }, { ...good, tags: Array(11).fill('a') }, { ...good, body: 'b'.repeat(20_001) }, { ...good, ownerId: 'x' }]) expect((await call(t, token, 'create_thought', args)).error?.code).toBe(-32602);
    expect(await refused(t, token, 'create_thought', { ...good, space_id: 'nowhere' })).toMatch(/no space/);
    expect(await refused(t, token, 'create_thought', { ...good, source: { url: 'javascript:alert(1)' } })).toMatch(/http/);
    const { limits } = (await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken })).user!.plan;
    await t.run(async (ctx) => {
      for (const kind of ['thoughts', 'canvasItems', 'connections'] as const) await ctx.db.insert('ownedCounts', { ownerId: ana.userId, kind, count: 0, countedAt: 0 }).catch(() => {});
      for (let i = 0; i < limits.maxNotes! + limits.maxCommonplace!; i++) await ctx.db.insert('thoughts', { ownerId: ana.userId, clientId: `x${i}`, spaceId: space, body: 'x', tags: [], pinned: false, createdAt: 1, updatedAt: 1 });
      for (const c of await ctx.db.query('ownedCounts').collect()) await ctx.db.delete(c._id);
    });
    expect(await refused(t, token, 'create_thought', good)).toMatch(/it is full/);
    expect(await refused(t, token, 'save_prompt', { ...good, for: 'claude' })).toMatch(/it is full/);
  });
});

describe('cards for the Board', () => {
  test('a note, a link and colors, on top and in nobody’s way, and nothing is fetched', async () => {
    const { t, ana, token, space } = await ready();
    const fetched = vi.mocked(fetch).mock.calls.length;
    const link = await read(t, token, 'add_board_card', { space_id: space, kind: 'link', link_url: 'https://www.example.test/shoes', content: 'Look at the light', collection: 'Shoes', tags: ['#Light'] });
    later();
    const colors = await read(t, token, 'add_board_card', { space_id: space, kind: 'color', title: 'Warm', swatches: ['#FF5626', '#ffc928'] });
    later();
    const note = await read(t, token, 'add_board_card', { space_id: space, kind: 'note', title: 'Tone', content: 'Calm and warm' });
    expect(vi.mocked(fetch).mock.calls.length).toBe(fetched);
    expect(await one(t, 'canvasItems', ana, link.card.id)).toMatchObject({ kind: 'link', title: 'example.test', linkUrl: 'https://www.example.test/shoes', content: 'Look at the light', collection: 'Shoes', tags: ['light'], byClaude: { name: 'Claude' } });
    expect(await one(t, 'canvasItems', ana, link.card.id)).not.toHaveProperty('boardOrder');
    expect(await one(t, 'canvasItems', ana, colors.card.id)).toMatchObject({ kind: 'swatch', swatches: ['#FF5626', '#ffc928'] });
    const boxes = (await rows(t, 'canvasItems', ana)).filter((c) => c.byClaude) as unknown as { x: number; y: number; width: number; height: number }[];
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, 'they don’t cover each other').toBe(true);
    const board = await read(t, token, 'list_board', { space_id: space });
    expect(board.items.slice(0, 3).map((c: { id: string; made_by_claude: boolean }) => [c.id, c.made_by_claude])).toEqual([[note.card.id, true], [colors.card.id, true], [link.card.id, true]]);

    // The app found a title and a picture for the link: still no change of the person.
    const own = { sessionToken: ana.sessionToken, spaceId: space };
    const row = (await one(t, 'canvasItems', ana, link.card.id))! as unknown as { x: number; y: number; zIndex: number };
    const looked = { ...own, id: link.card.id, kind: 'link' as const, x: row.x, y: row.y, width: 296, height: 270, zIndex: row.zIndex, tone: 'orchid' as const, title: 'Shoes in the sun', content: 'Look at the light', linkUrl: 'https://www.example.test/shoes', imageUrl: 'https://example.test/a.jpg', collection: 'Shoes', tags: ['light'], sourceLabel: 'Example', metaJson: '{"description":"x"}', updatedAt: 1 };
    await t.mutation(api.workspace.upsertCanvasItem, looked);
    expect((await undo(t, ana, link.action_id)).undone).toHaveLength(1);
    expect(await back(t, ana, link.action_id)).toBe(1);
    await t.mutation(api.workspace.upsertCanvasItem, { ...looked, content: 'my words' });
    expect((await undo(t, ana, link.action_id)).kept).toMatchObject([{ why: 'changed' }]);
    expect((await call(t, token, 'undo_last_change')).result.content[0].text).toMatch(/Undone \(add_board_card\): "Tone"/);
  });

  test('are explained when something doesn’t fit', async () => {
    const { t, token, space } = await ready();
    for (const [args, why] of [
      [{ kind: 'link' }, /link_url/], [{ kind: 'link', link_url: 'ftp://a.test' }, /http/], [{ kind: 'color' }, /swatches/], [{ kind: 'color', swatches: ['red'] }, /not a color/], [{ kind: 'note' }, /title or content/],
      [{ kind: 'note', title: 'x', link_url: 'https://a.test' }, /only goes with/], [{ kind: 'note', title: 'x', swatches: ['#000000'] }, /only go with/], [{ kind: 'note', title: 'x', space_id: 'nowhere' }, /no space/],
    ] as const) expect(await refused(t, token, 'add_board_card', { space_id: space, ...args })).toMatch(why);
    for (const args of [{ kind: 'image' }, { kind: 'color', swatches: Array(13).fill('#000000') }, {}]) expect((await call(t, token, 'add_board_card', { space_id: space, ...args })).error?.code).toBe(-32602);
  });
});

describe('prompts', () => {
  test('are kept whole, with their task, and listed by what they are for', async () => {
    const { t, ana, token, space } = await ready();
    const body = `Build it.\n${'x'.repeat(29_000)}`;
    const made = await read(t, token, 'save_prompt', { space_id: space, title: 'Build the page', body, for: 'claude-code', task_id: 't-any' });
    expect(made).toMatchObject({ prompt: { title: 'Build the page', for: 'claude-code' }, task_id: 't-any' });
    expect(await one(t, 'thoughts', ana, made.prompt.id)).toMatchObject({ body, tags: ['prompt'], isPrompt: true, promptFor: 'claude-code' });
    expect((await read(t, token, 'get_task', { task_id: 't-any' })).connections).toMatchObject([{ type: 'thought', id: made.prompt.id, title: 'Build the page' }]);
    expect((await read(t, token, 'get_thought', { thought_id: made.prompt.id })).prompt_for).toBe('claude-code');
    later();
    await read(t, token, 'save_prompt', { space_id: space, title: 'Ask well', body: 'Ask', for: 'claude' });
    later();
    // One the person made: the tag is enough, and taking it off is too.
    await save(t, ana, 'mine', { title: 'Mine', body: 'My prompt', tags: ['prompt', 'x'] });
    const titles = async (args: object = {}) => (await read(t, token, 'list_prompts', args)).items.map((p: { title: string }) => p.title);
    expect(await titles()).toEqual(['Mine', 'Ask well', 'Build the page']);
    expect([await titles({ for: 'claude' }), await titles({ for: 'other' }), await titles({ space_id: 'nowhere' })]).toEqual([['Ask well'], ['Mine'], []]);
    const page = await read(t, token, 'list_prompts', { limit: 1 });
    expect([page.count, (await read(t, token, 'list_prompts', { limit: 2, cursor: page.next_cursor })).items.map((p: { title: string }) => p.title)]).toEqual([1, ['Ask well', 'Build the page']]);
    expect((await read(t, token, 'list_prompts')).items[2]).toMatchObject({ characters: body.length, for: 'claude-code' });
    await save(t, ana, 'mine', { title: 'Mine', body: 'My prompt', tags: ['x'] });
    expect(await titles()).toEqual(['Ask well', 'Build the page']);

    // Undone and brought back, with its task.
    expect((await undo(t, ana, made.action_id)).undone).toHaveLength(1);
    expect((await read(t, token, 'get_task', { task_id: 't-any' })).connections).toEqual([]);
    expect(await back(t, ana, made.action_id)).toBe(1);
    expect((await read(t, token, 'get_task', { task_id: 't-any' })).connections).toMatchObject([{ id: made.prompt.id }]);
    const count = (await rows(t, 'thoughts', ana)).length;
    expect(await refused(t, token, 'save_prompt', { space_id: space, title: 'x', body: 'y', for: 'claude', task_id: 'none' })).toMatch(/wasn’t saved/);
    expect((await rows(t, 'thoughts', ana)).length).toBe(count);
  });

  test('from requests to tasks: the prompt for it, with or without a space', async () => {
    const { t, ana, token } = await ready();
    const get = async (args?: object) => (await ask(t, token, 'prompts/get', { name: 'request_jadi_tugas', ...(args ? { arguments: args } : {}) })).json();
    const text = (await get()).result.messages[0].content.text as string;
    for (const part of ['create_tasks', 'source', 'dedupe_key', 'Don’t answer']) expect(text).toContain(part);
    expect(text.length).toBeLessThan(10_000);
    expect((await get({ space_id: ana.spaceId })).result.messages[0].content.text).toContain(`"ana" (space_id: ${ana.spaceId})`);
    expect((await get({ space_id: 'nowhere' })).error.code).toBe(-32602);
  });
});

test('links to videos say that nobody watched them', async () => {
  const { t, token, space } = await ready();
  const note = expect.stringMatching(/can’t be watched/);
  expect((await read(t, token, 'get_thought', { thought_id: 'th-1' })).source).toMatchObject({ url: 'https://www.tiktok.com/@a/video/1', video_note: note });
  const { links } = await read(t, token, 'get_task', { task_id: 't-now' });
  expect(links.filter((l: { video_note?: string }) => l.video_note).map((l: { url: string }) => l.url)).toEqual(['https://www.tiktok.com/@a/video/1']);
  await read(t, token, 'add_board_card', { space_id: space, kind: 'link', link_url: 'https://youtu.be/abc123def' });
  await read(t, token, 'add_board_card', { space_id: space, kind: 'link', link_url: 'https://notyoutube.com/watch' });
  const { items } = await read(t, token, 'list_board', { space_id: space });
  expect(items.filter((c: { link?: { video_note?: string } }) => c.link?.video_note).map((c: { link: { url: string } }) => c.link.url)).toEqual(['https://youtu.be/abc123def']);
});

describe('what is allowed', () => {
  test('switches, old connections, and nothing in someone else’s spaces', async () => {
    const { t, ana, token, space } = await ready();
    const wishes = { create_thought: { space_id: space, title: 'secret', body: 'y' }, append_to_thought: { thought_id: 'th-1', text: 'x' }, save_prompt: { space_id: space, title: 'x', body: 'y', for: 'claude' }, add_board_card: { space_id: space, kind: 'note', title: 'x' } };
    for (const [ability, names] of [['writeThoughts', ['create_thought', 'append_to_thought', 'save_prompt']], ['addCards', ['add_board_card']]] as const) {
      await t.mutation(api.mcpAuth.setMay, { sessionToken: ana.sessionToken, ability, on: false });
      for (const name of names) expect(await refused(t, token, name, wishes[name])).toMatch(/turned this off/);
      await t.mutation(api.mcpAuth.setMay, { sessionToken: ana.sessionToken, ability, on: true });
    }
    const { access_token: old } = await connect(t, ana, BEFORE);
    for (const [name, args] of Object.entries(wishes)) expect(await refused(t, old, name, args)).toMatch(/Update permission/);

    const hers = await read(t, token, 'create_thought', { ...wishes.create_thought, dedupe_key: 'k' });
    await read(t, token, 'save_prompt', { ...wishes.save_prompt, title: 'secret prompt' });
    const budi = await makeUser(t, 'budi');
    await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: space, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 }));
    const { access_token: his } = await connect(t, budi);
    const before = [await rows(t, 'thoughts', ana), await rows(t, 'canvasItems', ana), await rows(t, 'connections', ana)];
    for (const [name, args] of Object.entries(wishes)) await refused(t, his, name, args);
    expect(await refused(t, his, 'save_prompt', { space_id: budi.spaceId, title: 'x', body: 'y', for: 'claude', task_id: 't-any' })).toMatch(/no task/);
    expect(await refused(t, his, 'undo_last_change', { action_id: hers.action_id })).toMatch(/made no change/);
    expect(JSON.stringify(await read(t, his, 'list_prompts'))).not.toContain('secret');
    expect((await read(t, his, 'create_thought', { space_id: budi.spaceId, title: 'x', body: 'y', dedupe_key: 'k' })).already_there).toBeUndefined();
    expect([await undo(t, budi, hers.action_id), await back(t, budi, hers.action_id)]).toEqual([{ undone: [], kept: [] }, 0]);
    expect([await rows(t, 'thoughts', ana), await rows(t, 'canvasItems', ana), await rows(t, 'connections', ana)]).toEqual(before);
    const guest = (await t.query(api.workspaceRows.thoughts, { sessionToken: budi.sessionToken }))!.rows.find((r) => r.id === hers.thought.id)!;
    expect(guest.byClaude).toBeUndefined();
  });

  test('what was undone is really gone after 30 days, or with the account', async () => {
    const { t, ana, token, space } = await ready();
    const left = () => t.run(async (ctx) => (await ctx.db.query('claudeRemoved').collect()).length);
    const made = await read(t, token, 'create_thought', { space_id: space, title: 'x', body: 'y' });
    await undo(t, ana, made.action_id);
    expect(await left()).toBe(1);
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    await t.mutation(internal.claudeActions.clean, {});
    expect(await left()).toBe(0);
    await t.run(async (ctx) => { const id = await ctx.db.insert('claudeActions', { ownerId: ana.userId, connectionId: (await ctx.db.query('mcpConnections').first())!._id, clientName: 'x', tool: 'x', targetKind: 'x', targetId: 'x', spaceId: 'x', title: 'x', callHash: 'x', createdAt: 1 }); await ctx.db.insert('claudeRemoved', { ownerId: ana.userId, actionId: id, item: '{}' }); await ctx.db.delete(ctx.db.normalizeId('users', ana.userId)!); });
    await t.mutation(internal.adminUsers.purgeAccount, { ownerId: ana.userId, step: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await left()).toBe(0);
  });
});
