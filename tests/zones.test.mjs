import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockIn, isZone, nextAt } from '../src/utils/zones.ts';

const at = (iso) => Date.parse(iso);
const next = (minutes, zone, now) => new Date(nextAt(minutes, zone, at(now))).toISOString().slice(0, 16);

test('a morning in another place', () => {
  assert.deepEqual(clockIn('Asia/Jakarta', at('2026-12-30T23:30:00Z')), { day: '2026-12-31', minutes: 390 });
  assert.equal(next(7 * 60, 'Asia/Jakarta', '2026-12-30T10:00:00Z'), '2026-12-31T00:00');
  assert.equal(next(7 * 60, 'Asia/Jakarta', '2026-12-30T23:59:00Z'), '2026-12-31T00:00');
  assert.equal(next(7 * 60, 'Asia/Jakarta', '2026-12-31T00:00:00Z'), '2027-01-01T00:00', 'never the same morning twice');
  assert.equal(next(7 * 60, 'Asia/Kathmandu', '2026-12-30T00:00:00Z'), '2026-12-30T01:15');
  assert.equal(next(0, 'UTC', '2026-12-30T00:00:01Z'), '2026-12-31T00:00');
});

test('stays at the same time when the clocks change', () => {
  // New York: from -5 to -4 on 14 March 2027, back on 7 November.
  assert.equal(next(7 * 60, 'America/New_York', '2027-03-13T12:30:00Z'), '2027-03-14T11:00');
  assert.equal(next(7 * 60, 'America/New_York', '2027-11-06T11:30:00Z'), '2027-11-07T12:00');
});

test('only real time zones', () => {
  assert.ok(isZone('Asia/Jakarta'));
  for (const no of ['', 'Mars/Base', 'x'.repeat(80)]) assert.equal(isZone(no), false);
});
