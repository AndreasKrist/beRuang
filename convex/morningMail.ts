import { ConvexError, v } from 'convex/values';
import { plainTitle } from '../src/utils/plainTitle';
import { clockIn, isZone, nextAt } from '../src/utils/zones';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { internalAction, internalMutation, internalQuery, mutation, query, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { appUrl, emailAvailable, emailPage, escapeHtml, sendMail } from './mail';
import { isRestrictedTestAccount } from './plansHelper';
import { enforceRateLimit } from './rateLimit';

/*
 * An email in the morning with what is due today and what is late. Off until someone turns it on in Settings, and only
 * to an address that was confirmed. `nextAt` says when the next one goes out; it is empty while this is off, so looking
 * who is next never reads anyone else.
 */

const STEP = 15;
/** After an outage nobody wants the morning at noon. */
const TOO_LATE_MS = 3 * 60 * 60_000;
const MOST_SHOWN = 20;

const rowOf = (ctx: QueryCtx, userId: Id<'users'>) =>
  ctx.db.query('morningMails').withIndex('by_userId', (q) => q.eq('userId', userId)).unique();

export const get = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken).catch(() => null);
    if (!user) return null;
    const row = await rowOf(ctx, user.userDocId);
    return {
      available: emailAvailable() && !user.isTestAccount,
      confirmed: user.emailVerified,
      on: row?.nextAt !== undefined,
      minutes: row?.minutes ?? 7 * 60,
      timeZone: row?.timeZone ?? null,
    };
  },
});

export const set = mutation({
  args: { sessionToken: v.string(), on: v.boolean(), minutes: v.number(), timeZone: v.string() },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `morning:${user.userId}`, 30, 60 * 60_000);
    if (!Number.isFinite(args.minutes) || !isZone(args.timeZone)) throw new ConvexError('That time doesn’t look right.');
    if (args.on && (!emailAvailable() || user.isTestAccount)) throw new ConvexError('Emails aren’t available right now.');
    if (args.on && !user.emailVerified) throw new ConvexError('Confirm your email first.');
    // The server looks every quarter of an hour.
    const minutes = Math.min(24 * 60 - STEP, Math.max(0, Math.round(args.minutes / STEP) * STEP));
    const row = await rowOf(ctx, user.userDocId);
    const next = { minutes, timeZone: args.timeZone, nextAt: args.on ? nextAt(minutes, args.timeZone, Date.now()) : undefined };
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert('morningMails', { userId: user.userDocId, ...next });
  },
});

/** Every quarter of an hour: whose morning is it? */
export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!emailAvailable()) return;
    const now = Date.now();
    const due = await ctx.db.query('morningMails').withIndex('by_nextAt', (q) => q.gt('nextAt', 0).lte('nextAt', now)).take(100);
    for (const [i, row] of due.entries()) {
      // First the next day, so that nothing here can send one morning twice.
      await ctx.db.patch(row._id, { nextAt: nextAt(row.minutes, row.timeZone, now) });
      if (now - row.nextAt! < TOO_LATE_MS) await ctx.scheduler.runAfter(i * 200, internal.morningMail.deliver, { userId: row.userId });
    }
    if (due.length === 100) await ctx.scheduler.runAfter(20_000, internal.morningMail.run, {});
  },
});

interface Line { title: string; time: string; space: string }
interface Morning { email: string; name: string; lang: 'en' | 'id'; late: Line[]; today: Line[] }

export const collect = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }): Promise<Morning | null> => {
    const [user, row] = await Promise.all([ctx.db.get(userId), rowOf(ctx, userId)]);
    if (!user || !row || row.nextAt === undefined || user.suspendedAt || user.emailVerified !== true || isRestrictedTestAccount(user)) return null;
    const ownerId = String(userId);
    const [todos, spaces] = await Promise.all([
      ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).collect(),
      ctx.db.query('spaces').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).collect(),
    ]);
    const { day } = clockIn(row.timeZone, Date.now());
    const names = new Map(spaces.map((s) => [s.clientId, s.name]));
    const open = todos.filter((t) => !t.done && t.dueDate && t.dueDate <= day && names.has(t.spaceId))
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99'));
    // Nothing to do is no reason for an email.
    if (!open.length) return null;
    const line = (t: (typeof open)[number]): Line => ({ title: plainTitle(t.title) || '…', time: t.dueTime ?? '', space: spaces.length > 1 ? names.get(t.spaceId)! : '' });
    return {
      email: user.email, name: user.name, lang: user.language ?? 'en',
      late: open.filter((t) => t.dueDate! < day).map(line), today: open.filter((t) => t.dueDate === day).map(line),
    };
  },
});

export function buildMorning({ name, lang, late, today }: Omit<Morning, 'email'>): { subject: string; html: string; text: string } {
  const id = lang === 'id';
  const count = (n: number) => (id ? `${n} tugas` : `${n} ${n === 1 ? 'task' : 'tasks'}`);
  const subject = [
    today.length ? (id ? `${count(today.length)} hari ini` : `${count(today.length)} today`) : '',
    late.length ? (id ? `${today.length ? late.length : count(late.length)} terlambat` : `${today.length ? late.length : count(late.length)} late`) : '',
  ].filter(Boolean).join(', ');
  const title = id ? `Pagi, ${name}` : `Good morning, ${name}`;
  const parts: [string, Line[]][] = [[id ? 'Terlambat' : 'Late', late], [id ? 'Hari ini' : 'Today', today]];
  const shown = parts.filter(([, lines]) => lines.length);
  const more = (lines: Line[]) => (lines.length > MOST_SHOWN ? (id ? `dan ${lines.length - MOST_SHOWN} lagi` : `and ${lines.length - MOST_SHOWN} more`) : '');
  const words = (l: Line) => [l.time, l.title].filter(Boolean).join('  ') + (l.space ? ` (${l.space})` : '');
  const button = id ? 'Buka beRuang' : 'Open beRuang';
  const off = `${appUrl()}/#settings`;
  const why = id ? 'Kamu mendapat email ini karena menyalakannya di Pengaturan.' : 'You get this email because you turned it on in Settings.';
  const stop = id ? 'Matikan atau ganti jamnya' : 'Turn it off or change the time';
  const html = shown.map(([heading, lines]) => `<h2 style="margin:20px 0 8px;font-size:16px">${heading}</h2>
<ul style="margin:0 0 8px;padding:0;list-style:none">${lines.slice(0, MOST_SHOWN).map((l) => `<li style="padding:9px 0;border-top:1px solid #E4DDCC;font-size:16px;line-height:1.4">${l.time ? `<strong>${l.time}</strong> ` : ''}${escapeHtml(l.title)}${l.space ? ` <span style="color:#5A5A62;font-size:14px">${escapeHtml(l.space)}</span>` : ''}</li>`).join('')}</ul>${more(lines) ? `<p style="margin:0 0 8px;font-size:14px;color:#5A5A62">${more(lines)}</p>` : ''}`).join('\n');
  return {
    subject,
    text: `${title}\n\n${shown.map(([heading, lines]) => `${heading}\n${lines.slice(0, MOST_SHOWN).map((l) => `- ${words(l)}`).join('\n')}${more(lines) ? `\n${more(lines)}` : ''}`).join('\n\n')}\n\n${button}: ${appUrl()}/\n\n${why} ${stop}: ${off}`,
    html: emailPage(lang, title, `${html}<p style="margin:0 0 24px"></p>`, button, `${appUrl()}/`, `${why} <a href="${escapeHtml(off)}" style="color:#5A5A62">${stop}</a>.`),
  };
}

export const deliver = internalAction({
  args: { userId: v.id('users'), attempt: v.optional(v.number()) },
  handler: async (ctx, { userId, attempt = 1 }): Promise<void> => {
    // Asked again each time: someone may have turned it off or finished everything meanwhile.
    const morning = await ctx.runQuery(internal.morningMail.collect, { userId });
    if (!morning || !emailAvailable()) return;
    const failed = await sendMail(morning.email, buildMorning(morning));
    if (!failed) return;
    console.error(`[beRuang] morning email not sent (${failed.problem}), attempt ${attempt}`);
    if (failed.retry && attempt < 3) await ctx.scheduler.runAfter(attempt * 60_000, internal.morningMail.deliver, { userId, attempt: attempt + 1 });
  },
});
