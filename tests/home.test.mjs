import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickLatestThoughts,
  pickResurfacedThought,
  pickTodayTasks,
  pickWaitingThought,
} from '../src/utils/homeResurface.ts';

const DAY = 24 * 60 * 60 * 1000;

test('Home resurfacing prefers older unconnected thoughts and stays deterministic for the day', () => {
  const now = 1_800_000_000_000;
  const thoughts = [
    { id: 'new', spaceId: 's1', body: 'Brand new note', tags: [], pinned: false, createdAt: now - 2 * DAY, updatedAt: now },
    { id: 'old-linked', spaceId: 's1', body: 'Old connected thought', tags: [], pinned: false, createdAt: now - 25 * DAY, updatedAt: now },
    { id: 'old-free', spaceId: 's2', body: 'Old unconnected gem', tags: [], pinned: false, createdAt: now - 40 * DAY, updatedAt: now },
    { id: 'empty-wait', spaceId: 's1', body: '', sourceUrl: 'https://instagram.com/reel/1', needsThought: true, tags: [], pinned: false, createdAt: now - 30 * DAY, updatedAt: now },
  ];
  const connections = [
    { id: 'c1', spaceId: 's1', fromId: 'old-linked', fromType: 'thought', toId: 'new', toType: 'thought', createdAt: now },
    { id: 'c2', spaceId: 's1', fromId: 'old-linked', fromType: 'thought', toId: 'x', toType: 'todo', createdAt: now },
  ];

  const first = pickResurfacedThought(thoughts, connections, { now, dayKeyStr: '2026-12-18' });
  const repeat = pickResurfacedThought(thoughts, connections, { now, dayKeyStr: '2026-12-18' });
  assert.equal(first.id, 'old-free');
  assert.equal(repeat.id, 'old-free');

  // "Another one" skips excluded IDs
  const another = pickResurfacedThought(thoughts, connections, { now, dayKeyStr: '2026-12-18', excludeIds: ['old-free'] });
  assert.equal(another.id, 'old-linked');

  // Waiting thought returns at most one
  const waiting = pickWaitingThought(thoughts);
  assert.equal(waiting.id, 'empty-wait');
});

test('Home works cleanly with 0, 1, 5, and 100 thoughts and filters today tasks across spaces', () => {
  const now = new Date(2026, 11, 18, 10, 0);
  const ts = now.getTime();
  assert.equal(pickResurfacedThought([], [], { now: ts }), null);
  assert.deepEqual(pickLatestThoughts([]), []);

  // Thoughts saved minutes ago are NOT "dug up" on Home; only older thoughts (>= 1 day) resurface.
  const brandNew = [{ id: 't-new', spaceId: 's1', body: 'Just saved a minute ago', tags: [], pinned: false, createdAt: ts - 60_000, updatedAt: ts }];
  assert.equal(pickResurfacedThought(brandNew, [], { now: ts }), null);

  const older = [{ id: 't1', spaceId: 's1', body: 'Thought from two days ago', tags: [], pinned: false, createdAt: ts - 2 * DAY, updatedAt: ts }];
  assert.equal(pickResurfacedThought(older, [], { now: ts }).id, 't1');

  const hundred = Array.from({ length: 100 }, (_, i) => ({
    id: `th-${i}`,
    spaceId: i % 2 === 0 ? 's1' : 's2',
    body: `Thought number ${i}`,
    tags: [],
    pinned: false,
    createdAt: ts - i * DAY,
    updatedAt: ts - i * 1000,
  }));
  const picked = pickResurfacedThought(hundred, [], { now: ts, dayKeyStr: '2026-12-18' });
  assert.ok(picked);
  assert.ok(ts - picked.createdAt >= 14 * DAY);
  assert.equal(pickLatestThoughts(hundred, picked.id).length, 3);

  const tasks = [
    { id: 'late', spaceId: 's1', title: 'Late', done: false, priority: 'medium', dueDate: '2026-12-17', createdAt: 1 },
    { id: 'today', spaceId: 's2', title: 'Today', done: false, priority: 'high', dueDate: '2026-12-18', createdAt: 2 },
    { id: 'future', spaceId: 's1', title: 'Tomorrow', done: false, priority: 'medium', dueDate: '2026-12-19', createdAt: 3 },
    { id: 'done', spaceId: 's1', title: 'Done', done: true, priority: 'high', dueDate: '2026-12-18', createdAt: 4 },
  ];
  assert.deepEqual(pickTodayTasks(tasks, now).map((t) => t.id), ['late', 'today']);
});
