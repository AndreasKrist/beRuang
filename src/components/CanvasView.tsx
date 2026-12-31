import { TitleField } from './TitleField';
import { plainTitle } from '../utils/plainTitle';
import { spaceCards } from '../utils/spaceItems';
import { copyText } from '../utils/clipboard';
import { ColorPicker } from './ColorPicker';
import { StudioSelect } from './StudioSelect';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Copy,
  Eraser,
  Film,
  GripVertical,
  ExternalLink,
  FileText,
  Highlighter,
  Image as ImageIcon,
  ImagePlus,
  Link2,
  Maximize2,
  Minus,
  MousePointer2,
  Palette,
  PenTool,
  Plus,
  Shapes,
  Sparkles,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import {
  parseBoardMeta,
  resolvePreviewFontFamily,
  type BeforeAfterMeta,
  type FontPairMeta,
  type GradientMeta,
  type IconMeta,
  type UiSnippetMeta,
} from '../utils/boardMeta';
import { notePreview } from '../utils/noteBlocks';
import { isThoughtNamed, thoughtHeadline } from '../utils/thoughtsMigration';
import { extractInlineTags, extractWikiLinkTitles, stripWikiBrackets } from '../utils/wikiLinks';
import { useWorkspace } from '../store/WorkspaceContext';
import { BOARD_KINDS } from '../utils/boardOrder';
import { clampZoom, compactStroke, dragBox, linkWire, pinchView, spotNear, worldCoordinate } from '../utils/canvasGeometry';
import { groupTodos } from '../utils/dueDates';
import { readUrl, safeHttpUrl, safeImageUrl } from '../utils/safeUrl';
import { useAddThings, usePaste } from '../utils/useAddThings';
import { captionOf, cardLabel } from '../utils/workspaceText';
import { useT, type TranslationKey } from '../i18n/translations';
import { BearPrompt } from './BearMascot';
import { LinkPreviewCard } from './LinkPreviewCard';
import { ConnectionsView } from './ConnectionsView';
import type { CanvasItem, CardTone, DrawingTool, EntityKind, ShowToast } from '../types/workspace';
import { DesignCard } from './DesignCard';
import type { DesignLink } from '../design/link';

interface CanvasViewProps {
  targetId: string | null;
  spaceId: string;
  compact?: boolean;
  initialSubView?: 'canvas' | 'map';
  initialMobileZoom?: number;
  onOpenNote: (noteId: string) => void;
  onOpenItem?: (kind: EntityKind, id: string, spaceId?: string) => void;
  onOpenDesign?: (link: DesignLink) => void;
  onTasks: () => void;
  onToast: ShowToast;
}

type CanvasMode = 'select' | 'pen' | 'highlighter' | 'eraser';

interface DragOverride {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const TONES: { id: CardTone; label: TranslationKey }[] = [
  { id: 'paper', label: 'color.white' },
  { id: 'marigold', label: 'color.marigold' },
  { id: 'vermilion', label: 'color.vermilion' },
  { id: 'cobalt', label: 'color.cobalt' },
  { id: 'mint', label: 'color.mint' },
  { id: 'orchid', label: 'color.orchid' },
];

const INK_COLORS: { id: string; label: TranslationKey; hex: string }[] = [
  { id: 'ink', label: 'color.ink', hex: '#16161A' },
  { id: 'cobalt', label: 'color.cobalt', hex: '#2653F5' },
  { id: 'vermilion', label: 'color.vermilion', hex: '#FF5626' },
  { id: 'marigold', label: 'color.marigold', hex: '#FFC928' },
  { id: 'mint', label: 'color.mint', hex: '#14B87A' },
  { id: 'orchid', label: 'color.orchid', hex: '#EC3D96' },
];

const STROKE_SIZES = [
  { label: 'S', value: 2.5 },
  { label: 'M', value: 5 },
  { label: 'L', value: 10 },
];

function pointsToSmoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0][0]} ${pts[0][1]} L ${pts[0][0] + 0.1} ${pts[0][1] + 0.1}`;
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i][0] + pts[i + 1][0]) / 2;
    const midY = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q ${pts[i][0]} ${pts[i][1]} ${midX} ${midY}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0]} ${last[1]}`;
  return d;
}

export const CanvasView: React.FC<CanvasViewProps> = ({
  spaceId, targetId, compact = false, initialSubView = 'canvas', initialMobileZoom, onOpenNote, onOpenItem, onOpenDesign, onTasks, onToast,
}) => {
  const tr = useT();
  const [subView, setSubView] = useState<'canvas' | 'map'>(initialSubView);
  const [connectSearch, setConnectSearch] = useState('');
  const {
    state,
    addCanvasItem,
    updateCanvasItem,
    deleteCanvasItem,
    addDrawing,
    deleteDrawing,
    clearSpaceDrawings,
    addConnection,
    deleteConnection,
    addTodo,
    updateTodo,
    addThought,
    updateThought,
  } = useWorkspace();

  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pan, setPan] = useState({ x: 32, y: 76 });
  const [zoom, setZoom] = useState(1);
  const [smoothZooming, setSmoothZooming] = useState(false);
  const smoothTimerRef = useRef<number | null>(null);
  const [mode, setMode] = useState<CanvasMode>('select');
  const [inkColor, setInkColor] = useState('#16161A');
  const [strokeSize, setStrokeSize] = useState(5);
  const [activeStroke, setActiveStroke] = useState<[number, number][] | null>(null);
  const [dragOverride, setDragOverride] = useState<DragOverride | null>(null);
  const erased = useRef(new Set<string>());

  const [selectedId, setSelectedId] = useState<string | null>(targetId);
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [dock, setDock] = useState<'menu' | 'note' | 'link' | null>(null);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const focusCardRef = useRef<string | null>(null);

  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  const activeStrokeRef = useRef<[number, number][] | null>(null);
  panRef.current = pan;
  zoomRef.current = zoom;

  // Escape closes popovers, connect mode, and returns to Move mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        cancelGesture();
        setDock(null);
        setConnectingFromId(null);
        setSelectedId(null);
        setMode('select');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());

  const dragRef = useRef<
    | { mode: 'pan'; pointerId: number; startX: number; startY: number; origX: number; origY: number }
    | { mode: 'move'; pointerId: number; item: CanvasItem; startX: number; startY: number;
        started?: boolean; field?: HTMLElement | null }
    | { mode: 'resize'; pointerId: number; item: CanvasItem; startX: number; startY: number }
    | { mode: 'draw' | 'erase'; pointerId: number }
    | null
  >(null);

  const cancelGesture = useCallback(() => {
    pointersRef.current.clear();
    dragRef.current = null;
    activeStrokeRef.current = null;
    setActiveStroke(null);
    setDragOverride(null);
  }, []);

  useEffect(() => {
    window.addEventListener('blur', cancelGesture);
    return () => {
      window.removeEventListener('blur', cancelGesture);
      if (smoothTimerRef.current) window.clearTimeout(smoothTimerRef.current);
    };
  }, [cancelGesture]);

  const spaceItems = useMemo(() => {
    return spaceCards(state, spaceId)
      .map((item) =>
        dragOverride && dragOverride.id === item.id
          ? {
              ...item,
              x: dragOverride.x,
              y: dragOverride.y,
              width: dragOverride.width,
              height: dragOverride.height,
            }
          : item
      );
  }, [state.canvasItems, spaceId, dragOverride]);

  // The view remounts per space. Wait for newly pinned cards to arrive, then
  // frame the target once so subsequent live edits never move the viewport.
  const framed = useRef(false);
  const mapTarget = useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const stage = stageRef.current;
    if (framed.current || !stage) return;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    const requested = mapTarget.current ?? targetId;
    const target = requested ? spaceItems.find((item) => item.id === requested) : null;
    if (requested && !target) return;
    mapTarget.current = null;
    framed.current = true;
    const inView = spaceItems.some((c) =>
      c.x + c.width + 32 > 0 && c.x + 32 < width && c.y + c.height + 76 > 72 && c.y + 76 < height - 76);
    if (!spaceItems.length || (!target && width > 640 && inView)) return;

    const card = target ?? spaceItems.reduce((a, b) => a.x + a.y <= b.x + b.y ? a : b);
    const availableHeight = Math.max(120, height - 180);
    const preview = !target && width <= 640 && initialMobileZoom !== undefined;
    const scale = clampZoom(Math.min(preview ? initialMobileZoom : 1, (width - 40) / card.width, availableHeight / card.height));
    // Leave room for the neighboring column in a compact preview.
    const left = preview && spaceItems.length > 1
      ? Math.max(22, (width - 2 * card.width * scale - 24) / 2)
      : (width - card.width * scale) / 2;
    const top = target ? Math.max(92, (height - card.height * scale) / 2) : 92;
    setZoom(scale);
    setPan({ x: left - card.x * scale, y: top - card.y * scale });
  }, [targetId, spaceItems, initialMobileZoom, subView]);

  const spaceDrawings = useMemo(
    () => state.drawings.filter((d) => d.spaceId === spaceId),
    [state.drawings, spaceId]
  );

  const spaceThoughts = useMemo(
    () => (state.thoughts ?? []).filter((t) => t.spaceId === spaceId),
    [state.thoughts, spaceId]
  );

  const spaceTodos = useMemo(
    () => state.todos.filter((t) => t.spaceId === spaceId),
    [state.todos, spaceId]
  );

  const wireLabel = (conn: { label?: string }) =>
    !conn.label || conn.label === 'linked' ? tr('map.linkedChip') : conn.label;

  const canvasConnections = useMemo(() => {
    const itemIds = new Set(spaceItems.map((i) => i.id));
    const thoughtToCardId = new Map<string, string>();
    for (const item of spaceItems) {
      if (item.kind === 'note_ref' && item.refNoteId && !thoughtToCardId.has(item.refNoteId)) {
        thoughtToCardId.set(item.refNoteId, item.id);
      }
    }
    const resolveToCard = (id: string) => (itemIds.has(id) ? id : thoughtToCardId.get(id));
    const seen = new Set<string>();
    const out: typeof state.connections = [];
    for (const c of state.connections) {
      const fromId = resolveToCard(c.fromId);
      const toId = resolveToCard(c.toId);
      if (!fromId || !toId || fromId === toId) continue;
      const key = fromId < toId ? `${fromId}|${toId}` : `${toId}|${fromId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...c, fromId, toId });
    }
    return out;
  }, [state.connections, spaceItems]);

  // `height` is only a minimum: photos and long text draw taller cards. Links need the real size.
  const [drawnHeights, setDrawnHeights] = useState<Record<string, number>>({});
  const linkedIds = useMemo(
    () => [...new Set(canvasConnections.flatMap((c) => [c.fromId, c.toId]))].sort().join('|'),
    [canvasConnections]
  );
  React.useLayoutEffect(() => {
    if (!linkedIds || typeof ResizeObserver === 'undefined') return;
    const idByElement = new Map<Element, string>();
    const observer = new ResizeObserver((entries) => {
      setDrawnHeights((prev) => {
        const changed = entries
          .map(({ target }) => [idByElement.get(target) ?? '', (target as HTMLElement).offsetHeight] as const)
          .filter(([id, height]) => height > 0 && prev[id] !== height);
        return changed.length ? { ...prev, ...Object.fromEntries(changed) } : prev;
      });
    });
    for (const id of linkedIds.split('|')) {
      const card = document.getElementById(`item-${id}`);
      if (!card) continue;
      idByElement.set(card, id);
      observer.observe(card);
    }
    return () => observer.disconnect();
  }, [linkedIds]);
  const drawnBox = (item: CanvasItem) => ({
    x: item.x,
    y: item.y,
    width: item.width,
    height: Math.max(item.height, drawnHeights[item.id] ?? 0),
  });

  const screenToWorld = useCallback((clientX: number, clientY: number): [number, number] => {
    const rect = stageRef.current?.getBoundingClientRect();
    const sx = clientX - (rect?.left ?? 0);
    const sy = clientY - (rect?.top ?? 0);
    const wx = worldCoordinate((sx - panRef.current.x) / zoomRef.current);
    const wy = worldCoordinate((sy - panRef.current.y) / zoomRef.current);
    return [wx, wy];
  }, []);

  /** Synchronously updates refs + state with floating-point precision for buttery gentle zoom */
  const applyGentleZoom = useCallback(
    (nextZoomRaw: number, anchorX?: number, anchorY?: number, animated = false) => {
      const rect = stageRef.current?.getBoundingClientRect();
      const cx = anchorX ?? (rect ? rect.width / 2 : 480);
      const cy = anchorY ?? (rect ? rect.height / 2 : 320);

      const prevZoom = zoomRef.current;
      const nextZoom = clampZoom(nextZoomRaw);
      if (nextZoom === prevZoom) return;

      if (animated) {
        setSmoothZooming(true);
        if (smoothTimerRef.current) window.clearTimeout(smoothTimerRef.current);
        smoothTimerRef.current = window.setTimeout(() => setSmoothZooming(false), 240);
      } else {
        setSmoothZooming(false);
      }

      const ratio = nextZoom / prevZoom;
      const nextPan = {
        x: cx - (cx - panRef.current.x) * ratio,
        y: cy - (cy - panRef.current.y) * ratio,
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setPan(nextPan);
      setZoom(nextZoom);
    },
    []
  );

  const commitActiveStroke = useCallback(() => {
    const pts = activeStrokeRef.current;
    if (pts && pts.length > 0 && (mode === 'pen' || mode === 'highlighter')) {
      addDrawing({
        spaceId,
        tool: mode as DrawingTool,
        color: inkColor,
        size: mode === 'highlighter' ? strokeSize * 3.2 : strokeSize,
        points: compactStroke(pts),
      });
    }
    activeStrokeRef.current = null;
    setActiveStroke(null);
  }, [addDrawing, inkColor, mode, spaceId, strokeSize]);

  const bringToFront = useCallback(
    (item: CanvasItem) => {
      const maxZ = spaceItems.reduce((m, c) => Math.max(m, c.zIndex), 0);
      if (item.zIndex < maxZ) {
        updateCanvasItem({ ...item, zIndex: maxZ + 1 });
      }
    },
    [spaceItems, updateCanvasItem]
  );

  const liveCardLabel = useCallback(
    (item: CanvasItem) => {
      if (item.refNoteId) {
        const linked = (state.thoughts ?? []).find((t) => t.id === item.refNoteId);
        if (linked) return thoughtHeadline(linked);
      }
      return stripWikiBrackets(cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard')));
    },
    [state.thoughts, tr]
  );

  const getViewportCenter = useCallback((width: number, height: number, extraBoxes: Array<{ x: number; y: number; width: number; height: number }> = []) => {
    const rect = stageRef.current?.getBoundingClientRect();
    const stageW = rect?.width ?? 840;
    const stageH = rect?.height ?? 600;
    const TOP_HUD_CLEARANCE = 88;
    const BOTTOM_HUD_CLEARANCE = 84;
    const cx = stageW / 2;
    const cy = TOP_HUD_CLEARANCE + Math.max(120, stageH - TOP_HUD_CLEARANCE - BOTTOM_HUD_CLEARANCE) / 2;
    const zoomNow = zoomRef.current;

    // Virtual blocker covering the top HUD strip (Canvas|Map switch, draw tools, zoom controls)
    // so new and converted cards never land behind floating controls.
    const minWorldY = (TOP_HUD_CLEARANCE - panRef.current.y) / zoomNow;
    const hudBlocker = {
      x: -20000,
      y: minWorldY - 4000,
      width: 40000,
      height: 4000,
    };

    // Use real rendered card heights so tall cards (e.g. Tasks/Photos) are never covered.
    const existingBoxes = spaceItems.map((item) => {
      const domH = document.getElementById('item-' + item.id)?.offsetHeight;
      return { x: item.x, y: item.y, width: item.width, height: Math.max(item.height, domH ?? item.height) };
    });

    const targetX = (cx - panRef.current.x) / zoomNow - width / 2;
    const targetY = Math.max(minWorldY + 12, (cy - panRef.current.y) / zoomNow - height / 2);

    const { x, y } = spotNear([...existingBoxes, ...extraBoxes, hudBlocker], {
      x: targetX,
      y: targetY,
      width,
      height,
    });
    // Leave the view alone when the new card is already visible, readable, and clear of HUD controls.
    const left = x * zoomNow + panRef.current.x;
    const top = y * zoomNow + panRef.current.y;
    if (
      zoomNow >= 0.6 &&
      left >= 16 &&
      top >= TOP_HUD_CLEARANCE &&
      left + width * zoomNow <= stageW - 16 &&
      top + height * zoomNow <= stageH - BOTTOM_HUD_CLEARANCE
    ) {
      return { x, y };
    }
    const scale = clampZoom(Math.min(1, (stageW - 36) / width, Math.max(130, stageH - TOP_HUD_CLEARANCE - BOTTOM_HUD_CLEARANCE) / height));
    zoomRef.current = scale;
    const nextPanY = Math.min(
      cy - (y + height / 2) * scale,
      TOP_HUD_CLEARANCE - y * scale
    );
    panRef.current = { x: cx - (x + width / 2) * scale, y: Math.max(TOP_HUD_CLEARANCE - y * scale, nextPanY) };
    setZoom(scale);
    setPan(panRef.current);
    return { x, y };
  }, [spaceItems]);

  // Smooth non-passive wheel zoom (multiplicative gentle damping) & panning
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      const target = e.target;
      if (target instanceof HTMLTextAreaElement && target.scrollHeight > target.clientHeight && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (dragRef.current) return;
      const mult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
      const dx = e.deltaX * mult;
      const dy = e.deltaY * mult;

      if (e.ctrlKey || e.metaKey) {
        // Goldilocks smooth zoom: responsive yet calm (capped at 6.5% per tick)
        const factor = Math.exp(Math.max(-0.065, Math.min(0.065, -dy * 0.0028)));
        const rect = el.getBoundingClientRect();
        applyGentleZoom(zoomRef.current * factor, e.clientX - rect.left, e.clientY - rect.top);
      } else {
        const nextPan = {
          x: panRef.current.x - dx * 0.85,
          y: panRef.current.y - dy * 0.85,
        };
        panRef.current = nextPan;
        setPan(nextPan);
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyGentleZoom]);

  const eraseAt = useCallback((x: number, y: number) => {
    const path = document.elementFromPoint(x, y);
    const id = path?.getAttribute('data-stroke-id');
    if (!id || !stageRef.current?.contains(path) || erased.current.has(id)) return;
    erased.current.add(id);
    deleteDrawing(id);
  }, [deleteDrawing]);

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      const pointers = pointersRef.current;
      const previous = pointers.get(e.pointerId);
      if (!previous) return;
      const next = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, next);
      if (pointers.size > 1) {
        if (pointers.size !== 2) return;
        const other = Array.from(pointers.values()).find((p) => p !== next)!;
        const rect = stageRef.current!.getBoundingClientRect();
        const local = (p: typeof next) => ({ x: p.x - rect.left, y: p.y - rect.top });
        const view = pinchView(panRef.current, zoomRef.current, local(previous), local(next), local(other));
        zoomRef.current = view.zoom;
        panRef.current = view.pan;
        setZoom(view.zoom);
        setPan(view.pan);
        return;
      }

      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (drag.mode === 'erase') {
        eraseAt(e.clientX, e.clientY);
      } else if (drag.mode === 'draw') {
        const pt = screenToWorld(e.clientX, e.clientY);
        const points = activeStrokeRef.current ?? [];
        const last = points[points.length - 1];
        if (last && Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 2.2) return;
        activeStrokeRef.current = [...points, pt];
        setActiveStroke(activeStrokeRef.current);
      } else if (drag.mode === 'pan') {
        panRef.current = {
          x: drag.origX + e.clientX - drag.startX,
          y: drag.origY + e.clientY - drag.startY,
        };
        setPan(panRef.current);
      } else if (drag.mode === 'move' || drag.mode === 'resize') {
        if (drag.mode === 'move' && !drag.started) {
          // A shaky click should never move a card.
          if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return;
          drag.started = true;
          drag.field?.blur();
          window.getSelection()?.removeAllRanges();
        }
        setDragOverride(dragBox(drag, e, zoomRef.current));
      }
    },
    [eraseAt, screenToWorld]
  );

  const handlePointerUp = useCallback(
    (e: PointerEvent) => {
      const pointers = pointersRef.current;
      if (!pointers.delete(e.pointerId)) return;
      if (pointers.size === 1) {
        const [pointerId, point] = Array.from(pointers.entries())[0];
        dragRef.current = {
          mode: 'pan', pointerId, startX: point.x, startY: point.y,
          origX: panRef.current.x, origY: panRef.current.y,
        };
        return;
      }
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragRef.current = null;
      if (drag.mode === 'draw') {
        commitActiveStroke();
      } else if (drag.mode === 'move' || drag.mode === 'resize') {
        if (drag.mode === 'move' && !drag.started) return;
        // A fast release can arrive before React renders the last pointermove.
        const box = dragBox(drag, e, zoomRef.current);
        const current = state.canvasItems.find((item) => item.id === box.id);
        if (current && (drag.startX !== e.clientX || drag.startY !== e.clientY)) {
          updateCanvasItem({ ...current, ...box });
        }
        setDragOverride(null);
      }
    },
    [commitActiveStroke, updateCanvasItem, state.canvasItems]
  );

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', cancelGesture);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', cancelGesture);
    };
  }, [handlePointerMove, handlePointerUp, cancelGesture]);

  // Capture phase tracks 2-finger pinch even when fingers start on top of cards
  const handleStagePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.canvas-hud-stop')) return;
    if (e.button !== 0) return;
    setSmoothZooming(false);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size >= 2) {
      // Switching to pinch must not create a dot or persist half a drag.
      dragRef.current = null;
      activeStrokeRef.current = null;
      setActiveStroke(null);
      setDragOverride(null);
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || pointersRef.current.size >= 2) return;
    if ((e.target as HTMLElement).closest('.canvas-hud-stop')) return;

    if (mode === 'eraser') {
      erased.current.clear();
      dragRef.current = { mode: 'erase', pointerId: e.pointerId };
      eraseAt(e.clientX, e.clientY);
      return;
    }

    if (mode === 'pen' || mode === 'highlighter') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      const pt = screenToWorld(e.clientX, e.clientY);
      activeStrokeRef.current = [pt];
      setActiveStroke(activeStrokeRef.current);
      dragRef.current = { mode: 'draw', pointerId: e.pointerId };
      return;
    }

    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.canvasBg) return;
    setSelectedId(null);
    // Keep connectingFromId active while panning so phone users can pan to off-screen cards!
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = {
      mode: 'pan',
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: panRef.current.x,
      origY: panRef.current.y,
    };
  };

  const handleFitView = () => {
    if (!spaceItems.length && !spaceDrawings.length) {
      setPan({ x: 32, y: 76 });
      setZoom(1);
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const include = (x: number, y: number, w: number, h: number) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    };
    const cards = stageRef.current?.querySelectorAll<HTMLElement>('.canvas-card');
    spaceItems.forEach((item, index) => {
      include(item.x, item.y, item.width, cards?.[index]?.offsetHeight ?? item.height);
    });
    for (const stroke of spaceDrawings) {
      for (const [x, y] of stroke.points) {
        include(x - stroke.size / 2, y - stroke.size / 2, stroke.size, stroke.size);
      }
    }
    if (!Number.isFinite(minX)) return;
    const rect = stageRef.current?.getBoundingClientRect();
    const topPad = 86;
    const bottomPad = 86;
    const viewW = Math.max(1, (rect?.width ?? 900) - 44);
    const viewH = Math.max(1, (rect?.height ?? 620) - topPad - bottomPad);
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);

    const fitZoom = clampZoom(Math.min(1, viewW / contentW, viewH / contentH));
    const nextPan = {
      x: Math.round(((rect?.width ?? 900) - contentW * fitZoom) / 2 - minX * fitZoom),
      y: Math.round(topPad + (viewH - contentH * fitZoom) / 2 - minY * fitZoom),
    };
    setSmoothZooming(true);
    if (smoothTimerRef.current) window.clearTimeout(smoothTimerRef.current);
    smoothTimerRef.current = window.setTimeout(() => setSmoothZooming(false), 260);
    zoomRef.current = fitZoom;
    panRef.current = nextPan;
    setZoom(fitZoom);
    setPan(nextPan);
  };

  const handleUndoStroke = () => {
    if (spaceDrawings.length === 0) return;
    const latest = spaceDrawings[spaceDrawings.length - 1];
    deleteDrawing(latest.id);
  };

  const handleAddSticky = (content = '', at?: { x: number; y: number }) => {
    setDock(null);
    setMode('select');
    const item = addCanvasItem({
      spaceId,
      kind: 'sticky',
      ...(at ?? getViewportCenter(260, 170)),
      width: 260,
      height: 170,
      tone: 'marigold',
      title: '',
      content,
    });
    setSelectedId(item.id);
    if (!content) focusCardRef.current = item.id;
  };

  // A new sticky is ready to type in as soon as it appears.
  React.useLayoutEffect(() => {
    const id = focusCardRef.current;
    const field = id && document.getElementById('item-' + id)?.querySelector('textarea');
    if (!field) return;
    focusCardRef.current = null;
    field.focus({ preventScroll: true });
  }, [spaceItems]);

  const { busy, addPhotos, addLink } = useAddThings(spaceId, (width, height, placed) => {
    return getViewportCenter(width, height, placed);
  }, onToast);

  const handlePhotos = async (files: Iterable<File>) => {
    setDock(null);
    const added = await addPhotos(files);
    if (!added.length) return;
    setMode('select');
    setSelectedId(added[added.length - 1].id);
  };

  usePaste(handlePhotos, (text) => {
    if (readUrl(text)) void addLink(text).then((card) => card && setSelectedId(card.id));
    else handleAddSticky(text.slice(0, 5000));
  });

  const handleDeleteCard = (item: CanvasItem) => {
    setConnectingFromId(null);
    setSelectedId(null);
    onToast(tr('toast.deletedNamed', { name: liveCardLabel(item) }), deleteCanvasItem(item.id));
  };

  const deleteSelected = useRef(() => {});
  deleteSelected.current = () => {
    const item = spaceItems.find((c) => c.id === selectedId);
    if (item && mode === 'select') handleDeleteCard(item);
  };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      if ((e.target as Element).closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
      deleteSelected.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAddSwatch = () => {
    setDock(null);
    setMode('select');
    const pos = getViewportCenter(332, 196);
    const item = addCanvasItem({
      spaceId,
      kind: 'swatch',
      x: pos.x,
      y: pos.y,
      width: 332,
      height: 196,
      tone: 'paper',
      title: tr('board.myColors'),
      content: '',
      swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
      tags: [],
    });
    setSelectedId(item.id);
  };

  const handleAddTodoCard = () => {
    setDock(null);
    setMode('select');
    const pos = getViewportCenter(296, 210);
    const item = addCanvasItem({
      spaceId,
      kind: 'todo_list',
      x: pos.x,
      y: pos.y,
      width: 296,
      height: 210,
      tone: 'mint',
      title: tr('tasks.title'),
      content: '',
    });
    setSelectedId(item.id);
  };

  const handleAddNoteCard = (thoughtId?: string) => {
    setMode('select');
    const pos = getViewportCenter(300, 196);
    let thought = (state.thoughts ?? []).find((t) => t.id === thoughtId);
    if (!thought) {
      thought = addThought(spaceId, { title: '', body: '' });
    }
    const item = addCanvasItem({
      spaceId,
      kind: 'note_ref',
      x: pos.x,
      y: pos.y,
      width: 300,
      height: 196,
      tone: 'cobalt',
      title: thoughtHeadline(thought),
      content: '',
      refNoteId: thought.id,
    });
    setSelectedId(item.id);
    setDock(null);
  };

  const handleAddLinkCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const card = await addLink(linkUrlInput);
    if (!card) return;
    setMode('select');
    setSelectedId(card.id);
    setLinkUrlInput('');
    setDock(null);
  };

  const handleStickyToThought = (item: CanvasItem) => {
    const body = item.content.trim();
    const title = item.title.trim();
    const created = addThought(spaceId, { title, body: body || title });
    const topScreen = item.y * zoomRef.current + panRef.current.y;
    const safeY = topScreen < 88 ? worldCoordinate((92 - panRef.current.y) / zoomRef.current) : item.y;
    updateCanvasItem({
      ...item,
      y: safeY,
      kind: 'note_ref',
      refNoteId: created.id,
      title: thoughtHeadline(created),
      content: '',
      tone: item.tone === 'marigold' ? 'cobalt' : item.tone,
    });
    onToast(tr('toast.stickyToThought'), () => onOpenNote(created.id), tr('settings.openImage'));
  };

  const handleCardConnectClick = (item: CanvasItem) => {
    if (!connectingFromId) {
      setConnectingFromId(item.id);
      setConnectSearch('');
      setSelectedId(item.id);
      return;
    }
    if (connectingFromId === item.id) {
      setConnectingFromId(null);
      return;
    }
    if (canvasConnections.some((c) =>
      (c.fromId === connectingFromId && c.toId === item.id) ||
      (c.toId === connectingFromId && c.fromId === item.id)
    )) {
      setConnectingFromId(null);
      onToast(tr('toast.alreadyLinked'));
      return;
    }
    addConnection(spaceId, connectingFromId, 'canvas_item', item.id, 'canvas_item', 'linked');
    setConnectingFromId(null);
    setConnectSearch('');
    onToast(tr('toast.linked'));
  };

  const handleSwatchEdit = (item: CanvasItem, idx: number, color: string) => {
    const next = [...(item.swatches ?? [])];
    next[idx] = color;
    updateCanvasItem({ ...item, swatches: next });
  };

  // Cards move from anywhere on them except interactive inputs/buttons so typing always works.
  const startMove = (e: React.PointerEvent<HTMLElement>, item: CanvasItem) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, select, label, input, textarea')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode: 'move', pointerId: e.pointerId, item, startX: e.clientX, startY: e.clientY, field: null,
    };
  };

  const taskGroups = groupTodos(spaceTodos);
  const openTasks = [...taskGroups.late, ...taskGroups.today, ...taskGroups.soon, ...taskGroups.anytime];

  const isDrawingMode = mode === 'pen' || mode === 'highlighter' || mode === 'eraser';

  const handleMapOpenItem = (kind: EntityKind, id: string) => {
    if (kind === 'canvas_item') {
      mapTarget.current = id;
      framed.current = false;
      setSubView('canvas');
      setSelectedId(id);
      return;
    }
    if (onOpenItem) onOpenItem(kind, id, spaceId);
    else if (kind === 'thought' || kind === 'note' || kind === 'commonplace') onOpenNote(id);
    else if (kind === 'todo') onTasks();
  };

  return (
    <section
      className="canvas-shell" data-subview={subView}
      aria-label={tr('nav.canvas')}
      onPointerDownCapture={(e) => {
        if (dock && !(e.target as Element).closest('.canvas-dock-wrap')) setDock(null);
      }}
    >
      {/* Canvas | Map switcher (never moves canvas cards) */}
      <div className="canvas-view-toggle canvas-hud-stop" role="group" aria-label={tr('aria.canvasOrMap')}>
        <button
          type="button"
          className={`filter-tab ${subView === 'canvas' ? 'is-active' : ''}`}
          aria-pressed={subView === 'canvas'}
          title={tr('canvas.freeHint')}
          onClick={() => setSubView('canvas')}
        >
          {tr('canvas.free')}
        </button>
        <button
          type="button"
          className={`filter-tab ${subView === 'map' ? 'is-active' : ''}`}
          aria-pressed={subView === 'map'}
          title={tr('canvas.mapHint')}
          onClick={() => { setConnectingFromId(null); setDock(null); setSubView('map'); }}
        >
          {tr('nav.map')}
        </button>
      </div>

      {subView === 'map' ? (
        <div className="canvas-embedded-map">
          <ConnectionsView
            compact={compact}
            spaceId={spaceId}
            onOpenItem={handleMapOpenItem}
            onToast={onToast}
          />
        </div>
      ) : (
      <>
      <div
        ref={stageRef}
        className={`canvas-stage canvas-stage--${mode}`}
        data-canvas-bg="true"
        onPointerDownCapture={handleStagePointerDownCapture}
        onPointerDown={handleStagePointerDown}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handlePhotos(Array.from(e.dataTransfer.files));
        }}
        onDoubleClick={(e) => {
          if (mode !== 'select' || connectingFromId || !(e.target as HTMLElement).dataset.canvasBg) return;
          const [x, y] = screenToWorld(e.clientX, e.clientY);
          handleAddSticky('', { x: worldCoordinate(x - 130), y: worldCoordinate(y - 24) });
        }}
      >
        <div
          className={`canvas-world ${smoothZooming ? 'is-smooth-zoom' : ''}`}
          data-canvas-bg="true"
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          }}
        >
          {/* SVG Connection Lines */}
          <svg className="canvas-wires" aria-hidden="true">
            {canvasConnections.map((conn) => {
              const from = spaceItems.find((i) => i.id === conn.fromId);
              const to = spaceItems.find((i) => i.id === conn.toId);
              if (!from || !to) return null;
              const { x1, y1, cx, cy, x2, y2 } = linkWire(drawnBox(from), drawnBox(to), wireLabel(conn));
              const path = `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;

              return (
                <g key={conn.id}>
                  <path d={path} className="canvas-wire-path" />
                  <circle cx={x1} cy={y1} r="4" className="canvas-wire-dot" />
                  <circle cx={x2} cy={y2} r="4" className="canvas-wire-dot" />
                </g>
              );
            })}
          </svg>

          {/* Freehand Drawing Layer (rendered BEFORE cards so strokes stay cleanly behind cards even after reload) */}
          <svg
            className={`canvas-draw-layer ${mode === 'eraser' ? 'is-erasing' : ''}`}
            aria-label={tr('aria.freehandLayer')}
          >
            {spaceDrawings.map((stroke) => {
              const d = pointsToSmoothPath(stroke.points);
              return (
                <g key={stroke.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke.color.toLowerCase() === '#16161a' ? 'var(--color-ink)' : stroke.color}
                    strokeWidth={stroke.size}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeOpacity={stroke.tool === 'highlighter' ? 0.34 : 1}
                  />
                  {mode === 'eraser' && (
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={Math.max(20, stroke.size + 14)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="draw-stroke-erasable"
                      data-stroke-id={stroke.id}
                    />
                  )}
                </g>
              );
            })}
            {activeStroke && activeStroke.length > 0 && (
              <path
                d={pointsToSmoothPath(activeStroke)}
                fill="none"
                stroke={inkColor === '#16161A' ? 'var(--color-ink)' : inkColor}
                strokeWidth={mode === 'highlighter' ? strokeSize * 3.2 : strokeSize}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={mode === 'highlighter' ? 0.34 : 1}
              />
            )}
          </svg>

          {/* Canvas Cards */}
          {spaceItems.map((item) => {
            const isSelected = selectedId === item.id;
            const isDraggingThis = dragOverride?.id === item.id;
            const isConnectingSource = connectingFromId === item.id;
            const linkedThought = item.refNoteId
              ? (state.thoughts ?? []).find((t) => t.id === item.refNoteId)
              : undefined;
            const preview = linkedThought && notePreview(linkedThought.body || '');

            return (
              <article
                key={item.id}
                id={'item-' + item.id}
                className={`canvas-card canvas-card--${item.tone} ${
                  isSelected ? 'is-selected' : ''
                } ${isDraggingThis ? 'is-dragging' : ''} ${
                  isConnectingSource ? 'is-connecting' : ''
                } ${isDrawingMode ? 'is-draw-passthrough' : ''}`}
                style={{
                  transform: `translate3d(${item.x}px, ${item.y}px, 0)`,
                  width: `${item.width}px`,
                  minHeight: `${item.height}px`,
                  zIndex: isDraggingThis || (isSelected && !isDrawingMode) ? 780 : Math.max(2, Math.min(760, item.zIndex)),
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || isDrawingMode || pointersRef.current.size >= 2) return;
                  e.stopPropagation();
                  if (connectingFromId) return;
                  setSelectedId(item.id);
                  bringToFront(item);
                  startMove(e, item);
                }}
                onDoubleClick={() => {
                  if (isDrawingMode) return;
                  if (item.kind === 'note_ref' && item.refNoteId) {
                    onOpenNote(item.refNoteId);
                  }
                }}
              >
                {connectingFromId && !isConnectingSource && (
                  <button
                    type="button"
                    className="card-connect-target"
                    aria-label={tr('aria.linkTo', { name: liveCardLabel(item) })}
                    onClick={() => handleCardConnectClick(item)}
                  />
                )}
                <header className="canvas-card__head">
                  <span className="card-grip" title={tr('aria.dragCard')} aria-hidden="true">
                    <GripVertical size={18} />
                  </span>
                  <TitleField
                    className="canvas-card__title"
                    maxLength={200}
                    value={linkedThought ? linkedThought.title ?? '' : item.title}
                    placeholder={
                      linkedThought
                        ? thoughtHeadline(linkedThought)
                        : item.kind === 'image'
                          ? tr('board.photoTitle')
                          : tr('canvas.titlePlaceholder')
                    }
                    title={
                      linkedThought
                        ? thoughtHeadline(linkedThought)
                        : plainTitle(item.title) || (item.kind === 'image' ? tr('board.photoTitle') : '')
                    }
                    aria-label={tr('aria.cardTitle')}
                    onChange={(e) => {
                      if (linkedThought) {
                        updateThought({ ...linkedThought, title: e.target.value });
                      } else {
                        updateCanvasItem({ ...item, title: e.target.value });
                      }
                    }}
                  />
                  <div className="canvas-card__actions">
                    {item.kind === 'sticky' && (
                      <button
                        type="button"
                        className="icon-btn"
                        title={tr('aria.turnIntoThought')}
                        aria-label={tr('aria.turnIntoThought')}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStickyToThought(item);
                        }}
                      >
                        <FileText size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`icon-btn ${isConnectingSource ? 'is-active' : ''}`}
                      title={tr('aria.linkToCard')}
                      aria-label={tr('aria.linkToCard')}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCardConnectClick(item);
                      }}
                    >
                      <Link2 size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      title={tr('aria.deleteCard')}
                      aria-label={tr('aria.deleteCard')}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCard(item);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </header>

                <div className="canvas-card__body">
                  {BOARD_KINDS.has(item.kind) && (
                    <span className="canvas-card__board" title={tr('canvas.onBoardHint')}><ImageIcon size={11} aria-hidden="true" />{tr('canvas.onBoard')}</span>
                  )}
                  {item.kind === 'sticky' && (
                    <textarea
                      className="canvas-sticky-input"
                      value={item.content}
                      aria-label={tr('aria.stickyText')}
                      maxLength={5000}
                      placeholder={tr('canvas.writeAnything')}
                      onChange={(e) => updateCanvasItem({ ...item, content: e.target.value })}
                    />
                  )}

                  {item.kind === 'design' && <DesignCard item={item} onOpen={onOpenDesign} />}
                  {item.kind === 'image' && (
                    <div className="canvas-image-block">
                      {safeImageUrl(item.imageUrl) ? (
                        <img
                          src={safeImageUrl(item.imageUrl)}
                          alt={item.title}
                          className="canvas-image-block__img"
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          draggable={false}
                        />
                      ) : (
                        <div className="canvas-image-block__empty">{tr('canvas.photoGone')}</div>
                      )}
                      <input
                        type="text"
                        autoComplete="off"
                        className="canvas-caption-input"
                        value={captionOf(item)}
                        aria-label={tr('aria.photoNote')}
                        placeholder={tr('canvas.addNotePlaceholder')}
                        onChange={(e) => updateCanvasItem({ ...item, content: e.target.value })}
                      />
                    </div>
                  )}

                  {item.kind === 'swatch' && (
                    <div className="canvas-swatch-block">
                      <div className="swatch-row">
                        {(item.swatches ?? []).map((hex, idx) => (
                          <div key={`${item.id}-sw-${idx}`} className="swatch-chip">
                            <button
                              type="button"
                              className="swatch-chip__color"
                              style={{ backgroundColor: hex }}
                              title={tr('aria.copyColor', { hex })}
                              aria-label={tr('aria.copyColor', { hex })}
                              onClick={() => {
                                void copyText(hex, tr('board.copiedColor', { hex }), onToast);
                              }}
                            />
                            <label className="swatch-chip__code">
                              <ColorPicker
                                value={hex}
                                aria-label={tr('aria.editColor', { number: idx + 1 })}
                                onChange={next => handleSwatchEdit(item, idx, next)}
                              />
                              <span>{hex.toUpperCase()}</span>
                            </label>
                          </div>
                        ))}
                      </div>
                      <input
                        type="text"
                        autoComplete="off"
                        className="canvas-caption-input"
                        value={item.content}
                        aria-label={tr('aria.colorNote')}
                        placeholder={tr('canvas.addNotePlaceholder')}
                        onChange={(e) => updateCanvasItem({ ...item, content: e.target.value })}
                      />
                    </div>
                  )}

                  {item.kind === 'note_ref' && (
                    <div className="canvas-noteref-block">
                      {linkedThought ? (
                        <>
                          <textarea
                            className="canvas-sticky-input canvas-thought-input"
                            aria-label={tr('aria.thoughtText')}
                            maxLength={50000}
                            placeholder={tr('canvas.writeThoughtPlaceholder')}
                            value={linkedThought.body}
                            onChange={(e) => updateThought({ ...linkedThought, body: e.target.value, needsThought: false })}
                            onBlur={(e) => {
                              const val = e.currentTarget.value;
                              const inlineTags = extractInlineTags(val);
                              const missingTags = inlineTags.filter((tg) => !linkedThought.tags.includes(tg));
                              if (missingTags.length > 0 && linkedThought.tags.length < 20) {
                                updateThought({
                                  ...linkedThought,
                                  tags: Array.from(new Set([...linkedThought.tags, ...missingTags])).slice(0, 20),
                                });
                              }
                              for (const targetTitle of extractWikiLinkTitles(val)) {
                                const needle = targetTitle.toLowerCase();
                                let target = (state.thoughts ?? []).find(
                                  (t) =>
                                    t.id !== linkedThought.id &&
                                    isThoughtNamed(t, needle)
                                );
                                if (!target) {
                                  target = addThought(spaceId, { title: targetTitle, body: '' });
                                }
                                addConnection(spaceId, linkedThought.id, 'thought', target.id, 'thought', 'linked');
                              }
                            }}
                          />
                          {linkedThought.passage && (
                            <p className="canvas-thought-passage">“{linkedThought.passage.slice(0, 90)}”</p>
                          )}
                          {preview && preview.total > 0 && (
                            <span className="note-progress">{tr('canvas.checkedOf', { done: preview.done, total: preview.total })}</span>
                          )}
                          <button
                            type="button"
                            className="inline-action-btn"
                            onClick={() => onOpenNote(linkedThought.id)}
                          >
                            <FileText size={14} />
                            <span>{tr('canvas.openThought')}</span>
                          </button>
                        </>
                      ) : (
                        <p className="canvas-noteref-excerpt">{tr('canvas.thoughtGone')}</p>
                      )}
                    </div>
                  )}

                  {item.kind === 'todo_list' && (
                    <div className="canvas-todo-block">
                      {openTasks.length === 0 ? (
                        <p className="canvas-noteref-excerpt">{spaceTodos.length ? tr('canvas.allDone') : tr('canvas.noTasks')}</p>
                      ) : (
                        <ul className="canvas-todo-list">
                          {openTasks.slice(0, 6).map((todo) => (
                            <li key={todo.id}>
                              <label className="canvas-todo-row">
                                <input
                                  type="checkbox"
                                  checked={false}
                                  onChange={() => {
                                    updateTodo({ ...todo, done: true });
                                    onToast(tr('toast.done'), () => updateTodo({ ...todo, done: false }));
                                  }}
                                />
                                <span>{plainTitle(todo.title)}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      )}
                      <form onSubmit={(e) => {
                        e.preventDefault();
                        const field = e.currentTarget.querySelector('input')!;
                        if (!field.value.trim()) return;
                        addTodo(spaceId, field.value.trim(), 'medium');
                        field.value = '';
                      }}>
                        <input
                          type="text"
                          autoComplete="off"
                          className="canvas-caption-input"
                          placeholder={tr('canvas.addTaskPlaceholder')}
                          aria-label={tr('tasks.add')}
                          maxLength={240}
                          enterKeyHint="done"
                        />
                      </form>
                      <button type="button" className="inline-action-btn" onClick={onTasks}>
                        <CheckSquare size={14} />
                        {openTasks.length > 6 ? tr('canvas.seeAllTasks', { count: openTasks.length }) : tr('canvas.openTasks')}
                      </button>
                    </div>
                  )}

                  {item.kind === 'link' && (
                    <div className="canvas-link-block" onPointerDown={(e) => e.stopPropagation()}>
                      {safeHttpUrl(item.linkUrl || item.content) ? (
                        <LinkPreviewCard
                          url={item.linkUrl || item.content}
                          title={item.title}
                          author={item.sourceLabel}
                          thumbnailUrl={item.imageUrl}
                          compact
                          bare
                          allowEmbed
                        />
                      ) : (
                        <p className="canvas-link-url">{item.linkUrl || item.content}</p>
                      )}
                    </div>
                  )}

                  {item.kind === 'gradient' && (() => {
                    const meta = parseBoardMeta<GradientMeta>(item.metaJson);
                    const css = meta?.css || 'linear-gradient(135deg, #2653F5, #EC3D96)';
                    return (
                      <div className="canvas-board-preview">
                        <div className="board-gradient-swatch" style={{ background: css }} />
                        <div className="board-gradient-foot">
                          <span>{meta ? `${meta.angle}°` : '135°'}</span>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm copy-css-btn"
                            title={tr('board.copyCss')}
                            aria-label={tr('board.copyCss')}
                            onClick={(e) => {
                              e.stopPropagation();
                              void copyText(`background: ${css};`, tr('board.copiedGradient'), onToast);
                            }}
                          >
                            <Copy size={12} />
                            <span className="copy-css-btn__label">{tr('board.copyCss')}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {item.kind === 'font_pair' && (() => {
                    const meta = parseBoardMeta<FontPairMeta>(item.metaJson);
                    return (
                      <div className="board-font-card">
                        <span className="board-kind-pill">
                          <Type size={12} /> {meta?.headingFont || tr('thoughts.heading')} + {meta?.bodyFont || tr('board.body')}
                        </span>
                        <p
                          className="board-font-card__heading"
                          style={{ fontFamily: resolvePreviewFontFamily(meta?.headingFont, 'heading') }}
                        >
                          {meta?.sampleHeading || tr('board.sampleHeading')}
                        </p>
                        <p
                          className="board-font-card__body"
                          style={{ fontFamily: resolvePreviewFontFamily(meta?.bodyFont, 'body') }}
                        >
                          {meta?.sampleBody || tr('board.sampleBody')}
                        </p>
                      </div>
                    );
                  })()}

                  {item.kind === 'ui_snippet' && (() => {
                    const meta = parseBoardMeta<UiSnippetMeta>(item.metaJson);
                    const src = safeImageUrl(item.imageUrl);
                    return (
                      <div className="canvas-board-preview">
                        {src && <img src={src} alt={item.title} className="canvas-image-block__img" draggable={false} />}
                        <span className="board-kind-pill"><Sparkles size={12} /> {tr('board.uiSnippet')}</span>
                        {meta?.whyItWorks && <p className="canvas-noteref-excerpt">{meta.whyItWorks}</p>}
                      </div>
                    );
                  })()}

                  {item.kind === 'before_after' && (() => {
                    const meta = parseBoardMeta<BeforeAfterMeta>(item.metaJson);
                    return (
                      <div className="board-compare-card">
                        <div className="board-compare-slot">
                          <span className="board-compare-label">{meta?.beforeLabel || tr('board.before')}</span>
                          {safeImageUrl(meta?.beforeUrl) ? (
                            <img src={safeImageUrl(meta?.beforeUrl)} alt={tr('board.before')} draggable={false} />
                          ) : (
                            <div className="board-compare-empty">—</div>
                          )}
                        </div>
                        <div className="board-compare-slot">
                          <span className="board-compare-label">{meta?.afterLabel || tr('board.after')}</span>
                          {safeImageUrl(meta?.afterUrl) ? (
                            <img src={safeImageUrl(meta?.afterUrl)} alt={tr('board.after')} draggable={false} />
                          ) : (
                            <div className="board-compare-empty">—</div>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {item.kind === 'icon' && (() => {
                    const meta = parseBoardMeta<IconMeta>(item.metaJson);
                    return (
                      <div className="canvas-board-preview">
                        <span className="board-kind-pill"><Shapes size={12} /> {meta?.library || tr('board.icon')}</span>
                        <strong>{meta?.iconName || item.title}</strong>
                      </div>
                    );
                  })()}

                  {item.kind === 'motion' && (
                    <div className="canvas-board-preview">
                      {safeImageUrl(item.imageUrl) ? (
                        <img src={safeImageUrl(item.imageUrl)} alt={item.title} className="canvas-image-block__img" draggable={false} />
                      ) : (
                        <span className="board-kind-pill"><Film size={12} /> {tr('board.motion')}</span>
                      )}
                    </div>
                  )}
                </div>

                {isSelected && !isDrawingMode && (
                  <footer className="canvas-card__tones" aria-label={tr('aria.cardColor')}>
                    {TONES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`tone-dot tone-dot--${t.id} ${item.tone === t.id ? 'is-current' : ''}`}
                        aria-label={tr(t.label)}
                        aria-pressed={item.tone === t.id}
                        onClick={() => updateCanvasItem({ ...item, tone: t.id })}
                      />
                    ))}
                  </footer>
                )}

                <button
                  type="button"
                  className="canvas-card__resize"
                  aria-label={tr('aria.resizeCard')}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || isDrawingMode || pointersRef.current.size >= 2) return;
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setSelectedId(item.id);
                    dragRef.current = {
                      mode: 'resize',
                      pointerId: e.pointerId,
                      item,
                      startX: e.clientX,
                      startY: e.clientY,
                    };
                  }}
                />
              </article>
            );
          })}

          {/* Connection Labels Layer */}
          <svg className="canvas-wires canvas-wires--labels">
            {canvasConnections.map((conn) => {
              const from = spaceItems.find((i) => i.id === conn.fromId);
              const to = spaceItems.find((i) => i.id === conn.toId);
              if (!from || !to) return null;
              const label = wireLabel(conn);
              const { chip } = linkWire(drawnBox(from), drawnBox(to), label);

              return (
                <foreignObject
                  key={`lbl-${conn.id}`}
                  x={chip.x}
                  y={chip.y}
                  width={chip.width}
                  height={chip.height}
                >
                  <div className="canvas-wire-chip">
                    <span>{label}</span>
                    <button
                      type="button"
                      aria-label={tr('aria.removeLink')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToast(tr('toast.linkRemoved'), deleteConnection(conn.id));
                      }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                </foreignObject>
              );
            })}
          </svg>
        </div>

        {/* Top-left Freehand Draw Toolbar */}
        <div className="canvas-draw-toolbar canvas-hud-stop" role="toolbar" aria-label={tr('aria.canvasTools')}>
          <div className="draw-tool-group">
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'select' ? 'is-active' : ''}`}
              title={tr('canvas.move')}
              aria-label={tr('canvas.move')}
              aria-pressed={mode === 'select'}
              onClick={() => {
                setConnectingFromId(null);
                setMode('select');
              }}
            >
              <MousePointer2 size={15} />
              <span className="tool-pill-btn__text">{tr('canvas.move')}</span>
            </button>
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'pen' ? 'is-active' : ''}`}
              title={tr('canvas.pen')}
              aria-label={tr('canvas.pen')}
              aria-pressed={mode === 'pen'}
              onClick={() => {
                setConnectingFromId(null);
                setMode('pen');
              }}
            >
              <PenTool size={15} />
              <span className="tool-pill-btn__text">{tr('canvas.pen')}</span>
            </button>
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'highlighter' ? 'is-active' : ''}`}
              title={tr('canvas.marker')}
              aria-label={tr('canvas.marker')}
              aria-pressed={mode === 'highlighter'}
              onClick={() => {
                setConnectingFromId(null);
                setMode('highlighter');
              }}
            >
              <Highlighter size={15} />
              <span className="tool-pill-btn__text">{tr('canvas.marker')}</span>
            </button>
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'eraser' ? 'is-active' : ''}`}
              title={tr('canvas.erase')}
              aria-label={tr('canvas.erase')}
              aria-pressed={mode === 'eraser'}
              onClick={() => {
                setConnectingFromId(null);
                setMode('eraser');
              }}
            >
              <Eraser size={15} />
              <span className="tool-pill-btn__text">{tr('canvas.erase')}</span>
            </button>
            {spaceDrawings.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                title={tr('aria.undoStroke')}
                aria-label={tr('aria.undoStroke')}
                onClick={handleUndoStroke}
              >
                <Undo2 size={15} />
              </button>
            )}
          </div>

          {(mode === 'pen' || mode === 'highlighter') && (
            <div className="draw-options-bar">
              <div className="draw-ink-dots" aria-label={tr('aria.inkColors')}>
                {INK_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`ink-dot ${inkColor === c.hex ? 'is-current' : ''}`}
                    style={{ backgroundColor: c.id === 'ink' ? 'var(--color-ink)' : c.hex }}
                    aria-pressed={inkColor === c.hex}
                    aria-label={tr(c.label)}
                    onClick={() => setInkColor(c.hex)}
                  />
                ))}
              </div>
              <div className="draw-size-pills" aria-label={tr('aria.strokeSize')}>
                {STROKE_SIZES.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className={`size-pill ${strokeSize === s.value ? 'is-current' : ''}`}
                    onClick={() => setStrokeSize(s.value)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {spaceDrawings.length > 0 && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm btn--danger"
                  onClick={() => {
                    onToast(tr('toast.drawingCleared'), clearSpaceDrawings(spaceId));
                  }}
                >
                  {tr('canvas.clearAll')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Empty state hint */}
        {!isDrawingMode && !dock && spaceItems.length === 0 && spaceDrawings.length === 0 && (
          <div className="canvas-empty-card canvas-hud-stop">
            <BearPrompt mood="curious" size={44} line={tr('bear.emptyCanvas')}>
              <button type="button" className="btn btn--primary btn--sm" onClick={() => handleAddSticky()} style={{ alignSelf: 'flex-start', marginTop: 4 }}>
                <Plus size={15} />
                <span>{tr('canvas.addSticky')}</span>
              </button>
            </BearPrompt>
          </div>
        )}

        {/* Connect banner with phone-friendly searchable card picker for off-screen cards */}
        {connectingFromId && (
          <div className="canvas-connect-banner canvas-hud-stop" role="status">
            <span>{tr('canvas.connectHint')}</span>
            <StudioSelect
              className="field-select canvas-connect-select"
              aria-label={tr('aria.pickCardToLink')}
              value={connectSearch}
              onChange={(next) => {
                const chosen = spaceItems.find((c) => c.id === next);
                if (chosen) handleCardConnectClick(chosen);
              }}
              options={[
                { value: '', label: tr('canvas.chooseCard') },
                ...spaceItems
                  .filter(c => c.id !== connectingFromId)
                  .map(c => ({ value: c.id, label: liveCardLabel(c) })),
              ]}
            />
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setConnectingFromId(null)}
            >
              {tr('common.cancel')}
            </button>
          </div>
        )}

        {/* Top-right Smooth Zoom controls (10% spring-eased steps) */}
        <div className="canvas-zoom-controls canvas-hud-stop" aria-label={tr('aria.zoomControls')}>
          <button
            type="button"
            className="icon-btn"
            aria-label={tr('aria.zoomOut')}
            onClick={() => applyGentleZoom(zoom - 0.1, undefined, undefined, true)}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="zoom-readout"
            title="100%"
            aria-label={tr('aria.zoomLevel', { percent: Math.round(zoom * 100) })}
            onClick={() => applyGentleZoom(1, undefined, undefined, true)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={tr('aria.zoomIn')}
            onClick={() => applyGentleZoom(zoom + 0.1, undefined, undefined, true)}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={tr('aria.showEveryCard')}
            title={tr('aria.showEveryCard')}
            onClick={handleFitView}
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      <div className="canvas-dock-wrap">
        <button
          type="button"
          className="btn btn--primary dock-toggle"
          aria-expanded={!!dock}
          aria-controls={dock && dock !== 'menu' ? 'canvas-options' : 'canvas-add'}
          onClick={() => setDock(dock ? null : 'menu')}
        >
          {dock ? <X size={18} /> : <Plus size={18} />}
          {dock ? tr('common.close') : tr('canvas.add')}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void handlePhotos(files);
          }}
        />
        {dock === 'link' && (
          <div id="canvas-options" className="dock-popover" role="dialog" aria-label={tr('aria.addLinkTitle')}>
            <div className="dock-popover__head">
              <h4>{tr('aria.addLinkTitle')}</h4>
              <button
                type="button"
                className="icon-btn"
                aria-label={tr('common.close')}
                onClick={() => setDock(null)}
              >
                <X size={15} />
              </button>
            </div>
            <form className="dock-form" onSubmit={handleAddLinkCard}>
              <input
                type="text"
                autoComplete="off"
                className="field-input"
                inputMode="url"
                autoFocus
                aria-label={tr('aria.webAddress')}
                placeholder={tr('aria.addLinkPlaceholder')}
                value={linkUrlInput}
                onChange={(e) => setLinkUrlInput(e.target.value)}
              />
              <button type="submit" className="btn btn--primary btn--full" disabled={busy || !linkUrlInput.trim()}>
                {busy ? tr('board.adding') : tr('canvas.add')}
              </button>
            </form>
          </div>
        )}

        {dock === 'note' && (
          <div id="canvas-options" className="dock-popover" role="dialog" aria-label={tr('aria.showThoughtHere')}>
            <div className="dock-popover__head">
              <h4>{tr('aria.showThoughtHere')}</h4>
              <button
                type="button"
                className="icon-btn"
                aria-label={tr('common.close')}
                onClick={() => setDock(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="dock-note-list">
              {spaceThoughts.map((th) => (
                <button
                  key={th.id}
                  type="button"
                  className="dock-note-item"
                  onClick={() => handleAddNoteCard(th.id)}
                >
                  <FileText size={14} />
                  <span>{thoughtHeadline(th)}</span>
                </button>
              ))}
              <button
                type="button"
                className="btn btn--primary btn--full"
                onClick={() => handleAddNoteCard()}
              >
                <Plus size={14} />
                <span>{tr('thoughts.newThought')}</span>
              </button>
            </div>
          </div>
        )}

        <div
          id="canvas-add"
          className={`canvas-dock ${dock === 'menu' ? 'is-open' : ''}`}
          role="toolbar"
          aria-label={tr('aria.addToCanvas')}
        >
          <button type="button" className="dock-btn" onClick={() => handleAddSticky()}>
            <StickyNote size={16} />
            <span>{tr('canvas.sticky')}</span>
          </button>
          <button
            type="button"
            className="dock-btn"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={16} />
            <span>{busy ? tr('board.adding') : tr('board.photoTitle')}</span>
          </button>
          <button type="button" className="dock-btn" onClick={handleAddSwatch}>
            <Palette size={16} />
            <span>{tr('board.colors')}</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${dock === 'note' ? 'is-open' : ''}`}
            aria-expanded={dock === 'note'}
            onClick={() => setDock(dock === 'note' ? null : 'note')}
          >
            <FileText size={16} />
            <span>{tr('find.kindThought')}</span>
          </button>
          <button type="button" className="dock-btn" onClick={handleAddTodoCard}>
            <CheckSquare size={16} />
            <span>{tr('nav.tasks')}</span>
          </button>
          <button
            type="button"
            className={`dock-btn ${dock === 'link' ? 'is-open' : ''}`}
            aria-expanded={dock === 'link'}
            onClick={() => setDock(dock === 'link' ? null : 'link')}
          >
            <Link2 size={16} />
            <span>{tr('board.link')}</span>
          </button>
        </div>
      </div>
      </>
      )}
    </section>
  );
};
