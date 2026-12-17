import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireSessionUser } from './auth';
import { enforceRateLimit } from './rateLimit';

const MAX_SPACES_PER_USER = 20;
const MAX_NOTES_PER_USER = 300;
const MAX_TODOS_PER_USER = 400;
const MAX_CANVAS_ITEMS_PER_USER = 300;
const MAX_DRAWINGS_PER_USER = 600;
const MAX_COMMONPLACE_PER_USER = 300;
const MAX_CONNECTIONS_PER_USER = 600;

const MAX_FILES_PER_USER = 40;
const MAX_BYTES_PER_USER = 15 * 1024 * 1024; // 15 MB per user
const MAX_SINGLE_FILE_BYTES = 600 * 1024; // 600 KB per compressed WebP/photo
const ALLOWED_IMAGE_MIME = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);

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
  if (!val || val.length > 64) throw new Error(`Invalid ${field}.`);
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
  if (trimmed.length > 2048) throw new Error('URL is too long.');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    throw new Error('Only valid http:// or https:// URLs are allowed.');
  }
  throw new Error('Only http:// or https:// URLs are allowed.');
}

function sanitizeImageUrl(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (SAFE_POSTER_RE.test(trimmed)) return trimmed;
  return sanitizeHttpUrl(trimmed);
}

function assertFinite(n: number, min: number, max: number, label: string): number {
  if (!Number.isFinite(n)) throw new Error(`Invalid ${label}.`);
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

    const resolvedCanvasItems = await Promise.all(
      canvasItems.map(async (item) => {
        let imageUrl = item.imageUrl;
        if (item.storageId) {
          const url = await ctx.storage.getUrl(item.storageId);
          if (url) imageUrl = url;
        }
        return {
          id: item.clientId,
          spaceId: item.spaceId,
          kind: item.kind,
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
          zIndex: item.zIndex,
          tone: item.tone,
          title: item.title,
          content: item.content,
          imageUrl,
          storageId: item.storageId,
          swatches: item.swatches,
          refNoteId: item.refNoteId,
          linkUrl: item.linkUrl,
          tags: item.tags ?? [],
          sourceLabel: item.sourceLabel,
          updatedAt: item.updatedAt,
        };
      })
    );

    return {
      spaces: spaces
        .map((s) => ({
          id: s.clientId,
          name: s.name,
          accent: s.accent,
          motif: s.motif,
          createdAt: s.createdAt,
        }))
        .sort((a, b) => a.createdAt - b.createdAt),
      notes: notes
        .map((n) => ({
          id: n.clientId,
          spaceId: n.spaceId,
          title: n.title,
          body: n.body,
          tags: n.tags,
          pinned: n.pinned,
          updatedAt: n.updatedAt,
        }))
        .sort((a, b) => b.updatedAt - a.updatedAt),
      todos: todos
        .map((t) => ({
          id: t.clientId,
          spaceId: t.spaceId,
          title: t.title,
          done: t.done,
          priority: t.priority,
          dueDate: t.dueDate,
          linkedNoteId: t.linkedNoteId,
          createdAt: t.createdAt,
        }))
        .sort((a, b) => b.createdAt - a.createdAt),
      canvasItems: resolvedCanvasItems,
      drawings: drawings
        .map((d) => {
          let points: [number, number][] = [];
          try {
            points = JSON.parse(d.pointsJson) as [number, number][];
          } catch {
            points = [];
          }
          return {
            id: d.clientId,
            spaceId: d.spaceId,
            tool: d.tool,
            color: d.color,
            size: d.size,
            points,
            createdAt: d.createdAt,
          };
        })
        .sort((a, b) => a.createdAt - b.createdAt),
      commonplace: commonplace
        .map((c) => ({
          id: c.clientId,
          spaceId: c.spaceId,
          kind: c.kind,
          content: c.content,
          reflection: c.reflection,
          sourceTitle: c.sourceTitle,
          sourceAuthor: c.sourceAuthor,
          sourceUrl: c.sourceUrl,
          sourceMeta: c.sourceMeta,
          tags: c.tags,
          tone: c.tone,
          linkedNoteId: c.linkedNoteId,
          createdAt: c.createdAt,
        }))
        .sort((a, b) => b.createdAt - a.createdAt),
      connections: connections.map((c) => ({
        id: c.clientId,
        spaceId: c.spaceId,
        fromId: c.fromId,
        fromType: c.fromType,
        toId: c.toId,
        toType: c.toType,
        label: c.label,
        createdAt: c.createdAt,
      })),
    };
  },
});

/** Server-controlled starter seeding — zero client-supplied arrays */
export const seedIfEmpty = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, { sessionToken }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    const existing = await ctx.db
      .query('spaces')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .first();
    if (existing) return { seeded: false };

    const now = Date.now();

    const starterSpaces = [
      { id: 'space-design', name: 'Design & visuals', accent: 'vermilion', motif: 'arch', createdAt: now - 4000 },
      { id: 'space-styling', name: 'Styling & mood', accent: 'orchid', motif: 'circle', createdAt: now - 3000 },
      { id: 'space-work', name: 'Work & projects', accent: 'cobalt', motif: 'blocks', createdAt: now - 2000 },
      { id: 'space-daily', name: 'Daily notes', accent: 'marigold', motif: 'wave', createdAt: now - 1000 },
    ];
    for (const s of starterSpaces) {
      await ctx.db.insert('spaces', { ownerId: userId, clientId: s.id, name: s.name, accent: s.accent, motif: s.motif, createdAt: s.createdAt });
    }

    await ctx.db.insert('notes', {
      ownerId: userId,
      clientId: 'note-direction',
      spaceId: 'space-design',
      title: 'Visual direction — bold & tactile',
      body: 'Core creative pillars for this season:\n\n[x] Warm paper grounds paired with cobalt, vermilion, and marigold\n[ ] Oversized geometric silhouettes and crisp ink hairlines\n[ ] Keep layouts spacious so photographs and color studies breathe',
      tags: ['palette', 'direction', 'studio'],
      pinned: true,
      updatedAt: now - 50000,
    });
    await ctx.db.insert('notes', {
      ownerId: userId,
      clientId: 'note-outfit',
      spaceId: 'space-styling',
      title: 'Weekend capsule & layering notes',
      body: 'Look ideas to test:\n\n[ ] Boxy ecru jacket over cobalt knit + wide pleated trouser\n[ ] Monochrome charcoal base with one bright tangerine tote\n[x] Silver chunky rings + structured canvas sneakers',
      tags: ['styling', 'capsule'],
      pinned: false,
      updatedAt: now - 40000,
    });

    await ctx.db.insert('todos', {
      ownerId: userId,
      clientId: 'todo-1',
      spaceId: 'space-design',
      title: 'Collect 5 typography poster references onto the board',
      done: false,
      priority: 'high',
      linkedNoteId: 'note-direction',
      createdAt: now - 25000,
    });
    await ctx.db.insert('todos', {
      ownerId: userId,
      clientId: 'todo-2',
      spaceId: 'space-design',
      title: 'Test cobalt + vermilion contrast on ink buttons',
      done: true,
      priority: 'medium',
      linkedNoteId: 'note-direction',
      createdAt: now - 24000,
    });

    const starterItems = [
      {
        clientId: 'ci-welcome',
        spaceId: 'space-design',
        kind: 'sticky',
        x: 40,
        y: 52,
        width: 280,
        height: 192,
        zIndex: 1,
        tone: 'marigold',
        title: 'Studio playground',
        content: 'Drag cards anywhere, switch to the Pen tool to sketch, or click the link icon to connect ideas.',
        updatedAt: now - 15000,
      },
      {
        clientId: 'ci-palette',
        spaceId: 'space-design',
        kind: 'swatch',
        x: 460,
        y: 48,
        width: 344,
        height: 196,
        zIndex: 2,
        tone: 'paper',
        title: 'Signature bright palette',
        content: 'Click any swatch to copy its hex code',
        swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
        tags: ['palette', 'color'],
        sourceLabel: 'beRuang studio system',
        updatedAt: now - 14000,
      },
      {
        clientId: 'ci-noteref',
        spaceId: 'space-design',
        kind: 'note_ref',
        x: 56,
        y: 332,
        width: 320,
        height: 192,
        zIndex: 3,
        tone: 'cobalt',
        title: 'Visual direction — bold & tactile',
        content: 'Connected full note — double-click to edit',
        refNoteId: 'note-direction',
        updatedAt: now - 13000,
      },
      {
        clientId: 'ci-todos',
        spaceId: 'space-design',
        kind: 'todo_list',
        x: 488,
        y: 332,
        width: 316,
        height: 204,
        zIndex: 4,
        tone: 'mint',
        title: 'Live space checklist',
        content: 'Synced directly with your Tasks view',
        updatedAt: now - 12000,
      },
      {
        clientId: 'ci-poster-1',
        spaceId: 'space-design',
        kind: 'image',
        x: 860,
        y: 56,
        width: 260,
        height: 330,
        zIndex: 5,
        tone: 'paper',
        title: 'Bauhaus arch composition',
        content: 'Cobalt, marigold, and vermilion balance study',
        imageUrl: '/posters/bauhaus-arch.svg',
        tags: ['poster', 'geometry', 'bright'],
        sourceLabel: 'Studio archive',
        updatedAt: now - 11500,
      },
      {
        clientId: 'ci-poster-2',
        spaceId: 'space-design',
        kind: 'image',
        x: 860,
        y: 420,
        width: 280,
        height: 260,
        zIndex: 6,
        tone: 'paper',
        title: 'Modular color blocks',
        content: 'Orchid and mint contrast with deep ink border',
        imageUrl: '/posters/color-blocks.svg',
        tags: ['color', 'layout'],
        sourceLabel: 'Studio archive',
        updatedAt: now - 11200,
      },
    ];
    for (const item of starterItems) {
      await ctx.db.insert('canvasItems', { ownerId: userId, ...item });
    }

    await ctx.db.insert('commonplace', {
      ownerId: userId,
      clientId: 'cp-1',
      spaceId: 'space-design',
      kind: 'quote',
      content: 'Good design is as little design as possible — less, but better, because it concentrates on the essential aspects.',
      reflection: 'Keep the structure calm and let bold accents carry meaning.',
      sourceTitle: 'Ten Principles for Good Design',
      sourceAuthor: 'Dieter Rams',
      sourceMeta: 'Essay · Principle 10',
      tags: ['design', 'clarity'],
      tone: 'marigold',
      linkedNoteId: 'note-direction',
      createdAt: now - 60000,
    });

    await ctx.db.insert('connections', {
      ownerId: userId,
      clientId: 'conn-1',
      spaceId: 'space-design',
      fromId: 'ci-welcome',
      fromType: 'canvas_item',
      toId: 'ci-palette',
      toType: 'canvas_item',
      label: 'color study',
      createdAt: now - 9000,
    });
    await ctx.db.insert('connections', {
      ownerId: userId,
      clientId: 'conn-2',
      spaceId: 'space-design',
      fromId: 'ci-palette',
      fromType: 'canvas_item',
      toId: 'ci-noteref',
      toType: 'canvas_item',
      label: 'feeds brief',
      createdAt: now - 8500,
    });
    await ctx.db.insert('connections', {
      ownerId: userId,
      clientId: 'conn-3',
      spaceId: 'space-design',
      fromId: 'ci-noteref',
      fromType: 'canvas_item',
      toId: 'ci-todos',
      toType: 'canvas_item',
      label: 'next actions',
      createdAt: now - 8000,
    });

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
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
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
      const current = await ctx.db
        .query('spaces')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect();
      if (current.length >= MAX_SPACES_PER_USER) {
        throw new Error(`Maximum of ${MAX_SPACES_PER_USER} spaces reached.`);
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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    assertId(args.id, 'note id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new Error('Space not found.');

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
      const current = await ctx.db
        .query('notes')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect();
      if (current.length >= MAX_NOTES_PER_USER) {
        throw new Error(`Maximum of ${MAX_NOTES_PER_USER} notes reached.`);
      }
      await ctx.db.insert('notes', { ownerId: userId, clientId: args.id, ...payload });
    }
  },
});

export const deleteNote = mutation({
  args: { sessionToken: v.string(), id: v.string() },
  handler: async (ctx, { sessionToken, id }) => {
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    assertId(args.id, 'todo id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new Error('Space not found.');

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
      const current = await ctx.db
        .query('todos')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect();
      if (current.length >= MAX_TODOS_PER_USER) {
        throw new Error(`Maximum of ${MAX_TODOS_PER_USER} tasks reached.`);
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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    swatches: v.optional(v.array(v.string())),
    refNoteId: v.optional(v.string()),
    linkUrl: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sourceLabel: v.optional(v.string()),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    assertId(args.id, 'card id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new Error('Space not found.');

    // Strict storageId ownership + file size & MIME validation (blocks IDOR & storage DoS!)
    let validatedStorageId = args.storageId;
    if (validatedStorageId) {
      const existingFile = await ctx.db
        .query('userFiles')
        .withIndex('by_storageId', (q) => q.eq('storageId', validatedStorageId!))
        .first();

      if (existingFile) {
        if (existingFile.ownerId !== userId) {
          throw new Error('FORBIDDEN: File belongs to another account.');
        }
      } else {
        // Also ensure no other user's canvasItem already references this storageId
        const otherRef = await ctx.db
          .query('canvasItems')
          .withIndex('by_storageId', (q) => q.eq('storageId', validatedStorageId!))
          .first();
        if (otherRef && otherRef.ownerId !== userId) {
          throw new Error('FORBIDDEN: File belongs to another account.');
        }

        const meta = await ctx.db.system.get(validatedStorageId);
        if (!meta) {
          throw new Error('Uploaded file not found.');
        }
        const mime = meta.contentType ?? '';
        if (!ALLOWED_IMAGE_MIME.has(mime) || meta.size > MAX_SINGLE_FILE_BYTES) {
          await ctx.storage.delete(validatedStorageId);
          throw new Error('Only WebP, PNG, JPG, or GIF images up to 600 KB are allowed.');
        }

        const userFiles = await ctx.db
          .query('userFiles')
          .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
          .collect();
        const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
        if (userFiles.length >= MAX_FILES_PER_USER || totalBytes + meta.size > MAX_BYTES_PER_USER) {
          await ctx.storage.delete(validatedStorageId);
          throw new Error('Image storage quota reached for your account (15 MB / 40 photos).');
        }

        await ctx.db.insert('userFiles', {
          ownerId: userId,
          storageId: validatedStorageId,
          sizeBytes: meta.size,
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
      if (current.length >= MAX_CANVAS_ITEMS_PER_USER) {
        throw new Error(`Maximum of ${MAX_CANVAS_ITEMS_PER_USER} board cards reached.`);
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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    assertId(args.id, 'drawing id');
    assertId(args.spaceId, 'space id');

    if (!HEX_COLOR_RE.test(args.color)) throw new Error('Invalid ink color.');
    if (args.pointsJson.length > 30_000) throw new Error('Stroke is too long.');

    let parsed: unknown;
    try {
      parsed = JSON.parse(args.pointsJson);
    } catch {
      throw new Error('Malformed stroke points.');
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 2000) {
      throw new Error('Invalid stroke point count.');
    }
    const cleanPoints: [number, number][] = [];
    for (const pt of parsed) {
      if (
        !Array.isArray(pt) ||
        pt.length !== 2 ||
        !Number.isFinite(pt[0]) ||
        !Number.isFinite(pt[1])
      ) {
        throw new Error('Invalid stroke coordinate.');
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
    if (!ownedSpace) throw new Error('Space not found.');

    const dup = await ctx.db
      .query('drawings')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();
    if (dup) return;

    const current = await ctx.db
      .query('drawings')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .collect();
    if (current.length >= MAX_DRAWINGS_PER_USER) {
      throw new Error(`Maximum of ${MAX_DRAWINGS_PER_USER} strokes reached.`);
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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    assertId(args.id, 'entry id');
    assertId(args.spaceId, 'space id');

    const ownedSpace = await ctx.db
      .query('spaces')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.spaceId))
      .first();
    if (!ownedSpace) throw new Error('Space not found.');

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
      const current = await ctx.db
        .query('commonplace')
        .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
        .collect();
      if (current.length >= MAX_COMMONPLACE_PER_USER) {
        throw new Error(`Maximum of ${MAX_COMMONPLACE_PER_USER} commonplace entries reached.`);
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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, args.sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);
    assertId(args.id, 'connection id');
    assertId(args.spaceId, 'space id');
    if (args.fromId === args.toId) return;

    const dup = await ctx.db
      .query('connections')
      .withIndex('by_owner_clientId', (q) => q.eq('ownerId', userId).eq('clientId', args.id))
      .first();
    if (dup) return;

    const current = await ctx.db
      .query('connections')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .collect();
    if (current.length >= MAX_CONNECTIONS_PER_USER) {
      throw new Error(`Maximum of ${MAX_CONNECTIONS_PER_USER} connections reached.`);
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
    const { userId } = await requireSessionUser(ctx, sessionToken);
    await enforceRateLimit(ctx, `write:${userId}`, 150, 60_000);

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
    const { userId } = await requireSessionUser(ctx, sessionToken);

    // Anti-spam file upload rate limit (20 uploads / hour per user)
    await enforceRateLimit(
      ctx,
      `upload:${userId}`,
      20,
      60 * 60 * 1000,
      'Upload limit reached for this hour. Please wait a bit before uploading more photos.'
    );

    const userFiles = await ctx.db
      .query('userFiles')
      .withIndex('by_ownerId', (q) => q.eq('ownerId', userId))
      .collect();
    const totalBytes = userFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    if (userFiles.length >= MAX_FILES_PER_USER || totalBytes >= MAX_BYTES_PER_USER) {
      throw new Error('Photo quota reached (40 photos / 15 MB per account). Delete older photos or paste image URLs.');
    }

    return await ctx.storage.generateUploadUrl();
  },
});
