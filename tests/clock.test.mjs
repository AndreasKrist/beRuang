import assert from 'node:assert/strict';
import test from 'node:test';
import { clockText, readClock } from '../src/utils/clock.ts';
import { withoutEmptySteps } from '../src/utils/spaceItems.ts';
import { readTask } from '../src/utils/taskText.ts';
import { nextDay } from '../src/utils/repeat.ts';
import { withDay, withRepeat, withTime } from '../src/utils/timing.ts';

test('one way to write a time, 24 hours or 12', () => {
  assert.deepEqual(['00:05', '12:00', '15:00'].map((t) => clockText(t, 'en', true)), ['12:05 AM', '12:00 PM', '3:00 PM']);
  assert.equal(clockText('15:00', 'id'), '15:00');
});

test('a time as people type it in a field', () => {
  for (const [from, to] of [['15:30', '15:30'], ['1530', '15:30'], ['930', '09:30'], ['3', '15:00'], ['03:00', '03:00'], ['3 pm', '15:00'], ['3:15 PM', '15:15'], ['12:05 AM', '00:05'], ['jam 7', '07:00'], ['8 malam', '20:00'], ['25', null], ['12:75', null], ['soon', null]]) assert.equal(readClock(from), to, from);
});

test('a day, time and repeat that fit together', () => {
  const [thursday, friday, monday] = ['2026-12-31', '2027-01-01', '2027-01-04'];
  assert.deepEqual(withTime({}, '09:00', thursday, '10:00').dueDate, friday, 'too late for today');
  assert.deepEqual(withTime({}, '19:00', thursday, '10:00').dueDate, thursday);
  assert.equal(withRepeat({}, 'weekly:1', thursday).dueDate, monday);
  assert.equal(withRepeat({ dueDate: friday, dueTime: '15:00' }, 'weekly:1', thursday).dueDate, friday, 'a chosen day is the first time');
  assert.equal(withRepeat({ dueDate: monday, repeat: 'weekly:1' }, 'weekly:3', thursday).dueDate, '2027-01-06', 'a day that followed moves along');
  assert.equal(nextDay('weekly:1', friday, friday), monday, 'and then every Monday');
  assert.equal(withRepeat(withTime({}, '09:00', thursday, '10:00'), 'weekly:1', thursday).dueDate, monday, 'only a time was chosen, not the day');
  assert.equal(withRepeat(withTime(withDay({}, friday), '15:00', thursday, '10:00'), 'weekly:1', thursday).dueDate, friday);
  const none = withDay({ dueDate: friday, dueTime: '15:00', repeat: 'daily' }, undefined);
  assert.deepEqual([none.dueDate, none.dueTime, none.repeat], [undefined, undefined, undefined]);
});

test('a part of what was read can go back into the words', () => {
  const now = new Date(2026, 11, 31, 10, 0);
  const read = (keep) => { const g = readTask('kirim laporan besok jam 3 tiap senin', now, keep); return [g.title, g.dueDate, g.dueTime, g.repeat]; };
  assert.deepEqual(read({}), ['kirim laporan', '2027-01-01', '15:00', 'weekly:1']);
  assert.deepEqual(read({ time: true }), ['kirim laporan jam 3', '2027-01-01', undefined, 'weekly:1']);
  assert.deepEqual(read({ repeat: true }), ['kirim laporan tiap senin', '2027-01-01', '15:00', undefined]);
});

test('sub-tasks without words are left out when read', () => {
  const step = (title) => ({ id: title || 'x', title, done: false });
  const [a, b, c] = [{ id: 'a', subtasks: [step('one'), step(' ')] }, { id: 'b', subtasks: [step('')] }, { id: 'c' }];
  assert.deepEqual(withoutEmptySteps([a, b, c]).map((t) => t.subtasks?.length), [1, undefined, undefined]);
  const clean = [c];
  assert.equal(withoutEmptySteps(clean), clean, 'the same list when there is nothing to do');
});
