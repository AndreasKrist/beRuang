import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { draftPlan, OTHER_TAB_MS, WorkspaceEdits } from './WorkspaceEdits';
import { putPending, useWorkspaceRows, type LiveWorkspace } from './useWorkspaceRows';
import {
  PENDING_ITEM_DELETES_KEY,
  PENDING_SPACE_DELETES_KEY,
  PendingDeletes,
  UNDO_MS,
  addPendingItemDeletes,
  addPendingSpaceDelete,
  readPendingItemDeletes,
  readPendingSpaceDeletes,
  removePendingItemDeletes,
  removePendingSpaceDelete,
  type PendingItemDelete,
} from './PendingDeletes';
import { removeItems, removeSpaces } from './removeItems';
import { withoutEmptySteps } from '../utils/spaceItems';
import { useAction, useConvexConnectionState, useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { createStarterWorkspace } from '../data/starterWorkspace';
import { compressImageToWebP } from '../utils/imageCompress';
import {
  actionConvexOverHttp,
  cleanConvexArgs,
  mutateConvexOverHttp,
  queryConvexOverHttp,
} from '../utils/convexHttpFallback';
import {
  autoRetryMs,
  PULL_EVERY_MS,
  RETRY_ATTEMPTS,
  RETRY_WINDOW_MS,
  isSyncInTrouble,
  syncGraceMs,
  syncMonitor,
} from '../utils/syncMonitor';
import { dayKey } from '../utils/dueDates';
import { nextDay, nextId } from '../utils/repeat';
import { friendlyError } from '../utils/friendlyError';
import { mergeLegacyToThoughts, isThoughtNamed, thoughtHeadline } from '../utils/thoughtsMigration';
import { extractInlineTags, extractWikiLinkTitles } from '../utils/wikiLinks';
import { parseSocialEmbed, type LinkPreviewMetadata } from '../utils/linkPreview';
import { fitToWorkspace, skip } from '../utils/backupClean';
import { RestoreStopped, saveOne } from '../utils/restoreRunner';
import { parseBackup, summarizeBackup } from '../utils/workspaceText';
import type { AdminPermission } from '../../convex/adminPermissions';
import type { UserPlanSummary, UserRole, UserUsageSummary } from '../utils/planLimits';
import type {
  AccentColor,
  BackupSummary,
  CanvasItem,
  CommonplaceEntry,
  Connection,
  DrawingStroke,
  EntityKind,
  Note,
  RestoreKind,
  SkippedItem,
  Space,
  SpaceMotif,
  Thought,
  ThoughtAttachment,
  TodoItem,
  TodoPriority,
  WorkspaceBackup,
  WorkspaceState,
} from '../types/workspace';

import { SESSION_STORAGE_KEY, clearSessionToken, readSessionToken, writeSessionToken } from '../utils/sessionStorage';
import { markSignedOut, purgeAfterSignOut, signOutRound, signedOutSinceCleaning } from '../utils/deviceData';
import { applyLanguage, getLanguage, onLanguageChosen, savedLanguage, t, type Language } from '../i18n/translations';

const LOCAL_DB_NAME = 'beruang_workspace_v3';
const LOCAL_STORE_NAME = 'snapshot';
const LOCAL_KEY = 'state';
const CACHED_SNAPSHOT_KEY = 'beruang_cached_snapshot_v1';

interface CachedSnapshotEnvelope {
  userId?: string;
  savedAt?: number;
  state: WorkspaceState;
}

export function readCachedSnapshot(expectedUserId?: string): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(CACHED_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceState | CachedSnapshotEnvelope;
    if (parsed && 'state' in parsed && parsed.state && Array.isArray(parsed.state.spaces)) {
      if (expectedUserId && parsed.userId && parsed.userId !== expectedUserId) {
        return null;
      }
      return parsed.state;
    }
    if (parsed && 'spaces' in parsed && Array.isArray(parsed.spaces)) {
      return parsed;
    }
  } catch {
    // Ignore corrupt or unavailable cache.
  }
  return null;
}

function writeCachedSnapshot(userId: string | undefined, state: WorkspaceState): void {
  try {
    const envelope: CachedSnapshotEnvelope = {
      userId,
      savedAt: Date.now(),
      state,
    };
    localStorage.setItem(CACHED_SNAPSHOT_KEY, JSON.stringify(envelope));
  } catch {
    // Ignore quota errors on very large workspaces.
  }
}

/** Keeps what was just deleted out of the copy that is shown first on the next visit. */
function editCachedSnapshot(change: (state: WorkspaceState) => WorkspaceState): void {
  try {
    const raw = localStorage.getItem(CACHED_SNAPSHOT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as WorkspaceState | CachedSnapshotEnvelope;
    if (parsed && 'state' in parsed && parsed.state && Array.isArray(parsed.state.spaces)) {
      localStorage.setItem(CACHED_SNAPSHOT_KEY, JSON.stringify({ ...parsed, state: change(parsed.state) }));
    } else if (parsed && 'spaces' in parsed && Array.isArray(parsed.spaces)) {
      localStorage.setItem(CACHED_SNAPSHOT_KEY, JSON.stringify(change(parsed)));
    }
  } catch {
    // Ignore storage errors.
  }
}

function mergeTagsWithInline(existing: string[], text: string): string[] {
  const inline = extractInlineTags(text);
  if (!inline.length) return existing;
  const set = new Set(existing.map((t) => t.toLowerCase()));
  const next = [...existing];
  for (const tag of inline) {
    if (next.length >= 20) break;
    if (!set.has(tag)) {
      set.add(tag);
      next.push(tag);
    }
  }
  return next;
}

export function downloadWorkspaceJson(snapshot: WorkspaceBackup): void {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `beruang-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeSpaceForServer(space: Space) {
  return {
    id: space.id,
    name: space.name,
    accent: space.accent,
    motif: space.motif,
    createdAt: space.createdAt,
  };
}

function sanitizeNoteForServer(note: Note) {
  return {
    id: note.id,
    spaceId: note.spaceId,
    title: note.title,
    body: note.body,
    tags: note.tags,
    pinned: note.pinned,
    updatedAt: note.updatedAt,
  };
}

function sanitizeTodoForServer(todo: TodoItem) {
  return {
    id: todo.id,
    spaceId: todo.spaceId,
    title: todo.title,
    done: todo.done,
    priority: todo.priority,
    dueDate: todo.dueDate,
    dueTime: todo.dueTime,
    repeat: todo.repeat,
    note: todo.note,
    subtasks: todo.subtasks,
    today: dayKey(),
    linkedNoteId: todo.linkedNoteId,
    createdAt: todo.createdAt,
  };
}

function sanitizeCanvasItemForServer(item: CanvasItem) {
  return {
    id: item.id,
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
    imageUrl: item.imageUrl,
    storageId: item.storageId,
    originalSizeBytes: item.originalSizeBytes,
    fileName: item.fileName,
    swatches: item.swatches,
    refNoteId: item.refNoteId,
    linkUrl: item.linkUrl,
    tags: item.tags,
    sourceLabel: item.sourceLabel,
    collection: item.collection,
    metaJson: item.metaJson,
    boardOrder: item.boardOrder,
    updatedAt: item.updatedAt,
  };
}

function sanitizeCommonplaceForServer(entry: CommonplaceEntry) {
  return {
    id: entry.id,
    spaceId: entry.spaceId,
    kind: entry.kind,
    content: entry.content,
    reflection: entry.reflection,
    sourceTitle: entry.sourceTitle,
    sourceAuthor: entry.sourceAuthor,
    sourceUrl: entry.sourceUrl,
    sourceMeta: entry.sourceMeta,
    tags: entry.tags,
    tone: entry.tone,
    linkedNoteId: entry.linkedNoteId,
    createdAt: entry.createdAt,
  };
}

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(LOCAL_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(LOCAL_STORE_NAME)) {
        req.result.createObjectStore(LOCAL_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readLocalState(): Promise<WorkspaceState | null> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(LOCAL_STORE_NAME, 'readonly');
      const req = tx.objectStore(LOCAL_STORE_NAME).get(LOCAL_KEY);
      req.onsuccess = () => resolve((req.result as WorkspaceState) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    const raw = localStorage.getItem(LOCAL_DB_NAME);
    return raw ? (JSON.parse(raw) as WorkspaceState) : null;
  }
}

async function writeLocalState(state: WorkspaceState): Promise<void> {
  try {
    const db = await openLocalDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
      tx.objectStore(LOCAL_STORE_NAME).put(state, LOCAL_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.setItem(LOCAL_DB_NAME, JSON.stringify(state));
  }
}

// Auth function references
const qGetAuthStatus = makeFunctionReference<'query'>('auth:getAuthStatus');
const mRegisterWithEmail = makeFunctionReference<'mutation'>('auth:registerWithEmail');
const mLoginWithEmail = makeFunctionReference<'mutation'>('auth:loginWithEmail');
const aLoginWithGoogle = makeFunctionReference<'action'>('auth:loginWithGoogle');
const mCompleteOnboarding = makeFunctionReference<'mutation'>('auth:completeOnboarding');
const mUpdateProfile = makeFunctionReference<'mutation'>('auth:updateProfile');
const mSetLanguage = makeFunctionReference<'mutation'>('auth:setLanguage');
const qEmailFeatures = makeFunctionReference<'query'>('authEmail:getEmailFeatures');
const mRequestPasswordReset = makeFunctionReference<'mutation'>('authEmail:requestPasswordReset');
const mResetPassword = makeFunctionReference<'mutation'>('authEmail:resetPassword');
const mChangePassword = makeFunctionReference<'mutation'>('authEmail:changePassword');
const mVerifyEmail = makeFunctionReference<'mutation'>('authEmail:verifyEmail');
const mResendVerification = makeFunctionReference<'mutation'>('authEmail:resendVerification');

// Workspace function references
const mEnsureFirstEmptySpace = makeFunctionReference<'mutation'>('workspace:ensureFirstEmptySpace');
const mUpsertSpace = makeFunctionReference<'mutation'>('workspace:upsertSpace');
const mDeleteSpace = makeFunctionReference<'mutation'>('workspace:deleteSpace');
const mUpsertThought = makeFunctionReference<'mutation'>('workspace:upsertThought');
const mDeleteThought = makeFunctionReference<'mutation'>('workspace:deleteThought');
const mMigrateLegacyToThoughts = makeFunctionReference<'mutation'>('workspace:migrateLegacyToThoughts');
const aFetchLinkTitle = makeFunctionReference<'action'>('workspace:fetchLinkTitle');
const mUpsertNote = makeFunctionReference<'mutation'>('workspace:upsertNote');
const mDeleteNote = makeFunctionReference<'mutation'>('workspace:deleteNote');
const mUpsertTodo = makeFunctionReference<'mutation'>('workspace:upsertTodo');
const mDeleteTodo = makeFunctionReference<'mutation'>('workspace:deleteTodo');
const mUpsertCanvasItem = makeFunctionReference<'mutation'>('workspace:upsertCanvasItem');
const mDeleteCanvasItem = makeFunctionReference<'mutation'>('workspace:deleteCanvasItem');
const mAddDrawing = makeFunctionReference<'mutation'>('workspace:addDrawing');
const mDeleteDrawing = makeFunctionReference<'mutation'>('workspace:deleteDrawing');
const mClearSpaceDrawings = makeFunctionReference<'mutation'>('workspace:clearSpaceDrawings');
const mUpsertCommonplace = makeFunctionReference<'mutation'>('workspace:upsertCommonplace');
const mDeleteCommonplace = makeFunctionReference<'mutation'>('workspace:deleteCommonplace');
const mCreateConnection = makeFunctionReference<'mutation'>('workspace:createConnection');
const mDeleteConnection = makeFunctionReference<'mutation'>('workspace:deleteConnection');
const mGenerateUploadUrl = makeFunctionReference<'mutation'>('workspace:generateUploadUrl');

const DELETE_PATHS: Record<ItemKind, string> = {
  thoughts: 'workspace:deleteThought',
  notes: 'workspace:deleteNote',
  todos: 'workspace:deleteTodo',
  canvasItems: 'workspace:deleteCanvasItem',
  drawings: 'workspace:deleteDrawing',
  commonplace: 'workspace:deleteCommonplace',
  connections: 'workspace:deleteConnection',
};

const SAVE_PATHS = {
  thoughts: 'workspace:upsertThought',
  notes: 'workspace:upsertNote',
  todos: 'workspace:upsertTodo',
  canvasItems: 'workspace:upsertCanvasItem',
} as const;

/** Designs changed offline live on this device until they're sent. Signing out is the last chance to. */
async function sendUnsentDesigns(userId: string, sessionToken: string): Promise<void> {
  const { localDesigns } = await import('../design/localDb');
  if (!(await localDesigns.byOwner(userId)).some((d) => d.dirty)) return;
  const [{ DesignFiles }, { connectCloud }] = await Promise.all([import('../design/files'), import('../design/cloud')]);
  await new DesignFiles(userId, connectCloud(sessionToken)).sendUnsent();
}

export interface AuthUser {
  id?: string;
  name: string;
  email: string;
  avatarUrl: string;
  role: UserRole;
  /** What this person may do in the Admin Console, as an admin or with a custom role. */
  adminPermissions?: AdminPermission[];
  adminRoleName?: string | null;
  isPrimaryOwner?: boolean;
  isTestAccount?: boolean;
  onboardingDone?: boolean;
  emailVerified?: boolean;
  hasPassword?: boolean;
  language?: Language;
  /** Has connected Claude at least once. */
  hasClaude?: boolean;
  plan?: UserPlanSummary;
  usage?: UserUsageSummary;
}

interface AuthStatus {
  authenticated: boolean;
  user: AuthUser | null;
  pendingEmail?: string;
}

export interface AuthState {
  checking: boolean;
  /** Finishing up after "Sign out". */
  signingOut: boolean;
  /** False when the server can't send email yet; undefined while unknown. */
  emailAvailable: boolean | undefined;
  requestPasswordReset: (email: string) => Promise<'sent' | 'unavailable'>;
  /** Signs in with the new password when it worked. */
  resetPassword: (token: string, password: string) => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  verifyEmail: (token: string) => Promise<'verified' | 'expired' | 'other-account'>;
  resendVerification: () => Promise<'sent' | 'verified' | 'unavailable'>;
  authenticated: boolean;
  /** Signed up, but the link in the email wasn't opened yet. */
  pendingEmail?: string;
  sessionToken: string;
  user: AuthUser | null;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  /** Pass work that still needs the session, so it isn't ended too early. */
  logout: (after?: Promise<unknown>) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  updateProfile: (name: string) => Promise<void>;
}

/** What a task can have besides a title and a day. */
export type TodoDetails = Pick<TodoItem, 'dueTime' | 'repeat' | 'note' | 'subtasks'>;

/** Puts the deleted item back. */
export type Undo = () => void;

export interface WorkspaceActions {
  state: WorkspaceState;
  isLoading: boolean;
  syncMode: 'convex' | 'local';
  connectionHealth: 'live' | 'http' | 'cached';
  /** True only after the initial startup grace window when live WS still hasn't connected. */
  showReconnectBanner: boolean;
  isReconnecting: boolean;
  reconnectFailed: boolean;
  savingCount: number;
  /** Whether a change to this item is still on its way to the server. */
  isSaving: (id: string) => boolean;
  refreshWorkspace: () => void;
  /** Fetches the workspace over HTTPS when live sync is down; resolves at once when it is up. */
  pullIfNotLive: () => Promise<void>;
  lastError: string | null;
  clearError: () => void;
  unsavedCount: number;
  retryUnsaved: () => void;
  skippedCount: number;
  migrationNotice: { notesIn: number; quotesIn: number; thoughtsOut: number } | null;
  clearMigrationNotice: () => void;
  auth: AuthState;
  addSpace: (name: string, accent: AccentColor, motif: SpaceMotif) => Space;
  updateSpace: (space: Space) => void;
  deleteSpace: (id: string) => Undo;
  flushPendingDeletes: (kind?: keyof WorkspaceState) => void;
  addThought: (
    spaceId: string,
    initial?: Partial<Omit<Thought, 'id' | 'spaceId' | 'createdAt' | 'updatedAt'>>
  ) => Thought;
  updateThought: (thought: Thought) => void;
  deleteThought: (id: string) => Undo;
  addThoughtFollowUp: (thoughtId: string, text: string) => void;
  fetchLinkTitle: (url: string) => Promise<string | null>;
  fetchLinkPreview: (url: string) => Promise<LinkPreviewMetadata>;
  addNote: (spaceId: string, title?: string, body?: string) => Note;
  updateNote: (note: Note) => void;
  deleteNote: (id: string) => Undo;
  addTodo: (
    spaceId: string,
    title: string,
    priority: TodoPriority,
    linkedNoteId?: string,
    dueDate?: string,
    more?: TodoDetails
  ) => TodoItem;
  updateTodo: (todo: TodoItem) => void;
  deleteTodo: (id: string) => Undo;
  addCanvasItem: (item: Omit<CanvasItem, 'id' | 'updatedAt' | 'zIndex'>) => CanvasItem;
  updateCanvasItem: (item: CanvasItem) => void;
  deleteCanvasItem: (id: string) => Undo;
  addDrawing: (stroke: Omit<DrawingStroke, 'id' | 'createdAt'>) => DrawingStroke;
  deleteDrawing: (id: string) => void;
  clearSpaceDrawings: (spaceId: string) => Undo;
  addCommonplace: (entry: Omit<CommonplaceEntry, 'id' | 'createdAt'>) => CommonplaceEntry;
  updateCommonplace: (entry: CommonplaceEntry) => void;
  deleteCommonplace: (id: string) => Undo;
  uploadMoodboardImage: (
    file: File
  ) => Promise<{
    imageUrl: string;
    storageId?: string;
    width: number;
    height: number;
    sizeKb: number;
    sizeBytes?: number;
    originalSizeBytes?: number;
    fileName?: string;
  }>;
  addConnection: (
    spaceId: string,
    fromId: string,
    fromType: EntityKind,
    toId: string,
    toType: EntityKind,
    label?: string
  ) => void;
  deleteConnection: (id: string) => Undo;
  exportBackup: () => Promise<BackupSummary>;
  importBackup: (file: File) => Promise<BackupSummary>;
  notifyDesignsChanged: (delta?: number) => void;
}

const WorkspaceContext = createContext<WorkspaceActions | null>(null);

/** What each storage backend provides. Deletes here are final. */
type WorkspaceBase = {
  [K in Exclude<keyof WorkspaceActions, 'flushPendingDeletes'>]: WorkspaceActions[K] extends (id: string) => Undo
    ? (id: string) => unknown
    : WorkspaceActions[K];
};

type ItemKind = PendingItemDelete['kind'];

interface UndoableDeleteOptions {
  deleteSpaceOnUnload?: (id: string) => unknown;
  /** Deletes an item while the page is closing. Resolves to `false` when that isn't certain. */
  deleteItemOnUnload?: (kind: ItemKind, id: string) => unknown;
  /** Remember item deletes on this device until they are confirmed. */
  persistItemDeletes?: boolean;
  persistSpaceTombstones?: boolean;
  resumePendingSpaceDeletes?: boolean;
  pendingSpaceUserId?: string;
}

/** Gives every delete a few seconds of undo, the same way online and on this device. */
function useUndoableDeletes(base: WorkspaceBase, options?: UndoableDeleteOptions): WorkspaceActions {
  const [deletes] = useState(() => new PendingDeletes());
  const version = React.useSyncExternalStore(deletes.subscribe, deletes.snapshot, deletes.snapshot);
  const latest = useRef(base);
  latest.current = base;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const flushOnUnload = () => deletes.flushForUnload();
    window.addEventListener('pagehide', flushOnUnload);
    window.addEventListener('beforeunload', flushOnUnload);
    return () => {
      window.removeEventListener('pagehide', flushOnUnload);
      window.removeEventListener('beforeunload', flushOnUnload);
      deletes.flushForUnload();
    };
  }, [deletes]);

  // Another tab may delete something, or undo it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PENDING_ITEM_DELETES_KEY || e.key === PENDING_SPACE_DELETES_KEY) deletes.refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [deletes]);

  /** Runs the real delete and forgets the reminder once it went through. */
  const deleteItem = useCallback(async (kind: ItemKind, id: string, onUnload = false): Promise<boolean> => {
    const now = latest.current;
    const run: Record<ItemKind, (id: string) => unknown> = {
      thoughts: now.deleteThought,
      notes: now.deleteNote,
      todos: now.deleteTodo,
      canvasItems: now.deleteCanvasItem,
      drawings: now.deleteDrawing,
      commonplace: now.deleteCommonplace,
      connections: now.deleteConnection,
    };
    const opts = optionsRef.current;
    const ok = await (onUnload && opts?.deleteItemOnUnload ? opts.deleteItemOnUnload(kind, id) : run[kind](id));
    if (ok === false) return false;
    if (opts?.persistItemDeletes) removePendingItemDeletes(kind, [id]);
    return true;
  }, []);

  const scheduleItem = useCallback((kind: ItemKind, id: string, delay?: number) => {
    if (optionsRef.current?.persistItemDeletes) {
      addPendingItemDeletes(kind, [id], optionsRef.current.pendingSpaceUserId);
    }
    const undo = deletes.schedule(kind, [id], () => deleteItem(kind, id), delay, () => deleteItem(kind, id, true));
    return () => {
      if (undo()) removePendingItemDeletes(kind, [id]);
    };
  }, [deletes, deleteItem]);

  // A delete that never reached the server (the tab was closed, the phone went offline) is finished now.
  useEffect(() => {
    if (!options?.persistItemDeletes || !options.resumePendingSpaceDeletes) return;
    const timers: number[] = [];
    for (const { kind, id, createdAt } of readPendingItemDeletes(options.pendingSpaceUserId)) {
      if (deletes.has(kind, id)) continue;
      // A fresh one may still be undone in the tab that started it.
      const wait = Math.max(0, createdAt + UNDO_MS + 3000 - Date.now());
      timers.push(window.setTimeout(() => {
        const still = readPendingItemDeletes(options.pendingSpaceUserId).some((r) => r.kind === kind && r.id === id);
        if (still && !deletes.has(kind, id)) deletes.schedule(kind, [id], () => deleteItem(kind, id), 0);
      }, wait));
    }
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [deletes, deleteItem, options?.persistItemDeletes, options?.resumePendingSpaceDeletes, options?.pendingSpaceUserId]);

  // If a previous tab closed or reloaded during a space-delete undo window, finish that delete immediately.
  useEffect(() => {
    if (!options?.resumePendingSpaceDeletes) return;
    const pending = readPendingSpaceDeletes(options.pendingSpaceUserId);
    for (const id of pending) {
      if (!deletes.has('spaces', id)) {
        deletes.schedule(
          'spaces',
          [id],
          () => latest.current.deleteSpace(id),
          0,
          () => optionsRef.current?.deleteSpaceOnUnload?.(id)
        );
      }
    }
  }, [deletes, options?.resumePendingSpaceDeletes, options?.pendingSpaceUserId]);

  const state = useMemo(() => {
    const extraHiddenSpaces = options?.persistSpaceTombstones
      ? readPendingSpaceDeletes(options.pendingSpaceUserId)
      : undefined;
    const extraHiddenItems = options?.persistItemDeletes
      ? readPendingItemDeletes(options.pendingSpaceUserId).map((r) => r.id)
      : undefined;
    return deletes.filter(base.state, extraHiddenSpaces, extraHiddenItems);
  }, [deletes, base.state, version, options?.persistSpaceTombstones, options?.persistItemDeletes, options?.pendingSpaceUserId]);

  const actions = useMemo(() => {
    const now = () => latest.current;
    return {
      addSpace: (name: string, accent: AccentColor, motif: SpaceMotif) => {
        deletes.flush('spaces');
        return now().addSpace(name, accent, motif);
      },
      deleteSpace: (id: string) =>
        deletes.schedule(
          'spaces',
          [id],
          () => now().deleteSpace(id),
          undefined,
          () => optionsRef.current?.deleteSpaceOnUnload?.(id)
        ),
      flushPendingDeletes: (kind?: keyof WorkspaceState) => {
        deletes.flush(kind);
      },
      deleteThought: (id: string) => scheduleItem('thoughts', id),
      deleteNote: (id: string) => scheduleItem('notes', id),
      deleteTodo: (id: string) => scheduleItem('todos', id),
      deleteCanvasItem: (id: string) => scheduleItem('canvasItems', id),
      deleteCommonplace: (id: string) => scheduleItem('commonplace', id),
      deleteConnection: (id: string) => scheduleItem('connections', id),
      deleteDrawing: (id: string) => {
        scheduleItem('drawings', id, 0);
      },
      clearSpaceDrawings: (spaceId: string) => {
        const ids = now().state.drawings.filter((d) => d.spaceId === spaceId).map((d) => d.id);
        return deletes.schedule('drawings', ids, () => now().clearSpaceDrawings(spaceId));
      },
      addDrawing: (stroke: Omit<DrawingStroke, 'id' | 'createdAt'>) => {
        // Finish a pending "clear" first so it can't take the new stroke with it.
        deletes.flush('drawings');
        return now().addDrawing(stroke);
      },
      addConnection: (...args: Parameters<WorkspaceActions['addConnection']>) => {
        const [, fromId, , toId] = args;
        // Linking the same pair again right after unlinking is the same as Undo.
        const link = now().state.connections.find((c) =>
          (c.fromId === fromId && c.toId === toId) || (c.fromId === toId && c.toId === fromId));
        if (link) {
          deletes.restore('connections', link.id);
          removePendingItemDeletes('connections', [link.id]);
        }
        now().addConnection(...args);
      },
      importBackup: async (file: File) => {
        await deletes.flush();
        // The backup may hold items that were deleted a moment ago.
        deletes.forgetSent();
        return now().importBackup(file);
      },
    };
  }, [deletes, scheduleItem]);

  const auth = useMemo<AuthState>(() => ({
    ...base.auth,
    logout: () => {
      return base.auth.logout(deletes.flushForUnload());
    },
  }), [deletes, base.auth]);

  return useMemo(() => ({ ...base, ...actions, state, auth }), [base, actions, state, auth]);
}

export const LocalWorkspaceProvider: React.FC<{
  children: React.ReactNode;
  persist?: boolean;
  initialState?: () => WorkspaceState;
}> = ({ children, persist = true, initialState }) => {
  const [state, setState] = useState<WorkspaceState>(() => {
    const raw = initialState ? initialState() : createStarterWorkspace();
    const merged = mergeLegacyToThoughts(raw.notes, raw.commonplace, raw.thoughts ?? [], raw.connections);
    return {
      ...raw,
      thoughts: merged.thoughts,
      connections: [...raw.connections, ...merged.newConnections],
    };
  });
  const [isLoading, setIsLoading] = useState(persist);
  const loadedRef = useRef(!persist);

  useEffect(() => {
    if (!persist) return;
    let active = true;
    readLocalState().then((saved) => {
      if (!active) return;
      if (saved && Array.isArray(saved.spaces) && saved.spaces.length > 0) {
        const merged = mergeLegacyToThoughts(
          saved.notes ?? [],
          saved.commonplace ?? [],
          saved.thoughts ?? [],
          saved.connections ?? []
        );
        setState({
          ...saved,
          thoughts: merged.thoughts,
          drawings: saved.drawings ?? [],
          commonplace: saved.commonplace ?? [],
          connections: [...(saved.connections ?? []), ...merged.newConnections],
        });
      }
      loadedRef.current = true;
      setIsLoading(false);
    });
    return () => {
      active = false;
    };
  }, [persist]);

  useEffect(() => {
    if (!persist || !loadedRef.current) return;
    void writeLocalState(state);
  }, [persist, state]);

  const auth = useMemo<AuthState>(
    () => ({
      checking: false,
      signingOut: false,
      emailAvailable: false,
      requestPasswordReset: async () => 'unavailable',
      resetPassword: async () => {},
      changePassword: async () => {},
      verifyEmail: async () => 'expired',
      resendVerification: async () => 'unavailable',
      authenticated: true,
      sessionToken: '',
      user: { name: t('auth.thisDevice'), email: t('auth.notSignedIn'), avatarUrl: '', role: 'user' },
      registerWithEmail: async () => {},
      loginWithEmail: async () => {},
      loginWithGoogle: async () => {},
      logout: async () => {},
      completeOnboarding: async () => {},
      updateProfile: async () => {},
    }),
    []
  );

  const addSpace = useCallback((name: string, accent: AccentColor, motif: SpaceMotif): Space => {
    const space: Space = { id: makeId('space'), name, accent, motif, createdAt: Date.now() };
    setState((prev) => ({ ...prev, spaces: [...prev.spaces, space] }));
    return space;
  }, []);

  const updateSpace = useCallback((space: Space) => {
    setState((prev) => ({
      ...prev,
      spaces: prev.spaces.map((s) => (s.id === space.id ? space : s)),
    }));
  }, []);

  const stateRef = useRef(state);
  stateRef.current = state;

  const deleteSpace = useCallback((id: string) => {
    setState((prev) => removeSpaces(prev, [id]));
    if (persist) removePendingSpaceDelete(id);
  }, [persist]);

  const deleteSpaceOnUnload = useCallback((id: string) => {
    const next = removeSpaces(stateRef.current, [id]);
    setState(next);
    if (persist) {
      addPendingSpaceDelete(id, '__local__');
      try { localStorage.setItem(LOCAL_DB_NAME, JSON.stringify(next)); } catch { /* ignore */ }
      void writeLocalState(next).then(() => removePendingSpaceDelete(id));
    }
  }, [persist]);

  const addThought = useCallback(
    (spaceId: string, initial: Partial<Omit<Thought, 'id' | 'spaceId' | 'createdAt' | 'updatedAt'>> = {}): Thought => {
      const now = Date.now();
      const body = initial.body ?? '';
      const mergedTags = mergeTagsWithInline(initial.tags ?? [], `${initial.title ?? ''} ${body}`);
      const thought: Thought = {
        id: makeId('th'),
        spaceId,
        title: initial.title ?? '',
        body,
        passage: initial.passage,
        sourceTitle: initial.sourceTitle,
        sourceAuthor: initial.sourceAuthor,
        sourceUrl: initial.sourceUrl,
        sourceThumbnailUrl: initial.sourceThumbnailUrl,
        sourceMeta: initial.sourceMeta,
        attachments: initial.attachments,
        tags: mergedTags,
        pinned: initial.pinned ?? false,
        followUps: initial.followUps,
        needsThought: initial.needsThought,
        lastSurfacedAt: initial.lastSurfacedAt,
        createdAt: now,
        updatedAt: now,
      };
      const mentioned = extractWikiLinkTitles(body);
      setState((prev) => {
        const nextThoughts = [thought, ...(prev.thoughts ?? [])];
        const nextConns = [...prev.connections];
        for (const targetTitle of mentioned) {
          const needle = targetTitle.toLowerCase();
          let target = nextThoughts.find(
            (t) =>
              t.id !== thought.id &&
              isThoughtNamed(t, needle)
          );
          if (!target) {
            target = {
              id: makeId('th'),
              spaceId,
              title: targetTitle,
              body: '',
              tags: [],
              pinned: false,
              createdAt: now,
              updatedAt: now,
            };
            nextThoughts.push(target);
          }
          const exists = nextConns.some(
            (c) =>
              (c.fromId === thought.id && c.toId === target!.id) ||
              (c.fromId === target!.id && c.toId === thought.id)
          );
          if (!exists) {
            nextConns.push({
              id: makeId('conn'),
              spaceId,
              fromId: thought.id,
              fromType: 'thought',
              toId: target.id,
              toType: 'thought',
              label: 'linked',
              createdAt: now,
            });
          }
        }
        return { ...prev, thoughts: nextThoughts, connections: nextConns };
      });
      return thought;
    },
    []
  );

  const updateThought = useCallback((thought: Thought) => {
    const updated = { ...thought, updatedAt: Date.now() };
    setState((prev) => ({
      ...prev,
      thoughts: (prev.thoughts ?? []).map((t) => (t.id === thought.id ? updated : t)),
      canvasItems: prev.canvasItems.map((ci) =>
        ci.refNoteId === thought.id ? { ...ci, title: thought.title?.trim() || thoughtHeadline(updated) } : ci
      ),
    }));
  }, []);

  const deleteThought = useCallback((id: string) => {
    // Takes the old note or quote with the same id along; it would become a thought again on reload.
    setState((prev) => removeItems(prev, [id]));
  }, []);

  const addThoughtFollowUp = useCallback((thoughtId: string, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const now = Date.now();
    const mentioned = extractWikiLinkTitles(clean);
    setState((prev) => {
      const current = (prev.thoughts ?? []).find((t) => t.id === thoughtId);
      if (!current) return prev;
      const nextTags = mergeTagsWithInline(current.tags, clean);
      const nextThoughts = (prev.thoughts ?? []).map((t) => {
        if (t.id !== thoughtId) return t;
        const followUps = [...(t.followUps ?? []), { id: makeId('fu'), text: clean, createdAt: now }];
        return { ...t, tags: nextTags, followUps, needsThought: false, updatedAt: now };
      });
      const nextConns = [...prev.connections];
      for (const targetTitle of mentioned) {
        const needle = targetTitle.toLowerCase();
        let target = nextThoughts.find(
          (t) =>
            t.id !== thoughtId &&
            isThoughtNamed(t, needle)
        );
        if (!target) {
          target = {
            id: makeId('th'),
            spaceId: current.spaceId,
            title: targetTitle,
            body: '',
            tags: [],
            pinned: false,
            createdAt: now,
            updatedAt: now,
          };
          nextThoughts.unshift(target);
        }
        const exists = nextConns.some(
          (c) =>
            (c.fromId === thoughtId && c.toId === target!.id) ||
            (c.fromId === target!.id && c.toId === thoughtId)
        );
        if (!exists) {
          nextConns.push({
            id: makeId('conn'),
            spaceId: current.spaceId,
            fromId: thoughtId,
            fromType: 'thought',
            toId: target.id,
            toType: 'thought',
            label: 'linked',
            createdAt: now,
          });
        }
      }
      return { ...prev, thoughts: nextThoughts, connections: nextConns };
    });
  }, []);

  const fetchLinkTitle = useCallback(async () => null as string | null, []);
  const fetchLinkPreview = useCallback(async (url: string): Promise<LinkPreviewMetadata> => {
    const parsed = parseSocialEmbed(url);
    return {
      title: null,
      thumbnailUrl: parsed?.instantThumbnailUrl ?? null,
      author: null,
      description: null,
    };
  }, []);

  const addNote = useCallback((spaceId: string, title = 'Untitled note', body = ''): Note => {
    const note: Note = {
      id: makeId('note'),
      spaceId,
      title,
      body,
      tags: [],
      pinned: false,
      updatedAt: Date.now(),
    };
    setState((prev) => ({ ...prev, notes: [note, ...prev.notes] }));
    return note;
  }, []);

  const updateNote = useCallback((note: Note) => {
    const updated = { ...note, updatedAt: Date.now() };
    setState((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === note.id ? updated : n)),
      canvasItems: prev.canvasItems.map((ci) =>
        ci.refNoteId === note.id ? { ...ci, title: note.title } : ci
      ),
    }));
  }, []);

  const deleteNote = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      notes: prev.notes.filter((n) => n.id !== id),
      connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
    }));
  }, []);

  const addTodo = useCallback(
    (
      spaceId: string,
      title: string,
      priority: TodoPriority,
      linkedNoteId?: string,
      dueDate?: string,
      more?: TodoDetails
    ): TodoItem => {
      const todo: TodoItem = {
        id: makeId('todo'),
        spaceId,
        title,
        done: false,
        priority,
        dueDate,
        ...more,
        linkedNoteId,
        createdAt: Date.now(),
      };
      setState((prev) => ({ ...prev, todos: [todo, ...prev.todos] }));
      return todo;
    },
    []
  );

  const updateTodo = useCallback((todo: TodoItem) => {
    setState((prev) => {
      const was = prev.todos.find((t) => t.id === todo.id);
      let todos = prev.todos.map((t) => (t.id === todo.id ? todo : t));
      // The same as `followRepeat` on the server.
      if (was && was.done !== todo.done && todo.repeat) {
        const next = nextDay(todo.repeat, todo.dueDate, dayKey());
        const id = nextId(todo.id, next);
        if (!todo.done) todos = todos.filter((t) => t.id !== id || t.done || t.title !== todo.title);
        else if (!todos.some((t) => t.id === id)) {
          todos = [{ ...todo, id, dueDate: next, done: false, createdAt: Date.now(), subtasks: todo.subtasks?.map((s) => ({ ...s, done: false })) }, ...todos];
        }
      }
      return { ...prev, todos };
    });
  }, []);

  const deleteTodo = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      todos: prev.todos.filter((t) => t.id !== id),
      connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
    }));
  }, []);

  const addCanvasItem = useCallback(
    (partial: Omit<CanvasItem, 'id' | 'updatedAt' | 'zIndex'>): CanvasItem => {
      let created: CanvasItem = {
        ...partial,
        id: makeId('ci'),
        zIndex: 10,
        updatedAt: Date.now(),
      };
      setState((prev) => {
        const maxZ = prev.canvasItems.reduce((m, c) => Math.max(m, c.zIndex), 0);
        created = { ...created, zIndex: maxZ + 1 };
        return { ...prev, canvasItems: [...prev.canvasItems, created] };
      });
      return created;
    },
    []
  );

  const updateCanvasItem = useCallback((item: CanvasItem) => {
    const updated = { ...item, updatedAt: Date.now() };
    setState((prev) => ({
      ...prev,
      canvasItems: prev.canvasItems.map((c) => (c.id === item.id ? updated : c)),
    }));
  }, []);

  const deleteCanvasItem = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      canvasItems: prev.canvasItems.filter((c) => c.id !== id),
      connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
    }));
  }, []);

  const addDrawing = useCallback((stroke: Omit<DrawingStroke, 'id' | 'createdAt'>): DrawingStroke => {
    const created: DrawingStroke = {
      ...stroke,
      id: makeId('drw'),
      createdAt: Date.now(),
    };
    setState((prev) => ({ ...prev, drawings: [...prev.drawings, created] }));
    return created;
  }, []);

  const deleteDrawing = useCallback((id: string) => {
    setState((prev) => ({ ...prev, drawings: prev.drawings.filter((d) => d.id !== id) }));
  }, []);

  const clearSpaceDrawings = useCallback((spaceId: string) => {
    setState((prev) => ({
      ...prev,
      drawings: prev.drawings.filter((d) => d.spaceId !== spaceId),
    }));
  }, []);

  const addCommonplace = useCallback(
    (entry: Omit<CommonplaceEntry, 'id' | 'createdAt'>): CommonplaceEntry => {
      const created: CommonplaceEntry = {
        ...entry,
        id: makeId('cp'),
        createdAt: Date.now(),
      };
      setState((prev) => ({ ...prev, commonplace: [created, ...prev.commonplace] }));
      return created;
    },
    []
  );

  const updateCommonplace = useCallback((entry: CommonplaceEntry) => {
    setState((prev) => ({
      ...prev,
      commonplace: prev.commonplace.map((c) => (c.id === entry.id ? entry : c)),
    }));
  }, []);

  const deleteCommonplace = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      commonplace: prev.commonplace.filter((c) => c.id !== id),
      connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
    }));
  }, []);

  const uploadMoodboardImage = useCallback(async (file: File) => {
    const compressed = await compressImageToWebP(file);
    return {
      imageUrl: compressed.dataUrl,
      width: compressed.width,
      height: compressed.height,
      sizeKb: compressed.sizeKb,
      sizeBytes: compressed.sizeBytes,
      originalSizeBytes: compressed.originalSizeBytes,
      fileName: compressed.fileName,
    };
  }, []);

  const addConnection = useCallback(
    (
      spaceId: string,
      fromId: string,
      fromType: EntityKind,
      toId: string,
      toType: EntityKind,
      label?: string
    ) => {
      if (fromId === toId) return;
      setState((prev) => {
        const exists = prev.connections.some(
          (c) =>
            (c.fromId === fromId && c.toId === toId) ||
            (c.fromId === toId && c.toId === fromId)
        );
        if (exists) return prev;
        const conn: Connection = {
          id: makeId('conn'),
          spaceId,
          fromId,
          fromType,
          toId,
          toType,
          label,
          createdAt: Date.now(),
        };
        return { ...prev, connections: [...prev.connections, conn] };
      });
    },
    []
  );

  const deleteConnection = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      connections: prev.connections.filter((c) => c.id !== id),
    }));
  }, []);

  const exportBackup = useCallback(async (): Promise<BackupSummary> => {
    const { collectDesignBackup } = await import('../design/backup');
    const designBackup = await collectDesignBackup({
      ownerId: 'local',
      spaceIds: state.spaces.map((s) => s.id),
      sessionToken: null,
    });
    const backup: WorkspaceBackup = { ...state, designBackup };
    downloadWorkspaceJson(backup);
    return summarizeBackup(backup);
  }, [state]);

  const importBackup = useCallback(async (file: File): Promise<BackupSummary> => {
    const backup = parseBackup(await file.text());
    const { designBackup, skipped = [], ...lists } = backup;
    const fit = fitToWorkspace({ ...lists, thoughts: lists.thoughts ?? [] }, stateRef.current);
    const mergeById = <T extends { id: string }>(prev: T[], next: T[]): T[] => {
      const map = new Map<string, T>();
      for (const item of prev) map.set(item.id, item);
      for (const item of next) map.set(item.id, item);
      return Array.from(map.values());
    };
    setState((prev) => ({
      spaces: mergeById(prev.spaces, fit.state.spaces),
      thoughts: mergeById(prev.thoughts ?? [], fit.state.thoughts),
      notes: mergeById(prev.notes, fit.state.notes),
      todos: mergeById(prev.todos, fit.state.todos),
      canvasItems: mergeById(prev.canvasItems, fit.state.canvasItems),
      drawings: mergeById(prev.drawings, fit.state.drawings),
      commonplace: mergeById(prev.commonplace, fit.state.commonplace),
      connections: mergeById(prev.connections, fit.state.connections),
    }));
    const { restoreDesignBackup } = await import('../design/backup');
    const designs = await restoreDesignBackup({ ownerId: 'local', designBackup, sessionToken: null });
    return {
      ...summarizeBackup(fit.state),
      designs: designs.designs,
      designSystems: designs.designSystems,
      designImages: designs.designImages,
      skipped: [...skipped, ...fit.skipped, ...designs.skipped],
    };
  }, []);

  const base = useMemo<WorkspaceBase>(
    () => ({
      state,
      isLoading,
      syncMode: 'local',
      connectionHealth: 'live',
      showReconnectBanner: false,
      isReconnecting: false,
      reconnectFailed: false,
      savingCount: 0,
      isSaving: () => false,
      refreshWorkspace: () => {},
      pullIfNotLive: async () => {},
      lastError: null,
      clearError: () => {},
      unsavedCount: 0,
      retryUnsaved: () => {},
      skippedCount: 0,
      migrationNotice: null,
      clearMigrationNotice: () => {},
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
      addThought,
      updateThought,
      deleteThought,
      addThoughtFollowUp,
      fetchLinkTitle,
      fetchLinkPreview,
      addNote,
      updateNote,
      deleteNote,
      addTodo,
      updateTodo,
      deleteTodo,
      addCanvasItem,
      updateCanvasItem,
      deleteCanvasItem,
      addDrawing,
      deleteDrawing,
      clearSpaceDrawings,
      addCommonplace,
      updateCommonplace,
      deleteCommonplace,
      uploadMoodboardImage,
      addConnection,
      deleteConnection,
      exportBackup,
      importBackup,
      notifyDesignsChanged: () => {},
    }),
    [
      state,
      isLoading,
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
      addThought,
      updateThought,
      deleteThought,
      addThoughtFollowUp,
      fetchLinkTitle,
      fetchLinkPreview,
      addNote,
      updateNote,
      deleteNote,
      addTodo,
      updateTodo,
      deleteTodo,
      addCanvasItem,
      updateCanvasItem,
      deleteCanvasItem,
      addDrawing,
      deleteDrawing,
      clearSpaceDrawings,
      addCommonplace,
      updateCommonplace,
      deleteCommonplace,
      uploadMoodboardImage,
      addConnection,
      deleteConnection,
      exportBackup,
      importBackup,
    ]
  );

  const value = useUndoableDeletes(base, {
    deleteSpaceOnUnload,
    // Saving on this device isn't certain while the page closes, so it is finished on the next visit.
    deleteItemOnUnload: () => false,
    persistItemDeletes: persist,
    persistSpaceTombstones: persist,
    resumePendingSpaceDeletes: persist && !isLoading,
    pendingSpaceUserId: '__local__',
  });
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export const ConvexWorkspaceProvider: React.FC<{
  children: React.ReactNode;
  onReconnectClient?: () => void;
}> = ({ children, onReconnectClient }) => {
  const [sessionToken, setSessionToken] = useState<string>(() => readSessionToken());

  const connState = useConvexConnectionState();
  const isWsConnected = Boolean(connState.isWebSocketConnected);
  const wsConnectedRef = useRef(isWsConnected);
  wsConnectedRef.current = isWsConnected;

  const [httpAuthFallback, setHttpAuthFallback] = useState<AuthStatus | null>(null);
  const [designCountAdjustment, setDesignCountAdjustment] = useState<{ base: number; delta: number } | null>(null);
  const [httpWorkspaceFallback, setHttpWorkspaceFallback] = useState<LiveWorkspace | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [savingCount, setSavingCount] = useState(0);
  const [failedWrites, setFailedWrites] = useState<Array<{ id: string; run: () => Promise<void> }>>([]);
  const [syncTrouble, setSyncTrouble] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectFailed, setReconnectFailed] = useState(false);
  const reconnectTimerRef = useRef<number | null>(null);

  const authStatus = useQuery(qGetAuthStatus, {
    sessionToken: sessionToken || undefined,
  }) as AuthStatus | undefined;

  // Fetch authoritative auth+plan over HTTPS whenever WS auth is unavailable.
  const fetchAuthOverHttp = useCallback(async (token: string) => {
    if (!token) return;
    const res = await queryConvexOverHttp<AuthStatus>(
      'auth:getAuthStatus',
      { sessionToken: token }
    );
    if (res.ok && res.value) {
      if (!res.value.authenticated && !res.value.pendingEmail) {
        clearSessionToken();
        try {
          localStorage.removeItem(CACHED_SNAPSHOT_KEY);
        } catch {
          // ignore
        }
        setSessionToken('');
      } else {
        setHttpAuthFallback(res.value);
      }
    } else {
      console.warn('[beRuang] Auth HTTPS fallback failed:', res.error);
    }
  }, []);

  // If the Convex WebSocket stalls during auth check (>5s), verify via plain HTTPS so sessions never hang.
  useEffect(() => {
    if (authStatus !== undefined) {
      setHttpAuthFallback(null);
      return;
    }
    if (!sessionToken) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      console.warn('[beRuang] Auth WebSocket query stalled; falling back to HTTPS /api/query.');
      await fetchAuthOverHttp(sessionToken);
    }, isWsConnected ? 5500 : 5000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sessionToken, authStatus, isWsConnected, refreshTick, fetchAuthOverHttp]);

  const effectiveAuthStatus = authStatus ?? httpAuthFallback ?? undefined;
  const isAuthenticated = Boolean(effectiveAuthStatus?.authenticated);
  const authUserId = effectiveAuthStatus?.user?.id;

  const remote = useWorkspaceRows(isAuthenticated && sessionToken ? sessionToken : null, authUserId);
  const remoteRef = useRef(remote);
  remoteRef.current = remote;

  const fetchWorkspaceOverHttp = useCallback(async (token: string) => {
    if (!token) return;
    const liveBefore = remoteRef.current;
    const res = await queryConvexOverHttp<LiveWorkspace | null>(
      'workspace:getWorkspace',
      { sessionToken: token }
    );
    // Live data that landed while this was in flight is newer, so it wins.
    if (wsConnectedRef.current && remoteRef.current !== undefined && remoteRef.current !== liveBefore) return;
    if (res.ok && res.value) {
      setHttpWorkspaceFallback(res.value);
    } else {
      console.warn('[beRuang] Workspace HTTPS fallback did not return data:', res.error);
    }
  }, []);

  // Every live update replaces whatever was fetched or patched over HTTPS. Keyed on `remote`
  // alone: while the socket is down the last live copy stays put and HTTPS is the newer one.
  useEffect(() => {
    if (remote !== undefined) setHttpWorkspaceFallback(null);
  }, [remote]);

  // If live WebSocket workspace query stalls, fetch over plain HTTPS immediately (if auth already fell back) or after 4.5s.
  useEffect(() => {
    if (remote !== undefined) return;
    if (!isAuthenticated || !sessionToken) {
      setHttpWorkspaceFallback(null);
      return;
    }
    let cancelled = false;
    const delayMs = httpAuthFallback ? 40 : 4500;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      console.warn('[beRuang] Workspace WebSocket query stalled; fetching via HTTPS fallback.', {
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        wsConnected: wsConnectedRef.current,
        usedAuthHttpFallback: Boolean(httpAuthFallback),
      });
      await fetchWorkspaceOverHttp(sessionToken);
    }, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAuthenticated, sessionToken, remote, httpAuthFallback, refreshTick, fetchWorkspaceOverHttp]);

  const socketFailures = React.useSyncExternalStore(syncMonitor.subscribe, syncMonitor.getFailures);
  const isLive = isWsConnected && remote !== undefined;
  const isLiveRef = useRef(isLive);
  isLiveRef.current = isLive;

  // Only speak up after a fair wait, and clear the moment live sync is back.
  const downSinceRef = useRef(Date.now());
  useEffect(() => {
    downSinceRef.current = Date.now();
    setSyncTrouble(false);
    if (!isLive) return;
    setIsReconnecting(false);
    setReconnectFailed(false);
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, [isLive, sessionToken]);
  useEffect(() => {
    if (isLive) {
      syncMonitor.recordBanner(false, 'live');
      return;
    }
    if (syncTrouble || !isAuthenticated) return;
    const check = () => {
      const downForMs = Date.now() - downSinceRef.current;
      if (!isSyncInTrouble({ live: false, downForMs, failures: socketFailures })) return;
      setSyncTrouble(true);
      syncMonitor.recordBanner(
        true,
        `down ${downForMs}ms, ${socketFailures} failed attempts, ${wsConnectedRef.current ? 'socket open but no data' : 'socket not open'}`
      );
      // The last live copy may be old by now; refresh it over HTTPS.
      if (remoteRef.current !== undefined) void fetchWorkspaceOverHttp(sessionToken);
    };
    const timer = window.setTimeout(
      check,
      Math.max(0, syncGraceMs(socketFailures) - (Date.now() - downSinceRef.current))
    );
    return () => window.clearTimeout(timer);
  }, [isLive, isAuthenticated, syncTrouble, socketFailures, sessionToken, fetchWorkspaceOverHttp]);

  useEffect(() => {
    return () => {
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    };
  }, []);

  const endRetry = useCallback(() => {
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
    setIsReconnecting(false);
    setReconnectFailed(!isLiveRef.current);
  }, []);

  /** Starts over with a new connection, and gets the newest data over HTTPS meanwhile. */
  const startOver = useCallback((why: string) => {
    syncMonitor.record('retry', why);
    onReconnectClient?.();
    setRefreshTick((n) => n + 1);
    if (sessionToken) {
      void fetchAuthOverHttp(sessionToken);
      void fetchWorkspaceOverHttp(sessionToken);
    }
  }, [onReconnectClient, sessionToken, fetchAuthOverHttp, fetchWorkspaceOverHttp]);

  const retryFailuresRef = useRef(0);
  const refreshWorkspace = useCallback(() => {
    setIsReconnecting(true);
    setReconnectFailed(false);
    retryFailuresRef.current = syncMonitor.getFailures();
    startOver('Retry now pressed');
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = window.setTimeout(endRetry, RETRY_WINDOW_MS);
  }, [startOver, endRetry]);

  const pullIfNotLive = useCallback(async () => {
    if (!isLiveRef.current) await fetchWorkspaceOverHttp(sessionToken);
  }, [fetchWorkspaceOverHttp, sessionToken]);

  // Blocked networks refuse each attempt at once; no need to say "Reconnecting…" for the full wait.
  useEffect(() => {
    if (isReconnecting && socketFailures - retryFailuresRef.current >= RETRY_ATTEMPTS) endRetry();
  }, [isReconnecting, socketFailures, endRetry]);

  // A connection can be stuck in a way Convex doesn't notice: the socket is open but nothing
  // comes. So while there's trouble we start over by ourselves, and right away when the person
  // comes back to the tab, because browsers slow down timers in the background.
  const startOverRef = useRef(startOver);
  startOverRef.current = startOver;
  const isReconnectingRef = useRef(isReconnecting);
  isReconnectingRef.current = isReconnecting;
  useEffect(() => {
    if (!syncTrouble || !isAuthenticated) return;
    let attempt = 0;
    let lastTry = Date.now();
    let timer = 0;
    const waitForNext = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(tryAgain, autoRetryMs(attempt), 'automatic retry');
    };
    const tryAgain = (why: string) => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false && !isReconnectingRef.current) {
        lastTry = Date.now();
        attempt += 1;
        startOverRef.current(why);
      }
      waitForNext();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastTry > 10_000) tryAgain('back in the tab');
    };
    const pull = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchWorkspaceOverHttp(sessionToken);
    }, PULL_EVERY_MS);
    waitForNext();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(pull);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [syncTrouble, isAuthenticated, sessionToken, fetchWorkspaceOverHttp]);
  // Attempts that are refused one after the other mean something is in the way. Say so.
  useEffect(() => {
    if (syncTrouble && !isReconnecting && socketFailures >= RETRY_ATTEMPTS) setReconnectFailed(true);
  }, [syncTrouble, isReconnecting, socketFailures]);

  const registerWithEmailMut = useMutation(mRegisterWithEmail);
  const loginWithEmailMut = useMutation(mLoginWithEmail);
  const loginWithGoogleAct = useAction(aLoginWithGoogle);
  const completeOnboardingMut = useMutation(mCompleteOnboarding);
  const updateProfileMut = useMutation(mUpdateProfile);
  const setLanguageMut = useMutation(mSetLanguage);
  const requestPasswordResetMut = useMutation(mRequestPasswordReset);
  const resetPasswordMut = useMutation(mResetPassword);
  const changePasswordMut = useMutation(mChangePassword);
  const verifyEmailMut = useMutation(mVerifyEmail);
  const resendVerificationMut = useMutation(mResendVerification);
  const emailFeatures = useQuery(qEmailFeatures, {}) as { available: boolean } | undefined;

  const ensureFirstEmptySpaceMut = useMutation(mEnsureFirstEmptySpace);
  const upsertSpaceMut = useMutation(mUpsertSpace);
  const deleteSpaceMut = useMutation(mDeleteSpace);
  const upsertThoughtMut = useMutation(mUpsertThought);
  const deleteThoughtMut = useMutation(mDeleteThought);
  const migrateLegacyToThoughtsMut = useMutation(mMigrateLegacyToThoughts);
  const fetchLinkTitleAct = useAction(aFetchLinkTitle);
  const upsertNoteMut = useMutation(mUpsertNote);
  const deleteNoteMut = useMutation(mDeleteNote);
  const upsertTodoMut = useMutation(mUpsertTodo);
  const deleteTodoMut = useMutation(mDeleteTodo);
  const upsertCanvasItemMut = useMutation(mUpsertCanvasItem);
  const deleteCanvasItemMut = useMutation(mDeleteCanvasItem);
  const addDrawingMut = useMutation(mAddDrawing);
  const deleteDrawingMut = useMutation(mDeleteDrawing);
  const clearSpaceDrawingsMut = useMutation(mClearSpaceDrawings);
  const upsertCommonplaceMut = useMutation(mUpsertCommonplace);
  const deleteCommonplaceMut = useMutation(mDeleteCommonplace);
  const createConnectionMut = useMutation(mCreateConnection);
  const deleteConnectionMut = useMutation(mDeleteConnection);
  const generateUploadUrlMut = useMutation(mGenerateUploadUrl);

  const seededRef = useRef(false);
  const migratedRef = useRef(false);
  const [migrationNotice, setMigrationNotice] = useState<{ notesIn: number; quotesIn: number; thoughtsOut: number } | null>(null);
  const clearMigrationNotice = useCallback(() => setMigrationNotice(null), []);
  const [lastError, setLastError] = useState<string | null>(null);
  const clearError = useCallback(() => setLastError(null), []);
  const edits = useMemo(() => new WorkspaceEdits(), [sessionToken]);
  const editVersion = React.useSyncExternalStore(edits.subscribe, edits.snapshot, edits.snapshot);
  const savedState = httpWorkspaceFallback ?? remote;
  const savedStateRef = useRef(savedState);
  savedStateRef.current = savedState;
  edits.known = (collection, id) => (savedStateRef.current?.[collection] as { id: string }[] | undefined)?.find((row) => row.id === id) as ReturnType<typeof edits.known>;

  const reportError = useCallback((err: unknown) => {
    setLastError(friendlyError(err));
  }, []);

  const patchHttpWorkspace = useCallback(
    (updater: (prev: LiveWorkspace) => LiveWorkspace) => {
      setHttpWorkspaceFallback((prev) => {
        // With the socket down, start from the last live copy so the change shows at once.
        const base = prev ?? (wsConnectedRef.current ? null : remoteRef.current ?? null);
        return base ? updater(base) : prev;
      });
    },
    []
  );

  const upsertHttpCollection = useCallback(
    <K extends keyof WorkspaceState>(
      collection: K,
      item: NonNullable<WorkspaceState[K]>[number]
    ) => {
      patchHttpWorkspace((prev) => {
        const items = (prev[collection] ?? []) as NonNullable<WorkspaceState[K]>;
        const newestFirst =
          collection === 'thoughts' ||
          collection === 'todos' ||
          collection === 'notes' ||
          collection === 'commonplace';
        const known = items.some((row) => row.id === item.id);
        return {
          ...prev,
          [collection]: known
            ? items.map((row) => (row.id === item.id ? item : row))
            : newestFirst
              ? [item, ...items]
              : [...items, item],
        };
      });
    },
    [patchHttpWorkspace]
  );

  // A copy of everything over HTTPS costs as much as the whole account, and what was just saved is already
  // on screen. So after several saves there is one, and none when the live connection is back by then.
  const refreshLaterRef = useRef<number | null>(null);
  const refreshLater = useCallback(() => {
    refreshLaterRef.current ??= window.setTimeout(() => {
      refreshLaterRef.current = null;
      if (!isLiveRef.current) void fetchWorkspaceOverHttp(sessionToken);
    }, 20_000);
  }, [fetchWorkspaceOverHttp, sessionToken]);
  useEffect(() => () => {
    if (refreshLaterRef.current) window.clearTimeout(refreshLaterRef.current);
    refreshLaterRef.current = null;
  }, [sessionToken]);
  /** The page is closing: only a plain request that may outlive it still gets out. */
  const leavingRef = useRef(false);

  const callMutation = useCallback(
    async <R = unknown>(
      path: string,
      wsRunner: (args: Record<string, unknown>) => Promise<unknown>,
      args: Record<string, unknown>,
      opts: {
        refreshWorkspaceAfterHttp?: boolean;
        refreshAuthAfterHttp?: boolean;
        queueOnFailure?: boolean;
        retryKey?: string;
        onSuccess?: () => void;
      } = {}
    ): Promise<R> => {
      const cleaned = cleanConvexArgs(args);
      const execute = async (): Promise<R> => {
        setSavingCount((n) => n + 1);
        try {
          if (wsConnectedRef.current && remoteRef.current !== undefined && !leavingRef.current) {
            try {
              const res = await new Promise<unknown>((resolve, reject) => {
                const timer = window.setTimeout(() => reject(new Error('__ws_timeout__')), 5000);
                wsRunner(cleaned).then(
                  (v) => {
                    window.clearTimeout(timer);
                    resolve(v);
                  },
                  (e) => {
                    window.clearTimeout(timer);
                    reject(e);
                  }
                );
              });
              return res as R;
            } catch (err) {
              if (!(err instanceof Error && err.message === '__ws_timeout__')) {
                throw err;
              }
            }
          }
          // WebSocket disconnected or timed out -> persist immediately over plain HTTPS.
          const res = await mutateConvexOverHttp<R>(path, cleaned, 12000, { keepalive: leavingRef.current });
          if (!res.ok) {
            throw new Error(res.error || 'Could not save right now.');
          }
          if (opts.refreshWorkspaceAfterHttp !== false && sessionToken) {
            refreshLater();
          }
          if (opts.refreshAuthAfterHttp && sessionToken) {
            void fetchAuthOverHttp(sessionToken);
          }
          return res.value as R;
        } finally {
          setSavingCount((n) => Math.max(0, n - 1));
        }
      };

      const retryId = opts.retryKey ?? `${path}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
      try {
        const result = await execute();
        setFailedWrites((prev) => prev.filter((w) => w.id !== retryId));
        opts.onSuccess?.();
        return result;
      } catch (err) {
        if (opts.queueOnFailure) {
          setFailedWrites((prev) => [
            ...prev.filter((w) => w.id !== retryId),
            {
              id: retryId,
              run: async () => {
                await execute();
                setFailedWrites((cur) => cur.filter((w) => w.id !== retryId));
                opts.onSuccess?.();
              },
            },
          ]);
        }
        throw err;
      }
    },
    [sessionToken, refreshLater, fetchAuthOverHttp]
  );

  const runSafe = useCallback(
    (promise: Promise<unknown>) => promise.catch(reportError),
    [reportError]
  );

  /** Deletes one item. Resolves to `false` when the server didn't confirm it. */
  const runDelete = useCallback(
    (kind: ItemKind, id: string, path: string, run: (args: Record<string, unknown>) => Promise<unknown>, saveKey?: string, refreshAuth = false) => {
      // A save of this item that is still waiting to be retried must not bring it back.
      if (saveKey) setFailedWrites((prev) => prev.filter((w) => w.id !== `${saveKey}:${id}`));
      patchHttpWorkspace((prev) => removeItems(prev, [id]));
      editCachedSnapshot((prev) => removeItems(prev, [id]));
      return callMutation(path, run, { sessionToken, id }, {
        refreshAuthAfterHttp: refreshAuth,
        queueOnFailure: true,
        retryKey: `delete:${kind}:${id}`,
        onSuccess: () => removePendingItemDeletes(kind, [id]),
      }).then(() => true, (err) => {
        reportError(err);
        return false;
      });
    },
    [sessionToken, patchHttpWorkspace, callMutation, reportError]
  );

  /** While the page closes only a plain request survives; the live connection is already going away. */
  const deleteItemOnUnload = useCallback(
    async (kind: ItemKind, id: string): Promise<boolean> => {
      if (!sessionToken) return false;
      editCachedSnapshot((prev) => removeItems(prev, [id]));
      const res = await mutateConvexOverHttp(DELETE_PATHS[kind], { sessionToken, id }, 12000, { keepalive: true });
      return res.ok;
    },
    [sessionToken]
  );

  const saveToken = useCallback((token: string) => {
    setHttpAuthFallback(null);
    setHttpWorkspaceFallback(null);
    setFailedWrites([]);
    setSessionToken(token);
    try {
      localStorage.removeItem(CACHED_SNAPSHOT_KEY);
    } catch {
      // ignore storage errors
    }
    if (token) writeSessionToken(token);
    else clearSessionToken();
  }, []);

  const registerWithEmail = useCallback(
    async (name: string, email: string, password: string) => {
      const res = (await callMutation<{ sessionToken?: string; error?: string }>(
        'auth:registerWithEmail',
        (a) => registerWithEmailMut(a),
        { name, email, password, lang: getLanguage() },
        { refreshWorkspaceAfterHttp: false }
      ));
      if (!res.sessionToken) throw new Error(res.error ?? '');
      seededRef.current = false;
      saveToken(res.sessionToken);
    },
    [callMutation, registerWithEmailMut, saveToken]
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const res = (await callMutation<{ sessionToken?: string; error?: string }>(
        'auth:loginWithEmail',
        (a) => loginWithEmailMut(a),
        { email, password },
        { refreshWorkspaceAfterHttp: false }
      ));
      if (!res.sessionToken) throw new Error(res.error ?? '');
      seededRef.current = false;
      saveToken(res.sessionToken);
    },
    [callMutation, loginWithEmailMut, saveToken]
  );

  const loginWithGoogle = useCallback(
    async (idToken: string) => {
      let res: { sessionToken: string };
      if (wsConnectedRef.current) {
        res = (await loginWithGoogleAct({ idToken })) as { sessionToken: string };
      } else {
        const httpRes = await actionConvexOverHttp<{ sessionToken: string }>('auth:loginWithGoogle', { idToken });
        if (!httpRes.ok || !httpRes.value) throw new Error(httpRes.error || 'Google sign-in failed.');
        res = httpRes.value;
      }
      seededRef.current = false;
      saveToken(res.sessionToken);
    },
    [loginWithGoogleAct, saveToken]
  );

  const [signingOut, setSigningOut] = useState(false);
  const logout = useCallback(async (after?: Promise<unknown>) => {
    const token = sessionToken;
    const within = (work: Promise<unknown>, ms: number) =>
      Promise.race([work.catch(() => {}), new Promise((done) => setTimeout(done, ms))]);
    setSigningOut(true);
    // From here on every tab and subdomain treats what is stored on this device as leftovers.
    markSignedOut();
    if (token && navigator.onLine) {
      // Last changes still need the session. Each step has a limit, so signing out never hangs.
      await within(Promise.all([edits.flush(), after]), 3000);
      if (authUserId) await within(sendUnsentDesigns(authUserId, token), 5000);
      await within(mutateConvexOverHttp('auth:logout', { sessionToken: token }, 4000), 4000);
    }
    saveToken('');
    await purgeAfterSignOut();
    const round = navigator.onLine ? signOutRound(window.location.hostname) : null;
    if (round) {
      window.location.replace(round);
      return;
    }
    setSigningOut(false);
  }, [edits, sessionToken, authUserId, saveToken]);

  // Signed out in another tab or on another subdomain: stop showing the account here too.
  useEffect(() => {
    if (!sessionToken || signingOut) return;
    const leave = () => {
      void purgeAfterSignOut();
      // Someone may have signed in again since; then this tab follows them.
      setHttpAuthFallback(null);
      setHttpWorkspaceFallback(null);
      setFailedWrites([]);
      setSessionToken(readSessionToken());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SESSION_STORAGE_KEY && !e.newValue) leave();
    };
    const onLook = () => {
      if (document.visibilityState === 'visible' && signedOutSinceCleaning()) leave();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onLook);
    document.addEventListener('visibilitychange', onLook);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onLook);
      document.removeEventListener('visibilitychange', onLook);
    };
  }, [sessionToken, signingOut]);

  const quietAuth = useMemo(() => ({ refreshWorkspaceAfterHttp: false, refreshAuthAfterHttp: true }), []);

  const requestPasswordReset = useCallback(async (email: string) =>
    (await callMutation<{ status: 'sent' | 'unavailable' }>(
      'authEmail:requestPasswordReset', (a) => requestPasswordResetMut(a), { email, lang: getLanguage() }, { refreshWorkspaceAfterHttp: false }
    )).status, [callMutation, requestPasswordResetMut]);

  const resetPassword = useCallback(async (token: string, password: string) => {
    const res = await callMutation<{ sessionToken?: string; error?: string }>(
      'authEmail:resetPassword', (a) => resetPasswordMut(a), { token, password }, { refreshWorkspaceAfterHttp: false }
    );
    if (!res.sessionToken) throw new Error(res.error ?? '');
    seededRef.current = false;
    saveToken(res.sessionToken);
  }, [callMutation, resetPasswordMut, saveToken]);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const res = await callMutation<{ ok?: boolean; error?: string }>(
      'authEmail:changePassword', (a) => changePasswordMut(a), { sessionToken, currentPassword, newPassword }, quietAuth
    );
    if (!res.ok) throw new Error(res.error ?? '');
  }, [callMutation, changePasswordMut, sessionToken, quietAuth]);

  const verifyEmail = useCallback(async (token: string) =>
    (await callMutation<{ status: 'verified' | 'expired' | 'other-account' }>(
      'authEmail:verifyEmail', (a) => verifyEmailMut(a), { sessionToken, token }, quietAuth
    )).status, [callMutation, verifyEmailMut, sessionToken, quietAuth]);

  const resendVerification = useCallback(async () =>
    (await callMutation<{ status: 'sent' | 'verified' | 'unavailable' }>(
      'authEmail:resendVerification', (a) => resendVerificationMut(a), { sessionToken, lang: getLanguage() }, quietAuth
    )).status, [callMutation, resendVerificationMut, sessionToken, quietAuth]);

  // The language belongs to the account. What it says wins; an account without one takes this device's choice.
  const accountLanguage = effectiveAuthStatus?.user?.language;
  useEffect(() => {
    if (!isAuthenticated || !sessionToken) return;
    const save = (language: Language) => {
      void callMutation('auth:setLanguage', (a) => setLanguageMut(a), { sessionToken, language }, quietAuth).catch(() => {});
    };
    if (accountLanguage) {
      if (accountLanguage !== getLanguage()) applyLanguage(accountLanguage);
    } else {
      const chosen = savedLanguage();
      if (chosen) save(chosen);
    }
    onLanguageChosen(save);
    return () => onLanguageChosen(null);
  }, [isAuthenticated, sessionToken, accountLanguage, callMutation, setLanguageMut, quietAuth]);

  const completeOnboarding = useCallback(async () => {
    if (!sessionToken) return;
    await callMutation(
      'auth:completeOnboarding',
      (a) => completeOnboardingMut(a),
      { sessionToken },
      { refreshWorkspaceAfterHttp: false, refreshAuthAfterHttp: true }
    );
  }, [sessionToken, callMutation, completeOnboardingMut]);

  const updateProfile = useCallback(async (name: string) => {
    if (!sessionToken) return;
    const clean = name.trim();
    if (!clean) return;
    await callMutation(
      'auth:updateProfile',
      (a) => updateProfileMut(a),
      { sessionToken, name: clean },
      { refreshWorkspaceAfterHttp: false, refreshAuthAfterHttp: true }
    );
    setHttpAuthFallback((prev) =>
      prev?.user ? { ...prev, user: { ...prev.user, name: clean } } : prev
    );
  }, [sessionToken, callMutation, updateProfileMut]);

  useEffect(() => {
    if (
      isAuthenticated &&
      sessionToken &&
      remote &&
      remote.spaces.length === 0 &&
      !seededRef.current
    ) {
      seededRef.current = true;
      runSafe(ensureFirstEmptySpaceMut({ sessionToken }));
    }
  }, [isAuthenticated, sessionToken, remote, ensureFirstEmptySpaceMut, runSafe]);

  // Automatically migrate any legacy Notes + Quotes into Thoughts once per account (additive, keeps old rows).
  useEffect(() => {
    if (!isAuthenticated || !sessionToken || !remote || migratedRef.current) return;
    const thoughtIds = new Set((remote.thoughts ?? []).map((t) => t.id));
    const hasUnmigrated =
      remote.notes.some((n) => !thoughtIds.has(n.id)) ||
      remote.commonplace.some((c) => !thoughtIds.has(c.id));
    if (!hasUnmigrated) return;
    migratedRef.current = true;
    void migrateLegacyToThoughtsMut({ sessionToken })
      .then((res) => {
        const stats = res as { notesIn: number; quotesIn: number; thoughtsOut: number };
        if (stats && (stats.notesIn > 0 || stats.quotesIn > 0)) {
          setMigrationNotice(stats);
        }
      })
      .catch(reportError);
  }, [isAuthenticated, sessionToken, remote, migrateLegacyToThoughtsMut, reportError]);

  const cachedSnapshot = useMemo(() => {
    if (!isAuthenticated || remote !== undefined || httpWorkspaceFallback) return null;
    const snap = readCachedSnapshot(authUserId);
    return snap && snap.spaces.length > 0 ? snap : null;
  }, [isAuthenticated, remote, httpWorkspaceFallback, authUserId]);

  const effectiveRemote = httpWorkspaceFallback ?? remote ?? cachedSnapshot ?? null;
  const showReconnectBanner = isAuthenticated && !isLive && syncTrouble;
  // Follows the banner, so the sidebar never reports trouble during a normal connect.
  const connectionHealth: 'live' | 'http' | 'cached' = !showReconnectBanner
    ? 'live'
    : !httpWorkspaceFallback && !remote && cachedSnapshot
      ? 'cached'
      : 'http';

  const state: WorkspaceState = useMemo(
    () =>
      effectiveRemote
        ? {
            ...effectiveRemote,
            thoughts: edits.overlay('thoughts', effectiveRemote.thoughts ?? []),
            notes: edits.overlay('notes', effectiveRemote.notes),
            canvasItems: edits.overlay('canvasItems', effectiveRemote.canvasItems),
            todos: withoutEmptySteps(edits.overlay('todos', effectiveRemote.todos)),
            drawings: effectiveRemote.drawings ?? [],
            commonplace: effectiveRemote.commonplace ?? [],
          }
        : {
            spaces: [],
            thoughts: [],
            notes: [],
            todos: [],
            canvasItems: [],
            drawings: [],
            commonplace: [],
            connections: [],
          },
    [effectiveRemote, edits, editVersion]
  );

  // Keep a lightweight per-user cached copy on this device so read-only view & "Download my data" work even offline or stalled.
  useEffect(() => {
    const authoritative = httpWorkspaceFallback ?? remote;
    if (!authoritative) return;
    const { skippedCount: _skip, ...clean } = authoritative;
    writeCachedSnapshot(authUserId, clean);
  }, [remote, httpWorkspaceFallback, authUserId]);

  const retryFailedWrites = useCallback(() => {
    edits.retryFailed();
    setFailedWrites((current) => {
      current.forEach((item) => {
        void item.run().catch(reportError);
      });
      return current;
    });
  }, [edits, reportError]);

  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') void edits.flush();
    };
    const onOnline = () => {
      retryFailedWrites();
      // Convex reconnects by itself here, unless it is stuck in an old handshake.
      syncMonitor.abortStuckHandshakes();
    };
    const onHide = () => {
      leavingRef.current = true;
      void edits.flush();
      edits.leave();
    };
    const onShow = () => {
      if (leavingRef.current) edits.keep();
      leavingRef.current = false;
    };
    // Going to another field is a good moment to save. Moving between the lines of one note isn't.
    const onFieldLeft = (e: FocusEvent) => {
      const from = (e.target as Element | null)?.closest?.('.note-editor, .todo-row, form');
      window.setTimeout(() => {
        if (document.hasFocus() && !(from && document.activeElement && from.contains(document.activeElement))) void edits.flush();
      }, 0);
    };
    document.addEventListener('focusout', onFieldLeft);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      document.removeEventListener('focusout', onFieldLeft);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisChange);
      void edits.flush();
    };
  }, [edits, retryFailedWrites]);

  const addSpace = useCallback(
    (name: string, accent: AccentColor, motif: SpaceMotif): Space => {
      const space: Space = { id: makeId('space'), name, accent, motif, createdAt: Date.now() };
      if (sessionToken) {
        upsertHttpCollection('spaces', space);
        const create = upsertSpaceMut.withOptimisticUpdate(putPending('spaces', space));
        runSafe(
          callMutation('workspace:upsertSpace', (a) => create(a), { ...sanitizeSpaceForServer(space), sessionToken }, {
            refreshAuthAfterHttp: true,
            queueOnFailure: true,
            retryKey: `space:${space.id}`,
          })
        );
      }
      return space;
    },
    [sessionToken, upsertHttpCollection, upsertSpaceMut, callMutation, runSafe]
  );

  const updateSpace = useCallback(
    (space: Space) => {
      if (!sessionToken) return;
      upsertHttpCollection('spaces', space);
      const save = upsertSpaceMut.withOptimisticUpdate(putPending('spaces', space));
      runSafe(
        callMutation('workspace:upsertSpace', (a) => save(a), { ...sanitizeSpaceForServer(space), sessionToken }, {
          queueOnFailure: true,
          retryKey: `space:${space.id}`,
        })
      );
    },
    [sessionToken, upsertHttpCollection, upsertSpaceMut, callMutation, runSafe]
  );

  const deleteSpace = useCallback(
    (id: string) => {
      edits.cancelSpace(id);
      if (sessionToken) {
        addPendingSpaceDelete(id, authUserId);
        editCachedSnapshot((prev) => removeSpaces(prev, [id]));
        patchHttpWorkspace((prev) => removeSpaces(prev, [id]));
        return runSafe(
          callMutation('workspace:deleteSpace', (a) => deleteSpaceMut(a), { sessionToken, id }, {
            refreshAuthAfterHttp: true,
            queueOnFailure: true,
            retryKey: `del-space:${id}`,
            onSuccess: () => removePendingSpaceDelete(id),
          })
        );
      }
    },
    [edits, sessionToken, authUserId, patchHttpWorkspace, deleteSpaceMut, callMutation, runSafe]
  );

  const deleteSpaceOnUnload = useCallback(
    (id: string) => {
      edits.cancelSpace(id);
      if (!sessionToken) return;
      addPendingSpaceDelete(id, authUserId);
      editCachedSnapshot((prev) => removeSpaces(prev, [id]));
      return mutateConvexOverHttp(
        'workspace:deleteSpace',
        cleanConvexArgs({ sessionToken, id }),
        12000,
        { keepalive: true }
      ).then((res) => {
        if (res.ok) removePendingSpaceDelete(id);
        return res.ok;
      });
    },
    [edits, sessionToken, authUserId]
  );

  const saveMuts = { thoughts: upsertThoughtMut, notes: upsertNoteMut, todos: upsertTodoMut, canvasItems: upsertCanvasItemMut };
  const saveMutRef = useRef(saveMuts);
  saveMutRef.current = saveMuts;
  const sanitizeForServer = (collection: keyof typeof SAVE_PATHS, value: unknown): Record<string, unknown> =>
    collection === 'thoughts' ? sanitizeThoughtForServer(value as Thought)
      : collection === 'notes' ? sanitizeNoteForServer(value as Note)
        : collection === 'todos' ? sanitizeTodoForServer(value as TodoItem) : sanitizeCanvasItemForServer(value as CanvasItem);

  const sanitizeThoughtForServer = (thought: Thought) => ({
    id: thought.id,
    spaceId: thought.spaceId,
    title: thought.title ?? '',
    body: thought.body,
    passage: thought.passage,
    sourceTitle: thought.sourceTitle,
    sourceAuthor: thought.sourceAuthor,
    sourceUrl: thought.sourceUrl,
    sourceThumbnailUrl: thought.sourceThumbnailUrl,
    sourceMeta: thought.sourceMeta,
    attachments: thought.attachments
      ?.filter((a) => !a.uploading)
      .map(({ uploading: _u, ...rest }: ThoughtAttachment) => rest),
    tags: thought.tags,
    pinned: thought.pinned,
    followUps: thought.followUps,
    needsThought: thought.needsThought,
    lastSurfacedAt: thought.lastSurfacedAt,
    legacyKind: thought.legacyKind,
    createdAt: thought.createdAt,
    updatedAt: thought.updatedAt,
  });

  const linkMentionedTitles = useCallback(
    (sourceThoughtId: string, spaceId: string, text: string) => {
      if (!sessionToken) return;
      const mentioned = extractWikiLinkTitles(text);
      if (!mentioned.length) return;
      const now = Date.now();
      const existingThoughts = state.thoughts ?? [];
      const existingConns = state.connections;
      for (const targetTitle of mentioned) {
        const needle = targetTitle.toLowerCase();
        let target = existingThoughts.find(
          (t) =>
            t.id !== sourceThoughtId &&
            isThoughtNamed(t, needle)
        );
        if (!target) {
          target = {
            id: makeId('th'),
            spaceId,
            title: targetTitle,
            body: '',
            tags: [],
            pinned: false,
            createdAt: now,
            updatedAt: now,
          };
          upsertHttpCollection('thoughts', target);
          const createTarget = upsertThoughtMut.withOptimisticUpdate(putPending('thoughts', target));
          edits.remember('thoughts', target);
        runSafe(callMutation(
              'workspace:upsertThought',
              (a) => createTarget(a),
              { ...sanitizeThoughtForServer(target), sessionToken },
              { queueOnFailure: true, retryKey: `thought:${target.id}`, onSuccess: () => edits.arrived('thoughts', target!.id) }
            ));
        }
        const alreadyLinked = existingConns.some(
          (c) =>
            (c.fromId === sourceThoughtId && c.toId === target!.id) ||
            (c.fromId === target!.id && c.toId === sourceThoughtId)
        );
        if (!alreadyLinked) {
          const link: Connection = {
            id: makeId('conn'),
            spaceId,
            fromId: sourceThoughtId,
            fromType: 'thought',
            toId: target.id,
            toType: 'thought',
            label: 'linked',
            createdAt: now,
          };
          upsertHttpCollection('connections', link);
          const createConn = createConnectionMut.withOptimisticUpdate(putPending('connections', link));
          runSafe(
            callMutation(
              'workspace:createConnection',
              (a) => createConn(a),
              { sessionToken, ...link },
              { queueOnFailure: true, retryKey: `conn:${link.id}` }
            )
          );
        }
      }
    },
    [sessionToken, state.thoughts, state.connections, upsertHttpCollection, upsertThoughtMut, createConnectionMut, callMutation, runSafe]
  );

  const addThought = useCallback(
    (spaceId: string, initial: Partial<Omit<Thought, 'id' | 'spaceId' | 'createdAt' | 'updatedAt'>> = {}): Thought => {
      const now = Date.now();
      const body = initial.body ?? '';
      const mergedTags = mergeTagsWithInline(initial.tags ?? [], `${initial.title ?? ''} ${body}`);
      const thought: Thought = {
        id: makeId('th'),
        spaceId,
        title: initial.title ?? '',
        body,
        passage: initial.passage,
        sourceTitle: initial.sourceTitle,
        sourceAuthor: initial.sourceAuthor,
        sourceUrl: initial.sourceUrl,
        sourceThumbnailUrl: initial.sourceThumbnailUrl,
        sourceMeta: initial.sourceMeta,
        attachments: initial.attachments,
        tags: mergedTags,
        pinned: initial.pinned ?? false,
        followUps: initial.followUps,
        needsThought: initial.needsThought,
        lastSurfacedAt: initial.lastSurfacedAt,
        createdAt: now,
        updatedAt: now,
      };
      if (sessionToken) {
        upsertHttpCollection('thoughts', thought);
        const create = upsertThoughtMut.withOptimisticUpdate(putPending('thoughts', thought));
        edits.remember('thoughts', thought);
        runSafe(callMutation(
            'workspace:upsertThought',
            (a) => create(a),
            { ...sanitizeThoughtForServer(thought), sessionToken },
            { queueOnFailure: true, retryKey: `thought:${thought.id}`, onSuccess: () => edits.arrived('thoughts', thought.id) }
          ));
        linkMentionedTitles(thought.id, spaceId, body);
      }
      return thought;
    },
    [sessionToken, upsertHttpCollection, upsertThoughtMut, callMutation, runSafe, linkMentionedTitles]
  );

  const addThoughtRef = useRef(addThought);
  addThoughtRef.current = addThought;

  const updateThought = useCallback(
    (thought: Thought) => {
      const updated = { ...thought, updatedAt: Date.now() };
      if (sessionToken) {
        edits.queue('thoughts', updated, (edit) =>
          callMutation(
            'workspace:upsertThought',
            (a) => upsertThoughtMut(a),
            { ...sanitizeThoughtForServer(updated), sessionToken, bodyWas: edit?.notes },
            { onSuccess: () => upsertHttpCollection('thoughts', updated) }
          ).catch((err) => {
            reportError(err);
            throw err;
          })
        );
        // Keep any linked Canvas note_ref card title in sync with the thought.
        const desiredTitle = updated.title?.trim() || thoughtHeadline(updated);
        for (const ci of state.canvasItems) {
          if (ci.refNoteId === updated.id && ci.title !== desiredTitle) {
            const nextCard: CanvasItem = { ...ci, title: desiredTitle, updatedAt: Date.now() };
            edits.queue('canvasItems', nextCard, () =>
              callMutation('workspace:upsertCanvasItem', (a) => upsertCanvasItemMut(a), {
                ...sanitizeCanvasItemForServer(nextCard),
                sessionToken,
              }, { onSuccess: () => upsertHttpCollection('canvasItems', nextCard) }).catch(() => {})
            );
          }
        }
      }
    },
    [edits, sessionToken, callMutation, upsertHttpCollection, upsertThoughtMut, upsertCanvasItemMut, state.canvasItems, reportError]
  );

  // What an earlier visit couldn't send: the tab was closed, or the connection was gone.
  const [draftsRound, setDraftsRound] = useState(0);
  const draftsTakenRef = useRef('');
  const canTakeDrafts = Boolean(remote && authUserId && sessionToken);
  useEffect(() => {
    if (!canTakeDrafts || !authUserId) return;
    const round = `${sessionToken}:${draftsRound}`;
    if (draftsTakenRef.current === round) return;
    draftsTakenRef.current = round;
    let copies = 0;
    for (const draft of edits.takeDrafts(authUserId)) {
      const plan = draftPlan(draft, edits.known(draft.collection, draft.value.id));
      if (plan === 'drop') continue;
      if (plan === 'copy') {
        // Changed on another device meanwhile. Both versions stay.
        const mine = draft.value as Thought;
        copies++;
        addThoughtRef.current(mine.spaceId, { ...mine, title: t('thoughts.unsentCopy', { name: thoughtHeadline(mine) }), attachments: undefined, pinned: false });
        continue;
      }
      const args = { sessionToken, ...sanitizeForServer(draft.collection, draft.value) };
      if (draft.created) edits.remember(draft.collection, draft.value as never);
      edits.queue(draft.collection, draft.value as never, (edit) =>
        callMutation(SAVE_PATHS[draft.collection], (a) => saveMutRef.current[draft.collection](a), !edit ? args : draft.collection === 'thoughts' ? { ...args, bodyWas: edit.notes } : { ...args, edit }, {
          onSuccess: () => upsertHttpCollection(draft.collection, draft.value as never),
        }).catch((err) => { reportError(err); throw err; }), draft.edit);
    }
    if (copies) setLastError(t('toast.unsentCopies', { count: copies }));
    void edits.flush();
  }, [canTakeDrafts, draftsRound, authUserId, sessionToken, edits, callMutation, upsertHttpCollection, reportError]);
  // A tab that crashed can't say it has left, so look once more when its drafts are surely nobody's.
  useEffect(() => {
    if (!canTakeDrafts) return;
    const timer = window.setTimeout(() => setDraftsRound((n) => n + 1), OTHER_TAB_MS + 5_000);
    return () => window.clearTimeout(timer);
  }, [canTakeDrafts]);

  const deleteThought = useCallback(
    (id: string) => {
      edits.cancel('thoughts', id);
      for (const card of state.canvasItems) {
        if (card.kind === 'note_ref' && card.refNoteId === id) edits.cancel('canvasItems', card.id);
      }
      if (!sessionToken) return;
      return runDelete('thoughts', id, DELETE_PATHS.thoughts, (a) => deleteThoughtMut(a), 'thought');
    },
    [edits, sessionToken, runDelete, deleteThoughtMut, state.canvasItems]
  );

  const addThoughtFollowUp = useCallback(
    (thoughtId: string, text: string) => {
      const clean = text.trim();
      if (!clean || !sessionToken) return;
      const existing = (state.thoughts ?? []).find((t) => t.id === thoughtId);
      if (!existing) return;
      const nextTags = mergeTagsWithInline(existing.tags, clean);
      const updated: Thought = {
        ...existing,
        tags: nextTags,
        followUps: [...(existing.followUps ?? []), { id: makeId('fu'), text: clean, createdAt: Date.now() }],
        needsThought: false,
        updatedAt: Date.now(),
      };
      upsertHttpCollection('thoughts', updated);
      const save = upsertThoughtMut.withOptimisticUpdate(putPending('thoughts', updated));
      runSafe(
        callMutation(
          'workspace:upsertThought',
          (a) => save(a),
          { ...sanitizeThoughtForServer(updated), sessionToken, bodyWas: [existing.body] },
          { queueOnFailure: true, retryKey: `thought:${updated.id}` }
        )
      );
      linkMentionedTitles(thoughtId, existing.spaceId, clean);
    },
    [sessionToken, state.thoughts, upsertHttpCollection, upsertThoughtMut, callMutation, runSafe, linkMentionedTitles]
  );

  const fetchLinkPreview = useCallback(
    async (url: string): Promise<LinkPreviewMetadata> => {
      const parsed = parseSocialEmbed(url);
      try {
        let res: Partial<LinkPreviewMetadata> | null = null;
        if (wsConnectedRef.current) {
          res = (await fetchLinkTitleAct({ url, sessionToken })) as Partial<LinkPreviewMetadata> | null;
        } else {
          const httpRes = await actionConvexOverHttp<Partial<LinkPreviewMetadata> | null>(
            'workspace:fetchLinkTitle',
            { url, sessionToken },
            10000
          );
          if (httpRes.ok) res = httpRes.value ?? null;
        }
        return {
          title: res?.title ?? null,
          thumbnailUrl: res?.thumbnailUrl ?? parsed?.instantThumbnailUrl ?? null,
          author: res?.author ?? null,
          description: res?.description ?? null,
        };
      } catch {
        return {
          title: null,
          thumbnailUrl: parsed?.instantThumbnailUrl ?? null,
          author: null,
          description: null,
        };
      }
    },
    [fetchLinkTitleAct, sessionToken]
  );

  const fetchLinkTitle = useCallback(
    async (url: string): Promise<string | null> => {
      const meta = await fetchLinkPreview(url);
      return meta.title;
    },
    [fetchLinkPreview]
  );

  const addNote = useCallback(
    (spaceId: string, title = 'Untitled note', body = ''): Note => {
      const note: Note = {
        id: makeId('note'),
        spaceId,
        title,
        body,
        tags: [],
        pinned: false,
        updatedAt: Date.now(),
      };
      if (sessionToken) {
        upsertHttpCollection('notes', note);
        const create = upsertNoteMut.withOptimisticUpdate(putPending('notes', note));
        edits.remember('notes', note);
        runSafe(callMutation('workspace:upsertNote', (a) => create(a), { ...sanitizeNoteForServer(note), sessionToken }, {
            queueOnFailure: true,
            retryKey: `note:${note.id}`, onSuccess: () => edits.arrived('notes', note.id),
          }));
      }
      return note;
    },
    [sessionToken, upsertHttpCollection, upsertNoteMut, callMutation, runSafe]
  );

  const updateNote = useCallback(
    (note: Note) => {
      const updated = { ...note, updatedAt: Date.now() };
      if (sessionToken) edits.queue('notes', updated, () =>
        callMutation('workspace:upsertNote', (a) => upsertNoteMut(a), { ...sanitizeNoteForServer(updated), sessionToken }, { onSuccess: () => upsertHttpCollection('notes', updated) }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, callMutation, upsertHttpCollection, upsertNoteMut, reportError]
  );

  const deleteNote = useCallback(
    (id: string) => {
      edits.cancel('notes', id);
      if (!sessionToken) return;
      return runDelete('notes', id, DELETE_PATHS.notes, (a) => deleteNoteMut(a), 'note');
    },
    [edits, sessionToken, runDelete, deleteNoteMut]
  );

  const addTodo = useCallback(
    (
      spaceId: string,
      title: string,
      priority: TodoPriority,
      linkedNoteId?: string,
      dueDate?: string,
      more?: TodoDetails
    ): TodoItem => {
      const todo: TodoItem = {
        id: makeId('todo'),
        spaceId,
        title,
        done: false,
        priority,
        dueDate,
        ...more,
        linkedNoteId,
        createdAt: Date.now(),
      };
      if (sessionToken) {
        upsertHttpCollection('todos', todo);
        const create = upsertTodoMut.withOptimisticUpdate(putPending('todos', todo));
        edits.remember('todos', todo);
        runSafe(callMutation('workspace:upsertTodo', (a) => create(a), { ...sanitizeTodoForServer(todo), sessionToken }, {
            queueOnFailure: true,
            retryKey: `todo:${todo.id}`, onSuccess: () => edits.arrived('todos', todo.id),
          }));
      }
      return todo;
    },
    [sessionToken, upsertHttpCollection, upsertTodoMut, callMutation, runSafe]
  );

  const updateTodo = useCallback(
    (todo: TodoItem) => {
      if (sessionToken) {
        edits.queue('todos', todo, (edit) =>
          callMutation('workspace:upsertTodo', (a) => upsertTodoMut(a), { ...sanitizeTodoForServer(todo), sessionToken, edit }, {
            onSuccess: () => upsertHttpCollection('todos', todo),
          }).catch((err) => {
            reportError(err);
            throw err;
          })
        );
        // A tick is finished at once, and the next one of a task that repeats comes from the server.
        const was = savedStateRef.current?.todos.find((t) => t.id === todo.id);
        if (was && was.done !== todo.done) void edits.flush();
      }
    },
    [edits, sessionToken, upsertHttpCollection, callMutation, upsertTodoMut, reportError]
  );

  const deleteTodo = useCallback(
    (id: string) => {
      edits.cancel('todos', id);
      if (!sessionToken) return;
      return runDelete('todos', id, DELETE_PATHS.todos, (a) => deleteTodoMut(a), 'todo');
    },
    [edits, sessionToken, runDelete, deleteTodoMut]
  );

  const addCanvasItem = useCallback(
    (partial: Omit<CanvasItem, 'id' | 'updatedAt' | 'zIndex'>): CanvasItem => {
      const maxZ = state.canvasItems.reduce((m, c) => Math.max(m, c.zIndex), 0);
      const item: CanvasItem = {
        ...partial,
        id: makeId('ci'),
        zIndex: maxZ + 1,
        updatedAt: Date.now(),
      };
      if (sessionToken) {
        upsertHttpCollection('canvasItems', item);
        const create = upsertCanvasItemMut.withOptimisticUpdate(putPending('canvasItems', item));
        edits.remember('canvasItems', item);
        runSafe(callMutation('workspace:upsertCanvasItem', (a) => create(a), { ...sanitizeCanvasItemForServer(item), sessionToken }, {
            refreshAuthAfterHttp: Boolean(item.storageId),
            queueOnFailure: true,
            retryKey: `ci:${item.id}`, onSuccess: () => edits.arrived('canvasItems', item.id),
          }));
      }
      return item;
    },
    [sessionToken, state.canvasItems, upsertHttpCollection, upsertCanvasItemMut, callMutation, runSafe]
  );

  const updateCanvasItem = useCallback(
    (item: CanvasItem) => {
      const updated = { ...item, updatedAt: Date.now() };
      if (sessionToken) edits.queue('canvasItems', updated, () =>
        callMutation('workspace:upsertCanvasItem', (a) => upsertCanvasItemMut(a), {
          ...sanitizeCanvasItemForServer(updated),
          sessionToken,
        }, { onSuccess: () => upsertHttpCollection('canvasItems', updated) }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, callMutation, upsertHttpCollection, upsertCanvasItemMut, reportError]
  );

  const deleteCanvasItem = useCallback(
    (id: string) => {
      edits.cancel('canvasItems', id);
      if (!sessionToken) return;
      return runDelete('canvasItems', id, DELETE_PATHS.canvasItems, (a) => deleteCanvasItemMut(a), 'ci', true);
    },
    [edits, sessionToken, runDelete, deleteCanvasItemMut]
  );

  const addDrawing = useCallback(
    (stroke: Omit<DrawingStroke, 'id' | 'createdAt'>): DrawingStroke => {
      const created: DrawingStroke = {
        ...stroke,
        id: makeId('drw'),
        createdAt: Date.now(),
      };
      if (sessionToken) {
        upsertHttpCollection('drawings', created);
        const create = addDrawingMut.withOptimisticUpdate(putPending('drawings', created));
        runSafe(
          callMutation(
            'workspace:addDrawing',
            (a) => create(a),
            {
              sessionToken,
              id: created.id,
              spaceId: created.spaceId,
              tool: created.tool,
              color: created.color,
              size: created.size,
              pointsJson: JSON.stringify(created.points),
              createdAt: created.createdAt,
            },
            { queueOnFailure: true, retryKey: `drw:${created.id}` }
          )
        );
      }
      return created;
    },
    [sessionToken, upsertHttpCollection, addDrawingMut, callMutation, runSafe]
  );

  const deleteDrawing = useCallback(
    (id: string) => {
      if (!sessionToken) return;
      return runDelete('drawings', id, DELETE_PATHS.drawings, (a) => deleteDrawingMut(a), 'drw');
    },
    [sessionToken, runDelete, deleteDrawingMut]
  );

  const clearSpaceDrawings = useCallback(
    (spaceId: string) => {
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          drawings: prev.drawings.filter((d) => d.spaceId !== spaceId),
        }));
        return runSafe(
          callMutation('workspace:clearSpaceDrawings', (a) => clearSpaceDrawingsMut(a), { sessionToken, spaceId }, {
            queueOnFailure: true,
            retryKey: `clear-drw:${spaceId}`,
          })
        );
      }
    },
    [sessionToken, patchHttpWorkspace, clearSpaceDrawingsMut, callMutation, runSafe]
  );

  const addCommonplace = useCallback(
    (entry: Omit<CommonplaceEntry, 'id' | 'createdAt'>): CommonplaceEntry => {
      const created: CommonplaceEntry = {
        ...entry,
        id: makeId('cp'),
        createdAt: Date.now(),
      };
      if (sessionToken) {
        upsertHttpCollection('commonplace', created);
        const create = upsertCommonplaceMut.withOptimisticUpdate(putPending('commonplace', created));
        runSafe(
          callMutation('workspace:upsertCommonplace', (a) => create(a), { sessionToken, ...sanitizeCommonplaceForServer(created) }, {
            queueOnFailure: true,
            retryKey: `cp:${created.id}`,
          })
        );
      }
      return created;
    },
    [sessionToken, upsertHttpCollection, upsertCommonplaceMut, callMutation, runSafe]
  );

  const updateCommonplace = useCallback(
    (entry: CommonplaceEntry) => {
      if (!sessionToken) return;
      upsertHttpCollection('commonplace', entry);
      const save = upsertCommonplaceMut.withOptimisticUpdate(putPending('commonplace', entry));
      runSafe(
        callMutation('workspace:upsertCommonplace', (a) => save(a), { sessionToken, ...sanitizeCommonplaceForServer(entry) }, {
          queueOnFailure: true,
          retryKey: `cp:${entry.id}`,
        })
      );
    },
    [sessionToken, upsertHttpCollection, upsertCommonplaceMut, callMutation, runSafe]
  );

  const deleteCommonplace = useCallback(
    (id: string) => {
      if (!sessionToken) return;
      return runDelete('commonplace', id, DELETE_PATHS.commonplace, (a) => deleteCommonplaceMut(a), 'cp');
    },
    [sessionToken, runDelete, deleteCommonplaceMut]
  );

  const uploadMoodboardImage = useCallback(
    async (file: File) => {
      const compressed = await compressImageToWebP(file);
      const plan = effectiveAuthStatus?.user?.plan;
      const usage = effectiveAuthStatus?.user?.usage;
      if (plan) {
        const maxSingleBytes = plan.limits.maxFileSizeKb * 1024;
        if (compressed.sizeBytes > maxSingleBytes) {
          throw new Error(
            `That image is ${compressed.sizeKb} KB after compression, which is larger than your ${plan.limits.maxFileSizeKb} KB per-image limit. Try "Smaller files" in Settings.`
          );
        }
        if (plan.limits.maxStorageMb !== null && usage) {
          const maxBytes = plan.limits.maxStorageMb * 1024 * 1024;
          if (usage.storageBytes + compressed.sizeBytes > maxBytes) {
            throw new Error(
              `Not enough storage left (${plan.limits.maxStorageMb} MB limit). Delete a few photos first — nothing else was changed.`
            );
          }
        }
      }
      const postUrl = await callMutation<string>(
        'workspace:generateUploadUrl',
        (a) => generateUploadUrlMut(a),
        { sessionToken },
        { refreshWorkspaceAfterHttp: false }
      );
      const response = await fetch(postUrl, {
        method: 'POST',
        headers: { 'Content-Type': compressed.contentType || 'image/webp' },
        body: compressed.blob,
      });
      if (!response.ok) {
        throw new Error('Image upload to storage failed. Please try again.');
      }
      const { storageId } = (await response.json()) as { storageId: string };
      // Never write base64 data: URLs into Convex DB — Convex resolves storageId -> signed CDN URL
      return {
        imageUrl: '',
        storageId,
        width: compressed.width,
        height: compressed.height,
        sizeKb: compressed.sizeKb,
        sizeBytes: compressed.sizeBytes,
        originalSizeBytes: compressed.originalSizeBytes,
        fileName: compressed.fileName,
      };
    },
    [sessionToken, callMutation, generateUploadUrlMut, effectiveAuthStatus?.user?.plan, effectiveAuthStatus?.user?.usage]
  );

  const addConnection = useCallback(
    (
      spaceId: string,
      fromId: string,
      fromType: EntityKind,
      toId: string,
      toType: EntityKind,
      label?: string
    ) => {
      if (!sessionToken || fromId === toId) return;
      const exists = state.connections.some(
        (c) =>
          (c.fromId === fromId && c.toId === toId) ||
          (c.fromId === toId && c.toId === fromId)
      );
      if (exists) return;
      const link: Connection = {
        id: makeId('conn'), spaceId, fromId, fromType, toId, toType, label, createdAt: Date.now(),
      };
      upsertHttpCollection('connections', link);
      const create = createConnectionMut.withOptimisticUpdate(putPending('connections', link));
      runSafe(
        callMutation('workspace:createConnection', (a) => create(a), { sessionToken, ...link }, {
          queueOnFailure: true,
          retryKey: `conn:${link.id}`,
        })
      );
    },
    [sessionToken, state.connections, upsertHttpCollection, createConnectionMut, callMutation, runSafe]
  );

  const deleteConnection = useCallback(
    (id: string) => {
      if (!sessionToken) return;
      return runDelete('connections', id, DELETE_PATHS.connections, (a) => deleteConnectionMut(a), 'conn');
    },
    [sessionToken, runDelete, deleteConnectionMut]
  );

  const exportBackup = useCallback(async (): Promise<BackupSummary> => {
    const { collectDesignBackup } = await import('../design/backup');
    const designBackup = await collectDesignBackup({
      ownerId: authUserId ?? 'local',
      spaceIds: state.spaces.map((s) => s.id),
      sessionToken,
    });
    const backup: WorkspaceBackup = { ...state, designBackup };
    downloadWorkspaceJson(backup);
    return summarizeBackup(backup);
  }, [state, authUserId, sessionToken]);

  const importBackup = useCallback(
    async (file: File): Promise<BackupSummary> => {
      if (!sessionToken) {
        return { spaces: 0, thoughts: 0, todos: 0, canvasItems: 0, items: 0, designs: 0, designSystems: 0, designImages: 0 };
      }
      if (file.size > 50 * 1024 * 1024) {
        throw new Error('That backup is too large to restore (50 MB at most).');
      }
      const backup = parseBackup(await file.text());
      const { designBackup, skipped = [], ...lists } = backup;
      const fit = fitToWorkspace({ ...lists, thoughts: lists.thoughts ?? [] }, state);
      const left: SkippedItem[] = [...skipped, ...fit.skipped];
      const quiet = { refreshWorkspaceAfterHttp: false };
      const auth = { sessionToken, restore: true };
      let stopped = false;
      let designs = { designs: 0, designSystems: 0, designImages: 0 };

      // Every item is saved on its own, under the id it had. One that fails is listed and the rest
      // goes on, and restoring the same backup again updates the same items.
      const each = async <T,>(kind: RestoreKind, rows: T[], write: (row: T) => Promise<unknown>): Promise<T[]> => {
        const saved: T[] = [];
        for (const row of rows) {
          const reason = await saveOne(() => write(row));
          if (reason) left.push(skip(kind, row, reason));
          else saved.push(row);
        }
        return saved;
      };

      const restored: WorkspaceState = {
        spaces: [], thoughts: [], notes: [], todos: [], canvasItems: [], drawings: [], commonplace: [], connections: [],
      };
      try {
        restored.spaces = await each('space', fit.state.spaces, (row) =>
          callMutation('workspace:upsertSpace', (a) => upsertSpaceMut(a), { ...auth, ...sanitizeSpaceForServer(row) }, quiet));
        // Uploaded photos belong to one account. A file is only kept when this account still has it
        // on the same item, and image data never goes into the database.
        restored.thoughts = await each('thought', fit.state.thoughts, (row) => {
          const here = (state.thoughts ?? []).find((t) => t.id === row.id);
          const attachments = row.attachments?.map(({ storageId, imageUrl, ...rest }) =>
            storageId && here?.attachments?.some((a) => a.storageId === storageId)
              ? { ...rest, storageId }
              : { ...rest, imageUrl: imageUrl?.startsWith('data:') ? undefined : imageUrl });
          return callMutation('workspace:upsertThought', (a) => upsertThoughtMut(a), {
            ...auth, ...sanitizeThoughtForServer({ ...row, attachments }),
          }, quiet);
        });
        restored.notes = await each('note', fit.state.notes, (row) =>
          callMutation('workspace:upsertNote', (a) => upsertNoteMut(a), { ...auth, ...sanitizeNoteForServer(row) }, quiet));
        restored.todos = await each('task', fit.state.todos, (row) =>
          callMutation('workspace:upsertTodo', (a) => upsertTodoMut(a), { ...auth, ...sanitizeTodoForServer(row) }, quiet));
        restored.canvasItems = await each('card', fit.state.canvasItems, (row) => {
          const { storageId, imageUrl, ...rest } = sanitizeCanvasItemForServer(row);
          const mine = storageId && state.canvasItems.some((c) => c.id === row.id && c.storageId === storageId);
          return callMutation('workspace:upsertCanvasItem', (a) => upsertCanvasItemMut(a), {
            ...auth,
            ...rest,
            ...(mine ? { storageId } : { imageUrl: imageUrl?.startsWith('data:') ? undefined : imageUrl }),
          }, quiet);
        });
        restored.commonplace = await each('quote', fit.state.commonplace, (row) =>
          callMutation('workspace:upsertCommonplace', (a) => upsertCommonplaceMut(a), { ...auth, ...sanitizeCommonplaceForServer(row) }, quiet));
        restored.drawings = await each('drawing', fit.state.drawings, ({ points, ...row }) =>
          callMutation('workspace:addDrawing', (a) => addDrawingMut(a), { ...auth, ...row, pointsJson: JSON.stringify(points) }, quiet));
        restored.connections = await each('link', fit.state.connections, (row) =>
          callMutation('workspace:createConnection', (a) => createConnectionMut(a), { ...auth, ...row }, quiet));
        if (designBackup) {
          const { restoreDesignBackup } = await import('../design/backup');
          const result = await restoreDesignBackup({ ownerId: authUserId ?? 'local', designBackup, sessionToken });
          designs = result;
          left.push(...result.skipped);
          if (result.designs > 0 || result.designSystems > 0) {
            setDesignCountAdjustment(null);
            if (!wsConnectedRef.current || httpAuthFallback) void fetchAuthOverHttp(sessionToken);
          }
        }
      } catch (err) {
        if (!(err instanceof RestoreStopped)) throw err;
        stopped = true;
      }
      if (!wsConnectedRef.current) {
        void fetchWorkspaceOverHttp(sessionToken);
      }
      return {
        ...summarizeBackup(restored),
        designs: designs.designs,
        designSystems: designs.designSystems,
        designImages: designs.designImages,
        skipped: left,
        ...(stopped ? { stopped: true } : {}),
      };
    },
    [
      sessionToken,
      authUserId,
      httpAuthFallback,
      state,
      callMutation,
      fetchAuthOverHttp,
      fetchWorkspaceOverHttp,
      upsertSpaceMut,
      upsertThoughtMut,
      upsertNoteMut,
      upsertTodoMut,
      upsertCanvasItemMut,
      upsertCommonplaceMut,
      addDrawingMut,
      createConnectionMut,
    ]
  );

  const serverDesignsCount = effectiveAuthStatus?.user?.usage?.designsCount ?? 0;

  const notifyDesignsChanged = useCallback(
    (delta = 0) => {
      if (delta !== 0) {
        setDesignCountAdjustment((prev) => ({
          base: serverDesignsCount,
          delta: (prev && prev.base === serverDesignsCount ? prev.delta : 0) + delta,
        }));
      }
      if (sessionToken && (!wsConnectedRef.current || httpAuthFallback)) {
        void fetchAuthOverHttp(sessionToken);
      }
    },
    [serverDesignsCount, sessionToken, httpAuthFallback, fetchAuthOverHttp]
  );

  const authUserWithLiveUsage = useMemo<AuthUser | null>(() => {
    const u = effectiveAuthStatus?.user ?? null;
    if (!u || !u.usage) return u;
    if (!designCountAdjustment || designCountAdjustment.base !== serverDesignsCount || designCountAdjustment.delta === 0) {
      return u;
    }
    return {
      ...u,
      usage: {
        ...u.usage,
        designsCount: Math.max(0, serverDesignsCount + designCountAdjustment.delta),
      },
    };
  }, [effectiveAuthStatus?.user, designCountAdjustment, serverDesignsCount]);

  const auth = useMemo<AuthState>(
    () => ({
      // Nobody is signed in without a token, so don't show a loading screen first.
      checking: Boolean(sessionToken) && effectiveAuthStatus === undefined,
      authenticated: isAuthenticated,
      pendingEmail: effectiveAuthStatus?.pendingEmail,
      sessionToken,
      user: authUserWithLiveUsage,
      registerWithEmail,
      loginWithEmail,
      loginWithGoogle,
      logout,
      completeOnboarding,
      updateProfile,
      signingOut,
      emailAvailable: emailFeatures?.available,
      requestPasswordReset,
      resetPassword,
      changePassword,
      verifyEmail,
      resendVerification,
    }),
    [sessionToken, effectiveAuthStatus, isAuthenticated, authUserWithLiveUsage, registerWithEmail, loginWithEmail, loginWithGoogle, logout, completeOnboarding, updateProfile,
      signingOut, emailFeatures?.available, requestPasswordReset, resetPassword, changePassword, verifyEmail, resendVerification]
  );

  const unsavedCount = useMemo(() => {
    void editVersion;
    return edits.failedCount + failedWrites.length;
  }, [edits, editVersion, failedWrites.length]);
  const retryUnsaved = useCallback(() => retryFailedWrites(), [retryFailedWrites]);
  // A new function whenever the answer may have changed.
  const isSaving = useMemo(() => {
    void editVersion;
    return (id: string) => edits.isPending(id);
  }, [edits, editVersion]);
  const skippedCount = (httpWorkspaceFallback ?? remote)?.skippedCount ?? 0;

  const base = useMemo<WorkspaceBase>(
    () => ({
      state,
      isLoading: isAuthenticated && remote === undefined && !httpWorkspaceFallback && !cachedSnapshot,
      syncMode: 'convex',
      connectionHealth,
      showReconnectBanner,
      isReconnecting,
      reconnectFailed,
      savingCount,
      isSaving,
      refreshWorkspace,
      pullIfNotLive,
      lastError,
      clearError,
      unsavedCount,
      retryUnsaved,
      skippedCount,
      migrationNotice,
      clearMigrationNotice,
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
      addThought,
      updateThought,
      deleteThought,
      addThoughtFollowUp,
      fetchLinkTitle,
      fetchLinkPreview,
      addNote,
      updateNote,
      deleteNote,
      addTodo,
      updateTodo,
      deleteTodo,
      addCanvasItem,
      updateCanvasItem,
      deleteCanvasItem,
      addDrawing,
      deleteDrawing,
      clearSpaceDrawings,
      addCommonplace,
      updateCommonplace,
      deleteCommonplace,
      uploadMoodboardImage,
      addConnection,
      deleteConnection,
      exportBackup,
      importBackup,
      notifyDesignsChanged,
    }),
    [
      state,
      isAuthenticated,
      remote,
      httpWorkspaceFallback,
      cachedSnapshot,
      connectionHealth,
      showReconnectBanner,
      isReconnecting,
      reconnectFailed,
      savingCount,
      isSaving,
      refreshWorkspace,
      pullIfNotLive,
      lastError,
      clearError,
      unsavedCount,
      retryUnsaved,
      skippedCount,
      migrationNotice,
      clearMigrationNotice,
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
      addThought,
      updateThought,
      deleteThought,
      addThoughtFollowUp,
      fetchLinkTitle,
      fetchLinkPreview,
      addNote,
      updateNote,
      deleteNote,
      addTodo,
      updateTodo,
      deleteTodo,
      addCanvasItem,
      updateCanvasItem,
      deleteCanvasItem,
      addDrawing,
      deleteDrawing,
      clearSpaceDrawings,
      addCommonplace,
      updateCommonplace,
      deleteCommonplace,
      uploadMoodboardImage,
      addConnection,
      deleteConnection,
      exportBackup,
      importBackup,
      notifyDesignsChanged,
    ]
  );

  const value = useUndoableDeletes(base, {
    deleteSpaceOnUnload,
    deleteItemOnUnload,
    persistItemDeletes: isAuthenticated && Boolean(sessionToken),
    persistSpaceTombstones: isAuthenticated && Boolean(sessionToken),
    resumePendingSpaceDeletes: isAuthenticated && Boolean(sessionToken),
    pendingSpaceUserId: authUserId,
  });
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceActions {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside a WorkspaceProvider');
  return ctx;
}
