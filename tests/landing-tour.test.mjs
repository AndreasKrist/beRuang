import test from 'node:test';
import assert from 'node:assert/strict';
import { tourFrame, keepOnScreen, pieces, wireControls } from '../src/components/tourGeometry.ts';
import { cardOrigins, createLandingDemoWorkspace } from '../src/components/landingProject.ts';

const screens = [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [430, 932], [600, 960], [740, 670],
  [741, 590], [768, 1024], [820, 1180], [960, 720], [1024, 768], [1024, 1366], [1280, 720], [1366, 768],
  [1440, 900], [1520, 871], [1536, 864], [1920, 1080], [2560, 1080]];

test('the device fits between the toolbar and caption through the entire scroll', () => {
  for (const [width, height] of screens) {
    const mobile = width <= 740;
    const w = Math.min(1800, width);
    const h = height - (mobile ? 66 : Math.max(76, Math.min(height * .1, 104)));
    for (let step = 0; step <= 322; step++) {
      const { screen, position, portrait } = tourFrame(w, h, mobile, step / 100);
      const { top, left, width: sw, height: sh } = screen;
      assert.ok(left > 0 && left + sw < w && top > h * .11 && top + sh < h * .81);
      if (mobile || step >= 300) assert.equal(portrait, 1);
      for (const key of pieces) {
        const pose = position(key);
        assert.ok(pose.width >= 0 && Object.values(pose).every(Number.isFinite));
      }
    }
    for (const p of [1, 2]) {
      const { screen, position } = tourFrame(w, h, mobile, p);
      for (const key of pieces) {
        const card = position(key);
        if (!card.width) continue;
        const x = card.x - screen.left;
        const y = card.y - screen.top;
        assert.ok(Math.min(x, screen.width - x) >= card.width / 2, key);
        const halfHeight = card.width * ({print: .64, colors: .2, photo: .56}[key] ?? .5);
        assert.ok(y - halfHeight > .13 * screen.height && y + halfHeight < screen.height, key);
      }
    }
  }
});

test('portrait wires leave a gap between rows and never double back past the palette', () => {
  for (const [width, height] of screens) {
    const { screen, canvas, handheld } = tourFrame(width, height - 66, width <= 740, 2);
    if (!handheld) continue;
    const { photo, colors, bear, note } = canvas;
    const [, top1, , top2] = wireControls(photo, colors, screen, true, 'top');
    const [, bottom1, , bottom2] = wireControls(bear, note, screen, true, 'bottom');
    const [x1, y1, x2, y2] = wireControls(note, colors, screen, true, 'side');
    assert.ok(Math.max(top1, top2) + .1 * screen.height < Math.min(bottom1, bottom2));
    assert.ok(note.y > y1 && y1 > y2 && y2 > colors.y);
    assert.ok(Math.min(x1, x2) > Math.max(note.x, colors.x));
    assert.ok(Math.max(x1, x2) < screen.left + screen.width);
  }
});

test('the laptop retains the original canvas curves', () => {
  const { screen, canvas, handheld } = tourFrame(1440, 810, false, 2);
  const { photo, colors } = canvas;
  const bend = screen.height * .26;
  assert.deepEqual(wireControls(photo, colors, screen, handheld, 'top'),
    [photo.x, photo.y + bend, colors.x, colors.y + bend]);
});

test('canvas cards stay reachable even after dragging beyond the device', () => {
  for (const mobile of [true, false]) {
    const { screen, canvas } = tourFrame(mobile ? 360 : 1440, 740, mobile, 2);
    for (const key of Object.keys(cardOrigins)) {
      const card = canvas[key];
      for (const d of [-10000, 0, 10000]) {
        const { x, y } = keepOnScreen(key, card, screen, d, d);
        const halfHeight = card.width * (key === 'colors' ? .2 : .5);
        assert.ok(x >= screen.left + card.width / 2 && x <= screen.left + screen.width - card.width / 2);
        assert.ok(y >= screen.top + screen.height * .13 + halfHeight);
        assert.ok(y <= screen.top + screen.height - halfHeight);
      }
    }
  }
});

test('the resting devices are centered, with space around the controls and between cards', () => {
  for (const [width, height] of screens) {
    const mobile = width <= 740;
    const w = Math.min(1800, width);
    const h = height - (mobile ? 66 : Math.max(76, Math.min(height * .1, 104)));
    const rim = Math.min(11, Math.max(5, h * .0106));
    for (const step of [1, 2, 3]) {
      const { screen, position, portrait } = tourFrame(w, h, mobile, step);
      assert.ok(Math.abs(screen.left * 2 + screen.width - w) < .01);
      assert.ok(screen.top - rim > h * .06 + 25);
      assert.ok(h * .9 - (screen.top + screen.height + (portrait ? rim : screen.height * .05)) > 38);
      if (portrait) {
        assert.ok(screen.width / screen.height <= .60);
      } else {
        assert.ok(Math.abs(screen.width / screen.height - 1.6) < .001);
        assert.ok(screen.left > screen.width * .09);
      }
      if (step === 2) {
        const note = position('note');
        const colors = position('colors');
        const separate = portrait
          ? colors.y + colors.width * .25 < note.y - note.width * .56
          : colors.x + colors.width * .52 < note.x - note.width * .56;
        assert.ok(separate, `Palette and note overlap at ${width} × ${height}`);
      }
      if (step === 3 && !mobile) {
        const photo = position('photo');
        assert.ok(photo.x + photo.width * .76 < screen.left - rim);
      }
    }
  }
});

test('each tour piece corresponds to a real, connected card in the demo', () => {
  const demo = createLandingDemoWorkspace();
  for (const { id, x, y } of Object.values(cardOrigins)) {
    const card = demo.canvasItems.find(c => c.id === id);
    assert.equal(card.spaceId, 'demo-design');
    assert.deepEqual([card.x, card.y], [x, y]);
    assert.ok(demo.connections.some(c => c.fromId === id || c.toId === id));
  }
});
