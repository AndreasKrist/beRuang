import type { MutationCtx } from './_generated/server';

/**
 * Fixed-window server-side rate limiter backed by Convex `rateLimits` table.
 * Throws a clear user-friendly error when a spammer or runaway script exceeds the limit.
 */
export async function enforceRateLimit(
  ctx: MutationCtx,
  key: string,
  maxRequests: number,
  windowMs: number,
  friendlyMessage = 'Too many requests. Please slow down and try again in a moment.'
): Promise<void> {
  const now = Date.now();
  const existing = await ctx.db
    .query('rateLimits')
    .withIndex('by_key', (q) => q.eq('key', key))
    .first();

  if (!existing || existing.resetAt <= now) {
    if (existing) {
      await ctx.db.patch(existing._id, {
        count: 1,
        resetAt: now + windowMs,
      });
    } else {
      await ctx.db.insert('rateLimits', {
        key,
        count: 1,
        resetAt: now + windowMs,
      });
    }
    return;
  }

  if (existing.count >= maxRequests) {
    const waitSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    throw new Error(`${friendlyMessage} (${waitSec}s)`);
  }

  await ctx.db.patch(existing._id, {
    count: existing.count + 1,
  });
}
