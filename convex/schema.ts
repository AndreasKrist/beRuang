import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { step } from './bearTools';
import { noteKind, promptFor } from './noteKinds';

/** On what Claude made: which connection, and when. */
const byClaude = v.optional(v.object({ connectionId: v.id('mcpConnections'), name: v.string(), at: v.number() }));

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
    /** Signed up with a password and hasn't opened the link in the email yet: nothing works until then. */
    mustConfirmEmail: v.optional(v.boolean()),
    salt: v.optional(v.string()),
    passwordHash: v.optional(v.string()),
    failedAttempts: v.optional(v.number()),
    lockoutStep: v.optional(v.number()),
    lockedUntil: v.optional(v.number()),
    isOriginalOwner: v.optional(v.boolean()),
    isTestAccount: v.optional(v.boolean()),
    onboardingDone: v.optional(v.boolean()),
    /** Chosen in Settings; every subdomain and device follows it. */
    language: v.optional(v.union(v.literal('en'), v.literal('id'))),
    aiRecapEnabled: v.optional(v.boolean()),
    /** Recall mode opt-out. Unset means on (still needs Bear AI on to make new questions). */
    recallEnabled: v.optional(v.boolean()),
    role: v.optional(v.union(v.literal('user'), v.literal('admin'))),
    /** What a regular user may do in the Admin Console. Full admins don't need one. */
    customRoleId: v.optional(v.id('adminRoles')),
    planId: v.optional(v.id('plans')),
    /** Set while the account is paused: it can't sign in, and its data stays. */
    suspendedAt: v.optional(v.number()),
    suspendedReason: v.optional(v.string()),
    /** Only seen in the Admin Console. */
    adminNote: v.optional(v.string()),
    /** May connect Claude, when that isn't open to everyone yet (`mcpAuth.ts`). */
    claudeConnector: v.optional(v.boolean()),
    /** What Claude may do, as far as it was chosen (`src/utils/claudeMay.ts`). */
    claudeMay: v.optional(v.record(v.string(), v.boolean())),
    /** The first time Claude was connected. Without it the app doesn't ask what Claude changed. */
    claudeSince: v.optional(v.number()),
    lastSignInAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_email', ['email'])
    .index('by_mustConfirmEmail', ['mustConfirmEmail', 'createdAt'])
    .index('by_googleSub', ['googleSub'])
    .index('by_role', ['role'])
    .index('by_customRoleId', ['customRoleId'])
    .index('by_planId', ['planId']),

  /** Roles made in the Admin Console. Names of permissions are checked when read, so old ones do no harm. */
  adminRoles: defineTable({
    name: v.string(),
    description: v.string(),
    accent: v.string(),
    permissions: v.array(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }),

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
    maxDesigns: v.optional(v.union(v.number(), v.null())),
    maxDesignSystems: v.optional(v.union(v.number(), v.null())),
    maxDesignTokens: v.optional(v.union(v.number(), v.null())),
    maxLibraryComponents: v.optional(v.union(v.number(), v.null())),
    maxTemplates: v.optional(v.union(v.number(), v.null())),
    maxCustomFonts: v.optional(v.union(v.number(), v.null())),
    aiMessagesPerMonth: v.optional(v.union(v.number(), v.null())),
    aiChangesPerDay: v.optional(v.union(v.number(), v.null())),
    aiRecapsPerMonth: v.optional(v.union(v.number(), v.null())),
    recallReviewsPerDay: v.optional(v.union(v.number(), v.null())),
    recallGenPerDay: v.optional(v.union(v.number(), v.null())),
    recallGenPerMonth: v.optional(v.union(v.number(), v.null())),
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

  /** Links sent by email. Only the hash is kept; each works once. */
  emailTokens: defineTable({
    userId: v.id('users'),
    kind: v.union(v.literal('verify'), v.literal('reset')),
    tokenHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index('by_tokenHash', ['tokenHash'])
    .index('by_user_kind', ['userId', 'kind'])
    .index('by_expiresAt', ['expiresAt']),

  /** Who gets the email with today's tasks, and when. `nextAt` is empty while it is off (`morningMail.ts`). */
  morningMails: defineTable({
    userId: v.id('users'),
    minutes: v.number(),
    timeZone: v.string(),
    nextAt: v.optional(v.number()),
  })
    .index('by_userId', ['userId'])
    .index('by_nextAt', ['nextAt']),

  /** Items the owner deleted recently, so a late save can't bring them back. */
  deletedItems: defineTable({
    ownerId: v.string(),
    kind: v.string(),
    clientId: v.string(),
    deletedAt: v.number(),
  })
    .index('by_owner_item', ['ownerId', 'kind', 'clientId'])
    .index('by_deletedAt', ['deletedAt']),

  /** About how many rows of a kind an account has, so that adding one doesn't read them all (`ownedCounts.ts`). */
  ownedCounts: defineTable({
    ownerId: v.string(),
    kind: v.string(),
    count: v.number(),
    countedAt: v.number(),
  }).index('by_owner_kind', ['ownerId', 'kind']),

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
    /** How the brief for Claude begins, when there is one. The whole text is in `claudeContext`. */
    brief: v.optional(v.string()),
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
    /** `HH:MM` in the person's own time. */
    dueTime: v.optional(v.string()),
    /** `src/utils/repeat.ts` says how it is written. */
    repeat: v.optional(v.string()),
    note: v.optional(v.string()),
    subtasks: v.optional(v.array(v.object({ id: v.string(), title: v.string(), done: v.boolean() }))),
    /** The ticked task this one came after, when it repeats. */
    nextOf: v.optional(v.string()),
    /** How many notes from Claude it has (`taskNotes`), so that the list knows without reading them. */
    claudeNotes: v.optional(v.number()),
    linkedNoteId: v.optional(v.string()),
    createdAt: v.number(),
    /** The last time what it says changed. Missing on tasks nobody touched since this exists. */
    updatedAt: v.optional(v.number()),
    /** When it was ticked, only while it is. */
    doneAt: v.optional(v.number()),
    /** Where the request came from, by the word of Claude: an email, a message, a page. */
    source: v.optional(v.object({ label: v.string(), url: v.optional(v.string()) })),
    /** Hash of what Claude calls the request it came from, so that asking twice makes one task. */
    dedupe: v.optional(v.string()),
    byClaude,
  })
    .index('by_owner_nextOf', ['ownerId', 'nextOf'])
    .index('by_owner_dedupe', ['ownerId', 'dedupe'])
    .index('by_owner_done_due', ['ownerId', 'done', 'dueDate'])
    .index('by_owner_doneAt', ['ownerId', 'doneAt'])
    /** What nobody touched for long comes first. */
    .index('by_owner_done_updatedAt', ['ownerId', 'done', 'updatedAt'])
    .index('by_owner_space_done_due', ['ownerId', 'spaceId', 'done', 'dueDate'])
    .searchIndex('search_title', { searchField: 'title', filterFields: ['ownerId', 'spaceId'] })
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
    /** Where it stands on the Board once someone moved it (`src/utils/boardOrder.ts`). */
    boardOrder: v.optional(v.number()),
    updatedAt: v.number(),
    byClaude,
  })
    .index('by_clientId', ['clientId'])
    .index('by_spaceId', ['spaceId'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId'])
    .index('by_storageId', ['storageId'])
    .searchIndex('search_title', { searchField: 'title', filterFields: ['ownerId', 'spaceId'] })
    .searchIndex('search_content', { searchField: 'content', filterFields: ['ownerId', 'spaceId'] }),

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
    byClaude,
    /** Hash of what Claude calls the thing it came from, so that saving it twice makes one thought. */
    dedupe: v.optional(v.string()),
    /** Follows the tag `prompt`, because an index can't look into the tags. */
    isPrompt: v.optional(v.boolean()),
    promptFor: v.optional(promptFor),
  })
    .index('by_owner_dedupe', ['ownerId', 'dedupe'])
    .index('by_owner_prompt', ['ownerId', 'isPrompt', 'updatedAt'])
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId'])
    .index('by_owner_updatedAt', ['ownerId', 'updatedAt'])
    .index('by_owner_space_updatedAt', ['ownerId', 'spaceId', 'updatedAt'])
    .searchIndex('search_title', { searchField: 'title', filterFields: ['ownerId', 'spaceId'] })
    .searchIndex('search_body', { searchField: 'body', filterFields: ['ownerId', 'spaceId'] })
    .searchIndex('search_passage', { searchField: 'passage', filterFields: ['ownerId', 'spaceId'] }),

  /*
   * Connecting Claude (docs/claude-connector.md). Codes, tokens and request ids are only kept as SHA-256 hashes.
   */

  /** Programs that may ask for access: registered at /register, or a cached copy of the document their id points to. */
  oauthClients: defineTable({
    clientId: v.string(),
    kind: v.union(v.literal('registered'), v.literal('document')),
    name: v.string(),
    redirectUris: v.array(v.string()),
    /** Registered, or for a document: read from its address. */
    createdAt: v.number(),
    /** The first time someone allowed it. Without one it is removed after a week. */
    usedAt: v.optional(v.number()),
  })
    .index('by_clientId', ['clientId'])
    .index('by_kind_usedAt', ['kind', 'usedAt', 'createdAt']),

  /** Someone was sent to the page that asks for permission and hasn't answered yet. */
  oauthRequests: defineTable({
    requestHash: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    scopes: v.array(v.string()),
    state: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
  })
    .index('by_requestHash', ['requestHash'])
    .index('by_expiresAt', ['expiresAt']),

  oauthCodes: defineTable({
    ownerId: v.string(),
    codeHash: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    scopes: v.array(v.string()),
    timeZone: v.optional(v.string()),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    /** What it was exchanged for. A code that is tried twice ends that connection. */
    connectionId: v.optional(v.id('mcpConnections')),
  })
    .index('by_codeHash', ['codeHash'])
    .index('by_ownerId', ['ownerId'])
    .index('by_expiresAt', ['expiresAt']),

  /** One row for every time someone allowed a program in. All its tokens are one family: they end together. */
  mcpConnections: defineTable({
    ownerId: v.string(),
    clientId: v.string(),
    clientName: v.string(),
    /** Where the program was sent back to: `claude.ai`, or `localhost` for one on the person's computer. */
    host: v.string(),
    scopes: v.array(v.string()),
    /** Of the browser that allowed it, for what "today" means. */
    timeZone: v.optional(v.string()),
    createdAt: v.number(),
    /** Written at most every ten minutes. */
    lastUsedAt: v.optional(v.number()),
    /** When its newest refresh token ends. */
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_expiresAt', ['expiresAt']),

  mcpTokens: defineTable({
    ownerId: v.string(),
    connectionId: v.id('mcpConnections'),
    tokenHash: v.string(),
    kind: v.union(v.literal('access'), v.literal('refresh')),
    expiresAt: v.number(),
    /** A refresh token works once. It stays until it would have ended, to notice when it is tried again. */
    usedAt: v.optional(v.number()),
  })
    .index('by_tokenHash', ['tokenHash'])
    .index('by_ownerId', ['ownerId'])
    .index('by_expiresAt', ['expiresAt']),

  /** What Claude wrote for a task. Only ever read for one task, or the newest ones in Settings. */
  taskNotes: defineTable({
    ownerId: v.string(),
    taskId: v.string(),
    spaceId: v.string(),
    kind: noteKind,
    title: v.optional(v.string()),
    body: v.string(),
    author: v.literal('claude'),
    connectionId: v.id('mcpConnections'),
    clientName: v.string(),
    createdAt: v.number(),
    /** Kept for 30 days after this, then removed. */
    deletedAt: v.optional(v.number()),
    /** Deleted together with its task, so it comes back together with it. */
    deletedWithTask: v.optional(v.boolean()),
  })
    .index('by_owner_task', ['ownerId', 'taskId', 'createdAt'])
    .index('by_owner_createdAt', ['ownerId', 'createdAt'])
    .index('by_deletedAt', ['deletedAt']),

  /** What someone wrote for Claude: about themself, and a brief for each space (`claudeContext.ts`). */
  claudeContext: defineTable({
    ownerId: v.string(),
    /** Missing for the text about the person. */
    spaceId: v.optional(v.string()),
    text: v.string(),
    updatedAt: v.number(),
  }).index('by_owner_space', ['ownerId', 'spaceId']),

  /** What someone agreed on with Claude for one day (`dayPlans.ts`). One row for each day, gone 30 days after it. */
  dayPlans: defineTable({
    ownerId: v.string(),
    /** `YYYY-MM-DD` in the person's own time. */
    day: v.string(),
    /** In order. A step can be one of the tasks. */
    items: v.array(v.object({ text: v.string(), taskId: v.optional(v.string()), start: v.optional(v.string()), end: v.optional(v.string()), note: v.optional(v.string()) })),
    summary: v.optional(v.string()),
    connectionId: v.id('mcpConnections'),
    clientName: v.string(),
    /** The change that wrote it, to take it back from Home. */
    actionId: v.id('claudeActions'),
    /** Taken away by the person. */
    removedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index('by_owner_day', ['ownerId', 'day'])
    .index('by_day', ['day']),

  /** What Claude would like to change in those texts. Gone once the person has answered. */
  contextSuggestions: defineTable({
    ownerId: v.string(),
    connectionId: v.id('mcpConnections'),
    clientName: v.string(),
    spaceId: v.optional(v.string()),
    text: v.string(),
    /** The passage it takes the place of. Without one it is added at the end. */
    replaces: v.optional(v.string()),
    reason: v.string(),
    createdAt: v.number(),
  }).index('by_ownerId', ['ownerId']),

  /** What Claude changed, one row for each item, to show it and to take it back (`claudeActions.ts`). Kept for 30 days. */
  claudeActions: defineTable({
    ownerId: v.string(),
    connectionId: v.id('mcpConnections'),
    clientName: v.string(),
    tool: v.string(),
    targetKind: v.string(),
    targetId: v.string(),
    spaceId: v.string(),
    /** What the item was called then. The app makes the sentence, in the language of the person. */
    title: v.string(),
    /** How many: tasks made in the same call, or steps added. */
    count: v.optional(v.number()),
    /** Only what changed, as JSON. */
    before: v.optional(v.string()),
    after: v.optional(v.string()),
    /** `updatedAt` of the item before and after. When it is another one by now, someone changed it since. */
    stampBefore: v.optional(v.number()),
    stamp: v.optional(v.number()),
    /** The same in all rows of one call that touched several items. */
    batchId: v.optional(v.string()),
    /** Of the tool and its arguments, to notice a call that is sent twice. */
    callHash: v.string(),
    createdAt: v.number(),
    undoneAt: v.optional(v.number()),
    /** The item went when making it was undone, and can come back from `claudeRemoved`. */
    removed: v.optional(v.boolean()),
  })
    .index('by_owner_createdAt', ['ownerId', 'createdAt'])
    .index('by_owner_undoneAt', ['ownerId', 'undoneAt', 'createdAt'])
    .index('by_owner_target', ['ownerId', 'targetId', 'createdAt'])
    .index('by_createdAt', ['createdAt']),

  /** Items that went when making them was undone, whole and as JSON. As long as the action they belong to. */
  claudeRemoved: defineTable({ ownerId: v.string(), actionId: v.id('claudeActions'), item: v.string() })
    .index('by_actionId', ['actionId'])
    .index('by_ownerId', ['ownerId']),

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
    numValue: v.optional(v.number()),
    updatedAt: v.number(),
  }).index('by_key', ['key']),

  userAiOverrides: defineTable({
    userId: v.id('users'),
    aiMessagesPerMonth: v.optional(v.union(v.number(), v.null())),
    aiChangesPerDay: v.optional(v.union(v.number(), v.null())),
    aiRecapsPerMonth: v.optional(v.union(v.number(), v.null())),
    maxDesigns: v.optional(v.union(v.number(), v.null())),
    maxDesignSystems: v.optional(v.union(v.number(), v.null())),
    maxDesignTokens: v.optional(v.union(v.number(), v.null())),
    maxLibraryComponents: v.optional(v.union(v.number(), v.null())),
    maxTemplates: v.optional(v.union(v.number(), v.null())),
    maxCustomFonts: v.optional(v.union(v.number(), v.null())),
    bonusMonthKey: v.optional(v.string()),
    bonusMessages: v.optional(v.number()),
    note: v.optional(v.string()),
    updatedBy: v.id('users'),
    updatedAt: v.number(),
  }).index('by_userId', ['userId']),

  adminAuditLogs: defineTable({
    actorUserId: v.id('users'),
    actorEmail: v.string(),
    action: v.string(),
    targetUserId: v.optional(v.id('users')),
    targetEmail: v.optional(v.string()),
    summary: v.string(),
    createdAt: v.number(),
  })
    .index('by_createdAt', ['createdAt'])
    .index('by_targetUserId', ['targetUserId', 'createdAt']),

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

  bearBatches: defineTable({
    ownerId: v.string(), createdAt: v.number(), executedAt: v.optional(v.number()),
    undoneAt: v.optional(v.number()),
    dailyCharged: v.optional(v.number()),
    dailyWindowResetAt: v.optional(v.number()),
    status: v.union(v.literal('pending'), v.literal('done'), v.literal('undone'), v.literal('cancelled'), v.literal('read')),
    reads: v.optional(v.array(v.object({ tool: v.string(), itemIds: v.array(v.string()) }))),
    steps: v.array(step),
  }).index('by_owner_status', ['ownerId', 'status']).index('by_time', ['createdAt']),

  aiUsageLogs: defineTable({
    ownerId: v.string(),
    feature: v.union(
      v.literal('recap'),
      v.literal('find'),
      v.literal('bear_chat'),
      v.literal('recall')
    ),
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

  /** Recall mode: short questions made from the user's OWN notes, scheduled with spaced repetition. */
  recallCards: defineTable({
    ownerId: v.string(),
    spaceId: v.string(),
    sourceType: v.union(v.literal('thought'), v.literal('canvas_item')),
    sourceId: v.string(),
    /** Hash of the source text when the question was made; a different hash means the note was edited. */
    sourceHash: v.string(),
    question: v.string(),
    answer: v.string(),
    language: v.union(v.literal('en'), v.literal('id')),
    status: v.union(v.literal('active'), v.literal('stale'), v.literal('deleted')),
    easeFactor: v.number(),
    intervalDays: v.number(),
    repetitions: v.number(),
    /** Local calendar day (YYYY-MM-DD) the card is next due, same convention as task due dates. */
    dueDay: v.string(),
    lastReviewedAt: v.optional(v.number()),
    lastGrade: v.optional(v.union(v.literal('forgot'), v.literal('hard'), v.literal('good'))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_owner_status_due', ['ownerId', 'status', 'dueDay'])
    .index('by_owner_source', ['ownerId', 'sourceType', 'sourceId'])
    .index('by_owner_space', ['ownerId', 'spaceId']),

  /** One row per graded card; used for the daily cap and for testing. */
  recallReviews: defineTable({
    ownerId: v.string(),
    cardId: v.id('recallCards'),
    dayKey: v.string(),
    grade: v.union(v.literal('forgot'), v.literal('hard'), v.literal('good')),
    reviewedAt: v.number(),
  })
    .index('by_owner_day', ['ownerId', 'dayKey'])
    .index('by_cardId', ['cardId']),

  /** Design files. The document itself is in designParts. */
  designs: defineTable({
    ownerId: v.string(),
    clientId: v.string(),
    spaceId: v.string(),
    name: v.string(),
    /** Goes up by one on every save; a save from an older revision is refused. */
    revision: v.number(),
    saveId: v.string(),
    imageStorageIds: v.array(v.id('_storage')),
    /** Font families its text uses. Missing on designs saved before this existed. */
    fontFamilies: v.optional(v.array(v.string())),
    /** Only on designs from before `designCovers`. This row is read on every change and pointer move, so nothing big goes in. */
    preview: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    /** Only on branches: the design this one was branched off from. See `designBranches.ts`. */
    branchOf: v.optional(v.string()),
    branchName: v.optional(v.string()),
    branchBy: v.optional(v.string()),
    /** The branch and the version it started from, together. Counts towards the storage of the owner. */
    branchBytes: v.optional(v.number()),
    mergedAt: v.optional(v.number()),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId'])
    .index('by_owner_branchOf', ['ownerId', 'branchOf']),

  /** The picture of a design in the list, a small data: address. See `designCovers.ts`. */
  designCovers: defineTable({ ownerId: v.string(), designId: v.string(), preview: v.string() })
    .index('by_owner_design', ['ownerId', 'designId']),

  /** The design as it was when a branch was made, to see at merging who changed what. */
  designBranchBases: defineTable({ ownerId: v.string(), designId: v.string(), part: v.number(), data: v.string() })
    .index('by_owner_design_part', ['ownerId', 'designId', 'part']),

  designParts: defineTable({
    ownerId: v.string(),
    designId: v.string(),
    part: v.number(),
    data: v.string(),
  }).index('by_owner_design_part', ['ownerId', 'designId', 'part']),

  /** What live cards on the canvas show: one data: picture per placed layer. */
  designPictures: defineTable({
    ownerId: v.string(),
    designId: v.string(),
    nodeId: v.string(),
    data: v.string(),
  }).index('by_owner_design_node', ['ownerId', 'designId', 'nodeId']),

  /** Per-space Design System tokens & shared component library across all designs in that space. */
  spaceDesignSystems: defineTable({
    ownerId: v.string(),
    spaceId: v.string(),
    revision: v.number(),
    tokensJson: v.string(),
    libraryJson: v.optional(v.string()),
    libraryRevision: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId']),

  /** Named version history snapshots per design (capped at 20 per design). */
  designVersions: defineTable({
    ownerId: v.string(),
    designId: v.string(),
    name: v.string(),
    docJson: v.string(),
    fontFamilies: v.optional(v.array(v.string())),
    createdByName: v.optional(v.string()),
    createdAt: v.number(),
  }).index('by_owner_design', ['ownerId', 'designId']),

  /** Pinned canvas comments and reply threads per design (owner & shared-space members). */
  designComments: defineTable({
    ownerId: v.string(),
    designId: v.string(),
    pageId: v.string(),
    x: v.number(),
    y: v.number(),
    text: v.string(),
    authorName: v.string(),
    authorUserId: v.string(),
    resolved: v.boolean(),
    replies: v.array(
      v.object({
        id: v.string(),
        text: v.string(),
        authorName: v.string(),
        authorUserId: v.string(),
        createdAt: v.number(),
      }),
    ),
    createdAt: v.number(),
  }).index('by_owner_design', ['ownerId', 'designId']),

  /** Share links for individual designs (revokable, cascade-deleted with design). `access` is for signed-in people; missing means view. */
  designShares: defineTable({
    token: v.string(),
    ownerId: v.string(),
    designId: v.string(),
    spaceId: v.string(),
    mode: v.union(v.literal('design'), v.literal('prototype')),
    access: v.optional(v.union(v.literal('view'), v.literal('comment'), v.literal('edit'))),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_token', ['token'])
    .index('by_owner_design', ['ownerId', 'designId']),

  /** Pictures and PDFs exported from a design and kept with it. `ownerId` is who owns the space; the file itself is in `userFiles`. */
  designExports: defineTable({
    ownerId: v.string(),
    designId: v.string(),
    spaceId: v.string(),
    storageId: v.id('_storage'),
    name: v.string(),
    format: v.string(),
    sizeBytes: v.number(),
    width: v.number(),
    height: v.number(),
    byName: v.string(),
    createdAt: v.number(),
  }).index('by_owner_design', ['ownerId', 'designId']),

  /** Editing together (design/realtime-editing.md): the last change of a design, and the last one its full copy has. */
  designLive: defineTable({ ownerId: v.string(), designId: v.string(), seq: v.number(), savedSeq: v.number(), updatedAt: v.number(), /** Changes sent by tabs while they closed. They never heard that these arrived. */ farewells: v.optional(v.array(v.string())) })
    .index('by_owner_design', ['ownerId', 'designId'])
    .index('by_updatedAt', ['updatedAt']),

  /** Small changes in the order everyone applies them. Without a patch: the full copy was replaced. */
  designOps: defineTable({
    ownerId: v.string(), designId: v.string(), seq: v.number(), clientId: v.string(), opId: v.string(),
    patch: v.optional(v.string()), images: v.optional(v.array(v.id('_storage'))), createdAt: v.number(),
  })
    .index('by_owner_design_seq', ['ownerId', 'designId', 'seq'])
    .index('by_owner_design_op', ['ownerId', 'designId', 'opId']),

  /** One row for every tab that has a design open. Short-lived. */
  designPeers: defineTable({
    ownerId: v.string(), designId: v.string(), clientId: v.string(), userId: v.string(), name: v.string(), pageId: v.string(),
    cursor: v.array(v.number()), selection: v.array(v.string()), editing: v.optional(v.string()), seenAt: v.number(),
  })
    .index('by_owner_design', ['ownerId', 'designId'])
    .index('by_clientId', ['clientId'])
    .index('by_userId', ['userId'])
    .index('by_seenAt', ['seenAt']),

  /** Answers of the free photo search, for everyone. No personal data. */
  stockSearches: defineTable({ key: v.string(), photos: v.string(), createdAt: v.number() })
    .index('by_key', ['key'])
    .index('by_createdAt', ['createdAt']),

  /** User-saved reusable design templates (4.08 My templates). */
  designTemplates: defineTable({
    ownerId: v.string(),
    clientId: v.string(),
    name: v.string(),
    width: v.number(),
    height: v.number(),
    payloadJson: v.string(),
    fontFamilies: v.optional(v.array(v.string())),
    preview: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_clientId', ['ownerId', 'clientId']),

  /** Custom uploaded fonts (.woff2/.ttf/.otf) scoped per space (3.09). */
  spaceFonts: defineTable({
    ownerId: v.string(),
    spaceId: v.string(),
    clientId: v.string(),
    family: v.string(),
    format: v.union(v.literal('woff2'), v.literal('ttf'), v.literal('otf')),
    storageId: v.id('_storage'),
    sizeBytes: v.number(),
    /** Since when no design uses it. The file is removed after a grace period. */
    unusedSince: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_ownerId', ['ownerId'])
    .index('by_owner_spaceId', ['ownerId', 'spaceId'])
    .index('by_owner_clientId', ['ownerId', 'clientId'])
    .index('by_storageId', ['storageId']),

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
