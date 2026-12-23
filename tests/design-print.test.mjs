import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createDocument, createNode, Edit, solid } from '../src/design/model/document.ts';
import { inkOf, pixelsToCmyk, proofTable, readProfile } from '../src/design/model/icc.ts';
import { writePdf, writeVectorPdf } from '../src/design/model/pdf.ts';

const profile = readProfile(new Uint8Array(readFileSync(new URL('../src/design/assets/icc/FOGRA39L_coated.icc', import.meta.url))));
const ink = (r, g, b) => profile.toCmyk(r / 255, g / 255, b / 255).map((v) => Math.round(v * 255));

test('CMYK: the same ink amounts as Little CMS, relative to the paper with black matched', () => {
  // From lcms2 with this profile, relative colorimetric and black point compensation.
  for (const [rgb, want] of [[[0, 0, 0], [218, 202, 137, 250]], [[255, 255, 255], [0, 0, 0, 0]], [[255, 0, 0], [0, 247, 251, 0]], [[128, 128, 128], [129, 105, 104, 43]], [[38, 83, 245], [209, 170, 0, 0]], [[255, 201, 40], [10, 58, 226, 0]], [[236, 61, 150], [14, 221, 8, 2]]]) {
    ink(...rgb).forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 2, `${rgb}: ${ink(...rgb)}`));
  }
  assert.equal(profile.name, 'FOGRA39L Coated');
});

test('CMYK: gray and black are black ink only, and get darker in step', () => {
  assert.deepEqual(inkOf(profile, 0, 0, 0), [0, 0, 0, 1]);
  assert.deepEqual(inkOf(profile, 1, 1, 1), [0, 0, 0, 0]);
  let last = 0;
  for (let v = 250; v >= 0; v -= 10) { const [c, m, y, k] = inkOf(profile, v / 255, v / 255, v / 255); assert.ok(!c && !m && !y && k >= last, `${v}`); last = k; }
  assert.ok(inkOf(profile, 0.1, 0.1, 0.4)[0] > 0.5, 'a dark blue stays blue');
});

test('CMYK: photos go the quick way and end up the same', () => {
  const px = []; const want = [];
  for (let i = 0; i < 300; i++) { const c = [(i * 37) % 256, (i * 91) % 256, (i * 13) % 256]; px.push(...c, 255); want.push(...ink(...c)); }
  const got = pixelsToCmyk(profile, new Uint8Array(px), 1);
  assert.equal(got.length, 1200);
  assert.ok(want.reduce((s, v, i) => s + Math.abs(v - got[i]), 0) / want.length < 1);
});

test('CMYK preview: paper stays white, loud colors get calmer, and a look is as printed', () => {
  const t = proofTable(profile);
  const at = (r, g, b) => [...t.slice((g * 1024 + b * 32 + r) * 4, (g * 1024 + b * 32 + r) * 4 + 3)];
  assert.ok(at(31, 31, 31).every((v) => v > 252));
  assert.ok(at(0, 31, 0)[0] > 40 || at(0, 31, 0)[1] < 190, `pure green can't be printed: ${at(0, 31, 0)}`);
});

test('CMYK PDF: no RGB left in it, and the profile inside', () => {
  const doc = createDocument('t'); const page = Object.keys(doc.pages)[0]; const e = new Edit(doc);
  const f = e.insert(createNode('frame', { parentId: page, order: 'V', width: 100, height: 100, fills: [solid('#FF0000')] })).id;
  e.insert(createNode('rectangle', { parentId: f, order: 'A', width: 50, height: 50, fills: [{ id: 'g', type: 'linear', angle: 90, opacity: 1, visible: true, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#2653F5' }] }] }));
  e.insert(createNode('rectangle', { parentId: f, order: 'B', width: 50, height: 50, fills: [{ id: 'i', type: 'image', imageId: 'x', fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }] }));
  const next = e.finish();
  const bytes = writeVectorPdf([{ doc: next, id: f, bounds: { x: 0, y: 0, width: 100, height: 100 } }], { lines: () => [], image: () => ({ jpeg: new Uint8Array(), inks: new Uint8Array([1, 2, 3]), alpha: new Uint8Array([4]), pixelWidth: 1, pixelHeight: 1 }), imageBox: () => ({ x: 0, y: 0, width: 50, height: 50 }) }, { colorSpace: 'cmyk', profile });
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(!/DeviceRGB|\d rg\b|\d RG\b/.test(text));
  assert.ok(text.includes('0 0.968 0.985 0 k'), 'pure red in ink');
  assert.match(text, /\/OutputIntents \[<< \/Type \/OutputIntent \/S \/GTS_PDFX \/OutputConditionIdentifier \(FOGRA39\)/);
  assert.match(text, /\/Predictor 2 \/Colors 4/);
  assert.match(text, /\/N 4 \/Alternate \/DeviceCMYK \/Length 121368/);
  const picture = Buffer.from(writePdf([{ jpeg: new Uint8Array(), inks: new Uint8Array([9]), pixelWidth: 1, pixelHeight: 1, width: 10, height: 10 }], { colorSpace: 'cmyk', profile })).toString('latin1');
  assert.ok(!picture.includes('DeviceRGB') && picture.includes('/OutputIntents'));
});
