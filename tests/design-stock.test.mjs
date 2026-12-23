import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exportAll } from '../src/design/exportAll.ts';
import { toPage, toCode } from '../src/design/model/codeExport.ts';
import { creditLines } from '../src/design/model/credits.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { insertPeep, PEEP_COLORS, peepBox, piecesOfPeep, readPeeps, somePeep } from '../src/design/model/peeps.ts';
import { toSvg } from '../src/design/model/svgExport.ts';

const file = (name) => readPeeps(readFileSync(new URL(`../src/design/assets/peeps/${name}.txt`, import.meta.url), 'utf8'));
const setOf = (pose) => ({ ...file('head'), ...file(pose) });
const kids = (doc, id) => Object.values(doc.nodes).filter((n) => n.parentId === id);

test('people: every drawing of every pose can be read, and heads sit on every body', () => {
  for (const pose of ['bust', 'standing', 'sitting']) {
    const set = setOf(pose);
    assert.ok(set.body.length > 10 && set.hair.length > 45 && set.face.length > 25 && set.beard.length > 12 && set.glasses.length > 6);
    for (const part of Object.values(set)) for (const d of part) for (const p of d.paths) assert.ok(/^(l|b|#[0-9A-Fa-f]{6})$/.test(p.color) && p.d.startsWith('M') && !/NaN/.test(p.d), d.name);
    set.body.forEach((_, i) => { const b = peepBox(set, somePeep(set, i, i)); assert.ok(b.width > 400 && b.height > 900 && b.height < 4000, `${pose} ${i}`); });
  }
});

test('people: the same number is the same person, and beards and glasses stay rare', () => {
  const set = setOf('bust');
  assert.deepEqual(somePeep(set, 7), somePeep(set, 7));
  const many = Array.from({ length: 200 }, (_, i) => somePeep(set, i));
  assert.ok(new Set(many.map((p) => p.hair)).size > 35);
  assert.ok(many.filter((p) => p.beard >= 0).length < 80);
  assert.equal(piecesOfPeep(set, { body: 0, hair: 0, face: 0, beard: -1, glasses: -1 }).length, 3);
});

test('people: land as named groups of vectors in the colors asked for, at the size asked for', () => {
  const set = setOf('standing');
  const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc);
  const id = insertPeep(e, set, { body: 3, hair: 5, face: 2, beard: 1, glasses: 0 }, { line: '#112233', skin: '#C68642', clothes: '#FF5626' }, page, 100, 50, 600);
  const next = e.finish(); const person = next.nodes[id];
  assert.ok(Math.abs(person.height - 600) < 3 && Math.abs(person.x - 100) < 3, JSON.stringify([person.x, person.height]));
  assert.ok(kids(next, id).length === 5 && kids(next, id).some((n) => n.name === 'Hair'));
  const colors = new Set(Object.values(next.nodes).filter((n) => n.type === 'vector').map((n) => n.fills[0].color));
  for (const c of ['#112233', '#C68642', '#FF5626']) assert.ok(colors.has(c), c);
  assert.equal(PEEP_COLORS.skin, '#FFFFFF');
});

const withPhotos = () => {
  const credit = (n) => ({ title: `Kopi ${n}`, by: 'Sari & Co', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', source: `https://commons.wikimedia.org/wiki/File:${n}.jpg` });
  const image = (id) => ({ id: `f${id}`, type: 'image', imageId: id, fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true });
  const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc);
  e.images = { a: { id: 'a', width: 10, height: 10, name: 'a', credit: credit(1) }, b: { id: 'b', width: 10, height: 10, name: 'b', credit: credit(2) }, again: { id: 'again', width: 10, height: 10, name: 'a', credit: credit(1) }, own: { id: 'own', width: 10, height: 10, name: 'own' } };
  const frame = e.insert(createNode('frame', { parentId: page, order: 'A', name: 'Post', exports: [{ id: 'x', format: 'svg', scale: 1, suffix: '' }] })).id;
  const put = (id, extra = {}) => e.insert(createNode('rectangle', { parentId: frame, order: e.topOrder(frame), fills: [solid('#FFFFFF'), image(id)], ...extra }));
  put('a'); put('again'); put('own'); put('b', { visible: false });
  return [e.finish(), frame];
};

test('credits: every shown photo once, none for hidden ones or your own', async () => {
  const [doc, frame] = withPhotos();
  assert.deepEqual(creditLines(doc, [frame]), ['“Kopi 1” by Sari & Co, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), https://commons.wikimedia.org/wiki/File:1.jpg']);
  const help = { lines: () => [], image: () => null, picture: () => null, pictures: new Map(), letters: () => null };
  assert.match(toSvg(doc, frame, { x: 0, y: 0, width: 100, height: 100 }, help), /<desc>Photo credits: “Kopi 1” by Sari &amp; Co/);
  assert.match(toPage(doc, frame, toCode(doc, frame, help)), /<!-- Photo credits:\n\s*“Kopi 1”/);
  const { unzipSync, strFromU8 } = await import('fflate');
  const zip = await exportAll({ exportSvg: async () => new Blob(['<svg/>']) }, doc, (n) => n.name);
  assert.match(strFromU8(unzipSync(new Uint8Array(await zip.arrayBuffer()))['CREDITS.txt']), /Kopi 1/);
});
