import { branchBytes } from './storageUse';
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ConvexError, v } from 'convex/values';
import { requireSessionUser, type SessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';
import { starterContent } from './starterContent';
import {
  TEST_ACCOUNT_RATE_LIMITS,
  countPhotos,
  isFontFile,
  resolveEffectivePlanForUser,
  storageLimitError,
} from './plansHelper';
import { canUsePhoto, hasConcurrentEditConflict } from './sharingRules';
import { deleteDesignsForSpace } from './designs';
import { isDeleted, markDeleted } from './deletedItems';
import { deleteRecallForSource, deleteRecallForSpace, markRecallSourceEdited } from './recall';

const ALLOWED_IMAGE_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);

export async function enforceWorkspaceWriteLimit(ctx: MutationCtx, user: SessionUser): Promise<void> {
  if (user.isTestAccount) {
    await enforceRateLimit(
      ctx,
      `write:test:min:${user.userId}`,
      TEST_ACCOUNT_RATE_LIMITS.writesPerMinute,
      60_000,
      `Test account rate limit reached (${TEST_ACCOUNT_RATE_LIMITS.writesPerMinute} changes/min).`
    );
    await enforceRateLimit(
      ctx,
      `write:test:hr:${user.userId}`,
      TEST_ACCOUNT_RATE_LIMITS.writesPerHour,
      60 * 60 * 1000,
      `Test account hourly limit reached (${TEST_ACCOUNT_RATE_LIMITS.writesPerHour} changes/hour).`
    );
    return;
  }
  await enforceRateLimit(ctx, `write:${user.userId}`, 150, 60_000);
}

function userPlanInput(user: SessionUser) {
  return {
    planId: user.planId,
    email: user.email,
    isTestAccount: user.isTestAccount,
  };
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_POSTER_RE = /^\/posters\/[a-z0-9-]+\.svg$/;

const vAccent = v.union(
  v.literal('cobalt'),
  v.literal('vermilion'),
  v.literal('marigold'),
  v.literal('mint'),
  v.literal('orchid')
);
const vMotif = v.union(
  v.literal('arch'),
  v.literal('circle'),
  v.literal('blocks'),
  v.literal('wave')
);
const vTone = v.union(
  v.literal('paper'),
  v.literal('cobalt'),
  v.literal('vermilion'),
  v.literal('marigold'),
  v.literal('mint'),
  v.literal('orchid')
);
const vPriority = v.union(v.literal('low'), v.literal('medium'), v.literal('high'));
const vCanvasKind = v.union(
  v.literal('sticky'),
  v.literal('image'),
  v.literal('swatch'),
  v.literal('note_ref'),
  v.literal('todo_list'),
  v.literal('link'),
  v.literal('font_pair'),
  v.literal('ui_snippet'),
  v.literal('before_after'),
  v.literal('gradient'),
  v.literal('icon'),
  v.literal('motion'),
  v.literal('design')
);
const vDrawingTool = v.union(v.literal('pen'), v.literal('highlighter'));
const vCommonplaceKind = v.union(
  v.literal('quote'),
  v.literal('thought'),
  v.literal('excerpt'),
  v.literal('reference')
);
const vEntityKind = v.union(
  v.literal('canvas_item'),
  v.literal('thought'),
  v.literal('note'),
  v.literal('todo'),
  v.literal('commonplace'),
  v.literal('design')
);

const vThoughtAttachment = v.object({
  id: v.string(),
  storageId: v.optional(v.id('_storage')),
  imageUrl: v.optional(v.string()),
  originalSizeBytes: v.optional(v.number()),
  fileName: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  caption: v.optional(v.string()),
});

const vThoughtFollowUp = v.object({
  id: v.string(),
  text: v.string(),
  createdAt: v.number(),
});

function assertId(val: string, field: string) {
  if (!val || val.length > 64) throw new ConvexError(`Invalid ${field}.`);
}

function clampStr(val: string, maxLen: number): string {
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function sanitizeTags(tags: string[]): string[] {
  return tags
    .slice(0, 20)
    .map((t) => t.trim().toLowerCase().replace(/^#/, '').slice(0, 40))
    .filter(Boolean);
}

function sanitizeHttpUrl(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length > 2048) throw new ConvexError('That link is too long to save.');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    throw new ConvexError('That link doesn’t look right. Check the address and try again.');
  }
  throw new ConvexError('Links must start with https:// or http://.');
}

function sanitizeImageUrl(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (SAFE_POSTER_RE.test(trimmed)) return trimmed;
  return sanitizeHttpUrl(trimmed);
}

function assertFinite(n: number, min: number, max: number, label: string): number {
  if (!Number.isFinite(n)) throw new ConvexError(`Invalid ${label}.`);
  return Math.min(max, Math.max(min, n));
}

/**
 * Resolves who owns a space that the current user is allowed to write to:
 * either their own space (`ownerId === userId`) or a single space explicitly
 * shared with them via an active `spaceMembers` row.
 */
export async function resolveWritableSpaceOwner(
  ctx: MutationCtx,
  userId: string,
  spaceId: string
): Promise<{ spaceOwnerId: string; isSharedMember: boolean } | null> {
  const owned = await ctx.db
    .query('spaces')
    .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', spaceId))
    .first();
  if (owned) return { spaceOwnerId: userId, isSharedMember: false };

  const memberships = await ctx.db
    .query('spaceMembers')
    .withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId))
    .collect();
  const match = memberships.find((m) => m.spaceClientId === spaceId);
  if (!match) return null;

  const sharedSpace = await ctx.db
    .query('spaces')
    .withIndex('by_owner_clientId', (q) =>
      q.eq('ownerId', match.spaceOwnerId).eq('clientId', spaceId)
    )
    .first();
  if (!sharedSpace) return null;
  return { spaceOwnerId: match.spaceOwnerId, isSharedMember: true };
}

async function deleteConnectionsOf(ctx: MutationCtx, ownerId: string, id: string): Promise<void> {
  const [from, to] = await Promise.all([
    ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', ownerId).eq('fromId', id)).collect(),
    ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', ownerId).eq('toId', id)).collect(),
  ]);
  const seen = new Set<string>();
  for (const c of [...from, ...to]) {
    if (seen.has(c._id)) continue;
    seen.add(c._id);
    await ctx.db.delete(c._id);
  }
}

/** Whether a photo is already on a card or thought in this space (or on the item being saved). */
async function isPhotoInSpace(
  ctx: MutationCtx,
  spaceOwnerId: string,
  spaceId: string,
  itemId: string,
  storageId: Id<'_storage'>
): Promise<boolean> {
  const cards = await ctx.db
    .query('canvasItems')
    .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
    .collect();
  if (cards.some((c) => c.ownerId === spaceOwnerId && (c.spaceId === spaceId || c.clientId === itemId))) return true;
  const [item, inSpace] = await Promise.all([
    ctx.db
      .query('thoughts')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', spaceOwnerId).eq('clientId', itemId))
      .first(),
    ctx.db
      .query('thoughts')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', spaceOwnerId).eq('spaceId', spaceId))
      .collect(),
  ]);
  return [item, ...inSpace].some((t) => t?.attachments?.some((a) => a.storageId === storageId));
}

/** Being in one shared space never lets someone overwrite an item in the owner's other spaces. */
function assertItemInSharedSpace(
  existing: { spaceId: string } | null,
  access: { isSharedMember: boolean },
  spaceId: string
): void {
  if (existing && access.isSharedMember && existing.spaceId !== spaceId) {
    throw new ConvexError('Space not found.');
  }
}

/**
 * Finds an existing document by clientId that belongs to either the user directly
 * or a space explicitly shared with them via `spaceMembers`.
 */
async function findWritableDoc<T extends { spaceId: string }>(
  ctx: MutationCtx,
  userId: string,
  lookup: (ownerId: string) => Promise<T | null>
): Promise<{ doc: T; targetOwnerId: string } | null> {
  const own = await lookup(userId);
  if (own) return { doc: own, targetOwnerId: userId };

  const memberships = await ctx.db
    .query('spaceMembers')
    .withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId))
    .collect();
  for (const m of memberships) {
    const shared = await lookup(m.spaceOwnerId);
    if (shared && shared.spaceId === m.spaceClientId) {
      return { doc: shared, targetOwnerId: m.spaceOwnerId };
    }
  }
  return null;
}

export async function readWorkspaceRows(ctx: QueryCtx, userId: string) {
  const [spaces, thoughts, notes, todos, canvasItems, drawings, commonplace, connections, memberships] = await Promise.all([
    ctx.db.query('spaces').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('thoughts').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('notes').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('canvasItems').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('drawings').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('commonplace').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('connections').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ctx.db.query('spaceMembers').withIndex('by_memberUserId', (q) => q.eq('memberUserId', userId)).collect(),
  ]);

  // Also include ONLY the specific spaces explicitly shared with this user (never any other spaces of the owner).
  const sharedSpaceIds = new Set<string>();
  for (const m of memberships) {
    const sp = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) =>
        q.eq('ownerId', m.spaceOwnerId).eq('clientId', m.spaceClientId)
      )
      .first();
    if (!sp) continue;
    sharedSpaceIds.add(sp.clientId);
    spaces.push(sp);
    const [sThoughts, sTodos, sCards, sDrawings, sConns] = await Promise.all([
      ctx.db.query('thoughts').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('spaceId', sp.clientId)).collect(),
      ctx.db.query('todos').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('spaceId', sp.clientId)).collect(),
      ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('spaceId', sp.clientId)).collect(),
      ctx.db.query('drawings').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('spaceId', sp.clientId)).collect(),
      ctx.db.query('connections').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', m.spaceOwnerId).eq('spaceId', sp.clientId)).collect(),
    ]);
    thoughts.push(...sThoughts);
    todos.push(...sTodos);
    canvasItems.push(...sCards);
    drawings.push(...sDrawings);
    connections.push(...sConns);
  }
  return { spaces, thoughts, notes, todos, canvasItems, drawings, commonplace, connections, memberships, sharedSpaceIds };
}

export const getWorkspace = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    let user;
    try {
      user = await requireSessionUser(ctx, sessionToken);
    } catch {
      return null;
    }

    const { userId } = user;

    const { spaces, thoughts, notes, todos, canvasItems, drawings, commonplace, connections, memberships, sharedSpaceIds } =
      await readWorkspaceRows(ctx, userId);

    let skippedCount = 0;

    const resolvedCanvasItems: Array<{
      id: string;
      spaceId: string;
      kind: string;
      x: number;
      y: number;
      width: number;
      height: number;
      zIndex: number;
      tone: string;
      title: string;
      content: string;
      imageUrl?: string;
      storageId?: typeof canvasItems[number]['storageId'];
      swatches?: string[];
      refNoteId?: string;
      linkUrl?: string;
      tags: string[];
      sourceLabel?: string;
      collection?: string;
      metaJson?: string;
      updatedAt: number;
    }> = [];

    for (const item of canvasItems) {
      try {
        if (!item || typeof item.clientId !== 'string' || typeof item.spaceId !== 'string') {
          skippedCount++;
          continue;
        }
        let imageUrl = item.imageUrl;
        if (item.storageId) {
          try {
            const url = await ctx.storage.getUrl(item.storageId);
            if (url) imageUrl = url;
          } catch {
            // Keep the card readable even if a single storage blob lookup fails.
          }
        }
        resolvedCanvasItems.push({
          id: item.clientId,
          spaceId: item.spaceId,
          kind: item.kind,
          x: Number.isFinite(item.x) ? item.x : 0,
          y: Number.isFinite(item.y) ? item.y : 0,
          width: Number.isFinite(item.width) ? item.width : 260,
          height: Number.isFinite(item.height) ? item.height : 180,
          zIndex: Number.isFinite(item.zIndex) ? item.zIndex : 1,
          tone: item.tone || 'paper',
          title: typeof item.title === 'string' ? item.title : '',
          content: typeof item.content === 'string' ? item.content : '',
          imageUrl,
          storageId: item.storageId,
          swatches: item.swatches,
          refNoteId: item.refNoteId,
          linkUrl: item.linkUrl,
          tags: Array.isArray(item.tags) ? item.tags : [],
          sourceLabel: item.sourceLabel,
          collection: item.collection,
          metaJson: item.metaJson,
          updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : 0,
        });
      } catch {
        skippedCount++;
      }
    }

    const safeMap = <T, R>(rows: T[], fn: (row: T) => R): R[] => {
      const out: R[] = [];
      for (const row of rows) {
        try {
          out.push(fn(row));
        } catch {
          skippedCount++;
        }
      }
      return out;
    };

    const resolvedThoughts = [];
    for (const th of thoughts) {
      try {
        if (!th || typeof th.clientId !== 'string' || typeof th.spaceId !== 'string') {
          skippedCount++;
          continue;
        }
        const attachments = th.attachments
          ? await Promise.all(
              th.attachments.map(async (att) => {
                let imageUrl = att.imageUrl;
                if (att.storageId) {
                  try {
                    const url = await ctx.storage.getUrl(att.storageId);
                    if (url) imageUrl = url;
                  } catch {
                    // Keep thought readable even if one image blob lookup fails.
                  }
                }
                return {
                  id: att.id,
                  storageId: att.storageId,
                  imageUrl,
                  width: att.width,
                  height: att.height,
                  caption: att.caption,
                };
              })
            )
          : undefined;
        resolvedThoughts.push({
          id: th.clientId,
          spaceId: th.spaceId,
          title: typeof th.title === 'string' ? th.title : '',
          body: typeof th.body === 'string' ? th.body : '',
          passage: th.passage,
          sourceTitle: th.sourceTitle,
          sourceAuthor: th.sourceAuthor,
          sourceUrl: th.sourceUrl,
          sourceThumbnailUrl: th.sourceThumbnailUrl,
          sourceMeta: th.sourceMeta,
          attachments,
          tags: Array.isArray(th.tags) ? th.tags : [],
          pinned: Boolean(th.pinned),
          followUps: Array.isArray(th.followUps) ? th.followUps : undefined,
          needsThought: th.needsThought,
          lastSurfacedAt: th.lastSurfacedAt,
          legacyKind: th.legacyKind,
          addedByName: th.addedByName,
          isFromSharedSpace: sharedSpaceIds.has(th.spaceId),
          createdAt: th.createdAt || 0,
          updatedAt: th.updatedAt || 0,
        });
      } catch {
        skippedCount++;
      }
    }

    return {
      skippedCount,
      spaces: safeMap(spaces, (s) => ({
        id: s.clientId,
        name: s.name || 'Untitled space',
        accent: s.accent || 'cobalt',
        motif: s.motif || 'arch',
        isShared: sharedSpaceIds.has(s.clientId),
        createdAt: s.createdAt || 0,
      })).sort((a, b) => a.createdAt - b.createdAt),
      thoughts: resolvedThoughts.sort((a, b) => b.updatedAt - a.updatedAt),
      notes: safeMap(notes, (n) => ({
        id: n.clientId,
        spaceId: n.spaceId,
        title: typeof n.title === 'string' ? n.title : '',
        body: typeof n.body === 'string' ? n.body : '',
        tags: Array.isArray(n.tags) ? n.tags : [],
        pinned: Boolean(n.pinned),
        updatedAt: n.updatedAt || 0,
      })).sort((a, b) => b.updatedAt - a.updatedAt),
      todos: safeMap(todos, (t) => ({
        id: t.clientId,
        spaceId: t.spaceId,
        title: typeof t.title === 'string' ? t.title : '',
        done: Boolean(t.done),
        priority: t.priority || 'medium',
        dueDate: t.dueDate,
        linkedNoteId: t.linkedNoteId,
        createdAt: t.createdAt || 0,
      })).sort((a, b) => b.createdAt - a.createdAt),
      canvasItems: resolvedCanvasItems,
      drawings: safeMap(drawings, (d) => {
        let points: [number, number][] = [];
        try {
          const parsed = JSON.parse(d.pointsJson);
          if (Array.isArray(parsed)) points = parsed as [number, number][];
        } catch {
          points = [];
        }
        return {
          id: d.clientId,
          spaceId: d.spaceId,
          tool: d.tool || 'pen',
          color: d.color || '#16161A',
          size: Number.isFinite(d.size) ? d.size : 4,
          points,
          createdAt: d.createdAt || 0,
        };
      }).sort((a, b) => a.createdAt - b.createdAt),
      commonplace: safeMap(commonplace, (c) => ({
        id: c.clientId,
        spaceId: c.spaceId,
        kind: c.kind || 'quote',
        content: typeof c.content === 'string' ? c.content : '',
        reflection: c.reflection,
        sourceTitle: typeof c.sourceTitle === 'string' ? c.sourceTitle : '',
        sourceAuthor: c.sourceAuthor,
        sourceUrl: c.sourceUrl,
        sourceMeta: c.sourceMeta,
        tags: Array.isArray(c.tags) ? c.tags : [],
        tone: c.tone || 'paper',
        linkedNoteId: c.linkedNoteId,
        createdAt: c.createdAt || 0,
      })).sort((a, b) => b.createdAt - a.createdAt),
      connections: safeMap(connections, (c) => ({
        id: c.clientId,
        spaceId: c.spaceId,
        fromId: c.fromId,
        fromType: c.fromType,
        toId: c.toId,
        toType: c.toType,
        label: c.label,
        createdAt: c.createdAt || 0,
      })),
    };
  },
});

/** Server-controlled starter seeding — zero client-supplied arrays */
export const seedIfEmpty = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceRateLimit(
      ctx,
      `seed:${userId}`,
      user.isTestAccount ? 2 : 10,
      60 * 60 * 1000,
      'Starter workspace reset limit reached.'
    );
    const existing = await ctx.db
      .query('spaces')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .first();
    if (existing) return { seeded: false };

    const now = Date.now();

    const starter = starterContent(now);
    for (const { id, ...space } of starter.spaces) {
      await ctx.db.insert('spaces', { ownerId: userId, clientId: id, ...space });
    }
    for (const { id, ...note } of starter.notes) {
      await ctx.db.insert('notes', { ownerId: userId, clientId: id, ...note });
    }
    for (const { id, ...todo } of starter.todos) {
      await ctx.db.insert('todos', { ownerId: userId, clientId: id, ...todo });
    }
    for (const { id, storageId: _none, ...card } of starter.canvasItems) {
      await ctx.db.insert('canvasItems', { ownerId: userId, clientId: id, ...card });
    }
    for (const { id, ...entry } of starter.commonplace) {
      await ctx.db.insert('commonplace', { ownerId: userId, clientId: id, ...entry });
    }

    return { seeded: true };
  },
});

export const upsertSpace = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    name: v.string(),
    accent: vAccent,
    motif: vMotif,
    createdAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'space id');

    const existing = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();

    const cleanName = clampStr(args.name.trim() || 'Untitled space', 80);

    if (existing) {
      await ctx.db.patch(existing._id, {
        name: cleanName,
        accent: args.accent,
        motif: args.motif,
      });
    } else {
      if (await isDeleted(ctx, [userId], 'space', args.id, args.restore)) return;
      const [plan, current] = await Promise.all([
        resolveEffectivePlanForUser(ctx, userPlanInput(user)),
        ctx.db
          .query('spaces')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .collect(),
      ]);
      if (plan.limits.maxSpaces !== null && current.length >= plan.limits.maxSpaces) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxSpaces} ${plan.limits.maxSpaces === 1 ? 'space' : 'spaces'}. Delete one to make room, or upgrade your plan.`
        );
      }
      await ctx.db.insert('spaces', {
        ownerId: userId,
        clientId: args.id,
        name: cleanName,
        accent: args.accent,
        motif: args.motif,
        createdAt: Date.now(),
      });
    }
  },
});

export const deleteSpace = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const space = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();
    await markDeleted(ctx, userId, 'space', id);
    if (!space) return;
    await ctx.db.delete(space._id);

    const [invites, members] = await Promise.all([
      ctx.db
        .query('spaceInvites')
        .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', userId).eq('spaceClientId', id))
        .collect(),
      ctx.db
        .query('spaceMembers')
        .withIndex('by_owner_space', (q) => q.eq('spaceOwnerId', userId).eq('spaceClientId', id))
        .collect(),
    ]);
    for (const row of [...invites, ...members]) await ctx.db.delete(row._id);

    const [thoughtsList, notes, todos, items, drawings, cpItems, conns] = await Promise.all([
      ctx.db.query('thoughts').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('notes').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('todos').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('drawings').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('commonplace').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('connections').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
    ]);

    for (const th of thoughtsList) {
      for (const att of th.attachments ?? []) {
        if (att.storageId) {
          const fileRec = await ctx.db
            .query('userFiles')
            .withIndex('by_storageId', (q) => q.eq('storageId', att.storageId!))
            .first();
          if (fileRec && fileRec.ownerId === userId) {
            try { await ctx.storage.delete(att.storageId); } catch { /* ignore */ }
            await ctx.db.delete(fileRec._id);
          }
        }
      }
      await ctx.db.delete(th._id);
    }

    for (const n of notes) await ctx.db.delete(n._id);
    for (const t of todos) await ctx.db.delete(t._id);
    for (const i of items) {
      if (i.storageId) {
        const fileRec = await ctx.db
          .query('userFiles')
          .withIndex('by_storageId', (q) => q.eq('storageId', i.storageId!))
          .first();
        if (fileRec && fileRec.ownerId === userId) {
          await ctx.storage.delete(i.storageId);
          await ctx.db.delete(fileRec._id);
        }
      }
      await ctx.db.delete(i._id);
    }
    for (const d of drawings) await ctx.db.delete(d._id);
    for (const cp of cpItems) await ctx.db.delete(cp._id);
    for (const c of conns) await ctx.db.delete(c._id);
    await deleteRecallForSpace(ctx, userId, id);
    await deleteDesignsForSpace(ctx, userId, id);
  },
});

export const upsertNote = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    title: v.string(),
    body: v.string(),
    tags: v.array(v.string()),
    pinned: v.boolean(),
    updatedAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'note id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Space not found.');

    const existing = await ctx.db
      .query('notes')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();

    const payload = {
      spaceId: args.spaceId,
      title: clampStr(args.title, 200),
      body: clampStr(args.body, 50_000),
      tags: sanitizeTags(args.tags),
      pinned: args.pinned,
      updatedAt: Date.now(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
    } else {
      if (await isDeleted(ctx, [userId], 'note', args.id, args.restore)) return;
      const [plan, current] = await Promise.all([
        resolveEffectivePlanForUser(ctx, userPlanInput(user)),
        ctx.db
          .query('notes')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .collect(),
      ]);
      if (plan.limits.maxNotes !== null && current.length >= plan.limits.maxNotes) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxNotes} notes. Delete some to make room.`
        );
      }
      await ctx.db.insert('notes', { ownerId: userId, clientId: args.id, ...payload });
    }
  },
});

export const deleteNote = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const existing = await ctx.db
      .query('notes')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();
    if (existing) await ctx.db.delete(existing._id);
    await markDeleted(ctx, userId, 'note', id);

    await deleteConnectionsOf(ctx, userId, id);
  },
});

export const upsertTodo = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    title: v.string(),
    done: v.boolean(),
    priority: vPriority,
    dueDate: v.optional(v.string()),
    linkedNoteId: v.optional(v.string()),
    createdAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'todo id');
    assertId(args.spaceId, 'space id');

    const access = await resolveWritableSpaceOwner(ctx, userId, args.spaceId);
    if (!access) throw new ConvexError('Space not found.');
    const targetOwnerId = access.spaceOwnerId;

    const existing = await ctx.db
      .query('todos')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', targetOwnerId).eq('clientId', args.id))
      .first();
    assertItemInSharedSpace(existing, access, args.spaceId);

    const payload = {
      spaceId: args.spaceId,
      title: clampStr(args.title, 240),
      done: args.done,
      priority: args.priority,
      dueDate: args.dueDate ? clampStr(args.dueDate, 32) : undefined,
      linkedNoteId: args.linkedNoteId ? clampStr(args.linkedNoteId, 64) : undefined,
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
    } else {
      if (await isDeleted(ctx, [targetOwnerId, userId], 'todo', args.id, args.restore)) return;
      const [plan, current] = await Promise.all([
        resolveEffectivePlanForUser(ctx, userPlanInput(user)),
        ctx.db
          .query('todos')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', targetOwnerId))
          .collect(),
      ]);
      if (plan.limits.maxTodos !== null && current.length >= plan.limits.maxTodos) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxTodos} tasks. Delete some to make room.`
        );
      }
      await ctx.db.insert('todos', {
        ownerId: targetOwnerId,
        clientId: args.id,
        ...payload,
        createdAt: Date.now(),
      });
    }
  },
});

export const deleteTodo = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const found = await findWritableDoc(ctx, userId, (ownerId) =>
      ctx.db.query('todos').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first()
    );
    await markDeleted(ctx, found?.targetOwnerId ?? userId, 'todo', id);
    if (!found) return;
    await ctx.db.delete(found.doc._id);

    await deleteConnectionsOf(ctx, found.targetOwnerId, id);
  },
});

export const upsertCanvasItem = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    kind: vCanvasKind,
    x: v.number(),
    y: v.number(),
    width: v.number(),
    height: v.number(),
    zIndex: v.number(),
    tone: vTone,
    title: v.string(),
    content: v.string(),
    imageUrl: v.optional(v.string()),
    storageId: v.optional(v.id('_storage')),
    originalSizeBytes: v.optional(v.number()),
    fileName: v.optional(v.string()),
    swatches: v.optional(v.array(v.string())),
    refNoteId: v.optional(v.string()),
    linkUrl: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sourceLabel: v.optional(v.string()),
    collection: v.optional(v.string()),
    metaJson: v.optional(v.string()),
    updatedAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'card id');
    assertId(args.spaceId, 'space id');

    const [access, plan] = await Promise.all([
      resolveWritableSpaceOwner(ctx, userId, args.spaceId),
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
    ]);
    if (!access) throw new ConvexError('Space not found.');
    const targetOwnerId = access.spaceOwnerId;

    const existing = await ctx.db
      .query('canvasItems')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', targetOwnerId).eq('clientId', args.id))
      .first();
    assertItemInSharedSpace(existing, access, args.spaceId);
    if (!existing) {
      if (await isDeleted(ctx, [targetOwnerId, userId], 'canvas_item', args.id, args.restore)) return;
      // A card for a thought that was just deleted would only be an empty card.
      if (args.kind === 'note_ref' && args.refNoteId
        && (await isDeleted(ctx, [targetOwnerId, userId], 'thought', args.refNoteId))) return;
    }

    // Strict storageId ownership + file size & MIME validation (blocks IDOR & storage DoS!)
    let validatedStorageId = args.storageId;
    if (validatedStorageId) {
      const existingFile = await ctx.db
        .query('userFiles')
        .withIndex('by_storageId', (q) => q.eq('storageId', validatedStorageId!))
        .first();

      if (existingFile) {
        const allowed = canUsePhoto({
          fileOwnerId: existingFile.ownerId,
          userId,
          alreadyInSpace:
            existingFile.ownerId !== userId &&
            (await isPhotoInSpace(ctx, targetOwnerId, args.spaceId, args.id, validatedStorageId)),
        });
        if (!allowed) {
          throw new ConvexError('That photo belongs to another account.');
        }
      } else {
        // Also ensure no other user's canvasItem already references this storageId
        const otherRef = await ctx.db
          .query('canvasItems')
          .withIndex('by_storageId', (q) => q.eq('storageId', validatedStorageId!))
          .first();
        if (otherRef && otherRef.ownerId !== userId && otherRef.ownerId !== targetOwnerId) {
          throw new ConvexError('That photo belongs to another account.');
        }

        const meta = await ctx.db.system.get(validatedStorageId);
        if (!meta) {
          throw new ConvexError('Uploaded file not found.');
        }
        const mime = meta.contentType ?? '';
        const maxSingleBytes = plan.limits.maxFileSizeKb * 1024;
        if (!ALLOWED_IMAGE_MIME.has(mime) || meta.size > maxSingleBytes) {
          await ctx.storage.delete(validatedStorageId);
          throw new ConvexError(
            `Only WebP, PNG, JPG, or GIF images up to ${plan.limits.maxFileSizeKb} KB are allowed on your ${plan.name} plan.`
          );
        }

        const userFiles = await ctx.db
          .query('userFiles')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .collect();
        const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, userId);
        const maxStorageBytes =
          plan.limits.maxStorageMb !== null ? plan.limits.maxStorageMb * 1024 * 1024 : null;
        const overFileCount =
          plan.limits.maxFiles !== null && countPhotos(userFiles) >= plan.limits.maxFiles;
        const overStorageBytes =
          maxStorageBytes !== null && totalBytes + meta.size > maxStorageBytes;
        if (overFileCount || overStorageBytes) {
          await ctx.storage.delete(validatedStorageId);
          throw new ConvexError(storageLimitError(plan));
        }

        await ctx.db.insert('userFiles', {
          ownerId: userId,
          storageId: validatedStorageId,
          sizeBytes: meta.size,
          originalSizeBytes:
            args.originalSizeBytes && Number.isFinite(args.originalSizeBytes) && args.originalSizeBytes > 0
              ? Math.round(args.originalSizeBytes)
              : undefined,
          fileName: args.fileName ? clampStr(args.fileName, 140) : undefined,
          contentType: mime,
          createdAt: Date.now(),
        });
      }
    }

    const safeSwatches = args.swatches
      ? args.swatches.slice(0, 12).filter((c) => HEX_COLOR_RE.test(c))
      : undefined;

    // Never store giant data: URIs in DB when storageId is set
    const safeImageUrl = validatedStorageId ? undefined : sanitizeImageUrl(args.imageUrl);
    const safeLinkUrl = sanitizeHttpUrl(args.linkUrl);

    const payload = {
      ownerId: targetOwnerId,
      spaceId: args.spaceId,
      kind: args.kind,
      x: assertFinite(args.x, -20_000, 20_000, 'x'),
      y: assertFinite(args.y, -20_000, 20_000, 'y'),
      width: assertFinite(args.width, 160, 1400, 'width'),
      height: assertFinite(args.height, 120, 1400, 'height'),
      zIndex: assertFinite(args.zIndex, 0, 100_000, 'zIndex'),
      tone: args.tone,
      title: clampStr(args.title, 200),
      content: clampStr(args.content, 5000),
      imageUrl: safeImageUrl,
      storageId: validatedStorageId,
      swatches: safeSwatches,
      refNoteId: args.refNoteId ? clampStr(args.refNoteId, 64) : undefined,
      linkUrl: safeLinkUrl,
      tags: args.tags ? sanitizeTags(args.tags) : undefined,
      sourceLabel: args.sourceLabel ? clampStr(args.sourceLabel, 140) : undefined,
      collection: args.collection ? clampStr(args.collection.trim(), 60) : undefined,
      metaJson: args.metaJson ? clampStr(args.metaJson, 8000) : undefined,
      updatedAt: Date.now(),
    };

    if (existing) {
      await patchWorkspaceNote(ctx, existing, payload);
      await markRecallSourceEdited(ctx, targetOwnerId, 'canvas_item', args.id);
    } else {
      const current = await ctx.db
        .query('canvasItems')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', targetOwnerId))
        .collect();
      if (plan.limits.maxCanvasItems !== null && current.length >= plan.limits.maxCanvasItems) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxCanvasItems} cards. Delete some to make room.`
        );
      }
      await ctx.db.insert('canvasItems', {
        clientId: args.id,
        ...payload,
      });
    }
  },
});

export const deleteCanvasItem = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const found = await findWritableDoc(ctx, userId, (ownerId) =>
      ctx.db.query('canvasItems').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first()
    );
    await markDeleted(ctx, found?.targetOwnerId ?? userId, 'canvas_item', id);
    if (!found) return;
    const existing = found.doc;

    if (existing.storageId) {
      const fileRec = await ctx.db
        .query('userFiles')
        .withIndex('by_storageId', (q) => q.eq('storageId', existing.storageId!))
        .first();
      if (fileRec && (fileRec.ownerId === userId || fileRec.ownerId === found.targetOwnerId)) {
        await ctx.storage.delete(existing.storageId);
        await ctx.db.delete(fileRec._id);
      }
    }
    await ctx.db.delete(existing._id);
    await deleteRecallForSource(ctx, found.targetOwnerId, 'canvas_item', id);

    await deleteConnectionsOf(ctx, found.targetOwnerId, id);
  },
});

export const addDrawing = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    tool: vDrawingTool,
    color: v.string(),
    size: v.number(),
    pointsJson: v.string(),
    createdAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'drawing id');
    assertId(args.spaceId, 'space id');

    if (!HEX_COLOR_RE.test(args.color)) throw new ConvexError('Invalid ink color.');
    if (args.pointsJson.length > 30_000) throw new ConvexError('Stroke is too long.');

    let parsed: unknown;
    try {
      parsed = JSON.parse(args.pointsJson);
    } catch {
      throw new ConvexError('Malformed stroke points.');
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 2000) {
      throw new ConvexError('Invalid stroke point count.');
    }
    const cleanPoints: [number, number][] = [];
    for (const pt of parsed) {
      if (
        !Array.isArray(pt) ||
        pt.length !== 2 ||
        !Number.isFinite(pt[0]) ||
        !Number.isFinite(pt[1])
      ) {
        throw new ConvexError('Invalid stroke coordinate.');
      }
      cleanPoints.push([
        Math.round(assertFinite(pt[0], -20_000, 20_000, 'px') * 10) / 10,
        Math.round(assertFinite(pt[1], -20_000, 20_000, 'py') * 10) / 10,
      ]);
    }

    const access = await resolveWritableSpaceOwner(ctx, userId, args.spaceId);
    if (!access) throw new ConvexError('Space not found.');
    const targetOwnerId = access.spaceOwnerId;

    const dup = await ctx.db
      .query('drawings')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', targetOwnerId).eq('clientId', args.id))
      .first();
    if (dup) return;
    if (await isDeleted(ctx, [targetOwnerId, userId], 'drawing', args.id, args.restore)) return;

    const [plan, current] = await Promise.all([
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
      ctx.db
        .query('drawings')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', targetOwnerId))
        .collect(),
    ]);
    if (plan.limits.maxDrawings !== null && current.length >= plan.limits.maxDrawings) {
      throw new ConvexError(
        `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxDrawings} strokes. Delete some to make room.`
      );
    }

    await ctx.db.insert('drawings', {
      ownerId: targetOwnerId,
      clientId: args.id,
      spaceId: args.spaceId,
      tool: args.tool,
      color: args.color,
      size: assertFinite(args.size, 1, 60, 'size'),
      pointsJson: JSON.stringify(cleanPoints),
      createdAt: Date.now(),
    });
  },
});

export const deleteDrawing = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const found = await findWritableDoc(ctx, userId, (ownerId) =>
      ctx.db.query('drawings').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first()
    );
    await markDeleted(ctx, found?.targetOwnerId ?? userId, 'drawing', id);
    if (found) await ctx.db.delete(found.doc._id);
  },
});

export const clearSpaceDrawings = mutation({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const access = await resolveWritableSpaceOwner(ctx, userId, spaceId);
    if (!access) return;

    const list = await ctx.db
      .query('drawings')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', access.spaceOwnerId).eq('spaceId', spaceId))
      .collect();
    for (const d of list) await ctx.db.delete(d._id);
  },
});

export const upsertCommonplace = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    kind: vCommonplaceKind,
    content: v.string(),
    reflection: v.optional(v.string()),
    sourceTitle: v.string(),
    sourceAuthor: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceMeta: v.optional(v.string()),
    tags: v.array(v.string()),
    tone: vTone,
    linkedNoteId: v.optional(v.string()),
    createdAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'entry id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Space not found.');

    const existing = await ctx.db
      .query('commonplace')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();

    const payload = {
      ownerId: userId,
      spaceId: args.spaceId,
      kind: args.kind,
      content: clampStr(args.content, 5000),
      reflection: args.reflection ? clampStr(args.reflection, 2000) : undefined,
      sourceTitle: clampStr(args.sourceTitle, 200),
      sourceAuthor: args.sourceAuthor ? clampStr(args.sourceAuthor, 120) : undefined,
      sourceUrl: sanitizeHttpUrl(args.sourceUrl),
      sourceMeta: args.sourceMeta ? clampStr(args.sourceMeta, 120) : undefined,
      tags: sanitizeTags(args.tags),
      tone: args.tone,
      linkedNoteId: args.linkedNoteId ? clampStr(args.linkedNoteId, 64) : undefined,
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
    } else {
      if (await isDeleted(ctx, [userId], 'commonplace', args.id, args.restore)) return;
      const [plan, current] = await Promise.all([
        resolveEffectivePlanForUser(ctx, userPlanInput(user)),
        ctx.db
          .query('commonplace')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .collect(),
      ]);
      if (plan.limits.maxCommonplace !== null && current.length >= plan.limits.maxCommonplace) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxCommonplace} quotes. Delete some to make room.`
        );
      }
      await ctx.db.insert('commonplace', {
        clientId: args.id,
        ...payload,
        createdAt: Date.now(),
      });
    }
  },
});

export const deleteCommonplace = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const existing = await ctx.db
      .query('commonplace')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();
    if (existing) await ctx.db.delete(existing._id);
    await markDeleted(ctx, userId, 'commonplace', id);

    await deleteConnectionsOf(ctx, userId, id);
  },
});

export const createConnection = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    fromId: v.string(),
    fromType: vEntityKind,
    toId: v.string(),
    toType: vEntityKind,
    label: v.optional(v.string()),
    createdAt: v.number(),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'connection id');
    assertId(args.spaceId, 'space id');
    if (args.fromId === args.toId) return;

    const access = await resolveWritableSpaceOwner(ctx, userId, args.spaceId);
    if (!access) throw new ConvexError('Space not found.');
    const targetOwnerId = access.spaceOwnerId;

    const dup = await ctx.db
      .query('connections')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', targetOwnerId).eq('clientId', args.id))
      .first();
    if (dup) return;
    if (await isDeleted(ctx, [targetOwnerId, userId], 'connection', args.id, args.restore)) return;

    const [plan, current] = await Promise.all([
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
      ctx.db
        .query('connections')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', targetOwnerId))
        .collect(),
    ]);
    // The same two items are only ever linked once, whichever way round.
    if (current.some((c) =>
      (c.fromId === args.fromId && c.toId === args.toId) || (c.fromId === args.toId && c.toId === args.fromId))) return;
    if (plan.limits.maxConnections !== null && current.length >= plan.limits.maxConnections) {
      throw new ConvexError(
        `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxConnections} connections. Delete some to make room.`
      );
    }

    await ctx.db.insert('connections', {
      ownerId: targetOwnerId,
      clientId: args.id,
      spaceId: args.spaceId,
      fromId: clampStr(args.fromId, 64),
      fromType: args.fromType,
      toId: clampStr(args.toId, 64),
      toType: args.toType,
      label: args.label ? clampStr(args.label, 120) : undefined,
      createdAt: Date.now(),
    });
  },
});

export const deleteConnection = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const found = await findWritableDoc(ctx, userId, (ownerId) =>
      ctx.db.query('connections').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first()
    );
    await markDeleted(ctx, found?.targetOwnerId ?? userId, 'connection', id);
    if (found) await ctx.db.delete(found.doc._id);
  },
});

export const generateUploadUrl = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;

    if (user.isTestAccount) {
      await enforceRateLimit(
        ctx,
        `upload:test:${userId}`,
        TEST_ACCOUNT_RATE_LIMITS.uploadsPerHour,
        60 * 60 * 1000,
        `Test account photo upload limit reached (${TEST_ACCOUNT_RATE_LIMITS.uploadsPerHour} uploads/hour).`
      );
    } else {
      // Anti-spam file upload rate limit (20 uploads / hour per user)
      await enforceRateLimit(
        ctx,
        `upload:${userId}`,
        20,
        60 * 60 * 1000,
        'You’ve added a lot of photos this hour.'
      );
    }

    const [plan, userFiles] = await Promise.all([
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
      ctx.db
        .query('userFiles')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect(),
    ]);
    const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, userId);
    const maxStorageBytes =
      plan.limits.maxStorageMb !== null ? plan.limits.maxStorageMb * 1024 * 1024 : null;
    const overFileCount = plan.limits.maxFiles !== null && countPhotos(userFiles) >= plan.limits.maxFiles;
    const overStorageBytes = maxStorageBytes !== null && totalBytes >= maxStorageBytes;
    if (overFileCount || overStorageBytes) {
      throw new ConvexError(storageLimitError(plan));
    }

    return await ctx.storage.generateUploadUrl();
  },
});

export const listUserFiles = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    let user;
    try {
      user = await requireSessionUser(ctx, sessionToken);
    } catch {
      return [];
    }
    const { userId } = user;
    const files = await ctx.db
      .query('userFiles')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .collect();

    const items = await Promise.all(
      files.map(async (f) => {
        let url: string | null = null;
        try {
          url = await ctx.storage.getUrl(f.storageId);
        } catch {
          url = null;
        }
        return {
          id: String(f._id),
          storageId: String(f.storageId),
          sizeBytes: f.sizeBytes,
          originalSizeBytes: f.originalSizeBytes ?? null,
          fileName: f.fileName ?? '',
          contentType: f.contentType,
          kind: isFontFile(f) ? ('font' as const) : ('image' as const),
          createdAt: f.createdAt,
          url,
        };
      })
    );
    return items.sort((a, b) => b.sizeBytes - a.sizeBytes);
  },
});

export const deleteUserFile = mutation({
  args: { sessionToken: v.string(), storageId: v.id('_storage') },
  handler: async (ctx, { sessionToken, storageId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const fileRec = await ctx.db
      .query('userFiles')
      .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
      .first();
    if (!fileRec || fileRec.ownerId !== userId) {
      throw new ConvexError('File not found.');
    }

    const cards = await ctx.db
      .query('canvasItems')
      .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
      .collect();
    for (const card of cards) {
      if (card.ownerId === userId) {
        await ctx.db.patch(card._id, { storageId: undefined, imageUrl: undefined, updatedAt: Date.now() });
      }
    }
    // Deleting a font file here also takes the font out of its space.
    const fonts = await ctx.db
      .query('spaceFonts')
      .withIndex('by_storageId', (q) => q.eq('storageId', storageId))
      .collect();
    for (const font of fonts) await ctx.db.delete(font._id);

    try {
      await ctx.storage.delete(storageId);
    } catch {
      // Storage blob may already be missing; still remove tracking record.
    }
    await ctx.db.delete(fileRec._id);
  },
});

// Shared by editor saves and confirmed, permission-checked partial edits.
// Keep questions with their source on moves, without touching review history.
export async function patchWorkspaceNote(
  ctx: MutationCtx,
  existing: Doc<'thoughts'> | Doc<'canvasItems'>,
  patch: { spaceId: string; updatedAt: number; tags?: string[]; body?: string }
) {
  const { ownerId, clientId } = existing;
  if (!ownerId) throw new ConvexError('Space not found.');
  if (patch.spaceId !== existing.spaceId) {
    const sourceType = 'body' in existing ? 'thought' : 'canvas_item';
    const storageIds = 'body' in existing
      ? (existing.attachments ?? []).map(a => a.storageId)
      : [existing.storageId];
    for (const storageId of storageIds) {
      if (!storageId) continue;
      const file = await ctx.db.query('userFiles').withIndex('by_storageId', q => q.eq('storageId', storageId)).first();
      if (file && !canUsePhoto({ fileOwnerId: file.ownerId, userId: ownerId,
        alreadyInSpace: await isPhotoInSpace(ctx, ownerId, patch.spaceId, clientId, storageId) })) {
        throw new ConvexError('That photo belongs to another account.');
      }
    }
    const cards = await ctx.db.query('recallCards').withIndex('by_owner_source', q =>
      q.eq('ownerId', ownerId).eq('sourceType', sourceType).eq('sourceId', clientId)).collect();
    for (const card of cards) await ctx.db.patch('recallCards', card._id, { spaceId: patch.spaceId });
  }
  await ctx.db.patch(existing._id, patch);
}

/** Create or update a Thought (unified Note + Quote + Source + Attachments + Follow-ups). */
export const upsertThought = mutation({
  args: {
    sessionToken: v.string(),
    id: v.string(),
    spaceId: v.string(),
    title: v.optional(v.string()),
    body: v.string(),
    passage: v.optional(v.string()),
    sourceTitle: v.optional(v.string()),
    sourceAuthor: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceThumbnailUrl: v.optional(v.string()),
    sourceMeta: v.optional(v.string()),
    attachments: v.optional(v.array(vThoughtAttachment)),
    tags: v.array(v.string()),
    pinned: v.boolean(),
    followUps: v.optional(v.array(vThoughtFollowUp)),
    needsThought: v.optional(v.boolean()),
    lastSurfacedAt: v.optional(v.number()),
    legacyKind: v.optional(v.union(v.literal('note'), v.literal('commonplace'))),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    expectedUpdatedAt: v.optional(v.number()),
    restore: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'thought id');
    assertId(args.spaceId, 'space id');

    const [access, plan] = await Promise.all([
      resolveWritableSpaceOwner(ctx, userId, args.spaceId),
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
    ]);
    if (!access) throw new ConvexError('Space not found.');
    const targetOwnerId = access.spaceOwnerId;

    const existing = await ctx.db
      .query('thoughts')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', targetOwnerId).eq('clientId', args.id))
      .first();
    assertItemInSharedSpace(existing, access, args.spaceId);
    if (!existing && (await isDeleted(ctx, [targetOwnerId, userId], 'thought', args.id, args.restore))) return;

    // Validate ownership & register any uploaded attachment storageIds
    const cleanAttachments: Array<{
      id: string;
      storageId?: Id<'_storage'>;
      imageUrl?: string;
      width?: number;
      height?: number;
      caption?: string;
    }> = [];

    if (args.attachments && args.attachments.length > 0) {
      for (const att of args.attachments.slice(0, 12)) {
        let validStorageId = att.storageId;
        if (validStorageId) {
          const existingFile = await ctx.db
            .query('userFiles')
            .withIndex('by_storageId', (q) => q.eq('storageId', validStorageId!))
            .first();
          if (existingFile) {
            const allowed = canUsePhoto({
              fileOwnerId: existingFile.ownerId,
              userId,
              alreadyInSpace:
                existingFile.ownerId !== userId &&
                (await isPhotoInSpace(ctx, targetOwnerId, args.spaceId, args.id, validStorageId)),
            });
            if (!allowed) {
              throw new ConvexError('That photo belongs to another account.');
            }
          } else {
            const meta = await ctx.db.system.get(validStorageId);
            if (!meta) throw new ConvexError('Uploaded image not found.');
            const mime = meta.contentType ?? '';
            const maxSingleBytes = plan.limits.maxFileSizeKb * 1024;
            if (!ALLOWED_IMAGE_MIME.has(mime) || meta.size > maxSingleBytes) {
              await ctx.storage.delete(validStorageId);
              throw new ConvexError(
                `Only WebP, PNG, JPG, or GIF images up to ${plan.limits.maxFileSizeKb} KB are allowed on your ${plan.name} plan.`
              );
            }
            const userFiles = await ctx.db
              .query('userFiles')
              .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
              .collect();
            const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0) + await branchBytes(ctx, userId);
            const maxStorageBytes =
              plan.limits.maxStorageMb !== null ? plan.limits.maxStorageMb * 1024 * 1024 : null;
            if (
              (plan.limits.maxFiles !== null && countPhotos(userFiles) >= plan.limits.maxFiles) ||
              (maxStorageBytes !== null && totalBytes + meta.size > maxStorageBytes)
            ) {
              await ctx.storage.delete(validStorageId);
              throw new ConvexError(storageLimitError(plan));
            }
            await ctx.db.insert('userFiles', {
              ownerId: userId,
              storageId: validStorageId,
              sizeBytes: meta.size,
              originalSizeBytes:
                att.originalSizeBytes && Number.isFinite(att.originalSizeBytes) && att.originalSizeBytes > 0
                  ? Math.round(att.originalSizeBytes)
                  : undefined,
              fileName: att.fileName ? clampStr(att.fileName, 140) : undefined,
              contentType: mime,
              createdAt: Date.now(),
            });
          }
        }
        cleanAttachments.push({
          id: clampStr(att.id, 64),
          storageId: validStorageId,
          imageUrl: validStorageId ? undefined : sanitizeImageUrl(att.imageUrl),
          width: att.width && Number.isFinite(att.width) ? Math.round(att.width) : undefined,
          height: att.height && Number.isFinite(att.height) ? Math.round(att.height) : undefined,
          caption: att.caption ? clampStr(att.caption, 240) : undefined,
        });
      }
    }

    const cleanFollowUps = args.followUps
      ? args.followUps.slice(0, 100).map((f) => ({
          id: clampStr(f.id, 64),
          text: clampStr(f.text, 4000),
          createdAt: Number.isFinite(f.createdAt) ? f.createdAt : Date.now(),
        }))
      : undefined;

    if (
      existing &&
      access.isSharedMember &&
      hasConcurrentEditConflict(existing.updatedAt, args.expectedUpdatedAt)
    ) {
      throw new ConvexError(
        'Someone else updated this thought just now. Reload to see their version before saving.'
      );
    }

    const now = Date.now();
    const payload = {
      spaceId: args.spaceId,
      title: args.title ? clampStr(args.title, 200) : '',
      body: clampStr(args.body, 50_000),
      passage: args.passage ? clampStr(args.passage, 10_000) : undefined,
      sourceTitle: args.sourceTitle ? clampStr(args.sourceTitle, 200) : undefined,
      sourceAuthor: args.sourceAuthor ? clampStr(args.sourceAuthor, 120) : undefined,
      sourceUrl: sanitizeHttpUrl(args.sourceUrl),
      sourceThumbnailUrl: sanitizeImageUrl(args.sourceThumbnailUrl),
      sourceMeta: args.sourceMeta ? clampStr(args.sourceMeta, 120) : undefined,
      attachments: cleanAttachments.length > 0 ? cleanAttachments : undefined,
      tags: sanitizeTags(args.tags),
      pinned: args.pinned,
      followUps: cleanFollowUps && cleanFollowUps.length > 0 ? cleanFollowUps : undefined,
      needsThought: args.needsThought ?? undefined,
      lastSurfacedAt: args.lastSurfacedAt ?? undefined,
      legacyKind: args.legacyKind ?? existing?.legacyKind,
      addedByName: existing?.addedByName ?? user.name,
      addedByUserId: existing?.addedByUserId ?? userId,
      updatedAt: now,
    };

    if (existing) {
      await patchWorkspaceNote(ctx, existing, payload);
      await markRecallSourceEdited(ctx, targetOwnerId, 'thought', args.id);
    } else {
      const current = await ctx.db
        .query('thoughts')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', targetOwnerId))
        .collect();
      const maxThoughts =
        plan.limits.maxNotes !== null && plan.limits.maxCommonplace !== null
          ? plan.limits.maxNotes + plan.limits.maxCommonplace
          : null;
      if (maxThoughts !== null && current.length >= maxThoughts) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${maxThoughts} thoughts. Delete some to make room.`
        );
      }
      await ctx.db.insert('thoughts', {
        ownerId: targetOwnerId,
        clientId: args.id,
        ...payload,
        createdAt: args.createdAt && Number.isFinite(args.createdAt) ? args.createdAt : now,
      });
    }
  },
});

export const deleteThought = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const found = await findWritableDoc(ctx, userId, (ownerId) =>
      ctx.db.query('thoughts').withIndex('by_owner_clientId', (q) => q.eq('ownerId', ownerId).eq('clientId', id)).first()
    );
    const existing = found?.doc ?? null;
    const ownerForDelete = found?.targetOwnerId ?? userId;

    if (existing) {
      for (const att of existing.attachments ?? []) {
        if (att.storageId) {
          const fileRec = await ctx.db
            .query('userFiles')
            .withIndex('by_storageId', (q) => q.eq('storageId', att.storageId!))
            .first();
          if (fileRec && (fileRec.ownerId === userId || fileRec.ownerId === ownerForDelete)) {
            try { await ctx.storage.delete(att.storageId); } catch { /* ignore */ }
            await ctx.db.delete(fileRec._id);
          }
        }
      }
      await ctx.db.delete(existing._id);
      await deleteRecallForSource(ctx, ownerForDelete, 'thought', id);

      // Its cards on the canvas would stay behind empty. A guest only reaches the shared space.
      const cards = ownerForDelete === userId
        ? await ctx.db.query('canvasItems').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerForDelete)).collect()
        : await ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerForDelete).eq('spaceId', existing.spaceId)).collect();
      for (const card of cards) {
        if (card.kind !== 'note_ref' || card.refNoteId !== id) continue;
        await ctx.db.delete(card._id);
        await markDeleted(ctx, ownerForDelete, 'canvas_item', card.clientId);
        await deleteRecallForSource(ctx, ownerForDelete, 'canvas_item', card.clientId);
        await deleteConnectionsOf(ctx, ownerForDelete, card.clientId);
      }
    }
    await markDeleted(ctx, ownerForDelete, 'thought', id);

    // The old note or quote this thought came from has the same id. Left in place, the
    // migration into Thoughts would bring the thought back on the next visit.
    if (ownerForDelete === userId) {
      const [note, quote] = await Promise.all([
        ctx.db.query('notes').withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id)).first(),
        ctx.db.query('commonplace').withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id)).first(),
      ]);
      if (note) await ctx.db.delete(note._id);
      if (quote) await ctx.db.delete(quote._id);
    }

    await deleteConnectionsOf(ctx, ownerForDelete, id);
  },
});

/**
 * Idempotent, additive migration from legacy `notes` and `commonplace` tables into `thoughts`.
 * Keeps old `notes` and `commonplace` rows untouched as a safety backup.
 */
export const migrateLegacyToThoughts = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;

    const [notes, commonplace, existingThoughts, existingConns] = await Promise.all([
      ctx.db.query('notes').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('commonplace').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('thoughts').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('connections').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ]);

    const seen = new Set(existingThoughts.map((t) => t.clientId));
    let notesIn = 0;
    let quotesIn = 0;

    for (const n of notes) {
      if (seen.has(n.clientId)) continue;
      seen.add(n.clientId);
      if (await isDeleted(ctx, [userId], 'thought', n.clientId)) {
        await ctx.db.delete(n._id);
        continue;
      }
      notesIn++;
      await ctx.db.insert('thoughts', {
        ownerId: userId,
        clientId: n.clientId,
        spaceId: n.spaceId,
        title: n.title || '',
        body: n.body || '',
        tags: n.tags ?? [],
        pinned: Boolean(n.pinned),
        legacyKind: 'note',
        createdAt: n.updatedAt || Date.now(),
        updatedAt: n.updatedAt || Date.now(),
      });
    }

    for (const cp of commonplace) {
      if (seen.has(cp.clientId)) continue;
      seen.add(cp.clientId);
      if (await isDeleted(ctx, [userId], 'thought', cp.clientId)) {
        await ctx.db.delete(cp._id);
        continue;
      }
      quotesIn++;
      const isPersonalThought = cp.kind === 'thought';
      const body = isPersonalThought
        ? [cp.content, cp.reflection].filter(Boolean).join('\n\n')
        : cp.reflection || '';
      const passage = isPersonalThought ? undefined : cp.content || undefined;

      await ctx.db.insert('thoughts', {
        ownerId: userId,
        clientId: cp.clientId,
        spaceId: cp.spaceId,
        title: '',
        body,
        passage,
        sourceTitle: cp.sourceTitle || undefined,
        sourceAuthor: cp.sourceAuthor || undefined,
        sourceUrl: cp.sourceUrl || undefined,
        sourceMeta: cp.sourceMeta || undefined,
        tags: cp.tags ?? [],
        pinned: false,
        legacyKind: 'commonplace',
        createdAt: cp.createdAt || Date.now(),
        updatedAt: cp.createdAt || Date.now(),
      });

      if (cp.linkedNoteId) {
        const linked = existingConns.some(
          (c) =>
            (c.fromId === cp.clientId && c.toId === cp.linkedNoteId) ||
            (c.fromId === cp.linkedNoteId && c.toId === cp.clientId)
        );
        if (!linked) {
          await ctx.db.insert('connections', {
            ownerId: userId,
            clientId: `conn-mig-${cp.clientId}`,
            spaceId: cp.spaceId,
            fromId: cp.clientId,
            fromType: 'thought',
            toId: cp.linkedNoteId,
            toType: 'thought',
            label: 'linked',
            createdAt: cp.createdAt || Date.now(),
          });
        }
      }
    }

    return {
      notesIn,
      quotesIn,
      thoughtsOut: existingThoughts.length + notesIn + quotesIn,
    };
  },
});

/** Creates one clean empty space for brand-new accounts (Phase 6: no dummy demo content). */
export const ensureFirstEmptySpace = mutation({
  args: { sessionToken: v.string(), name: v.optional(v.string()) },
  handler: async (ctx, { sessionToken, name }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    const existing = await ctx.db
      .query('spaces')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .first();
    if (existing) return { created: false, spaceId: existing.clientId };

    const clientId = `space-${Date.now().toString(36)}`;
    await ctx.db.insert('spaces', {
      ownerId: userId,
      clientId,
      name: clampStr(name?.trim() || 'My space', 80),
      accent: 'cobalt',
      motif: 'arch',
      createdAt: Date.now(),
    });
    return { created: true, spaceId: clientId };
  },
});

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  // Block IPv4 private/loopback/link-local/metadata ranges and raw IPv6 literals
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const parts = h.split('.').map(Number);
    if (parts.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  if (h.includes(':')) return true; // block raw IPv6 addresses
  return false;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpsThumb(raw: string | null | undefined, base?: URL): string | null {
  if (!raw?.trim()) return null;
  try {
    const resolved = base ? new URL(raw.trim(), base) : new URL(raw.trim());
    if (resolved.protocol !== 'https:') return null;
    if (isPrivateOrBlockedHost(resolved.hostname)) return null;
    return resolved.toString().slice(0, 1000);
  } catch {
    return null;
  }
}

function extractMetaContent(html: string, names: string[]): string | null {
  for (const name of names) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r1 = new RegExp(
      `<meta[^>]+(?:property|name)=["']${esc}["'][^>]+content=["']([^"']{1,600})["']`,
      'i'
    );
    const r2 = new RegExp(
      `<meta[^>]+content=["']([^"']{1,600})["'][^>]+(?:property|name)=["']${esc}["']`,
      'i'
    );
    const m = r1.exec(html) ?? r2.exec(html);
    if (m?.[1]?.trim()) return decodeHtmlEntities(m[1]);
  }
  return null;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4000): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'beRuang-LinkPreview/1.0',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const allowLinkPreview = internalMutation({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionToken }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `link-preview:${user.userId}`, 60, 60_000);
  },
});

/**
 * Safely fetches rich link preview metadata (title, thumbnailUrl, author, description).
 * - Uses official public oEmbed for YouTube, TikTok, and X/Twitter (no API keys).
 * - Uses SSRF-protected HTML head parsing for normal websites + best-effort public Instagram OG tags.
 * - Never blocks saving if any upstream site declines or times out.
 */
export const fetchLinkTitle = action({
  args: { url: v.string(), sessionToken: v.optional(v.string()) },
  handler: async (
    ctx,
    { url, sessionToken }
  ): Promise<{
    title: string | null;
    thumbnailUrl: string | null;
    author: string | null;
    description: string | null;
  }> => {
    const empty = { title: null, thumbnailUrl: null, author: null, description: null };
    // Only for people who are signed in: otherwise anyone could make our server visit pages for them.
    try {
      await ctx.runMutation(internal.workspace.allowLinkPreview, { sessionToken });
    } catch {
      return empty;
    }
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      return empty;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return empty;
    if (isPrivateOrBlockedHost(parsed.hostname)) return empty;

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    const encoded = encodeURIComponent(parsed.toString());

    // 1. YouTube official public oEmbed (title + author + hq thumbnail)
    if (host === 'youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com')) {
      const data = await fetchJsonWithTimeout(
        `https://www.youtube.com/oembed?url=${encoded}&format=json`
      );
      if (data) {
        return {
          title: typeof data.title === 'string' ? data.title.trim().slice(0, 160) : null,
          thumbnailUrl: safeHttpsThumb(
            typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null
          ),
          author: typeof data.author_name === 'string' ? data.author_name.trim().slice(0, 80) : null,
          description: null,
        };
      }
      return empty;
    }

    // 2. TikTok official public oEmbed (title + creator + thumbnail!)
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      const data = await fetchJsonWithTimeout(`https://www.tiktok.com/oembed?url=${encoded}`);
      if (data) {
        return {
          title: typeof data.title === 'string' ? data.title.trim().slice(0, 160) : null,
          thumbnailUrl: safeHttpsThumb(
            typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null
          ),
          author: typeof data.author_name === 'string' ? data.author_name.trim().slice(0, 80) : null,
          description: null,
        };
      }
      return empty;
    }

    // 3. X / Twitter rich preview (public FxTwitter metadata + official publish.twitter.com oEmbed fallback)
    if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com')) {
      const statusMatch = /^\/([^/]+)\/status(?:es)?\/(\d{1,25})/i.exec(parsed.pathname);
      const twitterCanonical = statusMatch
        ? `https://twitter.com/${statusMatch[1]}/status/${statusMatch[2]}`
        : `https://twitter.com${parsed.pathname}`;

      const [fxData, oembedData] = await Promise.all([
        statusMatch
          ? fetchJsonWithTimeout(
              `https://api.fxtwitter.com/${encodeURIComponent(statusMatch[1])}/status/${statusMatch[2]}`
            )
          : Promise.resolve(null),
        fetchJsonWithTimeout(
          `https://publish.twitter.com/oembed?url=${encodeURIComponent(twitterCanonical)}&omit_script=true&dnt=true`
        ),
      ]);

      let author: string | null = null;
      let snippet: string | null = null;
      let thumbnailUrl: string | null = null;

      if (fxData && typeof fxData.tweet === 'object' && fxData.tweet !== null) {
        const tweet = fxData.tweet as Record<string, unknown>;
        if (typeof tweet.text === 'string' && tweet.text.trim()) {
          snippet = tweet.text.replace(/\s+/g, ' ').trim().slice(0, 260);
        }
        if (typeof tweet.author === 'object' && tweet.author !== null) {
          const a = tweet.author as Record<string, unknown>;
          const name = typeof a.name === 'string' ? a.name.trim() : '';
          const handle = typeof a.screen_name === 'string' ? a.screen_name.trim() : '';
          author = (name && handle ? `${name} (@${handle})` : name || (handle ? `@${handle}` : '')).slice(0, 80) || null;
          if (typeof a.avatar_url === 'string') {
            thumbnailUrl = safeHttpsThumb(a.avatar_url);
          }
        }
        if (typeof tweet.media === 'object' && tweet.media !== null) {
          const media = tweet.media as Record<string, unknown>;
          const photos = Array.isArray(media.photos) ? (media.photos as Array<Record<string, unknown>>) : [];
          const videos = Array.isArray(media.videos) ? (media.videos as Array<Record<string, unknown>>) : [];
          const mediaThumb =
            (typeof photos[0]?.url === 'string' ? safeHttpsThumb(photos[0].url) : null) ??
            (typeof videos[0]?.thumbnail_url === 'string' ? safeHttpsThumb(videos[0].thumbnail_url) : null);
          if (mediaThumb) thumbnailUrl = mediaThumb;
        }
      }

      if (oembedData) {
        if (!author && typeof oembedData.author_name === 'string') {
          author = oembedData.author_name.trim().slice(0, 80) || null;
        }
        if (!snippet && typeof oembedData.html === 'string') {
          const pMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(oembedData.html);
          if (pMatch?.[1]) {
            snippet = decodeHtmlEntities(pMatch[1].replace(/<[^>]+>/g, ' ')).slice(0, 260) || null;
          }
        }
      }

      if (snippet || author || thumbnailUrl) {
        return {
          title: snippet ? snippet.slice(0, 120) : author ? `Post by ${author}` : null,
          thumbnailUrl,
          author,
          description: snippet,
        };
      }
      return empty;
    }

    // 4. General websites + best-effort public Instagram OG tags (SSRF-protected)
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'beRuang-LinkPreview/1.0',
        },
      });
      if (!res.ok) return empty;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('xhtml')) return empty;

      const reader = res.body?.getReader();
      if (!reader) return empty;
      const decoder = new TextDecoder();
      let html = '';
      while (html.length < 65_536) {
        const { value, done } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
        if (/<\/head>/i.test(html)) break;
      }
      try { await reader.cancel(); } catch { /* ignore */ }

      const ogTitle = extractMetaContent(html, ['og:title', 'twitter:title']);
      const titleTag = /<title[^>]*>([^<]{1,240})<\/title>/i.exec(html);
      const title = (ogTitle ?? (titleTag?.[1] ? decodeHtmlEntities(titleTag[1]) : ''))
        .slice(0, 160) || null;

      const rawImg = extractMetaContent(html, ['og:image', 'og:image:secure_url', 'twitter:image', 'twitter:image:src']);
      const thumbnailUrl = safeHttpsThumb(rawImg, parsed);
      const description = extractMetaContent(html, ['og:description', 'description', 'twitter:description'])?.slice(0, 220) ?? null;
      const author = extractMetaContent(html, ['author', 'og:site_name'])?.slice(0, 80) ?? null;

      return { title, thumbnailUrl, author, description };
    } catch {
      return empty;
    } finally {
      clearTimeout(timer);
    }
  },
});
