import { findAccessibleDesign, findDesign, findSharedDesign, mustReachDesign, reachDesign, resolveSpaceAccess } from './designAccess';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireSessionUser, type SessionUser } from './auth';
import { dropExports } from './designExports';
import { addOp, dropLive, liveOf, logAfter, markSaved } from './designLog';
import { collectFontFamilies, deleteFont, planFontSweep } from './fontCleanup';
import { countPhotos, resolveEffectivePlanForUser, storageLimitError } from './plansHelper';
import { enforceRateLimit } from './rateLimit';
import { canUsePhoto } from './sharingRules';
import { branchBytes, branchesOwnedBy, picturesAround, textBytes } from './storageUse';

/*
 * Design files. The document is opaque JSON text split into designParts (each up to 250 KB,
 * up to 6 MB total) and images live in Convex _storage.
 * Access follows the exact same ownership and shared-space rules as notes:
 * the space owner and members of that shared space can list, load, edit, and delete
 * designs in that space; non-members cannot read or modify them.
 */

const MAX_LIST_SCAN = 2000;
const vShareToken = v.optional(v.string());
const vAccess = v.union(v.literal('view'), v.literal('comment'), v.literal('edit'));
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

const partsOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designParts').withIndex('by_owner_design_part', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).collect();

const picturesOf = (ctx: QueryCtx, ownerId: string, designId: string) =>
  ctx.db.query('designPictures').withIndex('by_owner_design_node', (q) => q.eq('ownerId', ownerId).eq('designId', designId)).collect();

const fileOf = (ctx: QueryCtx, storageId: Id<'_storage'>) =>
  ctx.db.query('userFiles').withIndex('by_storageId', (q) => q.eq('storageId', storageId)).first();

export async function resolvePlanForOwner(
  ctx: QueryCtx | MutationCtx,
  ownerId: string,
  caller: SessionUser,
) {
  if (ownerId === caller.userId) {
    return resolveEffectivePlanForUser(ctx, {
      userDocId: caller.userDocId,
      planId: caller.planId,
      email: caller.email,
      isTestAccount: caller.isTestAccount,
    });
  }
  const ownerDoc = await ctx.db.get(ownerId as Id<'users'>);
  return resolveEffectivePlanForUser(ctx, ownerDoc);
}

function countTokensInParsed(parsed: Record<string, unknown>): number {
  const countObj = (val: unknown) =>
    val && typeof val === 'object' && !Array.isArray(val) ? Object.keys(val as Record<string, unknown>).length : 0;
  return (
    countObj(parsed.colors)
    + countObj(parsed.texts)
    + countObj(parsed.numbers)
    + countObj(parsed.shadows)
    + countObj(parsed.booleans)
  );
}

function countTokensInJson(raw: string | undefined): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? countTokensInParsed(parsed as Record<string, unknown>)
      : 0;
  } catch {
    return 0;
  }
}

function countLibraryItemsInJson(raw: string | undefined): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as { items?: unknown };
    return Array.isArray(parsed?.items) ? parsed.items.length : 0;
  } catch {
    return 0;
  }
}

export const list = query({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const access = await resolveSpaceAccess(ctx, userId, spaceId);
    if (!access) return [];
    const rows = await ctx.db
      .query('designs')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .take(MAX_LIST_SCAN);
    // Branches show up in the design they belong to, not next to it.
    return rows.filter((d) => !d.branchOf).map((d) => ({
      id: d.clientId, spaceId: d.spaceId, name: d.name, updatedAt: d.updatedAt, revision: d.revision, preview: d.preview ?? null,
    }));
  },
});

/** Lightweight index of all designs accessible to the caller (owned + shared spaces) for Global Find. */
export const listAll = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const own = await ctx.db
      .query('designs')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .take(250);
    const out = own.filter((d) => !d.branchOf).map((d) => ({ id: d.clientId, spaceId: d.spaceId, name: d.name, updatedAt: d.updatedAt }));
    const seen = new Set(out.map((d) => `${d.spaceId}:${d.id}`));
    const memberships = await ctx.db
      .query('spaceMembers')
      .withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId))
      .collect();
    for (const m of memberships) {
      const sharedRows = await ctx.db
        .query('designs')
        .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('spaceId', m.spaceClientId))
        .take(50);
      for (const d of sharedRows) {
        const key = `${d.spaceId}:${d.clientId}`;
        if (seen.has(key) || d.branchOf) continue;
        seen.add(key);
        out.push({ id: d.clientId, spaceId: d.spaceId, name: d.name, updatedAt: d.updatedAt });
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 250);
  },
});

/** What the full copy doesn't have yet: apply `ops` to it, in this order, to get the design as it is. */
async function logOf(ctx: QueryCtx, ownerId: string, id: string): Promise<{ seq: number; ops: string[]; farewells: string[] }> {
  const live = await liveOf(ctx, ownerId, id);
  if (!live || live.seq <= live.savedSeq) return { seq: live?.seq ?? 0, ops: [], farewells: live?.farewells ?? [] };
  const ops = await logAfter(ctx, ownerId, id, live.savedSeq).take(2000);
  return { seq: ops[ops.length - 1]?.seq ?? live.savedSeq, ops: ops.flatMap((o) => (o.patch === undefined ? [] : [o.patch])), farewells: live.farewells ?? [] };
}

export const load = query({
  args: { sessionToken: v.string(), id: v.string(), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, id, shareToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, id, shareToken, 'view');
    if (!found) return null;
    const { design, spaceOwnerId } = found;
    return {
      spaceId: design.spaceId,
      revision: design.revision,
      ...(design.branchOf ? { branch: { of: design.branchOf, name: design.branchName ?? 'Branch', mergedAt: design.mergedAt ?? null } } : {}),
      parts: (await partsOf(ctx, spaceOwnerId, id)).map((p) => p.data),
      ...await logOf(ctx, spaceOwnerId, id),
    };
  },
});

/** Checks whether a storageId is already referenced by any design inside `spaceId` owned by `spaceOwnerId`. */
async function isImageInSpaceDesigns(
  ctx: QueryCtx,
  spaceOwnerId: string,
  spaceId: string,
  storageId: Id<'_storage'>
): Promise<boolean> {
  const spaceDesigns = await ctx.db
    .query('designs')
    .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', spaceOwnerId).eq('spaceId', spaceId))
    .collect();
  return spaceDesigns.some((d) => d.imageStorageIds.includes(storageId));
}

/** Checks uploads the first time a design uses them, and counts them towards the plan. Returns the ones that are gone. */
export async function claimImages(
  ctx: MutationCtx,
  user: SessionUser,
  spaceOwnerId: string,
  spaceId: string,
  ids: Id<'_storage'>[],
  /** A guest may keep the pictures this design has, not bring in others of the space. */
  only?: Id<'_storage'>[]
): Promise<Id<'_storage'>[]> {
  const missing: Id<'_storage'>[] = [];
  const fresh: { id: Id<'_storage'>; size: number; type: string }[] = [];
  for (const id of ids) {
    const file = await fileOf(ctx, id);
    if (file) {
      const alreadyInSpace = file.ownerId !== user.userId
        ? only ? only.includes(id) : await isImageInSpaceDesigns(ctx, spaceOwnerId, spaceId, id)
        : false;
      if (!canUsePhoto({ fileOwnerId: file.ownerId, userId: user.userId, alreadyInSpace })) {
        throw new ConvexError('That image belongs to another account.');
      }
      continue;
    }
    const meta = await ctx.db.system.get(id);
    if (!meta) missing.push(id);
    else fresh.push({ id, size: meta.size, type: meta.contentType ?? '' });
  }
  if (!fresh.length) return missing;

  const [plan, files] = await Promise.all([
    resolveEffectivePlanForUser(ctx, { userDocId: user.userDocId, planId: user.planId, email: user.email, isTestAccount: user.isTestAccount }),
    ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
  ]);
  const { maxFileSizeKb, maxFiles, maxStorageMb } = plan.limits;
  let count = countPhotos(files);
  let bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, user.userId);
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

/** Deletes images no other design or card uses. */
async function releaseImages(ctx: MutationCtx, spaceOwnerId: string, ids: Id<'_storage'>[], except: string): Promise<void> {
  if (!ids.length) return;
  const designs = await ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', spaceOwnerId)).collect();
  const used = new Set(designs.filter((d) => d.clientId !== except).flatMap((d) => d.imageStorageIds));
  for (const id of ids) {
    if (used.has(id)) continue;
    const card = await ctx.db.query('canvasItems').withIndex('by_storageId', (q) => q.eq('storageId', id)).first();
    const file = await fileOf(ctx, id);
    if (card || !file) continue;
    // Also make sure the file's own owner doesn't still use it in one of their designs (shared-space upload case)
    if (file.ownerId !== spaceOwnerId) {
      const uploaderDesigns = await ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', file.ownerId)).collect();
      if (uploaderDesigns.some((d) => d.imageStorageIds.includes(id))) continue;
    }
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
    shareToken: vShareToken,
    /** Editing together: this copy has every change up to this number, and no others. */
    seq: v.optional(v.number()),
    /** ... and more that was too big to send as a change. Only when nobody was faster. */
    replaces: v.optional(v.string()),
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

    // A guest can change the design the link is for, never make one or move it.
    const access = await resolveSpaceAccess(ctx, userId, args.spaceId);
    const guest = access || !args.shareToken ? null : await mustReachDesign(ctx, userId, args.id, args.shareToken, 'edit');
    if (!access && !guest) throw new ConvexError('Space not found.');
    const targetOwnerId = access?.spaceOwnerId ?? guest!.spaceOwnerId;

    const existing = await findDesign(ctx, targetOwnerId, args.id);
    if (existing && existing.spaceId !== args.spaceId) {
      throw new ConvexError('Space not found.');
    }
    if (!existing && args.base > 0) return { ok: false as const, reason: 'deleted' as const };
    const live = existing ? await liveOf(ctx, targetOwnerId, args.id) : null;
    if (args.seq !== undefined && existing) {
      const last = live?.seq ?? 0;
      if (args.replaces ? args.seq !== last : args.seq > last) return { ok: false as const, reason: 'behind' as const };
      // Someone else already saved this one or a newer one.
      if (!args.replaces && live && !args.preview && args.seq <= live.savedSeq) return { ok: true as const, revision: existing.revision, missing: [] };
    } else if (existing && ((live && live.seq > live.savedSeq) || (existing.revision !== args.base && (!args.previousSaveId || existing.saveId !== args.previousSaveId)))) {
      return { ok: false as const, reason: 'conflict' as const };
    }
    const spaceId = existing?.spaceId ?? args.spaceId;

    const images = [...new Set(args.imageStorageIds)].slice(0, 500);
    const missing = await claimImages(ctx, user, targetOwnerId, spaceId, images, guest ? (existing ? await picturesAround(ctx, existing) : []) : undefined);
    // Pictures of changes that came after this copy are in use too.
    const later = live && args.seq !== undefined ? (await logAfter(ctx, targetOwnerId, args.id, args.seq).take(500)).flatMap((o) => o.images ?? []) : [];
    const imageStorageIds = [...new Set([...images.filter((i) => !missing.includes(i)), ...later])];
    const preview = args.preview && args.preview.length <= MAX_LIST_PICTURE_CHARS && PICTURE_RE.test(args.preview) ? args.preview : existing?.preview;
    const fields = {
      name: args.name.trim().slice(0, 120) || 'Untitled',
      revision: (existing?.revision ?? 0) + 1,
      saveId: args.saveId,
      imageStorageIds,
      fontFamilies: collectFontFamilies(args.parts.join('')),
      preview,
      updatedAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
      await releaseImages(ctx, targetOwnerId, existing.imageStorageIds.filter((i) => !imageStorageIds.includes(i)), args.id);
    } else {
      const ownerPlan = await resolvePlanForOwner(ctx, targetOwnerId, user);
      const maxDesigns = ownerPlan.limits.maxDesigns;
      if (maxDesigns !== null) {
        const own = await ctx.db
          .query('designs')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', targetOwnerId))
          .take(maxDesigns + 1 + (await branchesOwnedBy(ctx, targetOwnerId).take(1000)).length);
        if (own.filter((d) => !d.branchOf).length >= maxDesigns) {
          throw new ConvexError(
            `You’ve reached your ${ownerPlan.name} plan limit of ${maxDesigns} designs. Delete some designs or upgrade your plan.`,
          );
        }
      }
      await ctx.db.insert('designs', { ownerId: targetOwnerId, clientId: args.id, spaceId, createdAt: Date.now(), ...fields });
    }

    const old = await partsOf(ctx, targetOwnerId, args.id);
    // A branch grows by what its own copy grows; the version it started from stays the same.
    if (existing?.branchOf) await ctx.db.patch(existing._id, { branchBytes: Math.max(0, (existing.branchBytes ?? 0) - textBytes(old.map((p) => p.data)) + textBytes(args.parts)) });
    for (let i = 0; i < Math.max(old.length, args.parts.length); i++) {
      if (i >= args.parts.length) await ctx.db.delete(old[i]._id);
      else if (!old[i]) await ctx.db.insert('designParts', { ownerId: targetOwnerId, designId: args.id, part: i, data: args.parts[i] });
      else if (old[i].data !== args.parts[i]) await ctx.db.patch(old[i]._id, { data: args.parts[i] });
    }
    // Whoever has it open reads it again when it was replaced as a whole.
    if (args.seq === undefined || args.replaces) { if (live || args.replaces) await addOp(ctx, targetOwnerId, args.id, live, { clientId: args.replaces ?? 'save', opId: args.saveId }); } else await markSaved(ctx, live, args.seq);
    return { ok: true as const, revision: fields.revision, missing };
  },
});

export async function deleteDesign(ctx: MutationCtx, ownerId: string, clientId: string): Promise<void> {
  const design = await findDesign(ctx, ownerId, clientId);
  if (!design) return;
  // Each branch goes by itself right after: twenty big ones are more than one transaction can hold.
  if (!design.branchOf) for (const b of await ctx.db.query('designs').withIndex('by_owner_branchOf', (q) => q.eq('ownerId', ownerId).eq('branchOf', clientId)).collect()) await ctx.scheduler.runAfter(0, internal.designBranches.purge, { ownerId, id: b.clientId });
  for (const row of await ctx.db.query('designBranchBases').withIndex('by_owner_design_part', (q) => q.eq('ownerId', ownerId).eq('designId', clientId)).collect()) await ctx.db.delete(row._id);
  const parts = await partsOf(ctx, ownerId, clientId);
  const fonts = design.fontFamilies ?? collectFontFamilies(parts.map((p) => p.data).join(''));
  for (const row of parts) await ctx.db.delete(row._id);
  for (const row of await picturesOf(ctx, ownerId, clientId)) await ctx.db.delete(row._id);
  const versions = await ctx.db
    .query('designVersions')
    .withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', clientId))
    .collect();
  for (const row of versions) await ctx.db.delete(row._id);
  const comments = await ctx.db
    .query('designComments')
    .withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', clientId))
    .collect();
  for (const row of comments) await ctx.db.delete(row._id);
  const shares = await ctx.db
    .query('designShares')
    .withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', clientId))
    .collect();
  for (const row of shares) await ctx.db.delete(row._id);
  await dropExports(ctx, ownerId, clientId);
  await dropLive(ctx, ownerId, clientId);
  await ctx.db.delete(design._id);
  // Links from tasks, notes and cards would lead nowhere.
  const links = await Promise.all([
    ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', ownerId).eq('fromId', clientId)).collect(),
    ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', ownerId).eq('toId', clientId)).collect(),
  ]);
  for (const link of links.flat()) await ctx.db.delete(link._id);
  await releaseImages(ctx, ownerId, design.imageStorageIds, clientId);
  if (fonts.length) await planFontSweep(ctx, ownerId, design.spaceId, fonts);
}

export async function deleteDesignsForSpace(ctx: MutationCtx, ownerId: string, spaceId: string): Promise<void> {
  // Fonts first: deleting a design would otherwise plan a check of fonts that are going anyway.
  const spaceFonts = await ctx.db
    .query('spaceFonts')
    .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
    .collect();
  for (const font of spaceFonts) await deleteFont(ctx, font);
  const designs = await ctx.db.query('designs').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId)).collect();
  for (const d of designs) if (!d.branchOf) await deleteDesign(ctx, ownerId, d.clientId);
  const spaceSystem = await ctx.db
    .query('spaceDesignSystems')
    .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
    .collect();
  for (const row of spaceSystem) await ctx.db.delete(row._id);
}

export const remove = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await findAccessibleDesign(ctx, user.userId, id);
    if (!found) return;
    await deleteDesign(ctx, found.spaceOwnerId, id);
  },
});

export const uploadUrl = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `design-upload:${user.userId}`, user.isTestAccount ? 10 : 100, 60 * 60 * 1000, 'You’ve added a lot of images this hour.');
    const [plan, files] = await Promise.all([
      resolveEffectivePlanForUser(ctx, { userDocId: user.userDocId, planId: user.planId, email: user.email, isTestAccount: user.isTestAccount }),
      ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
    ]);
    const { maxFiles, maxStorageMb } = plan.limits;
    const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, user.userId);
    if ((maxFiles !== null && countPhotos(files) >= maxFiles) || (maxStorageMb !== null && bytes >= maxStorageMb * 1024 * 1024)) {
      throw new ConvexError(storageLimitError(plan));
    }
    return await ctx.storage.generateUploadUrl();
  },
});

export const imageUrl = query({
  args: { sessionToken: v.string(), storageId: v.id('_storage'), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, storageId, shareToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const file = await fileOf(ctx, storageId);
    if (!file) return null;
    if (file.ownerId === userId) return await ctx.storage.getUrl(storageId);
    // Allow reading images belonging to a shared space the caller belongs to (or owned by caller where a collaborator uploaded it)
    const ownDesigns = await ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect();
    if (ownDesigns.some((d) => d.imageStorageIds.includes(storageId))) {
      return await ctx.storage.getUrl(storageId);
    }
    const memberships = await ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId)).collect();
    for (const m of memberships) {
      if (await isImageInSpaceDesigns(ctx, m.spaceOwnerId, m.spaceClientId, storageId)) {
        return await ctx.storage.getUrl(storageId);
      }
    }
    const shared = shareToken ? await findSharedDesign(ctx, shareToken) : null;
    if (!shared) return null;
    // Someone who may edit also opens its branches.
    const pictures = shared.access === 'edit' ? await picturesAround(ctx, shared.design) : shared.design.imageStorageIds;
    return pictures.includes(storageId) ? await ctx.storage.getUrl(storageId) : null;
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
    await limitWrites(ctx, user);
    const found = await findAccessibleDesign(ctx, user.userId, id);
    if (!found) throw new ConvexError('That design is gone.');
    const { design, spaceOwnerId } = found;
    const changed = new Set<string>();
    for (const { nodeId, data } of pictures.slice(0, 20)) {
      assertId(nodeId);
      if (data.length > MAX_PICTURE_CHARS || !PICTURE_RE.test(data)) throw new ConvexError('That picture can’t be used.');
      const row = await ctx.db.query('designPictures')
        .withIndex('by_owner_design_node', (q) => q.eq('ownerId', spaceOwnerId).eq('designId', id).eq('nodeId', nodeId)).unique();
      if (row?.data === data) continue;
      if (row) await ctx.db.patch(row._id, { data });
      else await ctx.db.insert('designPictures', { ownerId: spaceOwnerId, designId: id, nodeId, data });
      changed.add(nodeId);
    }
    if (!changed.size) return;
    const cards = await ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', spaceOwnerId).eq('spaceId', design.spaceId)).collect();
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

const MAX_TOKENS_CHARS = 250_000;

/** Reads the per-space Design System tokens for a space owned by or shared with the caller. */
export const getSpaceTokens = query({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const access = await resolveSpaceAccess(ctx, userId, spaceId);
    if (!access) return null;
    const row = await ctx.db
      .query('spaceDesignSystems')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .unique();
    if (!row) return null;
    return { revision: row.revision, tokensJson: row.tokensJson, updatedAt: row.updatedAt };
  },
});

/** Saves/updates the per-space Design System tokens (strictly scoped by ownerId + shared-space membership). */
export const saveSpaceTokens = mutation({
  args: { sessionToken: v.string(), spaceId: v.string(), tokensJson: v.string() },
  handler: async (ctx, { sessionToken, spaceId, tokensJson }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    assertId(spaceId);
    const access = await resolveSpaceAccess(ctx, user.userId, spaceId);
    if (!access) throw new ConvexError('You do not have access to this space.');
    if (tokensJson.length > MAX_TOKENS_CHARS) throw new ConvexError('Design System tokens are too large.');
    let parsed: unknown;
    try {
      parsed = JSON.parse(tokensJson);
    } catch {
      throw new ConvexError('Invalid design tokens payload.');
    }
    if (
      !parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || typeof (parsed as Record<string, unknown>).modes !== 'object'
      || typeof (parsed as Record<string, unknown>).colors !== 'object'
      || typeof (parsed as Record<string, unknown>).texts !== 'object'
    ) {
      throw new ConvexError('Invalid design tokens structure.');
    }
    const existing = await ctx.db
      .query('spaceDesignSystems')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .unique();
    const ownerPlan = await resolvePlanForOwner(ctx, access.spaceOwnerId, user);
    if (!existing && ownerPlan.limits.maxDesignSystems !== null) {
      const allSystems = await ctx.db
        .query('spaceDesignSystems')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', access.spaceOwnerId))
        .take(ownerPlan.limits.maxDesignSystems + 1);
      if (allSystems.length >= ownerPlan.limits.maxDesignSystems) {
        throw new ConvexError(
          `You’ve reached your ${ownerPlan.name} plan limit of ${ownerPlan.limits.maxDesignSystems} design systems. Upgrade your plan to add more.`,
        );
      }
    }
    if (ownerPlan.limits.maxDesignTokens !== null) {
      const nextTokenCount = countTokensInParsed(parsed as Record<string, unknown>);
      const prevTokenCount = countTokensInJson(existing?.tokensJson);
      if (nextTokenCount > ownerPlan.limits.maxDesignTokens && nextTokenCount > prevTokenCount) {
        throw new ConvexError(
          `You’ve reached your ${ownerPlan.name} plan limit of ${ownerPlan.limits.maxDesignTokens} design tokens per space. Remove unused tokens or upgrade your plan.`,
        );
      }
    }
    const updatedAt = Date.now();
    const revision = (existing?.revision ?? 0) + 1;
    if (existing) {
      await ctx.db.patch(existing._id, { tokensJson, revision, updatedAt });
    } else {
      await ctx.db.insert('spaceDesignSystems', {
        ownerId: access.spaceOwnerId,
        spaceId,
        revision,
        tokensJson,
        updatedAt,
      });
    }
    return { revision, updatedAt };
  },
});

const MAX_LIBRARY_CHARS = 500_000;
const MAX_VERSION_CHARS = 750_000;
const MAX_VERSIONS_PER_DESIGN = 20;

/** Reads the Space's shared Component Library (owner & shared-space members). */
export const getSpaceLibrary = query({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const access = await resolveSpaceAccess(ctx, userId, spaceId);
    if (!access) return null;
    const row = await ctx.db
      .query('spaceDesignSystems')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .unique();
    if (!row?.libraryJson) return null;
    return { revision: row.libraryRevision ?? 1, libraryJson: row.libraryJson, updatedAt: row.updatedAt };
  },
});

/** Publishes components from a design into the Space's shared Component Library. */
export const saveSpaceLibrary = mutation({
  args: { sessionToken: v.string(), spaceId: v.string(), libraryJson: v.string() },
  handler: async (ctx, { sessionToken, spaceId, libraryJson }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    assertId(spaceId);
    const access = await resolveSpaceAccess(ctx, user.userId, spaceId);
    if (!access) throw new ConvexError('You do not have access to this space.');
    if (libraryJson.length > MAX_LIBRARY_CHARS) throw new ConvexError('Component library is too large.');
    let parsed: unknown;
    try { parsed = JSON.parse(libraryJson); } catch { throw new ConvexError('Invalid component library payload.'); }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { items?: unknown }).items)) {
      throw new ConvexError('Invalid component library structure.');
    }
    const existing = await ctx.db
      .query('spaceDesignSystems')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .unique();
    const ownerPlan = await resolvePlanForOwner(ctx, access.spaceOwnerId, user);
    if (!existing && ownerPlan.limits.maxDesignSystems !== null) {
      const allSystems = await ctx.db
        .query('spaceDesignSystems')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', access.spaceOwnerId))
        .take(ownerPlan.limits.maxDesignSystems + 1);
      if (allSystems.length >= ownerPlan.limits.maxDesignSystems) {
        throw new ConvexError(
          `You’ve reached your ${ownerPlan.name} plan limit of ${ownerPlan.limits.maxDesignSystems} design systems. Upgrade your plan to add more.`,
        );
      }
    }
    if (ownerPlan.limits.maxLibraryComponents !== null) {
      const nextCount = (parsed as { items: unknown[] }).items.length;
      const prevCount = countLibraryItemsInJson(existing?.libraryJson);
      if (nextCount > ownerPlan.limits.maxLibraryComponents && nextCount > prevCount) {
        throw new ConvexError(
          `You’ve reached your ${ownerPlan.name} plan limit of ${ownerPlan.limits.maxLibraryComponents} library components per space. Remove unused components or upgrade your plan.`,
        );
      }
    }
    const updatedAt = Date.now();
    const libraryRevision = (existing?.libraryRevision ?? 0) + 1;
    if (existing) {
      await ctx.db.patch(existing._id, { libraryJson, libraryRevision, updatedAt });
    } else {
      await ctx.db.insert('spaceDesignSystems', {
        ownerId: access.spaceOwnerId,
        spaceId,
        revision: 0,
        tokensJson: JSON.stringify({ modes: { base: { id: 'base', name: 'Light', order: 'V' } }, colors: {}, texts: {}, numbers: {}, shadows: {} }),
        libraryJson,
        libraryRevision,
        updatedAt,
      });
    }
    return { revision: libraryRevision, updatedAt };
  },
});

/** Lists named version history entries for a design (metadata only, newest first). */
export const listVersions = query({
  args: { sessionToken: v.string(), designId: v.string() },
  handler: async (ctx, { sessionToken, designId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await findAccessibleDesign(ctx, userId, designId);
    if (!found) return [];
    const rows = await ctx.db
      .query('designVersions')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .collect();
    return rows
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({ id: String(r._id), name: r.name, createdByName: r.createdByName ?? '', createdAt: r.createdAt }));
  },
});

/** Saves a named version snapshot for a design (prunes oldest beyond 20). */
export const saveVersion = mutation({
  args: { sessionToken: v.string(), designId: v.string(), name: v.string(), docJson: v.string() },
  handler: async (ctx, { sessionToken, designId, name, docJson }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await findAccessibleDesign(ctx, user.userId, designId);
    if (!found) throw new ConvexError('That design is gone.');
    if (docJson.length > MAX_VERSION_CHARS) throw new ConvexError('This design snapshot is too large for version history.');
    const cleanName = name.trim().slice(0, 80) || 'Snapshot';
    const createdAt = Date.now();
    const id = await ctx.db.insert('designVersions', {
      ownerId: found.spaceOwnerId,
      designId,
      name: cleanName,
      docJson,
      fontFamilies: collectFontFamilies(docJson),
      createdByName: user.name,
      createdAt,
    });
    const all = await ctx.db
      .query('designVersions')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .collect();
    if (all.length > MAX_VERSIONS_PER_DESIGN) {
      const oldest = all.sort((a, b) => a.createdAt - b.createdAt).slice(0, all.length - MAX_VERSIONS_PER_DESIGN);
      for (const row of oldest) await ctx.db.delete(row._id);
    }
    return { id: String(id), name: cleanName, createdByName: user.name, createdAt };
  },
});

/** Loads the packed JSON of one saved version snapshot. */
export const loadVersion = query({
  args: { sessionToken: v.string(), designId: v.string(), versionId: v.id('designVersions') },
  handler: async (ctx, { sessionToken, designId, versionId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await findAccessibleDesign(ctx, userId, designId);
    if (!found) return null;
    const row = await ctx.db.get(versionId);
    if (!row || row.ownerId !== found.spaceOwnerId || row.designId !== designId) return null;
    return { id: String(row._id), name: row.name, docJson: row.docJson, createdAt: row.createdAt };
  },
});

/** Deletes one saved version snapshot. */
export const deleteVersion = mutation({
  args: { sessionToken: v.string(), designId: v.string(), versionId: v.id('designVersions') },
  handler: async (ctx, { sessionToken, designId, versionId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await findAccessibleDesign(ctx, user.userId, designId);
    if (!found) return;
    const row = await ctx.db.get(versionId);
    if (!row || row.ownerId !== found.spaceOwnerId || row.designId !== designId) return;
    await ctx.db.delete(versionId);
  },
});

const MAX_COMMENTS_PER_DESIGN = 200;

/** Lists pinned canvas comments for a design (owner & shared-space members). */
export const listComments = query({
  args: { sessionToken: v.string(), designId: v.string(), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, designId, shareToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await reachDesign(ctx, userId, designId, shareToken, 'comment');
    if (!found) return [];
    const rows = await ctx.db
      .query('designComments')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .collect();
    return rows
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((r) => ({
        id: String(r._id),
        pageId: r.pageId,
        x: r.x,
        y: r.y,
        text: r.text,
        authorName: r.authorName,
        resolved: r.resolved,
        canRemove: !found.guest || r.authorUserId === userId,
        replies: r.replies.map((rep) => ({ id: rep.id, text: rep.text, authorName: rep.authorName, createdAt: rep.createdAt })),
        createdAt: r.createdAt,
      }));
  },
});

/** Pins a new comment thread on the design canvas. */
export const addComment = mutation({
  args: { sessionToken: v.string(), designId: v.string(), pageId: v.string(), x: v.number(), y: v.number(), text: v.string(), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, designId, pageId, x, y, text, shareToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await mustReachDesign(ctx, user.userId, designId, shareToken, 'comment');
    const clean = text.trim().slice(0, 1000);
    if (!clean) throw new ConvexError('Comment cannot be empty.');
    const existing = await ctx.db
      .query('designComments')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .collect();
    if (existing.length >= MAX_COMMENTS_PER_DESIGN) throw new ConvexError('Too many comments on this design.');
    const createdAt = Date.now();
    const id = await ctx.db.insert('designComments', {
      ownerId: found.spaceOwnerId,
      designId,
      pageId: pageId.slice(0, 64),
      x: Math.round(x),
      y: Math.round(y),
      text: clean,
      authorName: user.name,
      authorUserId: user.userId,
      resolved: false,
      replies: [],
      createdAt,
    });
    return { id: String(id), pageId, x: Math.round(x), y: Math.round(y), text: clean, authorName: user.name, resolved: false, replies: [], createdAt };
  },
});

/** Adds a reply to an existing comment thread. */
export const replyComment = mutation({
  args: { sessionToken: v.string(), designId: v.string(), commentId: v.id('designComments'), text: v.string(), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, designId, commentId, text, shareToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await mustReachDesign(ctx, user.userId, designId, shareToken, 'comment');
    const row = await ctx.db.get(commentId);
    if (!row || row.ownerId !== found.spaceOwnerId || row.designId !== designId) throw new ConvexError('Comment not found.');
    const clean = text.trim().slice(0, 1000);
    if (!clean) throw new ConvexError('Reply cannot be empty.');
    const reply = { id: `${Date.now().toString(36)}-${row.replies.length}`, text: clean, authorName: user.name, authorUserId: user.userId, createdAt: Date.now() };
    await ctx.db.patch(commentId, { replies: [...row.replies.slice(-49), reply], resolved: false });
    return { id: reply.id, text: reply.text, authorName: reply.authorName, createdAt: reply.createdAt };
  },
});

/** Toggles resolved state of a comment thread. */
export const resolveComment = mutation({
  args: { sessionToken: v.string(), designId: v.string(), commentId: v.id('designComments'), resolved: v.boolean(), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, designId, commentId, resolved, shareToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await mustReachDesign(ctx, user.userId, designId, shareToken, 'comment');
    const row = await ctx.db.get(commentId);
    if (!row || row.ownerId !== found.spaceOwnerId || row.designId !== designId) return;
    await ctx.db.patch(commentId, { resolved });
  },
});

/** Deletes a comment thread from a design. */
export const deleteComment = mutation({
  args: { sessionToken: v.string(), designId: v.string(), commentId: v.id('designComments'), shareToken: vShareToken },
  handler: async (ctx, { sessionToken, designId, commentId, shareToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await mustReachDesign(ctx, user.userId, designId, shareToken, 'comment');
    const row = await ctx.db.get(commentId);
    if (!row || row.ownerId !== found.spaceOwnerId || row.designId !== designId) return;
    // Through the link people can only take back what they wrote.
    if (found.guest && row.authorUserId !== user.userId) throw new ConvexError('You can only delete your own comments.');
    await ctx.db.delete(commentId);
  },
});

function generateShareToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63] + alphabet[(n >> 6) & 63] + alphabet[n & 63];
  }
  return out;
}

/** Reads the active public share link for a design (owner or shared-space member). */
export const getShareLink = query({
  args: { sessionToken: v.string(), designId: v.string() },
  handler: async (ctx, { sessionToken, designId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const found = await findAccessibleDesign(ctx, userId, designId);
    if (!found) return null;
    const row = await ctx.db
      .query('designShares')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .first();
    if (!row) return null;
    return { token: row.token, mode: row.mode, access: row.access ?? 'view', updatedAt: row.updatedAt };
  },
});

/** Creates or updates the share link of a design, and what people may do with it. */
export const createOrUpdateShareLink = mutation({
  args: { sessionToken: v.string(), designId: v.string(), mode: v.union(v.literal('design'), v.literal('prototype')), access: v.optional(vAccess) },
  handler: async (ctx, { sessionToken, designId, mode, access: wanted }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await findAccessibleDesign(ctx, user.userId, designId);
    if (!found) throw new ConvexError('That design is gone.');
    const existing = await ctx.db
      .query('designShares')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .first();
    const now = Date.now();
    if (existing) {
      const access = wanted ?? existing.access ?? 'view';
      await ctx.db.patch(existing._id, { mode, access, updatedAt: now });
      return { token: existing.token, mode, access, updatedAt: now };
    }
    const token = generateShareToken();
    await ctx.db.insert('designShares', {
      token,
      ownerId: found.spaceOwnerId,
      designId,
      spaceId: found.design.spaceId,
      mode,
      access: wanted ?? 'view',
      createdAt: now,
      updatedAt: now,
    });
    return { token, mode, access: wanted ?? 'view', updatedAt: now };
  },
});

/** Revokes any active public share link for a design. */
export const revokeShareLink = mutation({
  args: { sessionToken: v.string(), designId: v.string() },
  handler: async (ctx, { sessionToken, designId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const found = await findAccessibleDesign(ctx, user.userId, designId);
    if (!found) return;
    const rows = await ctx.db
      .query('designShares')
      .withIndex('by_owner_design', (q) => q.eq('ownerId', found.spaceOwnerId).eq('designId', designId))
      .collect();
    for (const row of rows) await ctx.db.delete(row._id);
  },
});

/** Public read-only viewer query by opaque share token. Returns ONLY design document + its own image URLs. */
export const getPublicSharedDesign = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const found = await findSharedDesign(ctx, token);
    if (!found) return null;
    const { share, design, access } = found;
    const parts = (await partsOf(ctx, share.ownerId, share.designId)).map((p) => p.data);
    const imageUrls: Record<string, string> = {};
    for (const storageId of design.imageStorageIds) {
      const url = await ctx.storage.getUrl(storageId);
      if (url) imageUrls[String(storageId)] = url;
    }
    return {
      id: design.clientId,
      name: design.name,
      mode: share.mode,
      access,
      updatedAt: design.updatedAt,
      parts,
      ops: (await logOf(ctx, share.ownerId, share.designId)).ops,
      imageUrls,
    };
  },
});

/** Lists owned designs and space design systems for workspace backup export (never includes shared-space designs owned by others). */
export const listOwnedForBackup = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const [designs, systems, fonts] = await Promise.all([
      ctx.db.query('designs').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).take(MAX_LIST_SCAN),
      ctx.db.query('spaceDesignSystems').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('spaceFonts').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ]);
    const customFonts = await Promise.all(
      fonts.map(async (f) => ({
        id: f.clientId,
        spaceId: f.spaceId,
        family: f.family,
        format: f.format,
        sizeBytes: f.sizeBytes,
        url: (await ctx.storage.getUrl(f.storageId)) ?? undefined,
        createdAt: f.createdAt,
      })),
    );
    return {
      designs: designs.filter((d) => !d.branchOf).map((d) => ({
        id: d.clientId,
        spaceId: d.spaceId,
        name: d.name,
        preview: d.preview ?? null,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        imageStorageIds: d.imageStorageIds,
      })),
      designSystems: systems.map((s) => ({
        spaceId: s.spaceId,
        tokensJson: s.tokensJson,
        ...(s.libraryJson ? { libraryJson: s.libraryJson } : {}),
        updatedAt: s.updatedAt,
      })),
      customFonts,
    };
  },
});

/** Exports one owned design with its versions, comments, pictures, image URLs, and share-link settings (NEVER share tokens). */
export const exportDesignForBackup = query({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const design = await findDesign(ctx, userId, id);
    if (!design) return null;
    const [parts, versions, comments, pictures, share] = await Promise.all([
      partsOf(ctx, userId, id),
      ctx.db.query('designVersions').withIndex('by_owner_design', (q) => q.eq('ownerId', userId).eq('designId', id)).collect(),
      ctx.db.query('designComments').withIndex('by_owner_design', (q) => q.eq('ownerId', userId).eq('designId', id)).collect(),
      picturesOf(ctx, userId, id),
      ctx.db.query('designShares').withIndex('by_owner_design', (q) => q.eq('ownerId', userId).eq('designId', id)).first(),
    ]);
    const imageUrls: Record<string, string> = {};
    for (const storageId of design.imageStorageIds) {
      const url = await ctx.storage.getUrl(storageId);
      if (url) imageUrls[String(storageId)] = url;
    }
    return {
      id: design.clientId,
      spaceId: design.spaceId,
      name: design.name,
      preview: design.preview ?? null,
      createdAt: design.createdAt,
      updatedAt: design.updatedAt,
      parts: parts.sort((a, b) => a.part - b.part).map((p) => p.data),
      ops: (await logOf(ctx, userId, id)).ops,
      versions: versions
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((ver) => ({
          name: ver.name,
          docJson: ver.docJson,
          ...(ver.createdByName ? { createdByName: ver.createdByName } : {}),
          createdAt: ver.createdAt,
        })),
      comments: comments
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((c) => ({
          pageId: c.pageId,
          x: c.x,
          y: c.y,
          text: c.text,
          authorName: c.authorName,
          resolved: c.resolved,
          replies: c.replies.map((r) => ({ id: r.id, text: r.text, authorName: r.authorName, createdAt: r.createdAt })),
          createdAt: c.createdAt,
        })),
      pictures: pictures.map((p) => ({ nodeId: p.nodeId, data: p.data })),
      shareSettings: share ? { enabled: true as const, mode: share.mode } : undefined,
      imageUrls,
    };
  },
});

/** Restores one owned design from a workspace backup (documents, versions, comments, pictures, and share settings with fresh token). */
export const restoreDesignFromBackup = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    name: v.string(),
    parts: v.array(v.string()),
    imageStorageIds: v.array(v.id('_storage')),
    preview: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    versions: v.optional(
      v.array(
        v.object({
          name: v.string(),
          docJson: v.string(),
          createdByName: v.optional(v.string()),
          createdAt: v.number(),
        }),
      ),
    ),
    comments: v.optional(
      v.array(
        v.object({
          pageId: v.string(),
          x: v.number(),
          y: v.number(),
          text: v.string(),
          authorName: v.string(),
          resolved: v.boolean(),
          replies: v.array(
            v.object({
              id: v.string(),
              text: v.string(),
              authorName: v.string(),
              createdAt: v.number(),
            }),
          ),
          createdAt: v.number(),
        }),
      ),
    ),
    pictures: v.optional(v.array(v.object({ nodeId: v.string(), data: v.string() }))),
    shareSettings: v.optional(
      v.object({
        enabled: v.boolean(),
        mode: v.union(v.literal('design'), v.literal('prototype')),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await limitWrites(ctx, user);
    assertId(args.id);
    assertId(args.spaceId);
    if (args.parts.some((p) => p.length > MAX_PART_CHARS) || args.parts.reduce((n, p) => n + p.length, 0) > MAX_DESIGN_CHARS) {
      throw new ConvexError('Design is too large to restore.');
    }

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Space not found.');

    const existing = await findDesign(ctx, userId, args.id);
    const images = [...new Set(args.imageStorageIds)].slice(0, 500);
    const missing = await claimImages(ctx, user, userId, args.spaceId, images);
    const imageStorageIds = images.filter((i) => !missing.includes(i));
    const preview =
      args.preview && args.preview.length <= MAX_LIST_PICTURE_CHARS && PICTURE_RE.test(args.preview)
        ? args.preview
        : existing?.preview;
    const now = Date.now();
    const fields = {
      spaceId: args.spaceId,
      name: args.name.trim().slice(0, 120) || 'Untitled',
      revision: (existing?.revision ?? 0) + 1,
      saveId: `restore-${now.toString(36)}`,
      imageStorageIds,
      fontFamilies: collectFontFamilies(args.parts.join('')),
      preview,
      updatedAt: args.updatedAt && Number.isFinite(args.updatedAt) ? args.updatedAt : now,
    };

    const live = existing ? await liveOf(ctx, userId, args.id) : null;
    if (live) await addOp(ctx, userId, args.id, live, { clientId: 'restore', opId: `restore-${now}` });
    if (existing) {
      await ctx.db.patch(existing._id, fields);
      await releaseImages(ctx, userId, existing.imageStorageIds.filter((i) => !imageStorageIds.includes(i)), args.id);
    } else {
      const ownerPlan = await resolvePlanForOwner(ctx, userId, user);
      const maxDesigns = ownerPlan.limits.maxDesigns;
      if (maxDesigns !== null) {
        const own = await ctx.db
          .query('designs')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .take(maxDesigns + 1 + (await branchesOwnedBy(ctx, userId).take(1000)).length);
        if (own.filter((d) => !d.branchOf).length >= maxDesigns) {
          throw new ConvexError(
            `You’ve reached your ${ownerPlan.name} plan limit of ${maxDesigns} designs. Delete some designs or upgrade your plan.`,
          );
        }
      }
      await ctx.db.insert('designs', {
        ownerId: userId,
        clientId: args.id,
        createdAt: args.createdAt && Number.isFinite(args.createdAt) ? args.createdAt : now,
        ...fields,
      });
    }

    const oldParts = await partsOf(ctx, userId, args.id);
    for (let i = 0; i < Math.max(oldParts.length, args.parts.length); i++) {
      if (i >= args.parts.length) await ctx.db.delete(oldParts[i]._id);
      else if (!oldParts[i]) await ctx.db.insert('designParts', { ownerId: userId, designId: args.id, part: i, data: args.parts[i] });
      else if (oldParts[i].data !== args.parts[i]) await ctx.db.patch(oldParts[i]._id, { data: args.parts[i] });
    }

    if (args.pictures) {
      const oldPics = await picturesOf(ctx, userId, args.id);
      for (const row of oldPics) await ctx.db.delete(row._id);
      for (const pic of args.pictures.slice(0, 20)) {
        if (!pic.nodeId || pic.nodeId.length > 64) continue;
        if (pic.data.length > MAX_PICTURE_CHARS || !PICTURE_RE.test(pic.data)) continue;
        await ctx.db.insert('designPictures', { ownerId: userId, designId: args.id, nodeId: pic.nodeId, data: pic.data });
      }
    }

    if (args.versions) {
      const oldVers = await ctx.db
        .query('designVersions')
        .withIndex('by_owner_design', (q) => q.eq('ownerId', userId).eq('designId', args.id))
        .collect();
      for (const row of oldVers) await ctx.db.delete(row._id);
      const validVers = args.versions
        .filter((ver) => ver.docJson.length <= MAX_VERSION_CHARS)
        .slice(-MAX_VERSIONS_PER_DESIGN);
      for (const ver of validVers) {
        await ctx.db.insert('designVersions', {
          ownerId: userId,
          designId: args.id,
          name: ver.name.trim().slice(0, 80) || 'Snapshot',
          docJson: ver.docJson,
          fontFamilies: collectFontFamilies(ver.docJson),
          createdByName: ver.createdByName?.slice(0, 80) || user.name,
          createdAt: Number.isFinite(ver.createdAt) ? ver.createdAt : now,
        });
      }
    }

    if (args.comments) {
      const oldComments = await ctx.db
        .query('designComments')
        .withIndex('by_owner_design', (q) => q.eq('ownerId', userId).eq('designId', args.id))
        .collect();
      for (const row of oldComments) await ctx.db.delete(row._id);
      for (const c of args.comments.slice(0, MAX_COMMENTS_PER_DESIGN)) {
        const clean = c.text.trim().slice(0, 1000);
        if (!clean) continue;
        await ctx.db.insert('designComments', {
          ownerId: userId,
          designId: args.id,
          pageId: c.pageId.slice(0, 64),
          x: Math.round(c.x),
          y: Math.round(c.y),
          text: clean,
          authorName: c.authorName.trim().slice(0, 80) || user.name,
          authorUserId: userId,
          resolved: Boolean(c.resolved),
          replies: c.replies.slice(-50).map((r, idx) => ({
            id: r.id.slice(0, 64) || `r-${idx}`,
            text: r.text.trim().slice(0, 1000),
            authorName: r.authorName.trim().slice(0, 80) || user.name,
            authorUserId: userId,
            createdAt: Number.isFinite(r.createdAt) ? r.createdAt : now,
          })),
          createdAt: Number.isFinite(c.createdAt) ? c.createdAt : now,
        });
      }
    }

    if (args.shareSettings) {
      const existingShares = await ctx.db
        .query('designShares')
        .withIndex('by_owner_design', (q) => q.eq('ownerId', userId).eq('designId', args.id))
        .collect();
      if (args.shareSettings.enabled) {
        if (existingShares.length > 0) {
          await ctx.db.patch(existingShares[0]._id, { mode: args.shareSettings.mode, spaceId: args.spaceId, updatedAt: now });
          for (const extra of existingShares.slice(1)) await ctx.db.delete(extra._id);
        } else {
          await ctx.db.insert('designShares', {
            token: generateShareToken(),
            ownerId: userId,
            designId: args.id,
            spaceId: args.spaceId,
            mode: args.shareSettings.mode,
            createdAt: now,
            updatedAt: now,
          });
        }
      } else {
        for (const row of existingShares) await ctx.db.delete(row._id);
      }
    }

    return { ok: true as const, revision: fields.revision, missing };
  },
});

// ---------------------------------------------------------------- custom templates (4.08)

const MAX_TEMPLATE_BYTES = 1_500_000;

export const listTemplates = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const rows = await ctx.db
      .query('designTemplates')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId))
      .collect();
    return rows
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => ({
        id: r.clientId,
        name: r.name,
        width: r.width,
        height: r.height,
        payloadJson: r.payloadJson,
        preview: r.preview,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }));
  },
});

export const saveTemplate = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    name: v.string(),
    width: v.number(),
    height: v.number(),
    payloadJson: v.string(),
    preview: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const cleanId = args.id.trim().slice(0, 64);
    if (!cleanId) throw new ConvexError('Invalid template id.');
    if (args.payloadJson.length > MAX_TEMPLATE_BYTES) {
      throw new ConvexError('This template is too large to save.');
    }
    const cleanName = args.name.trim().slice(0, 80) || 'Template';
    const preview = args.preview && args.preview.length <= 200_000 && /^data:image\/(webp|png|jpeg);base64,/.test(args.preview)
      ? args.preview
      : undefined;
    const now = Date.now();

    const existing = await ctx.db
      .query('designTemplates')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', user.userId).eq('clientId', cleanId))
      .first();

    if (!existing) {
      const [plan, allTemplates] = await Promise.all([
        resolveEffectivePlanForUser(ctx, {
          userDocId: user.userDocId,
          planId: user.planId,
          email: user.email,
          isTestAccount: user.isTestAccount,
        }),
        ctx.db.query('designTemplates').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
      ]);
      const cap = plan.limits.maxTemplates;
      if (cap !== null && cap !== undefined && allTemplates.length >= cap) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${cap} templates. Delete a template or upgrade your plan.`
        );
      }
      await ctx.db.insert('designTemplates', {
        ownerId: user.userId,
        clientId: cleanId,
        name: cleanName,
        width: Math.max(1, Math.round(args.width)),
        height: Math.max(1, Math.round(args.height)),
        payloadJson: args.payloadJson,
        fontFamilies: collectFontFamilies(args.payloadJson),
        ...(preview ? { preview } : {}),
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(existing._id, {
        name: cleanName,
        width: Math.max(1, Math.round(args.width)),
        height: Math.max(1, Math.round(args.height)),
        payloadJson: args.payloadJson,
        fontFamilies: collectFontFamilies(args.payloadJson),
        ...(preview ? { preview } : {}),
        updatedAt: now,
      });
    }

    return { ok: true as const, id: cleanId, name: cleanName, updatedAt: now };
  },
});

export const renameTemplate = mutation({
  args: { sessionToken: v.string(), id: v.string(), name: v.string() },
  handler: async (ctx, { sessionToken, id, name }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const existing = await ctx.db
      .query('designTemplates')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', user.userId).eq('clientId', id))
      .first();
    if (!existing) throw new ConvexError('Template not found.');
    const cleanName = name.trim().slice(0, 80) || existing.name;
    const now = Date.now();
    await ctx.db.patch(existing._id, { name: cleanName, updatedAt: now });
    return { ok: true as const, id, name: cleanName, updatedAt: now };
  },
});

export const deleteTemplate = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const existing = await ctx.db
      .query('designTemplates')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', user.userId).eq('clientId', id))
      .first();
    if (existing) await ctx.db.delete(existing._id);
    return { ok: true as const };
  },
});

const FONT_MIME: Record<'woff2' | 'ttf' | 'otf', string> = {
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/** Lists uploaded custom fonts for a space (owned or shared). */
export const listSpaceFonts = query({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const access = await resolveSpaceAccess(ctx, userId, spaceId);
    if (!access) return [];
    const rows = await ctx.db
      .query('spaceFonts')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .collect();
    const fonts = await Promise.all(
      rows
        .sort((a, b) => a.family.localeCompare(b.family))
        .map(async (r) => ({
          id: r.clientId,
          spaceId: r.spaceId,
          family: r.family,
          format: r.format,
          sizeBytes: r.sizeBytes,
          url: (await ctx.storage.getUrl(r.storageId)) ?? undefined,
          createdAt: r.createdAt,
        })),
    );
    // A font whose file is gone can't be used. The daily clean-up removes its record.
    return fonts.filter((f) => f.url);
  },
});

/** Registers an uploaded custom font (.woff2/.ttf/.otf) for a space, enforcing plan & storage caps. */
export const registerSpaceFont = mutation({
  args: {
    sessionToken: v.string(),
    spaceId: v.string(),
    id: v.string(),
    family: v.string(),
    format: v.union(v.literal('woff2'), v.literal('ttf'), v.literal('otf')),
    storageId: v.id('_storage'),
  },
  handler: async (ctx, { sessionToken, spaceId, id, family, format, storageId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    assertId(spaceId);
    const cleanId = id.trim().slice(0, 64);
    if (!cleanId) throw new ConvexError('Invalid font id.');
    const access = await resolveSpaceAccess(ctx, user.userId, spaceId);
    if (!access) throw new ConvexError('Space not found.');

    const meta = await ctx.db.system.get(storageId);
    if (!meta) throw new ConvexError('Uploaded font file could not be found.');
    const actualSize = meta.size;
    // An upload nobody claimed yet has no record. Anything else already belongs to something.
    if (await fileOf(ctx, storageId)) throw new ConvexError('That font file is already in use.');

    const [plan, allFonts, userFiles] = await Promise.all([
      resolveEffectivePlanForUser(ctx, {
        userDocId: user.userDocId,
        planId: user.planId,
        email: user.email,
        isTestAccount: user.isTestAccount,
      }),
      ctx.db.query('spaceFonts').withIndex('by_ownerId', (q) => q.eq('ownerId', access.spaceOwnerId)).collect(),
      ctx.db.query('userFiles').withIndex('by_ownerId', (q) => q.eq('ownerId', user.userId)).collect(),
    ]);
    // Records without a file don't show up anywhere, so they mustn't use up the plan either.
    const existingFonts = [];
    for (const font of allFonts) {
      if (await ctx.db.system.get(font.storageId)) existingFonts.push(font);
      else await deleteFont(ctx, font);
    }

    const maxFileBytes = Math.min(5 * 1024 * 1024, Math.max(64 * 1024, plan.limits.maxFileSizeKb * 1024));
    if (actualSize <= 0 || actualSize > maxFileBytes) {
      await ctx.storage.delete(storageId).catch(() => {});
      throw new ConvexError(`Font file exceeds your ${plan.name} plan file size limit (${Math.round(maxFileBytes / 1024)} KB).`);
    }

    const cleanFamily = family.trim().slice(0, 60) || 'Custom Font';
    const existing = existingFonts.find((r) => r.clientId === cleanId && r.spaceId === spaceId);
    // Replacing a font gives its old space back.
    const replaced = existing ? userFiles.find((f) => f.storageId === existing.storageId)?.sizeBytes ?? 0 : 0;
    const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0) - replaced + await branchBytes(ctx, user.userId);
    if (
      (plan.limits.maxStorageMb !== null && totalBytes + actualSize > plan.limits.maxStorageMb * 1024 * 1024)
    ) {
      await ctx.storage.delete(storageId).catch(() => {});
      throw new ConvexError(storageLimitError(plan));
    }

    const cap = plan.limits.maxCustomFonts;
    if (!existing && cap !== null && cap !== undefined && existingFonts.length >= cap) {
      await ctx.storage.delete(storageId).catch(() => {});
      throw new ConvexError(
        `You’ve reached your ${plan.name} plan limit of ${cap} custom fonts. Remove an uploaded font or upgrade your plan.`,
      );
    }

    const now = Date.now();
    await ctx.db.insert('userFiles', {
      ownerId: user.userId,
      storageId,
      sizeBytes: actualSize,
      fileName: `${cleanFamily}.${format}`,
      contentType: FONT_MIME[format],
      createdAt: now,
    });

    if (existing) {
      const oldStorage = existing.storageId;
      await ctx.db.patch(existing._id, {
        family: cleanFamily,
        format,
        storageId,
        sizeBytes: actualSize,
        unusedSince: undefined,
      });
      if (oldStorage !== storageId) {
        const oldFile = await fileOf(ctx, oldStorage);
        if (oldFile) await ctx.db.delete(oldFile._id);
        await ctx.storage.delete(oldStorage).catch(() => {});
      }
    } else {
      await ctx.db.insert('spaceFonts', {
        ownerId: access.spaceOwnerId,
        spaceId,
        clientId: cleanId,
        family: cleanFamily,
        format,
        storageId,
        sizeBytes: actualSize,
        createdAt: now,
      });
    }

    const url = (await ctx.storage.getUrl(storageId)) ?? undefined;
    return {
      id: cleanId,
      spaceId,
      family: cleanFamily,
      format,
      sizeBytes: actualSize,
      url,
      createdAt: existing?.createdAt ?? now,
    };
  },
});

/** Deletes a custom uploaded font from a space and cleans up its Convex storage blob. */
export const deleteSpaceFont = mutation({
  args: { sessionToken: v.string(), spaceId: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, spaceId, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await limitWrites(ctx, user);
    const access = await resolveSpaceAccess(ctx, user.userId, spaceId);
    if (!access) return { ok: true as const };
    const rows = await ctx.db
      .query('spaceFonts')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .collect();
    const target = rows.find((r) => r.clientId === id);
    if (target) await deleteFont(ctx, target);
    return { ok: true as const };
  },
});
