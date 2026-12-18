import assert from 'node:assert/strict';
import test from 'node:test';
import { editBlock, moveCheck, noteBody, notePreview, parseNote, toggleCheck } from '../src/utils/noteBlocks.ts';

test('the existing Baju note has six interactive boxes and a quote', () => {
  const body = '[ ] baju\n[ ]\n[]\n[ ] \n[ ]hha\n[ ]\n> helo';
  const rows = parseNote(body);
  assert.equal(rows.filter(r => r.kind === 'check').length, 6);
  assert.equal(rows.at(-1).kind, 'quote');
  assert.equal(noteBody(rows), body);
  rows[4] = toggleCheck(rows[4]);
  const reopened = parseNote(noteBody(rows));
  assert.equal(reopened[4].done, true);
  assert.equal(reopened[4].text, 'hha');
  reopened[4] = toggleCheck(reopened[4]);
  assert.equal(noteBody(reopened), body);
});

test('blank, uppercase, Markdown and indented checkboxes work alongside prose', () => {
  const body = 'Before\n\n - [X] read\n  [x]foo\n[]\n> Quote\nAfter\n';
  const rows = parseNote(body);
  assert.equal(noteBody(rows), body);
  assert.deepEqual(notePreview(body), { text: 'Before · read · foo · Quote · After', done: 2, total: 2 });
  assert.equal(noteBody(rows.map(row => row.done ? toggleCheck(row) : row)),
    'Before\n\n - [ ] read\n  [ ]foo\n[]\n> Quote\nAfter\n');
});

test('reordering open items leaves checked entries, text and quotes in place', () => {
  const rows = parseNote('Intro\n[ ] A\n[x] B\n[ ] C\n> Words\n[ ] D');
  assert.equal(noteBody(moveCheck(rows, 1, 5)), 'Intro\n[ ] C\n[x] B\n[ ] D\n> Words\n[ ] A');
  assert.equal(noteBody(moveCheck(rows, 5, 1)), 'Intro\n[ ] D\n[x] B\n[ ] A\n> Words\n[ ] C');
  assert.equal(moveCheck(rows, 1, 2), rows);
  assert.equal(moveCheck(rows, 1, 4), rows);
});

test('mobile newlines create editable items even without keydown', () => {
  const body = noteBody(editBlock(parseNote('[ ] milk\n> hi'), 0, 'milk\n'));
  assert.equal(body, '[ ] milk\n[ ] \n> hi');
  assert.equal(noteBody(editBlock(parseNote(body), 1, 'tea\ncoffee\n[x] bread')),
    '[ ] milk\n[ ] tea\n[ ] coffee\n[x] bread\n> hi');
});

test('a check on a duplicate label affects only the chosen row', () => {
  const rows = parseNote('[ ] apple\n[ ] apple\n[ ] apple');
  rows[1] = toggleCheck(rows[1]);
  assert.equal(noteBody(rows), '[ ] apple\n[x] apple\n[ ] apple');
});

test('editing one text block preserves blank lines and neighboring checklist rows', () => {
  const rows = parseNote('Intro\n\nPlain text\n[ ] Task\n> Source\n');
  assert.equal(noteBody(editBlock(rows, 0, 'Intro\n\nNew text')), 'Intro\n\nNew text\n[ ] Task\n> Source\n');
  assert.equal(noteBody(parseNote('')), '');
});
