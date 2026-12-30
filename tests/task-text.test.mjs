import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanRepeat, nextDay, nextId, repeatFrom, repeatLabel } from '../src/utils/repeat.ts';
import { readTask, readTodoPrefix } from '../src/utils/taskText.ts';

/** A Wednesday, twenty past ten in the morning. */
const now = new Date(2026, 11, 30, 10, 20);
const read = (text) => { const g = readTask(text, now); return g && [g.title, g.dueDate, g.dueTime, g.repeat].map((x) => x ?? '').join(' | ').replace(/( \| )+$/, ''); };
const all = (cases) => { for (const [text, want] of Object.entries(cases)) assert.equal(read(text), want, text); };

test('days, in Indonesian and English', () => all({
  'kirim laporan hari ini': 'kirim laporan | 2026-12-30',
  'Kirim laporan besok': 'Kirim laporan | 2026-12-31',
  'send the report tomorrow': 'send the report | 2026-12-31',
  'bayar listrik lusa': 'bayar listrik | 2027-01-01',
  'call Budi the day after tomorrow': 'call Budi | 2027-01-01',
  'rapat senin': 'rapat | 2027-01-04',
  'rapat hari jumat': 'rapat | 2027-01-01',
  'rapat Jum\'at sore': 'rapat | 2027-01-01 | 16:00',
  'review on friday': 'review | 2027-01-01',
  'review by fri': 'review | 2027-01-01',
  'rapat rabu': 'rapat | 2027-01-06',
  'rapat rabu ini': 'rapat | 2026-12-30',
  'arisan minggu': 'arisan | 2027-01-03',
  'servis motor minggu depan': 'servis motor | 2027-01-04',
  'plan the trip next week': 'plan the trip | 2027-01-04',
  'rapat jumat depan': 'rapat | 2027-01-08',
  'lunch next friday': 'lunch | 2027-01-08',
  'cek hasil 3 hari lagi': 'cek hasil | 2027-01-02',
  'check in 2 weeks': 'check | 2027-01-13',
}));

test('dates', () => all({
  'ulang tahun ibu 5 jan': 'ulang tahun ibu | 2027-01-05',
  'bayar pajak 5 Januari 2028': 'bayar pajak | 2028-01-05',
  'renew passport January 5th': 'renew passport | 2027-01-05',
  'launch on Mar 3 at 9am': 'launch | 2027-03-03 | 09:00',
  'pesta 31 des': 'pesta | 2026-12-31',
  'bayar kos tgl 5': 'bayar kos | 2027-01-05',
  'bayar kos tanggal 30': 'bayar kos | 2026-12-30',
  'bayar kos tgl 5/2': 'bayar kos | 2027-02-05',
  'deadline 2027-02-10': 'deadline | 2027-02-10',
  'rapat 31 feb': null,
}));

test('times', () => all({
  'kirim laporan besok jam 3': 'kirim laporan | 2026-12-31 | 15:00',
  'Tes kirim laporan besok jam 3': 'Tes kirim laporan | 2026-12-31 | 15:00',
  'besok jam 3 kirim laporan': 'kirim laporan | 2026-12-31 | 15:00',
  'telepon ibu 15:00': 'telepon ibu | 2026-12-30 | 15:00',
  'sarapan bareng 07:30': 'sarapan bareng | 2026-12-31 | 07:30',
  'jemput adik 3 sore': 'jemput adik | 2026-12-30 | 15:00',
  'jemput adik besok jam 7 pagi': 'jemput adik | 2026-12-31 | 07:00',
  'nonton jam 8 malam': 'nonton | 2026-12-30 | 20:00',
  'rapat senin jam 09.30': 'rapat | 2027-01-04 | 09:30',
  'rapat besok pukul 15.30': 'rapat | 2026-12-31 | 15:30',
  'rapat besok jam setengah 4': 'rapat | 2026-12-31 | 15:30',
  'olahraga besok pagi': 'olahraga | 2026-12-31 | 08:00',
  'nonton nanti malam': 'nonton | 2026-12-30 | 19:00',
  'movie tonight': 'movie | 2026-12-30 | 19:00',
  'call mom tomorrow at 3': 'call mom | 2026-12-31 | 15:00',
  'call mom 3:30pm': 'call mom | 2026-12-30 | 15:30',
  'standup at 9 tomorrow': 'standup | 2026-12-31 | 09:00',
  'obat jam 12 siang': 'obat | 2026-12-30 | 12:00',
}));

test('again and again', () => all({
  'olahraga tiap senin': 'olahraga | 2027-01-04 |  | weekly:1',
  'olahraga tiap senin dan kamis jam 6 pagi': 'olahraga | 2026-12-31 | 06:00 | weekly:1,4',
  'gym every mon, wed and fri': 'gym | 2026-12-30 |  | weekly:1,3,5',
  'minum obat tiap hari jam 9 malam': 'minum obat | 2026-12-30 | 21:00 | daily',
  'journal every day at 8am': 'journal | 2026-12-31 | 08:00 | daily',
  'water the plants every morning': 'water the plants | 2026-12-31 | 08:00 | daily',
  'cek email setiap hari kerja': 'cek email | 2026-12-30 |  | weekdays',
  'laporan tiap minggu': 'laporan | 2026-12-30 |  | weekly:3',
  'gereja tiap hari minggu': 'gereja | 2027-01-03 |  | weekly:0',
  'bayar kos tiap tanggal 5': 'bayar kos | 2027-01-05 |  | monthly:5',
  'pay rent every 1st': 'pay rent | 2027-01-01 |  | monthly:1',
  'backup tiap bulan': 'backup | 2026-12-30 |  | monthly:30',
}));

test('ordinary words stay words', () => all({
  'beli kopi': null,
  'beli jam tangan': null,
  'pesan hotel 3 malam': null,
  'baca buku tentang hari kemerdekaan': null,
  'sit in the sun': null,
  'the cat sat down': null,
  'olahraga pagi': null,
  'kerja 3 jam': null,
  'beli 5 mangga': null,
  'read "Tomorrow and tomorrow"': null,
  'baca https://example.com/besok': null,
  'besok': null,
  'meet at 3 cafes': null,
  'harga 15.00': null,
  'minggu yang sibuk sekali besok': 'minggu yang sibuk sekali | 2026-12-31',
}));

test('the next one comes on the right day, never in the past', () => {
  assert.equal(nextDay('weekly:1', '2027-01-04', '2027-01-04'), '2027-01-11');
  assert.equal(nextDay('weekly:1', '2027-01-04', '2027-01-06'), '2027-01-11', 'done two days late');
  assert.equal(nextDay('weekly:1', '2027-01-04', '2027-01-20'), '2027-01-25', 'weeks were missed');
  assert.equal(nextDay('weekly:1', '2027-01-11', '2027-01-08'), '2027-01-18', 'done early');
  assert.equal(nextDay('daily', '2026-12-31', '2026-12-31'), '2027-01-01');
  assert.equal(nextDay('daily', '2026-12-30', '2026-12-31'), '2026-12-31', 'yesterday’s done today: today’s still comes');
  assert.equal(nextDay('weekdays', '2027-01-01', '2027-01-01'), '2027-01-04');
  assert.equal(nextDay('monthly:31', '2027-01-31', '2027-01-31'), '2027-02-28');
  assert.equal(nextDay('monthly:31', '2027-02-28', '2027-02-28'), '2027-03-31');
  assert.equal(repeatFrom('monthly:5', '2026-12-30'), '2027-01-05');
  assert.equal(nextId('todo-abc-x', '2027-01-11'), 'todo-abc-x-r20270111');
  assert.equal(nextId('todo-abc-x-r20270111', '2027-01-18'), 'todo-abc-x-r20270118');
});

test('repeats are checked and named in both languages', () => {
  assert.equal(cleanRepeat('weekly:4,1,1'), 'weekly:1,4');
  assert.equal(cleanRepeat('weekly:0,1,2,3,4,5,6'), 'daily');
  for (const bad of ['', 'weekly', 'weekly:', 'weekly:7', 'monthly:0', 'monthly:32', 'monthly:1,2', 'yearly', 5, undefined]) assert.equal(cleanRepeat(bad), null, String(bad));
  assert.equal(repeatLabel('weekly:0,1', 'id'), 'Tiap Senin dan Minggu');
  assert.equal(repeatLabel('monthly:3', 'en'), 'Every month on the 3rd');
});

test('a text that starts as a task', () => {
  assert.equal(readTodoPrefix('[] beli susu'), 'beli susu');
  assert.equal(readTodoPrefix('- [ ] beli susu'), 'beli susu');
  assert.equal(readTodoPrefix('todo: beli kopi besok'), 'beli kopi besok');
  assert.equal(readTodoPrefix('TODO:x'), 'x');
  for (const no of ['todo list', '[x] done', 'todo:', '[[Dieter Rams]]', '- milk']) assert.equal(readTodoPrefix(no), null, no);
});
