import { action, internalMutation, mutation, query } from './_generated/server';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { ConvexError, v } from 'convex/values';
import { permissionsOf, type AdminPermission } from './adminPermissions';
import { sendVerification } from './authEmail';
import { emailAvailable } from './mail';
import { endConnections } from './mcpAuth';
import { enforceRateLimit, limitByNetwork, waitText } from './rateLimit';
import {
  DUMMY_TEST_EMAIL,
  FALLBACK_PLAN,
  getDefaultPlanDoc,
  isBootstrapAdminEmail,
  isPrimaryOwnerEmail,
  isRestrictedTestAccount,
  resolveEffectivePlanForUser,
  resolveUserRole,
  resolveUserUsage,
  type UserRole,
} from './plansHelper';

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
/** Accounts whose email was never confirmed are removed after this. */
const UNCONFIRMED_TTL_MS = 1000 * 60 * 60 * 24 * 7;
const MAX_SESSIONS_PER_USER = 10;
const MAX_FAILED_BEFORE_BACKOFF = 5;
const BACKOFF_STEPS_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000]; // 30s -> 2m -> 10m -> 30m -> 1h
export const SUSPENDED_MESSAGE = 'This account is suspended. Contact beRuang if you think that’s a mistake.';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function randomHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(buf));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** What OWASP advises for PBKDF2 with SHA-256. Older hashes are renewed when their owner signs in. */
const ITERATIONS = 600_000;
const HASH_PREFIX = `pbkdf2-${ITERATIONS}:`;
const OLD_ITERATIONS = 100_000;
const OLD_PREFIX = 'pbkdf2:';

async function pbkdf2Hash(password: string, salt: string, old = false): Promise<string> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(`beruang:${salt}`),
      iterations: old ? OLD_ITERATIONS : ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return `${old ? OLD_PREFIX : HASH_PREFIX}${bytesToHex(new Uint8Array(derived))}`;
}

/** The first ones anybody tries, in the languages people here use. */
const COMMON_PASSWORDS = new Set((
  'password password1 password12 password123 passw0rd p@ssw0rd p@ssword 12345678 123456789 1234567890 12341234 11223344 ' +
  '87654321 987654321 0987654321 123123123 147258369 123456789a a123456789 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qazwsxedc qwertyui ' +
  'qwertyuiop qwerty12 qwerty123 qwerty1234 asdfghjk asdfghjkl zxcvbnm1 abcd1234 abc12345 abcdefgh aa123456 iloveyou ' +
  'iloveyou1 sunshine princess football baseball superman whatever trustno1 welcome1 welcome123 letmein1 letmein123 ' +
  'admin123 admin1234 administrator changeme starwars computer internet beruang1 beruang123 getberuang sayangku ' +
  'sayang123 indonesia indonesia1 indonesia123 bismillah bismillah1 bismillah123 katasandi katasandi123 rahasia1 ' +
  'rahasia123 jakarta1 jakarta123 bandung123 cintaku1 doraemon'
).split(' '));

function isEasyToGuess(password: string, email: string): boolean {
  const p = password.trim().toLowerCase();
  const address = email.toLowerCase();
  return COMMON_PASSWORDS.has(p) || new Set(p).size < 4 || p === address || p === address.split('@')[0];
}

export async function hashNewPassword(password: string, email: string): Promise<{ salt: string; passwordHash: string }> {
  if (password.length < 8 || password.length > 128) {
    throw new ConvexError('Password must be between 8 and 128 characters.');
  }
  if (isEasyToGuess(password, email)) {
    throw new ConvexError('That password is too easy to guess. Please choose another one.');
  }
  const salt = randomHex(16);
  return { salt, passwordHash: await pbkdf2Hash(password, salt) };
}

export async function checkPassword(password: string, salt: string, passwordHash: string): Promise<boolean> {
  if (!password || password.length > 128) return false;
  return constantTimeEqual(await pbkdf2Hash(password, salt, passwordHash.startsWith(OLD_PREFIX)), passwordHash);
}

function sanitizeHttpsUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed.toString().slice(0, 1024);
  } catch {
    return undefined;
  }
  return undefined;
}

export interface SessionUser {
  userId: string;
  userDocId: Id<'users'>;
  email: string;
  name: string;
  avatarUrl?: string;
  role: UserRole;
  isPrimaryOwner: boolean;
  isTestAccount: boolean;
  onboardingDone?: boolean;
  emailVerified: boolean;
  mustConfirmEmail: boolean;
  hasPassword: boolean;
  language?: 'en' | 'id';
  /** Has connected Claude at least once. */
  hasClaude: boolean;
  planId?: Id<'plans'>;
  customRoleId?: Id<'adminRoles'>;
}

export async function requireSessionUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any },
  sessionToken?: string,
  /** Only for the steps that confirm the email. Everything else is closed until that is done. */
  { allowUnconfirmed = false }: { allowUnconfirmed?: boolean } = {}
): Promise<SessionUser> {
  if (!sessionToken || sessionToken.length < 32 || sessionToken.length > 128) {
    throw new ConvexError('UNAUTHORIZED');
  }

  const tokenHash = await sha256Hex(sessionToken);
  const session = await ctx.db
    .query('sessions')
    .withIndex('by_tokenHash', (q: { eq: (f: string, val: string) => unknown }) =>
      q.eq('tokenHash', tokenHash)
    )
    .first();

  if (!session || session.expiresAt <= Date.now() || !session.userId) {
    throw new ConvexError('UNAUTHORIZED');
  }

  const user = await ctx.db.get(session.userId);
  if (!user || user.suspendedAt) {
    throw new ConvexError('UNAUTHORIZED');
  }

  const mustConfirmEmail = user.mustConfirmEmail === true && user.emailVerified !== true;
  if (mustConfirmEmail && !allowUnconfirmed) {
    throw new ConvexError('UNAUTHORIZED');
  }

  const role = resolveUserRole(user);

  return {
    userId: String(user._id),
    userDocId: user._id as Id<'users'>,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    role,
    isPrimaryOwner: isPrimaryOwnerEmail(user.email),
    isTestAccount: isRestrictedTestAccount(user),
    onboardingDone: user.onboardingDone,
    emailVerified: user.emailVerified === true,
    mustConfirmEmail,
    hasPassword: Boolean(user.passwordHash),
    language: user.language,
    hasClaude: Boolean(user.claudeSince),
    planId: user.planId as Id<'plans'> | undefined,
    customRoleId: user.customRoleId as Id<'adminRoles'> | undefined,
  };
}

export async function requireAdminUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any },
  sessionToken?: string
): Promise<StaffUser> {
  const user = await requireSessionUser(ctx, sessionToken);
  if (user.role !== 'admin') {
    throw new ConvexError('FORBIDDEN');
  }
  return { ...user, ...(await permissionsOf(ctx, user)) };
}

export interface StaffUser extends SessionUser {
  permissions: AdminPermission[];
}

/** For the parts of the Admin Console a custom role can open. Any one of the named permissions is enough; admins have all. */
export async function requirePermission(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any },
  sessionToken: string | undefined,
  ...anyOf: AdminPermission[]
): Promise<StaffUser> {
  const user = await requireSessionUser(ctx, sessionToken);
  const { permissions } = await permissionsOf(ctx, user);
  if (!anyOf.some((p) => permissions.includes(p))) throw new ConvexError('FORBIDDEN');
  return { ...user, permissions };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function issueSession(ctx: { db: any }, userId: any): Promise<string> {
  const now = Date.now();
  // Prune expired or excess sessions for this user
  const existing = await ctx.db
    .query('sessions')
    .withIndex('by_userId', (q: { eq: (f: string, val: unknown) => unknown }) =>
      q.eq('userId', userId)
    )
    .collect();

  const active = [];
  for (const s of existing) {
    if (s.expiresAt <= now) {
      await ctx.db.delete(s._id);
    } else {
      active.push(s);
    }
  }
  if (active.length >= MAX_SESSIONS_PER_USER) {
    active.sort((a, b) => a.createdAt - b.createdAt);
    const toRemove = active.slice(0, active.length - MAX_SESSIONS_PER_USER + 1);
    for (const old of toRemove) {
      await ctx.db.delete(old._id);
    }
  }

  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  await ctx.db.insert('sessions', {
    tokenHash,
    userId,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  await ctx.db.patch(userId, { lastSignInAt: now });
  return rawToken;
}

export const getAuthStatus = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    if (!sessionToken) {
      return { authenticated: false, user: null };
    }
    try {
      const user = await requireSessionUser(ctx, sessionToken, { allowUnconfirmed: true });
      if (user.mustConfirmEmail) {
        return { authenticated: false, user: null, pendingEmail: user.email };
      }
      let plan = FALLBACK_PLAN;
      let usage = { spacesCount: 0, filesCount: 0, fontsCount: 0, fontBytes: 0, storageBytes: 0, designsCount: 0, designSystemsCount: 0 };
      try {
        plan = await resolveEffectivePlanForUser(ctx, {
          userDocId: user.userDocId,
          planId: user.planId,
          email: user.email,
          isTestAccount: user.isTestAccount,
        });
      } catch {
        plan = FALLBACK_PLAN;
      }
      try {
        usage = await resolveUserUsage(ctx, user.userId);
      } catch {
        usage = { spacesCount: 0, filesCount: 0, fontsCount: 0, fontBytes: 0, storageBytes: 0, designsCount: 0, designSystemsCount: 0 };
      }
      const staff = await permissionsOf(ctx, user);
      return {
        authenticated: true,
        user: {
          id: user.userId,
          name: user.name,
          email: user.email,
          avatarUrl: user.avatarUrl ?? '',
          role: user.role,
          adminPermissions: staff.permissions,
          adminRoleName: staff.roleName,
          isPrimaryOwner: user.isPrimaryOwner,
          isTestAccount: user.isTestAccount,
          onboardingDone: user.onboardingDone,
          emailVerified: user.emailVerified,
          hasPassword: user.hasPassword,
          language: user.language,
          hasClaude: user.hasClaude,
          plan: {
            id: plan.id ? String(plan.id) : null,
            slug: plan.slug,
            name: plan.name,
            accent: plan.accent,
            limits: plan.limits,
            features: plan.features,
            addons: plan.addons,
          },
          usage,
        },
      };
    } catch {
      return { authenticated: false, user: null };
    }
  },
});

export const registerWithEmail = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    password: v.string(),
    lang: v.optional(v.union(v.literal('en'), v.literal('id'))),
  },
  // A taken address is returned, not thrown: throwing would also undo the counts below, and
  // someone could then try addresses without end to learn who has an account.
  handler: async (ctx, { name, email, password, lang }): Promise<{ sessionToken: string } | { error: string }> => {
    await limitByNetwork(ctx, 'signup', 15, 60 * 60 * 1000, 'Too many new accounts were created recently.');
    // The cap for everyone together is well above the one per connection, so one person can't close sign-up.
    await enforceRateLimit(
      ctx,
      'signup:global',
      100,
      60 * 60 * 1000,
      'Too many new accounts were created recently.'
    );

    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 254) {
      throw new ConvexError('Please enter a valid email address.');
    }

    await enforceRateLimit(
      ctx,
      `signup:email:${cleanEmail}`,
      5,
      15 * 60 * 1000,
      'Too many signup attempts for this email.'
    );

    const { salt, passwordHash } = await hashNewPassword(password, cleanEmail);

    const cleanName = name.trim().slice(0, 80) || cleanEmail.split('@')[0].slice(0, 80);

    const existing = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', cleanEmail))
      .first();

    if (existing) {
      return { error: 'We couldn’t create an account with that email. Try signing in, or use the Google button.' };
    }

    const defaultPlan = await getDefaultPlanDoc(ctx);
    const userId = await ctx.db.insert('users', {
      email: cleanEmail,
      name: cleanName,
      emailVerified: false,
      // Without a way to send email nobody could ever confirm, so then the account works right away.
      mustConfirmEmail: emailAvailable() ? true : undefined,
      role: 'user',
      planId: defaultPlan?._id,
      language: lang,
      salt,
      passwordHash,
      failedAttempts: 0,
      lockoutStep: 0,
      lockedUntil: 0,
      createdAt: Date.now(),
    });
    await sendVerification(ctx, userId, cleanEmail, lang ?? 'en');

    const sessionToken = await issueSession(ctx, userId);
    return { sessionToken };
  },
});

export const loginWithEmail = mutation({
  args: {
    email: v.string(),
    password: v.string(),
  },
  // Failures are returned, not thrown. Throwing would roll back the failed
  // attempt counters below and the lockout would never trigger.
  handler: async (ctx, { email, password }): Promise<{ sessionToken: string } | { error: string }> => {
    const wrong = { error: 'Wrong email or password. If you joined with Google, use the Google button.' };
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length > 254 || password.length === 0 || password.length > 128) {
      return wrong;
    }

    // Stops one connection from trying a few passwords on many accounts.
    await limitByNetwork(ctx, 'login', 60, 10 * 60 * 1000, 'Too many sign-in attempts.');
    await enforceRateLimit(
      ctx,
      `login:email:${cleanEmail}`,
      12,
      10 * 60 * 1000,
      'Too many sign-in attempts.'
    );

    const user = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', cleanEmail))
      .first();

    // Prevent timing / account-enumeration oracle when user does not exist or is Google-only
    if (!user || !user.passwordHash || !user.salt) {
      await pbkdf2Hash(password, 'beruang-dummy-salt-00000000');
      return wrong;
    }

    const now = Date.now();
    if (user.lockedUntil && user.lockedUntil > now) {
      const waitSec = Math.ceil((user.lockedUntil - now) / 1000);
      return { error: `Too many wrong passwords. Please wait ${waitText(waitSec)}, then try again.` };
    }

    if (!(await checkPassword(password, user.salt, user.passwordHash))) {
      const fails = (user.failedAttempts ?? 0) + 1;
      if (fails >= MAX_FAILED_BEFORE_BACKOFF) {
        const step = Math.min(BACKOFF_STEPS_MS.length - 1, user.lockoutStep ?? 0);
        await ctx.db.patch(user._id, {
          failedAttempts: 0,
          lockoutStep: step + 1,
          lockedUntil: now + BACKOFF_STEPS_MS[step],
        });
      } else {
        await ctx.db.patch(user._id, { failedAttempts: fails });
      }
      return wrong;
    }

    // Only told to someone who knows the password, so it doesn't show who has an account.
    if (user.suspendedAt) return { error: SUSPENDED_MESSAGE };

    await ctx.db.patch(user._id, {
      failedAttempts: 0,
      lockoutStep: 0,
      lockedUntil: 0,
      ...(user.passwordHash.startsWith(OLD_PREFIX) ? { passwordHash: await pbkdf2Hash(password, user.salt) } : {}),
    });

    const sessionToken = await issueSession(ctx, user._id);
    return { sessionToken };
  },
});

export const completeGoogleSession = internalMutation({
  args: {
    googleSub: v.string(),
    email: v.string(),
    name: v.string(),
    avatarUrl: v.optional(v.string()),
  },
  handler: async (ctx, { googleSub, email, name, avatarUrl }) => {
    await enforceRateLimit(
      ctx,
      `google:sub:${googleSub}`,
      15,
      10 * 60 * 1000,
      'Too many Google sign-in attempts.'
    );

    await limitByNetwork(ctx, 'google', 60, 10 * 60 * 1000, 'Too many Google sign-in attempts.');

    const normalized = email.trim().toLowerCase();
    const safeName = name.trim().slice(0, 80) || normalized.split('@')[0].slice(0, 80);
    const safeAvatar = sanitizeHttpsUrl(avatarUrl);

    // 1. Match immutable Google subject ID first
    let user = await ctx.db
      .query('users')
      .withIndex('by_googleSub', (q) => q.eq('googleSub', googleSub))
      .first();

    // 2. Fallback match by email
    if (!user) {
      user = await ctx.db
        .query('users')
        .withIndex('by_email', (q) => q.eq('email', normalized))
        .first();
    }

    let userId: Id<'users'>;
    const shouldBootstrapAdmin = isBootstrapAdminEmail(normalized);
    if (!user) {
      await enforceRateLimit(
        ctx,
        'signup:google',
        100,
        60 * 60 * 1000,
        'Too many new accounts were created recently.'
      );
      const defaultPlan = await getDefaultPlanDoc(ctx);
      userId = await ctx.db.insert('users', {
        email: normalized,
        name: safeName,
        avatarUrl: safeAvatar,
        googleSub,
        emailVerified: true,
        role: shouldBootstrapAdmin ? 'admin' : 'user',
        planId: defaultPlan?._id,
        createdAt: Date.now(),
      });
    } else {
      if (user.suspendedAt) throw new ConvexError(SUSPENDED_MESSAGE);
      userId = user._id;
      const nextRole = shouldBootstrapAdmin ? 'admin' : user.role;
      // Anti-pre-hijack defense: if the row was created via unverified email signup,
      // clear the unverified password and revoke all existing attacker sessions!
      if (!user.emailVerified && user.passwordHash) {
        const oldSessions = await ctx.db
          .query('sessions')
          .withIndex('by_userId', (q) => q.eq('userId', userId))
          .collect();
        for (const s of oldSessions) {
          await ctx.db.delete(s._id);
        }
        await endConnections(ctx, String(userId));
        await ctx.db.patch(user._id, {
          name: safeName,
          avatarUrl: safeAvatar || user.avatarUrl,
          googleSub,
          emailVerified: true,
          mustConfirmEmail: undefined,
          role: nextRole,
          passwordHash: undefined,
          salt: undefined,
          failedAttempts: 0,
          lockoutStep: 0,
          lockedUntil: 0,
        });
      } else {
        // Keeps the name: it may have been changed in Settings or by an admin since.
        await ctx.db.patch(user._id, {
          avatarUrl: safeAvatar || user.avatarUrl,
          googleSub,
          emailVerified: true,
          mustConfirmEmail: undefined,
          ...(nextRole && nextRole !== user.role ? { role: nextRole } : {}),
        });
      }
    }

    const sessionToken = await issueSession(ctx, userId);
    return { sessionToken };
  },
});

export const loginWithGoogle = action({
  args: { idToken: v.string() },
  handler: async (ctx, { idToken }): Promise<{ sessionToken: string }> => {
    if (!idToken || idToken.length > 8192) {
      throw new ConvexError('Invalid Google sign-in token.');
    }

    const expectedClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    if (!expectedClientId) {
      throw new ConvexError('Google Sign-In is not configured on the server yet.');
    }

    const res = await fetch('https://oauth2.googleapis.com/tokeninfo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken }),
    });
    if (!res.ok) {
      throw new ConvexError('Could not verify Google sign-in token.');
    }

    const payload = (await res.json()) as {
      sub?: string;
      iss?: string;
      aud?: string;
      exp?: string | number;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      picture?: string;
    };

    const validIssuer =
      payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
    const expMs = Number(payload.exp || 0) * 1000;
    const verified = payload.email_verified === true || payload.email_verified === 'true';

    if (
      !validIssuer ||
      payload.aud !== expectedClientId ||
      !payload.sub ||
      !payload.email ||
      !verified ||
      expMs <= Date.now()
    ) {
      throw new ConvexError('Google sign-in verification failed.');
    }

    return await ctx.runMutation(internal.auth.completeGoogleSession, {
      googleSub: payload.sub,
      email: payload.email,
      name: payload.name || payload.email.split('@')[0],
      avatarUrl: payload.picture,
    });
  },
});

export const logout = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const tokenHash = await sha256Hex(sessionToken);
    const session = await ctx.db
      .query('sessions')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
      .first();
    if (session) {
      await ctx.db.delete(session._id);
    }
  },
});

export const completeOnboarding = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await ctx.db.patch(user.userDocId, { onboardingDone: true });
    return { ok: true };
  },
});

export const setLanguage = mutation({
  args: { sessionToken: v.string(), language: v.union(v.literal('en'), v.literal('id')) },
  handler: async (ctx, { sessionToken, language }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    if (user.language !== language) await ctx.db.patch(user.userDocId, { language });
  },
});

export const updateProfile = mutation({
  args: {
    sessionToken: v.string(),
    name: v.string(),
  },
  handler: async (ctx, { sessionToken, name }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const clean = name.trim().slice(0, 80);
    if (!clean) throw new ConvexError('Please enter a name.');
    await ctx.db.patch(user.userDocId, { name: clean });
    return { name: clean };
  },
});

/**
 * One-time migration helper to backfill ownerId on legacy pre-multi-user rows
 * and purge legacy vaultConfig + plaintext sessions cleanly.
 */
export const migrateLegacyOwnerData = internalMutation({
  args: { ownerEmail: v.string() },
  handler: async (ctx, { ownerEmail }) => {
    const email = ownerEmail.trim().toLowerCase();
    let owner = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', email))
      .first();

    if (!owner) {
      const id = await ctx.db.insert('users', {
        email,
        name: email.split('@')[0],
        emailVerified: true,
        createdAt: Date.now(),
      });
      owner = await ctx.db.get(id);
    }
    if (!owner) return { migrated: 0 };

    const ownerId = String(owner._id);
    let count = 0;

    const tables = [
      'spaces',
      'notes',
      'todos',
      'canvasItems',
      'drawings',
      'commonplace',
      'connections',
    ] as const;

    for (const table of tables) {
      const rows = await ctx.db.query(table).collect();
      for (const row of rows) {
        if (!row.ownerId) {
          await ctx.db.patch(row._id, { ownerId });
          count++;
        }
      }
    }

    // Purge legacy vaultConfig hashes and plaintext sessions without tokenHash
    const legacyVaults = await ctx.db.query('vaultConfig').collect();
    for (const vRow of legacyVaults) {
      await ctx.db.delete(vRow._id);
    }
    const oldSessions = await ctx.db.query('sessions').collect();
    for (const s of oldSessions) {
      if (!s.tokenHash) await ctx.db.delete(s._id);
    }

    return { migrated: count };
  },
});

/**
 * CLI-only helper to create or reset a strictly rate-limited & hard-capped test account.
 * Even if assigned to an Unlimited plan tier in Admin, its hard caps and tight rate limits stay active.
 */
export const upsertTestAccount = internalMutation({
  args: {
    email: v.optional(v.string()),
    password: v.string(),
    name: v.optional(v.string()),
  },
  handler: async (ctx, { email, password, name }) => {
    const cleanEmail = (email ?? DUMMY_TEST_EMAIL).trim().toLowerCase();
    const cleanName = (name ?? 'Testing Account').trim().slice(0, 80);
    if (password.length < 8 || password.length > 128) {
      throw new ConvexError('Password must be between 8 and 128 characters.');
    }

    const salt = randomHex(16);
    const passwordHash = await pbkdf2Hash(password, salt);
    const defaultPlan = await getDefaultPlanDoc(ctx);

    const existing = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', cleanEmail))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        name: cleanName,
        emailVerified: true,
        role: 'user',
        isTestAccount: true,
        salt,
        passwordHash,
        failedAttempts: 0,
        lockoutStep: 0,
        lockedUntil: 0,
        ...(existing.planId ? {} : defaultPlan ? { planId: defaultPlan._id } : {}),
      });
      return { email: cleanEmail, created: false, isTestAccount: true };
    }

    await ctx.db.insert('users', {
      email: cleanEmail,
      name: cleanName,
      emailVerified: true,
      role: 'user',
      isTestAccount: true,
      planId: defaultPlan?._id,
      salt,
      passwordHash,
      failedAttempts: 0,
      lockoutStep: 0,
      lockedUntil: 0,
      createdAt: Date.now(),
    });
    return { email: cleanEmail, created: true, isTestAccount: true };
  },
});

/** Scheduled cleanup: removes expired sessions, stale rate-limit windows, and unattached storage blobs */
export const runSecurityCleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    const expiredSessions = await ctx.db
      .query('sessions')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(200);
    for (const s of expiredSessions) {
      await ctx.db.delete(s._id);
    }

    const expiredLimits = await ctx.db
      .query('rateLimits')
      .withIndex('by_resetAt', (q) => q.lt('resetAt', now))
      .take(200);
    for (const rl of expiredLimits) {
      await ctx.db.delete(rl._id);
    }

    // Made-up or mistyped addresses. Nothing else can belong to these accounts yet.
    const unconfirmed = await ctx.db
      .query('users')
      .withIndex('by_mustConfirmEmail', (q) => q.eq('mustConfirmEmail', true).lt('createdAt', now - UNCONFIRMED_TTL_MS))
      .take(50);
    for (const user of unconfirmed) {
      if (user.emailVerified) {
        await ctx.db.patch(user._id, { mustConfirmEmail: undefined });
        continue;
      }
      for (const s of await ctx.db.query('sessions').withIndex('by_userId', (q) => q.eq('userId', user._id)).collect()) {
        await ctx.db.delete(s._id);
      }
      for (const row of await ctx.db.query('emailTokens').withIndex('by_user_kind', (q) => q.eq('userId', user._id)).collect()) {
        await ctx.db.delete(row._id);
      }
      await ctx.db.delete(user._id);
    }

    const oldLinks = await ctx.db
      .query('emailTokens')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(200);
    for (const row of oldLinks) await ctx.db.delete(row._id);

    // Delete orphaned storage blobs older than 20 minutes not registered in userFiles
    const orphanCutoff = now - 20 * 60 * 1000;
    const blobs = await ctx.db.system.query('_storage').take(100);
    for (const blob of blobs) {
      if (blob._creationTime < orphanCutoff) {
        const tracked = await ctx.db
          .query('userFiles')
          .withIndex('by_storageId', (q) => q.eq('storageId', blob._id))
          .first();
        if (!tracked) {
          await ctx.storage.delete(blob._id);
        }
      }
    }
  },
});
