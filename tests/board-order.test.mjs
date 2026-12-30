import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveOnBoard, sortBoard } from '../src/utils/boardOrder.ts';

const at = (time) => `ci-${(1_800_000_000_000 + time).toString(36)}-x`;
const card = (time, extra) => ({ id: at(time) + (extra?.tag ?? ''), x: 0, y: 0, ...extra });
const names = (cards) => sortBoard(cards).map((c) => c.name);
const move = (cards, name, before) => {
  const line = sortBoard(cards);
  const next = moveOnBoard(line, line.find((c) => c.name === name).id, before === null ? null : line.find((c) => c.name === before).id);
  return { cards: cards.map((c) => (next.has(c.id) ? { ...c, boardOrder: next.get(c.id) } : c)), saved: next.size };
};
const four = () => ['a', 'b', 'c', 'd'].map((name, i) => card(40_000 - i * 10_000, { name }));

test('new cards come first, and moving one saves one', () => {
  assert.deepEqual(names(four()), ['a', 'b', 'c', 'd']);
  for (const [name, before, want] of [['d', 'a', 'dabc'], ['d', 'b', 'adbc'], ['a', null, 'bcda'], ['a', 'd', 'bcad'], ['c', 'b', 'acbd']]) {
    const next = move(four(), name, before);
    assert.equal(names(next.cards).join(''), want);
    assert.equal(next.saved, 1);
  }
  assert.equal(move(four(), 'a', 'b').saved, 0, 'already there');
});

test('a card made later still comes on top', () => {
  const { cards } = move(four(), 'c', 'a');
  assert.deepEqual(names([...cards, card(90_000, { name: 'new' })]), ['new', 'c', 'a', 'b', 'd']);
});

test('photos added in the same moment, and the same place used again and again, always find room', () => {
  let cards = Array.from({ length: 8 }, (_, i) => card(0, { name: String(i), x: i, tag: i }));
  cards = move(cards, '7', '1').cards;
  assert.equal(names(cards).join(''), '07123456');
  for (let i = 0; i < 200; i++) {
    const line = names(cards);
    const [name, before] = i % 2 ? [line[7], line[1]] : [line[0], line[4]];
    const want = line.filter((n) => n !== name); want.splice(want.indexOf(before), 0, name);
    cards = move(cards, name, before).cards;
    assert.deepEqual(names(cards), want);
  }
});
