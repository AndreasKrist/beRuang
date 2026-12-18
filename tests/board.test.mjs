import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLinearGradientCss, parseBoardMeta } from '../src/utils/boardMeta.ts';

test('Board design library helpers build safe CSS gradients and parse flexible card metadata', () => {
  assert.equal(
    buildLinearGradientCss(135, ['#2653F5', '#EC3D96']),
    'linear-gradient(135deg, #2653F5, #EC3D96)'
  );
  // Rejects invalid stops cleanly and clamps angle
  assert.equal(
    buildLinearGradientCss(999, ['not-a-color']),
    'linear-gradient(360deg, #2653F5, #EC3D96)'
  );
  assert.deepEqual(
    parseBoardMeta('{"headingFont":"Bricolage Grotesque","bodyFont":"Plus Jakarta Sans"}'),
    { headingFont: 'Bricolage Grotesque', bodyFont: 'Plus Jakarta Sans' }
  );
  assert.equal(parseBoardMeta('{bad-json'), null);
});
