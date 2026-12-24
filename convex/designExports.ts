import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser } from './auth';
import { mustReachDesign, reachDesign } from './designAccess';
import { countPhotos, resolveEffectivePlanForUser, storageLimitError } from './plansHelper';
import { enforceRateLimit } from './rateLimit';
import { branchBytes } from './storageUse';

/*
 * Exported pictures and PDFs that are kept with a design. Whoever has the address of one can open it, like with any
 * link to a file; it is long, random and stops working once the export is deleted. Only people of the space see the
 * list: a guest with a share link doesn't. The file counts towards the storage of who exported it.
 */

const MOST = 200;
const MAX_BYTES = 25 * 1024 * 1024;
/** No SVG: opened by its address it could run a script. */
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };

const exportsOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designExports').withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', designId));

export const save = mutation({
  args: { sessionToken: v.string(), designId: v.string(), storageId: v.id('_storage'), name: v.string(), width: v.number(), height: v.number() },
  handler: async (ctx, { sessionToken, designId, storageId, name, width, height }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `design-export:${user.userId}`, user.isTestAccount ? 10 : 60, 60_000);
    const { design, spaceOwnerId } = await mustReachDesign(ctx, user.userId, designId, undefined, 'edit');
    // Somebody else's file, or one that is in a design already, can't be passed off as an export.
    if (await ctx.db.query('userFiles').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).first()) throw new ConvexError('That file is already in use.');
    const file = await ctx.db.system.get(storageId);
    const format = file ? TYPES[file.contentType ?? ''] : undefined;
    if (!file || !format) throw new ConvexError('That file can’t be kept as an export.');
    if (file.size > MAX_BYTES) throw new ConvexError('An export can be 25 MB at most. Pick a smaller scale.');
    if ((await exportsOf(ctx, spaceOwnerId, designId).take(MOST)).length >= MOST) throw new ConvexError('This design has 200 saved exports. Delete some you no longer need.');
    const [plan, files] = await Promise.all([
      resolveEffectivePlanForUser(ctx, { userDocId: user.userDocId, planId: user.planId, email: user.email, isTestAccount: user.isTestAccount }),
      ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
    ]);
    const { maxFiles, maxStorageMb } = plan.limits;
    const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, user.userId) + file.size;
    if ((maxFiles !== null && countPhotos(files) >= maxFiles) || (maxStorageMb !== null && bytes > maxStorageMb * 1024 * 1024)) throw new ConvexError(storageLimitError(plan));
    const now = Date.now();
    const fileName = `${name.trim().slice(0, 80) || 'Export'}.${format}`;
    await ctx.db.insert('userFiles', { ownerId: user.userId, storageId, sizeBytes: file.size, fileName, contentType: file.contentType!, createdAt: now });
    const id = await ctx.db.insert('designExports', {
      ownerId: spaceOwnerId, designId, spaceId: design.spaceId, storageId, name: fileName, format, sizeBytes: file.size, byName: user.name.slice(0, 60),
      width: Math.max(0, Math.round(width) || 0), height: Math.max(0, Math.round(height) || 0), createdAt: now,
    });
    return { id: String(id), url: await ctx.storage.getUrl(storageId) };
  },
});

export const list = query({
  args: { sessionToken: v.string(), designId: v.string() },
  handler: async (ctx, { sessionToken, designId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, designId, undefined, 'view');
    if (!found) return [];
    const rows = await exportsOf(ctx, found.spaceOwnerId, designId).order('desc').take(MOST);
    const all = await Promise.all(rows.map(async (r) => ({ id: String(r._id), name: r.name, format: r.format, width: r.width, height: r.height, sizeBytes: r.sizeBytes, byName: r.byName, createdAt: r.createdAt, url: await ctx.storage.getUrl(r.storageId) })));
    // Whoever exported it may have closed their account since, and their files went along.
    return all.flatMap((r) => (r.url ? [{ ...r, url: r.url }] : []));
  },
});

async function drop(ctx: MutationCtx, row: { _id: import('./_generated/dataModel').Id<'designExports'>; storageId: import('./_generated/dataModel').Id<'_storage'> }): Promise<void> {
  const file = await ctx.db.query('userFiles').withIndex('by_storageId', (q) => q.eq('storageId', row.storageId)).first();
  if (file) await ctx.db.delete(file._id);
  await ctx.storage.delete(row.storageId).catch(() => {});
  await ctx.db.delete(row._id);
}

export const remove = mutation({
  args: { sessionToken: v.string(), designId: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, designId, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `design-export:${user.userId}`, 60, 60_000);
    const { spaceOwnerId } = await mustReachDesign(ctx, user.userId, designId, undefined, 'edit');
    const key = ctx.db.normalizeId('designExports', id);
    const row = key && await ctx.db.get(key);
    if (row && row.ownerId === spaceOwnerId && row.designId === designId) await drop(ctx, row);
  },
});

/** The design they belong to is going. */
export async function dropExports(ctx: MutationCtx, ownerId: string, designId: string): Promise<void> {
  for (const row of await exportsOf(ctx, ownerId, designId).collect()) await drop(ctx, row);
}
