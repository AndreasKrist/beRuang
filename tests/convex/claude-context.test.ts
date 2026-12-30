import { describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { putIn } from '../../src/utils/claudeContext';
import { ALL, ask, BEFORE, call, connect, fill, read, SITE } from './claudeFixture';
import { makeUser, start, type T, type User } from './helpers';

/* What someone writes for Claude, what Claude suggests for it, and going on with a task. docs/claude-connector.md */

const ME = 'beruang://context/me';
const write = async (t: T, who: User, text: string, spaceId?: string) => {
  const at = { sessionToken: who.sessionToken, ...(spaceId ? { spaceId } : {}) };
  const now = (await t.query(api.claudeContext.get, at))!;
  return t.mutation(api.claudeContext.set, { ...at, text, base: now.updatedAt });
};
const textOf = async (t: T, who: User, spaceId?: string) => (await t.query(api.claudeContext.get, { sessionToken: who.sessionToken, ...(spaceId ? { spaceId } : {}) }))?.text;
const waiting = async (t: T, who: User) => (await t.query(api.claudeContext.waiting, { sessionToken: who.sessionToken }))!;
const decide = (t: T, who: User, id: string, accept: boolean, text?: string) => t.mutation(api.claudeContext.decide, { sessionToken: who.sessionToken, id: id as never, accept, ...(text === undefined ? {} : { text }) });
const refused = async (t: T, token: string, name: string, args: object = {}): Promise<string> => {
  const { result, error } = await call(t, token, name, args);
  expect(result?.isError, `${name}: ${JSON.stringify(error ?? result)}`).toBe(true);
  return result.content[0].text;
};
const suggest = (t: T, token: string, args: object) => read(t, token, 'suggest_context_update', { reason: 'You said so today', ...args });
const news = async (t: T, who: User) => (await t.query(api.claudeActions.news, { sessionToken: who.sessionToken, since: 0 }))!;

async function ready(scope = ALL) {
  const t = start();
  const ana = await makeUser(t, 'ana');
  const { access_token: token } = await connect(t, ana, scope);
  return { t, ana, token };
}

test('a suggestion goes to the end, or in place of one passage', () => {
  expect(putIn('', 'new')).toBe('new');
  expect(putIn('old\n', 'new')).toBe('old\n\nnew');
  expect(putIn('a b c', 'X', 'b')).toBe('a X c');
  expect([putIn('a b b', 'X', 'b'), putIn('a', 'X', 'b')]).toEqual([null, null]);
  expect(putIn('price is $1', '$& $1', '$1'), 'nothing in it is special').toBe('price is $& $1');
});

describe('the background', () => {
  test('is read by Claude, and lists only say that there is a brief', async () => {
    const { t, ana, token } = await ready();
    await fill(t, ana);
    expect(await read(t, token, 'get_context')).toEqual({ briefs: [] });
    expect((await read(t, token, 'get_task', { task_id: 't-now' })).task.has_brief).toBeUndefined();
    const brief = `Goal: a launch. ${'word '.repeat(300)}`;
    await write(t, ana, 'I run a studio. Short answers.');
    await write(t, ana, brief, ana.spaceId);
    const all = await read(t, token, 'get_context');
    expect(all).toMatchObject({ about_me: 'I run a studio. Short answers.', briefs: [{ space_id: ana.spaceId, space: 'ana' }] });
    expect(all.briefs[0].excerpt).toHaveLength(300);
    expect(await read(t, token, 'get_context', { space_id: ana.spaceId })).toMatchObject({ about_me: 'I run a studio. Short answers.', space: 'ana', brief });
    expect(await refused(t, token, 'get_context', { space_id: 'nowhere' })).toMatch(/no space/);

    const [today, one, spaces] = [await read(t, token, 'get_today'), await read(t, token, 'get_task', { task_id: 't-now' }), await read(t, token, 'list_spaces')];
    expect([today.spaces_with_brief, one.task.has_brief, spaces.spaces]).toEqual([[{ id: ana.spaceId, name: 'ana', has_brief: true }], true, [{ id: ana.spaceId, name: 'ana', has_brief: true }]]);
    expect(JSON.stringify([today, one, spaces])).not.toContain('Goal: a launch');
    // The app gets it only when the box is open, not with every space.
    expect(JSON.stringify(await t.query(api.workspaceRows.spaces, { sessionToken: ana.sessionToken }))).not.toContain('Goal');

    await write(t, ana, '  ', ana.spaceId);
    expect((await read(t, token, 'get_context')).briefs).toEqual([]);
    await write(t, ana, 'x'.repeat(9000));
    expect((await textOf(t, ana))!.length).toBe(4000);
    await write(t, ana, 'x'.repeat(9000), ana.spaceId);
    expect((await textOf(t, ana, ana.spaceId))!.length).toBe(6000);
  });

  test('two tabs don’t overwrite each other', async () => {
    const { t, ana } = await ready();
    const own = { sessionToken: ana.sessionToken };
    const first = await t.mutation(api.claudeContext.set, { ...own, text: 'one', base: 0 });
    const second = await t.mutation(api.claudeContext.set, { ...own, text: 'two', base: 0 });
    expect(second).toEqual({ saved: false, text: 'one', updatedAt: first.updatedAt });
    expect(await textOf(t, ana)).toBe('one');
    expect((await t.mutation(api.claudeContext.set, { ...own, text: 'two', base: second.updatedAt })).saved).toBe(true);
    expect((await t.mutation(api.claudeContext.set, { ...own, text: 'two', base: 0 })).saved, 'the same words are no conflict').toBe(true);
  });

  test('as resources: listed, read, and closed without a token or the right to read', async () => {
    const { t, ana, token } = await ready();
    const rpc = async (method: string, params?: object) => (await ask(t, token, method, params)).json();
    const space = `beruang://context/space/${ana.spaceId}`;
    expect((await rpc('initialize')).result.capabilities).toEqual({ tools: {}, prompts: {}, resources: {} });
    expect((await rpc('resources/list')).result.resources.map((r: { uri: string }) => r.uri)).toEqual([ME]);
    expect((await rpc('resources/read', { uri: ME })).result.contents[0].text).toMatch(/hasn’t written/);
    await write(t, ana, 'About Ana');
    await write(t, ana, 'The goal', ana.spaceId);
    expect((await rpc('resources/list')).result.resources).toMatchObject([{ uri: ME }, { uri: space, title: 'Brief: ana', mimeType: 'text/markdown' }]);
    expect((await rpc('resources/templates/list')).result.resourceTemplates).toMatchObject([{ uriTemplate: 'beruang://context/space/{space_id}' }]);
    expect((await rpc('resources/read', { uri: ME })).result.contents).toEqual([{ uri: ME, mimeType: 'text/markdown', text: 'About Ana' }]);
    expect((await rpc('resources/read', { uri: space })).result.contents[0].text).toBe('# ana\n\nThe goal');
    for (const uri of ['beruang://context/space/none', 'beruang://context/space/', 'beruang://context/space/%', 'file:///etc/passwd', 'beruang://context']) expect((await rpc('resources/read', { uri })).error.code, uri).toBe(-32002);
    expect((await rpc('resources/read', {})).error.code).toBe(-32602);

    for (const method of ['resources/list', 'resources/templates/list', 'resources/read']) {
      const res = await ask(t, null, method, { uri: ME });
      expect([res.status, res.headers.get('WWW-Authenticate')]).toEqual([401, expect.stringContaining(`${SITE}/.well-known`)]);
    }
    const { access_token: noReading } = await connect(t, ana, 'beruang.write');
    for (const method of ['resources/list', 'resources/templates/list', 'resources/read']) expect((await ask(t, noReading, method, { uri: ME })).status, method).toBe(403);
    expect((await ask(t, noReading, 'tools/call', { name: 'get_context', arguments: {} })).status).toBe(403);
  });
});

describe('suggestions', () => {
  test('change nothing until they are accepted, as they are or edited', async () => {
    const { t, ana, token } = await ready();
    await write(t, ana, 'I like long answers.');
    const made = await suggest(t, token, { text: 'I like short answers.', replaces: 'I like long answers.' });
    expect(made).toMatchObject({ waiting_for_user: true });
    await suggest(t, token, { text: 'Carolyn decides on colors.', space_id: ana.spaceId });
    expect([await textOf(t, ana), await textOf(t, ana, ana.spaceId)]).toEqual(['I like long answers.', '']);
    expect(await read(t, token, 'get_context')).toEqual({ about_me: 'I like long answers.', briefs: [] });
    const [one, two] = await waiting(t, ana);
    expect([one, two]).toMatchObject([{ spaceId: null, replaces: 'I like long answers.', reason: 'You said so today', clientName: 'Claude' }, { spaceId: ana.spaceId, spaceName: 'ana', replaces: '' }]);
    expect(await news(t, ana)).toMatchObject({ waiting: 2, lines: [{ tool: 'suggest_context_update', title: 'ana' }, { title: '' }] });
    expect((await t.query(api.claudeContext.waiting, { sessionToken: ana.sessionToken, spaceId: ana.spaceId }))!.map((s) => s.id)).toEqual([two.id]);

    const done = await decide(t, ana, one.id, true);
    expect(done).toMatchObject({ status: 'accepted', before: 'I like long answers.' });
    expect(await textOf(t, ana)).toBe('I like short answers.');
    expect(await decide(t, ana, two.id, true, 'Carolyn decides on everything.')).toMatchObject({ status: 'accepted' });
    expect(await textOf(t, ana, ana.spaceId)).toBe('Carolyn decides on everything.');
    expect((await read(t, token, 'get_context')).briefs).toHaveLength(1);
    expect([(await waiting(t, ana)).length, (await news(t, ana)).waiting, await decide(t, ana, one.id, true)]).toEqual([0, 0, { status: 'gone' }]);

    await suggest(t, token, { text: 'Something else' });
    expect(await decide(t, ana, (await waiting(t, ana))[0].id, false)).toEqual({ status: 'rejected' });
    expect(await textOf(t, ana)).toBe('I like short answers.');
  });

  test('that don’t fit any more keep waiting, and the person’s words stay', async () => {
    const { t, ana, token } = await ready();
    await write(t, ana, 'Monday is for meetings.');
    await suggest(t, token, { text: 'Tuesday is for meetings.', replaces: 'Monday is for meetings.' });
    await write(t, ana, 'No meetings.');
    const [one] = await waiting(t, ana);
    expect(await decide(t, ana, one.id, true)).toEqual({ status: 'changed' });
    expect(await textOf(t, ana)).toBe('No meetings.');
    await suggest(t, token, { text: 'y'.repeat(200) });
    await write(t, ana, 'x'.repeat(3900));
    expect(await decide(t, ana, (await waiting(t, ana))[1].id, true)).toEqual({ status: 'full' });
    expect((await waiting(t, ana)).length).toBe(2);
  });

  test('are refused when they can’t work, and ten wait at most', async () => {
    const { t, ana, token } = await ready();
    await write(t, ana, 'one two two');
    for (const [args, why] of [[{ text: 'x', replaces: 'three' }, /copied exactly/], [{ text: 'x', replaces: 'two' }, /only once/], [{ text: 'one two' }, /already stands/], [{ text: 'z'.repeat(5000) }, /holds 4000/], [{ text: 'x', space_id: 'nowhere' }, /no space/]] as const) {
      expect(await refused(t, token, 'suggest_context_update', { reason: 'r', ...args })).toMatch(why);
    }
    for (const args of [{ text: 'x' }, { reason: 'x' }, { text: ' ', reason: 'x' }, { text: 'x', reason: 'r'.repeat(301) }]) expect((await call(t, token, 'suggest_context_update', args)).error?.code).toBe(-32602);
    for (let i = 0; i < 10; i++) await suggest(t, token, { text: `Fact ${i}` });
    expect(await refused(t, token, 'suggest_context_update', { reason: 'r', text: 'Fact 3' })).toMatch(/already waiting/);
    expect(await refused(t, token, 'suggest_context_update', { reason: 'r', text: 'Fact 11' })).toMatch(/10 suggestions/);
    // Taking one back makes room, and what was answered can't be taken back.
    await read(t, token, 'undo_last_change');
    expect([(await waiting(t, ana)).length, (await news(t, ana)).waiting]).toEqual([9, 9]);
    const { action_id } = await suggest(t, token, { text: 'Fact 12' });
    await decide(t, ana, (await waiting(t, ana)).at(-1)!.id, true);
    expect(await refused(t, token, 'undo_last_change', { action_id })).toMatch(/no longer there/);
    expect(await textOf(t, ana)).toContain('Fact 12');

    await t.mutation(api.mcpAuth.setMay, { sessionToken: ana.sessionToken, ability: 'suggestContext', on: false });
    expect(await refused(t, token, 'suggest_context_update', { reason: 'r', text: 'more' })).toMatch(/turned this off/);
    const { access_token: old } = await connect(t, ana, BEFORE);
    expect(await refused(t, old, 'suggest_context_update', { reason: 'r', text: 'more' })).toMatch(/Update permission/);
    expect((await read(t, old, 'get_context')).about_me).toContain('one two two');
  });

  test('nobody reads or changes the background of someone else, and it goes with its space and account', async () => {
    const { t, ana, token } = await ready();
    const budi = await makeUser(t, 'budi');
    await t.run((ctx) => ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 }));
    await write(t, ana, 'secret about me');
    await write(t, ana, 'secret brief', ana.spaceId);
    await suggest(t, token, { text: 'secret idea', space_id: ana.spaceId });
    await suggest(t, token, { text: 'secret idea about me' });
    const { access_token: his } = await connect(t, budi);
    const [one] = await waiting(t, ana);
    const seen = JSON.stringify([
      await call(t, his, 'get_context'), await call(t, his, 'get_context', { space_id: ana.spaceId }), await call(t, his, 'suggest_context_update', { space_id: ana.spaceId, text: 'x', reason: 'y' }), await call(t, his, 'undo_last_change'),
      await (await ask(t, his, 'resources/list')).json(), await (await ask(t, his, 'resources/read', { uri: ME })).json(), await (await ask(t, his, 'resources/read', { uri: `beruang://context/space/${ana.spaceId}` })).json(),
      await t.query(api.claudeContext.get, { sessionToken: budi.sessionToken, spaceId: ana.spaceId }), await waiting(t, budi), await decide(t, budi, one.id, true), await t.query(api.workspaceRows.spaces, { sessionToken: budi.sessionToken }),
    ]);
    expect(seen).not.toContain('secret');
    await expect(t.mutation(api.claudeContext.set, { sessionToken: budi.sessionToken, spaceId: ana.spaceId, text: 'x', base: 0 })).rejects.toThrow(/Space not found/);
    expect([await textOf(t, ana, ana.spaceId), (await waiting(t, ana)).length]).toEqual(['secret brief', 2]);

    await t.mutation(api.workspace.deleteSpace, { sessionToken: ana.sessionToken, id: ana.spaceId });
    expect([(await waiting(t, ana)).map((s) => s.text), (await news(t, ana)).waiting]).toEqual([['secret idea about me'], 1]);
    expect(await t.run(async (ctx) => (await ctx.db.query('claudeContext').collect()).map((c) => c.text))).toEqual(['secret about me']);
    await t.run((ctx) => ctx.db.delete(ctx.db.normalizeId('users', ana.userId)!));
    await t.mutation(internal.adminUsers.purgeAccount, { ownerId: ana.userId, step: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    for (const table of ['claudeContext', 'contextSuggestions'] as const) expect(await t.run(async (ctx) => (await ctx.db.query(table).collect()).length), table).toBe(0);
  });
});

test('going on with a task: the newest progress comes first, and the prompt for it', async () => {
  const { t, ana, token } = await ready();
  await fill(t, ana);
  const note = async (kind: string, body: string) => { vi.setSystemTime(Date.now() + 1000); expect((await call(t, token, 'add_task_note', { task_id: 't-now', kind, body })).result.isError).toBeUndefined(); };
  await note('progress', 'Half of it');
  await note('progress', 'Nearly there. Next: send it');
  await note('prompt', 'Write the page');
  const { result } = await call(t, token, 'get_task', { task_id: 't-now' });
  const got = result.structuredContent;
  expect(got.last_progress).toMatchObject({ kind: 'progress', body: 'Nearly there. Next: send it' });
  expect(got.notes_from_claude.map((n: { kind: string; body: string }) => [n.kind, n.body])).toEqual([['prompt', 'Write the page'], ['progress', 'Half of it']]);
  const text = result.content[0].text as string;
  expect(text.indexOf('Where the work stands')).toBeGreaterThan(0);
  expect(text.indexOf('Where the work stands')).toBeLessThan(text.indexOf('## Note'));
  expect((await t.query(api.taskNotes.list, { sessionToken: ana.sessionToken, taskId: 't-now' }))!.notes.map((n) => n.kind)).toEqual(['prompt', 'progress', 'progress']);
  const prompt = (await (await ask(t, token, 'prompts/get', { name: 'lanjutkan_tugas', arguments: { task_id: 't-now' } })).json()).result.messages[0].content.text;
  for (const part of ['Task t-now', '(id: t-now)', 'get_task', 'get_context', 'add_task_note', 'progress']) expect(prompt).toContain(part);
  expect(prompt.length).toBeLessThan(10_000);
});
