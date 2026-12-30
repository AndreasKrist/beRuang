import { v } from 'convex/values';
import { plainTitle } from '../src/utils/plainTitle';
import { dayPlus, isTime } from '../src/utils/repeat';
import { clockIn } from '../src/utils/zones';
import type { Doc } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { changes, itemUrl, oneLine, record, refuse, tail } from './claudeChanges';
import { zoneOf } from './mcpAuth';
import { enforceRateLimit } from './rateLimit';
import { nextStamp } from './workspace';

/*
 * The plan of a day: what Claude and the person agreed on, in order. Claude writes it, for today or tomorrow only. The
 * tasks in it stay as they are, and the person ticks them where the plan is shown (`DayPlanCard.tsx`).
 */

type Plan = Omit<Doc<'dayPlans'>, '_id' | '_creationTime'>;
export const MOST_STEPS = 12;
export const MOST_SUMMARY = 500;
/** How long a plan stays after its day. */
const KEPT_DAYS = 30;

const rowOf = (ctx: QueryCtx, ownerId: string, day: string) => ctx.db.query('dayPlans').withIndex('by_owner_day', (q) => q.eq('ownerId', ownerId).eq('day', day)).unique();
/** The plan of a day, unless the person took it away. */
export async function planOf(ctx: QueryCtx, ownerId: string, day: string): Promise<Doc<'dayPlans'> | null> {
  const plan = await rowOf(ctx, ownerId, day);
  return plan && !plan.removedAt ? plan : null;
}

async function put(ctx: MutationCtx, plan: Plan): Promise<void> {
  const row = await rowOf(ctx, plan.ownerId, plan.day);
  if (row) await ctx.db.replace(row._id, plan);
  else await ctx.db.insert('dayPlans', plan);
}

const text = v.optional(v.string());
export const setDayPlan = changes('planDay', {
  day: v.string(), summary: text, items: v.array(v.object({ text: v.string(), task_id: text, start: text, end: text, note: text })),
}, async (ctx, who, a) => {
  const { ownerId, connection } = who;
  const today = clockIn(await zoneOf(ctx, who), Date.now()).day;
  const tomorrow = dayPlus(today, 1);
  if (a.day !== today && a.day !== tomorrow) refuse(`Nothing was changed. A plan can only be written for today (${today}) or tomorrow (${tomorrow}), in the user’s time zone.`);

  const items: Plan['items'] = [];
  for (const [i, wish] of a.items.entries()) {
    const at = `Step ${i + 1}`;
    const words = oneLine(wish.text) || refuse(`${at} has no text.`);
    for (const time of [wish.start, wish.end]) if (time !== undefined && !isTime(time)) refuse(`${at}: "${time}" is not a time. Write it as HH:MM, from 00:00 to 23:59.`);
    if (wish.end !== undefined && (wish.start === undefined || wish.end <= wish.start)) refuse(`${at}: end needs a start that is earlier on the same day.`);
    if (wish.task_id !== undefined) {
      const task = await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', wish.task_id!)).first();
      if (!task) refuse(`${at}: there is no task with the id "${wish.task_id}" in the user’s own spaces. Leave task_id out for a step that isn’t a task.`);
    }
    items.push({ text: words, taskId: wish.task_id, start: wish.start, end: wish.end, note: wish.note?.trim() || undefined });
  }

  const row = await rowOf(ctx, ownerId, a.day);
  const old = row && !row.removedAt ? row : null;
  const updatedAt = nextStamp(row?.updatedAt);
  const actionId = await record(ctx, who, who.callHash, { tool: 'set_day_plan', targetKind: 'day_plan', targetId: a.day, spaceId: '', title: a.day, count: items.length, before: old ? { plan: withoutIds(old) } : undefined, stampBefore: old?.updatedAt, stamp: updatedAt });
  await put(ctx, { ownerId, day: a.day, items, summary: a.summary?.trim() || undefined, connectionId: connection._id, clientName: connection.clientName, actionId, updatedAt });
  return {
    text: `Saved the plan for ${a.day === today ? 'today' : 'tomorrow'} (${a.day}) with ${items.length} ${items.length === 1 ? 'step' : 'steps'}${old ? ', in place of the earlier plan for that day' : ''}. The user sees it on Home on that day: ${itemUrl('day_plan', a.day, '')}\n${tail(String(actionId))}`,
    about: { action_id: String(actionId), day: a.day, steps: items.length, replaced_earlier_plan: Boolean(old) },
  };
});

const withoutIds = ({ _id, _creationTime, ...plan }: Doc<'dayPlans'>): Plan => plan;

/** Back to the plan from before, or to none. What goes can be brought back. */
export async function undoPlan(ctx: MutationCtx, action: Doc<'claudeActions'>): Promise<{ why: 'newer' | 'gone' } | { removed: Plan }> {
  const plan = await planOf(ctx, action.ownerId, action.targetId);
  if (!plan) return { why: 'gone' };
  if (plan.updatedAt !== action.stamp) return { why: 'newer' };
  const before = action.before ? (JSON.parse(action.before) as { plan: Plan }).plan : null;
  if (before) await put(ctx, before);
  else await ctx.db.delete(plan._id);
  return { removed: withoutIds(plan) };
}

/** Unless there is another plan by now. */
export async function putPlanBack(ctx: MutationCtx, action: Doc<'claudeActions'>, plan: Plan): Promise<boolean> {
  const now = await planOf(ctx, action.ownerId, action.targetId);
  if (now && now.updatedAt !== action.stampBefore) return false;
  await put(ctx, plan);
  return true;
}

/* For the app */

/** Asked for on Home, for one day. */
export const forDay = query({
  args: { sessionToken: v.optional(v.string()), day: v.string() },
  handler: async (ctx, { sessionToken, day }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    const plan = user && (await planOf(ctx, user.userId, day));
    return plan && { day: plan.day, summary: plan.summary ?? '', items: plan.items, clientName: plan.clientName, actionId: String(plan.actionId), updatedAt: plan.updatedAt };
  },
});

/** Taken away by the person, or back again when they press Undo. */
export const setRemoved = mutation({
  args: { sessionToken: v.string(), day: v.string(), removed: v.boolean() },
  handler: async (ctx, { sessionToken, day, removed }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    const plan = await rowOf(ctx, userId, day);
    if (plan) await ctx.db.patch(plan._id, { removedAt: removed ? Date.now() : undefined });
  },
});

/** Old ones, with the daily cleanup of changes. */
export async function cleanPlans(ctx: MutationCtx, most: number): Promise<boolean> {
  const before = dayPlus(new Date(Date.now()).toISOString().slice(0, 10), -KEPT_DAYS);
  const old = await ctx.db.query('dayPlans').withIndex('by_day', (q) => q.lt('day', before)).take(most);
  for (const row of old) await ctx.db.delete(row._id);
  return old.length === most;
}

/** What Claude is told about a plan: its steps, and how the tasks in it are now. */
export async function planForClaude(ctx: QueryCtx, ownerId: string, day: string) {
  const plan = await planOf(ctx, ownerId, day);
  if (!plan) return null;
  const items = await Promise.all(plan.items.map(async ({ taskId, ...step }) => {
    const task = taskId === undefined ? null : await ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', taskId)).first();
    return { ...step, task_id: taskId, task: task ? plainTitle(task.title) : undefined, status: taskId === undefined ? undefined : task ? (task.done ? 'done' : 'open') : 'no longer there' };
  }));
  return { summary: plan.summary, items, written_at: new Date(plan.updatedAt).toISOString() };
}
