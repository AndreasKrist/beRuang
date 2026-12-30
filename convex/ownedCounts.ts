import type { MutationCtx } from './_generated/server';

const DAY_MS = 86_400_000;

/**
 * How many rows of a kind an account has, for the limits of its plan. Counting reads every row in full, which made a new
 * thought cost as much as all thoughts together. So the number is kept, one more for each new row and none less for a
 * deleted one: too high at worst, and near the limit, or after a day, the rows are really counted again.
 */
export async function countForNew(
  ctx: MutationCtx,
  ownerId: string,
  kind: 'thoughts' | 'todos' | 'canvasItems' | 'drawings' | 'connections',
  limit: number
): Promise<number> {
  const now = Date.now();
  const kept = await ctx.db.query('ownedCounts').withIndex('by_owner_kind', (q) => q.eq('ownerId', ownerId).eq('kind', kind)).unique();
  if (kept && now - kept.countedAt < DAY_MS && kept.count + 1 < limit * 0.9) {
    await ctx.db.patch(kept._id, { count: kept.count + 1 });
    return kept.count;
  }
  const count = (await ctx.db.query(kind).withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).collect()).length;
  if (kept) await ctx.db.patch(kept._id, { count: count + 1, countedAt: now });
  else await ctx.db.insert('ownedCounts', { ownerId, kind, count: count + 1, countedAt: now });
  return count;
}
