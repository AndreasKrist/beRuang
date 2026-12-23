import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { ConvexError, v } from 'convex/values';
import { limitAdmin, loadManagedUser, logAdmin } from './adminAccess';
import { requirePermission, requireSessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';
import {
  isRestrictedTestAccount,
  nextMonthlyResetUtcMs,
  resolveEffectivePlanForUser,
} from './plansHelper';
import {
  buildRecapPrompt,
  getIsoWeekKey,
  getMonthKey,
  isBearAiOn,
  selectPrivateThoughtsForRecap,
  validateRecapOutput,
  type SanitizedThoughtForAi,
} from './aiRecapHelpers';
import {
  buildBearAssistantSystemRules,
  checkAiPromptGuard,
  sanitizeAiTextResponse,
} from './aiGuard';

const SETTING_KEYS = {
  master: 'ai_recap_global_enabled',
  recap: 'ai_feature_recap_enabled',
  find: 'ai_feature_find_enabled',
  chat: 'ai_feature_chat_enabled',
  recall: 'ai_feature_recall_enabled',
} as const;

const BUDGET_KEYS = {
  chat: 'ai_budget_chat_global_month',
  recap: 'ai_budget_recap_global_month',
  recall: 'ai_budget_recall_global_month',
} as const;

type AiSwitchKey = keyof typeof SETTING_KEYS;
type AiFeatureKind = 'recap' | 'find' | 'bear_chat' | 'recall';

const MAX_RECAPS_PER_USER_MONTH = 8;
const MAX_RECAPS_GLOBAL_MONTH = 100;
const MAX_INTERACTIVE_PER_USER_MONTH = 40;
const MAX_INTERACTIVE_GLOBAL_MONTH = 300;
const MAX_RECALL_GLOBAL_MONTH = 300;

export interface AiGlobalBudgets {
  chat: number;
  recap: number;
  recall: number;
}

export async function readAiGlobalBudgets(ctx: QueryCtx | MutationCtx): Promise<AiGlobalBudgets> {
  const [chatRow, recapRow, recallRow] = await Promise.all([
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', BUDGET_KEYS.chat)).first(),
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', BUDGET_KEYS.recap)).first(),
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', BUDGET_KEYS.recall)).first(),
  ]);
  return {
    chat: typeof chatRow?.numValue === 'number' && chatRow.numValue >= 1 ? Math.round(chatRow.numValue) : MAX_INTERACTIVE_GLOBAL_MONTH,
    recap: typeof recapRow?.numValue === 'number' && recapRow.numValue >= 1 ? Math.round(recapRow.numValue) : MAX_RECAPS_GLOBAL_MONTH,
    recall: typeof recallRow?.numValue === 'number' && recallRow.numValue >= 1 ? Math.round(recallRow.numValue) : MAX_RECALL_GLOBAL_MONTH,
  };
}

async function upsertNumSetting(ctx: MutationCtx, key: string, numValue: number) {
  const existing = await ctx.db
    .query('appSettings')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  const now = Date.now();
  if (existing) {
    await ctx.db.patch(existing._id, { numValue, updatedAt: now });
  } else {
    await ctx.db.insert('appSettings', {
      key,
      boolValue: true,
      numValue,
      updatedAt: now,
    });
  }
}

async function readActiveCounter(ctx: QueryCtx | MutationCtx, key: string, now = Date.now()): Promise<{ count: number; resetAt: number | null }> {
  const row = await ctx.db
    .query('rateLimits')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  if (!row || row.resetAt <= now) return { count: 0, resetAt: null };
  return { count: row.count, resetAt: row.resetAt };
}

export interface AiFeatureFlags {
  master: boolean;
  recap: boolean;
  find: boolean;
  chat: boolean;
  recall: boolean;
}

export async function readAiFeatureFlags(ctx: QueryCtx | MutationCtx): Promise<AiFeatureFlags> {
  const [masterRow, recapRow, findRow, chatRow, recallRow] = await Promise.all([
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', SETTING_KEYS.master)).first(),
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', SETTING_KEYS.recap)).first(),
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', SETTING_KEYS.find)).first(),
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', SETTING_KEYS.chat)).first(),
    ctx.db.query('appSettings').withIndex('by_key', (q) => q.eq('key', SETTING_KEYS.recall)).first(),
  ]);
  return {
    master: masterRow ? masterRow.boolValue : true,
    recap: recapRow ? recapRow.boolValue : true,
    find: findRow ? findRow.boolValue : true,
    chat: chatRow ? chatRow.boolValue : true,
    recall: recallRow ? recallRow.boolValue : true,
  };
}

async function upsertBoolSetting(ctx: MutationCtx, key: string, enabled: boolean) {
  const existing = await ctx.db
    .query('appSettings')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();
  const now = Date.now();
  if (existing) {
    await ctx.db.patch(existing._id, { boolValue: enabled, updatedAt: now });
  } else {
    await ctx.db.insert('appSettings', {
      key,
      boolValue: enabled,
      updatedAt: now,
    });
  }
}

/** Returns the current user's AI toggle, global/per-feature switches, and latest weekly recap for the chosen UI language. */
export const getAiRecapState = query({
  args: {
    sessionToken: v.optional(v.string()),
    language: v.optional(v.union(v.literal('en'), v.literal('id'))),
  },
  handler: async (ctx, { sessionToken, language }) => {
    const empty = {
      globalEnabled: false,
      features: { recap: false, find: false, chat: false, recall: false },
      userEnabled: false,
      latestRecap: null,
    };
    if (!sessionToken) return empty;
    let user;
    try {
      user = await requireSessionUser(ctx, sessionToken);
    } catch {
      return empty;
    }

    const [flags, userDoc, recaps] = await Promise.all([
      readAiFeatureFlags(ctx),
      ctx.db.get(user.userDocId),
      ctx.db
        .query('aiRecaps')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId))
        .collect(),
    ]);

    const userEnabled = isBearAiOn(userDoc);
    const matchingRecaps = language
      ? recaps.filter((r) => r.language === language)
      : recaps;
    const latestRecap = matchingRecaps.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;

    return {
      globalEnabled: flags.master,
      features: {
        recap: flags.recap,
        find: flags.find,
        chat: flags.chat,
        recall: flags.recall,
      },
      userEnabled,
      latestRecap: latestRecap
        ? {
            id: String(latestRecap._id),
            weekKey: latestRecap.weekKey,
            language: latestRecap.language ?? 'en',
            summary: latestRecap.summary,
            bullets: latestRecap.bullets,
            suggestions: latestRecap.suggestions,
            createdAt: latestRecap.createdAt,
          }
        : null,
    };
  },
});

/** Per-user on/off switch for AI features (on by default; only an explicit off turns it off). */
export const setUserAiRecapEnabled = mutation({
  args: {
    sessionToken: v.string(),
    enabled: v.boolean(),
  },
  handler: async (ctx, { sessionToken, enabled }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await ctx.db.patch(user.userDocId, { aiRecapEnabled: enabled });
    return { enabled };
  },
});

/** Admin-only master kill-switch (backward-compatible wrapper). */
export const setGlobalAiRecapEnabled = mutation({
  args: {
    sessionToken: v.string(),
    enabled: v.boolean(),
  },
  handler: async (ctx, { sessionToken, enabled }) => {
    const admin = await requirePermission(ctx, sessionToken, 'ai.manage');
    await limitAdmin(ctx, admin);
    await upsertBoolSetting(ctx, SETTING_KEYS.master, enabled);
    await logAdmin(ctx, admin, 'ai.switch', `Turned all AI ${enabled ? 'on' : 'off'}`);
    return { enabled };
  },
});

/** Admin-only per-feature AI switch: toggle master, recap, find, or chat individually. */
export const setFeatureAiEnabled = mutation({
  args: {
    sessionToken: v.string(),
    feature: v.union(
      v.literal('master'),
      v.literal('recap'),
      v.literal('find'),
      v.literal('chat'),
      v.literal('recall')
    ),
    enabled: v.boolean(),
  },
  handler: async (ctx, { sessionToken, feature, enabled }) => {
    const admin = await requirePermission(ctx, sessionToken, 'ai.manage');
    await limitAdmin(ctx, admin);
    const key = SETTING_KEYS[feature as AiSwitchKey];
    await upsertBoolSetting(ctx, key, enabled);
    await logAdmin(ctx, admin, 'ai.switch', `Turned ${feature === 'master' ? 'all AI' : `AI ${feature}`} ${enabled ? 'on' : 'off'}`);
    return { feature, enabled };
  },
});

/** Current user's own Bear AI usage, remaining counts, and reset timestamps. Never exposes raw app totals. */
export const getUserAiUsage = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    if (!sessionToken) return null;
    let user;
    try {
      user = await requireSessionUser(ctx, sessionToken);
    } catch {
      return null;
    }
    const now = Date.now();
    const monthKey = getMonthKey(now);
    const [userDoc, budgets, chatRow, recapRow, dailyRow, globalChatRow] = await Promise.all([
      ctx.db.get('users', user.userDocId),
      readAiGlobalBudgets(ctx),
      readActiveCounter(ctx, `ai:chat:user:${monthKey}:${user.userId}`, now),
      readActiveCounter(ctx, `ai:user:${monthKey}:${user.userId}`, now),
      readActiveCounter(ctx, `bear:daily:${user.userId}`, now),
      readActiveCounter(ctx, `ai:chat:global:${monthKey}`, now),
    ]);
    const plan = await resolveEffectivePlanForUser(ctx, userDoc ?? user, monthKey);
    const bonus = plan.aiBonusMessages ?? 0;
    const baseMsgLimit = plan.limits.aiMessagesPerMonth;
    const effectiveMsgLimit = baseMsgLimit === null ? null : baseMsgLimit + bonus;
    const dailyLimit = plan.limits.aiChangesPerDay;
    const recapLimit = plan.limits.aiRecapsPerMonth;

    return {
      monthKey,
      monthlyResetAt: nextMonthlyResetUtcMs(now),
      planName: plan.name,
      planSlug: plan.slug,
      messages: {
        used: chatRow.count,
        limit: effectiveMsgLimit,
        bonus,
        remaining: effectiveMsgLimit === null ? null : Math.max(0, effectiveMsgLimit - chatRow.count),
      },
      dailyChanges: {
        used: dailyRow.count,
        limit: dailyLimit,
        remaining: dailyLimit === null ? null : Math.max(0, dailyLimit - dailyRow.count),
        resetAt: dailyRow.resetAt,
      },
      recaps: {
        used: recapRow.count,
        limit: recapLimit,
        remaining: recapLimit === null ? null : Math.max(0, recapLimit - recapRow.count),
      },
      globalBusy: globalChatRow.count >= budgets.chat,
    };
  },
});

/** AI usage analytics, live rateLimits counters and editable budgets, for people who may see them. */
export const getAdminAiUsage = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    await requirePermission(ctx, sessionToken, 'ai.view');
    const now = Date.now();
    const monthKey = getMonthKey(now);
    const [flags, budgets, logs, users, rateRows, overrides] = await Promise.all([
      readAiFeatureFlags(ctx),
      readAiGlobalBudgets(ctx),
      ctx.db.query('aiUsageLogs').collect(),
      ctx.db.query('users').collect(),
      ctx.db.query('rateLimits').collect(),
      ctx.db.query('userAiOverrides').collect(),
    ]);

    const activeRates = new Map<string, { count: number; resetAt: number }>();
    for (const r of rateRows) {
      if (r.resetAt > now) activeRates.set(r.key, { count: r.count, resetAt: r.resetAt });
    }
    const overrideByUserId = new Map(overrides.map((o) => [String(o.userId), o]));

    const emptyFeatureCounts = () => ({ recap: 0, find: 0, bear_chat: 0, recall: 0 });
    const totals = {
      monthCalls: 0,
      monthTokens: 0,
      monthPromptTokens: 0,
      monthOutputTokens: 0,
      monthBlocked: 0,
      allTimeCalls: 0,
      allTimeTokens: 0,
      allTimeBlocked: 0,
      monthByFeature: emptyFeatureCounts(),
      allTimeByFeature: emptyFeatureCounts(),
    };

    const userMap = new Map<
      string,
      {
        userId: string;
        name: string;
        email: string;
        role: string;
        planName: string;
        isTestAccount: boolean;
        aiEnabled: boolean;
        chatUsed: number;
        chatLimit: number | null;
        chatBonus: number;
        dailyUsed: number;
        dailyLimit: number | null;
        recapUsed: number;
        recapLimit: number | null;
        hasOverride: boolean;
        overrideMessages: number | null | undefined;
        overrideDaily: number | null | undefined;
        overrideMaxDesigns: number | null | undefined;
        overrideMaxDesignSystems: number | null | undefined;
        overrideMaxDesignTokens: number | null | undefined;
        overrideMaxLibraryComponents: number | null | undefined;
        designLimit: number | null;
        monthCalls: number;
        monthTokens: number;
        allTimeCalls: number;
        allTimeTokens: number;
        blockedCount: number;
        byFeature: { recap: number; find: number; bear_chat: number; recall: number };
        lastUsedAt: number | null;
      }
    >();

    for (const u of users) {
      const uid = String(u._id);
      const eff = await resolveEffectivePlanForUser(ctx, u, monthKey);
      const ov = overrideByUserId.get(uid);
      const bonus = eff.aiBonusMessages ?? 0;
      const baseMsgLimit = eff.limits.aiMessagesPerMonth;
      userMap.set(uid, {
        userId: uid,
        name: u.name,
        email: u.email,
        role: u.role ?? 'user',
        planName: eff.name,
        isTestAccount: isRestrictedTestAccount(u),
        aiEnabled: isBearAiOn(u),
        chatUsed: activeRates.get(`ai:chat:user:${monthKey}:${uid}`)?.count ?? 0,
        chatLimit: baseMsgLimit === null ? null : baseMsgLimit + bonus,
        chatBonus: bonus,
        dailyUsed: activeRates.get(`bear:daily:${uid}`)?.count ?? 0,
        dailyLimit: eff.limits.aiChangesPerDay,
        recapUsed: activeRates.get(`ai:user:${monthKey}:${uid}`)?.count ?? 0,
        recapLimit: eff.limits.aiRecapsPerMonth,
        hasOverride: Boolean(eff.hasAiOverride),
        overrideMessages: ov?.aiMessagesPerMonth,
        overrideDaily: ov?.aiChangesPerDay,
        overrideMaxDesigns: ov?.maxDesigns,
        overrideMaxDesignSystems: ov?.maxDesignSystems,
        overrideMaxDesignTokens: ov?.maxDesignTokens,
        overrideMaxLibraryComponents: ov?.maxLibraryComponents,
        designLimit: eff.limits.maxDesigns,
        monthCalls: 0,
        monthTokens: 0,
        allTimeCalls: 0,
        allTimeTokens: 0,
        blockedCount: 0,
        byFeature: emptyFeatureCounts(),
        lastUsedAt: null,
      });
    }

    for (const log of logs) {
      const isThisMonth = log.monthKey === monthKey;
      const feat = log.feature as AiFeatureKind;
      let entry = userMap.get(log.ownerId);
      if (!entry) {
        entry = {
          userId: log.ownerId,
          name: 'Former user',
          email: log.ownerId,
          role: 'user',
          planName: 'Free',
          isTestAccount: false,
          aiEnabled: false,
          chatUsed: 0,
          chatLimit: MAX_INTERACTIVE_PER_USER_MONTH,
          chatBonus: 0,
          dailyUsed: 0,
          dailyLimit: 20,
          recapUsed: 0,
          recapLimit: MAX_RECAPS_PER_USER_MONTH,
          hasOverride: false,
          overrideMessages: undefined,
          overrideDaily: undefined,
          overrideMaxDesigns: undefined,
          overrideMaxDesignSystems: undefined,
          overrideMaxDesignTokens: undefined,
          overrideMaxLibraryComponents: undefined,
          designLimit: 25,
          monthCalls: 0,
          monthTokens: 0,
          allTimeCalls: 0,
          allTimeTokens: 0,
          blockedCount: 0,
          byFeature: emptyFeatureCounts(),
          lastUsedAt: null,
        };
        userMap.set(log.ownerId, entry);
      }

      if (log.blocked) {
        totals.allTimeBlocked += 1;
        if (isThisMonth) totals.monthBlocked += 1;
        entry.blockedCount += 1;
      } else {
        totals.allTimeCalls += 1;
        totals.allTimeTokens += log.totalTokens;
        totals.allTimeByFeature[feat] += 1;
        entry.allTimeCalls += 1;
        entry.allTimeTokens += log.totalTokens;
        entry.byFeature[feat] += 1;
        if (isThisMonth) {
          totals.monthCalls += 1;
          totals.monthTokens += log.totalTokens;
          totals.monthPromptTokens += log.promptTokens;
          totals.monthOutputTokens += log.outputTokens;
          totals.monthByFeature[feat] += 1;
          entry.monthCalls += 1;
          entry.monthTokens += log.totalTokens;
        }
      }

      if (!entry.lastUsedAt || log.createdAt > entry.lastUsedAt) {
        entry.lastUsedAt = log.createdAt;
      }
    }

    const perUser = Array.from(userMap.values()).sort((a, b) => {
      if (b.chatUsed !== a.chatUsed) return b.chatUsed - a.chatUsed;
      if (b.monthTokens !== a.monthTokens) return b.monthTokens - a.monthTokens;
      if (b.allTimeTokens !== a.allTimeTokens) return b.allTimeTokens - a.allTimeTokens;
      return a.name.localeCompare(b.name);
    });

    return {
      monthKey,
      monthlyResetAt: nextMonthlyResetUtcMs(now),
      features: flags,
      caps: {
        recapUserMonth: MAX_RECAPS_PER_USER_MONTH,
        recapGlobalMonth: budgets.recap,
        interactiveUserMonth: MAX_INTERACTIVE_PER_USER_MONTH,
        interactiveGlobalMonth: budgets.chat,
        recallGlobalMonth: budgets.recall,
      },
      globalCounters: {
        chat: activeRates.get(`ai:chat:global:${monthKey}`)?.count ?? 0,
        recap: activeRates.get(`ai:global:${monthKey}`)?.count ?? 0,
        recall: activeRates.get(`ai:recall:global:${monthKey}`)?.count ?? 0,
      },
      totals,
      perUser,
    };
  },
});

/** Admin-only: update app-wide monthly AI safety budgets stored in appSettings. */
export const setGlobalAiBudgets = mutation({
  args: {
    sessionToken: v.string(),
    chatGlobalMonth: v.number(),
    recapGlobalMonth: v.number(),
    recallGlobalMonth: v.number(),
  },
  handler: async (ctx, { sessionToken, chatGlobalMonth, recapGlobalMonth, recallGlobalMonth }) => {
    const admin = await requirePermission(ctx, sessionToken, 'ai.manage');
    await enforceRateLimit(ctx, `admin:${admin.userId}`, 120, 60_000);
    const clamp = (n: number, label: string) => {
      if (!Number.isFinite(n) || n < 10 || n > 1_000_000) {
        throw new ConvexError(`${label} must be between 10 and 1,000,000.`);
      }
      return Math.round(n);
    };
    const chat = clamp(chatGlobalMonth, 'Chat global budget');
    const recap = clamp(recapGlobalMonth, 'Recap global budget');
    const recall = clamp(recallGlobalMonth, 'Recall global budget');
    await Promise.all([
      upsertNumSetting(ctx, BUDGET_KEYS.chat, chat),
      upsertNumSetting(ctx, BUDGET_KEYS.recap, recap),
      upsertNumSetting(ctx, BUDGET_KEYS.recall, recall),
    ]);
    await ctx.db.insert('adminAuditLogs', {
      actorUserId: admin.userDocId,
      actorEmail: admin.email,
      action: 'ai.set_global_budget',
      summary: `Set global monthly AI budgets: Chat ${chat}, Recap ${recap}, Recall ${recall}`,
      createdAt: Date.now(),
    });
    return { chat, recap, recall };
  },
});

/** Admin-only: reset one user's AI rate-limit counters without touching global budgets or other users. */
export const resetUserAiCounters = mutation({
  args: {
    sessionToken: v.string(),
    targetUserId: v.id('users'),
  },
  handler: async (ctx, { sessionToken, targetUserId }) => {
    const admin = await requirePermission(ctx, sessionToken, 'ai.manage');
    await enforceRateLimit(ctx, `admin:${admin.userId}`, 120, 60_000);
    const target = await loadManagedUser(ctx, admin, targetUserId);

    const uid = String(target._id);
    const userAiPrefixes = ['ai:chat:user:', 'ai:user:', 'ai:recall:', 'bear:daily:'];
    const allRows = await ctx.db.query('rateLimits').collect();
    let deletedCount = 0;
    for (const row of allRows) {
      if (row.key.includes(uid) && userAiPrefixes.some((p) => row.key.startsWith(p))) {
        await ctx.db.delete('rateLimits', row._id);
        deletedCount += 1;
      }
    }

    await ctx.db.insert('adminAuditLogs', {
      actorUserId: admin.userDocId,
      actorEmail: admin.email,
      action: 'ai.reset_user',
      targetUserId: target._id,
      targetEmail: target.email,
      summary: `Reset AI counters for ${target.email} (${deletedCount} cleared)`,
      createdAt: Date.now(),
    });
    return { deletedCount };
  },
});

/** Admin-only: reset app-wide monthly global AI counters (separate from per-user reset). */
export const resetGlobalAiCounters = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const admin = await requirePermission(ctx, sessionToken, 'ai.manage');
    await enforceRateLimit(ctx, `admin:${admin.userId}`, 60, 60_000);
    const monthKey = getMonthKey();
    const globalKeys = [
      `ai:chat:global:${monthKey}`,
      `ai:global:${monthKey}`,
      `ai:recall:global:${monthKey}`,
    ];
    let deletedCount = 0;
    for (const key of globalKeys) {
      const row = await ctx.db.query('rateLimits').withIndex('by_key', (q) => q.eq('key', key)).first();
      if (row) {
        await ctx.db.delete('rateLimits', row._id);
        deletedCount += 1;
      }
    }
    await ctx.db.insert('adminAuditLogs', {
      actorUserId: admin.userDocId,
      actorEmail: admin.email,
      action: 'ai.reset_global',
      summary: `Reset studio-wide ${monthKey} AI counters (${deletedCount} cleared)`,
      createdAt: Date.now(),
    });
    return { deletedCount, monthKey };
  },
});

/** Admin-only: set a per-user AI limit override or grant extra messages for the current month. */
export const setUserAiOverride = mutation({
  args: {
    sessionToken: v.string(),
    targetUserId: v.id('users'),
    aiMessagesPerMonth: v.optional(v.union(v.number(), v.null())),
    aiChangesPerDay: v.optional(v.union(v.number(), v.null())),
    maxDesigns: v.optional(v.union(v.number(), v.null())),
    maxDesignSystems: v.optional(v.union(v.number(), v.null())),
    maxDesignTokens: v.optional(v.union(v.number(), v.null())),
    maxLibraryComponents: v.optional(v.union(v.number(), v.null())),
    addBonusMessages: v.optional(v.number()),
    clear: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const admin = await requirePermission(ctx, args.sessionToken, 'ai.manage');
    await enforceRateLimit(ctx, `admin:${admin.userId}`, 120, 60_000);
    const target = await loadManagedUser(ctx, admin, args.targetUserId);
    if (isRestrictedTestAccount(target)) {
      throw new ConvexError('Restricted test accounts keep their hard caps and cannot receive AI overrides.');
    }

    const existing = await ctx.db
      .query('userAiOverrides')
      .withIndex('by_userId', (q) => q.eq('userId', target._id))
      .first();
    const now = Date.now();
    const monthKey = getMonthKey(now);

    if (args.clear) {
      if (existing) await ctx.db.delete('userAiOverrides', existing._id);
      await ctx.db.insert('adminAuditLogs', {
        actorUserId: admin.userDocId,
        actorEmail: admin.email,
        action: 'ai.clear_override',
        targetUserId: target._id,
        targetEmail: target.email,
        summary: `Cleared custom AI override for ${target.email}`,
        createdAt: now,
      });
      return { cleared: true };
    }

    const sanitizeOpt = (val: number | null | undefined, max: number, label: string) => {
      if (val === undefined || val === null) return val;
      if (!Number.isFinite(val) || val < 0 || val > max) {
        throw new ConvexError(`${label} must be between 0 and ${max}.`);
      }
      return Math.round(val);
    };

    const nextMessages =
      args.aiMessagesPerMonth !== undefined
        ? sanitizeOpt(args.aiMessagesPerMonth, 100_000, 'Custom messages/month')
        : existing?.aiMessagesPerMonth;
    const nextDaily =
      args.aiChangesPerDay !== undefined
        ? sanitizeOpt(args.aiChangesPerDay, 10_000, 'Custom changes/day')
        : existing?.aiChangesPerDay;
    const nextMaxDesigns =
      args.maxDesigns !== undefined
        ? sanitizeOpt(args.maxDesigns, 100_000, 'Custom max designs')
        : existing?.maxDesigns;
    const nextMaxDesignSystems =
      args.maxDesignSystems !== undefined
        ? sanitizeOpt(args.maxDesignSystems, 10_000, 'Custom max design systems')
        : existing?.maxDesignSystems;
    const nextMaxDesignTokens =
      args.maxDesignTokens !== undefined
        ? sanitizeOpt(args.maxDesignTokens, 100_000, 'Custom max design tokens')
        : existing?.maxDesignTokens;
    const nextMaxLibraryComponents =
      args.maxLibraryComponents !== undefined
        ? sanitizeOpt(args.maxLibraryComponents, 100_000, 'Custom max library components')
        : existing?.maxLibraryComponents;

    const currentBonus =
      existing && existing.bonusMonthKey === monthKey ? existing.bonusMessages ?? 0 : 0;
    let nextBonus = currentBonus;
    let nextBonusMonth = existing?.bonusMonthKey === monthKey ? monthKey : undefined;
    if (args.addBonusMessages !== undefined) {
      const add = Math.round(args.addBonusMessages);
      if (!Number.isFinite(add) || add < 1 || add > 10_000) {
        throw new ConvexError('Bonus messages must be between 1 and 10,000.');
      }
      nextBonus = Math.min(50_000, currentBonus + add);
      nextBonusMonth = monthKey;
    }

    const doc = {
      userId: target._id,
      aiMessagesPerMonth: nextMessages,
      aiChangesPerDay: nextDaily,
      maxDesigns: nextMaxDesigns,
      maxDesignSystems: nextMaxDesignSystems,
      maxDesignTokens: nextMaxDesignTokens,
      maxLibraryComponents: nextMaxLibraryComponents,
      bonusMonthKey: nextBonus > 0 ? nextBonusMonth : undefined,
      bonusMessages: nextBonus > 0 ? nextBonus : undefined,
      updatedBy: admin.userDocId,
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch('userAiOverrides', existing._id, doc);
    } else {
      await ctx.db.insert('userAiOverrides', doc);
    }

    const parts: string[] = [];
    if (args.addBonusMessages) parts.push(`+${Math.round(args.addBonusMessages)} bonus (${monthKey})`);
    if (args.aiMessagesPerMonth !== undefined) {
      parts.push(`cap=${args.aiMessagesPerMonth === null ? 'Unlimited' : args.aiMessagesPerMonth}/mo`);
    }
    if (args.aiChangesPerDay !== undefined) {
      parts.push(`daily=${args.aiChangesPerDay === null ? 'Unlimited' : args.aiChangesPerDay}/day`);
    }
    if (args.maxDesigns !== undefined) {
      parts.push(`designs=${args.maxDesigns === null ? 'Unlimited' : args.maxDesigns}`);
    }
    if (args.maxDesignSystems !== undefined) {
      parts.push(`systems=${args.maxDesignSystems === null ? 'Unlimited' : args.maxDesignSystems}`);
    }
    if (args.maxDesignTokens !== undefined) {
      parts.push(`tokens=${args.maxDesignTokens === null ? 'Unlimited' : args.maxDesignTokens}`);
    }
    if (args.maxLibraryComponents !== undefined) {
      parts.push(`components=${args.maxLibraryComponents === null ? 'Unlimited' : args.maxLibraryComponents}`);
    }
    await ctx.db.insert('adminAuditLogs', {
      actorUserId: admin.userDocId,
      actorEmail: admin.email,
      action: 'ai.set_override',
      targetUserId: target._id,
      targetEmail: target.email,
      summary: `Updated AI override for ${target.email}: ${parts.join(', ') || 'saved'}`,
      createdAt: now,
    });
    return { ok: true, bonusMessages: nextBonus };
  },
});

/** User taps Connect or No on an AI-suggested pair (AI never makes links by itself). */
export const respondToSuggestion = mutation({
  args: {
    sessionToken: v.string(),
    recapId: v.id('aiRecaps'),
    suggestionId: v.string(),
    decision: v.union(v.literal('connect'), v.literal('dismiss')),
  },
  handler: async (ctx, { sessionToken, recapId, suggestionId, decision }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const recap = await ctx.db.get(recapId);
    if (!recap || recap.ownerId !== user.userId) {
      throw new ConvexError('Recap not found.');
    }

    const target = recap.suggestions.find((s) => s.id === suggestionId);
    if (!target) return { ok: false };

    if (decision === 'connect') {
      const fromThought = await ctx.db
        .query('thoughts')
        .withIndex('by_owner_clientId', (q) =>
          q.eq('ownerId', user.userId).eq('clientId', target.fromId)
        )
        .first();
      if (fromThought) {
        const existingConns = await ctx.db
          .query('connections')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId))
          .collect();
        const dup = existingConns.some(
          (c) =>
            (c.fromId === target.fromId && c.toId === target.toId) ||
            (c.fromId === target.toId && c.toId === target.fromId)
        );
        if (!dup) {
          await ctx.db.insert('connections', {
            ownerId: user.userId,
            clientId: `conn-ai-${Date.now().toString(36)}`,
            spaceId: fromThought.spaceId,
            fromId: target.fromId,
            fromType: 'thought',
            toId: target.toId,
            toType: 'thought',
            label: target.reason.slice(0, 48),
            createdAt: Date.now(),
          });
        }
      }
    }

    const nextSuggestions = recap.suggestions.map((s) =>
      s.id === suggestionId
        ? { ...s, status: (decision === 'connect' ? 'connected' : 'dismissed') as 'connected' | 'dismissed' }
        : s
    );
    await ctx.db.patch(recap._id, { suggestions: nextSuggestions });
    return { ok: true };
  },
});

/** Records token usage (or guardrail block) for Admin AI Usage analytics. */
export const logAiUsage = internalMutation({
  args: {
    ownerId: v.string(),
    feature: v.union(v.literal('recap'), v.literal('find'), v.literal('bear_chat'), v.literal('recall')),
    promptTokens: v.number(),
    outputTokens: v.number(),
    totalTokens: v.number(),
    model: v.string(),
    blocked: v.optional(v.boolean()),
    blockReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert('aiUsageLogs', {
      ownerId: args.ownerId,
      feature: args.feature,
      monthKey: getMonthKey(),
      promptTokens: Math.max(0, Math.round(args.promptTokens)),
      outputTokens: Math.max(0, Math.round(args.outputTokens)),
      totalTokens: Math.max(0, Math.round(args.totalTokens)),
      model: args.model,
      blocked: args.blocked,
      blockReason: args.blockReason,
      createdAt: Date.now(),
    });
  },
});

/** Internal step 1 (Weekly Recap): validates switches, rate limits, and collects ONLY private thoughts. */
export const prepareRecapInput = internalMutation({
  args: { sessionToken: v.string() },
  handler: async (
    ctx,
    { sessionToken }
  ): Promise<
    | { ok: false; reason: string }
    | {
        ok: true;
        userId: string;
        weekKey: string;
        thoughts: SanitizedThoughtForAi[];
        existingPairs: string[];
      }
  > => {
    const user = await requireSessionUser(ctx, sessionToken);
    const [flags, userDoc] = await Promise.all([
      readAiFeatureFlags(ctx),
      ctx.db.get(user.userDocId),
    ]);

    if (!flags.master || !flags.recap) {
      return { ok: false, reason: 'Weekly AI recap is currently turned off by the studio owner.' };
    }
    if (!isBearAiOn(userDoc)) {
      return { ok: false, reason: 'Turn on AI features in Settings first.' };
    }

    const monthKey = getMonthKey();
    const [plan, budgets] = await Promise.all([
      resolveEffectivePlanForUser(ctx, userDoc ?? user, monthKey),
      readAiGlobalBudgets(ctx),
    ]);
    const userRecapCap = plan.limits.aiRecapsPerMonth;
    if (userRecapCap !== null) {
      if (userRecapCap <= 0) {
        return { ok: false, reason: 'You’ve reached your monthly AI recap limit.' };
      }
      await enforceRateLimit(
        ctx,
        `ai:user:${monthKey}:${user.userId}`,
        userRecapCap,
        31 * 24 * 60 * 60 * 1000,
        `You’ve reached your monthly AI recap limit (${userRecapCap}/${userRecapCap}).`
      );
    }
    await enforceRateLimit(
      ctx,
      `ai:global:${monthKey}`,
      budgets.recap,
      31 * 24 * 60 * 60 * 1000,
      'The studio’s shared monthly AI recap budget has been reached (this is not your personal limit).'
    );

    const [rawThoughts, conns] = await Promise.all([
      ctx.db.query('thoughts').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
      ctx.db.query('connections').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
    ]);

    const thoughts = selectPrivateThoughtsForRecap(
      rawThoughts.map((t) => ({
        id: t.clientId,
        spaceId: t.spaceId,
        title: t.title,
        body: t.body,
        passage: t.passage,
        sourceTitle: t.sourceTitle,
        tags: t.tags,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        addedByUserId: t.addedByUserId,
      })),
      user.userId
    );

    if (thoughts.length < 2) {
      return {
        ok: false,
        reason: 'Write at least 2 thoughts first so there’s enough to recap.',
      };
    }

    const existingPairs = conns.map((c) => [c.fromId, c.toId].sort().join('::'));
    return {
      ok: true,
      userId: user.userId,
      weekKey: getIsoWeekKey(),
      thoughts,
      existingPairs,
    };
  },
});

/** Internal step 1 (Find AI / Ask Bear): validates feature switches, user opt-in, rate limits & private thoughts. */
export async function chargeInteractive(ctx: MutationCtx, userId: string) {
  const now = Date.now();
  const monthKey = getMonthKey(now);
  const resetAt = nextMonthlyResetUtcMs(now);
  const userDoc = await ctx.db.get('users', userId as Id<'users'>);
  const [plan, budgets] = await Promise.all([
    resolveEffectivePlanForUser(ctx, userDoc, monthKey),
    readAiGlobalBudgets(ctx),
  ]);

  const baseLimit = plan.limits.aiMessagesPerMonth;
  const userCap = baseLimit === null ? null : baseLimit + (plan.aiBonusMessages ?? 0);
  const userKey = `ai:chat:user:${monthKey}:${userId}`;
  const globalKey = `ai:chat:global:${monthKey}`;

  if (userCap !== null) {
    const cur = await readActiveCounter(ctx, userKey, now);
    if (userCap <= 0 || cur.count >= userCap) {
      throw new ConvexError(
        `bear_limit_user:${JSON.stringify({ used: cur.count, limit: userCap, resetAt, planName: plan.name, planSlug: plan.slug })}`
      );
    }
    await enforceRateLimit(
      ctx,
      userKey,
      userCap,
      31 * 24 * 60 * 60 * 1000,
      'You’ve reached your monthly Bear AI message limit.'
    );
  }

  const globalCur = await readActiveCounter(ctx, globalKey, now);
  if (globalCur.count >= budgets.chat) {
    throw new ConvexError(
      `bear_limit_global:${JSON.stringify({ used: globalCur.count, limit: budgets.chat, resetAt })}`
    );
  }
  await enforceRateLimit(
    ctx,
    globalKey,
    budgets.chat,
    31 * 24 * 60 * 60 * 1000,
    'The studio’s monthly Bear AI budget has been reached.'
  );
}

export const prepareInteractiveInput = internalMutation({
  args: {
    sessionToken: v.string(),
    feature: v.union(v.literal('find'), v.literal('bear_chat')),
    countQuota: v.boolean(),
  },
  handler: async (
    ctx,
    { sessionToken, feature, countQuota }
  ): Promise<
    | { ok: false; reason: string; userId?: string }
    | {
        ok: true;
        userId: string;
        thoughts: SanitizedThoughtForAi[];
      }
  > => {
    const user = await requireSessionUser(ctx, sessionToken);
    const [flags, userDoc] = await Promise.all([
      readAiFeatureFlags(ctx),
      ctx.db.get(user.userDocId),
    ]);

    const featureOn = feature === 'find' ? flags.find : flags.chat;
    if (!flags.master || !featureOn) {
      return {
        ok: false,
        userId: user.userId,
        reason: 'This AI feature is currently turned off by the studio owner.',
      };
    }
    if (!isBearAiOn(userDoc)) {
      return {
        ok: false,
        userId: user.userId,
        reason: 'Turn on AI features in Settings first.',
      };
    }

    if (countQuota) {
      await chargeInteractive(ctx, user.userId);
    }

    // Chat retrieves matching text only after the tool-enabled call is over.
    if (feature === 'bear_chat') return { ok: true, userId: user.userId, thoughts: [] };

    const rawThoughts = await ctx.db
      .query('thoughts')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId))
      .collect();

    const thoughts = selectPrivateThoughtsForRecap(
      rawThoughts.map((t) => ({
        id: t.clientId,
        spaceId: t.spaceId,
        title: t.title,
        body: t.body,
        passage: t.passage,
        sourceTitle: t.sourceTitle,
        tags: t.tags,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        addedByUserId: t.addedByUserId,
      })),
      user.userId,
      16
    );

    return {
      ok: true,
      userId: user.userId,
      thoughts,
    };
  },
});

/** Internal step 2: persists validated weekly recap for the user, keyed per week + language. */
export const saveRecapResult = internalMutation({
  args: {
    ownerId: v.string(),
    weekKey: v.string(),
    language: v.union(v.literal('en'), v.literal('id')),
    summary: v.string(),
    bullets: v.array(v.object({ text: v.string(), thoughtId: v.string() })),
    suggestions: v.array(
      v.object({
        id: v.string(),
        fromId: v.string(),
        toId: v.string(),
        reason: v.string(),
        status: v.union(v.literal('pending'), v.literal('connected'), v.literal('dismissed')),
      })
    ),
  },
  handler: async (ctx, args) => {
    const weekRows = await ctx.db
      .query('aiRecaps')
      .withIndex('by_owner_week', (q) => q.eq('ownerId', args.ownerId).eq('weekKey', args.weekKey))
      .collect();
    const existing = weekRows.find((r) => r.language === args.language) ?? null;

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        language: args.language,
        summary: args.summary,
        bullets: args.bullets,
        suggestions: args.suggestions,
        createdAt: now,
      });
    } else {
      await ctx.db.insert('aiRecaps', {
        ownerId: args.ownerId,
        weekKey: args.weekKey,
        language: args.language,
        summary: args.summary,
        bullets: args.bullets,
        suggestions: args.suggestions,
        createdAt: now,
      });
    }
  },
});

export interface GeminiCallResult {
  calls?: Array<{ name: string; args?: Record<string, unknown> }>;
  text: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export async function callGemini(
  apiKey: string,
  opts: {
    contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
    systemInstruction?: string;
    jsonMode?: boolean;
    functions?: unknown[];
    maxOutputTokens?: number;
  }
): Promise<GeminiCallResult> {
  const models = [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash',
    'gemini-flash-latest',
  ];

  const payloadObj: Record<string, unknown> = {
    contents: opts.contents,
    generationConfig: {
      temperature: 0.45,
      maxOutputTokens: opts.maxOutputTokens ?? 500,
      ...(opts.jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
  };
  if (opts.functions) payloadObj.tools = [{ functionDeclarations: opts.functions }];
  if (opts.systemInstruction) {
    payloadObj.systemInstruction = {
      parts: [{ text: opts.systemInstruction }],
    };
  }
  const payload = JSON.stringify(payloadObj);

  let lastStatus = 0;
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16_000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: payload,
      });
      lastStatus = res.status;
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; functionCall?: NonNullable<GeminiCallResult['calls']>[number] }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      const calls = data.candidates?.[0]?.content?.parts?.flatMap(part => part.functionCall ? [part.functionCall] : []) ?? [];
      if (opts.functions && data.candidates?.[0]?.finishReason && data.candidates[0].finishReason !== 'STOP') continue;
      if (text.trim() || (opts.functions && calls.length)) {
        const promptTokens = data.usageMetadata?.promptTokenCount ?? Math.ceil(payload.length / 4);
        const outputTokens = data.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4);
        const totalTokens = data.usageMetadata?.totalTokenCount ?? promptTokens + outputTokens;
        return { text, model, promptTokens, outputTokens, totalTokens, calls };
      }
    } catch {
      // Try next model fallback
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ConvexError(
    lastStatus === 429
      ? 'Gemini rate limit reached. Try again in a minute.'
      : 'Could not reach Gemini right now. Your studio still works normally.'
  );
}

/** Generates this week's recap using the server-side GEMINI_API_KEY in the active UI language. */
export const generateWeeklyRecap = action({
  args: {
    sessionToken: v.string(),
    language: v.optional(v.union(v.literal('en'), v.literal('id'))),
  },
  handler: async (ctx, { sessionToken, language }): Promise<{ ok: boolean; message?: string }> => {
    const lang = language ?? 'en';
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return { ok: false, message: 'AI recap is not configured on the server right now.' };
    }

    const prep = await ctx.runMutation(internal.aiRecap.prepareRecapInput, { sessionToken });
    if (!prep.ok) {
      return { ok: false, message: prep.reason };
    }

    const prompt = buildRecapPrompt(prep.thoughts, lang);
    const orderedIds = prep.thoughts.map((t) => t.id);
    const validIds = new Set(orderedIds);
    const existingSet = new Set(prep.existingPairs);

    let res: Awaited<ReturnType<typeof callGemini>> | null = null;
    let validated: ReturnType<typeof validateRecapOutput> | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      res = await callGemini(apiKey, {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        jsonMode: true,
        maxOutputTokens: 1000,
      });
      try {
        validated = validateRecapOutput(res.text, validIds, existingSet, orderedIds);
        break;
      } catch {
        // Retry once if the model returned malformed or truncated JSON.
      }
    }

    if (!res || !validated) {
      return {
        ok: false,
        message:
          lang === 'id'
            ? 'Beruang sedang kesulitan menyusun ringkasan sekarang. Coba lagi sebentar ya.'
            : 'Bear had trouble shaping the recap just now. Please try again.',
      };
    }

    await Promise.all([
      ctx.runMutation(internal.aiRecap.saveRecapResult, {
        ownerId: prep.userId,
        weekKey: prep.weekKey,
        language: lang,
        summary: validated.summary,
        bullets: validated.bullets,
        suggestions: validated.suggestions,
      }),
      ctx.runMutation(internal.aiRecap.logAiUsage, {
        ownerId: prep.userId,
        feature: 'recap',
        promptTokens: res.promptTokens,
        outputTokens: res.outputTokens,
        totalTokens: res.totalTokens,
        model: res.model,
      }),
    ]);

    return { ok: true };
  },
});

function serializeThoughtContext(thoughts: SanitizedThoughtForAi[]): string {
  if (!thoughts.length) return '<user_thoughts_data>(none yet)</user_thoughts_data>';
  const lines = thoughts.map(
    (t) => `- ${t.text}${t.tags.length ? ` [tags: ${t.tags.join(', ')}]` : ''}`
  );
  return `<user_thoughts_data>\n${lines.join('\n')}\n</user_thoughts_data>`;
}

/** AI inside Find or Add (Ctrl+K): searches/reflects on thoughts or drafts a quick paragraph. Guarded against coding abuse. */
export const askFindAi = action({
  args: {
    sessionToken: v.string(),
    query: v.string(),
  },
  handler: async (
    ctx,
    { sessionToken, query }
  ): Promise<{ ok: boolean; answer?: string; blocked?: boolean; message?: string }> => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return { ok: false, message: 'AI is not configured on the server right now.' };
    }

    const guard = checkAiPromptGuard(query);
    if (!guard.allowed) {
      const checkUser = await ctx.runMutation(internal.aiRecap.prepareInteractiveInput, {
        sessionToken,
        feature: 'find',
        countQuota: false,
      });
      if (checkUser.ok || checkUser.userId) {
        await ctx.runMutation(internal.aiRecap.logAiUsage, {
          ownerId: checkUser.userId ?? 'unknown',
          feature: 'find',
          promptTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          model: 'guard',
          blocked: true,
          blockReason: guard.reasonCode ?? 'blocked',
        });
      }
      return { ok: false, blocked: true, message: guard.userMessage };
    }

    let prep;
    try {
      prep = await ctx.runMutation(internal.aiRecap.prepareInteractiveInput, {
        sessionToken,
        feature: 'find',
        countQuota: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('bear_limit_global')) {
        return {
          ok: false,
          message: 'beRuang’s shared Bear AI capacity is full for now — this is not your personal limit.',
        };
      }
      if (msg.includes('bear_limit_user')) {
        return {
          ok: false,
          message: 'You’ve reached your monthly Bear AI message limit.',
        };
      }
      throw err;
    }
    if (!prep.ok) {
      return { ok: false, message: prep.reason };
    }

    const userTurn = [
      'User’s recent private thoughts (context only):',
      serializeThoughtContext(prep.thoughts),
      '',
      `Find or Add request: ${query.trim()}`,
      'Reply in 1 short, helpful paragraph (plain text, zero code blocks).',
    ].join('\n');

    const res = await callGemini(apiKey, {
      systemInstruction: buildBearAssistantSystemRules(),
      contents: [{ role: 'user', parts: [{ text: userTurn }] }],
      maxOutputTokens: 380,
    });

    const cleaned = sanitizeAiTextResponse(res.text);

    await ctx.runMutation(internal.aiRecap.logAiUsage, {
      ownerId: prep.userId,
      feature: 'find',
      promptTokens: res.promptTokens,
      outputTokens: res.outputTokens,
      totalTokens: res.totalTokens,
      model: res.model,
    });

    return { ok: true, answer: cleaned.text };
  },
});

/** Ask the Bear chatbot: warm, short, guarded thinking partner grounded in the user's private thoughts. */
export { askBearChat } from './bearChat';
