import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { WorkspaceEdits } from './WorkspaceEdits';
import { PendingDeletes } from './PendingDeletes';
import type { OptimisticLocalStore } from 'convex/browser';
import { useAction, useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { createStarterWorkspace } from '../data/starterWorkspace';
import { compressImageToWebP } from '../utils/imageCompress';
import { queryConvexOverHttp } from '../utils/convexHttpFallback';
import { friendlyError } from '../utils/friendlyError';
import { mergeLegacyToThoughts, thoughtHeadline } from '../utils/thoughtsMigration';
import { extractInlineTags, extractWikiLinkTitles } from '../utils/wikiLinks';
import { parseSocialEmbed, type LinkPreviewMetadata } from '../utils/linkPreview';
import { parseBackup } from '../utils/workspaceText';
import type { UserPlanSummary, UserRole, UserUsageSummary } from '../utils/planLimits';
import type {
  AccentColor,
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

export function downloadWorkspaceJson(snapshot: WorkspaceState): void {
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
  refreshWorkspace: () => void;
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
  exportBackup: () => void;
  importBackup: (file: File) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceActions | null>(null);

/** What each storage backend provides. Deletes here are final. */
type WorkspaceBase = {
  [K in keyof WorkspaceActions]: WorkspaceActions[K] extends (id: string) => Undo
    ? (id: string) => unknown
    : WorkspaceActions[K];
};

/** Gives every delete a few seconds of undo, the same way online and on this device. */
function useUndoableDeletes(base: WorkspaceBase): WorkspaceActions {
  const [deletes] = useState(() => new PendingDeletes());
  const version = React.useSyncExternalStore(deletes.subscribe, deletes.snapshot, deletes.snapshot);
  const latest = useRef(base);
  latest.current = base;

  useEffect(() => {
    const flush = () => deletes.flush();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [deletes]);

  const state = useMemo(() => deletes.filter(base.state), [deletes, base.state, version]);

  const actions = useMemo(() => {
    const now = () => latest.current;
    return {
      deleteSpace: (id: string) => deletes.schedule('spaces', [id], () => now().deleteSpace(id)),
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
      deletes.flush();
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

  const deleteSpace = useCallback((id: string) => {
    setState((prev) => ({
      spaces: prev.spaces.filter((s) => s.id !== id),
      thoughts: (prev.thoughts ?? []).filter((t) => t.spaceId !== id),
      notes: prev.notes.filter((n) => n.spaceId !== id),
      todos: prev.todos.filter((t) => t.spaceId !== id),
      canvasItems: prev.canvasItems.filter((c) => c.spaceId !== id),
      drawings: prev.drawings.filter((d) => d.spaceId !== id),
      commonplace: prev.commonplace.filter((cp) => cp.spaceId !== id),
      connections: prev.connections.filter((c) => c.spaceId !== id),
    }));
  }, []);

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

  const exportBackup = useCallback(() => {
    downloadWorkspaceJson(state);
  }, [state]);

  const importBackup = useCallback(async (file: File) => {
    setState(parseBackup(await file.text()));
  }, []);

  const base = useMemo<WorkspaceBase>(
    () => ({
      state,
      isLoading,
      syncMode: 'local',
      connectionHealth: 'live',
      refreshWorkspace: () => {},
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

  const value = useUndoableDeletes(base);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export const ConvexWorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [sessionToken, setSessionToken] = useState<string>(() => {
    try {
      return localStorage.getItem(SESSION_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const [httpAuthFallback, setHttpAuthFallback] = useState<{ authenticated: boolean; user: AuthUser | null } | null>(null);
  const [httpWorkspaceFallback, setHttpWorkspaceFallback] = useState<(WorkspaceState & { skippedCount?: number }) | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const authStatus = useQuery(qGetAuthStatus, {
    sessionToken: sessionToken || undefined,
  }) as { authenticated: boolean; user: AuthUser | null } | undefined;

  // If the Convex WebSocket stalls during auth check (>3s), verify via plain HTTPS so sessions never hang.
  useEffect(() => {
    if (authStatus !== undefined) {
      setHttpAuthFallback(null);
      return;
    }
    if (!sessionToken) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      console.warn('[beRuang] Auth WebSocket query stalled >3s; falling back to HTTPS /api/query.');
      const res = await queryConvexOverHttp<{ authenticated: boolean; user: AuthUser | null }>(
        'auth:getAuthStatus',
        { sessionToken }
      );
      if (cancelled) return;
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
    }, 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sessionToken, authStatus, refreshTick]);

  const effectiveAuthStatus = authStatus ?? httpAuthFallback ?? undefined;
  const isAuthenticated = Boolean(effectiveAuthStatus?.authenticated);
  const authUserId = effectiveAuthStatus?.user?.id;

  const remote = useQuery(
    qGetWorkspace,
    isAuthenticated && sessionToken ? { sessionToken } : 'skip'
  ) as (WorkspaceState & { skippedCount?: number }) | null | undefined;

  // If live WebSocket workspace query stalls, fetch over plain HTTPS immediately (if auth already fell back) or after 2.5s.
  useEffect(() => {
    if (remote !== undefined) {
      setHttpWorkspaceFallback(null);
      return;
    }
    if (!isAuthenticated || !sessionToken) {
      setHttpWorkspaceFallback(null);
      return;
    }
    let cancelled = false;
    const delayMs = httpAuthFallback ? 50 : 2500;
    const timer = window.setTimeout(async () => {
      console.warn('[beRuang] Workspace WebSocket query stalled; fetching via HTTPS fallback.', {
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        usedAuthHttpFallback: Boolean(httpAuthFallback),
      });
      const res = await queryConvexOverHttp<(WorkspaceState & { skippedCount?: number }) | null>(
        'workspace:getWorkspace',
        { sessionToken }
      );
      if (cancelled) return;
      if (res.ok && res.value) {
        setHttpWorkspaceFallback(res.value);
      } else {
        console.warn('[beRuang] Workspace HTTPS fallback did not return data:', res.error);
      }
    }, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAuthenticated, sessionToken, remote, httpAuthFallback, refreshTick]);

  const refreshWorkspace = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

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

  const runSafe = useCallback(
    (promise: Promise<unknown>) => promise.catch(reportError),
    [reportError]
  );

  const saveToken = useCallback((token: string) => {
    setHttpAuthFallback(null);
    setHttpWorkspaceFallback(null);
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
      const res = (await registerWithEmailMut({ name, email, password })) as {
        sessionToken: string;
      };
      seededRef.current = false;
      saveToken(res.sessionToken);
    },
    [registerWithEmailMut, saveToken]
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const res = (await loginWithEmailMut({ email, password })) as { sessionToken?: string; error?: string };
      if (!res.sessionToken) throw new Error(res.error ?? '');
      seededRef.current = false;
      saveToken(res.sessionToken);
    },
    [loginWithEmailMut, saveToken]
  );

  const loginWithGoogle = useCallback(
    async (idToken: string) => {
      const res = (await loginWithGoogleAct({ idToken })) as { sessionToken: string };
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
    saveToken('');
    if (tokenToRevoke) {
      try {
        edits.flush();
      } catch {
        // ignore
      }
      // Best-effort server revocation in background; never block UI sign-out.
      void logoutMut({ sessionToken: tokenToRevoke }).catch(() => {});
    }
  }, [edits, logoutMut, sessionToken, saveToken]);

  const completeOnboarding = useCallback(async () => {
    if (!sessionToken) return;
    await completeOnboardingMut({ sessionToken });
  }, [sessionToken, completeOnboardingMut]);

  const updateProfile = useCallback(async (name: string) => {
    if (!sessionToken) return;
    await updateProfileMut({ sessionToken, name });
  }, [sessionToken, updateProfileMut]);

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

  const effectiveRemote = remote ?? httpWorkspaceFallback ?? cachedSnapshot ?? null;
  const connectionHealth: 'live' | 'http' | 'cached' = remote
    ? 'live'
    : httpWorkspaceFallback
      ? 'http'
      : cachedSnapshot
        ? 'cached'
        : 'live';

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
    const authoritative = remote ?? httpWorkspaceFallback;
    if (!authoritative) return;
    const { skippedCount: _skip, ...clean } = authoritative;
    writeCachedSnapshot(authUserId, clean);
  }, [remote, httpWorkspaceFallback, authUserId]);

  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') edits.flush();
    };
    const onOnline = () => edits.retryFailed();
    window.addEventListener('pagehide', edits.flush);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('pagehide', edits.flush);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisChange);
      edits.flush();
    };
  }, [edits]);

  const addSpace = useCallback(
    (name: string, accent: AccentColor, motif: SpaceMotif): Space => {
      const space: Space = { id: makeId('space'), name, accent, motif, createdAt: Date.now() };
      if (sessionToken) {
        const create = upsertSpaceMut.withOptimisticUpdate(putPending(sessionToken, 'spaces', space));
        runSafe(create({ ...space, sessionToken }));
      }
      return space;
    },
    [sessionToken, upsertSpaceMut, runSafe]
  );

  const updateSpace = useCallback(
    (space: Space) => {
      if (!sessionToken) return;
      const save = upsertSpaceMut.withOptimisticUpdate(putPending(sessionToken, 'spaces', space));
      runSafe(save({ ...space, sessionToken }));
    },
    [sessionToken, upsertSpaceMut, runSafe]
  );

  const deleteSpace = useCallback(
    (id: string) => {
      edits.cancelSpace(id);
      if (sessionToken) return runSafe(deleteSpaceMut({ sessionToken, id }));
    },
    [edits, sessionToken, deleteSpaceMut, runSafe]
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
          const createTarget = upsertThoughtMut.withOptimisticUpdate(putPending(sessionToken, 'thoughts', target));
          runSafe(createTarget({ ...sanitizeThoughtForServer(target), sessionToken }));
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
          const createConn = createConnectionMut.withOptimisticUpdate(putPending(sessionToken, 'connections', link));
          runSafe(createConn({ sessionToken, ...link }));
        }
      }
    },
    [sessionToken, state.thoughts, state.connections, upsertThoughtMut, createConnectionMut, runSafe]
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
        const create = upsertThoughtMut.withOptimisticUpdate(putPending(sessionToken, 'thoughts', thought));
        runSafe(create({ ...sanitizeThoughtForServer(thought), sessionToken }));
        linkMentionedTitles(thought.id, spaceId, body);
      }
      return thought;
    },
    [sessionToken, upsertThoughtMut, runSafe, linkMentionedTitles]
  );

  const updateThought = useCallback(
    (thought: Thought) => {
      const updated = { ...thought, updatedAt: Date.now() };
      if (sessionToken) {
        edits.queue('thoughts', updated, () =>
          upsertThoughtMut({ ...sanitizeThoughtForServer(updated), sessionToken }).catch((err) => {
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
              upsertCanvasItemMut({ ...nextCard, sessionToken }).catch(() => {})
            );
          }
        }
      }
    },
    [edits, sessionToken, upsertThoughtMut, upsertCanvasItemMut, state.canvasItems, reportError]
  );

  const deleteThought = useCallback(
    (id: string) => {
      edits.cancel('thoughts', id);
      if (sessionToken) return runSafe(deleteThoughtMut({ sessionToken, id }));
    },
    [edits, sessionToken, deleteThoughtMut, runSafe]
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
      const save = upsertThoughtMut.withOptimisticUpdate(putPending(sessionToken, 'thoughts', updated));
      runSafe(save({ ...sanitizeThoughtForServer(updated), sessionToken }));
      linkMentionedTitles(thoughtId, existing.spaceId, clean);
    },
    [sessionToken, state.thoughts, upsertThoughtMut, runSafe, linkMentionedTitles]
  );

  const fetchLinkPreview = useCallback(
    async (url: string): Promise<LinkPreviewMetadata> => {
      const parsed = parseSocialEmbed(url);
      try {
        const res = (await fetchLinkTitleAct({ url })) as Partial<LinkPreviewMetadata> | null;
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
        const create = upsertNoteMut.withOptimisticUpdate(putPending(sessionToken, 'notes', note));
        runSafe(create({ ...note, sessionToken }));
      }
      return note;
    },
    [sessionToken, upsertNoteMut, runSafe]
  );

  const updateNote = useCallback(
    (note: Note) => {
      const updated = { ...note, updatedAt: Date.now() };
      if (sessionToken) edits.queue('notes', updated, () =>
        upsertNoteMut({ ...updated, sessionToken }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, upsertNoteMut, reportError]
  );

  const deleteNote = useCallback(
    (id: string) => {
      edits.cancel('notes', id);
      if (sessionToken) return runSafe(deleteNoteMut({ sessionToken, id }));
    },
    [edits, sessionToken, deleteNoteMut, runSafe]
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
        const create = upsertTodoMut.withOptimisticUpdate(putPending(sessionToken, 'todos', todo));
        runSafe(create({ ...todo, sessionToken }));
      }
      return todo;
    },
    [sessionToken, upsertTodoMut, runSafe]
  );

  const updateTodo = useCallback(
    (todo: TodoItem) => {
      if (sessionToken) edits.queue('todos', todo, () =>
        upsertTodoMut({ ...todo, sessionToken }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, upsertTodoMut, reportError]
  );

  const deleteTodo = useCallback(
    (id: string) => {
      edits.cancel('todos', id);
      if (sessionToken) return runSafe(deleteTodoMut({ sessionToken, id }));
    },
    [edits, sessionToken, deleteTodoMut, runSafe]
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
        const create = upsertCanvasItemMut.withOptimisticUpdate(putPending(sessionToken, 'canvasItems', item));
        runSafe(create({ ...item, sessionToken }));
      }
      return item;
    },
    [sessionToken, state.canvasItems, upsertCanvasItemMut, runSafe]
  );

  const updateCanvasItem = useCallback(
    (item: CanvasItem) => {
      const updated = { ...item, updatedAt: Date.now() };
      if (sessionToken) edits.queue('canvasItems', updated, () =>
        upsertCanvasItemMut({ ...updated, sessionToken }).catch((err) => {
          reportError(err);
          throw err;
        })
      );
    },
    [edits, sessionToken, upsertCanvasItemMut, reportError]
  );

  const deleteCanvasItem = useCallback(
    (id: string) => {
      edits.cancel('canvasItems', id);
      if (sessionToken) return runSafe(deleteCanvasItemMut({ sessionToken, id }));
    },
    [edits, sessionToken, deleteCanvasItemMut, runSafe]
  );

  const addDrawing = useCallback(
    (stroke: Omit<DrawingStroke, 'id' | 'createdAt'>): DrawingStroke => {
      const created: DrawingStroke = {
        ...stroke,
        id: makeId('drw'),
        createdAt: Date.now(),
      };
      if (sessionToken) {
        runSafe(
          addDrawingMut.withOptimisticUpdate(putPending(sessionToken, 'drawings', created))({
            sessionToken,
            id: created.id,
            spaceId: created.spaceId,
            tool: created.tool,
            color: created.color,
            size: created.size,
            pointsJson: JSON.stringify(created.points),
            createdAt: created.createdAt,
          })
        );
      }
      return created;
    },
    [sessionToken, addDrawingMut, runSafe]
  );

  const deleteDrawing = useCallback(
    (id: string) => {
      if (sessionToken) return runSafe(deleteDrawingMut({ sessionToken, id }));
    },
    [sessionToken, deleteDrawingMut, runSafe]
  );

  const clearSpaceDrawings = useCallback(
    (spaceId: string) => {
      if (sessionToken) return runSafe(clearSpaceDrawingsMut({ sessionToken, spaceId }));
    },
    [sessionToken, clearSpaceDrawingsMut, runSafe]
  );

  const addCommonplace = useCallback(
    (entry: Omit<CommonplaceEntry, 'id' | 'createdAt'>): CommonplaceEntry => {
      const created: CommonplaceEntry = {
        ...entry,
        id: makeId('cp'),
        createdAt: Date.now(),
      };
      if (sessionToken) {
        const create = upsertCommonplaceMut.withOptimisticUpdate(putPending(sessionToken, 'commonplace', created));
        runSafe(create({ sessionToken, ...created }));
      }
      return created;
    },
    [sessionToken, upsertCommonplaceMut, runSafe]
  );

  const updateCommonplace = useCallback(
    (entry: CommonplaceEntry) => {
      if (!sessionToken) return;
      const save = upsertCommonplaceMut.withOptimisticUpdate(putPending(sessionToken, 'commonplace', entry));
      runSafe(save({ sessionToken, ...entry }));
    },
    [sessionToken, upsertCommonplaceMut, runSafe]
  );

  const deleteCommonplace = useCallback(
    (id: string) => {
      if (sessionToken) return runSafe(deleteCommonplaceMut({ sessionToken, id }));
    },
    [sessionToken, deleteCommonplaceMut, runSafe]
  );

  const uploadMoodboardImage = useCallback(
    async (file: File) => {
      const compressed = await compressImageToWebP(file);
      const plan = authStatus?.user?.plan;
      const usage = authStatus?.user?.usage;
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
      const postUrl = (await generateUploadUrlMut({ sessionToken })) as string;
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
    [sessionToken, generateUploadUrlMut, authStatus?.user?.plan, authStatus?.user?.usage]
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
      const create = createConnectionMut.withOptimisticUpdate(putPending(sessionToken, 'connections', link));
      runSafe(create({ sessionToken, ...link }));
    },
    [sessionToken, state.connections, createConnectionMut, runSafe]
  );

  const deleteConnection = useCallback(
    (id: string) => {
      if (sessionToken) return runSafe(deleteConnectionMut({ sessionToken, id }));
    },
    [sessionToken, deleteConnectionMut, runSafe]
  );

  const exportBackup = useCallback(() => {
    downloadWorkspaceJson(state);
  }, [state]);

  const importBackup = useCallback(
    async (file: File) => {
      if (!sessionToken) return;
      if (file.size > 20 * 1024 * 1024) {
        throw new Error('That backup is too large to restore (20 MB at most).');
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
      for (const s of backup.spaces) await save(() => upsertSpaceMut({ sessionToken, ...s }));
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
        await save(() => upsertThoughtMut({
          sessionToken,
          ...sanitizeThoughtForServer({ ...th, attachments: cleanAtts }),
        }));
      }
      for (const n of backup.notes) await save(() => upsertNoteMut({ sessionToken, ...n }));
      for (const t of backup.todos) await save(() => upsertTodoMut({ sessionToken, ...t }));
      for (const card of backup.canvasItems) {
        // Uploaded photos belong to one account. Keep the file only when this
        // account still has the same card, and never store base64 image data.
        const { storageId, imageUrl, ...rest } = card;
        const mine = storageId && state.canvasItems.some((c) => c.id === card.id && c.storageId === storageId);
        await save(() => upsertCanvasItemMut({
          sessionToken,
          ...rest,
          ...(mine ? { storageId } : { imageUrl: imageUrl?.startsWith('data:') ? undefined : imageUrl }),
        }));
      }
      for (const cp of backup.commonplace) await save(() => upsertCommonplaceMut({ sessionToken, ...cp }));
      for (const { points, ...d } of backup.drawings) {
        await save(() => addDrawingMut({ sessionToken, ...d, pointsJson: JSON.stringify(points) }));
      }
      for (const c of [...backup.connections, ...restoredThoughts.newConnections]) {
        await save(() => createConnectionMut({ sessionToken, ...c }));
      }
    },
    [
      sessionToken,
      state.canvasItems,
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

  const auth = useMemo<AuthState>(
    () => ({
      // Nobody is signed in without a token, so don't show a loading screen first.
      checking: Boolean(sessionToken) && effectiveAuthStatus === undefined,
      authenticated: isAuthenticated,
      sessionToken,
      user: effectiveAuthStatus?.user ?? null,
      registerWithEmail,
      loginWithEmail,
      loginWithGoogle,
      logout,
      completeOnboarding,
      updateProfile,
    }),
    [sessionToken, effectiveAuthStatus, isAuthenticated, registerWithEmail, loginWithEmail, loginWithGoogle, logout, completeOnboarding, updateProfile]
  );

  const unsavedCount = useMemo(() => {
    void editVersion;
    return edits.failedCount;
  }, [edits, editVersion]);
  const retryUnsaved = useCallback(() => edits.retryFailed(), [edits]);
  const skippedCount = remote?.skippedCount ?? httpWorkspaceFallback?.skippedCount ?? 0;

  const base = useMemo<WorkspaceBase>(
    () => ({
      state,
      isLoading: isAuthenticated && remote === undefined && !httpWorkspaceFallback && !cachedSnapshot,
      syncMode: 'convex',
      connectionHealth,
      refreshWorkspace,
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
    }),
    [
      state,
      isAuthenticated,
      remote,
      httpWorkspaceFallback,
      cachedSnapshot,
      connectionHealth,
      refreshWorkspace,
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
    ]
  );

  const value = useUndoableDeletes(base);
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceActions {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside a WorkspaceProvider');
  return ctx;
}
