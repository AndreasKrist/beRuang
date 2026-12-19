import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatSavings } from '../src/utils/planLimits.ts';
import { linkWire } from '../src/utils/canvasGeometry.ts';

const read = (rel) => fs.readFileSync(path.resolve(import.meta.dirname, '..', rel), 'utf8');

test('image savings stay visible at every size', () => {
  const KB = 1024;
  assert.deepEqual(formatSavings(250 * KB, 165 * KB), { before: '250 KB', after: '165 KB' });
  assert.deepEqual(formatSavings(1.24 * KB * KB, 0.9 * KB * KB), { before: '1.24 MB', after: '0.90 MB' });
  const big = formatSavings(14.2 * KB * KB, 13.9 * KB * KB);
  assert.notEqual(big.before, big.after);
});

const overlaps = (a, b) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('the link chip clears both cards and stays on the line', () => {
  const card = (x, y, width = 280, height = 240) => ({ x, y, width, height });
  const photo = card(60, 120);
  const others = {
    'far right': card(900, 120),
    'diagonal': card(380, 400, 240, 180),
    'gap narrower than the chip': card(370, 120),
    'touching': card(340, 120),
    'just below': card(60, 372),
    'overlapping': card(200, 200),
    'much bigger': card(420, -400, 900, 1200),
  };
  for (const [name, other] of Object.entries(others)) {
    for (const label of ['linked', 'terhubung', 'a much longer reason for the link']) {
      const { x1, y1, cx, cy, x2, y2, chip } = linkWire(photo, other, label);
      assert.equal(overlaps(chip, photo), false, `${name}: chip covers the photo card`);
      assert.equal(overlaps(chip, other), false, `${name}: chip covers the other card`);
      const mid = { x: chip.x + chip.width / 2, y: chip.y + chip.height / 2 };
      const nearest = Math.min(
        ...Array.from({ length: 2001 }, (_, i) => {
          const t = i / 2000;
          const at = (a, c, b) => (1 - t) ** 2 * a + 2 * t * (1 - t) * c + t ** 2 * b;
          return Math.hypot(at(x1, cx, x2) - mid.x, at(y1, cy, y2) - mid.y);
        })
      );
      assert.ok(nearest < 2, `${name}: chip is ${nearest}px off the line`);
    }
  }
});

test('canvas links are laid out from the drawn card size, not the saved minimum', () => {
  const src = read('src/components/CanvasView.tsx');
  assert.equal(src.match(/linkWire\(drawnBox\(from\), drawnBox\(to\)/g)?.length, 2);
});

test('colour buttons use translated labels', () => {
  for (const file of ['src/components/MoodboardView.tsx', 'src/components/CanvasView.tsx']) {
    const src = read(file);
    assert.equal(/`(Copy|Copied|Color|Edit swatch) (color )?\$\{/.test(src), false, file);
    assert.ok(src.includes("tr('aria.copyColor', { hex })"), file);
  }
  assert.ok(read('src/i18n/translations.ts').includes("'aria.copyColor': 'Salin {hex}'"));
});

test('Home keeps its empty line for people with no thoughts', () => {
  assert.ok(read('src/components/HomeView.tsx').includes("tr(hasOwnThoughts ? 'bear.freshHome' : 'bear.emptyHome')"));
});

test('the header gives the space name room at 1024px', () => {
  const css = read('src/styles/workspace-layout.css').replace(/\r\n/g, '\n');
  const block = css.match(/@media \(min-width: 961px\) and \(max-width: 1180px\) \{[^@]*/)?.[0] ?? '';
  assert.ok(block.includes('.topbar-capture-btn span { display: none; }'));
});

test('a space someone shared with you does not use up your own plan', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('state.spaces.filter((s) => !s.isShared).length'));
  assert.ok(app.includes('isAtOrOverLimit(ownSpacesCount, spaceLimit)'));
});
