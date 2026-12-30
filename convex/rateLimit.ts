import { ConvexError } from 'convex/values';
import type { MutationCtx } from './_generated/server';

export const waitText = (seconds: number) =>
  seconds <= 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;

/**
 * Fixed-window server-side rate limiter backed by Convex `rateLimits` table.
 * Throws a clear user-friendly error when a spammer or runaway script exceeds the limit.
 */
export async function enforceRateLimit(
  ctx: MutationCtx,
  key: string,
  maxRequests: number,
  windowMs: number,
  friendlyMessage = 'Too many changes at once.'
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
    throw new ConvexError(`${friendlyMessage} Try again in ${waitText(waitSec)}.`);
  }

  await ctx.db.patch(existing._id, {
    count: existing.count + 1,
  });
}

/** One key per connection. IPv6 homes get a whole /64 block, so the block counts as one. Null outside a web request. */
export function networkOf(ip: string | null): string | null {
  if (!ip) return null;
  const clean = ip.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  if (!clean.includes(':')) return clean;
  const [head, tail] = clean.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const parts = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return parts.slice(0, 4).map((p) => p.replace(/^0+(?=.)/, '')).join(':');
}

/**
 * Limits one connection, whichever emails it tries. Only a hash of the address is stored, and
 * the cleanup removes it soon after. Phones often share an address, so keep these limits roomy.
 *
 * `sender` is who it came from by the word of our own domain, where Convex sees the same few addresses of Cloudflare
 * for everyone. Anyone can claim one, so the address Convex sees still counts too, with ten times the room.
 */
export async function limitByNetwork(ctx: MutationCtx, what: string, max: number, windowMs: number, message: string, sender?: string): Promise<void> {
  const seen = networkOf((await ctx.meta.getRequestMetadata()).ip);
  if (sender === undefined) return limitOne(ctx, what, seen, max, windowMs, message);
  await limitOne(ctx, what, networkOf(sender), max, windowMs, message);
  await limitOne(ctx, `${what}:via`, seen, max * 10, windowMs, message);
}

async function limitOne(ctx: MutationCtx, what: string, network: string | null, max: number, windowMs: number, message: string): Promise<void> {
  if (!network) return;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`beruang-net:${network}`));
  const key = Array.from(new Uint8Array(hash).slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
  await enforceRateLimit(ctx, `net:${what}:${key}`, max, windowMs, message);
}
