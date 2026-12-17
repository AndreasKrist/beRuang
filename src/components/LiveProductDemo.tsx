import React, { useMemo, useRef, useState } from 'react';
import { ArrowRight, MousePointerClick, RotateCcw } from 'lucide-react';
import { LocalWorkspaceProvider, useWorkspace } from '../store/WorkspaceContext';
import { CanvasView } from './CanvasView';
import { MoodboardView } from './MoodboardView';
import { NotesView } from './NotesView';
import { TodosView } from './TodosView';
import { CommonplaceView } from './CommonplaceView';
import { ConnectionsView } from './ConnectionsView';
import { SpaceMotifIcon } from './SpaceMotifIcon';
import { ViewIcon } from './ViewIcon';
import { views } from './StudioGuide';
import type { EntityKind, ShowToast, ViewMode, WorkspaceState } from '../types/workspace';
import type { Spotlight } from '../utils/useSpotlight';

interface LiveProductDemoProps {
  onStartFree: () => void;
}

/** Rich, non-persistent demo studio workspace so every single tab looks alive immediately */
function createLandingDemoWorkspace(): WorkspaceState {
  const now = Date.now();
  return {
    spaces: [
      {
        id: 'demo-design',
        name: 'Design & visuals',
        accent: 'vermilion',
        motif: 'arch',
        createdAt: now - 86400000 * 3,
      },
      {
        id: 'demo-styling',
        name: 'Styling & mood',
        accent: 'orchid',
        motif: 'circle',
        createdAt: now - 86400000 * 2,
      },
      {
        id: 'demo-work',
        name: 'Work & notes',
        accent: 'cobalt',
        motif: 'blocks',
        createdAt: now - 86400000,
      },
    ],
    notes: [
      {
        id: 'demo-note-1',
        spaceId: 'demo-design',
        title: 'Visual direction',
        body: [
          'Core creative pillars for this season:',
          '- Warm paper grounds paired with cobalt, vermilion, and marigold',
          '- Sharp ink borders that feel like physical sketchbook cards',
          '- [x] Lock primary five-color studio palette',
          '- [x] Curate geometric poster references on Board',
          '- [ ] Export final presentation deck',
        ].join('\n'),
        tags: ['direction', 'palette'],
        pinned: true,
        updatedAt: now - 3600000 * 2,
      },
      {
        id: 'demo-note-2',
        spaceId: 'demo-styling',
        title: 'Weekend capsule wardrobe',
        body: [
          'Mix relaxed silhouettes with one bright statement accent:',
          '- [x] Cream linen overshirt + dark wide-leg trousers',
          '- [ ] Cobalt knit beanie or marigold tote bag',
          '- [ ] Collect 3 street-style references',
        ].join('\n'),
        tags: ['capsule', 'styling'],
        pinned: false,
        updatedAt: now - 3600000 * 5,
      },
      {
        id: 'demo-note-3',
        spaceId: 'demo-work',
        title: 'Sprint priorities',
        body: [
          'Weekly focus:',
          '- [x] Finish client moodboard exploration',
          '- [ ] Review copy feedback before Thursday',
          '- [ ] Share live workspace link with team',
        ].join('\n'),
        tags: ['sprint', 'work'],
        pinned: true,
        updatedAt: now - 3600000 * 4,
      },
    ],
    todos: [
      {
        id: 'demo-todo-1',
        spaceId: 'demo-design',
        title: 'Test cobalt + vermilion accent buttons on warm paper',
        done: true,
        priority: 'high',
        linkedNoteId: 'demo-note-1',
        createdAt: now - 7200000,
      },
      {
        id: 'demo-todo-2',
        spaceId: 'demo-design',
        title: 'Collect 3 geometric poster references onto the Board',
        done: false,
        priority: 'high',
        linkedNoteId: 'demo-note-1',
        createdAt: now - 5400000,
      },
      {
        id: 'demo-todo-3',
        spaceId: 'demo-design',
        title: 'Sketch layout wireframe directly over the canvas cards',
        done: false,
        priority: 'medium',
        createdAt: now - 3600000,
      },
      {
        id: 'demo-todo-4',
        spaceId: 'demo-styling',
        title: 'Pin autumn outerwear references',
        done: false,
        priority: 'medium',
        linkedNoteId: 'demo-note-2',
        createdAt: now - 4200000,
      },
      {
        id: 'demo-todo-5',
        spaceId: 'demo-work',
        title: 'Send final review link before Friday',
        done: false,
        priority: 'high',
        linkedNoteId: 'demo-note-3',
        createdAt: now - 3200000,
      },
    ],
    canvasItems: [
      {
        id: 'demo-card-sticky',
        spaceId: 'demo-design',
        kind: 'sticky',
        x: 34,
        y: 62,
        width: 248,
        height: 152,
        zIndex: 1,
        tone: 'marigold',
        title: 'Studio brief',
        content:
          'Drag cards anywhere, switch to Pen to draw on top, or click the link icon to connect ideas.',
        updatedAt: now - 600000,
      },
      {
        id: 'demo-card-swatch',
        spaceId: 'demo-design',
        kind: 'swatch',
        x: 356,
        y: 58,
        width: 318,
        height: 156,
        zIndex: 2,
        tone: 'paper',
        title: 'Bright palette',
        content: 'Click any swatch to copy its hex code.',
        swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
        tags: ['palette', 'color'],
        updatedAt: now - 500000,
      },
      {
        id: 'demo-card-note',
        spaceId: 'demo-design',
        kind: 'note_ref',
        x: 38,
        y: 256,
        width: 264,
        height: 164,
        zIndex: 3,
        tone: 'cobalt',
        title: 'Visual direction',
        content: 'Warm paper grounds paired with punchy cobalt, vermilion, and marigold accents.',
        refNoteId: 'demo-note-1',
        updatedAt: now - 400000,
      },
      {
        id: 'demo-card-todos',
        spaceId: 'demo-design',
        kind: 'todo_list',
        x: 374,
        y: 258,
        width: 278,
        height: 164,
        zIndex: 4,
        tone: 'mint',
        title: 'Space checklist',
        content: '',
        updatedAt: now - 300000,
      },
      {
        id: 'demo-card-img-1',
        spaceId: 'demo-design',
        kind: 'image',
        x: 722,
        y: 56,
        width: 230,
        height: 268,
        zIndex: 5,
        tone: 'paper',
        title: 'Bauhaus Arch',
        content: 'Strong vertical rhythm and warm color balance.',
        imageUrl: '/posters/bauhaus-arch.svg',
        tags: ['geometry', 'poster'],
        sourceLabel: 'Studio archive',
        updatedAt: now - 250000,
      },
      {
        id: 'demo-card-img-2',
        spaceId: 'demo-design',
        kind: 'image',
        x: 722,
        y: 348,
        width: 230,
        height: 248,
        zIndex: 6,
        tone: 'paper',
        title: 'Color Blocks',
        content: 'Playful geometric layering on cream ground.',
        imageUrl: '/posters/color-blocks.svg',
        tags: ['color', 'geometry'],
        sourceLabel: 'Color study',
        updatedAt: now - 200000,
      },
      {
        id: 'demo-card-img-3',
        spaceId: 'demo-design',
        kind: 'image',
        x: 980,
        y: 56,
        width: 230,
        height: 266,
        zIndex: 7,
        tone: 'paper',
        title: 'Silhouette',
        content: 'Minimal contrast composition for cover ideas.',
        imageUrl: '/posters/silhouette-study.svg',
        tags: ['editorial', 'form'],
        sourceLabel: 'Reference wall',
        updatedAt: now - 150000,
      },
      {
        id: 'demo-card-img-4',
        spaceId: 'demo-design',
        kind: 'image',
        x: 980,
        y: 348,
        width: 230,
        height: 218,
        zIndex: 8,
        tone: 'paper',
        title: '3D Studio',
        content: 'Tactile ceramic blocks and floating wire composition.',
        imageUrl: '/landing/studio-3d.jpg',
        tags: ['3d', 'geometry'],
        sourceLabel: 'beRuang 3D',
        updatedAt: now - 120000,
      },
      // Styling space cards
      {
        id: 'demo-style-img',
        spaceId: 'demo-styling',
        kind: 'image',
        x: 44,
        y: 30,
        width: 228,
        height: 274,
        zIndex: 1,
        tone: 'paper',
        title: 'Silhouette proportions',
        content: 'Clean relaxed lines with bold contrast.',
        imageUrl: '/posters/silhouette-study.svg',
        tags: ['styling', 'editorial'],
        updatedAt: now - 180000,
      },
      {
        id: 'demo-style-swatch',
        spaceId: 'demo-styling',
        kind: 'swatch',
        x: 316,
        y: 40,
        width: 256,
        height: 152,
        zIndex: 2,
        tone: 'paper',
        title: 'Capsule tones',
        content: 'Warm cream base + bold cobalt pop.',
        swatches: ['#FAF7F0', '#16161A', '#2653F5', '#FFC928'],
        tags: ['styling'],
        updatedAt: now - 160000,
      },
      // Work space card
      {
        id: 'demo-work-sticky',
        spaceId: 'demo-work',
        kind: 'sticky',
        x: 48,
        y: 36,
        width: 260,
        height: 152,
        zIndex: 1,
        tone: 'cobalt',
        title: 'Weekly sprint room',
        content: 'Pin meeting notes, links, and active deliverables right beside your to-dos.',
        updatedAt: now - 140000,
      },
    ],
    drawings: [],
    commonplace: [
      {
        id: 'demo-cp-1',
        spaceId: 'demo-design',
        kind: 'quote',
        content:
          'Good design is as little design as possible. Less, but better — because it concentrates on the essential aspects.',
        reflection: 'Keep every workspace tool close without visual clutter.',
        sourceTitle: 'Ten Principles for Good Design',
        sourceAuthor: 'Dieter Rams',
        sourceMeta: 'Vitsoe Archive',
        tags: ['clarity', 'craft'],
        tone: 'marigold',
        linkedNoteId: 'demo-note-1',
        createdAt: now - 7200000,
      },
      {
        id: 'demo-cp-2',
        spaceId: 'demo-design',
        kind: 'thought',
        content:
          'Collect references in the same room where you write and sketch — half of great taste is noticing two unrelated things belong together.',
        reflection: 'Connect moodboard shots directly to project briefs.',
        sourceTitle: 'Studio Notebook',
        sourceAuthor: 'Field note',
        sourceMeta: 'Creative process',
        tags: ['process', 'moodboard'],
        tone: 'cobalt',
        createdAt: now - 4800000,
      },
      {
        id: 'demo-cp-3',
        spaceId: 'demo-styling',
        kind: 'reference',
        content: 'One vivid color accent works best when the rest of the outfit stays calm and textured.',
        sourceTitle: 'Color & Silhouette Notes',
        sourceAuthor: 'Personal archive',
        tags: ['color', 'capsule'],
        tone: 'orchid',
        linkedNoteId: 'demo-note-2',
        createdAt: now - 3600000,
      },
    ],
    connections: [
      {
        id: 'demo-conn-1',
        spaceId: 'demo-design',
        fromId: 'demo-card-sticky',
        fromType: 'canvas_item',
        toId: 'demo-card-swatch',
        toType: 'canvas_item',
        label: 'color study',
        createdAt: now - 500000,
      },
      {
        id: 'demo-conn-2',
        spaceId: 'demo-design',
        fromId: 'demo-card-swatch',
        fromType: 'canvas_item',
        toId: 'demo-card-note',
        toType: 'canvas_item',
        label: 'feeds brief',
        createdAt: now - 450000,
      },
      {
        id: 'demo-conn-3',
        spaceId: 'demo-design',
        fromId: 'demo-card-note',
        fromType: 'canvas_item',
        toId: 'demo-card-todos',
        toType: 'canvas_item',
        label: 'next actions',
        createdAt: now - 400000,
      },
      {
        id: 'demo-conn-4',
        spaceId: 'demo-design',
        fromId: 'demo-cp-1',
        fromType: 'commonplace',
        toId: 'demo-note-1',
        toType: 'note',
        label: 'inspires',
        createdAt: now - 350000,
      },
    ],
  };
}

const LiveSandboxInner: React.FC<{
  onStartFree: () => void;
  onReset: () => void;
}> = ({ onStartFree, onReset }) => {
  const { state } = useWorkspace();
  const [activeSpaceId, setActiveSpaceId] = useState<string>('demo-design');
  const [viewMode, setViewMode] = useState<ViewMode>('canvas');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [canvasTarget, setCanvasTarget] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<Spotlight | null>(null);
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
    const lists = {
      note: state.notes,
      todo: state.todos,
      commonplace: state.commonplace,
      canvas_item: state.canvasItems,
    };
    const home = spaceId ?? lists[kind].find((i) => i.id === id)?.spaceId;
    if (home) setActiveSpaceId(home);
    setCanvasTarget(kind === 'canvas_item' ? id : null);
    if (kind === 'note') {
      setSelectedNoteId(id);
      setViewMode('notes');
    } else if (kind === 'canvas_item') {
      setViewMode('canvas');
      setCanvasInteractive(true);
    } else {
      setSpotlight({ id, at: Date.now() });
      setViewMode(kind === 'todo' ? 'todos' : 'commonplace');
    }
  };

  const handleOpenNote = (noteId: string) => openItem('note', noteId);
  const handleShowCard = (cardId: string) => openItem('canvas_item', cardId, activeSpace?.id);

  return (
    <div
      className="live-demo-shell"
      onMouseLeave={() => setCanvasInteractive(false)}
    >
      {/* Real Space + Controls Bar */}
      <div className="live-demo-bar">
        <div className="live-demo-spaces" role="group" aria-label="Try spaces">
          {state.spaces.slice(0, 3).map((space) => {
            const isCurrent = activeSpace?.id === space.id;
            return (
              <button
                key={space.id}
                type="button"
                aria-pressed={isCurrent}
                className={`live-space-chip ${isCurrent ? 'is-current' : ''}`}
                onClick={() => {
                  setActiveSpaceId(space.id);
                  setSelectedNoteId(null);
                }}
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
            onClick={() => {
              onReset();
              showToast('Demo reset');
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset</span>
          </button>
          <button type="button" className="btn btn--primary btn--sm" onClick={onStartFree}>
            <span>Save your own</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Real 6-Mode View Switcher */}
      <div className="live-demo-tabs-wrap">
        <nav className="live-demo-tabs" aria-label="Live app views">
          {views.map(({ id, label }) => {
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
          <div key={`${activeSpace.id}-${viewMode}`} className="live-demo-view">
            {viewMode === 'canvas' && (
              <div className={`live-canvas-wrap ${canvasInteractive ? 'is-unlocked' : 'is-locked'}`}>
                <CanvasView
                  targetId={canvasTarget}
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
                    <span>Click to drag, draw &amp; zoom</span>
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
            {viewMode === 'notes' && (
              <NotesView
                spaceId={activeSpace.id}
                selectedNoteId={selectedNoteId}
                onSelectNote={setSelectedNoteId}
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
            {viewMode === 'commonplace' && (
              <CommonplaceView
                spaceId={activeSpace.id}
                spotlight={spotlight}
                onOpenNote={handleOpenNote}
                onJumpToCanvas={handleShowCard}
                onToast={showToast}
              />
            )}
            {viewMode === 'connections' && (
              <ConnectionsView
                compact={false}
                spaceId={activeSpace.id}
                onOpenItem={openItem}
                onToast={showToast}
              />
            )}
          </div>
        )}

        {toast && (
          <div className="live-demo-toast" role="status" aria-live="polite">
            {toast}
          </div>
        )}
      </div>
    </div>
  );
};

export const LiveProductDemo: React.FC<LiveProductDemoProps> = ({ onStartFree }) => {
  const [seedKey, setSeedKey] = useState(0);

  return (
    <LocalWorkspaceProvider
      key={seedKey}
      persist={false}
      initialState={createLandingDemoWorkspace}
    >
      <LiveSandboxInner onStartFree={onStartFree} onReset={() => setSeedKey((k) => k + 1)} />
    </LocalWorkspaceProvider>
  );
};
