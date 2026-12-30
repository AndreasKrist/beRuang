import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { noteBytes } from './storageUse.ts';

/** Uploaded fonts share the storage quota with photos, but they are not photos. */
export const isFontFile = (file: { contentType: string }): boolean => /^(font\/|application\/(x-)?font)/.test(file.contentType);

export const countPhotos = (files: { contentType: string }[]): number =>
  files.reduce((n, f) => (isFontFile(f) ? n : n + 1), 0);

export function fontStats(files: { contentType: string; sizeBytes: number }[]): { count: number; bytes: number } {
  const fonts = files.filter(isFontFile);
  return { count: fonts.length, bytes: fonts.reduce((sum, f) => sum + f.sizeBytes, 0) };
}

export const PRIMARY_OWNER_EMAIL = 'andreaskrist2004@gmail.com';
export const DUMMY_TEST_EMAIL = 'testing@testing.testing';

export type UserRole = 'user' | 'admin';

function utcMonthKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** UTC 00:00 on the 1st of the next calendar month (matches `getMonthKey()` rollover). */
export function nextMonthlyResetUtcMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
}

/**
 * Hard ceiling applied to restricted dummy/test accounts (e.g. testing@testing.testing).
 * Cannot be bypassed even if the account is assigned to an Unlimited / Gold tier.
 */
export const TEST_ACCOUNT_HARD_CAPS: EffectivePlanLimits = {
  maxSpaces: 3,
  maxStorageMb: 16,
  maxFiles: 40,
  maxFileSizeKb: 2048,
  maxNotes: 40,
  maxTodos: 40,
  maxCanvasItems: 40,
  maxDrawings: 50,
  maxCommonplace: 40,
  maxConnections: 50,
  maxDesigns: 10,
  maxDesignSystems: 1,
  maxDesignTokens: 30,
  maxLibraryComponents: 5,
  maxTemplates: 5,
  maxCustomFonts: 2,
  aiMessagesPerMonth: 20,
  aiChangesPerDay: 10,
  aiRecapsPerMonth: 4,
  recallReviewsPerDay: 5,
  recallGenPerDay: 2,
  recallGenPerMonth: 10,
};

export const TEST_ACCOUNT_RATE_LIMITS = {
  writesPerMinute: 30,
  writesPerHour: 120,
  uploadsPerHour: 10,
} as const;

export interface EffectivePlanLimits {
  maxSpaces: number | null;
  maxStorageMb: number | null;
  maxFiles: number | null;
  maxFileSizeKb: number;
  maxNotes: number | null;
  maxTodos: number | null;
  maxCanvasItems: number | null;
  maxDrawings: number | null;
  maxCommonplace: number | null;
  maxConnections: number | null;
  maxDesigns: number | null;
  maxDesignSystems: number | null;
  maxDesignTokens: number | null;
  maxLibraryComponents: number | null;
  maxTemplates?: number | null;
  maxCustomFonts?: number | null;
  aiMessagesPerMonth: number | null;
  aiChangesPerDay: number | null;
  aiRecapsPerMonth: number | null;
  recallReviewsPerDay: number | null;
  recallGenPerDay: number | null;
  recallGenPerMonth: number | null;
}

export interface EffectivePlan {
  id: Id<'plans'> | null;
  slug: string;
  name: string;
  accent: string;
  isDefault: boolean;
  limits: EffectivePlanLimits;
  aiBonusMessages?: number;
  hasAiOverride?: boolean;
  features: string[];
  addons: string[];
}

export interface UserUsage {
  spacesCount: number;
  /** Photos only. Fonts share the storage but are counted apart. */
  filesCount: number;
  fontsCount: number;
  fontBytes: number;
  storageBytes: number;
  designsCount: number;
  designSystemsCount: number;
}

export const FALLBACK_LIMITS: EffectivePlanLimits = {
  maxSpaces: 20,
  maxStorageMb: 16,
  maxFiles: 200,
  maxFileSizeKb: 2048,
  maxNotes: 300,
  maxTodos: 400,
  maxCanvasItems: 300,
  maxDrawings: 600,
  maxCommonplace: 300,
  maxConnections: 600,
  maxDesigns: 25,
  maxDesignSystems: 1,
  maxDesignTokens: 50,
  maxLibraryComponents: 10,
  maxTemplates: 10,
  maxCustomFonts: 3,
  aiMessagesPerMonth: 40,
  aiChangesPerDay: 20,
  aiRecapsPerMonth: 8,
  recallReviewsPerDay: 5,
  recallGenPerDay: 2,
  recallGenPerMonth: 30,
};

export interface DesignTierDefaults {
  maxDesigns: number | null;
  maxDesignSystems: number | null;
  maxDesignTokens: number | null;
  maxLibraryComponents: number | null;
  maxTemplates: number | null;
  maxCustomFonts: number | null;
}

export function defaultDesignLimitsForSlug(slug: string): DesignTierDefaults {
  const s = (slug || '').trim().toLowerCase();
  if (s === 'bronze') {
    return {
      maxDesigns: 100,
      maxDesignSystems: 5,
      maxDesignTokens: 200,
      maxLibraryComponents: 50,
      maxTemplates: 30,
      maxCustomFonts: 15,
    };
  }
  if (s === 'silver') {
    return {
      maxDesigns: 500,
      maxDesignSystems: null,
      maxDesignTokens: null,
      maxLibraryComponents: null,
      maxTemplates: null,
      maxCustomFonts: null,
    };
  }
  if (s === 'gold') {
    return {
      maxDesigns: null,
      maxDesignSystems: null,
      maxDesignTokens: null,
      maxLibraryComponents: null,
      maxTemplates: null,
      maxCustomFonts: null,
    };
  }
  return {
    maxDesigns: FALLBACK_LIMITS.maxDesigns,
    maxDesignSystems: FALLBACK_LIMITS.maxDesignSystems,
    maxDesignTokens: FALLBACK_LIMITS.maxDesignTokens,
    maxLibraryComponents: FALLBACK_LIMITS.maxLibraryComponents,
    maxTemplates: FALLBACK_LIMITS.maxTemplates ?? 10,
    maxCustomFonts: FALLBACK_LIMITS.maxCustomFonts ?? 3,
  };
}

export interface AiTierDefaults {
  aiMessagesPerMonth: number | null;
  aiChangesPerDay: number | null;
  aiRecapsPerMonth: number | null;
  recallReviewsPerDay: number | null;
  recallGenPerDay: number | null;
  recallGenPerMonth: number | null;
}

export function defaultAiLimitsForSlug(slug: string): AiTierDefaults {
  const s = (slug || '').trim().toLowerCase();
  if (s === 'bronze') {
    return {
      aiMessagesPerMonth: 200,
      aiChangesPerDay: 100,
      aiRecapsPerMonth: 16,
      recallReviewsPerDay: 15,
      recallGenPerDay: 5,
      recallGenPerMonth: 80,
    };
  }
  if (s === 'silver') {
    return {
      aiMessagesPerMonth: 600,
      aiChangesPerDay: null,
      aiRecapsPerMonth: 32,
      recallReviewsPerDay: 30,
      recallGenPerDay: 10,
      recallGenPerMonth: 200,
    };
  }
  if (s === 'gold') {
    return {
      aiMessagesPerMonth: 1500,
      aiChangesPerDay: null,
      aiRecapsPerMonth: null,
      recallReviewsPerDay: null,
      recallGenPerDay: 20,
      recallGenPerMonth: 500,
    };
  }
  return {
    aiMessagesPerMonth: FALLBACK_LIMITS.aiMessagesPerMonth,
    aiChangesPerDay: FALLBACK_LIMITS.aiChangesPerDay,
    aiRecapsPerMonth: FALLBACK_LIMITS.aiRecapsPerMonth,
    recallReviewsPerDay: FALLBACK_LIMITS.recallReviewsPerDay,
    recallGenPerDay: FALLBACK_LIMITS.recallGenPerDay,
    recallGenPerMonth: FALLBACK_LIMITS.recallGenPerMonth,
  };
}

export const FALLBACK_PLAN: EffectivePlan = {
  id: null,
  slug: 'free',
  name: 'Free',
  accent: 'cobalt',
  isDefault: true,
  limits: FALLBACK_LIMITS,
  features: [
    'Up to 20 spaces',
    '16 MB photo storage (up to 200 photos)',
    'Canvas, moodboard, notes, tasks & map',
    'JSON backup & restore',
  ],
  addons: ['json_backup'],
};

export function starterPlansSeed(now: number) {
  return [
    {
      slug: 'free',
      name: 'Free',
      description: 'Everything you need to start organizing ideas in your own quiet studio.',
      accent: 'cobalt',
      priceMonthly: 0,
      currency: 'USD',
      billingPeriod: 'free',
      maxSpaces: 5,
      maxStorageMb: 16,
      maxFiles: 200,
      maxFileSizeKb: 2048,
      maxNotes: 300,
      maxTodos: 400,
      maxCanvasItems: 300,
      maxDrawings: 600,
      maxCommonplace: 300,
      maxConnections: 600,
      ...defaultDesignLimitsForSlug('free'),
      ...defaultAiLimitsForSlug('free'),
      features: [
        'Up to 5 studio spaces',
        '16 MB storage (up to 200 photos)',
        'Infinite canvas, moodboard, thoughts, tasks & map',
        'JSON backup & restore',
      ],
      addons: ['json_backup'],
      showOnLanding: true,
      isDefault: true,
      isHighlighted: false,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      slug: 'bronze',
      name: 'Bronze',
      description: 'Extra room for growing personal projects and visual moodboards.',
      accent: 'vermilion',
      priceMonthly: 4,
      currency: 'USD',
      billingPeriod: 'month',
      maxSpaces: 15,
      maxStorageMb: 75,
      maxFiles: 150,
      maxFileSizeKb: 1024,
      maxNotes: 800,
      maxTodos: 1000,
      maxCanvasItems: 800,
      maxDrawings: 1500,
      maxCommonplace: 800,
      maxConnections: 1500,
      ...defaultDesignLimitsForSlug('bronze'),
      ...defaultAiLimitsForSlug('bronze'),
      features: [
        'Up to 15 studio spaces',
        '75 MB storage (up to 150 photos)',
        'Up to 1 MB per photo upload',
        'JSON backup & restore',
      ],
      addons: ['json_backup', 'hd_uploads'],
      showOnLanding: false,
      isDefault: false,
      isHighlighted: false,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      slug: 'silver',
      name: 'Silver',
      description: 'Built for designers, writers, and multi-project studios.',
      accent: 'mint',
      priceMonthly: 9,
      currency: 'USD',
      billingPeriod: 'month',
      maxSpaces: 40,
      maxStorageMb: 250,
      maxFiles: 500,
      maxFileSizeKb: 2048,
      maxNotes: 2500,
      maxTodos: 3000,
      maxCanvasItems: 2500,
      maxDrawings: 4000,
      maxCommonplace: 2500,
      maxConnections: 4000,
      ...defaultDesignLimitsForSlug('silver'),
      ...defaultAiLimitsForSlug('silver'),
      features: [
        'Up to 40 studio spaces',
        '250 MB storage (up to 500 photos)',
        'Up to 2 MB per photo upload',
        'Priority support add-on',
      ],
      addons: ['json_backup', 'hd_uploads', 'priority_support'],
      showOnLanding: false,
      isDefault: false,
      isHighlighted: true,
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      slug: 'gold',
      name: 'Gold',
      description: 'Unlimited spaces and generous storage for heavy creative archives.',
      accent: 'marigold',
      priceMonthly: 19,
      currency: 'USD',
      billingPeriod: 'month',
      maxSpaces: null,
      maxStorageMb: 1024,
      maxFiles: null,
      maxFileSizeKb: 5120,
      maxNotes: null,
      maxTodos: null,
      maxCanvasItems: null,
      maxDrawings: null,
      maxCommonplace: null,
      maxConnections: null,
      ...defaultDesignLimitsForSlug('gold'),
      ...defaultAiLimitsForSlug('gold'),
      features: [
        'Unlimited studio spaces',
        '1 GB photo storage with unlimited photo count',
        'Up to 5 MB per photo upload',
        'All future studio add-ons included',
      ],
      addons: ['json_backup', 'hd_uploads', 'priority_support', 'early_access'],
      showOnLanding: false,
      isDefault: false,
      isHighlighted: false,
      sortOrder: 3,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function isPrimaryOwnerEmail(email: string): boolean {
  return email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
}

export function isRestrictedTestAccount(user: {
  email?: string;
  isTestAccount?: boolean;
}): boolean {
  if (user.isTestAccount === true) return true;
  if (user.email && user.email.trim().toLowerCase() === DUMMY_TEST_EMAIL) return true;
  return false;
}

function clampCap(limit: number | null, hardCap: number | null): number | null {
  if (hardCap === null) return limit;
  if (limit === null) return hardCap;
  return Math.min(limit, hardCap);
}

/**
 * Clamps any plan's limits (including Unlimited / `null`) against hard caps
 * for restricted test accounts.
 */
export function applyTestAccountHardCaps(limits: EffectivePlanLimits): EffectivePlanLimits {
  return {
    maxSpaces: clampCap(limits.maxSpaces, TEST_ACCOUNT_HARD_CAPS.maxSpaces),
    maxStorageMb: clampCap(limits.maxStorageMb, TEST_ACCOUNT_HARD_CAPS.maxStorageMb),
    maxFiles: clampCap(limits.maxFiles, TEST_ACCOUNT_HARD_CAPS.maxFiles),
    maxFileSizeKb: Math.min(limits.maxFileSizeKb, TEST_ACCOUNT_HARD_CAPS.maxFileSizeKb),
    maxNotes: clampCap(limits.maxNotes, TEST_ACCOUNT_HARD_CAPS.maxNotes),
    maxTodos: clampCap(limits.maxTodos, TEST_ACCOUNT_HARD_CAPS.maxTodos),
    maxCanvasItems: clampCap(limits.maxCanvasItems, TEST_ACCOUNT_HARD_CAPS.maxCanvasItems),
    maxDrawings: clampCap(limits.maxDrawings, TEST_ACCOUNT_HARD_CAPS.maxDrawings),
    maxCommonplace: clampCap(limits.maxCommonplace, TEST_ACCOUNT_HARD_CAPS.maxCommonplace),
    maxConnections: clampCap(limits.maxConnections, TEST_ACCOUNT_HARD_CAPS.maxConnections),
    maxDesigns: clampCap(limits.maxDesigns, TEST_ACCOUNT_HARD_CAPS.maxDesigns),
    maxDesignSystems: clampCap(limits.maxDesignSystems, TEST_ACCOUNT_HARD_CAPS.maxDesignSystems),
    maxDesignTokens: clampCap(limits.maxDesignTokens, TEST_ACCOUNT_HARD_CAPS.maxDesignTokens),
    maxLibraryComponents: clampCap(limits.maxLibraryComponents, TEST_ACCOUNT_HARD_CAPS.maxLibraryComponents),
    maxTemplates: clampCap(limits.maxTemplates ?? null, TEST_ACCOUNT_HARD_CAPS.maxTemplates ?? null),
    maxCustomFonts: clampCap(limits.maxCustomFonts ?? null, TEST_ACCOUNT_HARD_CAPS.maxCustomFonts ?? null),
    aiMessagesPerMonth: clampCap(limits.aiMessagesPerMonth, TEST_ACCOUNT_HARD_CAPS.aiMessagesPerMonth),
    aiChangesPerDay: clampCap(limits.aiChangesPerDay, TEST_ACCOUNT_HARD_CAPS.aiChangesPerDay),
    aiRecapsPerMonth: clampCap(limits.aiRecapsPerMonth, TEST_ACCOUNT_HARD_CAPS.aiRecapsPerMonth),
    recallReviewsPerDay: clampCap(limits.recallReviewsPerDay, TEST_ACCOUNT_HARD_CAPS.recallReviewsPerDay),
    recallGenPerDay: clampCap(limits.recallGenPerDay, TEST_ACCOUNT_HARD_CAPS.recallGenPerDay),
    recallGenPerMonth: clampCap(limits.recallGenPerMonth, TEST_ACCOUNT_HARD_CAPS.recallGenPerMonth),
  };
}

export function isBootstrapAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (normalized === PRIMARY_OWNER_EMAIL) return true;
  const extra = (typeof process !== 'undefined' ? process.env.ADMIN_EMAILS : '') || '';
  if (!extra) return false;
  return extra
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalized);
}

/**
 * Resolves a user's effective role.
 * Security rule: bootstrap email auto-promotion ONLY applies when `emailVerified === true`
 * (or when explicitly persisted as `role: 'admin'`), blocking unverified email pre-hijacking.
 */
export function resolveUserRole(user: {
  email: string;
  role?: UserRole;
  emailVerified?: boolean;
  isTestAccount?: boolean;
}): UserRole {
  // Restricted test accounts can never hold admin permissions.
  if (isRestrictedTestAccount(user)) return 'user';
  if (user.role === 'admin') return 'admin';
  if (user.emailVerified === true && isBootstrapAdminEmail(user.email)) {
    return 'admin';
  }
  return 'user';
}

export function planDocToEffective(plan: Doc<'plans'>): EffectivePlan {
  const aiDef = defaultAiLimitsForSlug(plan.slug);
  const designDef = defaultDesignLimitsForSlug(plan.slug);
  return {
    id: plan._id,
    slug: plan.slug,
    name: plan.name,
    accent: plan.accent,
    isDefault: plan.isDefault,
    limits: {
      maxSpaces: plan.maxSpaces,
      maxStorageMb: plan.maxStorageMb,
      maxFiles: plan.maxFiles,
      maxFileSizeKb: plan.maxFileSizeKb,
      maxNotes: plan.maxNotes === undefined ? FALLBACK_LIMITS.maxNotes : plan.maxNotes,
      maxTodos: plan.maxTodos === undefined ? FALLBACK_LIMITS.maxTodos : plan.maxTodos,
      maxCanvasItems:
        plan.maxCanvasItems === undefined ? FALLBACK_LIMITS.maxCanvasItems : plan.maxCanvasItems,
      maxDrawings: plan.maxDrawings === undefined ? FALLBACK_LIMITS.maxDrawings : plan.maxDrawings,
      maxCommonplace:
        plan.maxCommonplace === undefined ? FALLBACK_LIMITS.maxCommonplace : plan.maxCommonplace,
      maxConnections:
        plan.maxConnections === undefined ? FALLBACK_LIMITS.maxConnections : plan.maxConnections,
      maxDesigns: plan.maxDesigns === undefined ? designDef.maxDesigns : plan.maxDesigns,
      maxDesignSystems:
        plan.maxDesignSystems === undefined ? designDef.maxDesignSystems : plan.maxDesignSystems,
      maxDesignTokens:
        plan.maxDesignTokens === undefined ? designDef.maxDesignTokens : plan.maxDesignTokens,
      maxLibraryComponents:
        plan.maxLibraryComponents === undefined
          ? designDef.maxLibraryComponents
          : plan.maxLibraryComponents,
      maxTemplates:
        plan.maxTemplates === undefined ? designDef.maxTemplates : plan.maxTemplates,
      maxCustomFonts:
        plan.maxCustomFonts === undefined ? designDef.maxCustomFonts : plan.maxCustomFonts,
      aiMessagesPerMonth:
        plan.aiMessagesPerMonth === undefined ? aiDef.aiMessagesPerMonth : plan.aiMessagesPerMonth,
      aiChangesPerDay:
        plan.aiChangesPerDay === undefined ? aiDef.aiChangesPerDay : plan.aiChangesPerDay,
      aiRecapsPerMonth:
        plan.aiRecapsPerMonth === undefined ? aiDef.aiRecapsPerMonth : plan.aiRecapsPerMonth,
      recallReviewsPerDay:
        plan.recallReviewsPerDay === undefined ? aiDef.recallReviewsPerDay : plan.recallReviewsPerDay,
      recallGenPerDay:
        plan.recallGenPerDay === undefined ? aiDef.recallGenPerDay : plan.recallGenPerDay,
      recallGenPerMonth:
        plan.recallGenPerMonth === undefined ? aiDef.recallGenPerMonth : plan.recallGenPerMonth,
    },
    features: plan.features,
    addons: plan.addons,
  };
}

export async function getDefaultPlanDoc(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any }
): Promise<Doc<'plans'> | null> {
  const defaults = (await ctx.db
    .query('plans')
    .withIndex('by_isDefault', (q: { eq: (f: string, val: boolean) => unknown }) =>
      q.eq('isDefault', true)
    )
    .collect()) as Doc<'plans'>[];
  if (defaults.length === 1) return defaults[0];

  // None or several marked by mistake: new accounts get Free, never a paid plan by accident.
  const free = (await ctx.db
    .query('plans')
    .withIndex('by_slug', (q: { eq: (f: string, val: string) => unknown }) => q.eq('slug', 'free'))
    .first()) as Doc<'plans'> | null;
  if (free) return free;
  if (defaults.length) return defaults[0];
  const all = (await ctx.db.query('plans').collect()) as Doc<'plans'>[];
  return all.sort((a, b) => a.priceMonthly - b.priceMonthly || a.sortOrder - b.sortOrder)[0] ?? null;
}

export async function resolveEffectivePlanForUser(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any },
  userDoc: (Partial<Pick<Doc<'users'>, '_id' | 'planId' | 'email' | 'isTestAccount'>> & { userDocId?: Id<'users'> }) | null | undefined,
  monthKey = utcMonthKey()
): Promise<EffectivePlan> {
  let base: EffectivePlan = FALLBACK_PLAN;
  if (userDoc?.planId) {
    const assigned = (await ctx.db.get(userDoc.planId)) as Doc<'plans'> | null;
    if (assigned) base = planDocToEffective(assigned);
  }
  if (base === FALLBACK_PLAN) {
    const fallbackDoc = await getDefaultPlanDoc(ctx);
    if (fallbackDoc) base = planDocToEffective(fallbackDoc);
  }

  let limits = { ...base.limits };
  let aiBonusMessages = 0;
  let hasAiOverride = false;

  const targetUserId = userDoc?._id ?? userDoc?.userDocId;
  if (targetUserId) {
    const override = (await ctx.db
      .query('userAiOverrides')
      .withIndex('by_userId', (q: { eq: (f: string, val: Id<'users'>) => unknown }) =>
        q.eq('userId', targetUserId)
      )
      .first()) as Doc<'userAiOverrides'> | null;

    if (override) {
      if (override.aiMessagesPerMonth !== undefined) {
        limits.aiMessagesPerMonth = override.aiMessagesPerMonth;
        hasAiOverride = true;
      }
      if (override.aiChangesPerDay !== undefined) {
        limits.aiChangesPerDay = override.aiChangesPerDay;
        hasAiOverride = true;
      }
      if (override.aiRecapsPerMonth !== undefined) {
        limits.aiRecapsPerMonth = override.aiRecapsPerMonth;
        hasAiOverride = true;
      }
      if (override.maxDesigns !== undefined) {
        limits.maxDesigns = override.maxDesigns;
        hasAiOverride = true;
      }
      if (override.maxDesignSystems !== undefined) {
        limits.maxDesignSystems = override.maxDesignSystems;
        hasAiOverride = true;
      }
      if (override.maxDesignTokens !== undefined) {
        limits.maxDesignTokens = override.maxDesignTokens;
        hasAiOverride = true;
      }
      if (override.maxLibraryComponents !== undefined) {
        limits.maxLibraryComponents = override.maxLibraryComponents;
        hasAiOverride = true;
      }
      if (override.maxTemplates !== undefined) {
        limits.maxTemplates = override.maxTemplates;
        hasAiOverride = true;
      }
      if (override.maxCustomFonts !== undefined) {
        limits.maxCustomFonts = override.maxCustomFonts;
        hasAiOverride = true;
      }
      if (
        override.bonusMonthKey === monthKey &&
        typeof override.bonusMessages === 'number' &&
        override.bonusMessages > 0
      ) {
        aiBonusMessages = Math.round(override.bonusMessages);
        hasAiOverride = true;
      }
    }
  }

  if (userDoc && isRestrictedTestAccount(userDoc)) {
    return {
      ...base,
      limits: applyTestAccountHardCaps(limits),
      aiBonusMessages: 0,
      hasAiOverride: false,
    };
  }
  return {
    ...base,
    limits,
    aiBonusMessages,
    hasAiOverride,
  };
}

export async function resolveUserUsage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx: { db: any },
  userId: string
): Promise<UserUsage> {
  const [spaces, userFiles, designs, designSystems, writtenBytes] = await Promise.all([
    ctx.db
      .query('spaces')
      .withIndex('by_ownerId', (q: { eq: (f: string, val: string) => unknown }) =>
        q.eq('ownerId', userId)
      )
      .collect(),
    ctx.db
      .query('userFiles')
      .withIndex('by_ownerId', (q: { eq: (f: string, val: string) => unknown }) =>
        q.eq('ownerId', userId)
      )
      .collect(),
    ctx.db
      .query('designs')
      .withIndex('by_ownerId', (q: { eq: (f: string, val: string) => unknown }) =>
        q.eq('ownerId', userId)
      )
      .collect(),
    ctx.db
      .query('spaceDesignSystems')
      .withIndex('by_ownerId', (q: { eq: (f: string, val: string) => unknown }) =>
        q.eq('ownerId', userId)
      )
      .collect(),
    noteBytes(ctx as QueryCtx, userId),
  ]);
  const storageBytes = (userFiles as { sizeBytes: number }[]).reduce(
    (sum, f) => sum + f.sizeBytes,
    0
  ) + (designs as { branchBytes?: number }[]).reduce((sum, d) => sum + (d.branchBytes ?? 0), 0) + writtenBytes;
  const fonts = fontStats(userFiles);
  return {
    spacesCount: spaces.length,
    filesCount: countPhotos(userFiles),
    fontsCount: fonts.count,
    fontBytes: fonts.bytes,
    storageBytes,
    designsCount: (designs as { branchOf?: string }[]).filter((d) => !d.branchOf).length,
    designSystemsCount: designSystems.length,
  };
}

export function formatStorageMb(mb: number): string {
  if (mb >= 1024 && mb % 1024 === 0) return `${mb / 1024} GB`;
  return `${mb} MB`;
}

export function storageLimitError(plan: EffectivePlan): string {
  const parts: string[] = [];
  if (plan.limits.maxFiles !== null) parts.push(`${plan.limits.maxFiles} photos`);
  if (plan.limits.maxStorageMb !== null) parts.push(formatStorageMb(plan.limits.maxStorageMb));
  const detail = parts.length > 0 ? ` (${parts.join(' or ')})` : '';
  return `Your ${plan.name} plan photo space is full${detail}. Delete a few photos, paste an image link, or upgrade your plan.`;
}
