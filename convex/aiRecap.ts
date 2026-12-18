import { action, internalMutation, mutation, query } from './_generated/server';
import { internal } from './_generated/api';
import { ConvexError, v } from 'convex/values';
import { requireAdminUser, requireSessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';
import {
  buildRecapPrompt,
  getIsoWeekKey,
  getMonthKey,
  selectPrivateThoughtsForRecap,
  validateRecapOutput,
  type SanitizedThoughtForAi,
} from './aiRecapHelpers';

const GLOBAL_AI_SETTING_KEY = 'ai_recap_global_enabled';
const MAX_RECAPS_PER_USER_MONTH = 8;
const MAX_RECAPS_GLOBAL_MONTH = 100;

/** Returns the current user's AI recap toggle, global kill-switch state, and latest weekly recap. */
export const getAiRecapState = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    if (!sessionToken) {
      return { globalEnabled: false, userEnabled: false, latestRecap: null };
    }
    let user;
    try {
      user = await requireSessionUser(ctx, sessionToken);
    } catch {
      return { globalEnabled: false, userEnabled: false, latestRecap: null };
    }

    const [globalRow, userDoc, recaps] = await Promise.all([
      ctx.db
        .query('appSettings')
        .withIndex('by_key', (q) => q.eq('key', GLOBAL_AI_SETTING_KEY))
        .first(),
      ctx.db.get(user.userDocId),
      ctx.db
        .query('aiRecaps')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId))
        .collect(),
    ]);

    const globalEnabled = globalRow ? globalRow.boolValue : true;
    const userEnabled = Boolean(userDoc?.aiRecapEnabled);
    const latestRecap = recaps.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;

    return {
      globalEnabled,
      userEnabled,
      latestRecap: latestRecap
        ? {
            id: String(latestRecap._id),
            weekKey: latestRecap.weekKey,
            summary: latestRecap.summary,
            bullets: latestRecap.bullets,
            suggestions: latestRecap.suggestions,
            createdAt: latestRecap.createdAt,
          }
        : null,
    };
  },
});

/** Per-user on/off switch for weekly AI recaps (off by default). */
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

/** Admin-only global kill-switch to turn AI recaps on or off across the entire app. */
export const setGlobalAiRecapEnabled = mutation({
  args: {
    sessionToken: v.string(),
    enabled: v.boolean(),
  },
  handler: async (ctx, { sessionToken, enabled }) => {
    await requireAdminUser(ctx, sessionToken);
    const existing = await ctx.db
      .query('appSettings')
      .withIndex('by_key', (q) => q.eq('key', GLOBAL_AI_SETTING_KEY))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { boolValue: enabled, updatedAt: now });
    } else {
      await ctx.db.insert('appSettings', {
        key: GLOBAL_AI_SETTING_KEY,
        boolValue: enabled,
        updatedAt: now,
      });
    }
    return { enabled };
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
      // Find the space of fromId (must belong to current user)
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

/** Internal step 1: validates switches, rate limits, and collects ONLY this user's private text thoughts. */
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
    const [globalRow, userDoc] = await Promise.all([
      ctx.db
        .query('appSettings')
        .withIndex('by_key', (q) => q.eq('key', GLOBAL_AI_SETTING_KEY))
        .first(),
      ctx.db.get(user.userDocId),
    ]);

    if (globalRow && !globalRow.boolValue) {
      return { ok: false, reason: 'AI recap is currently turned off by the studio owner.' };
    }
    if (!userDoc?.aiRecapEnabled) {
      return { ok: false, reason: 'Turn on Weekly AI Recap in Settings first.' };
    }

    const monthKey = getMonthKey();
    await enforceRateLimit(
      ctx,
      `ai:user:${monthKey}:${user.userId}`,
      MAX_RECAPS_PER_USER_MONTH,
      31 * 24 * 60 * 60 * 1000,
      'You’ve reached your monthly AI recap limit.'
    );
    await enforceRateLimit(
      ctx,
      `ai:global:${monthKey}`,
      MAX_RECAPS_GLOBAL_MONTH,
      31 * 24 * 60 * 60 * 1000,
      'The studio’s monthly AI recap budget has been reached.'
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

/** Internal step 2: persists validated weekly recap for the user. */
export const saveRecapResult = internalMutation({
  args: {
    ownerId: v.string(),
    weekKey: v.string(),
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
    const existing = await ctx.db
      .query('aiRecaps')
      .withIndex('by_owner_week', (q) => q.eq('ownerId', args.ownerId).eq('weekKey', args.weekKey))
      .first();

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        summary: args.summary,
        bullets: args.bullets,
        suggestions: args.suggestions,
        createdAt: now,
      });
    } else {
      await ctx.db.insert('aiRecaps', {
        ownerId: args.ownerId,
        weekKey: args.weekKey,
        summary: args.summary,
        bullets: args.bullets,
        suggestions: args.suggestions,
        createdAt: now,
      });
    }
  },
});

async function callGemini(apiKey: string, prompt: string): Promise<string> {
  const endpoints = [
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent',
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent',
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent',
  ];

  const payload = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1000,
      responseMimeType: 'application/json',
    },
  });

  let lastStatus = 0;
  for (const url of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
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
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      if (text.trim()) return text;
    } catch {
      // Try next endpoint fallback
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ConvexError(
    lastStatus === 429
      ? 'Gemini rate limit reached. Try again in a minute.'
      : 'Could not reach Gemini right now. Your Home still works normally.'
  );
}

/** Generates this week's recap using the server-side GEMINI_API_KEY. */
export const generateWeeklyRecap = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }): Promise<{ ok: boolean; message?: string }> => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return { ok: false, message: 'AI recap is not configured on the server right now.' };
    }

    const prep = await ctx.runMutation(internal.aiRecap.prepareRecapInput, { sessionToken });
    if (!prep.ok) {
      return { ok: false, message: prep.reason };
    }

    const prompt = buildRecapPrompt(prep.thoughts);
    const rawText = await callGemini(apiKey, prompt);
    const validIds = new Set(prep.thoughts.map((t) => t.id));
    const validated = validateRecapOutput(rawText, validIds, new Set(prep.existingPairs));

    await ctx.runMutation(internal.aiRecap.saveRecapResult, {
      ownerId: prep.userId,
      weekKey: prep.weekKey,
      summary: validated.summary,
      bullets: validated.bullets,
      suggestions: validated.suggestions,
    });

    return { ok: true };
  },
});
