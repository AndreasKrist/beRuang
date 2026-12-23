import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';

/*
 * What counts towards someone's storage besides their files: branches of designs, each a whole copy of its design
 * and of the version it started from. The person who owns the space pays for them, like for the design itself.
 */

/** The branches in somebody's spaces. Designs that aren't a branch have no `branchOf`, so the index skips them. */
export const branchesOwnedBy = (ctx: QueryCtx, ownerId: string) =>
  ctx.db.query('designs').withIndex('by_owner_branchOf', (q) => q.eq('ownerId', ownerId).gt('branchOf', ''));

export async function branchBytes(ctx: QueryCtx, ownerId: string): Promise<number> {
  return (await branchesOwnedBy(ctx, ownerId).take(1000)).reduce((sum, d) => sum + (d.branchBytes ?? 0), 0);
}

export const textBytes = (parts: string[]): number => { const e = new TextEncoder(); return parts.reduce((sum, p) => sum + e.encode(p).length, 0); };

/** Pictures a guest may use in a design: those it has, and those in its branches or in the design it is a branch of. */
export async function picturesAround(ctx: QueryCtx, design: Doc<'designs'>): Promise<Id<'_storage'>[]> {
  const mainId = design.branchOf ?? design.clientId;
  const [main, branches] = await Promise.all([
    ctx.db.query('designs').withIndex('by_owner_clientId', (q) => q.eq('ownerId', design.ownerId).eq('clientId', mainId)).unique(),
    ctx.db.query('designs').withIndex('by_owner_branchOf', (q) => q.eq('ownerId', design.ownerId).eq('branchOf', mainId)).take(50),
  ]);
  return [...new Set([...design.imageStorageIds, ...(main?.imageStorageIds ?? []), ...branches.flatMap((b) => b.imageStorageIds)])];
}
