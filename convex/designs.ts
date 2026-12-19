import { ConvexError, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser, type SessionUser } from './auth';
import { resolveEffectivePlanForUser, storageLimitError } from './plansHelper';
import { enforceRateLimit } from './rateLimit';

/*
 * Design files. The document is opaque JSON text cut into parts, because one Convex
 * document holds at most 1 MiB. Only the owner can open a design for now; people in a
 * shared space see the pictures on live cards.
 */

const MAX_DESIGNS = 500;
export const MAX_PART_CHARS = 250_000;
export const MAX_DESIGN_CHARS = 6_000_000;
const MAX_PICTURE_CHARS = 400_000;
const MAX_LIST_PICTURE_CHARS = 90_000;
const PICTURE_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/;
const IMAGE_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);

function assertId(value: string): void {
  if (!value || value.length > 64) throw new ConvexError('Invalid design.');
}

async function limitWrites(ctx: MutationCtx, user: SessionUser): Promise<void> {
  // Apart from the workspace limit, so a long design session never blocks saving notes.
  await enforceRateLimit(ctx, `design:${user.userId}`, user.isTestAccount ? 30 : 90, 60_000);
}

const findDesign = (ctx: QueryCtx, ownerId: string, clientId: string) =>
  ctx.db.query('designs').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', clientId)).unique();

const partsOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designParts').withIndex('by_owner_design_part', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).collect();

const picturesOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designPictures').withIndex('by_owner_design_node', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).collect();

const fileOf = (ctx: QueryCtx, storageId: Id<'_storage'>) =>
  ctx.db.query('userFiles').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).first();

export const list = query({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const rows = await ctx.db.query('designs')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', spaceId)).take(MAX_DESIGNS);
    return rows.map((d) => ({
      id: d.clientId, spaceId: d.spaceId, name: d.name, updatedAt: d.updatedAt, revision: d.revision, preview: d.preview ?? null,
    }));
  },
});

export const load = query({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const design = await findDesign(ctx, userId, id);
    if (!design) return null;
    return { spaceId: design.spaceId, revision: design.revision, parts: (await partsOf(ctx, userId, id)).map((p) => p.data) };
  },
});

/** Checks uploads the first time a design uses them, and counts them towards the plan. Returns the ones that are gone. */
async function claimImages(ctx: MutationCtx, user: SessionUser, ids: Id<'_storage'>[]): Promise<Id<'_storage'>[]> {
  const missing: Id<'_storage'>[] = [];
  const fresh: { id: Id<'_storage'>; size: number; type: string }[] = [];
  for (const id of ids) {
    const file = await fileOf(ctx, id);
    if (file) {
      if (file.ownerId !== user.userId) throw new ConvexError('That image belongs to another account.');
      continue;
    }
    const meta = await ctx.db.system.get(id);
    if (!meta) missing.push(id);
    else fresh.push({ id, size: meta.size, type: meta.contentType ?? '' });
  }
  if (!fresh.length) return missing;

  const [plan, files] = await Promise.all([
    resolveEffectivePlanForUser(ctx, { planId: user.planId, email: user.email, isTestAccount: user.isTestAccount }),
    ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
  ]);
  const { maxFileSizeKb, maxFiles, maxStorageMb } = plan.limits;
  let count = files.length;
  let bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  for (const f of fresh) {
    if (!IMAGE_MIME.has(f.type) || f.size > maxFileSizeKb * 1024) {
      throw new ConvexError(`Only WebP, PNG, JPG, or GIF images up to ${maxFileSizeKb} KB are allowed on your ${plan.name} plan.`);
    }
    count += 1;
    bytes += f.size;
    if ((maxFiles !== null && count > maxFiles) || (maxStorageMb !== null && bytes > maxStorageMb * 1024 * 1024)) {
      throw new ConvexError(storageLimitError(plan));
    }
  }
  for (const f of fresh) {
    await ctx.db.insert('userFiles', { ownerId: user.userId, storageId: f.id, sizeBytes: f.size, contentType: f.type, createdAt: Date.now() });
  }
  return missing;
}

/** Deletes images no other design or card of this person uses. */
async function releaseImages(ctx: MutationCtx, ownerId: string, ids: Id<'_storage'>[], except: string): Promise<void> {
  if (!ids.length) return;
  const designs = await ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId)).collect();
  const used = new Set(designs.filter((d) => d.clientId !== except).flatMap((d) => d.imageStorageIds));
  for (const id of ids) {
    if (used.has(id)) continue;
    const card = await ctx.db.query('canvasItems').withIndex('by_storageId', (q) => q.eq('storageId', id)).first();
    const file = await fileOf(ctx, id);
    if (card || !file || file.ownerId !== ownerId) continue;
    await ctx.db.delete(file._id);
    try { await ctx.storage.delete(id); } catch { /* Already gone. */ }
  }
}

export const save = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    name: v.string(),
    parts: v.array(v.string()),
    /** Revision this version grew from, 0 for a new design. */
    base: v.number(),
    /** Names this save, so retrying one whose answer got lost isn't mistaken for someone else's change. */
    saveId: v.string(),
    previousSaveId: v.optional(v.string()),
    imageStorageIds: v.array(v.id('_storage')),
    preview: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await limitWrites(ctx, user);
    assertId(args.id);
    assertId(args.saveId);
    if (args.parts.some((p) => p.length > MAX_PART_CHARS) || args.parts.reduce((n, p) => n + p.length, 0) > MAX_DESIGN_CHARS) {
      return { ok: false as const, reason: 'too-large' as const };
    }
    const existing = await findDesign(ctx, userId, args.id);
    if (!existing && args.base > 0) return { ok: false as const, reason: 'deleted' as const };
    if (existing && existing.revision !== args.base && (!args.previousSaveId || existing.saveId !== args.previousSaveId)) {
      return { ok: false as const, reason: 'conflict' as const };
    }
    const spaceId = existing?.spaceId ?? args.spaceId;
    const space = await ctx.db.query('spaces').withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', spaceId)).first();
    if (!space) throw new ConvexError('Space not found.');

    const images = [...new Set(args.imageStorageIds)].slice(0, 500);
    const missing = await claimImages(ctx, user, images);
    const imageStorageIds = images.filter((i) => !missing.includes(i));
    const preview = args.preview && args.preview.length <= MAX_LIST_PICTURE_CHARS && PICTURE_RE.test(args.preview) ? args.preview : existing?.preview;
    const fields = {
      name: args.name.trim().slice(0, 120) || 'Untitled', revision: (existing?.revision ?? 0) + 1, saveId: args.saveId, imageStorageIds, preview, updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
      await releaseImages(ctx, userId, existing.imageStorageIds.filter((i) => !imageStorageIds.includes(i)), args.id);
    } else {
      const own = await ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).take(MAX_DESIGNS);
      if (own.length >= MAX_DESIGNS) throw new ConvexError(`You can keep up to ${MAX_DESIGNS} designs. Delete some to make room.`);
      await ctx.db.insert('designs', { ownerId: userId, clientId: args.id, spaceId, createdAt: Date.now(), ...fields });
    }

    const old = await partsOf(ctx, userId, args.id);
    for (let i = 0; i < Math.max(old.length, args.parts.length); i++) {
      if (i >= args.parts.length) await ctx.db.delete(old[i]._id);
      else if (!old[i]) await ctx.db.insert('designParts', { ownerId: userId, designId: args.id, part: i, data: args.parts[i] });
      else if (old[i].data !== args.parts[i]) await ctx.db.patch(old[i]._id, { data: args.parts[i] });
    }
    return { ok: true as const, revision: fields.revision, missing };
  },
});

async function deleteDesign(ctx: MutationCtx, ownerId: string, clientId: string): Promise<void> {
  const design = await findDesign(ctx, ownerId, clientId);
  if (!design) return;
  for (const row of await partsOf(ctx, ownerId, clientId)) await ctx.db.delete(row._id);
  for (const row of await picturesOf(ctx, ownerId, clientId)) await ctx.db.delete(row._id);
  await ctx.db.delete(design._id);
  await releaseImages(ctx, ownerId, design.imageStorageIds, clientId);
}

export async function deleteDesignsForSpace(ctx: MutationCtx, ownerId: string, spaceId: string): Promise<void> {
  const designs = await ctx.db.query('designs').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId)).collect();
  for (const d of designs) await deleteDesign(ctx, ownerId, d.clientId);
}

export const remove = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    await deleteDesign(ctx, user.userId, id);
  },
});

export const uploadUrl = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `design-upload:${user.userId}`, user.isTestAccount ? 10 : 100, 60 * 60 * 1000, 'You’ve added a lot of images this hour.');
    const [plan, files] = await Promise.all([
      resolveEffectivePlanForUser(ctx, { planId: user.planId, email: user.email, isTestAccount: user.isTestAccount }),
      ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
    ]);
    const { maxFiles, maxStorageMb } = plan.limits;
    const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    if ((maxFiles !== null && files.length >= maxFiles) || (maxStorageMb !== null && bytes >= maxStorageMb * 1024 * 1024)) {
      throw new ConvexError(storageLimitError(plan));
    }
    return await ctx.storage.generateUploadUrl();
  },
});

export const imageUrl = query({
  args: { sessionToken: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, { sessionToken, storageId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const file = await fileOf(ctx, storageId);
    return file?.ownerId === userId ? await ctx.storage.getUrl(storageId) : null;
  },
});

/** Which layer of which design a live card shows. */
function readLink(metaJson?: string): { designId: string; nodeId: string } | null {
  try {
    const m = JSON.parse(metaJson ?? '') as { designId?: unknown; nodeId?: unknown };
    return typeof m.designId === 'string' && typeof m.nodeId === 'string' ? { designId: m.designId, nodeId: m.nodeId } : null;
  } catch {
    return null;
  }
}

/** Stores new pictures for live cards and wakes the cards that show them. */
export const savePictures = mutation({
  args: { sessionToken: v.string(), id: v.string(), pictures: v.array(v.object({ nodeId: v.string(), data: v.string() })) },
  handler: async (ctx, { sessionToken, id, pictures }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await limitWrites(ctx, user);
    const design = await findDesign(ctx, userId, id);
    if (!design) throw new ConvexError('That design is gone.');
    const changed = new Set<string>();
    for (const { nodeId, data } of pictures.slice(0, 20)) {
      assertId(nodeId);
      if (data.length > MAX_PICTURE_CHARS || !PICTURE_RE.test(data)) throw new ConvexError('That picture can’t be used.');
      const row = await ctx.db.query('designPictures')
        .withIndex('by_owner_design_node', (q) => q.eq('ownerId', userId).eq('designId', id).eq('nodeId', nodeId)).unique();
      if (row?.data === data) continue;
      if (row) await ctx.db.patch(row._id, { data });
      else await ctx.db.insert('designPictures', { ownerId: userId, designId: id, nodeId, data });
      changed.add(nodeId);
    }
    if (!changed.size) return;
    const cards = await ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', design.spaceId)).collect();
    for (const card of cards) {
      const link = card.kind === 'design' ? readLink(card.metaJson) : null;
      if (link?.designId === id && changed.has(link.nodeId)) await ctx.db.patch(card._id, { updatedAt: Date.now() });
    }
  },
});

/** The picture for one live card. People in a shared space may see it too, but only through a card in that space. */
export const cardPicture = query({
  args: { sessionToken: v.string(), cardId: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, cardId, spaceId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const memberships = await ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId)).collect();
    const owners = [userId, ...memberships.filter((m) => m.spaceClientId === spaceId).map((m) => m.spaceOwnerId)];
    for (const ownerId of owners) {
      const card = await ctx.db.query('canvasItems').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', cardId)).first();
      if (!card || card.spaceId !== spaceId || card.kind !== 'design') continue;
      const link = readLink(card.metaJson);
      if (!link) return null;
      const design = await findDesign(ctx, ownerId, link.designId);
      // A member could edit a card to point at another design, so only show designs of this very space.
      if (!design || design.spaceId !== spaceId) return null;
      const picture = await ctx.db.query('designPictures')
        .withIndex('by_owner_design_node', (q) => q.eq('ownerId', ownerId).eq('designId', link.designId).eq('nodeId', link.nodeId)).unique();
      return picture?.data ?? null;
    }
    return null;
  },
});
