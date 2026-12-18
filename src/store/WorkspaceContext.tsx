import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { WorkspaceEdits } from './WorkspaceEdits';
import { PendingDeletes } from './PendingDeletes';
import type { OptimisticLocalStore } from 'convex/browser';
import { useAction, useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { createStarterWorkspace } from '../data/starterWorkspace';
import { compressImageToWebP } from '../utils/imageCompress';
import { friendlyError } from '../utils/friendlyError';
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
  TodoItem,
  TodoPriority,
  WorkspaceState,
} from '../types/workspace';

const LOCAL_DB_NAME = 'beruang_workspace_v3';
const LOCAL_STORE_NAME = 'snapshot';
const LOCAL_KEY = 'state';
const SESSION_STORAGE_KEY = 'beruang_session_token_v1';
const CACHED_SNAPSHOT_KEY = 'beruang_cached_snapshot_v1';

export function readCachedSnapshot(): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(CACHED_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceState;
    if (parsed && Array.isArray(parsed.spaces)) return parsed;
  } catch {
    // Ignore corrupt or unavailable cache.
  }
  return null;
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

// Workspace function references
const qGetWorkspace = makeFunctionReference<'query'>('workspace:getWorkspace');
const mSeedIfEmpty = makeFunctionReference<'mutation'>('workspace:seedIfEmpty');
const mUpsertSpace = makeFunctionReference<'mutation'>('workspace:upsertSpace');
const mDeleteSpace = makeFunctionReference<'mutation'>('workspace:deleteSpace');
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
  sessionToken: string, collection: K, item: WorkspaceState[K][number]
) {
  return (store: OptimisticLocalStore) => {
    const args = { sessionToken };
    const state = store.getQuery(qGetWorkspace, args) as WorkspaceState | null | undefined;
    if (!state) return;
    const items = state[collection];
    const newestFirst = collection === 'todos' || collection === 'notes' || collection === 'commonplace';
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
}

/** Puts the deleted item back. */
export type Undo = () => void;

export interface WorkspaceActions {
  state: WorkspaceState;
  isLoading: boolean;
  syncMode: 'convex' | 'local';
  lastError: string | null;
  clearError: () => void;
  unsavedCount: number;
  retryUnsaved: () => void;
  skippedCount: number;
  auth: AuthState;
  addSpace: (name: string, accent: AccentColor, motif: SpaceMotif) => Space;
  updateSpace: (space: Space) => void;
  deleteSpace: (id: string) => Undo;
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
  const [state, setState] = useState<WorkspaceState>(() =>
    initialState ? initialState() : createStarterWorkspace()
  );
  const [isLoading, setIsLoading] = useState(persist);
  const loadedRef = useRef(!persist);

  useEffect(() => {
    if (!persist) return;
    let active = true;
    readLocalState().then((saved) => {
      if (!active) return;
      if (saved && Array.isArray(saved.spaces) && saved.spaces.length > 0) {
        setState({
          ...saved,
          drawings: saved.drawings ?? [],
          commonplace: saved.commonplace ?? [],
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
      notes: prev.notes.filter((n) => n.spaceId !== id),
      todos: prev.todos.filter((t) => t.spaceId !== id),
      canvasItems: prev.canvasItems.filter((c) => c.spaceId !== id),
      drawings: prev.drawings.filter((d) => d.spaceId !== id),
      commonplace: prev.commonplace.filter((cp) => cp.spaceId !== id),
      connections: prev.connections.filter((c) => c.spaceId !== id),
    }));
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
      lastError: null,
      clearError: () => {},
      unsavedCount: 0,
      retryUnsaved: () => {},
      skippedCount: 0,
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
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

  const authStatus = useQuery(qGetAuthStatus, {
    sessionToken: sessionToken || undefined,
  }) as { authenticated: boolean; user: AuthUser | null } | undefined;

  const isAuthenticated = Boolean(authStatus?.authenticated);

  const remote = useQuery(
    qGetWorkspace,
    isAuthenticated && sessionToken ? { sessionToken } : 'skip'
  ) as (WorkspaceState & { skippedCount?: number }) | null | undefined;

  const registerWithEmailMut = useMutation(mRegisterWithEmail);
  const loginWithEmailMut = useMutation(mLoginWithEmail);
  const loginWithGoogleAct = useAction(aLoginWithGoogle);
  const logoutMut = useMutation(mLogout);

  const seedIfEmpty = useMutation(mSeedIfEmpty);
  const upsertSpaceMut = useMutation(mUpsertSpace);
  const deleteSpaceMut = useMutation(mDeleteSpace);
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
    setSessionToken(token);
    try {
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
    if (sessionToken) {
      try {
        edits.flush();
        await logoutMut({ sessionToken });
      } catch {
        // ignore
      }
    }
    try {
      localStorage.removeItem(CACHED_SNAPSHOT_KEY);
    } catch {
      // ignore
    }
    saveToken('');
  }, [edits, logoutMut, sessionToken, saveToken]);

  useEffect(() => {
    if (
      isAuthenticated &&
      sessionToken &&
      remote &&
      remote.spaces.length === 0 &&
      !seededRef.current
    ) {
      seededRef.current = true;
      runSafe(seedIfEmpty({ sessionToken }));
    }
  }, [isAuthenticated, sessionToken, remote, seedIfEmpty, runSafe]);

  const state: WorkspaceState = useMemo(
    () =>
      remote
        ? {
            ...remote,
            notes: edits.overlay('notes', remote.notes),
            canvasItems: edits.overlay('canvasItems', remote.canvasItems),
            todos: edits.overlay('todos', remote.todos),
            drawings: remote.drawings ?? [],
            commonplace: remote.commonplace ?? [],
          }
        : {
            spaces: [],
            notes: [],
            todos: [],
            canvasItems: [],
            drawings: [],
            commonplace: [],
            connections: [],
          },
    [remote, edits, editVersion]
  );

  // Keep a lightweight cached copy on this device so "Download my data" works even offline or stuck.
  useEffect(() => {
    if (!remote) return;
    try {
      const { skippedCount: _skip, ...clean } = remote;
      localStorage.setItem(CACHED_SNAPSHOT_KEY, JSON.stringify(clean));
    } catch {
      // Ignore quota errors on very large workspaces.
    }
  }, [remote]);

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
      for (const c of backup.connections) await save(() => createConnectionMut({ sessionToken, ...c }));
    },
    [
      sessionToken,
      state.canvasItems,
      upsertSpaceMut,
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
      checking: Boolean(sessionToken) && authStatus === undefined,
      authenticated: isAuthenticated,
      sessionToken,
      user: authStatus?.user ?? null,
      registerWithEmail,
      loginWithEmail,
      loginWithGoogle,
      logout,
    }),
    [sessionToken, authStatus, isAuthenticated, registerWithEmail, loginWithEmail, loginWithGoogle, logout]
  );

  const unsavedCount = useMemo(() => {
    void editVersion;
    return edits.failedCount;
  }, [edits, editVersion]);
  const retryUnsaved = useCallback(() => edits.retryFailed(), [edits]);
  const skippedCount = remote?.skippedCount ?? 0;

  const base = useMemo<WorkspaceBase>(
    () => ({
      state,
      isLoading: isAuthenticated && remote === undefined,
      syncMode: 'convex',
      lastError,
      clearError,
      unsavedCount,
      retryUnsaved,
      skippedCount,
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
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
      lastError,
      clearError,
      unsavedCount,
      retryUnsaved,
      skippedCount,
      auth,
      addSpace,
      updateSpace,
      deleteSpace,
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
