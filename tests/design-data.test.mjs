import assert from 'node:assert/strict';
import test from 'node:test';
import { sizeText, zipFiles } from '../src/design/exportAll.ts';
import { chartNumbers, drawChart, insertChart, newChart, niceTicks } from '../src/design/model/charts.ts';
import { readAmount, readCells } from '../src/design/model/dataText.ts';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { insertQr, qrModules, qrPaths } from '../src/design/model/qr.ts';
import { resizeCopies } from '../src/design/model/resizeCopies.ts';
import { cellAt, changeTable, insertTable, setTableData, tableAbove, tableData } from '../src/design/model/table.ts';
import { fromUnit, printGuides, ptPerPx, toUnit } from '../src/design/model/units.ts';

const start = (fn) => { const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc); const out = fn(e, page); return [e.finish(), out, page]; };
const again = (doc, fn) => { const e = new Edit(doc); fn(e); return e.finish(); };

test('units: millimetres, inches and what a PDF point is', () => {
  assert.equal(Math.round(toUnit(794, { unit: 'mm', dpi: 96 })), 210);
  assert.equal(fromUnit(2, { unit: 'in', dpi: 300 }), 600);
  assert.equal(ptPerPx(undefined), 0.75);
  assert.equal(ptPerPx({ print: { unit: 'mm', dpi: 300 } }), 0.24);
  const n = createNode('frame', { parentId: 'x', order: 'V', width: 100, height: 200, print: { unit: 'mm', dpi: 96, margin: 10, safe: 60, bleed: 3 } });
  assert.deepEqual(printGuides(n).map((g) => g.kind), ['margin', 'bleed'], 'a safe area bigger than the frame is no area');
  assert.equal(Math.round(printGuides(n)[1].rect.x), -11);
});

test('resize: backgrounds follow the edges, everything else keeps its shape', () => {
  const [doc, ids] = start((e, p) => {
    const f = e.insert(createNode('frame', { parentId: p, order: 'V', name: 'Post', width: 1000, height: 1000 })).id;
    const add = (type, o) => e.insert(createNode(type, { parentId: f, order: e.topOrder(f), ...o })).id;
    add('rectangle', { name: 'Back', width: 1000, height: 1000 });
    add('ellipse', { name: 'Middle', x: 400, y: 400, width: 200, height: 200 });
    add('rectangle', { name: 'Corner', x: 880, y: 880, width: 100, height: 100, constraints: { h: 'right', v: 'bottom' } });
    return resizeCopies(e, f, [{ name: 'Story', width: 1080, height: 1920 }, { name: 'Wide', width: 1500, height: 500 }]);
  });
  const kid = (f, name) => Object.values(doc.nodes).find((n) => n.parentId === f && n.name === name);
  assert.deepEqual(ids.map((id) => [doc.nodes[id].width, doc.nodes[id].height, doc.nodes[id].name]), [[1080, 1920, 'Post – Story'], [1500, 500, 'Post – Wide']]);
  for (const [f, w, h] of [[ids[0], 1080, 1920], [ids[1], 1500, 500]]) {
    const back = kid(f, 'Back'); assert.deepEqual([back.x, back.y, back.width, back.height].map(Math.round), [0, 0, w, h]);
    const mid = kid(f, 'Middle'); assert.equal(Math.round(mid.width), Math.round(mid.height)); assert.ok(Math.abs(mid.x + mid.width / 2 - w / 2) < 1 && Math.abs(mid.y + mid.height / 2 - h / 2) < 1);
    const c = kid(f, 'Corner'); const s = Math.min(w, h) / 1000; assert.ok(Math.abs(w - c.x - c.width - 20 * s) < 1 && Math.abs(h - c.y - c.height - 20 * s) < 1);
  }
  assert.ok(doc.nodes[ids[1]].x > doc.nodes[ids[0]].x + 1080);
});

test('tables: rows and columns come and go, words and looks stay where they belong', () => {
  let [doc, id] = start((e, p) => insertTable(e, p, 0, 0, 600, 'T', [['Item', 'Price'], ['Tea', '5'], ['Cake', '9']]));
  const cells = () => tableData(doc.nodes, id);
  assert.equal(doc.nodes[id].width, 600);
  assert.ok(doc.nodes[id].height >= 120);
  doc = again(doc, (e) => changeTable(e, id, { row: 1, column: 0 }, 'row-before'));
  assert.deepEqual(cells().map((r) => r[0]), ['Item', '', 'Tea', 'Cake']);
  doc = again(doc, (e) => changeTable(e, id, { row: 1, column: 1 }, 'column-after'));
  assert.deepEqual(cells()[2], ['Tea', '5', '']);
  doc = again(doc, (e) => changeTable(e, id, { row: 0, column: 0 }, 'column-remove'));
  assert.deepEqual(cells(), [['Price', ''], ['', ''], ['5', ''], ['9', '']]);
  doc = again(doc, (e) => setTableData(e, id, [['A', 'B', 'C'], ['1', '2', '3']]));
  assert.deepEqual(cells(), [['A', 'B', 'C'], ['1', '2', '3']]);
  const text = Object.values(doc.nodes).find((n) => n.text === '3');
  assert.equal(tableAbove(doc.nodes, text.id), id);
  assert.deepEqual(cellAt(doc.nodes, id, text.id), { row: 1, column: 2 });
  assert.equal(Object.values(doc.nodes).find((n) => n.text === 'C').textStyle.fontWeight, 700, 'a new header cell looks like the header');
  assert.equal(text.textStyle.fontWeight, 400);
});

test('data: pasted cells and numbers, written the English or the Indonesian way', () => {
  assert.deepEqual(readCells('a\tb\r\n1\t2\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(readCells('"x, y",2\nz,"say ""hi"""'), [['x, y', '2'], ['z', 'say "hi"']]);
  for (const [text, n] of [['1200', 1200], ['1,200.5', 1200.5], ['1.200,5', 1200.5], ['Rp 18.000', 18000], ['45%', 45], ['-3,5', -3.5], ['0.125', 0.125], ['1.234.567', 1234567], ['n/a', 0], ['', 0]]) assert.equal(readAmount(text), n, text);
});

test('charts: every kind draws, also with nothing, negatives or one point', () => {
  assert.deepEqual(niceTicks(0, 74), [0, 20, 40, 60, 80]);
  assert.deepEqual(niceTicks(-12, 30), [-20, -10, 0, 10, 20, 30]);
  assert.deepEqual(chartNumbers([['', 'A'], ['x', '1.500']]), { labels: ['x'], series: [{ name: 'A', values: [1500] }] });
  for (const kind of ['bar', 'line', 'area', 'pie', 'donut']) {
    for (const data of [[['', 'A', 'B'], ['x', '3', '-1'], ['y', '5', '8']], [['', 'A'], ['x', '4']], [['', 'A']], [['', 'A'], ['x', '0'], ['y', '0']]]) {
      const [doc, id] = start((e, p) => insertChart(e, { ...newChart(kind, data), values: true }, p, 0, 0, 500, 320, 'C'));
      for (const n of Object.values(doc.nodes)) assert.ok([n.x, n.y, n.width, n.height].every(Number.isFinite), `${kind} ${JSON.stringify(data)} ${n.name}`);
      const before = Object.keys(doc.nodes).length;
      const after = again(doc, (e) => drawChart(e, id, doc.nodes[id].chart));
      assert.equal(Object.keys(after.nodes).length, before, 'drawing again adds nothing');
    }
  }
  const [doc] = start((e, p) => insertChart(e, newChart('bar', [['', 'A'], ['x', '10'], ['y', '20']]), p, 0, 0, 500, 320, 'C'));
  const [a, b] = Object.values(doc.nodes).filter((n) => n.type === 'rectangle');
  assert.ok(Math.abs(b.height / a.height - 2) < 0.02);
});

test('qr: a square code that grows with the text, and says when it is too long', () => {
  const small = qrModules({ text: 'hi', level: 'L', soft: false });
  assert.equal(small.length, 21);
  assert.ok(qrModules({ text: 'https://getberuang.com/a/longer/link?with=things', level: 'H', soft: false }).length > 30);
  assert.equal(qrModules({ text: 'x'.repeat(5000), level: 'H', soft: false }), null);
  assert.ok(qrPaths(small, true).length > qrPaths(small, false).length);
  const [doc, id] = start((e, p) => insertQr(e, { text: 'Halo ☕', level: 'M', soft: false }, p, 10, 10, 200, 'QR'));
  const code = Object.values(doc.nodes).find((n) => n.parentId === id);
  assert.deepEqual([doc.nodes[id].width, doc.nodes[id].height, code.width, code.vector.evenOdd], [200, 200, 200, true]);
  void solid;
});

test('zip: names stay apart, sizes read well', async () => {
  const { unzipSync, strFromU8 } = await import('fflate');
  const zip = await zipFiles([{ name: 'A.svg', blob: new Blob(['one']) }, { name: 'a.svg', blob: new Blob(['two']) }, { name: 'b@2x.png', blob: new Blob(['x']) }]);
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ['A.svg', 'a 2.svg', 'b@2x.png']);
  assert.equal(strFromU8(files['a 2.svg']), 'two');
  assert.equal(sizeText(1536, 'en'), '1.5 KB');
  assert.equal(sizeText(3 * 1024 * 1024, 'id'), '3 MB');
});
