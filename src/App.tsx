import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  CircleHelp,
  Cloud,
  Download,
  HardDrive,
  LogOut,
  Plus,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { StudioGuide, StudioTip, views } from './components/StudioGuide';
import { ViewIcon } from './components/ViewIcon';
import { BrandMark } from './components/BrandMark';
import { SpaceMotifIcon } from './components/SpaceMotifIcon';
import { CanvasView } from './components/CanvasView';
import { MoodboardView } from './components/MoodboardView';
import { NotesView } from './components/NotesView';
import { TodosView } from './components/TodosView';
import { CommonplaceView } from './components/CommonplaceView';
import { ConnectionsView } from './components/ConnectionsView';
import { VaultLockScreen } from './components/VaultLockScreen';
import { useWorkspace } from './store/WorkspaceContext';
import type { AccentColor, SpaceMotif, ViewMode } from './types/workspace';

const ACCENTS: AccentColor[] = ['cobalt', 'vermilion', 'marigold', 'mint', 'orchid'];
const MOTIFS: SpaceMotif[] = ['arch', 'circle', 'blocks', 'wave'];

const VALID_VIEWS: ViewMode[] = views.map((t) => t.id);

function readInitialUrlState(): { spaceId: string | null; view: ViewMode } {
  const params = new URLSearchParams(window.location.search);
  const v = params.get('view') as ViewMode | null;
  const view: ViewMode = v && VALID_VIEWS.includes(v) ? v : 'canvas';
  return { spaceId: params.get('space'), view };
}

export const App: React.FC = () => {
  const {
    state,
    isLoading,
    syncMode,
    lastError,
    clearError,
    auth,
    addSpace,
    deleteSpace,
    exportBackup,
    importBackup,
  } = useWorkspace();

  const initial = useMemo(readInitialUrlState, []);
  const [activeSpaceId, setActiveSpaceId] = useState<string>(initial.spaceId ?? 'space-design');
  const [viewMode, setViewMode] = useState<ViewMode>(initial.view);
  const [canvasTarget, setCanvasTarget] = useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [confirmDeleteSpaceId, setConfirmDeleteSpaceId] = useState<string | null>(null);

  const [creatingSpace, setCreatingSpace] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState('');
  const [newSpaceAccent, setNewSpaceAccent] = useState<AccentColor>('cobalt');
  const [newSpaceMotif, setNewSpaceMotif] = useState<SpaceMotif>('arch');

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const menuRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 960px)').matches);
  const drawerOpen = compact && sidebarOpen;

  useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)');
    const onChange = () => {
      setCompact(media.matches);
      setSidebarOpen(false);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (drawerOpen) closeRef.current?.focus();
    else if (wasOpen.current) {
      menuRef.current?.focus();
      setConfirmDeleteSpaceId(null);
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

  useEffect(() => {
    if (isLoading || !activeSpace || !auth.authenticated) return;
    const params = new URLSearchParams(window.location.search);
    params.set('space', activeSpace.id);
    params.set('view', viewMode);
    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, '', nextUrl);
  }, [activeSpace, viewMode, auth.authenticated, isLoading]);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  };

  // Track browser online/offline state
  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      showToast('Back online');
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Surface any Convex server errors (rate limit, photo quota, etc.) cleanly to user
  useEffect(() => {
    if (!lastError) return;
    showToast(lastError);
    clearError();
  }, [lastError, clearError]);

  // Escape key closes mobile drawer or pending delete confirmation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSidebarOpen(false);
        setConfirmDeleteSpaceId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (auth.checking) {
    return (
      <div className="vault-screen">
        <div className="vault-checking">
          <BrandMark />
          <p className="muted-hint">Opening your studio…</p>
        </div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <VaultLockScreen
        onRegister={auth.registerWithEmail}
        onLogin={auth.loginWithEmail}
        onLoginWithGoogle={auth.loginWithGoogle}
      />
    );
  }

  const handleCreateSpace = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSpaceName.trim()) return;
    setCanvasTarget(null);
    const created = addSpace(newSpaceName.trim(), newSpaceAccent, newSpaceMotif);
    setActiveSpaceId(created.id);
    setNewSpaceName('');
    setCreatingSpace(false);
    setSidebarOpen(false);
    showToast(`Created space "${created.name}"`);
  };

  const chooseView = (id: ViewMode) => {
    setGuideOpen(false);
    if (id !== viewMode) setCanvasTarget(null);
    setViewMode(id);
  };

  const handleShowCard = (cardId: string) => {
    setCanvasTarget(cardId);
    setViewMode('canvas');
  };

  const handleOpenNote = (noteId: string) => {
    const note = state.notes.find((n) => n.id === noteId);
    if (!note) return;
    setActiveSpaceId(note.spaceId);
    setSelectedNoteId(noteId);
    setViewMode('notes');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await importBackup(file);
      showToast('Workspace backup restored');
    } catch {
      showToast('Invalid backup file');
    } finally {
      e.target.value = '';
    }
  };

  const guideButton = (
    <button
      type="button"
      className="icon-btn guide-trigger"
      title="Studio guide"
      aria-label="Open studio guide"
      aria-haspopup="dialog"
      onClick={() => setGuideOpen(true)}
    >
      <CircleHelp size={20} />
    </button>
  );

  return (
    <div className="app-shell">
      {guideOpen && (
        <StudioGuide view={viewMode} onChoose={chooseView} onClose={() => setGuideOpen(false)} />
      )}
      {drawerOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          tabIndex={-1}
          aria-label="Close navigation menu"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Studio Sidebar */}
      <aside
        id="spaces"
        className={`studio-sidebar ${drawerOpen ? 'is-open' : ''}`}
        aria-label="Spaces"
        role={drawerOpen ? 'dialog' : undefined}
        aria-modal={drawerOpen || undefined}
        inert={compact && !drawerOpen}
      >
        <div className="sidebar-brand">
          <BrandMark />
          {!compact && guideButton}
          <button
            type="button"
            ref={closeRef}
            className="icon-btn sidebar-close-btn"
            aria-label="Close menu"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <div className="sidebar-section">
          <div className="sidebar-section__head">
            <span className="sidebar-heading">Spaces</span>
            <button
              type="button"
              className="icon-btn"
              aria-label="Create new space"
              aria-expanded={creatingSpace}
              title="New space"
              onClick={() => setCreatingSpace((v) => !v)}
            >
              <Plus size={16} />
            </button>
          </div>

          {creatingSpace && (
            <form className="new-space-card" onSubmit={handleCreateSpace}>
              <input
                type="text"
                className="field-input"
                placeholder="Space name..."
                maxLength={80}
                aria-label="New space name"
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                autoFocus
              />
              <div className="picker-row" aria-label="Space color">
                {ACCENTS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`tone-dot tone-dot--${c} ${newSpaceAccent === c ? 'is-current' : ''}`}
                    aria-label={`Color ${c}`}
                    aria-pressed={newSpaceAccent === c}
                    onClick={() => setNewSpaceAccent(c)}
                  />
                ))}
              </div>
              <div className="picker-row" aria-label="Space shape">
                {MOTIFS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`motif-choice ${newSpaceMotif === m ? 'is-current' : ''}`}
                    aria-label={`Shape ${m}`}
                    aria-pressed={newSpaceMotif === m}
                    onClick={() => setNewSpaceMotif(m)}
                  >
                    <SpaceMotifIcon motif={m} accent={newSpaceAccent} size={20} />
                  </button>
                ))}
              </div>
              <div className="new-space-card__actions">
                <button type="submit" className="btn btn--primary btn--sm">
                  Add space
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setCreatingSpace(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <nav className="space-list">
            {state.spaces.map((space) => {
              const isCurrent = activeSpace?.id === space.id;
              const itemCount =
                state.notes.filter((n) => n.spaceId === space.id).length +
                state.canvasItems.filter((c) => c.spaceId === space.id).length +
                state.commonplace.filter((cp) => cp.spaceId === space.id).length +
                state.todos.filter((t) => t.spaceId === space.id).length;

              return (
                <div
                  key={space.id}
                  className={`space-nav-row ${isCurrent ? `is-current space-accent--${space.accent}` : ''}`}
                >
                  <button
                    type="button"
                    className="space-nav-btn"
                    aria-current={isCurrent || undefined}
                    title={space.name}
                    onClick={() => {
                      if (!isCurrent) setCanvasTarget(null);
                      setActiveSpaceId(space.id);
                      setSidebarOpen(false);
                    }}
                  >
                    <SpaceMotifIcon motif={space.motif} accent={space.accent} size={22} />
                    <span className="space-nav-btn__name">{space.name}</span>
                    <span className="space-nav-btn__count">{itemCount}</span>
                  </button>
                  {state.spaces.length > 1 &&
                    (confirmDeleteSpaceId === space.id ? (
                      <button
                        type="button"
                        className="btn btn--danger btn--sm space-confirm-btn"
                        aria-label={`Confirm delete ${space.name}`}
                        onClick={() => {
                          deleteSpace(space.id);
                          setConfirmDeleteSpaceId(null);
                          showToast(`Deleted "${space.name}"`);
                        }}
                      >
                        Delete?
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="space-delete-btn"
                        aria-label={`Delete space ${space.name}`}
                        onClick={() => setConfirmDeleteSpaceId(space.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    ))}
                </div>
              );
            })}
          </nav>
        </div>

        <footer className="sidebar-footer">
          {auth.user && (
            <div className="user-badge">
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
          <div className={`sync-pill sync-pill--${syncMode}`}>
            {isOffline && syncMode === 'convex' ? <WifiOff size={14} /> : syncMode === 'convex' ? <Cloud size={14} /> : <HardDrive size={14} />}
            <span>{syncMode === 'local' ? 'Saved on device' : isOffline ? 'Offline' : 'Live cloud sync'}</span>
          </div>
          <div className="backup-actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={exportBackup}
              title="Download JSON backup"
            >
              <Download size={13} />
              <span>Export</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => importInputRef.current?.click()}
              title="Restore JSON backup"
            >
              <Upload size={13} />
              <span>Import</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              hidden
              onChange={handleImportFile}
            />
          </div>
          {syncMode === 'convex' && (
            <button
              type="button"
              className="btn btn--ghost btn--sm btn--full"
              onClick={() => {
                void auth.logout();
              }}
            >
              <LogOut size={13} />
              <span>Sign out</span>
            </button>
          )}
        </footer>
      </aside>

      {/* Main Studio Area */}
      <div className="studio-main" inert={drawerOpen}>
        <header className="studio-topbar">
          <h1 className="active-space-banner">
            {compact ? (
              <button
                ref={menuRef}
                type="button"
                className="mobile-menu-btn"
                aria-label={`Open spaces menu, ${activeSpace?.name ?? 'Spaces'}`}
                aria-expanded={drawerOpen}
                aria-controls="spaces"
                onClick={() => setSidebarOpen(true)}
              >
                <BrandMark compact />
                <span className="active-space-title">{activeSpace?.name ?? 'Spaces'}</span>
                <ChevronDown size={17} />
              </button>
            ) : activeSpace && (
              <>
                <SpaceMotifIcon motif={activeSpace.motif} accent={activeSpace.accent} size={26} />
                <span className="active-space-title">{activeSpace.name}</span>
              </>
            )}
          </h1>
          {compact && guideButton}
        </header>

        <nav
          className="view-switcher"
          aria-label="Workspace view"
          style={{ '--index': VALID_VIEWS.indexOf(viewMode), '--count': views.length } as React.CSSProperties}
        >
          {views.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-current={viewMode === id ? 'page' : undefined}
              className="view-tab"
              onClick={() => chooseView(id)}
            >
              <ViewIcon view={id} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {isOffline && (
          <div className="offline-banner" role="status">
            <WifiOff size={14} />
            <span>You’re offline — changes will reconnect automatically when signal returns.</span>
          </div>
        )}

        <main className="studio-workspace">
          {!isLoading && activeSpace && (
            <StudioTip view={viewMode} onGuide={() => setGuideOpen(true)} />
          )}
          {isLoading ? (
            <div className="loading-skeleton" aria-busy="true">
              <div className="skeleton-card" />
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          ) : !activeSpace ? (
            <div className="empty-panel empty-panel--center">
              <h2>Create your first space</h2>
              <p>Organize work, design boards, styling ideas, quotes, and notes in connected spaces.</p>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  const s = addSpace('Studio', 'cobalt', 'arch');
                  setActiveSpaceId(s.id);
                }}
              >
                <Plus size={16} />
                <span>Create space</span>
              </button>
            </div>
          ) : (
            <div key={`${activeSpace.id}-${viewMode}`} className="view-stage">
              {viewMode === 'canvas' && (
                <CanvasView
                  targetId={canvasTarget}
                  onTasks={() => chooseView('todos')}
                  spaceId={activeSpace.id}
                  onOpenNote={handleOpenNote}
                  onToast={showToast}
                />
              )}
              {viewMode === 'moodboard' && (
                <MoodboardView
                  spaceId={activeSpace.id}
                  onJumpToCanvas={handleShowCard}
                  onToast={showToast}
                />
              )}
              {viewMode === 'notes' && (
                <NotesView
                  spaceId={activeSpace.id}
                  selectedNoteId={selectedNoteId}
                  onSelectNote={setSelectedNoteId}
                  onOpenNote={handleOpenNote}
                  onJumpToCommonplace={() => setViewMode('commonplace')}
                  onJumpToCanvas={handleShowCard}
                  onJumpToTodos={() => setViewMode('todos')}
                  onToast={showToast}
                />
              )}
              {viewMode === 'todos' && (
                <TodosView
                  spaceId={activeSpace.id}
                  onOpenNote={handleOpenNote}
                  onToast={showToast}
                />
              )}
              {viewMode === 'commonplace' && (
                <CommonplaceView
                  spaceId={activeSpace.id}
                  onOpenNote={handleOpenNote}
                  onJumpToCanvas={handleShowCard}
                  onToast={showToast}
                />
              )}
              {viewMode === 'connections' && (
                <ConnectionsView
                  compact={compact}
                  spaceId={activeSpace.id}
                  onOpenNote={handleOpenNote}
                  onJumpToCanvas={handleShowCard}
                  onJumpToTodos={() => setViewMode('todos')}
                  onJumpToCommonplace={() => setViewMode('commonplace')}
                  onToast={showToast}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {toast && (
        <div className="studio-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
};

export default App;
