import test from 'node:test';
import assert from 'node:assert/strict';
import { extractColorsFromPixels } from '../src/utils/colorPalette.ts';
import { translations, t } from '../src/i18n/translations.ts';

test('on-device photo palette extractor finds 5 distinct hex colors from pixels', () => {
  const swatches = [
    [38, 83, 245],   // cobalt
    [255, 86, 38],   // vermilion
    [255, 201, 40],  // marigold
    [20, 184, 122],  // mint
    [236, 61, 150],  // orchid
  ];
  // Build a synthetic 50-pixel RGBA buffer with 10 pixels of each color
  const pixels = [];
  for (const [r, g, b] of swatches) {
    for (let i = 0; i < 10; i++) {
      pixels.push(r, g, b, 255);
    }
  }
  const result = extractColorsFromPixels(pixels, 5);
  assert.equal(result.length, 5);
  for (const hex of result) {
    assert.match(hex, /^#[0-9A-F]{6}$/);
  }
  assert.equal(new Set(result).size, 5);
});

test('English and Indonesian translation dictionaries have 100% matching keys and working interpolation', () => {
  const enKeys = Object.keys(translations.en).sort();
  const idKeys = Object.keys(translations.id).sort();
  assert.deepEqual(idKeys, enKeys);

  assert.equal(t('bear.afterShare', undefined, 'en'), 'Ooh, what’d you think?');
  assert.equal(t('bear.afterShare', undefined, 'id'), 'Ooh, menurutmu gimana?');
  assert.equal(
    t('settings.storageUsed', { used: '5.2 MB', max: '16 MB' }, 'id'),
    '5.2 MB dari 16 MB'
  );
});
