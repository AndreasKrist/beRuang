import { watchMedia } from '../utils/media';
import { NoticeHost } from './NoticeHost';
import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, MousePointerClick, RotateCcw } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { CanvasView } from './CanvasView';
import { MoodboardView } from './MoodboardView';
import { ThoughtsView } from './ThoughtsView';
import { TodosView } from './TodosView';
import { ConnectionsView } from './ConnectionsView';
import { SpaceMotifIcon } from './SpaceMotifIcon';
import { ViewIcon } from './ViewIcon';
import { views } from './StudioGuide';
import type { EntityKind, ShowToast, Space, ViewMode } from '../types/workspace';
import type { Spotlight } from '../utils/useSpotlight';

function DemoSpacePicker({ spaces, active, onSelect }: {
  spaces: Space[];
  active: Space;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = React.useId();

  React.useLayoutEffect(() => {
    if (!open) return;
    picker.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const dismiss = (e: PointerEvent) => {
      if (!picker.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  const handleKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    const index = items.indexOf(e.target as HTMLButtonElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 :
      (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  };

  return (
    <div className="live-space-picker" ref={picker} onKeyDown={handleKey}
      onBlur={e => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}>
      <button className="live-space-trigger" type="button" ref={trigger}
        aria-label={`Switch demo space, current space ${active.name}`} aria-haspopup="menu"
        aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>
        <SpaceMotifIcon motif={active.motif} accent={active.accent} size={19} />
        <span>{active.name}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label="Demo spaces" className="live-space-options">
          {spaces.map(space => (
            <button key={space.id} type="button" role="menuitemradio" tabIndex={-1}
              aria-checked={active.id === space.id} onClick={() => { onSelect(space.id); close(); }}>
              <SpaceMotifIcon motif={space.motif} accent={space.accent} size={22} />
              <span>{space.name}</span>
              {active.id === space.id && <Check size={17} strokeWidth={2.6} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const LiveProductDemo: React.FC<{
  onStartFree: () => void;
  onReset: () => void;
}> = ({ onStartFree, onReset }) => {
  const { state } = useWorkspace();
  const [activeSpaceId, setActiveSpaceId] = useState<string>('demo-design');
  const [viewMode, setViewMode] = useState<ViewMode>('canvas');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [canvasTarget, setCanvasTarget] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 960px)').matches);
  React.useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)');
    return watchMedia(media, () => setCompact(media.matches));
  }, []);
  const [canvasInteractive, setCanvasInteractive] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastRef = useRef<number | null>(null);

  const activeSpace = useMemo(
    () => state.spaces.find((s) => s.id === activeSpaceId) ?? state.spaces[0] ?? null,
    [state.spaces, activeSpaceId]
  );

  const showToast: ShowToast = (message) => {
    setToast(message);
    if (toastRef.current) window.clearTimeout(toastRef.current);
    toastRef.current = window.setTimeout(() => setToast(null), 2400);
  };

  const openItem = (kind: EntityKind, id: string, spaceId?: string) => {
    const lists: Record<EntityKind, Array<{ id: string; spaceId: string }>> = {
      thought: state.thoughts ?? [],
      note: state.thoughts ?? state.notes,
      todo: state.todos,
      commonplace: state.thoughts ?? state.commonplace,
      canvas_item: state.canvasItems,
      design: [],
    };
    const home = spaceId ?? lists[kind].find((i) => i.id === id)?.spaceId;
    if (home) setActiveSpaceId(home);
    setCanvasTarget(kind === 'canvas_item' ? id : null);
    if (kind === 'thought' || kind === 'note' || kind === 'commonplace') {
      setSelectedNoteId(id);
      setViewMode('thoughts');
    } else if (kind === 'canvas_item') {
      setViewMode('canvas');
      setCanvasInteractive(true);
    } else {
      setSpotlight({ id, at: Date.now() });
      setViewMode('todos');
    }
  };

  const handleOpenNote = (noteId: string) => openItem('thought', noteId);
  const handleShowCard = (cardId: string) => openItem('canvas_item', cardId, activeSpace?.id);
  const changeSpace = (id: string) => {
    setActiveSpaceId(id);
    setSelectedNoteId(null);
    setCanvasTarget(null);
    setSpotlight(null);
    setCanvasInteractive(false);
  };

  return (
    <div
      className="live-demo-shell"
      onMouseLeave={() => setCanvasInteractive(false)}
    >
      {/* Real Space + Controls Bar */}
      <div className="live-demo-bar">
        {activeSpace && <DemoSpacePicker spaces={state.spaces} active={activeSpace} onSelect={changeSpace} />}
        <div className="live-demo-spaces" role="group" aria-label="Try spaces">
          {state.spaces.slice(0, 3).map((space) => {
            const isCurrent = activeSpace?.id === space.id;
            return (
              <button
                key={space.id}
                type="button"
                aria-pressed={isCurrent}
                className={`live-space-chip ${isCurrent ? 'is-current' : ''}`}
                onClick={() => changeSpace(space.id)}
              >
                <SpaceMotifIcon motif={space.motif} accent={space.accent} size={18} />
                <span>{space.name}</span>
              </button>
            );
          })}
        </div>

        <div className="live-demo-meta">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            title="Reset demo workspace"
            aria-label="Reset demo workspace"
            onClick={onReset}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset</span>
          </button>
          <button type="button" className="btn btn--primary btn--sm" onClick={onStartFree}>
            <span>Start free</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Workspace views */}
      <div className="live-demo-tabs-wrap">
        <nav className="live-demo-tabs" aria-label="Live app views">
          {views.filter((v) => v.id !== 'design').map(({ id, label }) => {
            const isCurrent = viewMode === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={isCurrent ? 'page' : undefined}
                className={`live-demo-tab ${isCurrent ? 'is-active' : ''}`}
                onClick={() => {
                  setViewMode(id);
                  setCanvasTarget(null);
                }}
              >
                <ViewIcon view={id} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Embedded REAL App Stage */}
      <div className="live-demo-stage">
        {activeSpace && (
          <div key={`${activeSpace.id}-${viewMode}`} className="view-stage live-demo-view">
            {viewMode === 'canvas' && (
              <div className={`live-canvas-wrap ${canvasInteractive ? 'is-unlocked' : 'is-locked'}`}>
                <CanvasView
                  targetId={canvasTarget}
                  compact={compact}
                  onOpenItem={openItem}
                  initialMobileZoom={0.75}
                  onTasks={() => setViewMode('todos')}
                  spaceId={activeSpace.id}
                  onOpenNote={handleOpenNote}
                  onToast={showToast}
                />
                {!canvasInteractive && (
                  <button
                    type="button"
                    className="live-canvas-unlock"
                    onClick={() => setCanvasInteractive(true)}
                  >
                    <MousePointerClick size={15} aria-hidden="true" />
                    <span>Try dragging, drawing &amp; zooming</span>
                  </button>
                )}
              </div>
            )}
            {viewMode === 'moodboard' && (
              <MoodboardView
                spaceId={activeSpace.id}
                onJumpToCanvas={handleShowCard}
                onToast={showToast}
              />
            )}
            {(viewMode === 'thoughts' || viewMode === 'notes' || viewMode === 'commonplace') && (
              <ThoughtsView
                spaceId={activeSpace.id}
                selectedThoughtId={selectedNoteId}
                onSelectThought={setSelectedNoteId}
                onOpenItem={openItem}
                onToast={showToast}
              />
            )}
            {viewMode === 'todos' && (
              <TodosView
                spaceId={activeSpace.id}
                spotlight={spotlight}
                onOpenNote={handleOpenNote}
                onToast={showToast}
              />
            )}
            {viewMode === 'connections' && (
              <ConnectionsView
                compact={compact}
                spaceId={activeSpace.id}
                onOpenItem={openItem}
                onToast={showToast}
              />
            )}
          </div>
        )}

        {toast && (
          <NoticeHost>
            <div className="live-demo-toast" role="status" aria-live="polite">
              {toast}
            </div>
          </NoticeHost>
        )}
      </div>
    </div>
  );
};
