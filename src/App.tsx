import { NoticeHost } from './components/NoticeHost';
import { watchMedia } from './utils/media';
import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  CheckSquare,
  CircleHelp,
  Cloud,
  Download,
  HardDrive,
  Home as HomeIcon,
  ImagePlus,
  Link2,
  LogOut,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  Settings as SettingsIcon,
  Shield,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { AdminView } from './components/AdminView';
import { ADMIN_PERMISSIONS } from '../convex/adminPermissions';
import { StudioStatusPage } from './components/StudioStatusPage';
import { StudioGuide, views } from './components/StudioGuide';
import { FindDialog } from './components/FindDialog';
import type { SaveKind } from './components/FindDialog';
import { ConfirmDialog } from './components/ConfirmDialog';
import { RestoreSummaryDialog } from './components/RestoreSummaryDialog';
import { SpaceForm } from './components/SpaceForm';
import { TaskCaptureDialog } from './components/TaskCaptureDialog';
import { taskWhen, type NewTask } from './components/TaskText';
import { Menu } from './components/Popover';
import { SyncNote } from './components/SyncNote';
import { QuickPhotos } from './components/QuickPhotos';
import { ViewIcon } from './components/ViewIcon';
import { BrandMark } from './components/BrandMark';
import { SpaceMotifIcon } from './components/SpaceMotifIcon';
import { CanvasView } from './components/CanvasView';
import { MoodboardView } from './components/MoodboardView';
import { ThoughtsView } from './components/ThoughtsView';
import { TodosView } from './components/TodosView';
import { HomeView } from './components/HomeView';
import { FirstOpenFlow } from './components/FirstOpenFlow';
import { SettingsView } from './components/SettingsView';
import { InviteJoinBanner, ShareSpaceDialog } from './components/ShareSpaceDialog';
import { UpgradeDialog } from './components/UpgradeDialog';
import { BearChatLauncher } from './components/BearChatLauncher';
import { MorningMailZone } from './components/MorningMailCard';
import { AskClaude } from './components/AskClaude';
import { ClaudeNews, type OpenItem } from './components/ClaudeChanges';
import { SpaceBrief } from './components/ClaudeContext';
import { ReminderHost } from './components/ReminderHost';
import { ShareCaptureScreen } from './components/ShareCaptureScreen';
import { ConnectPage } from './components/ConnectPage';
import { LandingPage } from './components/LandingPage';
import { VaultLockScreen } from './components/VaultLockScreen';
import { pluralKey, useLanguage, useT } from './i18n/translations';
import {
  clearOfflineThoughts,
  clearPendingShare,
  extractSharedPayload,
  readOfflineThoughts,
  readPendingShare,
  savePendingShare,
  type SharedPayload,
} from './utils/shareTarget';
import { downloadWorkspaceJson, readCachedSnapshot, useWorkspace } from './store/WorkspaceContext';
import type { BackupSummary, EntityKind, Space, ShowToast, ViewMode } from './types/workspace';
import { freeSpot } from './utils/canvasGeometry';
import { spacePrompt } from './utils/claudePrompt';
import { friendlyError } from './utils/friendlyError';
import { encodeDesignTarget, parseDesignTarget } from './design/model/workspaceLinks';
import {
  formatBytes,
  formatCountCap,
  formatStorageCap,
  isAtOrOverLimit,
  isPlanLimitMessage,
} from './utils/planLimits';
import { takeEmailLink } from './utils/emailLinks';
import { readUrl } from './utils/safeUrl';
import {
  extractDesignShareToken,
  extractInviteToken,
  resolveHostSurface,
  resolvePathname,
  shouldSyncWorkspaceUrl,
  SURFACE_ORIGINS,
  surfaceUrl,
  type AppSurface,
} from './utils/routes';
import {
  canAttemptChunkReload,
  consumePageDesignAutoRetry,
  decideDesignLoadRetry,
  getPageDesignAutoRetries,
  importWithRetry,
  isChunkLoadError,
  markChunkReloadAttempt,
} from './utils/lazyRetry';
import { countSpaceItems, spaceCards, spaceTasks, spaceThoughts } from './utils/spaceItems';
import { askToRemind } from './utils/reminders';
import { smoothly } from './utils/smoothly';
import { useKeyboardRoom } from './utils/media';
import type { TaskGuess } from './utils/taskText';
import type { Spotlight } from './utils/useSpotlight';
import { useStoredFlag } from './utils/useStoredFlag';

// The editor is large, so it only loads when someone opens the Design tab.
const loadDesignTab = () => lazy(() => importWithRetry(() => import('./design/DesignTab')));
const PublicDesignSharePage = lazy(() => importWithRetry(() => import('./design/PublicDesignSharePage')));

/** Bounded Suspense fallback for the lazy Design tab chunk so a stalled chunk silently reloads once or shows Retry. */
const DesignTabFallback: React.FC<{ onRetry: () => void; message: string; retryLabel: string }> = ({
  onRetry,
  message,
  retryLabel,
}) => {
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const action = decideDesignLoadRetry({
        kind: 'chunk',
        autoRetriesUsed: getPageDesignAutoRetries(),
        canReload: canAttemptChunkReload(),
        isChunkError: true,
      });
      if (action === 'reload') {
        markChunkReloadAttempt();
        consumePageDesignAutoRetry();
        console.warn('[beRuang Design] lazy DesignTab chunk stalled >7s; reloading once to fetch fresh build.');
        window.location.reload();
        return;
      }
      console.warn('[beRuang Design] lazy DesignTab chunk timed out; showing retry UI.');
      setTimedOut(true);
    }, 7_000);
    return () => window.clearTimeout(timer);
  }, []);
  if (timedOut) {
    return (
      <div className="designs">
        <div className="designs__empty" role="alert">
          <p>{message}</p>
          <button type="button" className="btn btn--secondary" onClick={onRetry}>
            {retryLabel}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="loading-skeleton" aria-busy="true">
      <div className="skeleton-card" />
      <div className="skeleton-card" />
    </div>
  );
};

class DesignTabErrorBoundary extends React.Component<
  { children: React.ReactNode; onAutoRetry: () => void; onRetry: () => void; message: string; retryLabel: string },
  { hasError: boolean; recovering: boolean }
> {
  state = { hasError: false, recovering: false };
  static getDerivedStateFromError(error: Error) {
    const action = decideDesignLoadRetry({
      kind: 'chunk',
      autoRetriesUsed: getPageDesignAutoRetries(),
      canReload: canAttemptChunkReload(),
      isChunkError: isChunkLoadError(error),
    });
    return { hasError: true, recovering: action !== 'error' };
  }
  componentDidCatch(error: Error) {
    const chunkErr = isChunkLoadError(error);
    const action = decideDesignLoadRetry({
      kind: 'chunk',
      autoRetriesUsed: getPageDesignAutoRetries(),
      canReload: canAttemptChunkReload(),
      isChunkError: chunkErr,
    });
    console.warn('[beRuang Design] DesignTab chunk/mount failed:', error.message, '-> action:', action);
    if (action === 'reload') {
      markChunkReloadAttempt();
      consumePageDesignAutoRetry();
      this.setState({ recovering: true });
      window.location.reload();
    } else if (action === 'retry') {
      consumePageDesignAutoRetry();
      this.setState({ hasError: false, recovering: false });
      this.props.onAutoRetry();
    } else {
      this.setState({ recovering: false });
    }
  }
  render() {
    if (this.state.recovering) {
      return (
        <div className="loading-skeleton" aria-busy="true">
          <div className="skeleton-card" />
          <div className="skeleton-card" />
        </div>
      );
    }
    if (this.state.hasError) {
      return (
        <div className="designs">
          <div className="designs__empty" role="alert">
            <p>{this.props.message}</p>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onRetry();
              }}
            >
              {this.props.retryLabel}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Read once, before anything can change the address.
const openedEmailLink = takeEmailLink();

/** `/?new=thought` and `/?new=task`: the shortcuts of the app icon on a phone. */
const newOnOpen = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('new');

/** `/?task=<id>`: the link Claude gives after saving a note. */
const taskOnOpen = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('task');

const VALID_VIEWS: ViewMode[] = views.map((t) => t.id);

const PLACE_KEY = 'beruang:last-place';

interface Place { spaceId: string | null; view: ViewMode; noteId: string | null; designId: string | null; nodeId: string | null; home: boolean }

/** Where to open: Home opens first unless the address bar points directly into a space/view. */
function readPlace(surface: AppSurface): Place {
  const urlParams = new URLSearchParams(window.location.search);
  const hasExplicitSpaceOrView = urlParams.has('space') || urlParams.has('view') || urlParams.has('design');
  let params = urlParams;
  if (!hasExplicitSpaceOrView) {
    try { params = new URLSearchParams(localStorage.getItem(PLACE_KEY) ?? ''); }
    catch { /* Private browsing can disable storage. */ }
  }
  const rawView = params.get('view') as ViewMode | null;
  const normalizedView: ViewMode | null =
    rawView === 'notes' || rawView === 'commonplace'
      ? 'thoughts'
      : rawView === 'connections'
        ? 'canvas'
        : rawView;
  if (surface === 'design') {
    return {
      spaceId: params.get('space'),
      view: 'design',
      noteId: null,
      designId: params.get('design'),
      nodeId: params.get('node'),
      home: false,
    };
  }
  const resolvedView = normalizedView && VALID_VIEWS.includes(normalizedView) ? normalizedView : 'canvas';
  return {
    spaceId: params.get('space'),
    view: surface === 'app' && resolvedView === 'design' ? 'canvas' : resolvedView,
    noteId: params.get('note'),
    designId: params.get('design'),
    nodeId: params.get('node'),
    home: !hasExplicitSpaceOrView && urlParams.get('home') !== '0',
  };
}

export const App: React.FC = () => {
  const tr = useT();
  const [lang] = useLanguage();
  const {
    state,
    isLoading,
    syncMode,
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
    flushPendingDeletes,
    addThought,
    updateThought,
    addTodo,
    addCanvasItem,
    uploadMoodboardImage,
    importBackup,
  } = useWorkspace();

  const surface = useMemo<AppSurface>(() => resolveHostSurface(window.location.hostname), []);
  const initial = useMemo(() => readPlace(surface), [surface]);
  const [homeOpen, setHomeOpen] = useState<boolean>(initial.home);
  const [activeSpaceId, setActiveSpaceId] = useState<string>(initial.spaceId ?? '');
  const [viewMode, setViewMode] = useState<ViewMode>(initial.view);
  const [canvasTarget, setCanvasTarget] = useState<string | null>(null);
  const [jump, setJump] = useState(0);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [localOnboardingDone, setLocalOnboardingDone] = useStoredFlag('beruang:onboarding-done');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(initial.noteId);
  const [openDesign, setOpenDesign] = useState<{ id: string; node: string | null } | null>(
    initial.designId ? { id: initial.designId, node: initial.nodeId } : null
  );
  const [emailLink, setEmailLink] = useState(openedEmailLink);
  const [designTabAttempt, setDesignTabAttempt] = useState(0);
  const DesignTabComponent = useMemo(() => loadDesignTab(), [designTabAttempt]);
  const [bearPromptThoughtId, setBearPromptThoughtId] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState<boolean>(() => {
    if (resolvePathname(window.location.pathname) === 'share') {
      const p = new URLSearchParams(window.location.search);
      const extracted = extractSharedPayload({
        title: p.get('title'),
        text: p.get('text'),
        url: p.get('url'),
      });
      if (extracted) savePendingShare(extracted);
      return true;
    }
    return Boolean(readPendingShare()) || newOnOpen === 'thought';
  });
  const [captureLink, setCaptureLink] = useState(false);
  const [boardLink, setBoardLink] = useState(false);
  const [taskOpen, setTaskOpen] = useState(newOnOpen === 'task');
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  useKeyboardRoom();
  const [sharedPayload, setSharedPayload] = useState<SharedPayload | null>(() => {
    if (resolvePathname(window.location.pathname) === 'share') {
      const p = new URLSearchParams(window.location.search);
      const extracted = extractSharedPayload({
        title: p.get('title'),
        text: p.get('text'),
        url: p.get('url'),
      });
      if (extracted) return extracted;
    }
    return readPendingShare();
  });
  const [isShareRoute, setIsShareRoute] = useState<boolean>(
    () => resolvePathname(window.location.pathname) === 'share'
  );
  const [findOpen, setFindOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const skippedNotifiedRef = useRef(0);

  // Never trap someone on an endless loading screen (10s timeout or offline).
  const isWaitingForLoad = auth.checking || (auth.authenticated && isLoading);
  useEffect(() => {
    if (!isWaitingForLoad) {
      setLoadTimedOut(false);
      return;
    }
    if (isOffline) {
      setLoadTimedOut(true);
      return;
    }
    const timer = window.setTimeout(() => setLoadTimedOut(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [isWaitingForLoad, isOffline]);

  useEffect(() => {
    if (skippedCount > 0 && skippedCount !== skippedNotifiedRef.current) {
      skippedNotifiedRef.current = skippedCount;
      showToast(
        tr(pluralKey('toast.skipped', skippedCount), { count: skippedCount })
      );
    }
  }, [skippedCount]);
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [deletingSpace, setDeletingSpace] = useState<Space | null>(null);
  const [authModalTab, setAuthModalTab] = useState<'signin' | 'signup' | null>(() => {
    const p = new URLSearchParams(window.location.search).get('auth');
    return p === 'signin' || p === 'signup' ? p : null;
  });
  const [restoring, setRestoring] = useState(false);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPreview, setBackupPreview] = useState<{ spaces: number; items: number; designs: number; skipped: number } | null>(null);
  const [restoreSummary, setRestoreSummary] = useState<BackupSummary | null>(null);
  // Emails link to the settings with #settings.
  const [settingsOpen, setSettingsOpen] = useState(() => window.location.hash === '#settings');
  const [settingsToClaude, setSettingsToClaude] = useState(false);
  const [upgradeFor, setUpgradeFor] = useState<'spaces' | 'anything' | null>(null);
  const [sharingSpace, setSharingSpace] = useState<Space | null>(null);
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(() =>
    extractInviteToken(window.location.pathname)
  );
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const route = resolvePathname(pathname);
  const [adminOpen, setAdminOpen] = useState<boolean>(() => {
    if (surface === 'admin') return true;
    const p = new URLSearchParams(window.location.search);
    return resolvePathname(window.location.pathname) === 'admin' || p.get('admin') === '1';
  });
  const isAdmin = syncMode === 'convex' && auth.user?.role === 'admin';
  const adminPermissions = isAdmin ? ADMIN_PERMISSIONS : syncMode === 'convex' ? auth.user?.adminPermissions ?? [] : [];
  /** Full admins, and people whose role opens a part of the console. */
  const canOpenAdmin = adminPermissions.length > 0;

  useEffect(() => {
    if (surface === 'design') document.title = 'beRuang Design — Vector & UI Studio';
    else if (surface === 'admin') document.title = 'beRuang Admin — Control Center';
  }, [surface]);

  useEffect(() => {
    if (surface === 'landing') {
      if (route === 'invite' || route === 'share' || route === 'connect') {
        window.location.replace(`${SURFACE_ORIGINS.app}${window.location.pathname}${window.location.search}`);
      } else if (route === 'admin') {
        window.location.replace(SURFACE_ORIGINS.admin);
      }
    } else if ((surface === 'app' || surface === 'design') && route === 'admin') {
      window.location.replace(SURFACE_ORIGINS.admin);
    }
  }, [surface, route]);

  const [toast, setToast] = useState<{ message: string; action?: () => void; label: string; onDismiss?: () => void } | null>(null);
  const toastRef = useRef<{ message: string; action?: () => void; label: string; onDismiss?: () => void } | null>(null);
  toastRef.current = toast;
  const toastTimerRef = useRef<number | null>(null);

  const menuRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const foldRef = useRef<HTMLButtonElement>(null);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 960px)').matches);
  const drawerOpen = compact && sidebarOpen;
  // On wide screens the sidebar can shrink to a strip of icons.
  const [collapsed, setCollapsed] = useStoredFlag('beruang:sidebar-collapsed');
  const rail = collapsed && !compact;
  const foldLabel = rail ? tr('aria.showSidebar') : tr('aria.hideSidebar');
  const macShortcuts = /Mac|iP/.test(navigator.platform);
  const toggleSidebar = () => {
    if (document.activeElement?.closest('.space-edit-btn, .new-space-card')) {
      foldRef.current?.focus({ preventScroll: true });
    }
    setCreatingSpace(false);
    setEditingSpaceId(null);
    setCollapsed(!collapsed);
  };
  const toggleSidebarRef = useRef(toggleSidebar);
  toggleSidebarRef.current = toggleSidebar;

  useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)');
    const onChange = () => {
      setCompact(media.matches);
      setSidebarOpen(false);
    };
    return watchMedia(media, onChange);
  }, []);

  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (drawerOpen) closeRef.current?.focus();
    else if (wasOpen.current) {
      menuRef.current?.focus();
      setEditingSpaceId(null);
    }
    wasOpen.current = drawerOpen;
  }, [drawerOpen]);

  const activeSpace = useMemo(() => {
    return state.spaces.find((s) => s.id === activeSpaceId) ?? state.spaces[0] ?? null;
  }, [state.spaces, activeSpaceId]);

  useEffect(() => {
    if (!isLoading && activeSpace && activeSpace.id !== activeSpaceId) {
      setActiveSpaceId(activeSpace.id);
    }
  }, [activeSpace, activeSpaceId, isLoading]);

  const taskShown = useRef(!taskOnOpen || surface === 'design');
  useEffect(() => {
    if (taskShown.current || isLoading || !auth.authenticated || !state.spaces.length) return;
    taskShown.current = true;
    const wanted = state.todos.find((t) => t.id === taskOnOpen);
    if (!wanted) return;
    setHomeOpen(false);
    setActiveSpaceId(wanted.spaceId);
    setSpotlight({ id: wanted.id, at: Date.now(), open: true });
    setViewMode('todos');
  }, [isLoading, auth.authenticated, state.spaces, state.todos]);

  // Each place gets its own history entry, so Back returns to the previous
  // view or note instead of leaving the app.
  const placed = useRef(false);
  useEffect(() => {
    if (surface === 'landing' || surface === 'admin') return;
    if (!shouldSyncWorkspaceUrl(route) || isLoading || !auth.authenticated) return;
    if (adminOpen || route === 'admin') {
      if (!canOpenAdmin) return;
      const params = new URLSearchParams(window.location.search);
      if (params.get('admin') !== '1' || window.location.pathname === '/admin') {
        params.set('admin', '1');
        const nextUrl = `/?${params.toString()}`;
        if (placed.current) window.history.pushState(null, '', nextUrl);
        else window.history.replaceState(null, '', nextUrl);
        if (pathname !== '/') setPathname('/');
      }
      placed.current = true;
      return;
    }
    if (homeOpen) {
      if (window.location.search || window.location.pathname !== '/') {
        if (placed.current) window.history.pushState(null, '', '/');
        else window.history.replaceState(null, '', '/');
        if (pathname !== '/') setPathname('/');
      }
      placed.current = true;
      return;
    }
    if (!activeSpace) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('admin');
    params.delete('task');
    const current = new URLSearchParams(window.location.search).toString();
    const known = state.spaces.some((s) => s.id === params.get('space'));
    params.set('space', activeSpace.id);
    params.set('view', viewMode);
    if (viewMode === 'thoughts' && selectedNoteId) params.set('note', selectedNoteId);
    else params.delete('note');
    if (viewMode === 'design' && openDesign) {
      params.set('design', openDesign.id);
      if (openDesign.node) params.set('node', openDesign.node);
      else params.delete('node');
    } else {
      params.delete('design');
      params.delete('node');
    }
    const next = params.toString();
    try { localStorage.setItem(PLACE_KEY, next); }
    catch { /* Private browsing can disable storage. */ }
    if (next !== current || window.location.pathname === '/admin') {
      const url = `/?${next}`;
      if (placed.current && known) window.history.pushState(null, '', url);
      else window.history.replaceState(null, '', url);
      if (pathname !== '/') setPathname('/');
    }
    placed.current = true;
  }, [activeSpace, state.spaces, viewMode, selectedNoteId, openDesign, auth.authenticated, isLoading, adminOpen, homeOpen, canOpenAdmin, route, pathname]);

  useEffect(() => {
    const onBack = () => {
      const nextPath = window.location.pathname;
      setPathname(nextPath);
      const params = new URLSearchParams(window.location.search);
      const wantsAdmin = resolvePathname(nextPath) === 'admin' || params.get('admin') === '1';
      setAdminOpen(wantsAdmin);
      const place = readPlace(surface);
      setHomeOpen(place.home && !wantsAdmin);
      if (place.spaceId) setActiveSpaceId(place.spaceId);
      setViewMode(place.view);
      setSelectedNoteId(place.noteId);
      setOpenDesign(place.designId ? { id: place.designId, node: place.nodeId } : null);
      setCanvasTarget(null);
      setSpotlight(null);
      setSidebarOpen(false);
      setFindOpen(false);
      setGuideOpen(false);
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);

  const dismissToast = () => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    const prev = toastRef.current;
    toastRef.current = null;
    setToast(null);
    prev?.onDismiss?.();
  };

  const openUpgrade = (need: 'spaces' | 'anything') => {
    setSidebarOpen(false);
    setUpgradeFor(need);
  };

  const showToast: ShowToast = (message, action, label = tr('common.undo'), onDismiss) => {
    // Running out of room always comes with a way to ask for more.
    if (!action && isPlanLimitMessage(message)) {
      action = () => openUpgrade('anything');
      label = tr('upgrade.action');
    }
    const prev = toastRef.current;
    const next = { message, action, label, onDismiss };
    toastRef.current = next;
    setToast(next);
    prev?.onDismiss?.();
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      const expiring = toastRef.current;
      toastRef.current = null;
      setToast(null);
      expiring?.onDismiss?.();
    }, action ? 6000 : Math.max(3200, message.length * 70));
  };

  /** What went wrong with that link, for someone who can't get in yet. */
  const [confirmNote, setConfirmNote] = useState<string | null>(null);
  // The link that confirms an email address. It waits until the person is signed in.
  useEffect(() => {
    if (emailLink?.kind !== 'verify' || (!auth.authenticated && !auth.pendingEmail)) return;
    const { token } = emailLink;
    const pending = Boolean(auth.pendingEmail);
    setEmailLink(null);
    setConfirmNote(null);
    void auth.verifyEmail(token).then(
      (status) => {
        if (pending && status !== 'verified') setConfirmNote(tr(status === 'expired' ? 'auth.confirmExpired' : 'account.verifyOther'));
        else showToast(tr(status === 'verified' ? 'account.verified' : status === 'expired' ? 'account.verifyExpired' : 'account.verifyOther'));
      },
      (err) => {
        const message = friendlyError(err, tr('auth.errGeneric'));
        if (pending) setConfirmNote(message);
        else showToast(message);
      }
    );
  }, [emailLink, auth.authenticated, auth.pendingEmail]);

  // Track browser online/offline state
  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      showToast(tr('toast.online'));
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  useEffect(() => {
    if (!migrationNotice) return;
    showToast(
      tr('thoughts.migrationNotice', {
        notes: migrationNotice.notesIn,
        quotes: migrationNotice.quotesIn,
        total: migrationNotice.thoughtsOut,
      })
    );
    clearMigrationNotice();
  }, [migrationNotice, clearMigrationNotice]);

  // Global screenshot paste (Windows+Shift+S -> Ctrl+V) when not on Canvas, Board, or editing a thought:
  // opens a new Thought with the pasted image and the bear asking "Ooh, what'd you think?"
  useEffect(() => {
    if (!auth.authenticated || !activeSpace || route === 'design_share') return;
    const onPaste = (e: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (viewMode === 'canvas' || viewMode === 'moodboard' || viewMode === 'design') return;
      if (viewMode === 'thoughts' && selectedNoteId) return;
      if ((e.target as Element | null)?.closest?.('input, textarea, select')) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      const file = files[0];
      const previewUrl = URL.createObjectURL(file);
      const attId = `att-${Date.now().toString(36)}`;
      const created = addThought(activeSpace.id, {
        body: '',
        attachments: [{ id: attId, imageUrl: previewUrl, fileName: file.name, uploading: true }],
      });
      setBearPromptThoughtId(created.id);
      setSelectedNoteId(created.id);
      setViewMode('thoughts');
      void uploadMoodboardImage(file)
        .then((up) => {
          URL.revokeObjectURL(previewUrl);
          updateThought({
            ...created,
            attachments: [
              {
                id: attId,
                storageId: up.storageId,
                imageUrl: up.imageUrl || undefined,
                width: up.width,
                height: up.height,
                originalSizeBytes: up.originalSizeBytes,
                fileName: up.fileName,
                uploading: false,
              },
            ],
          });
        })
        .catch((err) => {
          URL.revokeObjectURL(previewUrl);
          updateThought({ ...created, attachments: undefined });
          showToast(friendlyError(err, tr('toast.imageFailed')));
        });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [auth.authenticated, activeSpace, route, viewMode, selectedNoteId, addThought, updateThought, uploadMoodboardImage]);
  // Flush offline-captured thoughts as soon as the user is signed in and online.
  useEffect(() => {
    if (!auth.authenticated || isLoading || isOffline || !state.spaces.length) return;
    const queued = readOfflineThoughts();
    if (!queued.length) return;
    clearOfflineThoughts();
    for (const draft of queued) {
      const targetSpace = state.spaces.some((s) => s.id === draft.spaceId)
        ? draft.spaceId
        : state.spaces[0].id;
      addThought(targetSpace, {
        body: draft.body,
        sourceUrl: draft.sourceUrl,
        sourceTitle: draft.sourceTitle,
        tags: draft.tags,
        needsThought: draft.needsThought,
      });
    }
    showToast(
      tr(pluralKey('toast.syncedOffline', queued.length), { count: queued.length })
    );
  }, [auth.authenticated, isLoading, isOffline, state.spaces, addThought]);

  // Surface any Convex server errors (rate limit, photo quota, etc.) cleanly to user
  useEffect(() => {
    if (!lastError) return;
    showToast(lastError);
    clearError();
  }, [lastError, clearError]);

  // N, T and / are for the notes. In the design editor and the console the letters mean something else.
  const canUseKeysRef = useRef(false);
  canUseKeysRef.current = auth.authenticated && !isLoading && Boolean(activeSpace) && surface !== 'design' && !adminOpen && (homeOpen || settingsOpen || viewMode !== 'design');
  // Escape closes the menu. Ctrl+K (or Cmd+K) opens Find from
  // anywhere, and Ctrl+\ folds the sidebar.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSidebarOpen(false);
        setEditingSpaceId(null);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!document.querySelector('dialog[open]')) setFindOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\' && window.matchMedia('(min-width: 961px)').matches) {
        e.preventDefault();
        if (!e.repeat && !document.querySelector('dialog[open]')) toggleSidebarRef.current();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !e.isComposing && canUseKeysRef.current) {
        const key = e.key.toLowerCase();
        if (!['n', 't', '/'].includes(key) || document.querySelector('dialog[open]')) return;
        if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]')) return;
        e.preventDefault();
        if (key === 'n') { setSharedPayload(null); setCaptureOpen(true); }
        else if (key === 't') setTaskOpen(true);
        else setFindOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const goHome = () => {
    if (surface === 'admin' || surface === 'design' || (surface === 'app' && !auth.authenticated)) {
      window.location.href = auth.authenticated ? SURFACE_ORIGINS.app : SURFACE_ORIGINS.landing;
      return;
    }
    smoothly(() => {
      setPathname('/');
      setAdminOpen(false);
      setAuthModalTab(null);
      window.history.pushState(null, '', '/');
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  };

  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      goHome();
    }
  };

  // Someone who wants to comment or edit signs in first, and then comes right back to the design.
  if (route === 'design_share' && (auth.authenticated || !authModalTab)) {
    const shareToken = extractDesignShareToken(pathname);
    if (shareToken) {
      return (
        <Suspense fallback={<div className="vault-screen"><div className="vault-checking"><BrandMark /></div></div>}>
          <PublicDesignSharePage
            token={shareToken}
            visitor={syncMode === 'convex' && auth.sessionToken && auth.user?.id ? { sessionToken: auth.sessionToken, userId: auth.user.id } : null}
            onSignIn={() => setAuthModalTab('signin')}
            onOpenApp={() => {
              const target = surfaceUrl('app', '/');
              if (target) window.location.href = target;
              else goHome();
            }}
          />
        </Suspense>
      );
    }
  }

  // Dedicated marketing landing domain (getberuang.com)
  if (surface === 'landing') {
    if (route === 'not_found') {
      return (
        <StudioStatusPage
          kind="404"
          pathname={pathname}
          authenticated={auth.authenticated}
          onPrimaryAction={() => { window.location.href = SURFACE_ORIGINS.landing; }}
          onSecondaryAction={goBack}
        />
      );
    }
    return (
      <LandingPage
        // A saved session counts while it is being checked, so "Sign in" doesn't show first.
        authenticated={auth.authenticated || auth.checking}
        onOpenAuth={(mode) => {
          window.location.href = auth.authenticated || auth.checking
            ? SURFACE_ORIGINS.app
            : `${SURFACE_ORIGINS.app}/?auth=${mode}`;
        }}
      />
    );
  }

  if (route === 'not_found') {
    return (
      <StudioStatusPage
        kind="404"
        pathname={pathname}
        authenticated={auth.authenticated}
        onPrimaryAction={goHome}
        onSecondaryAction={goBack}
      />
    );
  }

  if (auth.signingOut) {
    return (
      <div className="vault-screen">
        <div className="vault-checking">
          <BrandMark />
          <p className="muted-hint" role="status">{tr('auth.signingOut')}</p>
        </div>
      </div>
    );
  }

  const lockScreen = {
    adminOnly: surface === 'admin' || route === 'admin' || adminOpen,
    emailAvailable: auth.emailAvailable,
    onBack: () => {
      if (route === 'design_share') { setAuthModalTab(null); return; }
      const landingUrl = surfaceUrl('landing', '/');
      if (landingUrl) window.location.href = landingUrl;
      else goHome();
    },
    onRegister: auth.registerWithEmail,
    onLogin: auth.loginWithEmail,
    onLoginWithGoogle: auth.loginWithGoogle,
    onForgotPassword: auth.requestPasswordReset,
    onResetPassword: auth.resetPassword,
    onResetDone: () => setEmailLink(null),
    pendingEmail: auth.pendingEmail,
    pendingNote: confirmNote,
    onResendConfirmation: auth.resendVerification,
    onSignOut: () => auth.logout(),
  };
  // Choosing a new password works whoever is signed in here.
  if (emailLink?.kind === 'reset') {
    return <VaultLockScreen key="reset" {...lockScreen} adminOnly={false} pendingEmail={undefined} resetToken={emailLink.token} />;
  }

  if (auth.checking) {
    const cached = readCachedSnapshot();
    return (
      <div className="vault-screen">
        <div className="vault-checking">
          <BrandMark />
          {!loadTimedOut ? (
            <p className="muted-hint">{tr('load.opening')}</p>
          ) : (
            <div className="load-recovery">
              <p className="load-recovery__title">
                {isOffline ? tr('load.offlineAuthTitle') : tr('load.takingLonger')}
              </p>
              <p className="muted-hint">
                {isOffline ? tr('load.offlineAuthHint') : tr('load.recoveryAuthHint')}
              </p>
              <div className="load-recovery__actions">
                <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
                  {tr('load.tryAgain')}
                </button>
                {cached && (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => downloadWorkspaceJson(cached)}
                  >
                    <Download size={14} />
                    <span>{tr('load.downloadData')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => {
                    void auth.logout();
                  }}
                >
                  <LogOut size={14} />
                  <span>{tr('load.signOut')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!auth.authenticated) {
    // Offline on /share even while signed out: still allow saving a thought locally!
    if (isShareRoute && isOffline) {
      return (
        <ShareCaptureScreen
          standalone
          initialShare={sharedPayload}
          defaultSpaceId="default"
          isOffline
          onClose={() => {
            setCaptureOpen(false);
            setIsShareRoute(false);
            window.history.replaceState(null, '', '/');
            setPathname('/');
          }}
        />
      );
    }
    if (
      surface === 'app' ||
      surface === 'design' ||
      surface === 'admin' ||
      authModalTab ||
      route === 'admin' ||
      route === 'share' ||
      route === 'invite' ||
      route === 'connect' ||
      sharedPayload ||
      pendingInviteToken ||
      auth.pendingEmail ||
      emailLink
    ) {
      return (
        <VaultLockScreen
          {...lockScreen}
          initialTab={authModalTab ?? 'signin'}
          confirmingEmail={emailLink?.kind === 'verify'}
        />
      );
    }
    return (
      <LandingPage
        onOpenAuth={(mode) => smoothly(() => {
          setAuthModalTab(mode);
          window.scrollTo({ top: 0, behavior: 'auto' });
        })}
      />
    );
  }

  if (route === 'connect') {
    return <ConnectPage sessionToken={syncMode === 'convex' ? auth.sessionToken : null} onLeave={goHome} />;
  }

  if ((surface === 'admin' || route === 'admin' || adminOpen) && !canOpenAdmin) {
    return (
      <StudioStatusPage
        kind="403"
        authenticated
        onPrimaryAction={() => {
          const appTarget = surfaceUrl('app', '/');
          if (appTarget) window.location.href = appTarget;
          else goHome();
        }}
        onSecondaryAction={goBack}
      />
    );
  }

  // Dedicated standalone Admin Console domain (admin.getberuang.com)
  if (surface === 'admin' && canOpenAdmin) {
    return (
      <>
        <AdminView
          standalone
          sessionToken={auth.sessionToken}
          currentUserId={auth.user?.id}
          permissions={adminPermissions}
          isFullAdmin={isAdmin}
          adminUser={auth.user}
          appUrl={SURFACE_ORIGINS.app}
          designUrl={SURFACE_ORIGINS.design}
          onSignOut={() => { void auth.logout(); }}
          onClose={() => { window.location.href = SURFACE_ORIGINS.app; }}
          onToast={showToast}
        />
        {toast && (
          <NoticeHost>
            <div className={`studio-toast ${toast.action ? 'has-action' : ''}`} role="status" aria-live="polite">
              <span>{toast.message}</span>
              {toast.action && (
                <button type="button" onClick={() => {
                  const run = toast.action;
                  toastRef.current = null;
                  setToast(null);
                  run?.();
                }}>
                  {toast.label}
                </button>
              )}
            </div>
          </NoticeHost>
        )}
      </>
    );
  }

  const spaceLimit = syncMode === 'convex' ? auth.user?.plan?.limits.maxSpaces ?? null : null;
  // Spaces someone shared with you count toward their plan, not yours.
  const ownSpacesCount = state.spaces.filter((s) => !s.isShared).length;
  const atSpaceLimit = isAtOrOverLimit(ownSpacesCount, spaceLimit);

  const handleCreateSpace = (look: Pick<Space, 'name' | 'accent' | 'motif'>) => {
    if (atSpaceLimit) {
      openUpgrade('spaces');
      setCreatingSpace(false);
      return;
    }
    setCanvasTarget(null);
    setAdminOpen(false);
    const created = addSpace(look.name, look.accent, look.motif);
    setActiveSpaceId(created.id);
    setSelectedNoteId(null);
    setCreatingSpace(false);
    setSidebarOpen(false);
    showToast(tr('toast.spaceReady', { name: created.name }));
  };

  const handleDeleteSpace = (space: Space) => {
    const undo = deleteSpace(space.id);
    const wasCurrent = activeSpace?.id === space.id;
    setEditingSpaceId(null);
    showToast(
      tr('space.deletedToast', { name: space.name }),
      () => {
        undo();
        if (wasCurrent) setActiveSpaceId(space.id);
      },
      tr('common.undo'),
      () => flushPendingDeletes('spaces')
    );
  };

  const navigateToDesignSurface = (spaceId: string, designId?: string | null, nodeId?: string | null) => {
    const params = new URLSearchParams();
    if (spaceId) params.set('space', spaceId);
    params.set('view', 'design');
    if (designId) params.set('design', designId);
    if (nodeId) params.set('node', nodeId);
    const external = surface === 'app' ? surfaceUrl('design', `/?${params.toString()}`) : null;
    if (external) {
      window.location.href = external;
      return;
    }
    setHomeOpen(false);
    setSettingsOpen(false);
    setAdminOpen(false);
    setFindOpen(false);
    setSidebarOpen(false);
    setCanvasTarget(null);
    if (spaceId) setActiveSpaceId(spaceId);
    setOpenDesign(designId ? { id: designId, node: nodeId ?? null } : null);
    setViewMode('design');
  };

  // On a phone Design is in the menu of spaces: it is a place of its own, and five fit under a thumb.
  const tabs = compact ? views.filter((v) => v.id !== 'design') : views;
  const tabIndex = tabs.findIndex((v) => v.id === (viewMode === 'connections' ? 'canvas' : viewMode));

  const chooseView = (id: ViewMode) => {
    if (id === 'design' && surface === 'app') {
      navigateToDesignSurface(activeSpace?.id ?? '');
      return;
    }
    if (id !== 'design' && surface === 'design') {
      const params = new URLSearchParams();
      if (activeSpace?.id) params.set('space', activeSpace.id);
      params.set('view', id);
      const external = surfaceUrl('app', `/?${params.toString()}`);
      if (external) {
        window.location.href = external;
        return;
      }
    }
    setGuideOpen(false);
    setHomeOpen(false);
    setSettingsOpen(false);
    if (id !== viewMode) {
      setCanvasTarget(null);
      dismissToast();
    }
    setViewMode(id);
  };

  /** Trouble that costs nothing yet: a small sign. The banner is for changes that really aren't saved. */
  const syncNote = (dot?: boolean) => unsavedCount === 0 && (isOffline || (syncMode === 'convex' && showReconnectBanner)) && (
    <SyncNote dot={dot} busy={isReconnecting} onRetry={isOffline ? undefined : refreshWorkspace}
      text={tr(isOffline ? 'load.offlineBanner' : connectionHealth === 'cached' ? 'load.cachedBanner' : reconnectFailed ? 'load.reconnectFailedBanner' : 'load.httpBanner')} />
  );

  const openCapture = (link = false) => {
    setSharedPayload(null);
    setCaptureLink(link);
    setCaptureOpen(true);
  };

  /** On the Board a link becomes a card, like with its own button. Everywhere else it is kept as a thought. */
  const onBoard = viewMode === 'moodboard' && !homeOpen;

  const openHome = () => {
    if (surface === 'design') {
      const external = surfaceUrl('app', '/');
      if (external) {
        window.location.href = external;
        return;
      }
    }
    setGuideOpen(false);
    setAdminOpen(false);
    setSettingsOpen(false);
    setHomeOpen(true);
    setSidebarOpen(false);
    dismissToast();
  };

  const openItem = (kind: EntityKind, id: string, spaceId?: string, options = false) => {
    if (kind === 'design') {
      const parsed = parseDesignTarget(id);
      const home = spaceId ?? activeSpace?.id;
      if (!home) return;
      navigateToDesignSurface(home, parsed.designId, parsed.nodeId);
      return;
    }
    const lists: Record<Exclude<EntityKind, 'design'>, Array<{ id: string; spaceId: string }>> = {
      thought: state.thoughts ?? [],
      note: state.thoughts ?? state.notes,
      todo: state.todos,
      commonplace: state.thoughts ?? state.commonplace,
      canvas_item: state.canvasItems,
    };
    const home = spaceId ?? lists[kind].find((item) => item.id === id)?.spaceId;
    if (!home) return;
    if (surface === 'design') {
      const params = new URLSearchParams();
      params.set('space', home);
      if (kind === 'thought' || kind === 'note' || kind === 'commonplace') {
        params.set('view', 'thoughts');
        params.set('note', id);
      } else if (kind === 'canvas_item') {
        params.set('view', 'canvas');
      } else {
        params.set('view', 'todos');
      }
      const external = surfaceUrl('app', `/?${params.toString()}`);
      if (external) {
        window.location.href = external;
        return;
      }
    }
    setHomeOpen(false);
    setSettingsOpen(false);
    setActiveSpaceId(home);
    setAdminOpen(false);
    setFindOpen(false);
    setSidebarOpen(false);
    setCanvasTarget(kind === 'canvas_item' ? id : null);
    if (kind === 'thought' || kind === 'note' || kind === 'commonplace') {
      setSelectedNoteId(id);
      setViewMode('thoughts');
    } else if (kind === 'canvas_item') {
      setJump((n) => n + 1);
      setViewMode('canvas');
    } else {
      setSpotlight({ id, at: Date.now(), open: options });
      setViewMode('todos');
    }
  };
  /** Where Claude put it: a card on the Board, not on the canvas. */
  const openFromClaude: OpenItem = (kind, id, spaceId) => {
    openItem(kind, id, spaceId, true);
    if (kind === 'canvas_item') setViewMode('moodboard');
  };
  const handleShowCard = (cardId: string) => openItem('canvas_item', cardId, activeSpace?.id);
  const openClaudeSettings = () => {
    setSettingsToClaude(true);
    setSettingsOpen(true);
  };
  const handleOpenNote = (noteId: string) => openItem('thought', noteId);

  const addReadTask = (spaceId: string, { title, dueDate, dueTime, repeat, priority = 'medium' }: TaskGuess & Partial<NewTask>) => {
    if (dueTime) askToRemind();
    const todo = addTodo(spaceId, title.slice(0, 240), priority, undefined, dueDate, { dueTime, repeat });
    return { id: todo.id, said: dueDate ? tr('toast.taskAddedWhen', { when: taskWhen(todo, lang) }) : tr('toast.taskAdded') };
  };

  const handleQuickSave = (kind: SaveKind, text: string, task: TaskGuess | undefined, spaceId: string) => {
    if (!state.spaces.some((s) => s.id === spaceId)) return;
    const place = (width: number, height: number) => ({
      ...freeSpot(state.canvasItems.filter((c) => c.spaceId === spaceId), width, height), width, height,
    });
    let saved: [EntityKind, string, string];
    if (kind === 'thought') {
      const th = addThought(spaceId, { body: text });
      saved = ['thought', th.id, tr('bear.saved')];
    } else if (kind === 'todo') {
      const added = addReadTask(spaceId, task ?? { title: text });
      saved = ['todo', added.id, added.said];
    } else if (kind === 'link') {
      const url = readUrl(text) ?? text;
      const card = addCanvasItem({
        spaceId, kind: 'link', ...place(268, 156), tone: 'orchid',
        title: new URL(url).hostname.replace(/^www\./, ''), content: url, linkUrl: url, tags: [],
      });
      saved = ['canvas_item', card.id, tr('toast.linkToCanvas')];
    } else {
      const card = addCanvasItem({
        spaceId, kind: 'sticky', ...place(260, 185), tone: 'marigold', title: '', content: text,
      });
      saved = ['canvas_item', card.id, tr('toast.stickyToCanvas')];
    }
    setFindOpen(false);
    showToast(saved[2], () => openItem(saved[0], saved[1], spaceId), tr('settings.openImage'));
  };

  /** Reads the file first: only a real backup gets as far as the question. */
  const handleRequestRestore = async (file: File) => {
    setBackupFile(null);
    setBackupPreview(null);
    try {
      const { parseBackup, summarizeBackup } = await import('./utils/workspaceText');
      const summary = summarizeBackup(parseBackup(await file.text()));
      setBackupPreview({ spaces: summary.spaces, items: summary.items, designs: summary.designs, skipped: summary.skipped?.length ?? 0 });
      setBackupFile(file);
    } catch (err) {
      showToast(friendlyError(err, tr('settings.restoreFailed')));
    }
  };

  const handleRestore = async (file: File) => {
    setBackupFile(null);
    setBackupPreview(null);
    setRestoring(true);
    try {
      const summary = await importBackup(file);
      if (summary.stopped || summary.skipped?.length) setRestoreSummary(summary);
      else showToast(tr('restore.done', { spaces: summary.spaces, items: summary.items, designs: summary.designs }));
    } catch (err) {
      showToast(friendlyError(err, tr('settings.restoreFailed')));
    } finally {
      setRestoring(false);
    }
  };

  const guideButton = (
    <button
      type="button"
      className="icon-btn guide-trigger"
      title={tr('guide.title')}
      aria-label={tr('guide.title')}
      aria-haspopup="dialog"
      onClick={() => {
        setSidebarOpen(false);
        setGuideOpen(true);
      }}
    >
      <CircleHelp size={20} />
      <span>{tr('guide.title')}</span>
    </button>
  );

  // If opened from Android Share Target (or pending share after sign-in), open straight into the fast capture screen.
  if (isShareRoute && captureOpen && auth.authenticated) {
    return (
      <ShareCaptureScreen
        standalone
        initialShare={sharedPayload}
        defaultSpaceId={activeSpace?.id ?? state.spaces[0]?.id ?? ''}
        isOffline={isOffline}
        onClose={() => {
          setCaptureOpen(false);
          setIsShareRoute(false);
          setSharedPayload(null);
          clearPendingShare();
          window.history.replaceState(null, '', '/');
          setPathname('/');
        }}
      />
    );
  }

  // First-time open flow: only for brand-new empty accounts (never touches existing accounts with items).
  const isBrandNewEmpty =
    auth.authenticated &&
    !isLoading &&
    activeSpace &&
    !isShareRoute &&
    !pendingInviteToken &&
    !captureOpen &&
    !localOnboardingDone &&
    !auth.user?.onboardingDone &&
    (state.thoughts ?? []).length === 0 &&
    state.notes.length === 0 &&
    state.canvasItems.length === 0 &&
    state.todos.length === 0 &&
    state.commonplace.length === 0;

  if (isBrandNewEmpty && activeSpace) {
    return (
      <FirstOpenFlow
        onSaveFirstThought={(text) => {
          addThought(activeSpace.id, { body: text });
        }}
        onFinish={() => {
          setLocalOnboardingDone(true);
          void auth.completeOnboarding().catch(() => {});
          setHomeOpen(true);
        }}
      />
    );
  }

  const notice = toast && (
    <div className={`studio-toast ${toast.action ? 'has-action' : ''}`} role="status" aria-live="polite">
      <span>{toast.message}</span>
      {toast.action && (
        <button type="button" onClick={() => {
          if (toastTimerRef.current) {
            window.clearTimeout(toastTimerRef.current);
            toastTimerRef.current = null;
          }
          const active = toastRef.current;
          toastRef.current = null;
          setToast(null);
          active?.action?.();
        }}>
          {toast.label}
        </button>
      )}
    </div>
  );

  return (
    <div className={`app-shell ${rail ? 'is-rail' : ''}`}>
      {surface !== 'admin' && <ReminderHost todos={state.todos} onOpen={(t) => openItem('todo', t.id, t.spaceId)} onToast={showToast} />}
      {syncMode === 'convex' && auth.sessionToken && surface !== 'admin' && <MorningMailZone sessionToken={auth.sessionToken} />}
      {syncMode === 'convex' && auth.sessionToken && auth.user?.hasClaude && surface !== 'admin' && (
        <ClaudeNews sessionToken={auth.sessionToken} busy={() => Boolean(toastRef.current?.action)} onOpenSettings={openClaudeSettings} onOpenItem={openFromClaude} onToast={showToast} />
      )}
      {captureOpen && !isShareRoute && activeSpace && (
        <ShareCaptureScreen
          initialShare={sharedPayload}
          startWithLink={captureLink}
          defaultSpaceId={activeSpace.id}
          isOffline={isOffline}
          onClose={() => {
            setCaptureOpen(false);
            setCaptureLink(false);
            setSharedPayload(null);
            clearPendingShare();
          }}
        />
      )}
      {taskOpen && !captureOpen && activeSpace && (
        <TaskCaptureDialog
          spaces={state.spaces}
          defaultSpaceId={activeSpace.id}
          onClose={() => setTaskOpen(false)}
          onAdd={(spaceId, task) => {
            const added = addReadTask(spaceId, task);
            setTaskOpen(false);
            showToast(added.said, () => openItem('todo', added.id, spaceId), tr('settings.openImage'));
          }}
        />
      )}
      {findOpen && (
        <FindDialog
          state={state}
          spaceId={activeSpace?.id ?? ''}
          ownerId={auth.user?.id ?? 'local'}
          sessionToken={syncMode === 'convex' ? auth.sessionToken : null}
          onOpen={(item) => openItem(item.kind, item.id, item.spaceId)}
          onOpenDesign={(designId, spaceId) => navigateToDesignSurface(spaceId, designId, null)}
          onSave={handleQuickSave}
          onClose={() => setFindOpen(false)}
        />
      )}
      {backupFile && (
        <ConfirmDialog
          title={tr('settings.restoreConfirmTitle')}
          action={tr('settings.restoreConfirmAction')}
          onConfirm={() => void handleRestore(backupFile)}
          onClose={() => {
            setBackupFile(null);
            setBackupPreview(null);
          }}
        >
          <>
            {syncMode === 'local'
              ? tr('settings.restoreConfirmLocal')
              : tr('settings.restoreConfirmCloud')}
            {backupPreview && (
              <span style={{ display: 'block', marginTop: 8, fontWeight: 600 }}>
                {tr('settings.restorePreviewSummary', {
                  spaces: backupPreview.spaces,
                  items: backupPreview.items,
                  designs: backupPreview.designs,
                })}
                {backupPreview.skipped > 0 && ` ${tr('restore.previewSkipped', { count: backupPreview.skipped })}`}
              </span>
            )}
          </>
        </ConfirmDialog>
      )}
      {restoreSummary && <RestoreSummaryDialog summary={restoreSummary} onClose={() => setRestoreSummary(null)} />}
      {upgradeFor && auth.user?.plan && (
        <UpgradeDialog
          plan={auth.user.plan}
          accountEmail={auth.user.email}
          usage={{ spaces: Math.max(ownSpacesCount, isLoading ? auth.user.usage?.spacesCount ?? 0 : 0), storageBytes: auth.user.usage?.storageBytes ?? 0 }}
          spacesFull={upgradeFor === 'spaces'}
          onClose={() => setUpgradeFor(null)}
          onToast={showToast}
        />
      )}
      {deletingSpace && (
        <ConfirmDialog danger title={tr('space.deleteTitle', { name: deletingSpace.name })} action={tr('space.delete')} onClose={() => setDeletingSpace(null)} onConfirm={() => { handleDeleteSpace(deletingSpace); setDeletingSpace(null); }}>
          {tr('space.deleteBody', {
            thoughts: spaceThoughts(state, deletingSpace.id).length,
            tasks: spaceTasks(state, deletingSpace.id).length,
            cards: spaceCards(state, deletingSpace.id).filter((c) => c.kind !== 'note_ref').length,
          })}
        </ConfirmDialog>
      )}
      {sharingSpace && syncMode === 'convex' && auth.sessionToken && (
        <ShareSpaceDialog
          space={sharingSpace}
          sessionToken={auth.sessionToken}
          onClose={() => setSharingSpace(null)}
          onToast={showToast}
        />
      )}
      {pendingInviteToken && syncMode === 'convex' && auth.sessionToken && (
        <InviteJoinBanner
          token={pendingInviteToken}
          sessionToken={auth.sessionToken}
          onJoined={async (spaceId) => {
            // Without live sync the new space has to be fetched before it can be opened.
            await pullIfNotLive();
            setPendingInviteToken(null);
            setHomeOpen(false);
            setActiveSpaceId(spaceId);
            window.history.replaceState(null, '', '/');
            setPathname('/');
          }}
          onDismiss={() => {
            setPendingInviteToken(null);
            window.history.replaceState(null, '', '/');
            setPathname('/');
          }}
          onToast={showToast}
        />
      )}
      {guideOpen && (
        <StudioGuide
          view={homeOpen || settingsOpen || adminOpen ? null : viewMode}
          onChoose={chooseView}
          onClose={() => setGuideOpen(false)}
        />
      )}
      {compact && (
        <button
          type="button"
          className={drawerOpen ? 'sidebar-backdrop is-open' : 'sidebar-backdrop'}
          inert={!drawerOpen}
          tabIndex={-1}
          aria-label={tr('aria.closeMenu')}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Studio Sidebar */}
      <div
        id="spaces"
        className={`studio-sidebar ${drawerOpen ? 'is-open' : ''}`}
        aria-label={tr('aria.spaces')}
        role={drawerOpen ? 'dialog' : 'complementary'}
        aria-modal={drawerOpen || undefined}
        inert={compact && !drawerOpen}
      >
        <div className="sidebar-brand">
          <BrandMark />
          {!compact && (
            <button
              ref={foldRef}
              type="button"
              className="icon-btn sidebar-fold"
              title={`${foldLabel} (${macShortcuts ? '⌘' : 'Ctrl+'}\\)`}
              aria-label={foldLabel}
              aria-controls="spaces"
              aria-expanded={!rail}
              onClick={toggleSidebar}
            >
              <svg
                width="26" height="24" viewBox="0 0 26 24" fill="none"
                stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
                strokeLinejoin="round" aria-hidden="true"
              >
                {/* The arch and folded corner echo the bear mark. */}
                <path d="M2 21V7a4 4 0 0 1 8 0v10l-4 4Z" fill="var(--color-marigold)" />
                <path d="M6 21v-3a1 1 0 0 1 1-1h3" />
                <path
                  className="sidebar-fold__arrow"
                  d={rail ? 'M14 12h9m-4-4 4 4-4 4' : 'M23 12h-9m4-4-4 4 4 4'}
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            ref={closeRef}
            className="icon-btn sidebar-close-btn"
            aria-label={tr('aria.closeMenu')}
            onClick={() => setSidebarOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <button type="button" className="find-trigger" title={`${tr('nav.findOrAdd')} (${macShortcuts ? '⌘K' : 'Ctrl+K'}, /)`} onClick={() => {
          setSidebarOpen(false);
          setFindOpen(true);
        }}>
          <Search size={17} />
          <span>{tr('nav.findOrAdd')}</span>
          <kbd>{macShortcuts ? '⌘K' : 'Ctrl K'}</kbd>
        </button>

        <button
          type="button"
          className={`home-nav-btn ${homeOpen && !adminOpen && !settingsOpen ? 'is-current' : ''}`}
          aria-current={homeOpen && !adminOpen && !settingsOpen ? 'page' : undefined}
          title={tr('nav.home')}
          aria-label={tr('nav.home')}
          onClick={openHome}
        >
          <HomeIcon size={18} />
          <span>{tr('nav.home')}</span>
        </button>
        <div className="sidebar-section">
          <div className="sidebar-section__head">
            <span className="sidebar-heading">{tr('nav.spaces')}</span>
            <button
              type="button"
              className="icon-btn"
              aria-label={tr('aria.createNewSpace')}
              aria-expanded={creatingSpace}
              title={tr('nav.newSpace')}
              onClick={() => {
                if (atSpaceLimit) {
                  openUpgrade('spaces');
                  return;
                }
                if (rail) setCollapsed(false);
                setEditingSpaceId(null);
                setCreatingSpace((v) => !v);
              }}
            >
              <Plus size={16} />
            </button>
          </div>

          {creatingSpace && (
            <SpaceForm onSave={handleCreateSpace} onCancel={() => setCreatingSpace(false)} />
          )}

          <nav className="space-list" aria-label={tr('nav.spaces')}>
            {state.spaces.map((space) => {
              const isCurrent = !homeOpen && !adminOpen && !settingsOpen && activeSpace?.id === space.id;
              const itemCount = countSpaceItems(state, space.id);

              if (editingSpaceId === space.id) {
                return (
                  <SpaceForm
                    key={space.id}
                    space={space}
                    onSave={(look) => {
                      updateSpace({ ...space, ...look });
                      setEditingSpaceId(null);
                    }}
                    onCancel={() => setEditingSpaceId(null)}
                    onDelete={ownSpacesCount > 1 ? () => setDeletingSpace(space) : undefined}
                  >
                    {syncMode === 'convex' && auth.sessionToken && !space.isShared && (
                      <>
                        <SpaceBrief sessionToken={auth.sessionToken} space={space} onToast={showToast} />
                        <AskClaude className="btn btn--secondary btn--sm space-form-brief" choices={[{ label: 'claude.ask.space', prompt: (l) => spacePrompt(space, l) }]} onToast={showToast} onOpenSettings={openClaudeSettings} />
                      </>
                    )}
                  </SpaceForm>
                );
              }

              const row = (
                <div
                  key={space.id}
                  className={`space-nav-row ${isCurrent ? `is-current space-accent--${space.accent}` : ''}`}
                >
                  <button
                    type="button"
                    className="space-nav-btn"
                    aria-label={rail ? space.name : undefined}
                    aria-current={isCurrent || undefined}
                    title={space.name}
                    onClick={() => {
                      if (!isCurrent) {
                        setCanvasTarget(null);
                        setSelectedNoteId(null);
                        setOpenDesign(null);
                        dismissToast();
                      }
                      setHomeOpen(false);
                      setSettingsOpen(false);
                      setAdminOpen(false);
                      setActiveSpaceId(space.id);
                      setSidebarOpen(false);
                    }}
                  >
                    <SpaceMotifIcon motif={space.motif} accent={space.accent} size={22} />
                    <span className="space-nav-btn__name">
                      {space.name}
                      {space.isShared && <span className="shared-space-badge">{tr('sidebar.shared')}</span>}
                    </span>
                    <span
                      className="space-nav-btn__count"
                      title={tr('sidebar.spaceCountTooltip', { count: itemCount })}
                      aria-label={tr('sidebar.spaceCountTooltip', { count: itemCount })}
                    >
                      {itemCount}
                    </span>
                  </button>
                  {syncMode === 'convex' && !space.isShared && (
                    <button
                      type="button"
                      className="space-edit-btn"
                      inert={rail}
                      title={tr('aria.shareSpace', { name: space.name })}
                      aria-label={tr('aria.shareSpace', { name: space.name })}
                      onClick={() => setSharingSpace(space)}
                    >
                      <Users size={16} />
                    </button>
                  )}
                  {!space.isShared && (
                    <button
                      type="button"
                      className="space-edit-btn"
                      inert={rail}
                      title={tr('aria.editSpace', { name: space.name })}
                      aria-label={tr('aria.editSpace', { name: space.name })}
                      onClick={() => {
                        setCreatingSpace(false);
                        setEditingSpaceId(space.id);
                      }}
                    >
                      <Pencil size={16} />
                    </button>
                  )}
                </div>
              );
              if (!compact || space.id !== activeSpace?.id) return row;
              const inDesign = viewMode === 'design' && isCurrent;
              // On a phone Design isn't a tab, and designs belong to a space.
              return (
                <React.Fragment key={space.id}>
                  {row}
                  <button type="button" className={`space-sub-btn ${inDesign ? 'is-current' : ''}`} aria-current={inDesign ? 'page' : undefined} aria-label={`${tr('nav.design')} · ${space.name}`}
                    onClick={() => { setSidebarOpen(false); setAdminOpen(false); chooseView('design'); }}>
                    <ViewIcon view="design" /><span>{tr('nav.design')}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </nav>
        </div>

        {/* In its own place in the menu, so it covers nothing there. */}
        {drawerOpen && notice}
        <div className="sidebar-footer">
          {syncMode === 'convex' && auth.user?.plan && (
            <div className="sidebar-plan" inert={rail}>
              <div className="plan-usage-card">
                <div className="plan-usage-card__head">
                  <span className={`plan-usage-pill plan-usage-pill--${auth.user.plan.accent}`}>
                    {auth.user.plan.slug === 'free' ? tr('sidebar.planFree') : auth.user.plan.name}
                  </span>
                  {canOpenAdmin && <span className="admin-chip">{isAdmin ? tr('sidebar.admin') : auth.user.adminRoleName}</span>}
                  {auth.user.isTestAccount && <span className="admin-chip admin-chip--test">{tr('sidebar.testCap')}</span>}
                  {!isAdmin && (
                    <button type="button" className="plan-upgrade-btn" aria-haspopup="dialog" onClick={() => openUpgrade('anything')}>
                      {tr('upgrade.action')}
                    </button>
                  )}
                </div>
                <div className="plan-usage-card__rows">
                  <div className="plan-usage-row">
                    <span>{tr('nav.spaces')}</span>
                    <strong>
                      {(isLoading && state.spaces.length === 0
                        ? auth.user.usage?.spacesCount ?? 0
                        : Math.max(ownSpacesCount, isLoading ? auth.user.usage?.spacesCount ?? 0 : 0))}{' '}
                      / {formatCountCap(auth.user.plan.limits.maxSpaces, lang)}
                    </strong>
                  </div>
                  <div className="plan-usage-row">
                    <span>{tr('sidebar.storage')}</span>
                    <strong>
                      {formatBytes(auth.user.usage?.storageBytes ?? 0)} /{' '}
                      {formatStorageCap(auth.user.plan.limits.maxStorageMb, lang)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}
          {canOpenAdmin && (
            <button
              type="button"
              className={`admin-nav-btn ${adminOpen ? 'is-active' : ''}`}
              title={tr('nav.admin')}
              aria-label={tr('nav.admin')}
              aria-current={adminOpen ? 'page' : undefined}
              onClick={() => {
                const adminTarget = surfaceUrl('admin', '/');
                if (adminTarget) {
                  window.location.href = adminTarget;
                  return;
                }
                setAdminOpen((v) => !v);
                setSidebarOpen(false);
              }}
            >
              <Shield size={17} />
              <span>{tr('nav.admin')}</span>
            </button>
          )}
          {auth.user && (
            <div className="user-badge" title={rail ? auth.user.name : undefined}>
              {auth.user.avatarUrl ? (
                <img
                  src={auth.user.avatarUrl}
                  alt={auth.user.name}
                  className="user-badge__avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="user-badge__initial" aria-hidden="true">
                  {(auth.user.name[0] || 'B').toUpperCase()}
                </span>
              )}
              <div className="user-badge__info">
                <strong>{auth.user.name}</strong>
                <span>{auth.user.email}</span>
              </div>
            </div>
          )}
          <div className="sidebar-status">
            <div
              className={`sync-pill sync-pill--${syncMode} ${
                unsavedCount > 0
                  ? 'is-warning'
                  : connectionHealth === 'cached'
                    ? 'is-warning'
                    : savingCount > 0
                      ? 'is-saving'
                      : ''
              }`}
            >
              {(isOffline || unsavedCount > 0 || connectionHealth === 'cached') && syncMode === 'convex' ? (
                <WifiOff size={14} />
              ) : syncMode === 'convex' ? (
                <Cloud size={14} />
              ) : (
                <HardDrive size={14} />
              )}
              <span>
                {syncMode === 'local'
                  ? tr('common.local')
                  : isOffline
                    ? tr('common.offline')
                    : unsavedCount > 0
                      ? tr('common.notSavedYet')
                      : savingCount > 0
                        ? tr('thoughts.savingStatus')
                        : connectionHealth === 'cached'
                          ? tr('common.readOnlyCopy')
                          : connectionHealth === 'http'
                            ? tr('common.savedHttps')
                            : tr('common.synced')}
              </span>
            </div>
            {syncNote()}
            {guideButton}
          </div>
          <button
            type="button"
            className={`btn btn--secondary btn--sm btn--full settings-nav-btn ${settingsOpen ? 'is-active' : ''}`}
            aria-current={settingsOpen ? 'page' : undefined}
            title={tr('nav.settings')}
            aria-label={tr('nav.settings')}
            onClick={() => {
              setAdminOpen(false);
              setSettingsOpen((v) => !v);
              setSidebarOpen(false);
            }}
          >
            <SettingsIcon size={17} />
            <span>{tr('nav.settings')}</span>
          </button>
        </div>
      </div>

      {/* Main Studio Area */}
      {adminOpen && canOpenAdmin ? (
        <div className="studio-main studio-main--admin" inert={drawerOpen}>
          <AdminView
            sessionToken={auth.sessionToken}
            currentUserId={auth.user?.id}
            permissions={adminPermissions}
            isFullAdmin={isAdmin}
            onClose={() => setAdminOpen(false)}
            onToast={showToast}
          />
        </div>
      ) : settingsOpen ? (
        <div className="studio-main studio-main--settings" inert={drawerOpen}>
          <SettingsView
            onClose={() => setSettingsOpen(false)}
            toClaude={settingsToClaude}
            onClaudeShown={() => setSettingsToClaude(false)}
            onOpenItem={openFromClaude}
            onRequestRestore={handleRequestRestore}
            restoring={restoring}
            onToast={showToast}
          />
        </div>
      ) : (
      <div className="studio-main" inert={drawerOpen}>
        <header className="studio-topbar">
          <h1 className="active-space-banner">
            {compact ? (
              <button
                ref={menuRef}
                type="button"
                className="mobile-menu-btn"
                aria-label={tr('aria.openSpacesMenu', { name: activeSpace?.name ?? tr('nav.spaces') })}
                aria-expanded={drawerOpen}
                aria-controls="spaces"
                onClick={() => setSidebarOpen(true)}
              >
                <BrandMark compact />
                <span className="active-space-title">{activeSpace?.name ?? tr('nav.spaces')}</span>
                <ChevronDown size={17} />
              </button>
            ) : homeOpen ? (
              <>
                <HomeIcon size={22} />
                <span className="active-space-title">{tr('nav.home')}</span>
              </>
            ) : activeSpace && (
              <>
                <SpaceMotifIcon motif={activeSpace.motif} accent={activeSpace.accent} size={26} />
                <span className="active-space-title">{activeSpace.name}</span>
              </>
            )}
          </h1>
          {compact && syncNote(true)}
          {compact && activeSpace && (
            <>
              <button ref={addRef} type="button" className="icon-btn guide-trigger" aria-label={tr('add.title')} title={tr('add.title')}
                aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen(!addOpen)}>
                <Plus size={20} />
              </button>
              {addOpen && (
                <Menu anchor={addRef} label={tr('add.title')} onClose={() => setAddOpen(false)} items={[
                  { id: 'thought', label: tr('find.kindThought'), icon: <MessageSquareText size={19} />, onSelect: () => openCapture() },
                  { id: 'task', label: tr('find.kindTask'), icon: <CheckSquare size={19} />, onSelect: () => setTaskOpen(true) },
                  { id: 'link', label: tr('find.kindLink'), hint: tr(onBoard ? 'add.photoHint' : 'add.linkHint'), icon: <Link2 size={19} />, onSelect: () => (onBoard ? setBoardLink(true) : openCapture(true)) },
                  { id: 'photo', label: tr('board.photoTitle'), hint: tr('add.photoHint'), icon: <ImagePlus size={19} />, onSelect: () => photoRef.current?.click() },
                ]} />
              )}
              <QuickPhotos ref={photoRef} spaceId={activeSpace.id} onToast={showToast} onOpen={() => chooseView('moodboard')} />
            </>
          )}
          {compact && (
            <button type="button" className="icon-btn guide-trigger" aria-label={tr('nav.findOrAdd')}
              onClick={() => setFindOpen(true)}>
              <Search size={20} />
            </button>
          )}
          {/* Thoughts has its own field to catch one, always in sight. */}
          {!compact && (homeOpen || viewMode !== 'thoughts') && (
            <button
              type="button"
              className={`btn ${homeOpen ? 'btn--primary' : 'btn--secondary'} btn--sm topbar-capture-btn`}
              aria-label={tr('capture.title')}
              aria-keyshortcuts="N"
              title={`${tr('capture.title')} (N)`}
              onClick={() => openCapture()}
            >
              <Plus size={16} />
              <span>{tr('capture.title')}</span>
            </button>
          )}
          {syncMode === 'convex' && auth.sessionToken && activeSpace && (
            <BearChatLauncher
              key={auth.user?.id}
              current={activeSpace.id}
              selected={viewMode === 'thoughts' && !homeOpen ? selectedNoteId ?? undefined : undefined}
              onOpenItem={(kind, id, space) => {
                openItem(kind, id, space);
                if (kind === 'canvas_item' && state.canvasItems.some(c => c.id === id && c.kind === 'ui_snippet')) {
                  setViewMode('moodboard');
                }
              }}
              onChanged={pullIfNotLive}
              sessionToken={auth.sessionToken}
              onSaveThought={(text) => {
                addThought(activeSpace.id, { body: text });
              }}
              onToast={showToast}
            />
          )}
        </header>

        {homeOpen && !compact ? activeSpace && (
          // No view is open on Home, so there is one way in instead of a row where nothing is chosen.
          <button type="button" className="btn btn--secondary btn--sm open-space" onClick={() => setHomeOpen(false)}>
            <SpaceMotifIcon motif={activeSpace.motif} accent={activeSpace.accent} size={18} />
            <span>{tr('home.openNamed', { name: activeSpace.name })}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        ) : <nav
          className="view-switcher" data-home={homeOpen || undefined} data-none={(!homeOpen && tabIndex < 0) || undefined}
          aria-label={tr('aria.workspaceView')}
          style={{
            '--index': homeOpen ? 0 : compact ? tabIndex + 1 : tabIndex,
            '--count': compact ? tabs.length + 1 : tabs.length,
          } as React.CSSProperties}
        >
          {compact && (
            <button
              type="button"
              aria-current={homeOpen ? 'page' : undefined}
              className="view-tab"
              onClick={openHome}
            >
              <HomeIcon size={20} />
              <span>{tr('nav.home')}</span>
            </button>
          )}
          {tabs.map(({ id }) => {
            const labelMap = {
              canvas: tr('nav.canvas'),
              thoughts: tr('nav.thoughts'),
              moodboard: tr('nav.board'),
              design: tr('nav.design'),
              todos: tr('nav.tasks'),
            };
            return (
              <button
                key={id}
                type="button"
                aria-current={!homeOpen && viewMode === id ? 'page' : undefined}
                className="view-tab"
                title={id === 'todos' && !compact ? `${tr('tasks.new')} (T)` : undefined}
                onClick={() => chooseView(id)}
              >
                <ViewIcon view={id} />
                <span>{labelMap[id]}</span>
              </button>
            );
          })}
        </nav>}

        {unsavedCount > 0 && (
          <div className="offline-banner" role="status">
            <WifiOff size={14} />
            <span className="offline-banner__text">{tr('load.unsavedBanner', { count: unsavedCount })}</span>
            {!isOffline && (
              <button type="button" className="btn btn--secondary btn--sm offline-banner__btn" onClick={retryUnsaved}>
                {tr('load.retrySave')}
              </button>
            )}
          </div>
        )}

        <main className="studio-workspace">
          {isLoading ? (
            loadTimedOut ? (
              <div className="empty-panel empty-panel--center load-recovery">
                <h2>{isOffline ? tr('load.offlineTitle') : tr('load.stillLoading')}</h2>
                <p>
                  {isOffline ? tr('load.offlineHint') : tr('load.recoveryHint')}
                </p>
                <div className="load-recovery__actions">
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => {
                      refreshWorkspace();
                      window.location.reload();
                    }}
                  >
                    {tr('load.tryAgain')}
                  </button>
                  {readCachedSnapshot(auth.user?.id) && (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => {
                        const snap = readCachedSnapshot(auth.user?.id);
                        if (snap) downloadWorkspaceJson(snap);
                      }}
                    >
                      <Download size={14} />
                      <span>{tr('load.downloadData')}</span>
                    </button>
                  )}
                  <button type="button" className="btn btn--ghost" onClick={() => void auth.logout()}>
                    <LogOut size={14} />
                    <span>{tr('load.signOut')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="loading-skeleton" aria-busy="true">
                <div className="skeleton-card" />
                <div className="skeleton-card" />
                <div className="skeleton-card" />
              </div>
            )
          ) : !activeSpace ? (
            <div className="empty-panel empty-panel--center">
              <h2>{tr('space.firstTitle')}</h2>
              <p>{tr('space.firstHint')}</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  const s = addSpace(tr('space.defaultName'), 'cobalt', 'arch');
                  setActiveSpaceId(s.id);
                }}
              >
                <Plus size={16} />
                <span>{tr('space.create')}</span>
              </button>
            </div>
          ) : homeOpen ? (
            <HomeView
              spaceId={activeSpace.id}
              onOpenItem={openItem}
              onQuickCapture={() => openCapture()}
              onOpenClaudeSettings={openClaudeSettings}
              onToast={showToast}
            />
          ) : (
            <div key={`${activeSpace.id}-${viewMode}-${viewMode === 'canvas' ? jump : 0}`} className="view-stage">
              {(viewMode === 'canvas' || viewMode === 'connections') && (
                <CanvasView
                  targetId={canvasTarget}
                  compact={compact}
                  initialSubView={viewMode === 'connections' ? 'map' : 'canvas'}
                  onTasks={() => chooseView('todos')}
                  spaceId={activeSpace.id}
                  onOpenNote={handleOpenNote}
                  onOpenItem={openItem}
                  onOpenDesign={(link) => navigateToDesignSurface(activeSpace.id, link.designId, link.nodeId)}
                  onToast={showToast}
                />
              )}
              {viewMode === 'moodboard' && (
                <MoodboardView
                  key={jump}
                  initialCardId={canvasTarget}
                  startLink={boardLink}
                  onLinkStarted={() => setBoardLink(false)}
                  spaceId={activeSpace.id}
                  onJumpToCanvas={handleShowCard}
                  onOpenClaudeSettings={openClaudeSettings}
                  onToast={showToast}
                />
              )}
              {(viewMode === 'thoughts' || viewMode === 'notes' || viewMode === 'commonplace') && (
                <ThoughtsView
                  spaceId={activeSpace.id}
                  selectedThoughtId={selectedNoteId}
                  bearPromptThoughtId={bearPromptThoughtId}
                  onSelectThought={(id) => {
                    setSelectedNoteId(id);
                    if (!id) setBearPromptThoughtId(null);
                  }}
                  onOpenItem={openItem}
                  onOpenClaudeSettings={openClaudeSettings}
                  onToast={showToast}
                />
              )}
              {viewMode === 'design' && (
                <DesignTabErrorBoundary
                  key={designTabAttempt}
                  message={tr('design.loadFailed')}
                  retryLabel={tr('load.tryAgain')}
                  onAutoRetry={() => setDesignTabAttempt((n) => n + 1)}
                  onRetry={() => window.location.reload()}
                >
                  <Suspense
                    fallback={
                      <DesignTabFallback
                        message={tr('design.loadFailed')}
                        retryLabel={tr('load.tryAgain')}
                        onRetry={() => window.location.reload()}
                      />
                    }
                  >
                    <DesignTabComponent
                      space={activeSpace}
                      open={openDesign}
                      onOpen={setOpenDesign}
                      onOpenItem={openItem}
                    />
                  </Suspense>
                </DesignTabErrorBoundary>
              )}
              {viewMode === 'todos' && (
                <TodosView
                  spaceId={activeSpace.id}
                  spotlight={spotlight}
                  onOpenNote={handleOpenNote}
                  onOpenDesign={(designId, nodeId) => openItem('design', encodeDesignTarget(designId, nodeId), activeSpace.id)}
                  onOpenClaudeSettings={openClaudeSettings}
                  onToast={showToast}
                />
              )}
            </div>
          )}
        </main>
      </div>
      )}

      {notice && !drawerOpen && <NoticeHost>{notice}</NoticeHost>}
    </div>
  );
};

export default App;
