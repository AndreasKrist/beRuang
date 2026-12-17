import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes,
  formatCountCap,
  formatPlanPrice,
  formatStorageCap,
  isAtOrOverLimit,
  normalizeAddonKey,
  slugifyPlanName,
  usageRatio,
} from '../src/utils/planLimits.ts';
import {
  DUMMY_TEST_EMAIL,
  PRIMARY_OWNER_EMAIL,
  TEST_ACCOUNT_HARD_CAPS,
  applyTestAccountHardCaps,
  isPrimaryOwnerEmail,
  isRestrictedTestAccount,
  resolveUserRole,
  starterPlansSeed,
} from '../convex/plansHelper.ts';
import { friendlyError } from '../src/utils/friendlyError.ts';
import { resolvePathname } from '../src/utils/routes.ts';

test('primary owner becomes admin only when email is verified or explicitly promoted', () => {
  assert.equal(isPrimaryOwnerEmail(PRIMARY_OWNER_EMAIL), true);
  assert.equal(isPrimaryOwnerEmail('  AndreasKrist2004@GMAIL.com '), true);
  assert.equal(isPrimaryOwnerEmail('other@example.com'), false);

  // Security: unverified email signup cannot hijack owner admin role
  assert.equal(
    resolveUserRole({ email: PRIMARY_OWNER_EMAIL, emailVerified: false }),
    'user'
  );
  // Verified Google sign-in as owner gets admin automatically
  assert.equal(
    resolveUserRole({ email: PRIMARY_OWNER_EMAIL, emailVerified: true }),
    'admin'
  );
  // Explicitly persisted admin role works regardless of email
  assert.equal(
    resolveUserRole({ email: 'teammate@example.com', role: 'admin', emailVerified: false }),
    'admin'
  );
  // Standard verified user stays user
  assert.equal(
    resolveUserRole({ email: 'someone@example.com', emailVerified: true }),
    'user'
  );
});

test('starter plans include exactly one default tier and sensible limits', () => {
  const seeds = starterPlansSeed(1_700_000_000_000);
  const defaults = seeds.filter((p) => p.isDefault);
  assert.equal(defaults.length, 1);
  assert.equal(defaults[0].slug, 'free');
  assert.equal(seeds.some((p) => p.slug === 'gold' && p.maxSpaces === null), true);
  assert.equal(seeds.every((p) => p.maxFileSizeKb >= 64), true);
});

test('plan formatting helpers handle free, paid, IDR, USD, bytes, and unlimited caps', () => {
  assert.equal(formatBytes(0), '0 MB');
  assert.equal(formatBytes(512 * 1024), '0.5 MB');
  assert.equal(formatBytes(40 * 1024), '40 KB');
  assert.equal(formatBytes(15 * 1024 * 1024), '15 MB');
  assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.5 GB');

  assert.equal(formatStorageCap(null), 'Unlimited');
  assert.equal(formatStorageCap(15), '15 MB');
  assert.equal(formatStorageCap(1024), '1 GB');
  assert.equal(formatCountCap(null), 'Unlimited');
  assert.equal(formatCountCap(5), '5');

  assert.equal(formatPlanPrice(0, 'USD', 'free'), 'Free');
  assert.equal(formatPlanPrice(9, 'USD', 'month'), '$9 / mo');
  assert.equal(formatPlanPrice(99, 'USD', 'year'), '$99 / yr');
  assert.equal(formatPlanPrice(49000, 'IDR', 'month'), 'Rp 49.000 / mo');
  assert.equal(formatPlanPrice(29, 'EUR', 'once'), '€29 once');
});

test('limit checks, slugify, and add-on key sanitization stay safe and bounded', () => {
  assert.equal(isAtOrOverLimit(5, 5), true);
  assert.equal(isAtOrOverLimit(4, 5), false);
  assert.equal(isAtOrOverLimit(999, null), false);

  assert.equal(usageRatio(5, 10), 0.5);
  assert.equal(usageRatio(15, 10), 1);
  assert.equal(usageRatio(15, null), 0);

  assert.equal(slugifyPlanName('  Gold Pro + AI! '), 'gold-pro-ai');
  assert.equal(normalizeAddonKey('  Custom Themes!! '), 'custom_themes');
  assert.equal(
    friendlyError(Object.assign(new Error('Server Error'), { data: 'FORBIDDEN' })),
    'You don’t have permission to access that.'
  );
});

test('unknown pathnames resolve cleanly to not_found while known routes stay intact', () => {
  assert.equal(resolvePathname('/'), 'home');
  assert.equal(resolvePathname(''), 'home');
  assert.equal(resolvePathname('/index.html'), 'home');
  assert.equal(resolvePathname('/admin'), 'admin');
  assert.equal(resolvePathname('/admin/'), 'admin');
  assert.equal(resolvePathname('/404'), 'not_found');
  assert.equal(resolvePathname('/missing/page'), 'not_found');
  assert.equal(resolvePathname('/admin/extra'), 'not_found');
});

test('dummy test account stays strictly hard-capped even on an Unlimited tier and can never be admin', () => {
  assert.equal(isRestrictedTestAccount({ email: DUMMY_TEST_EMAIL }), true);
  assert.equal(isRestrictedTestAccount({ email: 'other@example.com', isTestAccount: true }), true);
  assert.equal(isRestrictedTestAccount({ email: 'other@example.com' }), false);

  // Even if role were tampered to admin, test account resolves to user
  assert.equal(
    resolveUserRole({ email: DUMMY_TEST_EMAIL, role: 'admin', emailVerified: true }),
    'user'
  );

  // Unlimited tier (null caps + 5 MB file) gets strictly clamped to TEST_ACCOUNT_HARD_CAPS
  const clampedUnlimited = applyTestAccountHardCaps({
    maxSpaces: null,
    maxStorageMb: null,
    maxFiles: null,
    maxFileSizeKb: 5120,
    maxNotes: null,
    maxTodos: null,
    maxCanvasItems: null,
    maxDrawings: null,
    maxCommonplace: null,
    maxConnections: null,
  });
  assert.deepEqual(clampedUnlimited, TEST_ACCOUNT_HARD_CAPS);

  // If a plan has a LOWER limit than the test cap, the lower limit still applies
  const clampedTiny = applyTestAccountHardCaps({
    ...TEST_ACCOUNT_HARD_CAPS,
    maxSpaces: 1,
    maxStorageMb: 1,
  });
  assert.equal(clampedTiny.maxSpaces, 1);
  assert.equal(clampedTiny.maxStorageMb, 1);
});
