import type { Doc, Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';

/*
 * The log of small changes that people editing a design together send. The full design (`designParts`) says up to
 * which number it is complete; what came after is in the log. See design/realtime-editing.md.
 */

/** Changes that are in the full design stay this long, for people whose connection was gone for a moment. */
const KEEP_MS = 90_000;

export const liveOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designLive').withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).unique();

export const logAfter = (ctx: QueryCtx, ownerId: string, designId: string, seq: number) =>
  ctx.db.query('designOps').withIndex('by_owner_design_seq', (q) => q.eq('ownerId', ownerId).eq('designId', designId).gt('seq', seq));

export interface NewOp { clientId: string; opId: string; patch?: string; images?: Id<'_storage'>[]; /** Sent by a tab while it closed. */ last?: boolean }

/** Gives a change the next number. Without a patch it says: the full design was replaced, read it again. */
export async function addOp(ctx: MutationCtx, ownerId: string, designId: string, live: Doc<'designLive'> | null, { last, ...op }: NewOp): Promise<number> {
  const seq = (live?.seq ?? 0) + 1;
  const now = Date.now();
  const saved = { ...(op.patch === undefined ? { savedSeq: seq } : {}), ...(last ? { farewells: [...(live?.farewells ?? []).slice(-59), op.opId] } : {}) };
  if (live) await ctx.db.patch(live._id, { seq, updatedAt: now, ...saved });
  else await ctx.db.insert('designLive', { ownerId, designId, seq, savedSeq: 0, updatedAt: now, ...saved });
  await ctx.db.insert('designOps', { ownerId, designId, seq, createdAt: now, ...op });
  return seq;
}

/** The full design now has everything up to `seq`. */
export async function markSaved(ctx: MutationCtx, live: Doc<'designLive'> | null, seq: number): Promise<void> {
  if (!live) return;
  if (seq > live.savedSeq) await ctx.db.patch(live._id, { savedSeq: seq });
  const old = await ctx.db.query('designOps').withIndex('by_owner_design_seq', (q) => q.eq('ownerId', live.ownerId).eq('designId', live.designId).lte('seq', Math.max(seq, live.savedSeq))).take(100);
  for (const op of old) if (op.createdAt < Date.now() - KEEP_MS) await ctx.db.delete(op._id);
}

export async function dropLive(ctx: MutationCtx, ownerId: string, designId: string): Promise<void> {
  const live = await liveOf(ctx, ownerId, designId);
  if (live) await ctx.db.delete(live._id);
  for (const op of await logAfter(ctx, ownerId, designId, 0).take(1000)) await ctx.db.delete(op._id);
  for (const p of await ctx.db.query('designPeers').withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).collect()) await ctx.db.delete(p._id);
}
