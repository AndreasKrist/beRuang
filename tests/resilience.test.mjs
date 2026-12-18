import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceEdits } from '../src/store/WorkspaceEdits.ts';
import { chooseCompressionPolicy } from '../src/utils/imageCompress.ts';
import { starterPlansSeed, FALLBACK_LIMITS } from '../convex/plansHelper.ts';

test('failed saves keep unsaved edits visible on the device until retry succeeds', async () => {
  const edits = new WorkspaceEdits();
  let attempts = 0;
  const todo = {
    id: 'todo-1',
    spaceId: 'space-1',
    title: 'Edited task',
    done: false,
    priority: 'high',
    dueDate: '2026-12-20',
    linkedNoteId: 'note-1',
    createdAt: 1,
  };

  edits.queue('todos', todo, async () => {
    attempts++;
    if (attempts === 1) throw new Error('Network offline');
    return 'ok';
  });

  edits.flush();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(attempts, 1);
  assert.equal(edits.failedCount, 1);
  const overlaid = edits.overlay('todos', [{ ...todo, title: 'Old server title', priority: 'medium' }]);
  assert.equal(overlaid[0].title, 'Edited task');
  assert.equal(overlaid[0].priority, 'high');

  edits.retryFailed();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(attempts, 2);
  assert.equal(edits.failedCount, 0);
});

test('image compression policy keeps animated GIFs intact, keeps screenshot text sharp, and supports presets', () => {
  const gif = chooseCompressionPolicy('image/gif', 'anim.gif', 'balanced', true);
  assert.equal(gif.skipCanvas, true);

  const photo = chooseCompressionPolicy('image/jpeg', 'IMG_1234.jpg', 'balanced', false);
  assert.equal(photo.skipCanvas, false);
  assert.equal(photo.maxDimension, 2000);
  assert.equal(photo.targetBytes, 300 * 1024);

  const screenshot = chooseCompressionPolicy('image/png', 'Screenshot 2026.png', 'balanced', false);
  assert.equal(screenshot.skipCanvas, false);
  assert.ok(screenshot.minQuality >= 0.8, 'screenshot quality floor must keep small text readable');

  const smaller = chooseCompressionPolicy('image/jpeg', 'photo.jpg', 'smaller', false);
  assert.equal(smaller.maxDimension, 1400);

  const orig = chooseCompressionPolicy('image/jpeg', 'photo.jpg', 'original', false);
  assert.equal(orig.skipCanvas, true);
});

test('free plan default storage limit is 16 MB', () => {
  const free = starterPlansSeed(1_700_000_000_000).find((p) => p.slug === 'free');
  assert.ok(free);
  assert.equal(free.maxStorageMb, 16);
  assert.equal(FALLBACK_LIMITS.maxStorageMb, 16);
});
