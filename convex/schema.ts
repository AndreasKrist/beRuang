import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export default defineSchema({
  // Kept only so existing deployments can cleanly purge legacy vaultConfig rows
  vaultConfig: defineTable({
    ownerName: v.string(),
    ownerEmail: v.optional(v.string()),
    salt: v.string(),
    passwordHash: v.string(),
    failedAttempts: v.optional(v.number()),
    lockedUntil: v.optional(v.number()),
    createdAt: v.number(),
  }),

  rateLimits: defineTable({
    key: v.string(),
    count: v.number(),
    resetAt: v.number(),
  })
    .index('by_key', ['key'])
    .index('by_resetAt', ['resetAt']),

  users: defineTable({
    email: v.string(),
    name: v.string(),
    avatarUrl: v.optional(v.string()),
    googleSub: v.optional(v.string()),
    emailVerified: v.optional(v.boolean()),
    salt: v.optional(v.string()),
    passwordHash: v.optional(v.string()),
    failedAttempts: v.optional(v.number()),
    lockoutStep: v.optional(v.number()),
    lockedUntil: v.optional(v.number()),
    isOriginalOwner: v.optional(v.boolean()),
    isTestAccount: v.optional(v.boolean()),
    onboardingDone: v.optional(v.boolean()),
    aiRecapEnabled: v.optional(v.boolean()),
    role: v.optional(v.union(v.literal('user'), v.literal('admin'))),
    planId: v.optional(v.id('plans')),
    createdAt: v.number(),
  })
    .index('by_email', ['email'])
    .index('by_googleSub', ['googleSub'])
    .index('by_role', ['role'])
    .index('by_planId', ['planId']),

  plans: defineTable({
    slug: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    accent: v.string(),
    priceMonthly: v.number(),
    currency: v.string(),
    billingPeriod: v.string(),
    maxSpaces: v.union(v.number(), v.null()),
    maxStorageMb: v.union(v.number(), v.null()),
    maxFiles: v.union(v.number(), v.null()),
    maxFileSizeKb: v.number(),
    maxNotes: v.optional(v.union(v.number(), v.null())),
    maxTodos: v.optional(v.union(v.number(), v.null())),
    maxCanvasItems: v.optional(v.union(v.number(), v.null())),
    maxDrawings: v.optional(v.union(v.number(), v.null())),
    maxCommonplace: v.optional(v.union(v.number(), v.null())),
    maxConnections: v.optional(v.union(v.number(), v.null())),
    features: v.array(v.string()),
    addons: v.array(v.string()),
    showOnLanding: v.boolean(),
    isDefault: v.boolean(),
    isHighlighted: v.optional(v.boolean()),
    sortOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_slug', ['slug'])
    .index('by_isDefault', ['isDefault'])
    .index('by_showOnLanding', ['showOnLanding'])
    .index('by_sortOrder', ['sortOrder']),

  sessions: defineTable({
    token: v.optional(v.string()),
    tokenHash: v.optional(v.string()),
    userId: v.optional(v.id('users')),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index('by_token', ['token'])
    .index('by_tokenHash', ['tokenHash'])
    .index('by_userId', ['userId'])
    .index('by_expiresAt', ['expiresAt']),

  userFiles: defineTable({
    ownerId: v.string(),
    storageId: v.id('_storage'),
    sizeBytes: v.number(),
    originalSizeBytes: v.optional(v.number()),
    fileName: v.optional(v.string()),
    contentType: v.string(),
    createdAt: v.number(),
  })
    .index('by_storageId', ['storageId'])
    .index('by_ownerId', ['ownerId']),

  spaces: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    name: v.string(),
    accent: v.string(),
    motif: v.string(),
    createdAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId']),

  notes: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    spaceId: v.string(),
    title: v.string(),
    body: v.string(),
    tags: v.array(v.string()),
    pinned: v.boolean(),
    updatedAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId']),

  todos: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    spaceId: v.string(),
    title: v.string(),
    done: v.boolean(),
    priority: v.string(),
    dueDate: v.optional(v.string()),
    linkedNoteId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId']),

  canvasItems: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    spaceId: v.string(),
    kind: v.string(),
    x: v.number(),
    y: v.number(),
    width: v.number(),
    height: v.number(),
    zIndex: v.number(),
    tone: v.string(),
    title: v.string(),
    content: v.string(),
    imageUrl: v.optional(v.string()),
    storageId: v.optional(v.id('_storage')),
    swatches: v.optional(v.array(v.string())),
    refNoteId: v.optional(v.string()),
    linkUrl: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sourceLabel: v.optional(v.string()),
    collection: v.optional(v.string()),
    metaJson: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId'])
    .index('by_storageId', ['storageId']),

  drawings: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    spaceId: v.string(),
    tool: v.string(),
    color: v.string(),
    size: v.number(),
    pointsJson: v.string(),
    createdAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId']),

  commonplace: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    spaceId: v.string(),
    kind: v.string(),
    content: v.string(),
    reflection: v.optional(v.string()),
    sourceTitle: v.string(),
    sourceAuthor: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceThumbnailUrl: v.optional(v.string()),
    sourceMeta: v.optional(v.string()),
    tags: v.array(v.string()),
    tone: v.string(),
    linkedNoteId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId']),

  thoughts: defineTable({
    ownerId: v.string(),
    clientId: v.string(),
    spaceId: v.string(),
    title: v.optional(v.string()),
    body: v.string(),
    passage: v.optional(v.string()),
    sourceTitle: v.optional(v.string()),
    sourceAuthor: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceThumbnailUrl: v.optional(v.string()),
    sourceMeta: v.optional(v.string()),
    attachments: v.optional(
      v.array(
        v.object({
          id: v.string(),
          storageId: v.optional(v.id('_storage')),
          imageUrl: v.optional(v.string()),
          width: v.optional(v.number()),
          height: v.optional(v.number()),
          caption: v.optional(v.string()),
        })
      )
    ),
    tags: v.array(v.string()),
    pinned: v.boolean(),
    followUps: v.optional(
      v.array(
        v.object({
          id: v.string(),
          text: v.string(),
          createdAt: v.number(),
        })
      )
    ),
    needsThought: v.optional(v.boolean()),
    lastSurfacedAt: v.optional(v.number()),
    legacyKind: v.optional(v.union(v.literal('note'), v.literal('commonplace'))),
    createdAt: v.number(),
    updatedAt: v.number(),
    addedByName: v.optional(v.string()),
    addedByUserId: v.optional(v.string()),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId']),

  spaceMembers: defineTable({
    spaceOwnerId: v.string(),
    spaceClientId: v.string(),
    memberUserId: v.string(),
    memberName: v.string(),
    memberEmail: v.string(),
    joinedAt: v.number(),
  })
    .index('by_memberUserId', ['memberUserId'])
    .index('by_owner_space', ['spaceOwnerId', 'spaceClientId'])
    .index('by_member_space', ['memberUserId', 'spaceOwnerId', 'spaceClientId']),

  spaceInvites: defineTable({
    token: v.string(),
    spaceOwnerId: v.string(),
    spaceClientId: v.string(),
    active: v.boolean(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index('by_token', ['token'])
    .index('by_owner_space', ['spaceOwnerId', 'spaceClientId']),

  appSettings: defineTable({
    key: v.string(),
    boolValue: v.boolean(),
    updatedAt: v.number(),
  }).index('by_key', ['key']),

  aiRecaps: defineTable({
    ownerId: v.string(),
    weekKey: v.string(),
    language: v.optional(v.union(v.literal('en'), v.literal('id'))),
    summary: v.string(),
    bullets: v.array(
      v.object({
        text: v.string(),
        thoughtId: v.string(),
      })
    ),
    suggestions: v.array(
      v.object({
        id: v.string(),
        fromId: v.string(),
        toId: v.string(),
        reason: v.string(),
        status: v.union(v.literal('pending'), v.literal('connected'), v.literal('dismissed')),
      })
    ),
    createdAt: v.number(),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_week', ['ownerId', 'weekKey']),

  aiUsageLogs: defineTable({
    ownerId: v.string(),
    feature: v.union(v.literal('recap'), v.literal('find'), v.literal('bear_chat')),
    monthKey: v.string(),
    promptTokens: v.number(),
    outputTokens: v.number(),
    totalTokens: v.number(),
    model: v.string(),
    blocked: v.optional(v.boolean()),
    blockReason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_monthKey', ['monthKey'])
    .index('by_owner_month', ['ownerId', 'monthKey']),

  connections: defineTable({
    ownerId: v.optional(v.string()),
    clientId: v.string(),
    spaceId: v.string(),
    fromId: v.string(),
    fromType: v.string(),
    toId: v.string(),
    toType: v.string(),
    label: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId'])
    .index('by_owner_fromId', ['ownerId', 'fromId'])
    .index('by_owner_toId', ['ownerId', 'toId']),
});
