import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalAction, internalMutation, mutation, query, type MutationCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { checkPassword, hashNewPassword, issueSession, randomHex, requireSessionUser, sha256Hex } from './auth';
import { isRestrictedTestAccount } from './plansHelper';
import { enforceRateLimit, limitByNetwork } from './rateLimit';

/*
 * Emails that prove someone owns an address: confirming a new account and choosing a new password.
 * Sent with Resend. Without RESEND_API_KEY everything else keeps working and these say "unavailable".
 *
 * Links carry a random token in the part after #, which browsers never send to a server.
 * Only its hash is stored. A token works once.
 */

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const TOKEN_RE = /^[0-9a-f]{64}$/;

const vKind = v.union(v.literal('verify'), v.literal('reset'));
const vLang = v.optional(v.union(v.literal('en'), v.literal('id')));
type Kind = 'verify' | 'reset';
type Lang = 'en' | 'id';

export const emailAvailable = (): boolean => Boolean((process.env.RESEND_API_KEY || '').trim());

/** Where links in emails lead. APP_URL lets the dev backend point to a local app. */
const appUrl = (): string => (process.env.APP_URL || 'https://app.getberuang.com').trim().replace(/\/+$/, '');
const sender = (): string => (process.env.RESEND_FROM || 'beRuang <hello@getberuang.com>').trim();

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const COPY: Record<Kind, Record<Lang, { subject: string; title: string; body: string; button: string; note: string }>> = {
  verify: {
    en: {
      subject: 'Confirm your email for beRuang',
      title: 'Hi {name}, is this your email?',
      body: 'Confirm it so you can always get back into your account.',
      button: 'Confirm email',
      note: 'The link works for 24 hours. If you didn’t create a beRuang account, ignore this email.',
    },
    id: {
      subject: 'Konfirmasi emailmu untuk beRuang',
      title: 'Hai {name}, ini emailmu?',
      body: 'Konfirmasi supaya kamu selalu bisa masuk lagi ke akunmu.',
      button: 'Konfirmasi email',
      note: 'Tautan ini berlaku 24 jam. Kalau kamu tidak membuat akun beRuang, abaikan email ini.',
    },
  },
  reset: {
    en: {
      subject: 'Choose a new beRuang password',
      title: 'Hi {name}, choose a new password',
      body: 'Someone asked to reset the password of your beRuang account.',
      button: 'Choose a new password',
      note: 'The link works once, for 1 hour. If this wasn’t you, ignore this email and your password stays the same.',
    },
    id: {
      subject: 'Buat kata sandi beRuang yang baru',
      title: 'Hai {name}, buat kata sandi baru',
      body: 'Ada permintaan untuk mengatur ulang kata sandi akun beRuang-mu.',
      button: 'Buat kata sandi baru',
      note: 'Tautan ini hanya bisa dipakai sekali, selama 1 jam. Kalau bukan kamu, abaikan email ini dan kata sandimu tetap sama.',
    },
  },
};

export function buildEmail(kind: Kind, lang: Lang, name: string, link: string): { subject: string; html: string; text: string } {
  const c = COPY[kind][lang];
  const title = c.title.replace('{name}', name);
  return {
    subject: c.subject,
    text: `${title}\n\n${c.body}\n\n${c.button}: ${link}\n\n${c.note}`,
    html: `<!doctype html><html lang="${lang}"><body style="margin:0;background:#FAF7F0;font-family:Arial,sans-serif;color:#16161A">
<div style="max-width:480px;margin:0 auto;padding:40px 24px">
<p style="margin:0 0 28px;font-size:20px;font-weight:bold">beRuang</p>
<h1 style="margin:0 0 12px;font-size:24px;line-height:1.3">${escapeHtml(title)}</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5">${c.body}</p>
<a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 22px;background:#16161A;color:#FAF7F0;border-radius:12px;font-size:16px;font-weight:bold;text-decoration:none">${c.button}</a>
<p style="margin:28px 0 0;font-size:14px;line-height:1.5;color:#5A5A62">${c.note}</p>
</div></body></html>`,
  };
}

/** Lets the app show these features as unavailable instead of failing. */
export const getEmailFeatures = query({
  args: {},
  handler: async () => ({ available: emailAvailable() }),
});

/** Each kind has its own cap for everyone together, so made-up sign-ups can't stop password resets. */
async function limitEmails(ctx: MutationCtx, kind: Kind, email: string): Promise<void> {
  await limitByNetwork(ctx, `email:${kind}`, 15, HOUR, 'We already sent a few emails.');
  await enforceRateLimit(ctx, `email:${kind}:minute:${email}`, 1, 60_000, 'We just sent an email.');
  await enforceRateLimit(ctx, `email:${kind}:${email}`, 4, HOUR, 'We already sent a few emails.');
  await enforceRateLimit(ctx, `email:all:${kind}`, 60, HOUR, 'A lot of emails are going out right now.');
}

/** Called by sign-up. Never gets in the way of it. */
export async function sendVerification(ctx: MutationCtx, userId: Id<'users'>, email: string, lang: Lang): Promise<void> {
  if (!emailAvailable()) return;
  try {
    await limitEmails(ctx, 'verify', email);
  } catch {
    return; // The person can ask for the email again in Settings.
  }
  await ctx.scheduler.runAfter(0, internal.authEmail.deliver, { userId, kind: 'verify', lang });
}

export const resendVerification = mutation({
  args: { sessionToken: v.string(), lang: vLang },
  handler: async (ctx, { sessionToken, lang = 'en' }) => {
    const user = await requireSessionUser(ctx, sessionToken, { allowUnconfirmed: true });
    if (user.emailVerified) return { status: 'verified' as const };
    if (!emailAvailable()) return { status: 'unavailable' as const };
    await limitEmails(ctx, 'verify', user.email);
    await ctx.scheduler.runAfter(0, internal.authEmail.deliver, { userId: user.userDocId, kind: 'verify', lang });
    return { status: 'sent' as const };
  },
});

/** Always answers the same way, so nobody can use it to find out who has an account. */
export const requestPasswordReset = mutation({
  args: { email: v.string(), lang: vLang },
  handler: async (ctx, { email, lang = 'en' }) => {
    if (!emailAvailable()) return { status: 'unavailable' as const };
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) || clean.length > 254) {
      throw new ConvexError('Please enter a valid email address.');
    }
    await limitEmails(ctx, 'reset', clean);
    const user = await ctx.db.query('users').withIndex('by_email', (q) => q.eq('email', clean)).first();
    if (user && !user.suspendedAt && !isRestrictedTestAccount(user)) {
      await ctx.scheduler.runAfter(0, internal.authEmail.deliver, { userId: user._id, kind: 'reset', lang });
    }
    return { status: 'sent' as const };
  },
});

/** The same link, asked for by someone in the Admin Console. */
export async function sendResetLink(ctx: MutationCtx, user: Doc<'users'>, lang: Lang): Promise<void> {
  await limitEmails(ctx, 'reset', user.email);
  await ctx.scheduler.runAfter(0, internal.authEmail.deliver, { userId: user._id, kind: 'reset', lang });
}

export const storeToken = internalMutation({
  args: { userId: v.id('users'), kind: vKind, tokenHash: v.string() },
  handler: async (ctx, { userId, kind, tokenHash }): Promise<{ email: string; name: string } | null> => {
    const user = await ctx.db.get(userId);
    if (!user || user.suspendedAt || isRestrictedTestAccount(user) || (kind === 'verify' && user.emailVerified)) return null;
    // Only the newest link works.
    await dropTokens(ctx, userId, kind);
    const now = Date.now();
    await ctx.db.insert('emailTokens', {
      userId, kind, tokenHash, createdAt: now, expiresAt: now + (kind === 'verify' ? VERIFY_TTL_MS : RESET_TTL_MS),
    });
    return { email: user.email, name: user.name };
  },
});

/** Makes the token and sends the email. The token itself exists only here and in the email. */
export const deliver = internalAction({
  args: { userId: v.id('users'), kind: vKind, lang: v.union(v.literal('en'), v.literal('id')), attempt: v.optional(v.number()) },
  handler: async (ctx, { userId, kind, lang, attempt = 1 }): Promise<void> => {
    const key = (process.env.RESEND_API_KEY || '').trim();
    if (!key) return;
    const token = randomHex(32);
    const to = await ctx.runMutation(internal.authEmail.storeToken, { userId, kind, tokenHash: await sha256Hex(token) });
    if (!to) return;
    const link = `${appUrl()}/#${kind === 'verify' ? 'verify-email' : 'reset-password'}=${token}`;
    let problem: string;
    let retry = true;
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: sender(), to: [to.email], ...buildEmail(kind, lang, to.name, link) }),
      });
      if (res.ok) return;
      problem = `HTTP ${res.status}`;
      retry = res.status === 429 || res.status >= 500;
    } catch {
      problem = 'network error';
    }
    // No address or token in the log.
    console.error(`[beRuang] ${kind} email not sent (${problem}), attempt ${attempt}`);
    if (retry && attempt < 3) {
      await ctx.scheduler.runAfter(attempt * 20_000, internal.authEmail.deliver, { userId, kind, lang, attempt: attempt + 1 });
    }
  },
});

async function dropTokens(ctx: MutationCtx, userId: Id<'users'>, kind: Kind): Promise<void> {
  const rows = await ctx.db.query('emailTokens').withIndex('by_user_kind', (q) => q.eq('userId', userId).eq('kind', kind)).collect();
  for (const row of rows) await ctx.db.delete(row._id);
}

async function findToken(ctx: MutationCtx, kind: Kind, token: string): Promise<Doc<'emailTokens'> | null> {
  if (!TOKEN_RE.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = await ctx.db.query('emailTokens').withIndex('by_tokenHash', (q) => q.eq('tokenHash', hash)).unique();
  return row && row.kind === kind && row.expiresAt > Date.now() ? row : null;
}

/**
 * Confirms the email. The person must be signed in to that same account: otherwise someone could
 * sign up with a stranger's address and have the stranger confirm it for them.
 */
export const verifyEmail = mutation({
  args: { sessionToken: v.string(), token: v.string() },
  handler: async (ctx, { sessionToken, token }) => {
    const user = await requireSessionUser(ctx, sessionToken, { allowUnconfirmed: true });
    if (user.emailVerified) return { status: 'verified' as const };
    const row = await findToken(ctx, 'verify', token);
    if (!row) return { status: 'expired' as const };
    if (row.userId !== user.userDocId) return { status: 'other-account' as const };
    await dropTokens(ctx, row.userId, 'verify');
    await ctx.db.patch(row.userId, { emailVerified: true, mustConfirmEmail: undefined });
    return { status: 'verified' as const };
  },
});

export async function endSessions(ctx: MutationCtx, userId: Id<'users'>, keepHash?: string): Promise<void> {
  const sessions = await ctx.db.query('sessions').withIndex('by_userId', (q) => q.eq('userId', userId)).collect();
  for (const s of sessions) if (s.tokenHash !== keepHash) await ctx.db.delete(s._id);
}

/** Sets a new password with the link from the email, signs out everywhere else, and signs in here. */
export const resetPassword = mutation({
  args: { token: v.string(), password: v.string() },
  handler: async (ctx, { token, password }): Promise<{ sessionToken: string } | { error: string }> => {
    const row = await findToken(ctx, 'reset', token);
    if (!row) return { error: 'EXPIRED_LINK' };
    const owner = await ctx.db.get(row.userId);
    if (!owner || owner.suspendedAt) return { error: 'EXPIRED_LINK' };
    const secret = await hashNewPassword(password, owner.email);
    await dropTokens(ctx, row.userId, 'reset');
    await dropTokens(ctx, row.userId, 'verify');
    await endSessions(ctx, row.userId);
    // The link only reaches the owner of the address, so this also confirms the email.
    await ctx.db.patch(row.userId, { ...secret, emailVerified: true, mustConfirmEmail: undefined, failedAttempts: 0, lockoutStep: 0, lockedUntil: 0 });
    return { sessionToken: await issueSession(ctx, row.userId) };
  },
});

export const changePassword = mutation({
  args: { sessionToken: v.string(), currentPassword: v.string(), newPassword: v.string() },
  // A wrong password is returned, not thrown: throwing would also undo the count of attempts.
  handler: async (ctx, { sessionToken, currentPassword, newPassword }): Promise<{ ok: true } | { error: string }> => {
    const session = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `password:${session.userId}`, 8, 15 * 60_000, 'Too many attempts.');
    const user = await ctx.db.get(session.userDocId);
    if (!user?.passwordHash || !user.salt) return { error: 'NO_PASSWORD' };
    if (!(await checkPassword(currentPassword, user.salt, user.passwordHash))) return { error: 'WRONG_PASSWORD' };
    if (currentPassword === newPassword) return { error: 'SAME_PASSWORD' };
    await ctx.db.patch(user._id, await hashNewPassword(newPassword, user.email));
    await dropTokens(ctx, user._id, 'reset');
    await endSessions(ctx, user._id, await sha256Hex(sessionToken));
    return { ok: true };
  },
});
