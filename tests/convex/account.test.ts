import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from '../../convex/_generated/api';
import { buildEmail } from '../../convex/authEmail';
import { starterPlansSeed } from '../../convex/plansHelper';
import { start, type T } from './helpers';

const PASSWORD = 'first-password';
const signUp = (t: T, email = 'ana@example.com', extra: object = {}) =>
  t.mutation(api.auth.registerWithEmail, { name: 'Ana', email, password: PASSWORD, ...extra });
/** Signed up and confirmed, like someone who opened the link. */
const join = async (t: T, email = 'ana@example.com', extra: object = {}) => {
  const res = await signUp(t, email, extra);
  await t.run(async (ctx) => {
    const user = await ctx.db.query('users').withIndex('by_email', (q) => q.eq('email', email)).first();
    await ctx.db.patch(user!._id, { emailVerified: true, mustConfirmEmail: undefined });
  });
  return res;
};
const status = async (t: T, sessionToken: string) => (await t.query(api.auth.getAuthStatus, { sessionToken })).user;

let mails: { to: string[]; subject: string; text: string }[] = [];
let answer = 200;
const lastToken = () => /#[a-z-]+=([0-9a-f]{64})/.exec(mails.at(-1)!.text)![1];
const run = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

beforeEach(() => {
  vi.useFakeTimers();
  mails = [];
  answer = 200;
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    mails.push(JSON.parse(String(init.body)));
    return new Response('{}', { status: answer });
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('confirming an email', () => {
  test('sends a link that works once, for the signed-in account only', async () => {
    const t = start();
    const ana = await signUp(t, 'ana@example.com', { lang: 'id' });
    const budi = await signUp(t, 'budi@example.com');
    await run(t);
    expect(mails.map((m) => m.to[0]).sort()).toEqual(['ana@example.com', 'budi@example.com']);
    const forAna = mails.find((m) => m.to[0] === 'ana@example.com')!;
    expect(forAna.subject).toBe('Konfirmasi emailmu untuk beRuang');
    expect(forAna.text).toContain('https://app.getberuang.com/#verify-email=');
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://api.resend.com/emails');
    const token = /=([0-9a-f]{64})/.exec(forAna.text)![1];
    expect(await t.query(api.auth.getAuthStatus, { sessionToken: ana.sessionToken })).toEqual({ authenticated: false, user: null, pendingEmail: 'ana@example.com' });

    expect(await t.mutation(api.authEmail.verifyEmail, { sessionToken: budi.sessionToken, token })).toEqual({ status: 'other-account' });
    expect(await t.mutation(api.authEmail.verifyEmail, { sessionToken: ana.sessionToken, token })).toEqual({ status: 'verified' });
    expect(await status(t, ana.sessionToken)).toMatchObject({ emailVerified: true, hasPassword: true, language: 'id' });
    expect(await t.run(async (ctx) => (await ctx.db.query('emailTokens').collect()).map((r) => r.tokenHash).includes(token))).toBe(false);
  });

  test('sign-up works without an email key, and says the feature is unavailable', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    const t = start();
    const { sessionToken } = await signUp(t);
    await run(t);
    expect(mails).toEqual([]);
    expect(await status(t, sessionToken)).toMatchObject({ emailVerified: false });
    expect(await t.query(api.authEmail.getEmailFeatures, {})).toEqual({ available: false });
    expect(await t.mutation(api.authEmail.resendVerification, { sessionToken })).toEqual({ status: 'unavailable' });
    expect(await t.mutation(api.authEmail.requestPasswordReset, { email: 'ana@example.com' })).toEqual({ status: 'unavailable' });
  });

  test('asking again and again is limited', async () => {
    const t = start();
    const { sessionToken } = await signUp(t);
    await expect(t.mutation(api.authEmail.resendVerification, { sessionToken })).rejects.toThrow('Try again in');
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(Date.now() + 61_000);
      expect(await t.mutation(api.authEmail.resendVerification, { sessionToken })).toEqual({ status: 'sent' });
    }
    vi.setSystemTime(Date.now() + 61_000);
    await expect(t.mutation(api.authEmail.resendVerification, { sessionToken })).rejects.toThrow('Try again in');
  });
});

describe('an account that isn’t confirmed', () => {
  test('can’t do anything, also after signing in again', async () => {
    const t = start();
    const { sessionToken } = await signUp(t);
    const again = await t.mutation(api.auth.loginWithEmail, { email: 'ana@example.com', password: PASSWORD }) as { sessionToken: string };
    for (const token of [sessionToken, again.sessionToken]) {
      expect(await status(t, token)).toBeNull();
      await expect(t.mutation(api.auth.updateProfile, { sessionToken: token, name: 'X' })).rejects.toThrow('UNAUTHORIZED');
      expect(await t.query(api.workspace.getWorkspace, { sessionToken: token })).toBeNull();
    }
  });

  test('is removed after a week, but confirmed and older accounts stay', async () => {
    const t = start();
    await signUp(t, 'fake@example.com');
    await join(t, 'ana@example.com');
    const old = await signUp(t, 'old@example.com');
    // From before confirming was needed.
    await t.run(async (ctx) => {
      const user = await ctx.db.query('users').withIndex('by_email', (q) => q.eq('email', 'old@example.com')).first();
      await ctx.db.patch(user!._id, { mustConfirmEmail: undefined });
    });
    expect(await status(t, old.sessionToken)).toMatchObject({ emailVerified: false });
    const left = () => t.run(async (ctx) => (await ctx.db.query('users').collect()).map((u) => u.email).sort());
    vi.setSystemTime(Date.now() + 6 * 24 * 60 * 60_000);
    await t.mutation(internal.auth.runSecurityCleanup, {});
    expect(await left()).toHaveLength(3);
    vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60_000);
    await t.mutation(internal.auth.runSecurityCleanup, {});
    expect(await left()).toEqual(['ana@example.com', 'old@example.com']);
  });

  test('works right away when the owner of the address uses Google', async () => {
    const t = start();
    const stranger = await signUp(t);
    const mine = await t.mutation(internal.auth.completeGoogleSession, { googleSub: 'g1', email: 'ana@example.com', name: 'Ana' });
    expect(await status(t, mine.sessionToken)).toMatchObject({ emailVerified: true, hasPassword: false });
    expect(await t.query(api.auth.getAuthStatus, { sessionToken: stranger.sessionToken })).toEqual({ authenticated: false, user: null });
  });
});

describe('a forgotten password', () => {
  test('is replaced with the link, which signs out other devices and works once', async () => {
    const t = start();
    const old = await signUp(t);
    await run(t);
    mails = [];
    expect(await t.mutation(api.authEmail.requestPasswordReset, { email: ' ANA@example.com ' })).toEqual({ status: 'sent' });
    await run(t);
    const token = lastToken();
    await expect(t.mutation(api.authEmail.resetPassword, { token, password: 'short' })).rejects.toThrow('between 8 and 128');
    const fresh = await t.mutation(api.authEmail.resetPassword, { token, password: 'second-password' });
    expect(fresh).toHaveProperty('sessionToken');
    expect(await status(t, old.sessionToken)).toBeNull();
    expect((await status(t, (fresh as { sessionToken: string }).sessionToken))!.emailVerified).toBe(true);
    expect(await t.mutation(api.authEmail.resetPassword, { token, password: 'third-password' })).toEqual({ error: 'EXPIRED_LINK' });
    expect(await t.mutation(api.auth.loginWithEmail, { email: 'ana@example.com', password: PASSWORD })).toHaveProperty('error');
    expect(await t.mutation(api.auth.loginWithEmail, { email: 'ana@example.com', password: 'second-password' })).toHaveProperty('sessionToken');
  });

  test('answers the same for unknown addresses, and links end after an hour', async () => {
    const t = start();
    await signUp(t);
    await run(t);
    mails = [];
    expect(await t.mutation(api.authEmail.requestPasswordReset, { email: 'nobody@example.com' })).toEqual({ status: 'sent' });
    await run(t);
    expect(mails).toEqual([]);
    await t.mutation(api.authEmail.requestPasswordReset, { email: 'ana@example.com' });
    await run(t);
    vi.setSystemTime(Date.now() + 61 * 60_000);
    expect(await t.mutation(api.authEmail.resetPassword, { token: lastToken(), password: 'second-password' })).toEqual({ error: 'EXPIRED_LINK' });
  });

  test('a refused email is tried again only when that can help', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = start();
    answer = 500;
    await signUp(t);
    await run(t);
    expect(mails).toHaveLength(3);
    mails = [];
    answer = 422;
    await signUp(t, 'budi@example.com');
    await run(t);
    expect(mails).toHaveLength(1);
  });

  test('names in emails can’t add HTML', () => {
    const { html } = buildEmail('reset', 'en', '<img src=x>', 'https://app.getberuang.com/#reset-password=1');
    expect(html).not.toContain('<img');
  });
});

test('changing the password needs the current one and keeps only this device signed in', async () => {
  const t = start();
  const here = await join(t);
  const there = await t.mutation(api.auth.loginWithEmail, { email: 'ana@example.com', password: PASSWORD }) as { sessionToken: string };
  const change = (currentPassword: string, newPassword: string) =>
    t.mutation(api.authEmail.changePassword, { sessionToken: here.sessionToken, currentPassword, newPassword });
  expect(await change('wrong', 'second-password')).toEqual({ error: 'WRONG_PASSWORD' });
  expect(await change(PASSWORD, PASSWORD)).toEqual({ error: 'SAME_PASSWORD' });
  expect(await change(PASSWORD, 'second-password')).toEqual({ ok: true });
  expect(await status(t, here.sessionToken)).not.toBeNull();
  expect(await status(t, there.sessionToken)).toBeNull();
  for (let i = 0; i < 5; i++) await change('wrong', 'x');
  await expect(change('wrong', 'x')).rejects.toThrow('Too many attempts');
});

describe('the plan of a new account', () => {
  const plans = async (t: T, defaults: string[]) => t.run(async (ctx) => {
    for (const p of starterPlansSeed(1)) await ctx.db.insert('plans', { ...p, isDefault: defaults.includes(p.slug) });
  });
  const planOf = async (t: T, email: string) => (await status(t, (await join(t, email)).sessionToken))!.plan.slug;

  test('is Free, also when no plan or several plans are marked as default', async () => {
    for (const defaults of [['free'], [], ['bronze', 'silver']]) {
      const t = start();
      await plans(t, defaults);
      expect(await planOf(t, 'ana@example.com')).toBe('free');
    }
  });

  test('stays Free when an admin edits plans, unless they pick another default', async () => {
    const t = start();
    await plans(t, ['free']);
    const { sessionToken } = await join(t, 'admin@example.com');
    await t.run(async (ctx) => { for (const u of await ctx.db.query('users').collect()) await ctx.db.patch(u._id, { role: 'admin' }); });
    const plan = async (slug: string) => (await t.run((ctx) => ctx.db.query('plans').withIndex('by_slug', (q) => q.eq('slug', slug)).first()))!;
    const edit = async (slug: string) => {
      const p = await plan(slug);
      await t.mutation(api.admin.upsertPlan, {
        sessionToken, planId: p._id, slug: p.slug, name: p.name, accent: 'mint', priceMonthly: p.priceMonthly, currency: p.currency, billingPeriod: 'month',
        maxSpaces: p.maxSpaces, maxStorageMb: p.maxStorageMb, maxFiles: p.maxFiles, maxFileSizeKb: p.maxFileSizeKb, features: [], addons: [], showOnLanding: true, isDefault: false,
      });
    };
    await edit('free');
    expect(await planOf(t, 'one@example.com')).toBe('free');
    await t.mutation(api.admin.setDefaultPlan, { sessionToken, planId: (await plan('bronze'))._id });
    expect(await planOf(t, 'two@example.com')).toBe('bronze');
    await edit('bronze');
    expect(await planOf(t, 'three@example.com')).toBe('free');
  });
});

test('the account remembers its language, and used links are cleaned up', async () => {
  const t = start();
  const { sessionToken } = await join(t);
  await t.mutation(api.auth.setLanguage, { sessionToken, language: 'id' });
  expect((await status(t, sessionToken))!.language).toBe('id');
  await run(t);
  vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
  await t.mutation(internal.auth.runSecurityCleanup, {});
  expect(await t.run(async (ctx) => (await ctx.db.query('emailTokens').collect()).length)).toBe(0);
});
