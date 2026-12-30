import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupTodos, whenLabel } from '../src/utils/dueDates.ts';
import { dueNow, LATE_MS } from '../src/utils/reminders.ts';

const now = new Date(2026, 11, 30, 15, 0, 5);
const task = (id, extra) => ({ id, spaceId: 's', title: id, done: false, priority: 'medium', createdAt: 1, dueDate: '2026-12-30', ...extra });

test('speaks up when the time has come, once', () => {
  const todos = [task('now', { dueTime: '15:00' }), task('later', { dueTime: '15:01' }), task('done', { dueTime: '15:00', done: true }), task('no time'), task('morning', { dueTime: '09:00' }),
    task('half past', { dueTime: '14:30' }), task('made after its time', { dueTime: '14:50', createdAt: now.getTime() - 60_000 }), task('tomorrow', { dueDate: '2026-12-31', dueTime: '15:00' })];
  assert.deepEqual(dueNow(todos, [], now.getTime()).map((t) => t.id), ['half past', 'now']);
  assert.deepEqual(dueNow(todos, ['now@2026-12-30T15:00'], now.getTime()).map((t) => t.id), ['half past']);
  assert.equal(dueNow([todos[0]], [], now.getTime() + LATE_MS).length, 0);
  // A new time is a new reminder.
  assert.equal(dueNow([task('now', { dueTime: '14:59' })], ['now@2026-12-30T15:00'], now.getTime()).length, 1);
});

test('tasks with a time come first in their day, in order', () => {
  const g = groupTodos([task('any', { priority: 'high' }), task('evening', { dueTime: '19:00' }), task('noon', { dueTime: '12:00' })], now);
  assert.deepEqual(g.today.map((t) => t.id), ['noon', 'evening', 'any']);
  assert.equal(whenLabel(task('x', { dueDate: '2026-12-31', dueTime: '15:00' }), 'id', now), 'Besok, 15:00');
});
