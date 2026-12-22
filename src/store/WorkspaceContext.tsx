import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { WorkspaceEdits } from './WorkspaceEdits';
import {
  PendingDeletes,
  addPendingSpaceDelete,
  readPendingSpaceDeletes,
  removePendingSpaceDelete,
} from './PendingDeletes';
import type { OptimisticLocalStore } from 'convex/browser';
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
  RETRY_ATTEMPTS,
  RETRY_WINDOW_MS,
  isSyncInTrouble,
  syncGraceMs,
  syncMonitor,
} from '../utils/syncMonitor';
import { friendlyError } from '../utils/friendlyError';
import { mergeLegacyToThoughts, thoughtHeadline } from '../utils/thoughtsMigration';
import { extractInlineTags, extractWikiLinkTitles } from '../utils/wikiLinks';
import { parseSocialEmbed, type LinkPreviewMetadata } from '../utils/linkPreview';
import { parseBackup, summarizeBackup } from '../utils/workspaceText';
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
  Space,
  SpaceMotif,
  Thought,
  ThoughtAttachment,
  TodoItem,
  TodoPriority,
  WorkspaceBackup,
  WorkspaceState,
} from '../types/workspace';

const LOCAL_DB_NAME = 'beruang_workspace_v3';
const LOCAL_STORE_NAME = 'snapshot';
const LOCAL_KEY = 'state';
const SESSION_STORAGE_KEY = 'beruang_session_token_v1';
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

function filterOutSpace<T extends WorkspaceState>(state: T, id: string): T {
  return {
    ...state,
    spaces: state.spaces.filter((s) => s.id !== id),
    thoughts: (state.thoughts ?? []).filter((t) => t.spaceId !== id),
    notes: state.notes.filter((n) => n.spaceId !== id),
    todos: state.todos.filter((t) => t.spaceId !== id),
    canvasItems: state.canvasItems.filter((c) => c.spaceId !== id),
    drawings: state.drawings.filter((d) => d.spaceId !== id),
    commonplace: state.commonplace.filter((cp) => cp.spaceId !== id),
    connections: state.connections.filter((c) => c.spaceId !== id),
  };
}

function removeSpaceFromCachedSnapshot(id: string): void {
  try {
    const raw = localStorage.getItem(CACHED_SNAPSHOT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as WorkspaceState | CachedSnapshotEnvelope;
    if (parsed && 'state' in parsed && parsed.state && Array.isArray(parsed.state.spaces)) {
      localStorage.setItem(
        CACHED_SNAPSHOT_KEY,
        JSON.stringify({ ...parsed, state: filterOutSpace(parsed.state, id) })
      );
    } else if (parsed && 'spaces' in parsed && Array.isArray(parsed.spaces)) {
      localStorage.setItem(CACHED_SNAPSHOT_KEY, JSON.stringify(filterOutSpace(parsed, id)));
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
const mLogout = makeFunctionReference<'mutation'>('auth:logout');
const mCompleteOnboarding = makeFunctionReference<'mutation'>('auth:completeOnboarding');
const mUpdateProfile = makeFunctionReference<'mutation'>('auth:updateProfile');

// Workspace function references
const qGetWorkspace = makeFunctionReference<'query'>('workspace:getWorkspace');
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

function putPending<K extends keyof WorkspaceState>(
  sessionToken: string, collection: K, item: NonNullable<WorkspaceState[K]>[number]
) {
  return (store: OptimisticLocalStore) => {
    const args = { sessionToken };
    const state = store.getQuery(qGetWorkspace, args) as WorkspaceState | null | undefined;
    if (!state) return;
    const items = (state[collection] ?? []) as NonNullable<WorkspaceState[K]>;
    const newestFirst = collection === 'thoughts' || collection === 'todos' || collection === 'notes' || collection === 'commonplace';
    const known = items.some((row) => row.id === item.id);
    store.setQuery(qGetWorkspace, args, {
      ...state,
      [collection]: known ? items.map((row) => (row.id === item.id ? item : row))
        : newestFirst ? [item, ...items] : [...items, item],
    });
  };
}

export interface AuthUser {
  id?: string;
  name: string;
  email: string;
  avatarUrl: string;
  role: UserRole;
  isPrimaryOwner?: boolean;
  isTestAccount?: boolean;
  onboardingDone?: boolean;
  plan?: UserPlanSummary;
  usage?: UserUsageSummary;
}

export interface AuthState {
  checking: boolean;
  authenticated: boolean;
  sessionToken: string;
  user: AuthUser | null;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  logout: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  updateProfile: (name: string) => Promise<void>;
}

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
    dueDate?: string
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

interface UndoableDeleteOptions {
  deleteSpaceOnUnload?: (id: string) => void;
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
    return deletes.filter(base.state, extraHiddenSpaces);
  }, [deletes, base.state, version, options?.persistSpaceTombstones, options?.pendingSpaceUserId]);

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
      deleteThought: (id: string) => deletes.schedule('thoughts', [id], () => now().deleteThought(id)),
      deleteNote: (id: string) => deletes.schedule('notes', [id], () => now().deleteNote(id)),
      deleteTodo: (id: string) => deletes.schedule('todos', [id], () => now().deleteTodo(id)),
      deleteCanvasItem: (id: string) =>
        deletes.schedule('canvasItems', [id], () => now().deleteCanvasItem(id)),
      deleteCommonplace: (id: string) =>
        deletes.schedule('commonplace', [id], () => now().deleteCommonplace(id)),
      deleteConnection: (id: string) =>
        deletes.schedule('connections', [id], () => now().deleteConnection(id)),
      deleteDrawing: (id: string) => {
        deletes.schedule('drawings', [id], () => now().deleteDrawing(id), 0);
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
        if (link) deletes.restore('connections', link.id);
        now().addConnection(...args);
      },
      importBackup: (file: File) => {
        deletes.flush();
        return now().importBackup(file);
      },
    };
  }, [deletes]);

  const auth = useMemo<AuthState>(() => ({
    ...base.auth,
    logout: () => {
      deletes.flushForUnload();
      return base.auth.logout();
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
      authenticated: true,
      sessionToken: '',
      user: { name: 'This device', email: 'Not signed in', avatarUrl: '', role: 'user' },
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
    setState((prev) => filterOutSpace(prev, id));
    if (persist) removePendingSpaceDelete(id);
  }, [persist]);

  const deleteSpaceOnUnload = useCallback((id: string) => {
    const next = filterOutSpace(stateRef.current, id);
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
              ((t.title?.trim().toLowerCase() === needle) ||
                thoughtHeadline(t).toLowerCase() === needle)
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
    setState((prev) => ({
      ...prev,
      thoughts: (prev.thoughts ?? []).filter((t) => t.id !== id),
      connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
    }));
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
            ((t.title?.trim().toLowerCase() === needle) ||
              thoughtHeadline(t).toLowerCase() === needle)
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
      dueDate?: string
    ): TodoItem => {
      const todo: TodoItem = {
        id: makeId('todo'),
        spaceId,
        title,
        done: false,
        priority,
        dueDate,
        linkedNoteId,
        createdAt: Date.now(),
      };
      setState((prev) => ({ ...prev, todos: [todo, ...prev.todos] }));
      return todo;
    },
    []
  );

  const updateTodo = useCallback((todo: TodoItem) => {
    setState((prev) => ({
      ...prev,
      todos: prev.todos.map((t) => (t.id === todo.id ? todo : t)),
    }));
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
    const { designBackup, ...workspaceOnly } = backup;
    const mergeById = <T extends { id: string }>(prev: T[], next: T[]): T[] => {
      const map = new Map<string, T>();
      for (const item of prev) map.set(item.id, item);
      for (const item of next) map.set(item.id, item);
      return Array.from(map.values());
    };
    setState((prev) => ({
      spaces: mergeById(prev.spaces, workspaceOnly.spaces),
      thoughts: mergeById(prev.thoughts ?? [], workspaceOnly.thoughts ?? []),
      notes: mergeById(prev.notes, workspaceOnly.notes),
      todos: mergeById(prev.todos, workspaceOnly.todos),
      canvasItems: mergeById(prev.canvasItems, workspaceOnly.canvasItems),
      drawings: mergeById(prev.drawings, workspaceOnly.drawings),
      commonplace: mergeById(prev.commonplace, workspaceOnly.commonplace),
      connections: mergeById(prev.connections, workspaceOnly.connections),
    }));
    if (designBackup) {
      const { restoreDesignBackup } = await import('../design/backup');
      await restoreDesignBackup({ ownerId: 'local', designBackup, sessionToken: null });
    }
    return summarizeBackup(backup);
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
  const [sessionToken, setSessionToken] = useState<string>(() => {
    try {
      return localStorage.getItem(SESSION_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const connState = useConvexConnectionState();
  const isWsConnected = Boolean(connState.isWebSocketConnected);
  const wsConnectedRef = useRef(isWsConnected);
  wsConnectedRef.current = isWsConnected;

  const [httpAuthFallback, setHttpAuthFallback] = useState<{ authenticated: boolean; user: AuthUser | null } | null>(null);
  const [designCountAdjustment, setDesignCountAdjustment] = useState<{ base: number; delta: number } | null>(null);
  const [httpWorkspaceFallback, setHttpWorkspaceFallback] = useState<(WorkspaceState & { skippedCount?: number }) | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [savingCount, setSavingCount] = useState(0);
  const [failedWrites, setFailedWrites] = useState<Array<{ id: string; run: () => Promise<void> }>>([]);
  const [syncTrouble, setSyncTrouble] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectFailed, setReconnectFailed] = useState(false);
  const reconnectTimerRef = useRef<number | null>(null);

  const authStatus = useQuery(qGetAuthStatus, {
    sessionToken: sessionToken || undefined,
  }) as { authenticated: boolean; user: AuthUser | null } | undefined;

  // Fetch authoritative auth+plan over HTTPS whenever WS auth is unavailable.
  const fetchAuthOverHttp = useCallback(async (token: string) => {
    if (!token) return;
    const res = await queryConvexOverHttp<{ authenticated: boolean; user: AuthUser | null }>(
      'auth:getAuthStatus',
      { sessionToken: token }
    );
    if (res.ok && res.value) {
      if (!res.value.authenticated) {
        try {
          localStorage.removeItem(SESSION_STORAGE_KEY);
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

  const remote = useQuery(
    qGetWorkspace,
    isAuthenticated && sessionToken ? { sessionToken } : 'skip'
  ) as (WorkspaceState & { skippedCount?: number }) | null | undefined;
  const remoteRef = useRef(remote);
  remoteRef.current = remote;

  const fetchWorkspaceOverHttp = useCallback(async (token: string) => {
    if (!token) return;
    const liveBefore = remoteRef.current;
    const res = await queryConvexOverHttp<(WorkspaceState & { skippedCount?: number }) | null>(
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

  const retryFailuresRef = useRef(0);
  const refreshWorkspace = useCallback(() => {
    syncMonitor.record('retry', 'Retry now pressed');
    setIsReconnecting(true);
    setReconnectFailed(false);
    retryFailuresRef.current = syncMonitor.getFailures();
    onReconnectClient?.();
    setRefreshTick((n) => n + 1);
    if (sessionToken) {
      void fetchAuthOverHttp(sessionToken);
      void fetchWorkspaceOverHttp(sessionToken);
    }
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    reconnectTimerRef.current = window.setTimeout(endRetry, RETRY_WINDOW_MS);
  }, [onReconnectClient, sessionToken, fetchAuthOverHttp, fetchWorkspaceOverHttp, endRetry]);

  const pullIfNotLive = useCallback(async () => {
    if (!isLiveRef.current) await fetchWorkspaceOverHttp(sessionToken);
  }, [fetchWorkspaceOverHttp, sessionToken]);

  // Blocked networks refuse each attempt at once; no need to say "Reconnecting…" for the full wait.
  useEffect(() => {
    if (isReconnecting && socketFailures - retryFailuresRef.current >= RETRY_ATTEMPTS) endRetry();
  }, [isReconnecting, socketFailures, endRetry]);

  const registerWithEmailMut = useMutation(mRegisterWithEmail);
  const loginWithEmailMut = useMutation(mLoginWithEmail);
  const loginWithGoogleAct = useAction(aLoginWithGoogle);
  const logoutMut = useMutation(mLogout);
  const completeOnboardingMut = useMutation(mCompleteOnboarding);
  const updateProfileMut = useMutation(mUpdateProfile);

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

  const reportError = useCallback((err: unknown) => {
    setLastError(friendlyError(err));
  }, []);

  const patchHttpWorkspace = useCallback(
    (updater: (prev: WorkspaceState & { skippedCount?: number }) => WorkspaceState & { skippedCount?: number }) => {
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
          if (wsConnectedRef.current && remoteRef.current !== undefined) {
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
          const res = await mutateConvexOverHttp<R>(path, cleaned, 12000);
          if (!res.ok) {
            throw new Error(res.error || 'Could not save right now.');
          }
          if (opts.refreshWorkspaceAfterHttp !== false && sessionToken) {
            void fetchWorkspaceOverHttp(sessionToken);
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
    [sessionToken, fetchWorkspaceOverHttp, fetchAuthOverHttp]
  );

  const runSafe = useCallback(
    (promise: Promise<unknown>) => promise.catch(reportError),
    [reportError]
  );

  const saveToken = useCallback((token: string) => {
    setHttpAuthFallback(null);
    setHttpWorkspaceFallback(null);
    setFailedWrites([]);
    setSessionToken(token);
    try {
      localStorage.removeItem(CACHED_SNAPSHOT_KEY);
      if (token) localStorage.setItem(SESSION_STORAGE_KEY, token);
      else localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const registerWithEmail = useCallback(
    async (name: string, email: string, password: string) => {
      const res = (await callMutation<{ sessionToken: string }>(
        'auth:registerWithEmail',
        (a) => registerWithEmailMut(a),
        { name, email, password },
        { refreshWorkspaceAfterHttp: false }
      ));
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

  const logout = useCallback(async () => {
    const tokenToRevoke = sessionToken;
    // Clear local session synchronously FIRST so Sign out works instantly even if Convex WebSocket is stalled/offline.
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(CACHED_SNAPSHOT_KEY);
    } catch {
      // ignore
    }
    setHttpAuthFallback(null);
    setHttpWorkspaceFallback(null);
    setFailedWrites([]);
    saveToken('');
    if (tokenToRevoke) {
      try {
        edits.flush();
      } catch {
        // ignore
      }
      // Best-effort server revocation in background; never block UI sign-out.
      if (wsConnectedRef.current) {
        void logoutMut({ sessionToken: tokenToRevoke }).catch(() => {});
      } else {
        void mutateConvexOverHttp('auth:logout', { sessionToken: tokenToRevoke }).catch(() => {});
      }
    }
  }, [edits, logoutMut, sessionToken, saveToken]);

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
            todos: edits.overlay('todos', effectiveRemote.todos),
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
      if (document.visibilityState === 'hidden') edits.flush();
    };
    const onOnline = () => {
      retryFailedWrites();
      // Convex reconnects by itself here, unless it is stuck in an old handshake.
      syncMonitor.abortStuckHandshakes();
    };
    window.addEventListener('pagehide', edits.flush);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('pagehide', edits.flush);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisChange);
      edits.flush();
    };
  }, [edits, retryFailedWrites]);

  const addSpace = useCallback(
    (name: string, accent: AccentColor, motif: SpaceMotif): Space => {
      const space: Space = { id: makeId('space'), name, accent, motif, createdAt: Date.now() };
      if (sessionToken) {
        upsertHttpCollection('spaces', space);
        const create = upsertSpaceMut.withOptimisticUpdate(putPending(sessionToken, 'spaces', space));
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
      const save = upsertSpaceMut.withOptimisticUpdate(putPending(sessionToken, 'spaces', space));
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
        removeSpaceFromCachedSnapshot(id);
        patchHttpWorkspace((prev) => filterOutSpace(prev, id));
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
      removeSpaceFromCachedSnapshot(id);
      void mutateConvexOverHttp(
        'workspace:deleteSpace',
        cleanConvexArgs({ sessionToken, id }),
        12000,
        { keepalive: true }
      );
    },
    [edits, sessionToken, authUserId]
  );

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
            (t.title?.trim().toLowerCase() === needle || thoughtHeadline(t).toLowerCase() === needle)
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
          const createTarget = upsertThoughtMut.withOptimisticUpdate(putPending(sessionToken, 'thoughts', target));
          runSafe(
            callMutation(
              'workspace:upsertThought',
              (a) => createTarget(a),
              { ...sanitizeThoughtForServer(target), sessionToken },
              { queueOnFailure: true, retryKey: `thought:${target.id}` }
            )
          );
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
          const createConn = createConnectionMut.withOptimisticUpdate(putPending(sessionToken, 'connections', link));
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
        const create = upsertThoughtMut.withOptimisticUpdate(putPending(sessionToken, 'thoughts', thought));
        runSafe(
          callMutation(
            'workspace:upsertThought',
            (a) => create(a),
            { ...sanitizeThoughtForServer(thought), sessionToken },
            { queueOnFailure: true, retryKey: `thought:${thought.id}` }
          )
        );
        linkMentionedTitles(thought.id, spaceId, body);
      }
      return thought;
    },
    [sessionToken, upsertHttpCollection, upsertThoughtMut, callMutation, runSafe, linkMentionedTitles]
  );

  const updateThought = useCallback(
    (thought: Thought) => {
      const updated = { ...thought, updatedAt: Date.now() };
      if (sessionToken) {
        edits.queue('thoughts', updated, () =>
          callMutation(
            'workspace:upsertThought',
            (a) => upsertThoughtMut(a),
            { ...sanitizeThoughtForServer(updated), sessionToken }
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
              }).catch(() => {})
            );
          }
        }
      }
    },
    [edits, sessionToken, callMutation, upsertThoughtMut, upsertCanvasItemMut, state.canvasItems, reportError]
  );

  const deleteThought = useCallback(
    (id: string) => {
      edits.cancel('thoughts', id);
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          thoughts: (prev.thoughts ?? []).filter((t) => t.id !== id),
          connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteThought', (a) => deleteThoughtMut(a), { sessionToken, id }, {
            queueOnFailure: true,
            retryKey: `del-thought:${id}`,
          })
        );
      }
    },
    [edits, sessionToken, patchHttpWorkspace, deleteThoughtMut, callMutation, runSafe]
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
      const save = upsertThoughtMut.withOptimisticUpdate(putPending(sessionToken, 'thoughts', updated));
      runSafe(
        callMutation(
          'workspace:upsertThought',
          (a) => save(a),
          { ...sanitizeThoughtForServer(updated), sessionToken },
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
          res = (await fetchLinkTitleAct({ url })) as Partial<LinkPreviewMetadata> | null;
        } else {
          const httpRes = await actionConvexOverHttp<Partial<LinkPreviewMetadata> | null>(
            'workspace:fetchLinkTitle',
            { url },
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
    [fetchLinkTitleAct]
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
        const create = upsertNoteMut.withOptimisticUpdate(putPending(sessionToken, 'notes', note));
        runSafe(
          callMutation('workspace:upsertNote', (a) => create(a), { ...sanitizeNoteForServer(note), sessionToken }, {
            queueOnFailure: true,
            retryKey: `note:${note.id}`,
          })
        );
      }
      return note;
    },
    [sessionToken, upsertHttpCollection, upsertNoteMut, callMutation, runSafe]
  );

  const updateNote = useCallback(
    (note: Note) => {
      const updated = { ...note, updatedAt: Date.now() };
      if (sessionToken) edits.queue('notes', updated, () =>
        callMutation('workspace:upsertNote', (a) => upsertNoteMut(a), { ...sanitizeNoteForServer(updated), sessionToken }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, callMutation, upsertNoteMut, reportError]
  );

  const deleteNote = useCallback(
    (id: string) => {
      edits.cancel('notes', id);
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          notes: prev.notes.filter((n) => n.id !== id),
          connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteNote', (a) => deleteNoteMut(a), { sessionToken, id }, {
            queueOnFailure: true,
            retryKey: `del-note:${id}`,
          })
        );
      }
    },
    [edits, sessionToken, patchHttpWorkspace, deleteNoteMut, callMutation, runSafe]
  );

  const addTodo = useCallback(
    (
      spaceId: string,
      title: string,
      priority: TodoPriority,
      linkedNoteId?: string,
      dueDate?: string
    ): TodoItem => {
      const todo: TodoItem = {
        id: makeId('todo'),
        spaceId,
        title,
        done: false,
        priority,
        dueDate,
        linkedNoteId,
        createdAt: Date.now(),
      };
      if (sessionToken) {
        upsertHttpCollection('todos', todo);
        const create = upsertTodoMut.withOptimisticUpdate(putPending(sessionToken, 'todos', todo));
        runSafe(
          callMutation('workspace:upsertTodo', (a) => create(a), { ...sanitizeTodoForServer(todo), sessionToken }, {
            queueOnFailure: true,
            retryKey: `todo:${todo.id}`,
          })
        );
      }
      return todo;
    },
    [sessionToken, upsertHttpCollection, upsertTodoMut, callMutation, runSafe]
  );

  const updateTodo = useCallback(
    (todo: TodoItem) => {
      if (sessionToken) {
        upsertHttpCollection('todos', todo);
        edits.queue('todos', todo, () =>
          callMutation('workspace:upsertTodo', (a) => upsertTodoMut(a), { ...sanitizeTodoForServer(todo), sessionToken }, {
            queueOnFailure: true,
            retryKey: `todo:${todo.id}`,
          }).catch((err) => {
            reportError(err);
            throw err;
          })
        );
      }
    },
    [edits, sessionToken, upsertHttpCollection, callMutation, upsertTodoMut, reportError]
  );

  const deleteTodo = useCallback(
    (id: string) => {
      edits.cancel('todos', id);
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          todos: prev.todos.filter((t) => t.id !== id),
          connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteTodo', (a) => deleteTodoMut(a), { sessionToken, id }, {
            queueOnFailure: true,
            retryKey: `del-todo:${id}`,
          })
        );
      }
    },
    [edits, sessionToken, patchHttpWorkspace, deleteTodoMut, callMutation, runSafe]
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
        const create = upsertCanvasItemMut.withOptimisticUpdate(putPending(sessionToken, 'canvasItems', item));
        runSafe(
          callMutation('workspace:upsertCanvasItem', (a) => create(a), { ...sanitizeCanvasItemForServer(item), sessionToken }, {
            refreshAuthAfterHttp: Boolean(item.storageId),
            queueOnFailure: true,
            retryKey: `ci:${item.id}`,
          })
        );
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
        }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, callMutation, upsertCanvasItemMut, reportError]
  );

  const deleteCanvasItem = useCallback(
    (id: string) => {
      edits.cancel('canvasItems', id);
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          canvasItems: prev.canvasItems.filter((c) => c.id !== id),
          connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteCanvasItem', (a) => deleteCanvasItemMut(a), { sessionToken, id }, {
            refreshAuthAfterHttp: true,
            queueOnFailure: true,
            retryKey: `del-ci:${id}`,
          })
        );
      }
    },
    [edits, sessionToken, patchHttpWorkspace, deleteCanvasItemMut, callMutation, runSafe]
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
        const create = addDrawingMut.withOptimisticUpdate(putPending(sessionToken, 'drawings', created));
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
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          drawings: prev.drawings.filter((d) => d.id !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteDrawing', (a) => deleteDrawingMut(a), { sessionToken, id }, {
            queueOnFailure: true,
            retryKey: `del-drw:${id}`,
          })
        );
      }
    },
    [sessionToken, patchHttpWorkspace, deleteDrawingMut, callMutation, runSafe]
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
        const create = upsertCommonplaceMut.withOptimisticUpdate(putPending(sessionToken, 'commonplace', created));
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
      const save = upsertCommonplaceMut.withOptimisticUpdate(putPending(sessionToken, 'commonplace', entry));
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
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          commonplace: prev.commonplace.filter((c) => c.id !== id),
          connections: prev.connections.filter((c) => c.fromId !== id && c.toId !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteCommonplace', (a) => deleteCommonplaceMut(a), { sessionToken, id }, {
            queueOnFailure: true,
            retryKey: `del-cp:${id}`,
          })
        );
      }
    },
    [sessionToken, patchHttpWorkspace, deleteCommonplaceMut, callMutation, runSafe]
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
      const create = createConnectionMut.withOptimisticUpdate(putPending(sessionToken, 'connections', link));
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
      if (sessionToken) {
        patchHttpWorkspace((prev) => ({
          ...prev,
          connections: prev.connections.filter((c) => c.id !== id),
        }));
        return runSafe(
          callMutation('workspace:deleteConnection', (a) => deleteConnectionMut(a), { sessionToken, id }, {
            queueOnFailure: true,
            retryKey: `del-conn:${id}`,
          })
        );
      }
    },
    [sessionToken, patchHttpWorkspace, deleteConnectionMut, callMutation, runSafe]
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
      // The server accepts a limited number of changes per minute. A big backup
      // waits its turn instead of stopping halfway.
      const save = async (write: () => Promise<unknown>) => {
        for (let attempt = 0; ; attempt++) {
          try {
            await write();
            return;
          } catch (err) {
            const wait = /Too many changes at once\. Try again in (\d+) seconds/.exec(friendlyError(err));
            if (!wait || attempt > 2) throw err;
            await new Promise((done) => setTimeout(done, (Number(wait[1]) + 1) * 1000));
          }
        }
      };
      for (const s of backup.spaces) {
        await save(() => callMutation('workspace:upsertSpace', (a) => upsertSpaceMut(a), { sessionToken, ...sanitizeSpaceForServer(s) }, { refreshWorkspaceAfterHttp: false }));
      }
      const restoredThoughts = mergeLegacyToThoughts(
        backup.notes,
        backup.commonplace,
        backup.thoughts ?? [],
        backup.connections
      );
      for (const th of restoredThoughts.thoughts) {
        const cleanAtts = th.attachments?.map(({ storageId: _s, imageUrl, ...rest }) => ({
          ...rest,
          imageUrl: imageUrl?.startsWith('data:') ? undefined : imageUrl,
        }));
        await save(() => callMutation('workspace:upsertThought', (a) => upsertThoughtMut(a), {
          sessionToken,
          ...sanitizeThoughtForServer({ ...th, attachments: cleanAtts }),
        }, { refreshWorkspaceAfterHttp: false }));
      }
      for (const n of backup.notes) {
        await save(() => callMutation('workspace:upsertNote', (a) => upsertNoteMut(a), { sessionToken, ...sanitizeNoteForServer(n) }, { refreshWorkspaceAfterHttp: false }));
      }
      for (const t of backup.todos) {
        await save(() => callMutation('workspace:upsertTodo', (a) => upsertTodoMut(a), { sessionToken, ...sanitizeTodoForServer(t) }, { refreshWorkspaceAfterHttp: false }));
      }
      for (const card of backup.canvasItems) {
        // Uploaded photos belong to one account. Keep the file only when this
        // account still has the same card, and never store base64 image data.
        const { storageId, imageUrl, ...rest } = sanitizeCanvasItemForServer(card);
        const mine = storageId && state.canvasItems.some((c) => c.id === card.id && c.storageId === storageId);
        await save(() => callMutation('workspace:upsertCanvasItem', (a) => upsertCanvasItemMut(a), {
          sessionToken,
          ...rest,
          ...(mine ? { storageId } : { imageUrl: imageUrl?.startsWith('data:') ? undefined : imageUrl }),
        }, { refreshWorkspaceAfterHttp: false }));
      }
      for (const cp of backup.commonplace) {
        await save(() => callMutation('workspace:upsertCommonplace', (a) => upsertCommonplaceMut(a), { sessionToken, ...sanitizeCommonplaceForServer(cp) }, { refreshWorkspaceAfterHttp: false }));
      }
      for (const { points, ...d } of backup.drawings) {
        await save(() => callMutation('workspace:addDrawing', (a) => addDrawingMut(a), { sessionToken, ...d, pointsJson: JSON.stringify(points) }, { refreshWorkspaceAfterHttp: false }));
      }
      for (const c of [...backup.connections, ...restoredThoughts.newConnections]) {
        await save(() => callMutation('workspace:createConnection', (a) => createConnectionMut(a), { sessionToken, ...c }, { refreshWorkspaceAfterHttp: false }));
      }
      if (backup.designBackup) {
        const { restoreDesignBackup } = await import('../design/backup');
        const restoredDesigns = await restoreDesignBackup({
          ownerId: authUserId ?? 'local',
          designBackup: backup.designBackup,
          sessionToken,
        });
        if (restoredDesigns.designs > 0 || restoredDesigns.designSystems > 0) {
          setDesignCountAdjustment(null);
          if (!wsConnectedRef.current || httpAuthFallback) {
            void fetchAuthOverHttp(sessionToken);
          }
        }
      }
      if (!wsConnectedRef.current) {
        void fetchWorkspaceOverHttp(sessionToken);
      }
      return summarizeBackup(backup);
    },
    [
      sessionToken,
      authUserId,
      httpAuthFallback,
      state.canvasItems,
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
      sessionToken,
      user: authUserWithLiveUsage,
      registerWithEmail,
      loginWithEmail,
      loginWithGoogle,
      logout,
      completeOnboarding,
      updateProfile,
    }),
    [sessionToken, effectiveAuthStatus, isAuthenticated, authUserWithLiveUsage, registerWithEmail, loginWithEmail, loginWithGoogle, logout, completeOnboarding, updateProfile]
  );

  const unsavedCount = useMemo(() => {
    void editVersion;
    return edits.failedCount + failedWrites.length;
  }, [edits, editVersion, failedWrites.length]);
  const retryUnsaved = useCallback(() => retryFailedWrites(), [retryFailedWrites]);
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
