import type { MutationCtx } from './_generated/server';

/*
 * Remembers what was deleted. A save that was already on its way (a slow request, a queued
 * retry, another tab) would otherwise create the item again right after it was deleted.
 */

export type DeletedKind =
  | 'space'
  | 'thought'
  | 'note'
  | 'todo'
  | 'canvas_item'
  | 'commonplace'
  | 'drawing'
  | 'connection';

/** Long enough for any late save. Old rows are removed by the daily cleanup. */
export const DELETED_ITEM_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const find = (ctx: MutationCtx, ownerId: string, kind: DeletedKind, clientId: string) =>
  ctx.db
    .query('deletedItems')
    .withIndex('by_owner_item', (q) => q.eq('ownerId', ownerId).eq('kind', kind).eq('clientId', clientId))
    .first();

export async function markDeleted(
  ctx: MutationCtx,
  ownerId: string,
  kind: DeletedKind,
  clientId: string
): Promise<void> {
  if (!clientId || clientId.length > 64) return;
  const existing = await find(ctx, ownerId, kind, clientId);
  if (existing) await ctx.db.patch(existing._id, { deletedAt: Date.now() });
  else await ctx.db.insert('deletedItems', { ownerId, kind, clientId, deletedAt: Date.now() });
}

/**
 * Whether a save should be ignored because the item was deleted.
 * Restoring a backup is the one deliberate way to bring an item back, so it clears the mark.
 */
export async function isDeleted(
  ctx: MutationCtx,
  ownerIds: string[],
  kind: DeletedKind,
  clientId: string,
  restore = false
): Promise<boolean> {
  let deleted = false;
  for (const ownerId of new Set(ownerIds)) {
    const row = await find(ctx, ownerId, kind, clientId);
    if (!row) continue;
    if (restore) await ctx.db.delete(row._id);
    else deleted = true;
  }
  return deleted;
}

export async function purgeDeletedItems(ctx: MutationCtx, now: number): Promise<number> {
  const old = await ctx.db
    .query('deletedItems')
    .withIndex('by_deletedAt', (q) => q.lt('deletedAt', now - DELETED_ITEM_TTL_MS))
    .take(1000);
  for (const row of old) await ctx.db.delete(row._id);
  return old.length;
}
