import { mutation, query, type MutationCtx } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireSessionUser, type SessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';
import { starterContent } from './starterContent';
import {
  TEST_ACCOUNT_RATE_LIMITS,
  resolveEffectivePlanForUser,
  storageLimitError,
} from './plansHelper';

const ALLOWED_IMAGE_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);

async function enforceWorkspaceWriteLimit(ctx: MutationCtx, user: SessionUser): Promise<void> {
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
  v.literal('link')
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
  v.literal('note'),
  v.literal('todo'),
  v.literal('commonplace')
);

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

    const [spaces, notes, todos, canvasItems, drawings, commonplace, connections] = await Promise.all([
      ctx.db.query('spaces').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('notes').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('todos').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('canvasItems').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('drawings').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('commonplace').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
      ctx.db.query('connections').withIndex('by_ownerId', (q) => q.eq('ownerId', userId)).collect(),
    ]);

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

    return {
      skippedCount,
      spaces: safeMap(spaces, (s) => ({
        id: s.clientId,
        name: s.name || 'Untitled space',
        accent: s.accent || 'cobalt',
        motif: s.motif || 'arch',
        createdAt: s.createdAt || 0,
      })).sort((a, b) => a.createdAt - b.createdAt),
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
    if (!space) return;
    await ctx.db.delete(space._id);

    const [notes, todos, items, drawings, cpItems, conns] = await Promise.all([
      ctx.db.query('notes').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('todos').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('drawings').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('commonplace').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
      ctx.db.query('connections').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', id)).collect(),
    ]);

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

    const [fromConns, toConns] = await Promise.all([
      ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', userId).eq('fromId', id)).collect(),
      ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', userId).eq('toId', id)).collect(),
    ]);
    for (const c of [...fromConns, ...toConns]) await ctx.db.delete(c._id);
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
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'todo id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Space not found.');

    const existing = await ctx.db
      .query('todos')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();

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
      const [plan, current] = await Promise.all([
        resolveEffectivePlanForUser(ctx, userPlanInput(user)),
        ctx.db
          .query('todos')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .collect(),
      ]);
      if (plan.limits.maxTodos !== null && current.length >= plan.limits.maxTodos) {
        throw new ConvexError(
          `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxTodos} tasks. Delete some to make room.`
        );
      }
      await ctx.db.insert('todos', {
        ownerId: userId,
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

    const existing = await ctx.db
      .query('todos')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();
    if (existing) await ctx.db.delete(existing._id);

    const [fromConns, toConns] = await Promise.all([
      ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', userId).eq('fromId', id)).collect(),
      ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', userId).eq('toId', id)).collect(),
    ]);
    for (const c of [...fromConns, ...toConns]) await ctx.db.delete(c._id);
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
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'card id');
    assertId(args.spaceId, 'space id');

    const [ownedSpace, plan] = await Promise.all([
      ctx.db
        .query('spaces')
        .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
        .first(),
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
    ]);
    if (!ownedSpace) throw new ConvexError('Space not found.');

    // Strict storageId ownership + file size & MIME validation (blocks IDOR & storage DoS!)
    let validatedStorageId = args.storageId;
    if (validatedStorageId) {
      const existingFile = await ctx.db
        .query('userFiles')
        .withIndex('by_storageId', (q) => q.eq('storageId', validatedStorageId!))
        .first();

      if (existingFile) {
        if (existingFile.ownerId !== userId) {
          throw new ConvexError('That photo belongs to another account.');
        }
      } else {
        // Also ensure no other user's canvasItem already references this storageId
        const otherRef = await ctx.db
          .query('canvasItems')
          .withIndex('by_storageId', (q) => q.eq('storageId', validatedStorageId!))
          .first();
        if (otherRef && otherRef.ownerId !== userId) {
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
        const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
        const maxStorageBytes =
          plan.limits.maxStorageMb !== null ? plan.limits.maxStorageMb * 1024 * 1024 : null;
        const overFileCount =
          plan.limits.maxFiles !== null && userFiles.length >= plan.limits.maxFiles;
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

    const existing = await ctx.db
      .query('canvasItems')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();

    // Never store giant data: URIs in DB when storageId is set
    const safeImageUrl = validatedStorageId ? undefined : sanitizeImageUrl(args.imageUrl);
    const safeLinkUrl = sanitizeHttpUrl(args.linkUrl);

    const payload = {
      ownerId: userId,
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
      updatedAt: Date.now(),
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
    } else {
      const current = await ctx.db
        .query('canvasItems')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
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

    const existing = await ctx.db
      .query('canvasItems')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();

    if (existing) {
      if (existing.storageId) {
        const fileRec = await ctx.db
          .query('userFiles')
          .withIndex('by_storageId', (q) => q.eq('storageId', existing.storageId!))
          .first();
        if (fileRec && fileRec.ownerId === userId) {
          await ctx.storage.delete(existing.storageId);
          await ctx.db.delete(fileRec._id);
        }
      }
      await ctx.db.delete(existing._id);
    }

    const [fromConns, toConns] = await Promise.all([
      ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', userId).eq('fromId', id)).collect(),
      ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', userId).eq('toId', id)).collect(),
    ]);
    for (const c of [...fromConns, ...toConns]) await ctx.db.delete(c._id);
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

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Space not found.');

    const dup = await ctx.db
      .query('drawings')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();
    if (dup) return;

    const [plan, current] = await Promise.all([
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
      ctx.db
        .query('drawings')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect(),
    ]);
    if (plan.limits.maxDrawings !== null && current.length >= plan.limits.maxDrawings) {
      throw new ConvexError(
        `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxDrawings} strokes. Delete some to make room.`
      );
    }

    await ctx.db.insert('drawings', {
      ownerId: userId,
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

    const existing = await ctx.db
      .query('drawings')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();
    if (existing) await ctx.db.delete(existing._id);
  },
});

export const clearSpaceDrawings = mutation({
  args: { sessionToken: v.string(), spaceId: v.string() },
  handler: async (ctx, { sessionToken, spaceId }) => {
    const user = await requireSessionUser(ctx, sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);

    const list = await ctx.db
      .query('drawings')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', userId).eq('spaceId', spaceId))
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

    const [fromConns, toConns] = await Promise.all([
      ctx.db.query('connections').withIndex('by_owner_fromId', (q) => q.eq('ownerId', userId).eq('fromId', id)).collect(),
      ctx.db.query('connections').withIndex('by_owner_toId', (q) => q.eq('ownerId', userId).eq('toId', id)).collect(),
    ]);
    for (const c of [...fromConns, ...toConns]) await ctx.db.delete(c._id);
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
  },
  handler: async (ctx, args) => {
    const user = await requireSessionUser(ctx, args.sessionToken);
    const { userId } = user;
    await enforceWorkspaceWriteLimit(ctx, user);
    assertId(args.id, 'connection id');
    assertId(args.spaceId, 'space id');
    if (args.fromId === args.toId) return;

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new ConvexError('Space not found.');

    const dup = await ctx.db
      .query('connections')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();
    if (dup) return;

    const [plan, current] = await Promise.all([
      resolveEffectivePlanForUser(ctx, userPlanInput(user)),
      ctx.db
        .query('connections')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect(),
    ]);
    if (plan.limits.maxConnections !== null && current.length >= plan.limits.maxConnections) {
      throw new ConvexError(
        `You’ve reached your ${plan.name} plan limit of ${plan.limits.maxConnections} connections. Delete some to make room.`
      );
    }

    await ctx.db.insert('connections', {
      ownerId: userId,
      clientId: args.id,
      spaceId: args.spaceId,
      fromId: clampStr(args.fromId, 64),
      fromType: args.fromType,
      toId: clampStr(args.toId, 64),
      toType: args.toType,
      label: args.label ? clampStr(args.label, 48) : undefined,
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

    const existing = await ctx.db
      .query('connections')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', id))
      .first();
    if (existing) await ctx.db.delete(existing._id);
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
    const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    const maxStorageBytes =
      plan.limits.maxStorageMb !== null ? plan.limits.maxStorageMb * 1024 * 1024 : null;
    const overFileCount = plan.limits.maxFiles !== null && userFiles.length >= plan.limits.maxFiles;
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

    try {
      await ctx.storage.delete(storageId);
    } catch {
      // Storage blob may already be missing; still remove tracking record.
    }
    await ctx.db.delete(fileRec._id);
  },
});
