import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  contactLinks,
  formatBytes,
  formatCountCap,
  formatPlanPrice,
  formatResetTime,
  formatStorageCap,
  isAtOrOverLimit,
  isPaidPlan,
  isPlanLimitMessage,
  normalizeAddonKey,
  planExtras,
  planQuotas,
  slugifyPlanName,
  usageRatio,
} from '../src/utils/planLimits.ts';
import {
  DUMMY_TEST_EMAIL,
  PRIMARY_OWNER_EMAIL,
  TEST_ACCOUNT_HARD_CAPS,
  applyTestAccountHardCaps,
  defaultAiLimitsForSlug,
  defaultDesignLimitsForSlug,
  isPrimaryOwnerEmail,
  isRestrictedTestAccount,
  nextMonthlyResetUtcMs,
  resolveUserRole,
  starterPlansSeed,
  storageLimitError,
  FALLBACK_PLAN,
} from '../convex/plansHelper.ts';
import { friendlyError } from '../src/utils/friendlyError.ts';
import {
  appOriginForHost,
  cookieDomainForHost,
  designShareOrigin,
  resolveHostSurface,
  resolvePathname,
  surfaceUrl,
} from '../src/utils/routes.ts';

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

test('getberuang.com subdomains resolve into landing, app, design, admin surfaces with shared cookie domain', () => {
  assert.equal(resolveHostSurface('getberuang.com'), 'landing');
  assert.equal(resolveHostSurface('www.getberuang.com'), 'landing');
  assert.equal(resolveHostSurface('app.getberuang.com'), 'app');
  assert.equal(resolveHostSurface('design.getberuang.com'), 'design');
  assert.equal(resolveHostSurface('admin.getberuang.com'), 'admin');
  assert.equal(resolveHostSurface('localhost'), 'unified');
  assert.equal(resolveHostSurface('beruang-d4h.pages.dev'), 'unified');

  assert.equal(cookieDomainForHost('app.getberuang.com'), '.getberuang.com');
  assert.equal(cookieDomainForHost('design.getberuang.com'), '.getberuang.com');
  assert.equal(cookieDomainForHost('localhost'), null);

  assert.equal(surfaceUrl('design', '/?space=s1&design=d1', 'app.getberuang.com'), 'https://design.getberuang.com/?space=s1&design=d1');
  assert.equal(surfaceUrl('admin', '/', 'app.getberuang.com'), 'https://admin.getberuang.com/');
  assert.equal(surfaceUrl('design', '/?space=s1', 'localhost'), null);

  assert.equal(designShareOrigin('app.getberuang.com', 'https://app.getberuang.com'), 'https://design.getberuang.com');
  assert.equal(designShareOrigin('localhost', 'http://localhost:5173'), 'http://localhost:5173');
  assert.equal(appOriginForHost('design.getberuang.com', 'https://design.getberuang.com'), 'https://app.getberuang.com');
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
    maxDesigns: null,
    maxDesignSystems: null,
    maxDesignTokens: null,
    maxLibraryComponents: null,
    aiMessagesPerMonth: null,
    aiChangesPerDay: null,
    aiRecapsPerMonth: null,
    recallReviewsPerDay: null,
    recallGenPerDay: null,
    recallGenPerMonth: null,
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

test('public plan copy comes from enforced limits, not from stale feature text', () => {
  const free = { maxSpaces: 2, maxStorageMb: 16, maxFiles: 200, maxFileSizeKb: 2048 };
  assert.deepEqual(planQuotas(free), ['2 spaces', '16 MB storage, up to 200 photos', 'Photos up to 2 MB']);
  assert.deepEqual(planQuotas(free, 'id'), ['2 ruang', 'Penyimpanan 16 MB, hingga 200 foto', 'Foto hingga 2 MB']);
  assert.deepEqual(
    planQuotas({ maxSpaces: null, maxStorageMb: null, maxFiles: null, maxFileSizeKb: 600 }),
    ['Unlimited spaces', 'Unlimited storage', 'Photos up to 600 KB']
  );

  // Every quota line in the starter plans is dropped; real features stay.
  const extras = starterPlansSeed(0).map((p) => planExtras(p.features));
  assert.deepEqual(extras, [
    ['Infinite canvas, moodboard, thoughts, tasks & map', 'JSON backup & restore'],
    ['JSON backup & restore'],
    ['Priority support add-on'],
    ['All future studio add-ons included'],
  ]);

  assert.equal(isPaidPlan({ priceMonthly: 0, billingPeriod: 'month' }), false);
  assert.equal(isPaidPlan({ priceMonthly: 9, billingPeriod: 'free' }), false);
  assert.equal(isPaidPlan({ priceMonthly: 49000, billingPeriod: 'month' }), true);
  assert.equal(formatPlanPrice(49000, 'IDR', 'month', 'id'), 'Rp 49.000 / bln');
  assert.equal(formatPlanPrice(0, 'IDR', 'free', 'id'), 'Gratis');
});

test('asking for an upgrade writes the same safe, complete message for WhatsApp and email', () => {
  const links = contactLinks({ planName: 'Gold & Co?', accountEmail: 'a+b@example.com', currentPlan: 'Free' });
  const wa = new URL(links.whatsapp);
  assert.equal(wa.origin + wa.pathname, 'https://wa.me/6282111508130');
  assert.deepEqual([...wa.searchParams.keys()], ['text']);
  const url = new URL(links.email);
  assert.equal(url.protocol, 'mailto:');
  assert.equal(url.pathname, PRIMARY_OWNER_EMAIL);
  assert.deepEqual([...new URLSearchParams(url.search.replaceAll('+', '%2B')).keys()], ['subject', 'body']);
  const body = decodeURIComponent(url.search.split('&body=')[1]);
  assert.equal(body.replaceAll('\r\n', '\n'), wa.searchParams.get('text'));
  assert.match(body, /Gold & Co\?/);
  assert.match(body, /a\+b@example\.com/);
  assert.match(body, /Current plan: Free/);
});

test('plan limit errors from the server are recognised, other errors are not', () => {
  assert.equal(isPlanLimitMessage(storageLimitError(FALLBACK_PLAN)), true);
  const server = fs.readFileSync(new URL('../convex/workspace.ts', import.meta.url), 'utf8');
  const limits = server.match(/`You’ve reached your[^`]+`/g);
  assert.ok(limits.length >= 8);
  for (const line of limits) assert.equal(isPlanLimitMessage(line.replace(/\$\{[^}]+\}/g, '2')), true, line);
  assert.equal(isPlanLimitMessage('Too many changes at once. Try again in 5 seconds'), false);
  assert.equal(isPlanLimitMessage('Back online'), false);
});

test('AI tier defaults, monthly UTC reset rollover, and reset time formatter work cleanly', () => {
  assert.equal(defaultAiLimitsForSlug('free').aiMessagesPerMonth, 40);
  assert.equal(defaultAiLimitsForSlug('bronze').aiMessagesPerMonth, 200);
  assert.equal(defaultAiLimitsForSlug('silver').aiMessagesPerMonth, 600);
  assert.equal(defaultAiLimitsForSlug('gold').aiMessagesPerMonth, 1500);
  assert.equal(defaultAiLimitsForSlug('custom-tier').aiMessagesPerMonth, 40);

  // Dec 21, 2026 UTC -> Jan 1, 2027 00:00:00Z
  assert.equal(
    nextMonthlyResetUtcMs(Date.UTC(2026, 11, 21, 4, 30, 0)),
    Date.UTC(2027, 0, 1, 0, 0, 0)
  );
  // Jan 15, 2027 UTC -> Feb 1, 2027 00:00:00Z
  assert.equal(
    nextMonthlyResetUtcMs(Date.UTC(2027, 0, 15, 12, 0, 0)),
    Date.UTC(2027, 1, 1, 0, 0, 0)
  );

  assert.ok(formatResetTime(Date.UTC(2027, 0, 1, 0, 0, 0), 'en').length > 4);
  assert.ok(formatResetTime(Date.UTC(2027, 0, 1, 0, 0, 0), 'id').length > 4);

  // Design tier defaults follow pricing-plans-and-ai-limits.md
  assert.deepEqual(defaultDesignLimitsForSlug('free'), {
    maxDesigns: 25,
    maxDesignSystems: 1,
    maxDesignTokens: 50,
    maxLibraryComponents: 10,
    maxTemplates: 10,
    maxCustomFonts: 3,
  });
  assert.deepEqual(defaultDesignLimitsForSlug('bronze'), {
    maxDesigns: 100,
    maxDesignSystems: 5,
    maxDesignTokens: 200,
    maxLibraryComponents: 50,
    maxTemplates: 30,
    maxCustomFonts: 15,
  });
  assert.deepEqual(defaultDesignLimitsForSlug('silver'), {
    maxDesigns: 500,
    maxDesignSystems: null,
    maxDesignTokens: null,
    maxLibraryComponents: null,
    maxTemplates: null,
    maxCustomFonts: null,
  });
  assert.deepEqual(defaultDesignLimitsForSlug('gold'), {
    maxDesigns: null,
    maxDesignSystems: null,
    maxDesignTokens: null,
    maxLibraryComponents: null,
    maxTemplates: null,
    maxCustomFonts: null,
  });
});
