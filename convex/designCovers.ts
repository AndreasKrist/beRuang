import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx, type QueryCtx } from './_generated/server';

/*
 * The picture of a design in the list, about 40 KB. It has a table of its own because the row in `designs` is read on
 * every change and every move of a pointer, to see who may do what. With the picture in it, one day of editing used up
 * the Database I/O of a whole month. Keep that row small.
 */

const MAX_CHARS = 90_000;
export const PICTURE_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/;

const rowOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designCovers').withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).unique();

/** Designs from before this table, and not saved since, still have it in their own row. */
export const coverOf = async (ctx: QueryCtx, design: Doc<'designs'>): Promise<string | null> =>
  (await rowOf(ctx, design.ownerId, design.clientId))?.preview ?? design.preview ?? null;

/** Keeps a new picture. Without a usable one the design keeps what it has. */
export async function setCover(ctx: MutationCtx, ownerId: string, designId: string, preview: string | null | undefined): Promise<void> {
  if (!preview || preview.length > MAX_CHARS || !PICTURE_RE.test(preview)) return;
  const row = await rowOf(ctx, ownerId, designId);
  if (!row) await ctx.db.insert('designCovers', { ownerId, designId, preview });
  else if (row.preview !== preview) await ctx.db.patch(row._id, { preview });
}

/** Takes the picture out of the row of an older design. */
export async function moveCover(ctx: MutationCtx, design: Doc<'designs'>): Promise<void> {
  if (design.preview === undefined) return;
  if (!(await rowOf(ctx, design.ownerId, design.clientId))) await setCover(ctx, design.ownerId, design.clientId, design.preview);
  await ctx.db.patch(design._id, { preview: undefined });
}

export async function dropCover(ctx: MutationCtx, ownerId: string, designId: string): Promise<void> {
  const row = await rowOf(ctx, ownerId, designId);
  if (row) await ctx.db.delete(row._id);
}

/** Once after the deploy that brought this table: `npx convex run --prod designCovers:moveAll`. Running it again does nothing. */
export const moveAll = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query('designs').paginate({ cursor: cursor ?? null, numItems: 40 });
    for (const design of page) await moveCover(ctx, design);
    if (!isDone) await ctx.scheduler.runAfter(0, internal.designCovers.moveAll, { cursor: continueCursor });
  },
});
