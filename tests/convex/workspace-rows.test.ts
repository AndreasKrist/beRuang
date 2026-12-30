import { describe, expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { makeUser, start, type T, type User } from './helpers';

const kinds = ['thoughts', 'notes', 'todos', 'canvasItems', 'drawings', 'commonplace', 'connections'] as const;
const whole = async (t: T, u: User) => (await t.query(api.workspace.getWorkspace, { sessionToken: u.sessionToken }))!;
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

async function fill(t: T, u: User, spaceId = u.spaceId, mark = u.userId.slice(-3)) {
  const base = { sessionToken: u.sessionToken, spaceId };
  for (const i of [1, 2, 3, 4]) {
    await t.mutation(api.workspace.upsertThought, { ...base, id: `th${mark}${i}`, title: `T${i}`, body: 'x', tags: [], pinned: false });
    await t.mutation(api.workspace.upsertTodo, { ...base, id: `todo${mark}${i}`, title: `D${i}`, done: false, priority: 'medium', createdAt: i });
  }
  await t.mutation(api.workspace.upsertNote, { ...base, id: `n${mark}`, title: 'N', body: '', tags: [], pinned: false, updatedAt: 1 });
  await t.mutation(api.workspace.upsertCanvasItem, { ...base, id: `c${mark}`, kind: 'sticky', x: 0, y: 0, width: 260, height: 180, zIndex: 1, tone: 'paper', title: '', content: '', updatedAt: 1 });
  await t.mutation(api.workspace.addDrawing, { ...base, id: `d${mark}`, tool: 'pen', color: '#16161A', size: 4, pointsJson: '[[1,2],[3,4]]', createdAt: 1 });
  await t.mutation(api.workspace.createConnection, { ...base, id: `l${mark}`, fromId: `th${mark}1`, fromType: 'thought', toId: `th${mark}2`, toType: 'thought', createdAt: 1 });
}

describe('the workspace in parts', () => {
  test('has the same rows as everything at once, and any division of them is complete', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    await fill(t, ana);
    const { sessionToken } = ana;
    const all = await whole(t, ana);
    expect((await t.query(api.workspaceRows.spaces, { sessionToken }))!.rows).toEqual(all.spaces);
    for (const kind of kinds) {
      const { rows, at } = (await t.query(api.workspaceRows[kind], { sessionToken }))!;
      expect(at).toHaveLength(rows.length);
      expect([...rows].sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual([...all[kind]].sort((a, b) => (a.id < b.id ? -1 : 1)));
      const cut = at[Math.floor(at.length / 2)];
      const [older, newer] = await Promise.all([
        t.query(api.workspaceRows[kind], { sessionToken, upTo: cut }), t.query(api.workspaceRows[kind], { sessionToken, after: cut }),
      ]);
      expect(ids([...older!.rows, ...newer!.rows])).toEqual(ids(rows));
    }
  });

  test('a guest gets the shared space and nothing else of its owner, a stranger gets nothing', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const budi = await makeUser(t, 'budi');
    await fill(t, ana);
    await t.run(async (ctx) => {
      await ctx.db.insert('spaces', { ownerId: ana.userId, clientId: 'private', name: 'P', accent: 'mint', motif: 'arch', createdAt: 1 });
      await ctx.db.insert('spaceMembers', { spaceOwnerId: ana.userId, spaceClientId: ana.spaceId, memberUserId: budi.userId, memberName: 'budi', memberEmail: '', joinedAt: 1 });
    });
    await fill(t, ana, 'private', 'secret');
    const sees = await whole(t, budi);
    for (const kind of kinds) {
      const { rows } = (await t.query(api.workspaceRows[kind], { sessionToken: budi.sessionToken }))!;
      expect(ids(rows)).toEqual(ids(sees[kind]));
      expect(rows.some((r) => r.spaceId === 'private')).toBe(false);
      expect(await t.query(api.workspaceRows[kind], { sessionToken: 'x'.repeat(40) })).toBeNull();
      expect(await t.query(api.workspaceRows[kind], {})).toBeNull();
    }
    expect((await t.query(api.workspaceRows.spaces, { sessionToken: budi.sessionToken }))!.rows.map((s) => [s.id, s.isShared])).toEqual(
      expect.arrayContaining([[budi.spaceId, false], [ana.spaceId, true]]));
    expect((await t.query(api.workspaceRows.thoughts, { sessionToken: budi.sessionToken }))!.rows).toHaveLength(4);
  });

  test('the limit of a plan holds, also after deleting, without counting every time', async () => {
    const t = start();
    const ana = await makeUser(t, 'ana');
    const { sessionToken, spaceId, userId } = ana;
    const add = (id: string) => t.mutation(api.workspace.upsertTodo, { sessionToken, id, spaceId, title: id, done: false, priority: 'medium', createdAt: 1 });
    await t.run(async (ctx) => { for (let i = 0; i < 398; i++) await ctx.db.insert('todos', { ownerId: userId, clientId: `old${i}`, spaceId, title: '', done: true, priority: 'low', createdAt: 1 }); });
    await add('a');
    await add('b');
    await expect(add('c')).rejects.toThrow('limit of 400 tasks');
    await t.mutation(api.workspace.deleteTodo, { sessionToken, id: 'a' });
    await add('c');
    await expect(add('d')).rejects.toThrow('limit of 400 tasks');
  });
});
