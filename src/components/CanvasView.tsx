import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Eraser,
  ExternalLink,
  FileText,
  Highlighter,
  ImagePlus,
  Link2,
  Maximize2,
  Minus,
  MousePointer2,
  Palette,
  PenTool,
  Plus,
  StickyNote,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { safeHttpUrl, safeImageUrl } from '../utils/safeUrl';
import type { CanvasItem, CardTone, DrawingTool } from '../types/workspace';

interface CanvasViewProps {
  spaceId: string;
  onOpenNote: (noteId: string) => void;
  onToast: (message: string) => void;
}

type CanvasMode = 'select' | 'pen' | 'highlighter' | 'eraser';

interface DragOverride {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const TONES: CardTone[] = ['paper', 'marigold', 'vermilion', 'cobalt', 'mint', 'orchid'];

const INK_COLORS = [
  { id: 'ink', label: 'Ink', hex: '#16161A' },
  { id: 'cobalt', label: 'Cobalt', hex: '#2653F5' },
  { id: 'vermilion', label: 'Vermilion', hex: '#FF5626' },
  { id: 'marigold', label: 'Marigold', hex: '#FFC928' },
  { id: 'mint', label: 'Mint', hex: '#14B87A' },
  { id: 'orchid', label: 'Orchid', hex: '#EC3D96' },
];

const STROKE_SIZES = [
  { label: 'S', value: 2.5 },
  { label: 'M', value: 5 },
  { label: 'L', value: 10 },
];

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.0;

/** Keep high floating-point precision so gentle small wheel/pinch deltas are never dead-zoned */
function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 10000) / 10000));
}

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

export const CanvasView: React.FC<CanvasViewProps> = ({ spaceId, onOpenNote, onToast }) => {
  const {
    state,
    addCanvasItem,
    updateCanvasItem,
    deleteCanvasItem,
    addDrawing,
    deleteDrawing,
    clearSpaceDrawings,
    uploadMoodboardImage,
    addConnection,
    deleteConnection,
    updateTodo,
    addNote,
  } = useWorkspace();

  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pan, setPan] = useState({ x: 32, y: 24 });
  const [zoom, setZoom] = useState(1);
  const [smoothZooming, setSmoothZooming] = useState(false);
  const smoothTimerRef = useRef<number | null>(null);
  const [mode, setMode] = useState<CanvasMode>('select');
  const [inkColor, setInkColor] = useState('#16161A');
  const [strokeSize, setStrokeSize] = useState(5);
  const [activeStroke, setActiveStroke] = useState<[number, number][] | null>(null);
  const [dragOverride, setDragOverride] = useState<DragOverride | null>(null);
  const [isErasingSwipe, setIsErasingSwipe] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [showImagePopover, setShowImagePopover] = useState(false);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageTitleInput, setImageTitleInput] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [showLinkPopover, setShowLinkPopover] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkTitleInput, setLinkTitleInput] = useState('');
  const [showNotePicker, setShowNotePicker] = useState(false);

  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  const dragOverrideRef = useRef<DragOverride | null>(null);
  const activeStrokeRef = useRef<[number, number][] | null>(null);
  panRef.current = pan;
  zoomRef.current = zoom;
  dragOverrideRef.current = dragOverride;
  activeStrokeRef.current = activeStroke;

  // Reset transient state when switching spaces
  useEffect(() => {
    setSelectedId(null);
    setConnectingFromId(null);
    setActiveStroke(null);
    setDragOverride(null);
  }, [spaceId]);

  // Escape closes popovers, connect mode, and returns to Move mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowImagePopover(false);
        setShowLinkPopover(false);
        setShowNotePicker(false);
        setConnectingFromId(null);
        setSelectedId(null);
        setMode('select');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const dragRef = useRef<
    | { mode: 'pan'; pointerId: number; startX: number; startY: number; origX: number; origY: number }
    | { mode: 'move'; pointerId: number; item: CanvasItem; startX: number; startY: number }
    | { mode: 'resize'; pointerId: number; item: CanvasItem; startX: number; startY: number }
    | { mode: 'draw'; pointerId: number }
    | null
  >(null);

  const spaceItems = useMemo(() => {
    return state.canvasItems
      .filter((c) => c.spaceId === spaceId)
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

  const spaceDrawings = useMemo(
    () => state.drawings.filter((d) => d.spaceId === spaceId),
    [state.drawings, spaceId]
  );

  const spaceNotes = useMemo(
    () => state.notes.filter((n) => n.spaceId === spaceId),
    [state.notes, spaceId]
  );

  const spaceTodos = useMemo(
    () => state.todos.filter((t) => t.spaceId === spaceId),
    [state.todos, spaceId]
  );

  const canvasConnections = useMemo(() => {
    const itemIds = new Set(spaceItems.map((i) => i.id));
    return state.connections.filter(
      (c) => itemIds.has(c.fromId) && itemIds.has(c.toId)
    );
  }, [state.connections, spaceItems]);

  const screenToWorld = useCallback((clientX: number, clientY: number): [number, number] => {
    const rect = stageRef.current?.getBoundingClientRect();
    const sx = clientX - (rect?.left ?? 0);
    const sy = clientY - (rect?.top ?? 0);
    const wx = Math.round(((sx - panRef.current.x) / zoomRef.current) * 10) / 10;
    const wy = Math.round(((sy - panRef.current.y) / zoomRef.current) * 10) / 10;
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
        points: pts,
      });
    }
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

  const getViewportCenter = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    const cx = rect ? rect.width / 2 : 420;
    const cy = rect ? rect.height / 2 : 300;
    return {
      x: Math.round((cx - panRef.current.x) / zoomRef.current - 130 + (Math.random() * 44 - 22)),
      y: Math.round((cy - panRef.current.y) / zoomRef.current - 90 + (Math.random() * 44 - 22)),
    };
  }, []);

  // Smooth non-passive wheel zoom (multiplicative gentle damping) & panning
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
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

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointersRef.current.size === 2) {
          const pts = Array.from(pointersRef.current.values());
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (pinchDistRef.current !== null && dist > 12 && pinchDistRef.current > 12) {
            // Natural responsive mobile pinch (0.78 damping: smooth without rocketing)
            const ratio = dist / pinchDistRef.current;
            const damped = 1 + (ratio - 1) * 0.78;
            const rect = stageRef.current?.getBoundingClientRect();
            const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
            const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);
            applyGentleZoom(zoomRef.current * damped, midX, midY);
          }
          pinchDistRef.current = dist;
          return;
        }
      }

      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      if (drag.mode === 'draw') {
        const pt = screenToWorld(e.clientX, e.clientY);
        setActiveStroke((prev) => {
          if (!prev) return [pt];
          const last = prev[prev.length - 1];
          if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 2.2) return prev;
          return [...prev, pt];
        });
      } else if (drag.mode === 'pan') {
        const nextPan = {
          x: drag.origX + (e.clientX - drag.startX),
          y: drag.origY + (e.clientY - drag.startY),
        };
        panRef.current = nextPan;
        setPan(nextPan);
      } else if (drag.mode === 'move') {
        const dx = (e.clientX - drag.startX) / zoomRef.current;
        const dy = (e.clientY - drag.startY) / zoomRef.current;
        setDragOverride({
          id: drag.item.id,
          x: Math.round(drag.item.x + dx),
          y: Math.round(drag.item.y + dy),
          width: drag.item.width,
          height: drag.item.height,
        });
      } else if (drag.mode === 'resize') {
        const dx = (e.clientX - drag.startX) / zoomRef.current;
        const dy = (e.clientY - drag.startY) / zoomRef.current;
        setDragOverride({
          id: drag.item.id,
          x: drag.item.x,
          y: drag.item.y,
          width: Math.max(200, Math.round(drag.item.width + dx)),
          height: Math.max(140, Math.round(drag.item.height + dy)),
        });
      }
    },
    [applyGentleZoom, screenToWorld]
  );

  const handlePointerUp = useCallback(
    (e: PointerEvent) => {
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) {
        pinchDistRef.current = null;
      }

      setIsErasingSwipe(false);

      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      if (drag.mode === 'draw') {
        commitActiveStroke();
      } else if ((drag.mode === 'move' || drag.mode === 'resize') && dragOverrideRef.current) {
        const ov = dragOverrideRef.current;
        updateCanvasItem({
          ...drag.item,
          x: ov.x,
          y: ov.y,
          width: ov.width,
          height: ov.height,
        });
        setDragOverride(null);
      }

      dragRef.current = null;
    },
    [commitActiveStroke, updateCanvasItem]
  );

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [handlePointerMove, handlePointerUp]);

  // Capture phase tracks 2-finger pinch even when fingers start on top of cards
  const handleStagePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.canvas-hud-stop')) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      if (dragRef.current?.mode === 'draw') {
        commitActiveStroke();
      }
      dragRef.current = null;
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointersRef.current.size >= 2) return;
    if ((e.target as HTMLElement).closest('.canvas-hud-stop')) return;

    if (mode === 'eraser') {
      setIsErasingSwipe(true);
      return;
    }

    if (mode === 'pen' || mode === 'highlighter') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      const pt = screenToWorld(e.clientX, e.clientY);
      setActiveStroke([pt]);
      dragRef.current = { mode: 'draw', pointerId: e.pointerId };
      return;
    }

    if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.canvasBg) return;
    setSelectedId(null);
    setConnectingFromId(null);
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
    if (spaceItems.length === 0) {
      panRef.current = { x: 32, y: 24 };
      zoomRef.current = 1;
      setPan({ x: 32, y: 24 });
      setZoom(1);
      return;
    }
    const minX = Math.min(...spaceItems.map((i) => i.x));
    const minY = Math.min(...spaceItems.map((i) => i.y));
    const maxX = Math.max(...spaceItems.map((i) => i.x + i.width));
    const maxY = Math.max(...spaceItems.map((i) => i.y + i.height));

    const rect = stageRef.current?.getBoundingClientRect();
    const viewW = Math.max(300, (rect?.width ?? 900) - 80);
    const viewH = Math.max(260, (rect?.height ?? 620) - 160);
    const contentW = Math.max(100, maxX - minX);
    const contentH = Math.max(100, maxY - minY);

    const fitZoom = clampZoom(Math.min(1, viewW / contentW, viewH / contentH));
    const nextPan = {
      x: Math.round(((rect?.width ?? 900) - contentW * fitZoom) / 2 - minX * fitZoom),
      y: Math.round(72 + (viewH - contentH * fitZoom) / 2 - minY * fitZoom),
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
    onToast('Undid last stroke');
  };

  const handleAddSticky = () => {
    setMode('select');
    const pos = getViewportCenter();
    const item = addCanvasItem({
      spaceId,
      kind: 'sticky',
      x: pos.x,
      y: pos.y,
      width: 260,
      height: 185,
      tone: 'marigold',
      title: 'Quick idea',
      content: 'Write a thought, styling cue, or reminder...',
    });
    setSelectedId(item.id);
  };

  const handleAddSwatch = () => {
    setMode('select');
    const pos = getViewportCenter();
    const item = addCanvasItem({
      spaceId,
      kind: 'swatch',
      x: pos.x,
      y: pos.y,
      width: 332,
      height: 196,
      tone: 'paper',
      title: 'Color study',
      content: 'Click any block to copy hex',
      swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
      tags: ['palette'],
    });
    setSelectedId(item.id);
  };

  const handleAddTodoCard = () => {
    setMode('select');
    const pos = getViewportCenter();
    const item = addCanvasItem({
      spaceId,
      kind: 'todo_list',
      x: pos.x,
      y: pos.y,
      width: 296,
      height: 210,
      tone: 'mint',
      title: 'Live space checklist',
      content: 'Checks sync with To-dos view',
    });
    setSelectedId(item.id);
  };

  const handleAddNoteCard = (noteId?: string) => {
    setMode('select');
    const pos = getViewportCenter();
    let note = state.notes.find((n) => n.id === noteId);
    if (!note) {
      note = addNote(spaceId, 'New connected note');
    }
    const item = addCanvasItem({
      spaceId,
      kind: 'note_ref',
      x: pos.x,
      y: pos.y,
      width: 300,
      height: 188,
      tone: 'cobalt',
      title: note.title,
      content: 'Double-click to open note editor',
      refNoteId: note.id,
    });
    setSelectedId(item.id);
    setShowNotePicker(false);
  };

  const handleAddImageFromUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageUrlInput.trim()) return;
    setMode('select');
    const pos = getViewportCenter();
    const item = addCanvasItem({
      spaceId,
      kind: 'image',
      x: pos.x,
      y: pos.y,
      width: 280,
      height: 310,
      tone: 'paper',
      title: imageTitleInput.trim() || 'Moodboard frame',
      content: 'External image link (0 KB stored)',
      imageUrl: imageUrlInput.trim(),
      tags: ['moodboard'],
    });
    setSelectedId(item.id);
    setImageUrlInput('');
    setImageTitleInput('');
    setShowImagePopover(false);
    onToast('Added image link to canvas & moodboard');
  };

  const handleImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingImage(true);
    try {
      const file = files[0];
      const uploaded = await uploadMoodboardImage(file);
      const pos = getViewportCenter();
      const aspect = uploaded.height / Math.max(1, uploaded.width);
      const cardW = 280;
      const cardH = Math.min(420, Math.max(210, Math.round(cardW * aspect) + 64));

      const item = addCanvasItem({
        spaceId,
        kind: 'image',
        x: pos.x,
        y: pos.y,
        width: cardW,
        height: cardH,
        tone: 'paper',
        title: file.name.replace(/\.[^.]+$/, ''),
        content: `Compressed WebP (${uploaded.sizeKb} KB)`,
        imageUrl: uploaded.imageUrl,
        storageId: uploaded.storageId,
        tags: ['upload'],
      });
      setMode('select');
      setSelectedId(item.id);
      setShowImagePopover(false);
      onToast(`Image compressed to ${uploaded.sizeKb} KB and pinned`);
    } catch {
      onToast('Could not process that image file');
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddLinkCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrlInput.trim()) return;
    setMode('select');
    const raw = linkUrlInput.trim();
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const pos = getViewportCenter();
    const item = addCanvasItem({
      spaceId,
      kind: 'link',
      x: pos.x,
      y: pos.y,
      width: 268,
      height: 156,
      tone: 'orchid',
      title: linkTitleInput.trim() || normalized.replace(/^https?:\/\//, '').split('/')[0],
      content: normalized,
      linkUrl: normalized,
      tags: ['link'],
    });
    setSelectedId(item.id);
    setLinkUrlInput('');
    setLinkTitleInput('');
    setShowLinkPopover(false);
  };

  const handleDropOnCanvas = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleImageFiles(e.dataTransfer.files);
    }
  };

  const handleCardConnectClick = (item: CanvasItem) => {
    if (!connectingFromId) {
      setConnectingFromId(item.id);
      onToast(`Select another card to connect with "${item.title}"`);
      return;
    }
    if (connectingFromId === item.id) {
      setConnectingFromId(null);
      return;
    }
    addConnection(spaceId, connectingFromId, 'canvas_item', item.id, 'canvas_item', 'linked');
    setConnectingFromId(null);
    onToast('Cards connected');
  };

  const handleSwatchEdit = (item: CanvasItem, idx: number, color: string) => {
    const next = [...(item.swatches ?? [])];
    next[idx] = color;
    updateCanvasItem({ ...item, swatches: next });
  };

  const isDrawingMode = mode === 'pen' || mode === 'highlighter' || mode === 'eraser';

  return (
    <section className="canvas-shell" aria-label="Infinite moodboard canvas">
      <div
        ref={stageRef}
        className={`canvas-stage canvas-stage--${mode}`}
        data-canvas-bg="true"
        onPointerDownCapture={handleStagePointerDownCapture}
        onPointerDown={handleStagePointerDown}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropOnCanvas}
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
              const x1 = from.x + from.width / 2;
              const y1 = from.y + from.height / 2;
              const x2 = to.x + to.width / 2;
              const y2 = to.y + to.height / 2;
              const cx = (x1 + x2) / 2;
              const cy = (y1 + y2) / 2 - 28;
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

          {/* Canvas Cards */}
          {spaceItems.map((item) => {
            const isSelected = selectedId === item.id;
            const isDraggingThis = dragOverride?.id === item.id;
            const isConnectingSource = connectingFromId === item.id;
            const linkedNote = item.refNoteId
              ? state.notes.find((n) => n.id === item.refNoteId)
              : undefined;

            return (
              <article
                key={item.id}
                className={`canvas-card canvas-card--${item.tone} ${
                  isSelected ? 'is-selected' : ''
                } ${isDraggingThis ? 'is-dragging' : ''} ${
                  isConnectingSource ? 'is-connecting' : ''
                } ${isDrawingMode ? 'is-draw-passthrough' : ''}`}
                style={{
                  transform: `translate3d(${item.x}px, ${item.y}px, 0)${
                    isDraggingThis ? ' scale(1.018)' : ''
                  }`,
                  width: `${item.width}px`,
                  minHeight: `${item.height}px`,
                  zIndex: isDraggingThis ? 950 : item.zIndex,
                }}
                onPointerDown={(e) => {
                  if (isDrawingMode || pointersRef.current.size >= 2) return;
                  e.stopPropagation();
                  if (connectingFromId && connectingFromId !== item.id) {
                    handleCardConnectClick(item);
                    return;
                  }
                  setSelectedId(item.id);
                  bringToFront(item);
                }}
                onDoubleClick={() => {
                  if (isDrawingMode) return;
                  if (item.kind === 'note_ref' && item.refNoteId) {
                    onOpenNote(item.refNoteId);
                  }
                }}
              >
                <header
                  className="canvas-card__head"
                  onPointerDown={(e) => {
                    if (isDrawingMode || pointersRef.current.size >= 2) return;
                    if ((e.target as HTMLElement).closest('button, input')) return;
                    e.stopPropagation();
                    setSelectedId(item.id);
                    bringToFront(item);
                    dragRef.current = {
                      mode: 'move',
                      pointerId: e.pointerId,
                      item,
                      startX: e.clientX,
                      startY: e.clientY,
                    };
                  }}
                >
                  <input
                    className="canvas-card__title"
                    value={item.title}
                    aria-label="Card title"
                    onChange={(e) => updateCanvasItem({ ...item, title: e.target.value })}
                  />
                  <div className="canvas-card__actions">
                    <button
                      type="button"
                      className={`icon-btn ${isConnectingSource ? 'is-active' : ''}`}
                      title="Connect to another card"
                      aria-label="Connect card"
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
                      title="Delete card"
                      aria-label="Delete card"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteCanvasItem(item.id);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </header>

                <div className="canvas-card__body">
                  {item.kind === 'sticky' && (
                    <textarea
                      className="canvas-sticky-input"
                      value={item.content}
                      placeholder="Write anything..."
                      onChange={(e) => updateCanvasItem({ ...item, content: e.target.value })}
                    />
                  )}

                  {item.kind === 'image' && (
                    <div className="canvas-image-block">
                      {safeImageUrl(item.imageUrl) ? (
                        <img
                          src={safeImageUrl(item.imageUrl)}
                          alt={item.title}
                          className="canvas-image-block__img"
                          referrerPolicy="no-referrer"
                          draggable={false}
                        />
                      ) : (
                        <div className="canvas-image-block__empty">No image source</div>
                      )}
                      <input
                        className="canvas-caption-input"
                        value={item.content}
                        aria-label="Image caption"
                        placeholder="Add caption or styling note..."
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
                              title={`Copy ${hex}`}
                              aria-label={`Copy color ${hex}`}
                              onClick={() => {
                                navigator.clipboard?.writeText(hex);
                                onToast(`Copied ${hex}`);
                              }}
                            />
                            <label className="swatch-chip__code">
                              <input
                                type="color"
                                value={hex}
                                aria-label={`Edit swatch ${idx + 1}`}
                                onChange={(e) => handleSwatchEdit(item, idx, e.target.value)}
                              />
                              <span>{hex.toUpperCase()}</span>
                            </label>
                          </div>
                        ))}
                      </div>
                      <input
                        className="canvas-caption-input"
                        value={item.content}
                        aria-label="Palette note"
                        onChange={(e) => updateCanvasItem({ ...item, content: e.target.value })}
                      />
                    </div>
                  )}

                  {item.kind === 'note_ref' && (
                    <div className="canvas-noteref-block">
                      <p className="canvas-noteref-excerpt">
                        {linkedNote?.body
                          ? linkedNote.body.length > 118
                            ? `${linkedNote.body.slice(0, 118).replace(/\s+\S*$/, '')}...`
                            : linkedNote.body
                          : 'Empty note — open to start writing.'}
                      </p>
                      {linkedNote && (
                        <button
                          type="button"
                          className="inline-action-btn"
                          onClick={() => onOpenNote(linkedNote.id)}
                        >
                          <FileText size={14} />
                          <span>Open full note</span>
                        </button>
                      )}
                    </div>
                  )}

                  {item.kind === 'todo_list' && (
                    <div className="canvas-todo-block">
                      {spaceTodos.length === 0 ? (
                        <p className="canvas-noteref-excerpt">No tasks in this space yet.</p>
                      ) : (
                        <ul className="canvas-todo-list">
                          {spaceTodos.slice(0, 5).map((todo) => (
                            <li key={todo.id}>
                              <label className={`canvas-todo-row ${todo.done ? 'is-done' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={todo.done}
                                  onChange={() => updateTodo({ ...todo, done: !todo.done })}
                                />
                                <span>{todo.title}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {item.kind === 'link' && (
                    <div className="canvas-link-block">
                      <p className="canvas-link-url">{item.linkUrl || item.content}</p>
                      {safeHttpUrl(item.linkUrl) && (
                        <a
                          href={safeHttpUrl(item.linkUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-action-btn"
                        >
                          <ExternalLink size={14} />
                          <span>Visit reference</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>

                {isSelected && (
                  <footer className="canvas-card__tones" aria-label="Card color">
                    {TONES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tone-dot tone-dot--${t} ${item.tone === t ? 'is-current' : ''}`}
                        aria-label={`Set card tone ${t}`}
                        onClick={() => updateCanvasItem({ ...item, tone: t })}
                      />
                    ))}
                  </footer>
                )}

                <button
                  type="button"
                  className="canvas-card__resize"
                  aria-label="Resize card"
                  onPointerDown={(e) => {
                    if (isDrawingMode || pointersRef.current.size >= 2) return;
                    e.stopPropagation();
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

          {/* Freehand Drawing Layer with wide touch-friendly swipe-to-erase hit target */}
          <svg
            className={`canvas-draw-layer ${mode === 'eraser' ? 'is-erasing' : ''}`}
            aria-label="Freehand drawing layer"
          >
            {spaceDrawings.map((stroke) => {
              const d = pointsToSmoothPath(stroke.points);
              return (
                <g key={stroke.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={stroke.color}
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
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setIsErasingSwipe(true);
                        deleteDrawing(stroke.id);
                      }}
                      onPointerEnter={() => {
                        if (isErasingSwipe) deleteDrawing(stroke.id);
                      }}
                    />
                  )}
                </g>
              );
            })}
            {activeStroke && activeStroke.length > 0 && (
              <path
                d={pointsToSmoothPath(activeStroke)}
                fill="none"
                stroke={inkColor}
                strokeWidth={mode === 'highlighter' ? strokeSize * 3.2 : strokeSize}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={mode === 'highlighter' ? 0.34 : 1}
              />
            )}
          </svg>

          {/* Connection Labels Layer */}
          <svg className="canvas-wires canvas-wires--labels" aria-hidden="true">
            {canvasConnections.map((conn) => {
              const from = spaceItems.find((i) => i.id === conn.fromId);
              const to = spaceItems.find((i) => i.id === conn.toId);
              if (!from || !to) return null;
              const x1 = from.x + from.width / 2;
              const y1 = from.y + from.height / 2;
              const x2 = to.x + to.width / 2;
              const y2 = to.y + to.height / 2;
              const cx = (x1 + x2) / 2;
              const cy = (y1 + y2) / 2 - 28;
              const labelX = (x1 + 2 * cx + x2) / 4;
              const labelY = (y1 + 2 * cy + y2) / 4;

              return (
                <foreignObject
                  key={`lbl-${conn.id}`}
                  x={labelX - 56}
                  y={labelY - 14}
                  width="112"
                  height="28"
                >
                  <div className="canvas-wire-chip">
                    <span>{conn.label || 'linked'}</span>
                    <button
                      type="button"
                      aria-label="Remove connection"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteConnection(conn.id);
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
        <div className="canvas-draw-toolbar canvas-hud-stop" role="toolbar" aria-label="Canvas tools">
          <div className="draw-tool-group">
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'select' ? 'is-active' : ''}`}
              title="Move & edit cards"
              aria-label="Move and select"
              onClick={() => setMode('select')}
            >
              <MousePointer2 size={15} />
              <span className="tool-pill-btn__text">Move</span>
            </button>
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'pen' ? 'is-active' : ''}`}
              title="Freehand pen"
              aria-label="Pen tool"
              onClick={() => setMode('pen')}
            >
              <PenTool size={15} />
              <span className="tool-pill-btn__text">Pen</span>
            </button>
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'highlighter' ? 'is-active' : ''}`}
              title="Highlighter marker"
              aria-label="Highlighter tool"
              onClick={() => setMode('highlighter')}
            >
              <Highlighter size={15} />
              <span className="tool-pill-btn__text">Marker</span>
            </button>
            <button
              type="button"
              className={`tool-pill-btn ${mode === 'eraser' ? 'is-active' : ''}`}
              title="Tap or swipe strokes to erase"
              aria-label="Eraser tool"
              onClick={() => setMode('eraser')}
            >
              <Eraser size={15} />
              <span className="tool-pill-btn__text">Erase</span>
            </button>
            {spaceDrawings.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                title="Undo last stroke"
                aria-label="Undo last stroke"
                onClick={handleUndoStroke}
              >
                <Undo2 size={15} />
              </button>
            )}
          </div>

          {(mode === 'pen' || mode === 'highlighter') && (
            <div className="draw-options-bar">
              <div className="draw-ink-dots" aria-label="Ink colors">
                {INK_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`ink-dot ${inkColor === c.hex ? 'is-current' : ''}`}
                    style={{ backgroundColor: c.hex }}
                    aria-label={c.label}
                    onClick={() => setInkColor(c.hex)}
                  />
                ))}
              </div>
              <div className="draw-size-pills" aria-label="Stroke size">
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
                    clearSpaceDrawings(spaceId);
                    onToast('Cleared sketches on this board');
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>

        {/* Empty state hint */}
        {spaceItems.length === 0 && spaceDrawings.length === 0 && (
          <div className="canvas-empty-card canvas-hud-stop">
            <h3>Blank studio board</h3>
            <p>
              Drop photos from your device, sketch with the Pen tool, or add notes, swatches, and
              checklists below.
            </p>
            <button type="button" className="btn btn--primary" onClick={handleAddSticky}>
              <Plus size={16} />
              <span>Add first card</span>
            </button>
          </div>
        )}

        {/* Connect banner */}
        {connectingFromId && (
          <div className="canvas-connect-banner canvas-hud-stop" role="status">
            <span>Click another card to connect them</span>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setConnectingFromId(null)}
            >
              Cancel
            </button>
          </div>
        )}

        {/* Top-right Smooth Zoom controls (10% spring-eased steps) */}
        <div className="canvas-zoom-controls canvas-hud-stop" aria-label="Canvas zoom controls">
          <button
            type="button"
            className="icon-btn"
            aria-label="Zoom out"
            onClick={() => applyGentleZoom(zoom - 0.1, undefined, undefined, true)}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="zoom-readout"
            title="Reset to 100%"
            onClick={() => applyGentleZoom(1, undefined, undefined, true)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Zoom in"
            onClick={() => applyGentleZoom(zoom + 0.1, undefined, undefined, true)}
          >
            <Plus size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Fit board"
            title="Fit cards to view"
            onClick={handleFitView}
          >
            <Maximize2 size={14} />
          </button>
        </div>

        {/* Floating Studio Creation Dock */}
        <div className="canvas-dock-wrap canvas-hud-stop">
          {showImagePopover && (
            <div className="dock-popover" role="dialog" aria-label="Add moodboard image">
              <div className="dock-popover__head">
                <h4>Add moodboard photo</h4>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close"
                  onClick={() => setShowImagePopover(false)}
                >
                  <X size={15} />
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => handleImageFiles(e.target.files)}
              />
              <button
                type="button"
                className="btn btn--primary btn--full"
                disabled={uploadingImage}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} />
                <span>{uploadingImage ? 'Compressing image...' : 'Upload from device (auto WebP)'}</span>
              </button>
              <form className="dock-form" onSubmit={handleAddImageFromUrl}>
                <input
                  type="url"
                  className="field-input"
                  placeholder="Or paste an image URL (0 KB used)"
                  value={imageUrlInput}
                  onChange={(e) => setImageUrlInput(e.target.value)}
                />
                <input
                  type="text"
                  className="field-input"
                  placeholder="Optional title"
                  value={imageTitleInput}
                  onChange={(e) => setImageTitleInput(e.target.value)}
                />
                <button type="submit" className="btn btn--secondary btn--full">
                  Pin image URL
                </button>
              </form>
            </div>
          )}

          {showLinkPopover && (
            <div className="dock-popover" role="dialog" aria-label="Add web link">
              <div className="dock-popover__head">
                <h4>Pin reference link</h4>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close"
                  onClick={() => setShowLinkPopover(false)}
                >
                  <X size={15} />
                </button>
              </div>
              <form className="dock-form" onSubmit={handleAddLinkCard}>
                <input
                  type="text"
                  className="field-input"
                  placeholder="https://..."
                  value={linkUrlInput}
                  onChange={(e) => setLinkUrlInput(e.target.value)}
                  required
                />
                <input
                  type="text"
                  className="field-input"
                  placeholder="Label (e.g. Styling inspo)"
                  value={linkTitleInput}
                  onChange={(e) => setLinkTitleInput(e.target.value)}
                />
                <button type="submit" className="btn btn--primary btn--full">
                  Add to canvas
                </button>
              </form>
            </div>
          )}

          {showNotePicker && (
            <div className="dock-popover" role="dialog" aria-label="Pin a note to canvas">
              <div className="dock-popover__head">
                <h4>Pin note to board</h4>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close"
                  onClick={() => setShowNotePicker(false)}
                >
                  <X size={15} />
                </button>
              </div>
              <div className="dock-note-list">
                {spaceNotes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="dock-note-item"
                    onClick={() => handleAddNoteCard(n.id)}
                  >
                    <FileText size={14} />
                    <span>{n.title || 'Untitled note'}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn--primary btn--full"
                  onClick={() => handleAddNoteCard()}
                >
                  <Plus size={14} />
                  <span>Create &amp; pin new note</span>
                </button>
              </div>
            </div>
          )}

          <div className="canvas-dock" role="toolbar" aria-label="Add to canvas">
            <button type="button" className="dock-btn" onClick={handleAddSticky}>
              <StickyNote size={16} />
              <span>Sticky</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${showImagePopover ? 'is-open' : ''}`}
              onClick={() => {
                setShowImagePopover((v) => !v);
                setShowLinkPopover(false);
                setShowNotePicker(false);
              }}
            >
              <ImagePlus size={16} />
              <span>Photo</span>
            </button>
            <button type="button" className="dock-btn" onClick={handleAddSwatch}>
              <Palette size={16} />
              <span>Swatches</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${showNotePicker ? 'is-open' : ''}`}
              onClick={() => {
                setShowNotePicker((v) => !v);
                setShowImagePopover(false);
                setShowLinkPopover(false);
              }}
            >
              <FileText size={16} />
              <span>Note</span>
            </button>
            <button type="button" className="dock-btn" onClick={handleAddTodoCard}>
              <CheckSquare size={16} />
              <span>To-dos</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${showLinkPopover ? 'is-open' : ''}`}
              onClick={() => {
                setShowLinkPopover((v) => !v);
                setShowImagePopover(false);
                setShowNotePicker(false);
              }}
            >
              <Link2 size={16} />
              <span>Link</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
