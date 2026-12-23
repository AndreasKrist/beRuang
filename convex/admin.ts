import { internalMutation, mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { limitAdmin, loadManagedUser, logAdmin } from './adminAccess';
import { ADMIN_PERMISSIONS, cleanPermissions, vAccent } from './adminPermissions';
import { requireAdminUser, requirePermission } from './auth';
import { getMonthKey } from './aiRecapHelpers';
import {
  countPhotos,
  isFontFile,
  FALLBACK_LIMITS,
  PRIMARY_OWNER_EMAIL,
  applyTestAccountHardCaps,
  getDefaultPlanDoc,
  isPrimaryOwnerEmail,
  isRestrictedTestAccount,
  planDocToEffective,
  resolveUserRole,
  starterPlansSeed,
} from './plansHelper';

const vBillingPeriod = v.union(
  v.literal('free'),
  v.literal('month'),
  v.literal('year'),
  v.literal('once')
);

const vLimit = v.union(v.number(), v.null());

function clampStr(raw: string, maxLen: number): string {
  const s = raw.trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function sanitizeLimit(value: number | null, min: number, max: number, label: string): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value)) throw new ConvexError(`Invalid ${label}.`);
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) {
    throw new ConvexError(`${label} must be between ${min} and ${max}.`);
  }
  return rounded;
}

function sanitizePrice(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 100_000_000) {
    throw new ConvexError('Price must be 0 or a positive number.');
  }
  return Math.round(value * 100) / 100;
}

function sanitizeFeatures(features: string[]): string[] {
  return features
    .map((f) => clampStr(f, 120))
    .filter(Boolean)
    .slice(0, 20);
}

function sanitizeAddons(addons: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of addons) {
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length >= 25) break;
  }
  return out;
}

/**
 * Public read-only query for landing page pricing (future use).
 * Only returns plans explicitly toggled with `showOnLanding: true`.
 */
export const getPublicPlans = query({
  args: {},
  handler: async (ctx) => {
    const plans = await ctx.db
      .query('plans')
      .withIndex('by_showOnLanding', (q) => q.eq('showOnLanding', true))
      .collect();

    return plans
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt)
      .map((p) => ({
        id: String(p._id),
        slug: p.slug,
        name: p.name,
        description: p.description ?? '',
        accent: p.accent,
        priceMonthly: p.priceMonthly,
        currency: p.currency,
        billingPeriod: p.billingPeriod,
        maxSpaces: p.maxSpaces,
        maxStorageMb: p.maxStorageMb,
        maxFiles: p.maxFiles,
        maxFileSizeKb: p.maxFileSizeKb,
        features: p.features,
        addons: p.addons,
        isHighlighted: Boolean(p.isHighlighted),
        sortOrder: p.sortOrder,
      }));
  },
});

/**
 * Full real-time Admin Console overview: summary metrics, all users with live usage,
 * roles and all customizable plans. People are left out for a role that may not see them.
 */
export const getOverview = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const actor = await requirePermission(ctx, sessionToken, ...ADMIN_PERMISSIONS);
    const seesPeople = actor.permissions.includes('users.view');

    const [users, plans, spaces, userFiles, notes, todos, canvasItems, designs, roles, sessions] = await Promise.all([
      ctx.db.query('users').collect(),
      ctx.db.query('plans').withIndex('by_sortOrder').collect(),
      ctx.db.query('spaces').collect(),
      ctx.db.query('userFiles').collect(),
      ctx.db.query('notes').collect(),
      ctx.db.query('todos').collect(),
      ctx.db.query('canvasItems').collect(),
      ctx.db.query('designs').collect(),
      ctx.db.query('adminRoles').collect(),
      ctx.db.query('sessions').collect(),
    ]);
    const roleById = new Map(roles.map((r) => [String(r._id), r]));
    const roleUserCounts = new Map<string, number>();
    // Accounts from before `lastSignInAt` existed only have their sessions to go by.
    const lastSession = new Map<string, number>();
    for (const s of sessions) {
      const uid = String(s.userId ?? '');
      lastSession.set(uid, Math.max(lastSession.get(uid) ?? 0, s.createdAt));
    }

    const sortedPlans = [...plans].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt
    );
    const planById = new Map(sortedPlans.map((p) => [String(p._id), p]));
    const defaultPlan = sortedPlans.find((p) => p.isDefault) ?? sortedPlans[0] ?? null;

    // Aggregate per-owner usage in O(n) single pass
    const spacesByOwner = new Map<string, number>();
    for (const s of spaces) {
      if (s.ownerId) spacesByOwner.set(s.ownerId, (spacesByOwner.get(s.ownerId) ?? 0) + 1);
    }

    const filesByOwner = new Map<string, { count: number; fonts: number; bytes: number }>();
    let totalStorageBytes = 0;
    for (const f of userFiles) {
      totalStorageBytes += f.sizeBytes;
      const cur = filesByOwner.get(f.ownerId) ?? { count: 0, fonts: 0, bytes: 0 };
      if (isFontFile(f)) cur.fonts += 1;
      else cur.count += 1;
      cur.bytes += f.sizeBytes;
      filesByOwner.set(f.ownerId, cur);
    }

    const notesByOwner = new Map<string, number>();
    for (const n of notes) {
      if (n.ownerId) notesByOwner.set(n.ownerId, (notesByOwner.get(n.ownerId) ?? 0) + 1);
    }

    const todosByOwner = new Map<string, number>();
    for (const t of todos) {
      if (t.ownerId) todosByOwner.set(t.ownerId, (todosByOwner.get(t.ownerId) ?? 0) + 1);
    }

    const cardsByOwner = new Map<string, number>();
    for (const c of canvasItems) {
      if (c.ownerId) cardsByOwner.set(c.ownerId, (cardsByOwner.get(c.ownerId) ?? 0) + 1);
    }

    const designsByOwner = new Map<string, number>();
    for (const d of designs) {
      // A branch is part of its design. It does take up room.
      if (d.branchOf) { totalStorageBytes += d.branchBytes ?? 0; const cur = filesByOwner.get(d.ownerId) ?? { count: 0, fonts: 0, bytes: 0 }; filesByOwner.set(d.ownerId, { ...cur, bytes: cur.bytes + (d.branchBytes ?? 0) }); continue; }
      if (d.ownerId) designsByOwner.set(d.ownerId, (designsByOwner.get(d.ownerId) ?? 0) + 1);
    }

    const planUserCounts = new Map<string, number>();
    let adminCount = 0;
    let suspendedCount = 0;

    const userRows = users
      .map((u) => {
        const uid = String(u._id);
        const role = resolveUserRole(u);
        if (role === 'admin') adminCount += 1;
        if (u.suspendedAt) suspendedCount += 1;
        const customRole = role === 'admin' || !u.customRoleId ? undefined : roleById.get(String(u.customRoleId));
        if (customRole) roleUserCounts.set(String(customRole._id), (roleUserCounts.get(String(customRole._id)) ?? 0) + 1);

        const assigned = u.planId ? planById.get(String(u.planId)) ?? null : null;
        const effective = assigned ?? defaultPlan;
        const effectivePlanId = effective ? String(effective._id) : null;
        if (effectivePlanId) {
          planUserCounts.set(effectivePlanId, (planUserCounts.get(effectivePlanId) ?? 0) + 1);
        }

        const isTest = isRestrictedTestAccount(u);
        const rawLimits = effective ? planDocToEffective(effective).limits : FALLBACK_LIMITS;
        const effectiveLimits = isTest ? applyTestAccountHardCaps(rawLimits) : rawLimits;
        const fileStats = filesByOwner.get(uid) ?? { count: 0, fonts: 0, bytes: 0 };

        return {
          id: uid,
          name: u.name,
          email: u.email,
          avatarUrl: u.avatarUrl ?? '',
          role,
          customRole: customRole ? { id: String(customRole._id), name: customRole.name, accent: customRole.accent } : null,
          suspendedAt: u.suspendedAt ?? null,
          mustConfirmEmail: u.mustConfirmEmail === true && u.emailVerified !== true,
          lastSignInAt: u.lastSignInAt ?? lastSession.get(uid) ?? null,
          isPrimaryOwner: isPrimaryOwnerEmail(u.email),
          isTestAccount: isTest,
          emailVerified: Boolean(u.emailVerified),
          hasGoogle: Boolean(u.googleSub),
          hasPassword: Boolean(u.passwordHash),
          planId: assigned ? String(assigned._id) : null,
          effectivePlanId,
          effectivePlanName: effective ? effective.name : 'Free',
          effectivePlanAccent: effective ? effective.accent : 'cobalt',
          limits: {
            maxSpaces: effectiveLimits.maxSpaces,
            maxStorageMb: effectiveLimits.maxStorageMb,
            maxFiles: effectiveLimits.maxFiles,
            maxDesigns: effectiveLimits.maxDesigns,
          },
          usage: {
            spacesCount: spacesByOwner.get(uid) ?? 0,
            filesCount: fileStats.count,
            fontsCount: fileStats.fonts,
            storageBytes: fileStats.bytes,
            notesCount: notesByOwner.get(uid) ?? 0,
            todosCount: todosByOwner.get(uid) ?? 0,
            canvasItemsCount: cardsByOwner.get(uid) ?? 0,
            designsCount: designsByOwner.get(uid) ?? 0,
          },
          createdAt: u.createdAt,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);

    const planRows = sortedPlans.map((p) => {
      const pid = String(p._id);
      const eff = planDocToEffective(p).limits;
      return {
        id: pid,
        slug: p.slug,
        name: p.name,
        description: p.description ?? '',
        accent: p.accent,
        priceMonthly: p.priceMonthly,
        currency: p.currency,
        billingPeriod: p.billingPeriod,
        maxSpaces: p.maxSpaces,
        maxStorageMb: p.maxStorageMb,
        maxFiles: p.maxFiles,
        maxFileSizeKb: p.maxFileSizeKb,
        maxNotes: eff.maxNotes,
        maxTodos: eff.maxTodos,
        maxCanvasItems: eff.maxCanvasItems,
        maxDrawings: eff.maxDrawings,
        maxCommonplace: eff.maxCommonplace,
        maxConnections: eff.maxConnections,
        maxDesigns: eff.maxDesigns,
        maxDesignSystems: eff.maxDesignSystems,
        maxDesignTokens: eff.maxDesignTokens,
        maxLibraryComponents: eff.maxLibraryComponents,
        aiMessagesPerMonth: eff.aiMessagesPerMonth,
        aiChangesPerDay: eff.aiChangesPerDay,
        aiRecapsPerMonth: eff.aiRecapsPerMonth,
        recallReviewsPerDay: eff.recallReviewsPerDay,
        recallGenPerDay: eff.recallGenPerDay,
        recallGenPerMonth: eff.recallGenPerMonth,
        features: p.features,
        addons: p.addons,
        showOnLanding: p.showOnLanding,
        isDefault: p.isDefault,
        isHighlighted: Boolean(p.isHighlighted),
        sortOrder: p.sortOrder,
        userCount: planUserCounts.get(pid) ?? 0,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      };
    });

    return {
      summary: {
        totalUsers: userRows.length,
        adminCount,
        suspendedCount,
        totalSpaces: spaces.length,
        totalFiles: countPhotos(userFiles),
        totalStorageBytes,
        totalPlans: planRows.length,
        landingPlansCount: planRows.filter((p) => p.showOnLanding).length,
      },
      users: seesPeople ? userRows : [],
      plans: planRows,
      roles: roles
        .map((r) => ({
          id: String(r._id),
          name: r.name,
          description: r.description,
          accent: r.accent,
          permissions: cleanPermissions(r.permissions),
          userCount: roleUserCounts.get(String(r._id)) ?? 0,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

/** Idempotently seeds Free / Bronze / Silver / Gold starter plans if none exist yet. */
export const seedStarterPlans = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const admin = await requirePermission(ctx, sessionToken, 'plans.manage');
    await limitAdmin(ctx, admin);

    const existing = await ctx.db.query('plans').first();
    if (existing) return { seeded: false, count: 0 };

    const now = Date.now();
    const seeds = starterPlansSeed(now);
    for (const plan of seeds) {
      await ctx.db.insert('plans', plan);
    }
    return { seeded: true, count: seeds.length };
  },
});

/** Updates a user's role (`user`, `admin` or a custom one) and/or assigned plan (`planId` or `null` for default). */
export const updateUserAccess = mutation({
  args: {
    sessionToken: v.string(),
    targetUserId: v.id('users'),
    role: v.optional(v.union(v.literal('user'), v.literal('admin'))),
    /** A role made in the console. Goes with `role: 'user'`; leaving it out takes any such role away. */
    customRoleId: v.optional(v.id('adminRoles')),
    planId: v.optional(v.union(v.id('plans'), v.null())),
  },
  handler: async (ctx, { sessionToken, targetUserId, role, customRoleId, planId }) => {
    // Roles are only ever given by full admins. A plan can also be changed by a role that allows it.
    const changesRole = role !== undefined || customRoleId !== undefined;
    const admin = changesRole
      ? await requireAdminUser(ctx, sessionToken)
      : await requirePermission(ctx, sessionToken, 'users.plan');
    await limitAdmin(ctx, admin);
    const target = await loadManagedUser(ctx, admin, targetUserId);

    if (changesRole) {
      if (role === 'admin' && customRoleId) throw new ConvexError('Admins can already do everything.');
      const gains = role === 'admin' || customRoleId !== undefined;
      if (gains && isRestrictedTestAccount(target)) {
        throw new ConvexError('Restricted test accounts cannot be granted admin access.');
      }
      if (gains && target.suspendedAt) throw new ConvexError('Let this account back in before giving it a role.');
      if (gains && !target.emailVerified) {
        throw new ConvexError('This person has to confirm their email before they can be an admin.');
      }
      const custom = customRoleId ? await ctx.db.get('adminRoles', customRoleId) : null;
      if (customRoleId && !custom) throw new ConvexError('That role no longer exists.');

      const before = resolveUserRole(target);
      if (role !== 'admin' && before === 'admin') {
        if (isPrimaryOwnerEmail(target.email)) {
          throw new ConvexError('The primary owner account must remain an admin.');
        }
        const allUsers = await ctx.db.query('users').collect();
        const remainingAdmins = allUsers.filter(
          (u) => u._id !== target._id && !u.suspendedAt && resolveUserRole(u) === 'admin'
        );
        if (remainingAdmins.length === 0) {
          throw new ConvexError('At least one admin account must remain.');
        }
      }
      const next = role === 'admin' ? 'admin' : 'user';
      if (next !== before || customRoleId !== target.customRoleId) {
        await ctx.db.patch('users', target._id, { role: next, customRoleId: custom?._id });
        await logAdmin(ctx, admin, 'user.role', `Set role to "${custom?.name ?? next}"`, target);
      }
    }

    if (planId !== undefined && (planId ?? undefined) !== target.planId) {
      const plan = planId === null ? null : await ctx.db.get('plans', planId);
      if (planId !== null && !plan) throw new ConvexError('Selected plan no longer exists.');
      await ctx.db.patch('users', target._id, { planId: plan?._id });
      await logAdmin(ctx, admin, 'user.plan', `Set plan to "${plan?.name ?? 'default'}"`, target);
    }
  },
});

/** Creates or updates a customizable plan tier. */
export const upsertPlan = mutation({
  args: {
    sessionToken: v.string(),
    planId: v.optional(v.id('plans')),
    slug: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    accent: vAccent,
    priceMonthly: v.number(),
    currency: v.string(),
    billingPeriod: vBillingPeriod,
    maxSpaces: vLimit,
    maxStorageMb: vLimit,
    maxFiles: vLimit,
    maxFileSizeKb: v.number(),
    maxNotes: v.optional(vLimit),
    maxTodos: v.optional(vLimit),
    maxCanvasItems: v.optional(vLimit),
    maxDrawings: v.optional(vLimit),
    maxCommonplace: v.optional(vLimit),
    maxConnections: v.optional(vLimit),
    maxDesigns: v.optional(vLimit),
    maxDesignSystems: v.optional(vLimit),
    maxDesignTokens: v.optional(vLimit),
    maxLibraryComponents: v.optional(vLimit),
    aiMessagesPerMonth: v.optional(vLimit),
    aiChangesPerDay: v.optional(vLimit),
    aiRecapsPerMonth: v.optional(vLimit),
    recallReviewsPerDay: v.optional(vLimit),
    recallGenPerDay: v.optional(vLimit),
    recallGenPerMonth: v.optional(vLimit),
    features: v.array(v.string()),
    addons: v.array(v.string()),
    showOnLanding: v.boolean(),
    isDefault: v.boolean(),
    isHighlighted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const admin = await requirePermission(ctx, args.sessionToken, 'plans.manage');
    await limitAdmin(ctx, admin);

    const name = clampStr(args.name, 48);
    if (!name) throw new ConvexError('Plan name is required.');

    const slug = normalizeSlug(args.slug || name);
    if (!slug) throw new ConvexError('Plan slug must include letters or numbers.');

    const existingWithSlug = await ctx.db
      .query('plans')
      .withIndex('by_slug', (q) => q.eq('slug', slug))
      .first();
    if (existingWithSlug && String(existingWithSlug._id) !== String(args.planId ?? '')) {
      throw new ConvexError(`Another plan already uses the slug “${slug}”.`);
    }

    const currency = clampStr(args.currency || 'USD', 8).toUpperCase();
    const maxFileSizeKb = sanitizeLimit(args.maxFileSizeKb, 64, 25_600, 'Max file size (KB)')!;

    const now = Date.now();
    const existingPlan = args.planId ? await ctx.db.get(args.planId) : null;
    if (args.planId && !existingPlan) {
      throw new ConvexError('Plan not found.');
    }

    const allPlans = await ctx.db.query('plans').collect();
    let isDefault = args.isDefault;

    if (isDefault) {
      // Ensure only one default plan exists
      for (const p of allPlans) {
        if (p.isDefault && String(p._id) !== String(args.planId ?? '')) {
          await ctx.db.patch(p._id, { isDefault: false, updatedAt: now });
        }
      }
    } else if (existingPlan?.isDefault) {
      // There is always one default. Without another choice it goes back to Free, and never to
      // whichever plan happens to come next: that once gave new accounts a paid plan.
      const free = allPlans.find((p) => p.slug === 'free' && String(p._id) !== String(existingPlan._id));
      if (free) await ctx.db.patch(free._id, { isDefault: true, updatedAt: now });
      else isDefault = true;
    } else if (allPlans.length === 0) {
      isDefault = true;
    }

    const payload = {
      slug,
      name,
      description: clampStr(args.description ?? '', 240) || undefined,
      accent: args.accent,
      priceMonthly: sanitizePrice(args.priceMonthly),
      currency,
      billingPeriod: args.billingPeriod,
      maxSpaces: sanitizeLimit(args.maxSpaces, 1, 10_000, 'Max spaces'),
      maxStorageMb: sanitizeLimit(args.maxStorageMb, 1, 1_000_000, 'Max storage (MB)'),
      maxFiles: sanitizeLimit(args.maxFiles, 1, 100_000, 'Max photos'),
      maxFileSizeKb,
      maxNotes:
        args.maxNotes === undefined
          ? existingPlan?.maxNotes ?? FALLBACK_LIMITS.maxNotes
          : sanitizeLimit(args.maxNotes, 1, 100_000, 'Max notes'),
      maxTodos:
        args.maxTodos === undefined
          ? existingPlan?.maxTodos ?? FALLBACK_LIMITS.maxTodos
          : sanitizeLimit(args.maxTodos, 1, 100_000, 'Max tasks'),
      maxCanvasItems:
        args.maxCanvasItems === undefined
          ? existingPlan?.maxCanvasItems ?? FALLBACK_LIMITS.maxCanvasItems
          : sanitizeLimit(args.maxCanvasItems, 1, 100_000, 'Max canvas cards'),
      maxDrawings:
        args.maxDrawings === undefined
          ? existingPlan?.maxDrawings ?? FALLBACK_LIMITS.maxDrawings
          : sanitizeLimit(args.maxDrawings, 1, 100_000, 'Max drawings'),
      maxCommonplace:
        args.maxCommonplace === undefined
          ? existingPlan?.maxCommonplace ?? FALLBACK_LIMITS.maxCommonplace
          : sanitizeLimit(args.maxCommonplace, 1, 100_000, 'Max quotes'),
      maxConnections:
        args.maxConnections === undefined
          ? existingPlan?.maxConnections ?? FALLBACK_LIMITS.maxConnections
          : sanitizeLimit(args.maxConnections, 1, 100_000, 'Max connections'),
      maxDesigns:
        args.maxDesigns === undefined
          ? existingPlan?.maxDesigns
          : sanitizeLimit(args.maxDesigns, 0, 100_000, 'Max designs'),
      maxDesignSystems:
        args.maxDesignSystems === undefined
          ? existingPlan?.maxDesignSystems
          : sanitizeLimit(args.maxDesignSystems, 0, 10_000, 'Max design systems'),
      maxDesignTokens:
        args.maxDesignTokens === undefined
          ? existingPlan?.maxDesignTokens
          : sanitizeLimit(args.maxDesignTokens, 0, 100_000, 'Max design tokens'),
      maxLibraryComponents:
        args.maxLibraryComponents === undefined
          ? existingPlan?.maxLibraryComponents
          : sanitizeLimit(args.maxLibraryComponents, 0, 100_000, 'Max library components'),
      aiMessagesPerMonth:
        args.aiMessagesPerMonth === undefined
          ? existingPlan?.aiMessagesPerMonth
          : sanitizeLimit(args.aiMessagesPerMonth, 0, 100_000, 'Bear AI messages/month'),
      aiChangesPerDay:
        args.aiChangesPerDay === undefined
          ? existingPlan?.aiChangesPerDay
          : sanitizeLimit(args.aiChangesPerDay, 0, 10_000, 'Bear changes/day'),
      aiRecapsPerMonth:
        args.aiRecapsPerMonth === undefined
          ? existingPlan?.aiRecapsPerMonth
          : sanitizeLimit(args.aiRecapsPerMonth, 0, 10_000, 'Weekly AI recaps/month'),
      recallReviewsPerDay:
        args.recallReviewsPerDay === undefined
          ? existingPlan?.recallReviewsPerDay
          : sanitizeLimit(args.recallReviewsPerDay, 1, 1_000, 'Recall reviews/day'),
      recallGenPerDay:
        args.recallGenPerDay === undefined
          ? existingPlan?.recallGenPerDay
          : sanitizeLimit(args.recallGenPerDay, 0, 1_000, 'Recall generations/day'),
      recallGenPerMonth:
        args.recallGenPerMonth === undefined
          ? existingPlan?.recallGenPerMonth
          : sanitizeLimit(args.recallGenPerMonth, 0, 10_000, 'Recall generations/month'),
      features: sanitizeFeatures(args.features),
      addons: sanitizeAddons(args.addons),
      showOnLanding: args.showOnLanding,
      isDefault,
      isHighlighted: Boolean(args.isHighlighted),
      updatedAt: now,
    };

    if (existingPlan) {
      await ctx.db.patch(existingPlan._id, payload);
      await logAdmin(ctx, admin, 'plan.update', `Updated plan "${name}" (AI: ${payload.aiMessagesPerMonth === null ? 'Unlimited' : payload.aiMessagesPerMonth ?? 'default'}/mo)`);
      return { planId: String(existingPlan._id) };
    }

    const maxSort = allPlans.reduce((m, p) => Math.max(m, p.sortOrder), -1);
    const id = await ctx.db.insert('plans', {
      ...payload,
      sortOrder: maxSort + 1,
      createdAt: now,
    });
    await logAdmin(ctx, admin, 'plan.create', `Created plan "${name}"`);
    return { planId: String(id) };
  },
});

/** One-click toggle for "Show on landing page" button on each plan card. */
export const togglePlanLanding = mutation({
  args: {
    sessionToken: v.string(),
    planId: v.id('plans'),
    showOnLanding: v.boolean(),
  },
  handler: async (ctx, { sessionToken, planId, showOnLanding }) => {
    const admin = await requirePermission(ctx, sessionToken, 'plans.manage');
    await limitAdmin(ctx, admin);

    const plan = await ctx.db.get(planId);
    if (!plan) throw new ConvexError('Plan not found.');
    await ctx.db.patch(planId, { showOnLanding, updatedAt: Date.now() });
    await logAdmin(ctx, admin, 'plan.landing', `${showOnLanding ? 'Showed' : 'Hid'} plan "${plan.name}" ${showOnLanding ? 'on' : 'from'} the landing page`);
  },
});

/** Sets which plan is the default tier for new signups and unassigned users. */
export const setDefaultPlan = mutation({
  args: {
    sessionToken: v.string(),
    planId: v.id('plans'),
  },
  handler: async (ctx, { sessionToken, planId }) => {
    const admin = await requirePermission(ctx, sessionToken, 'plans.manage');
    await limitAdmin(ctx, admin);

    const plan = await ctx.db.get(planId);
    if (!plan) throw new ConvexError('Plan not found.');

    const now = Date.now();
    const allPlans = await ctx.db.query('plans').collect();
    for (const p of allPlans) {
      if (String(p._id) === String(planId)) {
        if (!p.isDefault) await ctx.db.patch(p._id, { isDefault: true, updatedAt: now });
      } else if (p.isDefault) {
        await ctx.db.patch(p._id, { isDefault: false, updatedAt: now });
      }
    }
    await logAdmin(ctx, admin, 'plan.default', `Made "${plan.name}" the default plan`);
  },
});

/** Reorders plans left/right for both the Admin grid and future landing page display. */
export const reorderPlan = mutation({
  args: {
    sessionToken: v.string(),
    planId: v.id('plans'),
    direction: v.union(v.literal('up'), v.literal('down')),
  },
  handler: async (ctx, { sessionToken, planId, direction }) => {
    const admin = await requirePermission(ctx, sessionToken, 'plans.manage');
    await limitAdmin(ctx, admin);

    const plans = (await ctx.db.query('plans').collect()).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt
    );
    const idx = plans.findIndex((p) => String(p._id) === String(planId));
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= plans.length) return;

    const reordered = [...plans];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved);

    const now = Date.now();
    for (let i = 0; i < reordered.length; i++) {
      if (reordered[i].sortOrder !== i) {
        await ctx.db.patch(reordered[i]._id, { sortOrder: i, updatedAt: now });
      }
    }
  },
});

/** Deletes a non-default plan and safely moves its users back to the default plan. */
export const deletePlan = mutation({
  args: {
    sessionToken: v.string(),
    planId: v.id('plans'),
  },
  handler: async (ctx, { sessionToken, planId }) => {
    const admin = await requirePermission(ctx, sessionToken, 'plans.manage');
    await limitAdmin(ctx, admin);

    const plan = await ctx.db.get(planId);
    if (!plan) return;
    if (plan.isDefault) {
      throw new ConvexError('Set another plan as the default before deleting this one.');
    }

    const assignedUsers = await ctx.db
      .query('users')
      .withIndex('by_planId', (q) => q.eq('planId', planId))
      .collect();
    for (const u of assignedUsers) {
      await ctx.db.patch(u._id, { planId: undefined });
    }

    await ctx.db.delete(planId);
    await logAdmin(ctx, admin, 'plan.delete', `Deleted plan "${plan.name}" (${assignedUsers.length} moved to the default)`);
  },
});

/**
 * CLI-only bootstrap helper (internalMutation):
 * 1) Promotes `email` (defaults to andreaskrist2004@gmail.com) to `role: 'admin'`.
 * 2) Seeds starter plans (Free, Bronze, Silver, Gold) if no plans exist yet.
 * Run with: `npx convex run admin:bootstrapAdmin` (or `--prod`).
 */
export const bootstrapAdmin = internalMutation({
  args: { email: v.optional(v.string()) },
  handler: async (ctx, { email }) => {
    const targetEmail = (email ?? PRIMARY_OWNER_EMAIL).trim().toLowerCase();

    let plansSeeded = 0;
    const existingPlan = await ctx.db.query('plans').first();
    if (!existingPlan) {
      const now = Date.now();
      for (const p of starterPlansSeed(now)) {
        await ctx.db.insert('plans', p);
        plansSeeded += 1;
      }
    }

    const defaultPlan = await getDefaultPlanDoc(ctx);
    const user = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', targetEmail))
      .first();

    if (!user) {
      return {
        email: targetEmail,
        userFound: false,
        roleSet: false,
        plansSeeded,
        note: 'User has not signed in yet; they will automatically become admin upon verified Google sign-in.',
      };
    }

    await ctx.db.patch(user._id, {
      role: 'admin',
      ...(user.planId ? {} : defaultPlan ? { planId: defaultPlan._id } : {}),
    });

    return {
      email: targetEmail,
      userFound: true,
      roleSet: true,
      plansSeeded,
    };
  },
});

/** Emergency CLI helper to promote or demote any account by email. */
export const setUserRoleByEmail = internalMutation({
  args: {
    email: v.string(),
    role: v.union(v.literal('user'), v.literal('admin')),
  },
  handler: async (ctx, { email, role }) => {
    const clean = email.trim().toLowerCase();
    const user = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', clean))
      .first();
    if (!user) throw new ConvexError(`No user found with email ${clean}`);
    await ctx.db.patch(user._id, { role });
    return { email: clean, role };
  },
});

/** Upgrades the default/free plan row in existing deployments to 16 MB storage. */
export const ensureFreePlan16Mb = internalMutation({
  args: {},
  handler: async (ctx) => {
    const freePlan = await ctx.db
      .query('plans')
      .withIndex('by_slug', (q) => q.eq('slug', 'free'))
      .first();
    if (!freePlan) return { updated: false };
    const nextMb = freePlan.maxStorageMb !== null && freePlan.maxStorageMb < 16 ? 16 : freePlan.maxStorageMb;
    const nextFiles = freePlan.maxFiles !== null && freePlan.maxFiles < 200 ? 200 : freePlan.maxFiles;
    const nextFileKb = freePlan.maxFileSizeKb < 2048 ? 2048 : freePlan.maxFileSizeKb;
    await ctx.db.patch(freePlan._id, {
      maxStorageMb: nextMb,
      maxFiles: nextFiles,
      maxFileSizeKb: nextFileKb,
      updatedAt: Date.now(),
    });
    return { updated: true, maxStorageMb: nextMb, maxFiles: nextFiles, maxFileSizeKb: nextFileKb };
  },
});

/** CLI-only helper to clear Bear AI rate-limit counters for one user by email. */
export const resetAiCountersForEmail = internalMutation({
  args: {
    email: v.string(),
    includeGlobal: v.optional(v.boolean()),
  },
  handler: async (ctx, { email, includeGlobal }) => {
    const clean = email.trim().toLowerCase();
    const user = await ctx.db
      .query('users')
      .withIndex('by_email', (q) => q.eq('email', clean))
      .first();
    if (!user) throw new ConvexError(`No user found with email ${clean}`);

    const userId = String(user._id);
    const monthKey = getMonthKey();
    const allRows = await ctx.db.query('rateLimits').collect();

    const userAiPrefixes = ['ai:chat:user:', 'ai:user:', 'ai:recall:', 'bear:daily:'];
    const globalKeys = new Set([`ai:chat:global:${monthKey}`, `ai:global:${monthKey}`]);

    const deleted: Array<{ key: string; count: number; resetAt: number }> = [];
    for (const row of allRows) {
      const isTargetUserAi =
        row.key.includes(userId) &&
        userAiPrefixes.some((prefix) => row.key.startsWith(prefix));
      const isTargetGlobal = Boolean(includeGlobal) && globalKeys.has(row.key);

      if (isTargetUserAi || isTargetGlobal) {
        await ctx.db.delete('rateLimits', row._id);
        deleted.push({ key: row.key, count: row.count, resetAt: row.resetAt });
      }
    }

    return {
      email: clean,
      userId,
      monthKey,
      includeGlobal: Boolean(includeGlobal),
      deleted,
    };
  },
});
