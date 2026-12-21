import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ConvexError, v } from 'convex/values';
import { requireSessionUser, type SessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';
import { callGemini, readAiFeatureFlags, readAiGlobalBudgets } from './aiRecap';
import { getMonthKey, isBearAiOn } from './aiRecapHelpers';
import { resolveEffectivePlanForUser } from './plansHelper';
import { checkAiPromptGuard, looksLikeCode } from './aiGuard';
import { matchesTopic } from './bearMatching';
import {
  RECALL_DAILY_CAP,
  RECALL_MAX_ACTIVE_CARDS,
  RECALL_MAX_ANSWER_CHARS,
  RECALL_MAX_QUESTION_CHARS,
  addDaysToDayKey,
  buildRecallPrompt,
  canvasRecallText,
  hashRecallText,
  isPlausibleLocalDay,
  newCardSchedule,
  scheduleNext,
  selectRecallCandidates,
  thoughtRecallText,
  validateRecallOutput,
  type RecallSourceType,
  type ValidatedRecallCard,
} from './recallHelpers';

/** Generation runs at most twice per user per day, and has its own small monthly AI budget. */
const MAX_GENERATIONS_PER_USER_DAY = 2;
const MAX_GENERATIONS_PER_USER_MONTH = 30;
const MAX_GENERATIONS_GLOBAL_MONTH = 300;
const MONTH_MS = 31 * 24 * 60 * 60 * 1000;

const vLang = v.union(v.literal('en'), v.literal('id'));
const vGrade = v.union(v.literal('forgot'), v.literal('hard'), v.literal('good'));
const vSourceType = v.union(v.literal('thought'), v.literal('canvas_item'));

type Ctx = QueryCtx | MutationCtx;

/** Uses the client's local day when plausible, otherwise the server's UTC day. */
function resolveToday(today: string | undefined): string {
  const now = Date.now();
  if (today && isPlausibleLocalDay(today, now)) return today;
  return new Date(now).toISOString().slice(0, 10);
}

async function readRecallAccess(ctx: Ctx, user: SessionUser) {
  const [flags, userDoc] = await Promise.all([readAiFeatureFlags(ctx), ctx.db.get(user.userDocId)]);
  const enabled = userDoc?.recallEnabled !== false;
  const bearAiOn = isBearAiOn(userDoc);
  const studioOn = flags.master && flags.recall;
  return { enabled, bearAiOn, studioOn, canGenerate: enabled && bearAiOn && studioOn };
}

/** Returns the card only when it belongs to the caller. Never reveals whether someone else's card exists. */
async function requireOwnCard(ctx: Ctx, userId: string, cardId: Id<'recallCards'>): Promise<Doc<'recallCards'>> {
  const card = await ctx.db.get(cardId);
  if (!card || card.ownerId !== userId) throw new ConvexError('Question not found.');
  return card;
}

/**
 * The card's source note must still be the caller's own and unchanged since the question was made.
 * Returns a short label for the "from your note" link, or null if the card should not be shown.
 */
async function checkCardSource(
  ctx: Ctx,
  userId: string,
  card: Doc<'recallCards'>
): Promise<{ label: string; text: string; tags: string[] } | null> {
  if (card.sourceType === 'thought') {
    const t = await ctx.db
      .query('thoughts')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', card.sourceId))
      .first();
    if (!t) return null;
    if (t.addedByUserId && t.addedByUserId !== userId) return null;
    const text = thoughtRecallText({ id: t.clientId, ...t, title: t.title ?? undefined });
    if (!text || hashRecallText(text) !== card.sourceHash) return null;
    const label = (t.title?.trim() || t.body.trim().split(/\r?\n/)[0] || t.sourceTitle || t.sourceAuthor || '').replace(/\[\[([^\]]+)\]\]/g, '$1');
    return { label: label.slice(0, 80), text, tags: t.tags ?? [] };
  }
  const c = await ctx.db
    .query('canvasItems')
    .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', card.sourceId))
    .first();
  if (!c) return null;
  const text = canvasRecallText({ id: c.clientId, spaceId: c.spaceId, kind: c.kind, title: c.title, content: c.content, metaJson: c.metaJson, updatedAt: c.updatedAt });
  if (!text || hashRecallText(text) !== card.sourceHash) return null;
  return { label: (c.title.trim() || c.content.trim().split(/\r?\n/)[0] || '').slice(0, 80), text, tags: c.tags ?? [] };
}

async function countReviewsToday(ctx: Ctx, userId: string, today: string) {
  const rows = await ctx.db
    .query('recallReviews')
    .withIndex('by_owner_day', (q) => q.eq('ownerId', userId).eq('dayKey', today))
    .take(200);
  return rows;
}

async function dueCards(ctx: Ctx, userId: string, today: string, max: number) {
  return ctx.db
    .query('recallCards')
    .withIndex('by_owner_status_due', (q) => q.eq('ownerId', userId).eq('status', 'active').lte('dueDay', today))
    .take(max);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/** Home card + Settings state. Never throws for signed-out callers. */
export const getRecallState = query({
  args: { sessionToken: v.optional(v.string()), today: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, today }) => {
    const empty = {
      enabled: false,
      bearAiOn: false,
      studioOn: false,
      canGenerate: false,
      hasCards: false,
      dueCount: 0,
      reviewedToday: 0,
      dailyCap: RECALL_DAILY_CAP,
      nextDueDay: null as string | null,
    };
    if (!sessionToken) return empty;
    let user: SessionUser;
    try {
      user = await requireSessionUser(ctx, sessionToken);
    } catch {
      return empty;
    }
    const day = resolveToday(today);
    const [access, plan, anyActive, reviews, due, nextUp] = await Promise.all([
      readRecallAccess(ctx, user),
      resolveEffectivePlanForUser(ctx, user),
      ctx.db
        .query('recallCards')
        .withIndex('by_owner_status_due', (q) => q.eq('ownerId', user.userId).eq('status', 'active'))
        .first(),
      countReviewsToday(ctx, user.userId, day),
      dueCards(ctx, user.userId, day, 50),
      ctx.db
        .query('recallCards')
        .withIndex('by_owner_status_due', (q) => q.eq('ownerId', user.userId).eq('status', 'active').gt('dueDay', day))
        .first(),
    ]);
    const dailyCap = plan.limits.recallReviewsPerDay ?? 100;
    const remaining = Math.max(0, dailyCap - reviews.length);
    let dueCount = 0;
    for (const card of due) {
      if (dueCount >= remaining) break;
      if (await checkCardSource(ctx, user.userId, card)) dueCount += 1;
    }
    return {
      ...access,
      hasCards: Boolean(anyActive),
      dueCount,
      reviewedToday: reviews.length,
      dailyCap,
      nextDueDay: nextUp?.dueDay ?? null,
    };
  },
});

/** Today's questions (at most what's left of the daily cap), oldest due first. */
export const getRecallSession = query({
  args: {
    sessionToken: v.string(), today: v.optional(v.string()),
    spaceId: v.optional(v.string()), topic: v.optional(v.string()), sourceId: v.optional(v.string()),
  },
  handler: async (ctx, { sessionToken, today, spaceId, topic, sourceId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const day = resolveToday(today);
    const [access, plan] = await Promise.all([
      readRecallAccess(ctx, user),
      resolveEffectivePlanForUser(ctx, user),
    ]);
    const dailyCap = plan.limits.recallReviewsPerDay ?? 100;
    if (!access.enabled) return { cards: [], reviewedToday: 0, dailyCap };
    const reviews = await countReviewsToday(ctx, user.userId, day);
    const remaining = Math.max(0, dailyCap - reviews.length);
    const due = await dueCards(ctx, user.userId, day, spaceId || topic || sourceId ? RECALL_MAX_ACTIVE_CARDS : Math.max(30, dailyCap));

    const spaceNames = new Map<string, string>();
    const cards = [];
    for (const card of due) {
      if (cards.length >= remaining) break;
      if ((spaceId && spaceId !== card.spaceId) || (sourceId && sourceId !== card.sourceId)) continue;
      const src = await checkCardSource(ctx, user.userId, card);
      if (!src) continue;
      if (topic && !matchesTopic([src.label, card.question, card.answer, src.text], src.tags, topic)) continue;
      if (!spaceNames.has(card.spaceId)) {
        const space = await ctx.db
          .query('spaces')
          .withIndex('by_owner_clientId', (q) => q.eq('ownerId', user.userId).eq('clientId', card.spaceId))
          .first();
        spaceNames.set(card.spaceId, space?.name ?? '');
      }
      cards.push({
        id: card._id,
        question: card.question,
        answer: card.answer,
        language: card.language,
        spaceId: card.spaceId,
        spaceName: spaceNames.get(card.spaceId) ?? '',
        sourceType: card.sourceType,
        sourceId: card.sourceId,
        sourceLabel: src.label,
        repetitions: card.repetitions,
      });
    }
    return { cards, reviewedToday: reviews.length, dailyCap };
  },
});

// ---------------------------------------------------------------------------
// Mutations (all scoped to the caller's own cards)
// ---------------------------------------------------------------------------

async function enforceRecallWriteLimit(ctx: MutationCtx, userId: string) {
  await enforceRateLimit(ctx, `recall:write:${userId}`, 60, 60_000, 'Too many changes at once.');
}

export const gradeRecallCard = mutation({
  args: {
    sessionToken: v.string(),
    cardId: v.id('recallCards'),
    grade: vGrade,
    today: v.optional(v.string()),
  },
  handler: async (ctx, { sessionToken, cardId, grade, today }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRecallWriteLimit(ctx, user.userId);
    const card = await requireOwnCard(ctx, user.userId, cardId);
    if (card.status !== 'active') throw new ConvexError('Question not found.');
    const day = resolveToday(today);

    const plan = await resolveEffectivePlanForUser(ctx, user);
    const dailyCap = plan.limits.recallReviewsPerDay;
    const reviews = await countReviewsToday(ctx, user.userId, day);
    // A retried request (e.g. live sync dropped and the save went again over HTTPS) must not double-grade.
    const already = reviews.find((r) => r.cardId === cardId);
    if (already) return { ok: true as const, duplicate: true, dueDay: card.dueDay };
    if (card.dueDay > day) return { ok: false as const, reason: 'not_due' as const };
    if (dailyCap !== null && reviews.length >= dailyCap) return { ok: false as const, reason: 'daily_cap' as const };

    const next = scheduleNext(card, grade, day);
    const now = Date.now();
    await ctx.db.patch(card._id, {
      ...next,
      lastGrade: grade,
      lastReviewedAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('recallReviews', {
      ownerId: user.userId,
      cardId,
      dayKey: day,
      grade,
      reviewedAt: now,
    });
    return { ok: true as const, duplicate: false, dueDay: next.dueDay };
  },
});

/** "Not now": moves the card to tomorrow without touching its schedule or the daily cap. */
export const skipRecallCard = mutation({
  args: { sessionToken: v.string(), cardId: v.id('recallCards'), today: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, cardId, today }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRecallWriteLimit(ctx, user.userId);
    const card = await requireOwnCard(ctx, user.userId, cardId);
    if (card.status !== 'active') return { ok: false };
    const dueDay = addDaysToDayKey(resolveToday(today), 1);
    await ctx.db.patch(card._id, { dueDay, updatedAt: Date.now() });
    return { ok: true, dueDay };
  },
});

export const editRecallCard = mutation({
  args: { sessionToken: v.string(), cardId: v.id('recallCards'), question: v.string(), answer: v.string() },
  handler: async (ctx, { sessionToken, cardId, question, answer }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRecallWriteLimit(ctx, user.userId);
    const card = await requireOwnCard(ctx, user.userId, cardId);
    if (card.status !== 'active') throw new ConvexError('Question not found.');
    const q = question.replace(/\s+/g, ' ').trim();
    const a = answer.replace(/\s+/g, ' ').trim();
    if (q.length < 3 || a.length < 1) throw new ConvexError('Write a question and an answer.');
    if (q.length > RECALL_MAX_QUESTION_CHARS + 80 || a.length > RECALL_MAX_ANSWER_CHARS + 120) {
      throw new ConvexError('Keep the question and answer short.');
    }
    await ctx.db.patch(card._id, { question: q, answer: a, updatedAt: Date.now() });
    return { ok: true };
  },
});

/** "Don't ask this again": kept as a tombstone so the same question isn't made again for this note. */
export const deleteRecallCard = mutation({
  args: { sessionToken: v.string(), cardId: v.id('recallCards') },
  handler: async (ctx, { sessionToken, cardId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRecallWriteLimit(ctx, user.userId);
    const card = await requireOwnCard(ctx, user.userId, cardId);
    await ctx.db.patch(card._id, { status: 'deleted', updatedAt: Date.now() });
    return { ok: true };
  },
});

export const setRecallEnabled = mutation({
  args: { sessionToken: v.string(), enabled: v.boolean() },
  handler: async (ctx, { sessionToken, enabled }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await ctx.db.patch(user.userDocId, { recallEnabled: enabled });
    return { enabled };
  },
});

// ---------------------------------------------------------------------------
// Generation (lazy, small daily batch)
// ---------------------------------------------------------------------------

export const prepareRecallGeneration = internalMutation({
  args: {
    sessionToken: v.string(),
    today: v.string(),
    requested: v.optional(v.object({ id: v.string(), type: vSourceType })),
    requestedItems: v.optional(v.array(v.object({ id: v.string(), type: vSourceType }))),
  },
  handler: async (
    ctx,
    { sessionToken, today, requested, requestedItems }
  ): Promise<
    | { ok: false; reason: string }
    | {
        ok: true;
        userId: string;
        items: Array<{ sourceType: RecallSourceType; sourceId: string; spaceId: string; text: string; hash: string }>;
      }
  > => {
    const user = await requireSessionUser(ctx, sessionToken);
    const access = await readRecallAccess(ctx, user);
    if (!access.canGenerate) return { ok: false, reason: 'off' };

    const [thoughts, canvasItems, cards, sharedRows] = await Promise.all([
      ctx.db.query('thoughts').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
      ctx.db.query('canvasItems').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
      ctx.db.query('recallCards').withIndex('by_owner_status_due', (q) => q.eq('ownerId', user.userId)).collect(),
      ctx.db.query('spaceMembers').withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', user.userId)).collect(),
    ]);

    const activeCount = cards.filter((c) => c.status === 'active').length;
    if (activeCount >= RECALL_MAX_ACTIVE_CARDS) return { ok: false, reason: 'full' };

    const explicitList = requestedItems?.length ? requestedItems : requested ? [requested] : null;
    const explicitSet = explicitList ? new Set(explicitList.map((r) => `${r.type}:${r.id}`)) : null;

    const items = selectRecallCandidates(
      {
        thoughts: thoughts.filter(t => !explicitSet || explicitSet.has(`thought:${t.clientId}`)).map((t) => ({
          id: t.clientId,
          spaceId: t.spaceId,
          title: t.title,
          body: t.body,
          passage: t.passage,
          sourceTitle: t.sourceTitle,
          sourceAuthor: t.sourceAuthor,
          addedByUserId: t.addedByUserId,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        })),
        canvasItems: canvasItems.filter(c => !explicitSet || explicitSet.has(`canvas_item:${c.clientId}`)).map((c) => ({
          id: c.clientId,
          spaceId: c.spaceId,
          kind: c.kind,
          title: c.title,
          content: c.content,
          metaJson: c.metaJson,
          updatedAt: c.updatedAt,
        })),
        existingCards: cards.map((c) => ({
          sourceType: c.sourceType,
          sourceId: c.sourceId,
          sourceHash: c.sourceHash,
          status: c.status,
        })),
        sharedSpaceIds: new Set(sharedRows.map((m) => m.spaceClientId)),
      },
      user.userId,
      { now: Date.now(), looksLikeCode, explicit: !!explicitSet }
    );
    // Nothing new to ask about: spend no AI budget at all.
    if (!items.length) return { ok: false, reason: 'nothing' };

    try {
      const [plan, budgets] = await Promise.all([
        resolveEffectivePlanForUser(ctx, user),
        readAiGlobalBudgets(ctx),
      ]);
      const dayCap = plan.limits.recallGenPerDay;
      const monthCap = plan.limits.recallGenPerMonth;
      if (dayCap !== null) {
        if (dayCap <= 0) return { ok: false, reason: 'limit' };
        await enforceRateLimit(ctx, `ai:recall:day:${today}:${user.userId}`, dayCap, 26 * 60 * 60 * 1000);
      }
      const monthKey = getMonthKey();
      if (monthCap !== null) {
        if (monthCap <= 0) return { ok: false, reason: 'limit' };
        await enforceRateLimit(ctx, `ai:recall:user:${monthKey}:${user.userId}`, monthCap, MONTH_MS);
      }
      await enforceRateLimit(ctx, `ai:recall:global:${monthKey}`, budgets.recall, MONTH_MS);
    } catch {
      return { ok: false, reason: 'limit' };
    }

    return {
      ok: true,
      userId: user.userId,
      items: items.map(({ sourceType, sourceId, spaceId, text, hash }) => ({ sourceType, sourceId, spaceId, text, hash })),
    };
  },
});

export const saveRecallCards = internalMutation({
  args: {
    ownerId: v.string(),
    today: v.string(),
    preserveStale: v.optional(v.boolean()),
    sources: v.array(
      v.object({ sourceType: vSourceType, sourceId: v.string(), spaceId: v.string(), hash: v.string() })
    ),
    cards: v.array(
      v.object({ sourceIndex: v.number(), question: v.string(), answer: v.string(), language: vLang })
    ),
  },
  handler: async (ctx, { ownerId, today, sources, cards, preserveStale }) => {
    const now = Date.now();
    let created = 0;
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      // The note may have been edited or deleted while the AI was thinking: re-check before saving.
      const stillSame = await sourceHashNow(ctx, ownerId, src.sourceType, src.sourceId);
      if (stillSame !== src.hash) continue;

      const existing = await ctx.db
        .query('recallCards')
        .withIndex('by_owner_source', (q) => q.eq('ownerId', ownerId).eq('sourceType', src.sourceType).eq('sourceId', src.sourceId))
        .collect();
      for (const old of existing) {
        if (old.status === 'stale' && !preserveStale) await deleteCardAndReviews(ctx, old._id);
      }

      const mine = cards.filter((c) => c.sourceIndex === i);
      if (!mine.length) {
        // Nothing worth asking in this text: leave a hidden marker so we don't spend AI on it again until it's edited.
        await ctx.db.insert('recallCards', {
          ownerId,
          spaceId: src.spaceId,
          sourceType: src.sourceType,
          sourceId: src.sourceId,
          sourceHash: src.hash,
          question: '',
          answer: '',
          language: 'en',
          status: 'deleted',
          ...newCardSchedule(today),
          createdAt: now,
          updatedAt: now,
        });
        continue;
      }
      for (const c of mine) {
        await ctx.db.insert('recallCards', {
          ownerId,
          spaceId: src.spaceId,
          sourceType: src.sourceType,
          sourceId: src.sourceId,
          sourceHash: src.hash,
          question: c.question,
          answer: c.answer,
          language: c.language,
          status: 'active',
          ...newCardSchedule(today),
          createdAt: now,
          updatedAt: now,
        });
        created += 1;
      }
    }
    return { created };
  },
});

/** Makes a few questions from notes that don't have any yet. Fails quietly: Home never shows a broken card. */
export const generateRecallCards = action({
  args: { sessionToken: v.string(), language: v.optional(vLang), today: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, language, today }): Promise<{ ok: boolean; created: number; reason?: string }> => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) return { ok: false, created: 0, reason: 'not_configured' };
    const lang = language ?? 'en';
    const day = resolveToday(today);

    const prep = await ctx.runMutation(internal.recall.prepareRecallGeneration, { sessionToken, today: day });
    if (!prep.ok) return { ok: false, created: 0, reason: prep.reason };

    const prompt = buildRecallPrompt(prep.items, lang);
    const isUnsafeText = (text: string) => {
      const g = checkAiPromptGuard(text);
      return !g.allowed && g.reasonCode !== 'too_long' && g.reasonCode !== 'empty';
    };

    let validated: ValidatedRecallCard[] | null = null;
    const usage = { promptTokens: 0, outputTokens: 0, totalTokens: 0, model: '' };
    for (let attempt = 0; attempt < 2 && !validated; attempt += 1) {
      try {
        const res = await callGemini(apiKey, {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          jsonMode: true,
          maxOutputTokens: 900,
        });
        usage.promptTokens += res.promptTokens;
        usage.outputTokens += res.outputTokens;
        usage.totalTokens += res.totalTokens;
        usage.model = res.model;
        try {
          validated = validateRecallOutput(res.text, prep.items, { uiLanguage: lang, isUnsafeText });
        } catch (err) {
          // Log only the shape of the problem, never note text.
          console.warn('[recall] unusable AI output', {
            attempt,
            model: res.model,
            chars: res.text.length,
            outputTokens: res.outputTokens,
            error: err instanceof Error ? err.message.slice(0, 80) : 'unknown',
          });
        }
      } catch (err) {
        // Gemini unavailable: try once more, then give up quietly.
        console.warn('[recall] AI call failed', { attempt, error: err instanceof Error ? err.message.slice(0, 80) : 'unknown' });
      }
    }

    if (usage.model) {
      await ctx.runMutation(internal.aiRecap.logAiUsage, { ownerId: prep.userId, feature: 'recall', ...usage });
    }
    if (!validated) return { ok: false, created: 0, reason: 'ai_failed' };

    const saved = await ctx.runMutation(internal.recall.saveRecallCards, {
      ownerId: prep.userId,
      today: day,
      sources: prep.items.map(({ sourceType, sourceId, spaceId, hash }) => ({ sourceType, sourceId, spaceId, hash })),
      cards: validated.map((c) => ({ sourceIndex: c.itemIndex, question: c.question, answer: c.answer, language: c.language })),
    });
    return { ok: true, created: saved.created };
  },
});

// ---------------------------------------------------------------------------
// Hooks called from workspace.ts so questions follow their notes
// ---------------------------------------------------------------------------

async function sourceHashNow(
  ctx: MutationCtx,
  ownerId: string,
  sourceType: RecallSourceType,
  sourceId: string
): Promise<string | null> {
  if (sourceType === 'thought') {
    const t = await ctx.db
      .query('thoughts')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', sourceId))
      .first();
    if (!t || (t.addedByUserId && t.addedByUserId !== ownerId)) return null;
    const text = thoughtRecallText({ id: t.clientId, ...t, title: t.title ?? undefined });
    return text ? hashRecallText(text) : null;
  }
  const c = await ctx.db
    .query('canvasItems')
    .withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', sourceId))
    .first();
  if (!c) return null;
  const text = canvasRecallText({ id: c.clientId, spaceId: c.spaceId, kind: c.kind, title: c.title, content: c.content, metaJson: c.metaJson, updatedAt: c.updatedAt });
  return text ? hashRecallText(text) : null;
}

async function deleteCardAndReviews(ctx: MutationCtx, cardId: Id<'recallCards'>) {
  const reviews = await ctx.db.query('recallReviews').withIndex('by_cardId', (q) => q.eq('cardId', cardId)).collect();
  for (const r of reviews) await ctx.db.delete(r._id);
  await ctx.db.delete(cardId);
}

/** After a note is saved: questions made from older text become stale (they'll be regenerated later). */
export async function markRecallSourceEdited(
  ctx: MutationCtx,
  ownerId: string,
  sourceType: RecallSourceType,
  sourceId: string,
  preserveDeleted = false
): Promise<void> {
  const cards = await ctx.db
    .query('recallCards')
    .withIndex('by_owner_source', (q) => q.eq('ownerId', ownerId).eq('sourceType', sourceType).eq('sourceId', sourceId))
    .collect();
  if (!cards.length) return;
  const hash = await sourceHashNow(ctx, ownerId, sourceType, sourceId);
  const now = Date.now();
  for (const card of cards) {
    if (card.sourceHash === hash) {
      // Edited back to the text the question was made from: it's valid again.
      if (card.status === 'stale') await ctx.db.patch(card._id, { status: 'active', updatedAt: now });
      continue;
    }
    if (card.status === 'active') {
      await ctx.db.patch(card._id, { status: 'stale', updatedAt: now });
    } else if (!preserveDeleted && card.status === 'deleted') {
      // The note changed, so an old "don't ask again" no longer matches anything.
      await deleteCardAndReviews(ctx, card._id);
    }
  }
}

/** After a note is deleted: its questions go too. */
export async function deleteRecallForSource(
  ctx: MutationCtx,
  ownerId: string,
  sourceType: RecallSourceType,
  sourceId: string
): Promise<void> {
  const cards = await ctx.db
    .query('recallCards')
    .withIndex('by_owner_source', (q) => q.eq('ownerId', ownerId).eq('sourceType', sourceType).eq('sourceId', sourceId))
    .collect();
  for (const card of cards) await deleteCardAndReviews(ctx, card._id);
}

/** After a space is deleted: every question from it goes too. */
export async function deleteRecallForSpace(ctx: MutationCtx, ownerId: string, spaceId: string): Promise<void> {
  const cards = await ctx.db
    .query('recallCards')
    .withIndex('by_owner_space', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
    .collect();
  for (const card of cards) await deleteCardAndReviews(ctx, card._id);
}
