import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Circle, Code2, Combine, Download, Eraser, Frame, GitBranch, Hand, History, Image as ImageIcon, Lasso, Layers, Maximize2, MessageSquare, Minus, MoreHorizontal, MousePointer2, MoveRight, PaintBucket, Paintbrush, Pencil, PenTool, Play, Plus, Redo2, RotateCw, Scaling, Scissors, Shapes, Share2, Slice, SlidersHorizontal, Spline, Square, Star, Triangle, Type, Undo2, Waypoints, X } from 'lucide-react';
import { useStore } from 'zustand';
import { Actions, layerName } from '../actions';
import { Editor, type Tool } from '../editorStore';
import { Engine, type ExportFormat } from '../engine/engine';
import { registerCustomFonts } from '../engine/fonts';
import type { CustomFontRecord } from '../model/customFonts';
import { readSvg, resolveSvgImages } from '../engine/svgImport';
import { drawPicture } from '../engine/picture';
import type { ExportsApi, BranchesApi, BranchInfo, ShareAccess, DesignShareLink, DesignVersionSummary, SpaceTokensSnapshot } from '../files';
import type { SpaceComponentLibrary } from '../model/library';
import { extractFrameTemplate, type DesignTemplate } from '../model/templates';
import { friendlyError } from '../../utils/friendlyError';
import type { DesignDocument, DesignImage, DesignStyles, Point } from '../model/types';
import { useLanguage } from '../../i18n/translations';
import { newRepeat } from '../model/repeat';
import { brandOf } from '../model/brand';
import { newEffect } from './EffectsPanel';
import { TEXT_EFFECTS, textEffect } from '../model/textEffects';
import { FX_NAMES } from './TextExtras';
import { setPaths } from '../model/commands';
import type { TraceKind } from '../model/trace';
import { FRAME_SIZES } from '../model/sizes';
import { NEW_PRINT } from '../model/units';
import { componentAbove, isInsideInstance } from '../model/components';
import { childrenOf, newId, pageOf, sortedPages } from '../model/document';
import { pathOf } from '../model/place';
import { setOf, swapInstance } from '../model/variants';
import { prefs, setPrefs } from '../prefs';
import type { DesignNode } from '../model/types';
import { copyWithPicture, screenshot } from '../copyForAi';
import type { StockSearch } from '../cloud';
import { creditLines } from '../model/credits';
import { cleanName, exportAll, savedExports, sizeText, zipFiles } from '../exportAll';
import { SavedExports } from './SavedExports';
import { losesBackdrop, pictureNames } from '../model/fallback';
import { shownName, useSay, type Say, type StringKey } from '../strings';
import { AssetsPanel, type AssetsPart, RefsPanel, type SpaceReferences } from './AssetsAndRefsPanel';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import { Announcer } from './Announcer';
import { PeerCursors, PeopleHere } from './Peers';
import { DesignComments, type CommentsApi } from './DesignComments';
import { LayerLinksOverlay, type WorkspaceLinksApi } from './LayerLinksOverlay';
import { moveInRow, EditableName, focusCanvas, IconButton, Menu, Section, SelectField, type MenuItem } from './controls';
import { DesignCanvas } from './DesignCanvas';
import { InspectPanel } from './InspectPanel';
import { LayersPanel } from './LayersPanel';
import { PropertiesPanel } from './PropertiesPanel';
import { PrototypePanel, type PreviewDevice } from './PrototypePanel';
import { PrototypePlayer } from './PrototypePlayer';
import { ShareDesignModal } from './ShareDesignModal';
import { TokensPanel } from './TokensPanel';
import { VersionHistoryModal } from './VersionHistoryModal';
import { takeOver } from './pending';
import { isSvg, useShortcuts } from './useShortcuts';

export type SaveStatus = 'saved' | 'local' | 'saving' | 'offline' | 'failed' | 'too-large';

export interface DesignHost {
  /** Called on every change; the host decides when to write it. */
  onChange: (doc: DesignDocument) => void;
  onClose: () => void;
  /** Retries a failed or offline cloud save. */
  onRetry?: () => void;
  onNotice: (message: string) => void;
  loadImage: (image: DesignImage) => Promise<Blob | null>;
  /** Keeps a picked file and describes it, or null when it isn't a usable image. */
  addImage: (file: File) => Promise<DesignImage | null>;
  /** Free photos. Only there when signed in. */
  searchPhotos?: StockSearch;
  /** Exports kept with the design, each with a link. Only there when signed in. */
  exports?: ExportsApi;
  /** Puts a layer on the space's canvas. Left out where that isn't possible. */
  toCanvas?: (kind: 'live' | 'image', nodeId: string, name: string, picture: Blob, width: number, height: number) => Promise<void>;
  /** Hands the host a way to draw previews of the open design. */
  onReady?: (tools: { editor: Editor; engine: Engine }) => void;
  /** Current space name for AI handoff context. */
  spaceName?: string;
  /** Latest synced Space Design System tokens snapshot. */
  spaceTokens?: SpaceTokensSnapshot | null;
  /** Promotes/saves current styles to the Space Design System. */
  onSaveSpaceTokens?: (styles: DesignStyles) => Promise<SpaceTokensSnapshot | null>;
  /** Current Space moodboard images, palettes, and notes for the Refs panel. */
  references?: SpaceReferences;
  /** Shared Space Component Library snapshot. */
  spaceLibrary?: SpaceComponentLibrary | null;
  /** Publishes current file's components to the Space Component Library. */
  onSaveSpaceLibrary?: (lib: SpaceComponentLibrary) => Promise<SpaceComponentLibrary | null>;
  /** Named version history APIs for this design. */
  versions?: {
    list: () => Promise<DesignVersionSummary[]>;
    save: (name: string, doc: DesignDocument) => Promise<DesignVersionSummary>;
    load: (versionId: string) => Promise<DesignDocument | null>;
    remove: (versionId: string) => Promise<void>;
  };
  /** Branches: a copy to try something in, and merging it back. */
  branches?: BranchesApi;
  /** When the open one is a branch: of what. */
  branch?: BranchInfo;
  /** Pinned canvas comments APIs for this design. */
  comments?: CommentsApi;
  /** Share link APIs for this design. */
  share?: {
    get: () => Promise<DesignShareLink | null>;
    save: (mode: 'design' | 'prototype', access: ShareAccess) => Promise<DesignShareLink>;
    revoke: () => Promise<void>;
  };
  /** Custom user templates (4.08 My templates). */
  templates?: {
    list: () => Promise<DesignTemplate[]>;
    save: (template: DesignTemplate) => Promise<DesignTemplate>;
    rename: (id: string, name: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
  };
  /** Space-scoped custom uploaded fonts (3.09). */
  customFonts?: {
    list: () => Promise<CustomFontRecord[]>;
    upload: (file: File) => Promise<CustomFontRecord>;
    remove: (id: string) => Promise<void>;
  };
  /** Bidirectional note & todo links for layers/frames (4.04). */
  workspaceLinks?: WorkspaceLinksApi;
}

interface Props { doc: DesignDocument; status: SaveStatus; host: DesignHost; focusNode?: string | null }

const TOOLBAR: { tool: Tool; icon: typeof Square; key: string; primary?: boolean; /** Makes room for the others first. */ rare?: boolean }[] = [
  { tool: 'select', icon: MousePointer2, key: 'V', primary: true },
  { tool: 'scale', icon: Scaling, key: 'K' },
  { tool: 'hand', icon: Hand, key: 'H', primary: true },
  { tool: 'frame', icon: Frame, key: 'F', primary: true },
  { tool: 'rectangle', icon: Square, key: 'R', primary: true },
  { tool: 'ellipse', icon: Circle, key: 'O' },
  { tool: 'polygon', icon: Triangle, key: '' },
  { tool: 'star', icon: Star, key: '', rare: true },
  { tool: 'line', icon: Minus, key: 'L' },
  { tool: 'arrow', icon: MoveRight, key: 'Shift+L', rare: true },
  { tool: 'pen', icon: PenTool, key: 'P' },
  { tool: 'pencil', icon: Pencil, key: 'Shift+P' },
  { tool: 'brush', icon: Paintbrush, key: 'B' },
  { tool: 'eraser', icon: Eraser, key: 'E' },
  { tool: 'lasso', icon: Lasso, key: 'Q' },
  { tool: 'width-tool', icon: Spline, key: 'Shift+W', rare: true },
  { tool: 'shape-builder', icon: Combine, key: 'Shift+M' },
  { tool: 'knife', icon: Slice, key: 'Shift+K', rare: true },
  { tool: 'scissors', icon: Scissors, key: 'Shift+C', rare: true },
  { tool: 'bucket', icon: PaintBucket, key: 'Shift+B', rare: true },
  { tool: 'text', icon: Type, key: 'T', primary: true },
  { tool: 'comment', icon: MessageSquare, key: 'C' },
];
const SECONDARY_TOOLS = TOOLBAR.filter((t) => !t.primary);

const ResizeDialog = lazy(() => import('./ResizeDialog'));
const ImportDialog = lazy(() => import('./ImportDialog'));
const BranchesDialog = lazy(() => import('./BranchesDialog'));

export function DesignEditor({ doc, status, host, focusNode }: Props) {
  const say = useSay();
  const [lang] = useLanguage();
  const [editor] = useState(() => new Editor(doc));
  const [actions] = useState(() => new Actions(editor));
  const [engine, setEngine] = useState<Engine | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [menu, setMenu] = useState<Point | null>(null);
  const [zoomMenu, setZoomMenu] = useState<Point | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [renamingFile, setRenamingFile] = useState(false);
  const [mobileSheet, setMobileSheet] = useState<'layers' | 'props' | null>(null);
  const [importing, setImporting] = useState<{ tab: 'html' | 'figma'; html?: string } | null>(null);
  const [assetsPart, setAssetsPart] = useState<AssetsPart>('components');
  const [leftTab, setLeftTab] = useState<'layers' | 'tokens' | 'assets' | 'refs'>('layers');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [branching, setBranching] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>('none');
  const [templates, setTemplates] = useState<DesignTemplate[]>([]);
  const [customFonts, setCustomFonts] = useState<CustomFontRecord[]>([]);
  const [commentDraft, setCommentDraft] = useState<Point | null>(null);
  const [resizing, setResizing] = useState<string | null>(null);
  /** Which list is open to pick one thing from. */
  const [picking, setPicking] = useState<'frame' | 'component' | null>(null);
  const [moreToolsMenu, setMoreToolsMenu] = useState<Point | null>(null);
  const [mobileMoreMenu, setMobileMoreMenu] = useState<Point | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const useImage = useRef<((imageId: string) => void) | null>(null);
  const hostRef = useRef(host);
  hostRef.current = host;

  useEffect(() => {
    let alive = true;
    host.customFonts?.list().then((list) => {
      if (!alive) return;
      registerCustomFonts(list);
      setCustomFonts(list);
    }).catch(() => {});
    return () => { alive = false; };
  }, [host.customFonts]);

  const handleUploadCustomFont = useCallback(async (file: File): Promise<string | null> => {
    if (!host.customFonts) return null;
    try {
      const saved = await host.customFonts.upload(file);
      setCustomFonts((prev) => {
        const next = [...prev.filter((f) => f.id !== saved.id), saved].sort((a, b) => a.family.localeCompare(b.family));
        registerCustomFonts(next);
        return next;
      });
      await engine?.ensureFont(saved.family, false, 400);
      host.onNotice(say('fontUploaded', { name: saved.family }));
      return saved.family;
    } catch (err) {
      host.onNotice(friendlyError(err, say('fontUploadFailed')));
      return null;
    }
  }, [host, engine, say]);

  const handleDeleteCustomFont = useCallback(async (id: string): Promise<void> => {
    if (!host.customFonts) return;
    try {
      await host.customFonts.remove(id);
      setCustomFonts((prev) => {
        const next = prev.filter((f) => f.id !== id);
        registerCustomFonts(next);
        return next;
      });
    } catch (err) {
      host.onNotice(friendlyError(err, say('fontUploadFailed')));
    }
  }, [host, say]);

  const tool = useStore(editor.store, (s) => s.tool);
  const zoom = useStore(editor.store, (s) => s.camera.zoom);
  const hidden = useStore(editor.store, (s) => s.panelsHidden);
  const devMode = useStore(editor.store, (s) => s.devMode);
  const protoMode = useStore(editor.store, (s) => s.protoMode);
  const showRulers = useStore(editor.store, (s) => s.showRulers);
  const proof = useStore(editor.store, (s) => s.proof);
  const hasGuides = useStore(editor.store, (s) => (s.doc.pages[s.pageId]?.guides?.length ?? 0) > 0);
  const canUndo = useStore(editor.store, (s) => s.canUndo);
  const canRedo = useStore(editor.store, (s) => s.canRedo);
  const hasSelection = useStore(editor.store, (s) => s.selection.length > 0);
  const name = useStore(editor.store, (s) => s.doc.name);
  const syncedSpaceRev = useStore(editor.store, (s) => s.doc.spaceTokensRevision ?? 0);
  const hasSpaceTokenUpdate = Boolean(host.spaceTokens && host.spaceTokens.revision > syncedSpaceRev);
  const canRetry = (status === 'failed' || status === 'offline') && !!host.onRetry;
  // Side panels can leave the canvas too narrow for every tool, also on a wide screen.
  const narrow = useStore(editor.store, (s) => s.viewport.width > 0 && s.viewport.width < 880);
  const snug = useStore(editor.store, (s) => s.viewport.width >= 880 && s.viewport.width < 1030);
  const photoSource = useMemo(() => ({ search: host.searchPhotos, addImage: host.addImage }), [host.searchPhotos, host.addImage]);
  const brandInUse = useMemo(() => ({ kit: brandOf(host.spaceLibrary), styles: host.spaceTokens?.styles ?? null, addImage: host.addImage }), [host.spaceLibrary, host.spaceTokens, host.addImage]);
  const secondaryActive = SECONDARY_TOOLS.some((t) => t.tool === tool);

  useEffect(() => {
    let made: Engine | null = null;
    let gone = false;
    setFailed(false);
    Engine.create(async (id) => {
      const image = editor.state.doc.images[id];
      return image ? hostRef.current.loadImage(image) : null;
    }).then((e) => {
      if (gone) { e.dispose(); return; }
      made = e;
      editor.measure = e.measureText;
      editor.missing = e.missingGlyphs;
      editor.combine = e.combine;
      editor.outline = (n) => e.outlineText(n);
      editor.outlineStroke = e.outlineStroke;
      editor.histogram = e.histogram;
      setEngine(e);
      hostRef.current.onReady?.({ editor, engine: e });
    }).catch(() => { if (!gone) setFailed(true); });
    return () => {
      gone = true;
      editor.measure = undefined;
      editor.missing = undefined;
      editor.combine = undefined;
      editor.outline = undefined;
      editor.outlineStroke = undefined;
      editor.histogram = undefined;
      setEngine(null);
      made?.dispose();
    };
  }, [editor, attempt]);

  useEffect(() => {
    let lastVersion = editor.state.userChangeVersion;
    return editor.store.subscribe((s) => {
      if (s.busy || s.userChangeVersion === lastVersion) return;
      lastVersion = s.userChangeVersion;
      hostRef.current.onChange(s.doc);
    });
  }, [editor]);

  useEffect(() => {
    if (engine && focusNode) editor.reveal(focusNode);
  }, [engine, focusNode, editor]);

  useEffect(() => {
    const urls = new Map<string, Promise<string | null>>();
    editor.picture = (id) => {
      let url = urls.get(id);
      const image = editor.state.doc.images[id];
      if (!url) urls.set(id, url = image ? hostRef.current.loadImage(image).then((b) => b && URL.createObjectURL(b), () => null) : Promise.resolve(null));
      return url;
    };
    return () => { editor.picture = undefined; for (const url of urls.values()) void url.then((u) => { if (u) URL.revokeObjectURL(u); }); };
  }, [editor]);

  useEffect(() => {
    actions.onTell = (key, vars) => hostRef.current.onNotice(say(key, vars));
    editor.beforeSelect = takeOver;
    return () => { actions.onTell = null; editor.beforeSelect = null; };
  }, [actions, editor, say]);

  const noDraft = useCallback(() => setCommentDraft(null), []);

  const addFiles = useCallback(async (files: File[], at?: Point, into: string | null = null) => {
    const images: DesignImage[] = [];
    for (const file of files) {
      if (file.type === 'text/html' || /\.html?$/i.test(file.name)) { setImporting({ tab: 'html', html: await file.text() }); continue; }
      if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
        const drawing = file.size < 5_000_000 ? readSvg(await file.text()) : null;
        if (drawing) {
          const resolvedImages = await resolveSvgImages(drawing, (f) => hostRef.current.addImage(f));
          actions.addDrawing(drawing, file.name.replace(/\.svg$/i, '').slice(0, 80) || 'SVG', at, resolvedImages);
        } else hostRef.current.onNotice(say('imageFailed', { name: file.name }));
        continue;
      }
      const image = await hostRef.current.addImage(file).catch(() => null);
      if (image) images.push(image);
      else hostRef.current.onNotice(say('imageFailed', { name: file.name }));
    }
    actions.addImages(images, at, into);
  }, [actions, say]);

  const pickImage = useCallback((use?: (imageId: string) => void) => {
    useImage.current = use ?? null;
    picker.current?.click();
  }, []);

  /** The one selected frame that can be resized, if there is one. */
  const oneFrame = useCallback((): string | null => {
    const { doc, selection: ids } = editor.state;
    const n = ids.length === 1 ? doc.nodes[ids[0]] : null;
    return n?.type === 'frame' && !isInsideInstance(doc.nodes, n.id) ? n.id : null;
  }, [editor]);

  const replaceImage = useCallback(() => {
    const ids = editor.state.selection;
    pickImage((imageId) => actions.fillWithImage(ids, imageId));
  }, [editor, actions, pickImage]);

  /** Opens the library to pick another photo or icon for what is selected. */
  const replaceFrom = useCallback((kind: 'photo' | 'icon') => {
    editor.set({ replacing: { kind, ids: editor.state.selection }, panelsHidden: false });
    setLeftTab('assets');
    setAssetsPart(kind === 'photo' ? 'photos' : 'icons');
    if (window.innerWidth < 900) setMobileSheet('layers');
  }, [editor]);

  const traceImage = useCallback(async (id: string, kind: TraceKind, colors: number): Promise<boolean> => {
    const { doc, pageId } = editor.state;
    const n = doc.nodes[id];
    if (!engine || !n) return false;
    const { tracePicture } = await import('../trace');
    const { insertTrace } = await import('../model/trace');
    // What gets traced is what the layer shows: cropped, filtered and cut to its shape, but lying flat.
    const flat = { ...n, parentId: pageId, x: 0, y: 0, rotation: 0, skewX: undefined, skewY: undefined, warp: undefined, effects: [], strokes: [], opacity: 1, blendMode: 'normal' as const, repeat: undefined, mask: undefined, clipBelow: undefined };
    const picture = await engine.exportNode({ ...doc, nodes: { ...doc.nodes, [id]: flat } }, id, Math.min(4, 900 / Math.max(n.width, n.height)), 'png');
    const traced = await tracePicture(picture, kind, colors);
    if (!editor.state.doc.nodes[id]) return false;
    let made: string | null = null;
    editor.edit((e) => { made = insertTrace(e, id, traced.colors, traced.width, traced.height, setPaths); return made ? [made] : undefined; });
    return !!made;
  }, [editor, engine]);

  const outlineText = useCallback(() => {
    void actions.outlineText().catch(() => false).then((ok) => { if (!ok) hostRef.current.onNotice(say('outlineFailed')); });
  }, [actions, say]);

  const find = useCallback(() => {
    editor.set({ panelsHidden: false });
    setLeftTab('layers');
    setFinding(true);
  }, [editor]);

  const insertUrlImage = useCallback(async (url: string, title: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error('fetch-failed');
    const blob = await res.blob();
    const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
    const file = new File([blob], `${title.slice(0, 60) || 'reference'}.${ext}`, { type: blob.type || 'image/jpeg' });
    const image = await hostRef.current.addImage(file);
    if (!image) throw new Error('add-failed');
    actions.addImages([image]);
  }, [actions]);

  const saveFrameAsTemplate = useCallback(async (frameId?: string) => {
    const targetId = frameId ?? (editor.state.selection.length === 1 ? editor.state.selection[0] : null);
    if (!targetId || !hostRef.current.templates) return;
    const node = editor.state.doc.nodes[targetId];
    if (!node || node.type !== 'frame') return;
    let preview: string | undefined;
    if (engine) {
      try {
        const box = engine.exportBounds(editor.state.doc, targetId);
        const scale = Math.min(1, 240 / Math.max(box.width, box.height, 1));
        const blob = await engine.exportNode(editor.state.doc, targetId, scale, 'webp').catch(() => engine.exportNode(editor.state.doc, targetId, scale, 'png'));
        preview = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = () => reject(r.error);
          r.readAsDataURL(blob);
        });
      } catch {
        preview = undefined;
      }
    }
    const tpl = extractFrameTemplate(editor.state.doc, targetId, node.name, preview);
    if (!tpl) return;
    try {
      const saved = await hostRef.current.templates.save(tpl);
      setTemplates((prev) => [saved, ...prev.filter((t) => t.id !== saved.id)]);
      hostRef.current.onNotice(say('templateSaved', { name: saved.name }));
    } catch (err) {
      hostRef.current.onNotice(friendlyError(err, say('templateFailed')));
    }
  }, [editor, engine, say]);

  useEffect(() => {
    if (!host.templates) return;
    let live = true;
    void host.templates.list().then((list) => { if (live) setTemplates(list); }).catch(() => {});
    return () => { live = false; };
  }, [host.templates]);

  const rename = useCallback(() => {
    const [id] = editor.state.selection;
    if (!id) return;
    editor.set({ panelsHidden: false });
    setRenaming(id);
  }, [editor]);

  const quickActions = useCallback(() => setPaletteOpen((o) => !o), []);
  const copyStyle = useCallback(() => {
    if (actions.copyStyle()) hostRef.current.onNotice(say('styleCopied'));
  }, [actions, say]);
  const pasteStyle = useCallback(() => { actions.pasteStyle(); }, [actions]);
  const copyAsSvg = useCallback(async () => {
    const [id] = editor.state.selection;
    if (!engine || !id) return;
    try {
      const blob = await engine.exportSvg(editor.state.doc, id);
      await navigator.clipboard.writeText(await blob.text());
      hostRef.current.onNotice(say('copied'));
    } catch {
      hostRef.current.onNotice(say('copyFailed'));
    }
  }, [editor, engine, say]);
  const copyAsPng = useCallback(async () => {
    const [id] = editor.state.selection;
    if (!engine || !id) return;
    try {
      // As a promise: the browser only allows this during the click, and drawing can take longer than that.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': engine.exportNode(editor.state.doc, id, 2, 'png') })]);
      hostRef.current.onNotice(say('copied'));
    } catch {
      hostRef.current.onNotice(say('copyFailed'));
    }
  }, [editor, engine, say]);
  const extra = useMemo(() => ({ pickImage: () => pickImage(), addFiles: (files: File[]) => void addFiles(files), rename, find, outlineText, quickActions, copyStyle, pasteStyle, importHtml: (html: string) => setImporting({ tab: 'html', html }), figmaPasted: () => hostRef.current.onNotice(say('figPasted')) }), [say, pickImage, addFiles, rename, find, outlineText, quickActions, copyStyle, pasteStyle]);
  useShortcuts(actions, extra);

  const paletteCommands = useMemo((): PaletteCommand[] => {
    if (!paletteOpen && !toolsOpen) return [];
    const none = !actions.has;
    const { canMake, instances, changed } = actions.components;
    return [
      { id: 'proto-play', label: say('protoPlay'), group: say('protoMode'), disabled: !engine, run: () => setPlaying(true) },
      { id: 'proto-mode', label: say('protoMode'), group: say('protoMode'), run: () => editor.setProtoMode(!editor.state.protoMode) },
      { id: 'versions', label: say('versions'), group: say('fileName'), disabled: !host.versions, run: () => setVersionsOpen(true) },
      { id: 'share-design', label: say('shareLinkTitle'), group: say('fileName'), disabled: !host.share, run: () => setShareOpen(true) },
      { id: 'dev', label: say('devModeTitle'), group: say('inspectTitle'), keys: 'Shift+D', run: () => editor.setDevMode(!editor.state.devMode) },
      { id: 'rulers', label: say('rulers'), group: say('canvas'), keys: 'Shift+R', run: () => editor.set({ showRulers: !editor.state.showRulers }) },
      { id: 'proof', label: say('proof'), group: say('canvas'), run: () => editor.set({ proof: !editor.state.proof }) },
      { id: 'clear-guides', label: say('clearGuides'), group: say('canvas'), disabled: !hasGuides || devMode, run: actions.clearGuides },
      { id: 'tab-tokens', label: say('tokens'), group: say('layersPanel'), run: () => { editor.set({ panelsHidden: false }); setLeftTab('tokens'); } },
      ...([['templates', 'templates'], ['text', 'fontPairs'], ['elements', 'partElements'], ['icons', 'partIcons'], ['emoji', 'partEmoji'], ['photos', 'partPhotos'], ['people', 'partPeople'], ['textures', 'partTextures'], ['mockups', 'partMockups'], ['data', 'partData']] as const).map(([part, key]) => ({ id: `library-${part}`, label: say(key), group: say('tabAssets'), run: () => { editor.set({ panelsHidden: false }); setLeftTab('assets'); setAssetsPart(part); if (window.innerWidth < 900) setMobileSheet('layers'); } })),
      { id: 'tab-assets', label: say('tabAssets'), group: say('layersPanel'), run: () => { editor.set({ panelsHidden: false }); setLeftTab('assets'); } },
      { id: 'tab-refs', label: say('refsTitle'), group: say('layersPanel'), run: () => { editor.set({ panelsHidden: false }); setLeftTab('refs'); } },
      { id: 'find', label: say('find'), group: say('layersPanel'), keys: 'Ctrl+F', run: find },
      { id: 'zoom-fit', label: say('zoomFit'), group: say('zoom'), keys: 'Shift+1', run: () => editor.zoomToFit() },
      { id: 'zoom-100', label: say('zoom100'), group: say('zoom'), keys: 'Shift+0', run: () => editor.zoomTo(1) },
      { id: 'zoom-sel', label: say('zoomSelection'), group: say('zoom'), keys: 'Shift+2', disabled: none, run: () => editor.zoomToSelection() },
      { id: 'tool-select', label: say('select'), group: say('tools'), keys: 'V', disabled: devMode, run: () => actions.setTool('select') },
      { id: 'tool-scale', label: say('scale'), group: say('tools'), keys: 'K', disabled: devMode, run: () => actions.setTool('scale') },
      { id: 'tool-frame', label: say('frame'), group: say('tools'), keys: 'F', disabled: devMode, run: () => actions.setTool('frame') },
      { id: 'tool-rect', label: say('rectangle'), group: say('tools'), keys: 'R', disabled: devMode, run: () => actions.setTool('rectangle') },
      { id: 'tool-ellipse', label: say('ellipse'), group: say('tools'), keys: 'O', disabled: devMode, run: () => actions.setTool('ellipse') },
      { id: 'tool-pen', label: say('pen'), group: say('tools'), keys: 'P', disabled: devMode, run: () => actions.setTool('pen') },
      { id: 'tool-pencil', label: say('pencil'), group: say('tools'), keys: 'Shift+P', disabled: devMode, run: () => actions.setTool('pencil') },
      { id: 'tool-text', label: say('text'), group: say('tools'), keys: 'T', disabled: devMode, run: () => actions.setTool('text') },
      { id: 'tool-comment', label: say('comment'), group: say('tools'), keys: 'C', disabled: devMode, run: () => actions.setTool('comment') },
      ...(['polygon', 'star', 'line', 'arrow', 'brush', 'eraser', 'lasso', 'width-tool', 'shape-builder', 'knife', 'scissors', 'bucket'] as const).map((t) => ({ id: `tool-${t}`, label: say(t), group: say('tools'), keys: TOOLBAR.find((k) => k.tool === t)!.key || undefined, disabled: devMode, run: () => actions.setTool(t) })),
      { id: 'pivot', label: say('pivot'), group: say('transform'), disabled: editor.state.selection.length !== 1 || devMode, run: () => editor.set({ showPivot: true, tool: 'select' }) },
      ...(host.branches ? [{ id: 'branches', label: say('branches'), group: say('fileName'), find: 'branch merge diff cabang gabung bandingkan', disabled: devMode, run: () => setBranching(true) }] : []),
      { id: 'import-html', label: say('importMenu'), group: say('importTitle'), find: 'html css web website code kode', disabled: devMode, run: () => setImporting({ tab: 'html' }) },
      { id: 'import-figma', label: say('importFigmaMenu'), group: say('importTitle'), find: 'fig link token', disabled: devMode, run: () => setImporting({ tab: 'figma' }) },
      { id: 'move-to-frame', label: say('moveToFrame'), group: say('layer'), find: 'reparent pindah', disabled: none || devMode, run: () => setPicking('frame') },
      { id: 'paste-in-place', label: say('pasteInPlace'), group: say('layer'), keys: 'Ctrl+Shift+V', disabled: devMode, run: () => paste(true) },
      { id: 'as-mobile', label: say('asMobile'), group: say('frame'), find: 'responsive phone hp ponsel breakpoint', disabled: !actions.canMobile || devMode, run: actions.duplicateAsMobile },
      { id: 'swap-component', label: say('swapFor'), group: say('component'), disabled: !instances || devMode, run: () => setPicking('component') },
      ...(['front', 'forward', 'backward', 'back'] as const).map((how) => ({ id: `order-${how}`, label: say(({ front: 'toFront', forward: 'forward', backward: 'backward', back: 'toBack' } as const)[how]), group: say('layer'), keys: { front: 'Ctrl+Shift+]', forward: 'Ctrl+]', backward: 'Ctrl+[', back: 'Ctrl+Shift+[' }[how], disabled: none || devMode, run: () => actions.arrange(how) })),
      { id: 'auto-layout', label: say('addLayout'), group: say('autoLayout'), keys: 'Shift+A', disabled: none || devMode, run: actions.autoLayout },
      { id: 'group', label: say('groupIt'), group: say('layer'), keys: 'Ctrl+G', disabled: none || devMode, run: actions.group },
      { id: 'frame-sel', label: say('frameIt'), group: say('layer'), keys: 'Ctrl+Alt+G', disabled: none || devMode, run: actions.frame },
      { id: 'ungroup', label: say('ungroup'), group: say('layer'), keys: 'Ctrl+Shift+G', disabled: none || !actions.canUngroup || devMode, run: actions.ungroup },
      { id: 'make-comp', label: say('makeComponent'), group: say('component'), keys: 'Ctrl+Alt+K', disabled: !canMake || devMode, run: actions.makeComponents },
      { id: 'save-template', label: say('saveAsTemplate'), group: say('component'), disabled: devMode || !host.templates || editor.state.selection.length !== 1 || editor.state.doc.nodes[editor.state.selection[0]]?.type !== 'frame', run: () => void saveFrameAsTemplate() },
      { id: 'detach', label: say('detach'), group: say('component'), keys: 'Ctrl+Alt+B', disabled: !instances || devMode, run: actions.detachInstances },
      { id: 'reset-changes', label: say('resetChanges'), group: say('component'), disabled: !changed || devMode, run: actions.resetChanges },
      { id: 'mask', label: say('mask'), group: say('layer'), keys: 'Ctrl+Alt+M', disabled: none || devMode, run: actions.mask },
      { id: 'mask-shapes', label: say('maskShapes'), group: say('layer'), disabled: none || devMode, run: actions.maskTogether },
      { id: 'clip-below', label: say(actions.isClipped ? 'unclip' : 'clipBelowIt'), group: say('layer'), keys: 'Ctrl+Alt+Shift+M', disabled: !actions.canClip || devMode, run: () => actions.clipBelow() },
      { id: 'distort', label: say('distort'), group: say('transform'), disabled: editor.state.selection.length !== 1 || devMode, run: () => actions.editWarp(2) },
      { id: 'warp-3', label: say('warpBy', { n: 3 }), group: say('transform'), disabled: editor.state.selection.length !== 1 || devMode, run: () => actions.editWarp(3) },
      { id: 'warp-4', label: say('warpBy', { n: 4 }), group: say('transform'), disabled: editor.state.selection.length !== 1 || devMode, run: () => actions.editWarp(4) },
      { id: 'reset-transform', label: say('resetTransform'), group: say('transform'), disabled: none || devMode, run: actions.resetTransform },
      { id: 'flatten', label: say('flatten'), group: say('vector'), keys: 'Ctrl+E', disabled: none || devMode, run: actions.flatten },
      { id: 'outline-stroke', label: say('outlineStroke'), group: say('vector'), keys: 'Ctrl+Shift+O', disabled: !actions.canOutlineStroke || devMode, run: actions.outlineStroke },
      { id: 'outline', label: say('outlineText'), group: say('text'), keys: 'Ctrl+E', disabled: !actions.isText || devMode, run: outlineText },
      { id: 'tidy-up', label: say('tidyUp'), group: say('place'), disabled: editor.state.selection.length < 2 || devMode, run: actions.tidyUp },
      { id: 'flip-x', label: say('flipX'), group: say('turnAndFlip'), keys: 'Shift+H', disabled: none || devMode, run: () => actions.flip('x') },
      { id: 'flip-y', label: say('flipY'), group: say('turnAndFlip'), keys: 'Shift+V', disabled: none || devMode, run: () => actions.flip('y') },
      { id: 'turn-90', label: say('quarterTurn'), group: say('turnAndFlip'), disabled: none || devMode, run: actions.quarterTurn },
      { id: 'copy-style', label: say('copyStyle'), group: say('layer'), keys: 'Ctrl+Alt+C', disabled: none || devMode, run: copyStyle },
      { id: 'paste-style', label: say('pasteStyle'), group: say('layer'), keys: 'Ctrl+Alt+V', disabled: none || !actions.hasCopiedStyle || devMode, run: pasteStyle },
      { id: 'copy-png', label: say('copyAsPng'), group: say('export'), disabled: none || !engine, run: () => void copyAsPng() },
      { id: 'copy-svg', label: say('copyAsSvg'), group: say('export'), disabled: none || !engine, run: () => void copyAsSvg() },
      { id: 'resize-copies', label: say('resizeMenu'), group: say('frame'), disabled: devMode || !oneFrame(), run: () => setResizing(oneFrame()) },
      { id: 'repeat', label: say('repeatAdd'), group: say('layer'), disabled: !actions.has || devMode, run: () => actions.setRepeat((r, n) => r ?? newRepeat('linear', n)) },
      { id: 'repeat-circle', label: `${say('repeat')}: ${say('repeatRadial')}`, group: say('layer'), disabled: !actions.has || devMode, run: () => actions.setRepeat((r, n) => (r?.kind === 'radial' ? r : newRepeat('radial', n))) },
      { id: 'repeat-flatten', label: `${say('repeat')}: ${say('repeatFlatten')}`, group: say('layer'), disabled: !editor.state.selection.some((id) => editor.state.doc.nodes[id]?.repeat) || devMode, run: actions.flattenRepeat },
      ...(([['drop-shadow', 'dropShadow'], ['inner-shadow', 'innerShadow'], ['outer-glow', 'outerGlow'], ['inner-glow', 'innerGlow'], ['layer-blur', 'layerBlur'], ['background-blur', 'backgroundBlur'], ['texture', 'textureEffect']] as const).map(([type, key]) => ({
        id: `fx-${type}`, label: say('addEffectNamed', { name: say(key) }), group: say('effects'), disabled: devMode || !actions.has || (['inner-shadow', 'inner-glow', 'background-blur'].includes(type) && editor.state.selection.some((id) => ['text', 'group', 'line'].includes(editor.state.doc.nodes[id]?.type))),
        run: () => actions.patch((n) => ({ effects: [...n.effects, newEffect(type)] })),
      }))),
      ...TEXT_EFFECTS.map((kind) => ({ id: `text-${kind}`, label: say(FX_NAMES[kind]), group: say('textEffects'), disabled: devMode || !actions.isText, run: () => actions.patch((n) => textEffect(n, kind)) })),
      { id: 'replace-image', label: say(actions.hasPhoto ? 'replaceImage' : 'choosePhoto'), group: say('image'), disabled: !actions.holdsPhoto || devMode, run: replaceImage },
      { id: 'replace-from-photos', label: say('fromPhotos'), group: say('image'), disabled: !actions.holdsPhoto || devMode, run: () => replaceFrom('photo') },
      { id: 'swap-icon', label: say('swapIcon'), group: say('partIcons'), disabled: !actions.isIcon || devMode, run: () => replaceFrom('icon') },
      { id: 'placeholder', label: say(actions.isPlaceholder ? 'placeholderOff' : 'placeholderOn'), group: say('image'), disabled: !actions.holdsPhoto || devMode, run: actions.togglePlaceholder },
      ...FRAME_SIZES.map((s) => ({ id: `size-${s.id}`, label: `${say('frame')}: ${lang === 'id' ? s.idn : s.en} (${s.width} × ${s.height})`, group: say('framePresets'), find: s.find, disabled: devMode, run: () => actions.addFrame(lang === 'id' ? s.idn : s.en, s.width, s.height, s.mm ? NEW_PRINT : undefined) })),
    ];
  }, [paletteOpen, toolsOpen, actions, editor, say, find, outlineText, hasGuides, devMode, copyStyle, pasteStyle, copyAsPng, copyAsSvg, engine, host.versions]);

  const statusText = say(({
    saved: 'saved', local: 'savedHere', saving: 'saving', offline: 'savedOffline', failed: 'saveFailed', 'too-large': 'tooLarge',
  } as const)[status]);

  const paste = (inPlace: boolean) => {
    void actions.clipboardRead().then((text) => {
      if (!text) { host.onNotice(say('pasteHint')); return; }
      const clip = Actions.readClip(text);
      if (clip) actions.paste(clip, inPlace);
      else if (isSvg(text)) void addFiles([new File([text], 'SVG.svg', { type: 'image/svg+xml' })]);
      else actions.pasteText(text.trim());
    });
  };
  /** What there is to pick from, for "Move to frame" and "Swap component". */
  const choices = (): PaletteCommand[] => {
    const { doc, selection: ids } = editor.state;
    if (picking === 'component') {
      const now = doc.nodes[ids[0]]?.instanceOf;
      return Object.values(doc.nodes).filter((n) => n.component && n.id !== now && !ids.some((id) => componentAbove(doc.nodes, id) === n.id)).map((n) => {
        const set = setOf(doc.nodes, n.id);
        return { id: n.id, label: set ? `${shownName(doc.nodes[set].name)}: ${Object.values(n.variant ?? {}).join(', ')}` : shownName(n.name), group: say('components'), run: () => editor.edit((e) => { ids.forEach((id) => swapInstance(e, id, n.id)); return ids; }) };
      }).sort((a, b) => a.label.localeCompare(b.label));
    }
    const name = (id: string) => (doc.nodes[id] ? layerName(doc.nodes[id]) : doc.pages[id]?.name ?? '');
    const here = editor.state.pageId;
    const frames = actions.destinations.map((n) => ({ n, page: pageOf(doc.nodes, n.id) }));
    return sortedPages(doc).sort((a, b) => Number(b.id === here) - Number(a.id === here)).flatMap((p) => [
      ...frames.filter((f) => f.page === p.id).map(({ n }) => ({ id: n.id, label: layerName(n), group: pathOf(doc.nodes, n.id, name), run: () => actions.moveTo(n.id) })),
      ...(ids.every((id) => doc.nodes[id]?.parentId === p.id) ? [] : [{ id: p.id, label: say('moveOut', { name: p.name }), group: say('pages'), run: () => actions.moveTo(p.id) }]),
    ]);
  };
  const menuItems = (): MenuItem[] => {
    const none = !actions.has;
    const { canMake, canCombine, isMain, instances, changed, main } = actions.components;
    return [
      { label: say('copy'), keys: 'Ctrl+C', disabled: none, run: () => actions.copyOut(false) },
      { label: say('cut'), keys: 'Ctrl+X', disabled: none, run: () => actions.copyOut(true) },
      { label: say('paste'), keys: 'Ctrl+V', run: () => paste(false) },
      { label: say('pasteInPlace'), keys: 'Ctrl+Shift+V', run: () => paste(true) },
      { label: say('duplicate'), keys: 'Ctrl+D', disabled: none, run: actions.duplicate },
      { label: say('moveToFrame'), disabled: none, run: () => setPicking('frame') },
      ...(actions.canMobile ? [{ label: say('asMobile'), run: actions.duplicateAsMobile }] : []),
      { label: say('copyStyle'), keys: 'Ctrl+Alt+C', disabled: none, run: copyStyle },
      { label: say('pasteStyle'), keys: 'Ctrl+Alt+V', disabled: none || !actions.hasCopiedStyle, run: pasteStyle },
      { label: say('copyAsPng'), disabled: none || !engine, run: () => void copyAsPng() },
      { label: say('copyAsSvg'), disabled: none || !engine, run: () => void copyAsSvg() },
      'line',
      { label: say('groupIt'), keys: 'Ctrl+G', disabled: none, run: actions.group },
      { label: say('frameIt'), keys: 'Ctrl+Alt+G', disabled: none, run: actions.frame },
      { label: say('mask'), keys: 'Ctrl+Alt+M', disabled: none, run: actions.mask },
      ...(editor.state.selection.length > 1 ? [{ label: say('maskShapes'), run: actions.maskTogether }] : []),
      ...(actions.canClip ? [{ label: say(actions.isClipped ? 'unclip' : 'clipBelowIt'), keys: 'Ctrl+Alt+Shift+M', run: () => actions.clipBelow() }] : []),
      actions.isText ? { label: say('outlineText'), keys: 'Ctrl+E', run: outlineText } : { label: say('flatten'), keys: 'Ctrl+E', disabled: none, run: actions.flatten },
      ...(actions.canOutlineStroke ? [{ label: say('outlineStroke'), keys: 'Ctrl+Shift+O', run: actions.outlineStroke }] : []),
      ...(oneFrame() ? [{ label: say('resizeMenu'), run: () => setResizing(oneFrame()) }] : []),
      ...(actions.isIcon ? [{ label: say('swapIcon'), run: () => replaceFrom('icon') }] : []),
      ...(actions.canCrop ? [{ label: say('cropImage'), run: actions.startCrop }] : []),
      ...(actions.holdsPhoto ? [{ label: say(actions.hasPhoto ? 'replaceImage' : 'choosePhoto'), run: replaceImage }, { label: say('fromPhotos'), run: () => replaceFrom('photo') }, { label: say(actions.isPlaceholder ? 'placeholderOff' : 'placeholderOn'), run: actions.togglePlaceholder }] : []),
      ...(editor.state.selection.length >= 2 ? [{ label: say('tidyUp'), run: actions.tidyUp }] : []),
      { label: say('flipX'), keys: 'Shift+H', disabled: none, run: () => actions.flip('x') },
      { label: say('flipY'), keys: 'Shift+V', disabled: none, run: () => actions.flip('y') },
      { label: say('addLayout'), keys: 'Shift+A', disabled: none, run: actions.autoLayout },
      { label: say('ungroup'), keys: 'Ctrl+Shift+G', disabled: none || !actions.canUngroup, run: actions.ungroup },
      'line',
      { label: say('makeComponent'), keys: 'Ctrl+Alt+K', disabled: !canMake, run: actions.makeComponents },
      ...(host.templates && editor.state.selection.length === 1 && editor.state.doc.nodes[editor.state.selection[0]]?.type === 'frame'
        ? [{ label: say('saveAsTemplate'), run: () => void saveFrameAsTemplate() }]
        : []),
      ...(isMain ? [{ label: say('addVariant'), run: () => actions.addVariant(say('variant')) }] : []),
      ...(canCombine ? [{ label: say('combineVariants'), run: () => actions.combineVariants(say('variant')) }] : []),
      ...(main ? [{ label: say('goToMain'), run: actions.goToMain }] : []),
      ...(changed ? [{ label: say('resetChanges'), run: actions.resetChanges }] : []),
      ...(instances ? [{ label: say('swapFor'), run: () => setPicking('component') }] : []),
      ...(instances ? [{ label: say('detach'), keys: 'Ctrl+Alt+B', run: actions.detachInstances }] : []),
      'line',
      { label: say('toFront'), keys: 'Ctrl+Shift+]', disabled: none, run: () => actions.arrange('front') },
      { label: say('forward'), keys: 'Ctrl+]', disabled: none, run: () => actions.arrange('forward') },
      { label: say('backward'), keys: 'Ctrl+[', disabled: none, run: () => actions.arrange('backward') },
      { label: say('toBack'), keys: 'Ctrl+Shift+[', disabled: none, run: () => actions.arrange('back') },
      'line',
      { label: say('sameFill'), disabled: none, run: () => actions.selectSame('fill') },
      { label: say('sameFont'), disabled: none, run: () => actions.selectSame('font') },
      { label: say('rename'), keys: 'F2', disabled: none, run: rename },
      { label: `${say('hide')} / ${say('show')}`, keys: 'Ctrl+Shift+H', disabled: none, run: actions.toggleHidden },
      { label: `${say('lock')} / ${say('unlock')}`, keys: 'Ctrl+Shift+L', disabled: none, run: actions.toggleLocked },
      { label: say('delete'), keys: 'Del', disabled: none, danger: true, run: actions.delete },
    ];
  };

  return (
    <div className="de-root" data-hidden={hidden || undefined} data-sheet={mobileSheet ?? undefined} data-dev={devMode || undefined}>
      <header className="de-mobile-bar" aria-label={say('fileName')}>
        <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>
        <div className="de-mobile-bar__title">
          <strong>{name}</strong>
          <div className="de-status-row">
            <span data-status={status}>{statusText}</span>
            {canRetry && (
              <button type="button" className="de-retry-btn" onClick={() => host.onRetry?.()}>
                <RotateCw size={11} />
                <span>{say('retry')}</span>
              </button>
            )}
          </div>
        </div>
        <div className="de-mobile-bar__actions">
          {!devMode && (
            <>
              <IconButton label={say('undo')} disabled={!canUndo} onClick={() => editor.undo()}><Undo2 size={17} /></IconButton>
              <IconButton label={say('redo')} disabled={!canRedo} onClick={() => editor.redo()}><Redo2 size={17} /></IconButton>
            </>
          )}
          <IconButton
            label={say('protoPlay')}
            disabled={!engine}
            onClick={() => setPlaying(true)}
          >
            <Play size={16} />
          </IconButton>
          <IconButton
            label={say('devModeTitle')}
            on={devMode}
            onClick={() => editor.setDevMode(!devMode)}
          >
            <Code2 size={17} />
          </IconButton>
          <IconButton label={say('fitScreen')} onClick={() => editor.zoomToFit()}><Maximize2 size={16} /></IconButton>
          <IconButton
            label={say('layers')}
            on={mobileSheet === 'layers'}
            onClick={() => setMobileSheet((s) => (s === 'layers' ? null : 'layers'))}
          >
            <Layers size={17} />
          </IconButton>
          <IconButton
            label={devMode ? say('inspectTitle') : protoMode ? say('protoMode') : say('properties')}
            on={mobileSheet === 'props'}
            className={hasSelection ? 'de-has-selection' : undefined}
            onClick={() => setMobileSheet((s) => (s === 'props' ? null : 'props'))}
          >
            <SlidersHorizontal size={17} />
          </IconButton>
          <IconButton
            label={say('moreActions')}
            className={protoMode ? 'de-has-selection' : undefined}
            aria-haspopup="menu"
            aria-expanded={Boolean(mobileMoreMenu)}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMobileMoreMenu({ x: r.right, y: r.bottom + 4 });
            }}
          >
            <MoreHorizontal size={17} />
          </IconButton>
        </div>
      </header>

      {mobileSheet && (
        <div
          className="de-sheet-backdrop"
          aria-hidden="true"
          onClick={() => setMobileSheet(null)}
        />
      )}

      {!hidden && (
        <aside
          className="de-side de-side--left"
          data-mobile-open={mobileSheet === 'layers' || undefined}
          aria-label={say('layersPanel')}
        >
          <header className="de-file">
            <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>
            <div>
              <h1>
                <EditableName click value={name} label={say('fileName')} editing={renamingFile} onEditing={setRenamingFile}
                  onSave={(next) => editor.edit((e) => { e.name = next; })} />
              </h1>
              <div className="de-status-row">
                <p data-status={status}>{statusText}</p>
                {host.branch && <button type="button" className="de-branch" title={say('branchPill', { name: host.branch.name })} onClick={() => setBranching(true)}><GitBranch size={11} aria-hidden="true" /><span>{host.branch.name}</span></button>}
                {canRetry && (
                  <button type="button" className="de-retry-btn" onClick={() => host.onRetry?.()}>
                    <RotateCw size={11} />
                    <span>{say('retry')}</span>
                  </button>
                )}
              </div>
            </div>
            {host.branches && <IconButton label={say('branches')} onClick={() => setBranching(true)}><GitBranch size={16} /></IconButton>}
          </header>
          <div className="de-sheet-head">
            <strong>{say('layersPanel')}</strong>
            <IconButton label={say('close')} onClick={() => setMobileSheet(null)}><X size={16} /></IconButton>
          </div>
          <h2 className="sr-only">{say('layersPanel')}</h2>
          <div className="de-left-tabs" role="tablist" aria-label={say('layersPanel')} onKeyDown={(e) => moveInRow(e, true)}>
            {(['layers', 'tokens', 'assets', 'refs'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`de-tab-${tab}`}
                aria-selected={leftTab === tab}
                aria-controls="de-left-panel"
                tabIndex={leftTab === tab ? 0 : -1}
                className={tab === 'tokens' && hasSpaceTokenUpdate ? 'de-tab-dot' : undefined}
                onClick={() => setLeftTab(tab)}
              >
                {say(tab === 'layers' ? 'tabLayers' : tab === 'tokens' ? 'tabTokens' : tab === 'assets' ? 'tabAssets' : 'tabRefs')}
              </button>
            ))}
          </div>
          <div id="de-left-panel" className="de-left-panel" role="tabpanel" aria-labelledby={`de-tab-${leftTab}`}>
          {leftTab === 'layers' && (
            <LayersPanel actions={actions} renaming={renaming} onRenaming={setRenaming} finding={finding} onFinding={setFinding} onMenu={(x, y) => { if (!editor.state.devMode) setMenu({ x, y }); }} />
          )}
          {leftTab === 'tokens' && (
            <TokensPanel
              actions={actions}
              spaceTokens={host.spaceTokens ?? null}
              onSaveSpaceTokens={host.onSaveSpaceTokens}
              onNotice={host.onNotice}
              readOnly={devMode}
            />
          )}
          {leftTab === 'assets' && (
            <AssetsPanel
              actions={actions}
              spaceLibrary={host.spaceLibrary ?? null}
              onPublishLibrary={host.onSaveSpaceLibrary}
              brand={brandInUse}
              photos={photoSource}
              exports={host.exports}
              part={assetsPart}
              onPart={setAssetsPart}
              templates={templates}
              onSaveTemplate={host.templates ? saveFrameAsTemplate : undefined}
              onRenameTemplate={host.templates ? async (id, nextName) => {
                await host.templates!.rename(id, nextName);
                setTemplates((prev) => prev.map((t) => (t.id === id ? { ...t, name: nextName } : t)));
              } : undefined}
              onDeleteTemplate={host.templates ? async (id) => {
                await host.templates!.remove(id);
                setTemplates((prev) => prev.filter((t) => t.id !== id));
              } : undefined}
              onNotice={host.onNotice}
              readOnly={devMode}
            />
          )}
          {leftTab === 'refs' && (
            <RefsPanel
              actions={actions}
              refs={host.references}
              onInsertUrlImage={insertUrlImage}
              onNotice={host.onNotice}
              readOnly={devMode}
            />
          )}
          </div>
        </aside>
      )}

      <main className="de-stage">
        {engine ? (
          <>
            <Announcer editor={editor} trouble={status === 'failed' || status === 'offline' || status === 'too-large' ? statusText : null} />
            <DesignCanvas
              editor={editor} engine={engine} label={say('canvas')} hint={say('canvasKeys')}
              onContextMenu={(x, y) => { if (!editor.state.devMode) setMenu({ x, y }); }}
              onDropFiles={(files, at, into) => { if (!editor.state.devMode) void addFiles(files, at, into); }}
              onCommentAt={setCommentDraft}
              onDropPhoto={(at, into) => { if (!editor.state.devMode) actions.dropPhoto?.(at, into); }}
            />
            {host.workspaceLinks && (
              <LayerLinksOverlay editor={editor} workspaceLinks={host.workspaceLinks} />
            )}
            <PeerCursors editor={editor} />
            {host.comments && <DesignComments editor={editor} api={host.comments} draftAt={commentDraft} onDraftDone={noDraft} onNotice={host.onNotice} />}
          </>
        ) : (
          <div className="de-wait" role="status">
            {failed ? (
              <>
                <strong>{say('loadFailed')}</strong>
                <p>{say('loadFailedHint')}</p>
                <button type="button" className="btn btn--primary" onClick={() => setAttempt((n) => n + 1)}>{say('tryAgain')}</button>
              </>
            ) : say('loading')}
          </div>
        )}
        {devMode || protoMode ? (
          <div className="de-toolbar de-toolbar--dev" role="status">
            {hidden && <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>}
            {protoMode ? <Waypoints size={15} aria-hidden="true" /> : <Code2 size={15} aria-hidden="true" />}
            <span className="de-dev-pill-label">{say(protoMode ? 'protoToolbarHint' : 'devModeHint')}</span>
            {protoMode && engine && (
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setPlaying(true)}>
                <Play size={12} />
                <span>{say('protoPlay')}</span>
              </button>
            )}
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { editor.setDevMode(false); editor.setProtoMode(false); }}>
              {say('close')}
            </button>
          </div>
        ) : (
          <div className={`de-toolbar${narrow ? ' de-toolbar--short' : snug ? ' de-toolbar--snug' : ''}`} role="toolbar" aria-label={say('tools')} onKeyDown={moveInRow}>
            {hidden && <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>}
            {TOOLBAR.map(({ tool: t, icon: Icon, key, primary, rare }) => (
              <IconButton
                key={t}
                label={say(t)}
                hint={key || undefined}
                on={tool === t}
                className={primary ? undefined : `de-tool-desktop-only de-tool-extra${rare ? ' de-tool-rare' : ''}`}
                onClick={() => { actions.setTool(t); focusCanvas(); }}
              >
                <Icon size={18} />
              </IconButton>
            ))}
            <IconButton
              label={say('moreTools')}
              className={`de-tool-mobile-only de-tool-rest${secondaryActive ? ' de-has-selection' : ''}`}
              aria-haspopup="menu"
              aria-expanded={Boolean(moreToolsMenu)}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMoreToolsMenu({ x: Math.max(8, r.left - 80), y: Math.max(56, r.top - 220) });
              }}
            >
              <Plus size={18} />
            </IconButton>
            <IconButton label={say('allTools')} onClick={() => setToolsOpen(true)}><Shapes size={18} /></IconButton>
            <IconButton label={say('image')} hint="Ctrl+Shift+K" onClick={() => pickImage()}><ImageIcon size={18} /></IconButton>
            <span className="de-toolbar__line de-tool-desktop-only" />
            <IconButton label={say('undo')} hint="Ctrl+Z" className="de-tool-desktop-only" disabled={!canUndo} onClick={() => editor.undo()}><Undo2 size={18} /></IconButton>
            <IconButton label={say('redo')} hint="Ctrl+Shift+Z" className="de-tool-desktop-only" disabled={!canRedo} onClick={() => editor.redo()}><Redo2 size={18} /></IconButton>
          </div>
        )}
      </main>

      {!hidden && (
        <aside
          className="de-side de-side--right"
          data-mobile-open={mobileSheet === 'props' || undefined}
          aria-label={devMode ? say('inspectTitle') : say('properties')}
          onMouseDown={(e) => {
            // Buttons shouldn't take the selection away from the words they style; fields have to.
            if (editor.state.editingText && !(e.target as HTMLElement).closest('input, select')) e.preventDefault();
          }}
        >
          <div className="de-sheet-head">
            <strong>{devMode ? say('inspectTitle') : protoMode ? say('protoMode') : say('properties')}</strong>
            <div className="de-sheet-head__right">
              <button
                type="button"
                className="de-sheet-zoom"
                onClick={() => editor.zoomToFit()}
              >
                {Math.round(zoom * 100)}% · {say('zoomFit')}
              </button>
              <IconButton label={say('close')} onClick={() => setMobileSheet(null)}><X size={16} /></IconButton>
            </div>
          </div>
          <header className="de-zoom">
            <div className="de-zoom__modes">
              <IconButton
                label={say('protoMode')}
                on={protoMode}
                onClick={() => editor.setProtoMode(!protoMode)}
              >
                <Waypoints size={15} />
              </IconButton>
              <button
                type="button"
                className="de-dev-toggle"
                aria-pressed={devMode}
                title={`${say('devModeTitle')} (Shift+D)`}
                onClick={() => editor.setDevMode(!devMode)}
              >
                <Code2 size={14} />
                <span>{say('devMode')}</span>
              </button>
              <IconButton
                label={say('protoPlay')}
                disabled={!engine}
                onClick={() => setPlaying(true)}
              >
                <Play size={15} />
              </IconButton>
              {host.versions && (
                <IconButton
                  label={say('versions')}
                  onClick={() => setVersionsOpen(true)}
                >
                  <History size={15} />
                </IconButton>
              )}
              {host.share && (
                <IconButton
                  label={say('shareDesign')}
                  onClick={() => setShareOpen(true)}
                >
                  <Share2 size={15} />
                </IconButton>
              )}
            </div>
            {proof && <button type="button" className="de-proof" aria-label={say('proofOff')} title={say('proofOff')} onClick={() => editor.set({ proof: false })}>CMYK</button>}
            <PeopleHere editor={editor} />
            <button type="button" aria-haspopup="menu" aria-label={`${say('zoom')} ${Math.round(zoom * 100)}%`} onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setZoomMenu({ x: r.left, y: r.bottom + 4 });
            }}>{Math.round(zoom * 100)}%<ChevronDown size={13} /></button>
          </header>
          {devMode ? (
            <InspectPanel actions={actions} spaceName={host.spaceName} onNotice={host.onNotice} engine={engine}>
              {engine && hasSelection && <ExportSection actions={actions} engine={engine} host={host} inspectOnly />}
            </InspectPanel>
          ) : protoMode ? (
            <PrototypePanel actions={actions} device={previewDevice} onDevice={setPreviewDevice} onPlay={() => setPlaying(true)} />
          ) : (
            <PropertiesPanel onTrace={devMode ? undefined : traceImage}
              actions={actions}
              onPickImage={pickImage}
              onReplaceFrom={replaceFrom}
              customFonts={customFonts}
              onUploadFont={host.customFonts ? handleUploadCustomFont : undefined}
              onDeleteFont={host.customFonts ? handleDeleteCustomFont : undefined}
              workspaceLinks={host.workspaceLinks}
              onNotice={host.onNotice}
            >
              {engine && <ExportSection actions={actions} engine={engine} host={host} />}
            </PropertiesPanel>
          )}
        </aside>
      )}

      {resizing && editor.state.doc.nodes[resizing] && (
        <Suspense fallback={null}>
          <ResizeDialog
            name={layerName(editor.state.doc.nodes[resizing])} width={editor.state.doc.nodes[resizing].width} height={editor.state.doc.nodes[resizing].height}
            onClose={() => { setResizing(null); focusCanvas(); }}
            onResize={(sizes) => { const id = resizing; setResizing(null); void import('../model/resizeCopies').then((m) => { editor.edit((e) => m.resizeCopies(e, id, sizes)); editor.zoomToSelection(); focusCanvas(); }); }}
          />
        </Suspense>
      )}

      {branching && host.branches && (
        <Suspense fallback={null}>
          <BranchesDialog editor={editor} api={host.branches} loadImage={(image) => hostRef.current.loadImage(image)} onNotice={host.onNotice} onClose={() => setBranching(false)} />
        </Suspense>
      )}

      {importing && (
        <Suspense fallback={null}>
          <ImportDialog editor={editor} start={importing.tab} html={importing.html} addImage={(f) => hostRef.current.addImage(f)} onClose={() => setImporting(null)} />
        </Suspense>
      )}

      {moreToolsMenu && (
        <Menu
          x={moreToolsMenu.x}
          y={moreToolsMenu.y}
          label={say('moreTools')}
          onClose={() => setMoreToolsMenu(null)}
          items={SECONDARY_TOOLS.map(({ tool: t, key }) => ({
            label: say(t),
            keys: key || undefined,
            run: () => { actions.setTool(t); focusCanvas(); },
          }))}
        />
      )}

      {mobileMoreMenu && (
        <Menu
          x={mobileMoreMenu.x}
          y={mobileMoreMenu.y}
          label={say('moreActions')}
          onClose={() => setMobileMoreMenu(null)}
          items={[
            {
              label: protoMode ? say('exitProtoMode') : say('protoMode'),
              run: () => { editor.setProtoMode(!protoMode); },
            },
            ...(host.versions ? [{
              label: say('versions'),
              run: () => { setMobileSheet(null); setVersionsOpen(true); },
            }] : []),
            ...(host.branches ? [{
              label: say('branches'),
              run: () => { setMobileSheet(null); setBranching(true); },
            }] : []),
            ...(host.share ? [{
              label: say('shareDesign'),
              run: () => { setMobileSheet(null); setShareOpen(true); },
            }] : []),
          ]}
        />
      )}

      <input
        ref={picker} type="file" accept="image/*" multiple hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          const use = useImage.current;
          useImage.current = null;
          if (!files.length) return;
          if (!use) { void addFiles(files); return; }
          void host.addImage(files[0]).catch(() => null).then((image) => {
            if (!image) { host.onNotice(say('imageFailed', { name: files[0].name })); return; }
            editor.edit((edit) => { edit.images = { ...edit.images, [image.id]: image }; }, 'image');
            use(image.id);
          });
        }}
      />
      {menu && <Menu x={menu.x} y={menu.y} label={say('layer')} items={menuItems()} onClose={() => setMenu(null)} />}
      {toolsOpen && <CommandPalette browse commands={paletteCommands} onClose={() => setToolsOpen(false)} />}
      {picking && <CommandPalette commands={choices()} title={say(picking === 'frame' ? 'moveToFrame' : 'swapFor')} hint={say(picking === 'frame' ? 'moveToHint' : 'swapHint')} onClose={() => setPicking(null)} />}
      {paletteOpen && <CommandPalette commands={paletteCommands} onClose={() => setPaletteOpen(false)} />}
      {versionsOpen && host.versions && (
        <VersionHistoryModal
          listVersions={host.versions.list}
          onSaveVersion={(label) => host.versions!.save(label, editor.state.doc)}
          onLoadVersion={host.versions.load}
          onDeleteVersion={host.versions.remove}
          onRestoreDoc={(restored) => editor.replaceDocument(restored)}
          onNotice={host.onNotice}
          onClose={() => setVersionsOpen(false)}
        />
      )}
      {shareOpen && host.share && (
        <ShareDesignModal
          getLink={host.share.get}
          saveLink={host.share.save}
          revokeLink={host.share.revoke}
          onNotice={host.onNotice}
          onClose={() => setShareOpen(false)}
        />
      )}
      {playing && engine && (
        <PrototypePlayer
          doc={editor.state.doc}
          pageId={editor.state.pageId}
          engine={engine}
          initialFrameId={editor.state.selection[0] ?? null}
          device={previewDevice}
          onDevice={setPreviewDevice}
          onClose={() => setPlaying(false)}
        />
      )}
      {zoomMenu && (
        <Menu x={zoomMenu.x} y={zoomMenu.y} label={say('zoom')} onClose={() => setZoomMenu(null)} items={[
          { label: say('zoomIn'), keys: '+', run: () => editor.zoomStep(1) },
          { label: say('zoomOut'), keys: '-', run: () => editor.zoomStep(-1) },
          { label: say('zoom100'), keys: 'Shift+0', run: () => editor.zoomTo(1) },
          { label: say('zoomFit'), keys: 'Shift+1', run: () => editor.zoomToFit() },
          { label: say('zoomSelection'), keys: 'Shift+2', disabled: !actions.has, run: () => editor.zoomToSelection() },
          ...[0.25, 0.5, 0.75, 1.5, 2, 4].map((z) => ({ label: `${z * 100}%`, run: () => editor.zoomTo(z) })),
          'line',
          { label: `${prefs().follow ? '✓ ' : ''}${say('followMoves')}`, run: () => setPrefs({ follow: !prefs().follow }) },
          { label: `${showRulers ? '✓ ' : ''}${say('rulers')}`, keys: 'Shift+R', run: () => editor.set({ showRulers: !showRulers }) },
          { label: `${proof ? '✓ ' : ''}${say('proof')}`, run: () => editor.set({ proof: !proof }) },
          ...(hasGuides && !devMode ? [{ label: say('clearGuides'), run: actions.clearGuides }] : []),
          { label: say('quickActions'), keys: 'Ctrl+/', run: () => setPaletteOpen(true) },
          { label: say('hidePanels'), keys: 'Ctrl+\\', run: () => editor.set({ panelsHidden: true }) },
        ]} />
      )}
    </div>
  );
}

function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** "A, B and 3 more". */
const shortList = (names: string[], say: Say): string =>
  (names.length > 3 ? say('andMore', { names: names.slice(0, 2).join(', '), count: names.length - 2 }) : names.join(', '));

const fileName = cleanName;

function ExportSection({ actions, engine, host, inspectOnly }: { actions: Actions; engine: Engine; host: DesignHost; inspectOnly?: boolean }) {
  const say = useSay();
  const [lang] = useLanguage();
  const { editor } = actions;
  const selection = useStore(editor.store, (s) => s.selection);
  const nodes = useStore(editor.store, (s) => s.doc.nodes);
  const [scale, setScale] = useState('1');
  const [format, setFormat] = useState<ExportFormat>('png');
  const [pdfMode, setPdfMode] = useState<'vector' | 'raster'>('vector');
  const [pdfBleed, setPdfBleed] = useState<'0' | '3' | '5'>('0');
  const [pdfCropMarks, setPdfCropMarks] = useState(false);
  const [pdfCmyk, setPdfCmyk] = useState(false);
  const proof = useStore(editor.store, (s) => s.proof);
  const [svgShapes, setSvgShapes] = useState(false);
  const [busy, setBusy] = useState(false);
  // A frame with a size on paper can go out at what a printer wants.
  const lone = selection.length === 1 ? nodes[selection[0]] : null;
  const printScale = lone?.print && lone.print.dpi < 300 ? Math.round((300 / lone.print.dpi) * 1000) / 1000 : null;
  const bleedFor = (n: DesignNode | undefined) => Math.max(Number(pdfBleed), n?.print?.bleed ?? 0);
  const pictures = useMemo(
    () => (format === 'svg' || (format === 'pdf' && pdfMode === 'vector') ? pictureNames(editor.state.doc, selection.filter((id) => nodes[id]), format) : { page: false, names: [] }),
    [editor, nodes, selection, format, pdfMode],
  );

  const run = async (work: () => Promise<void>, failure: StringKey) => {
    setBusy(true);
    try { await work(); } catch (e) {
      host.onNotice(say(e instanceof Error && e.message === 'export-too-large' ? 'exportTooLarge' : failure));
    } finally { setBusy(false); }
  };
  const suffix = format === 'svg' || format === 'pdf' || scale === '1' ? '' : printScale && scale === String(printScale) ? '-300dpi' : `@${scale}x`;
  /** How big the file gets. Worked out a moment after the last change, and not for very big pictures. */
  const [size, setSize] = useState<number | null>(null);
  const only = selection.length === 1 ? nodes[selection[0]] : null;
  useEffect(() => {
    setSize(null);
    if (!only || only.width * only.height * (format === 'svg' || format === 'pdf' ? 1 : Number(scale) ** 2) > 12_000_000) return;
    let live = true;
    const timer = setTimeout(() => {
      const { doc } = editor.state;
      const made = format === 'pdf' ? engine.exportPdf(doc, [only.id], { mode: pdfMode, bleedMm: bleedFor(only), cropMarks: pdfCropMarks, colorSpace: pdfCmyk ? 'cmyk' : 'rgb' })
        : format === 'svg' ? engine.exportSvg(doc, only.id, svgShapes) : engine.exportNode(doc, only.id, Number(scale), format);
      made.then((b) => { if (live) setSize(b.size); }, () => {});
    }, 900);
    return () => { live = false; clearTimeout(timer); };
  }, [only, format, scale, pdfMode, pdfBleed, pdfCropMarks, pdfCmyk, svgShapes, editor, engine]); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = () => actions.patch((n) => ((n.exports ?? []).some((s) => s.format === format && s.scale === Number(scale)) ? {} : { exports: [...(n.exports ?? []), { id: newId(), format, scale: Number(scale), suffix }] }));
  const everything = useMemo(() => savedExports(editor.state.doc).length, [nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  const nodesNow = useStore(editor.store, (s) => s.doc);
  const credits = useMemo(() => creditLines(nodesNow, selection), [nodesNow, selection]);
  const downloadAll = () => run(async () => { saveFile(await exportAll(engine, editor.state.doc, layerName), `${fileName(editor.state.doc.name)}.zip`); }, 'exportFailed');
  const make = (id: string): Promise<Blob> => {
    const { doc } = editor.state;
    if (format === 'pdf') return engine.exportPdf(doc, [id], { mode: pdfMode, bleedMm: bleedFor(doc.nodes[id]), cropMarks: pdfCropMarks, colorSpace: pdfCmyk ? 'cmyk' : 'rgb' });
    return format === 'svg' ? engine.exportSvg(doc, id, svgShapes) : engine.exportNode(doc, id, Number(scale), format);
  };
  const downloadZip = async (ids: string[]) => {
    const { doc } = editor.state;
    const files: { name: string; blob: Blob }[] = [];
    for (const id of ids) files.push({ name: `${fileName(layerName(doc.nodes[id]))}${suffix}.${format}`, blob: await make(id) });
    const lines = creditLines(doc, ids);
    if (lines.length) files.push({ name: 'CREDITS.txt', blob: new Blob([`${lines.join('\n')}\n`], { type: 'text/plain' }) });
    saveFile(await zipFiles(files), `${fileName(doc.name)}.zip`);
  };
  const download = () => run(async () => {
    const { doc } = editor.state;
    if (format === 'pdf') {
      saveFile(
        await engine.exportPdf(doc, selection, {
          mode: pdfMode,
          bleedMm: Math.max(...selection.map((id) => bleedFor(doc.nodes[id]))),
          cropMarks: pdfCropMarks,
          colorSpace: pdfCmyk ? 'cmyk' : 'rgb',
        }),
        `${fileName(selection.length > 1 ? doc.name : layerName(doc.nodes[selection[0]]))}.pdf`,
      );
      return;
    }
    if (selection.length === 1) { saveFile(await make(selection[0]), `${fileName(layerName(doc.nodes[selection[0]])) + suffix}.${format}`); return; }
    await downloadZip(selection);
  }, 'exportFailed');
  /** Every screen of the page that is open, in the format picked above. */
  const pageId = useStore(editor.store, (s) => s.pageId);
  const screens = useMemo(() => childrenOf(nodes, pageId).filter((n) => n.type === 'frame' && n.visible).map((n) => n.id), [nodes, pageId]);
  const [added, setAdded] = useState(0);
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => setLink(null), [selection]);
  const keepOnline = () => run(async () => {
    const { doc } = editor.state;
    let last: string | null = null;
    for (const id of selection) {
      const box = engine.exportBounds(doc, id);
      const k = format === 'pdf' ? 1 : Number(scale);
      last = (await host.exports!.save(await make(id), { name: fileName(layerName(doc.nodes[id])) + suffix, width: box.width * k, height: box.height * k })).url;
    }
    setAdded((n) => n + 1);
    setLink(selection.length === 1 ? last : null);
    // The browser may not allow it this long after the click. Then the link is there to be copied.
    const copied = selection.length === 1 && last ? await navigator.clipboard.writeText(last).then(() => true, () => false) : false;
    host.onNotice(say(copied ? 'exportSavedCopied' : 'exportSavedOnline', { count: selection.length }));
  }, 'exportFailed');
  const copyPng = () => run(async () => {
    // Handed over as a promise, so it still counts as part of the click while the picture is made.
    const picture = engine.exportNode(editor.state.doc, selection[0], Math.max(1, Number(scale) || 1), 'png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })]);
    host.onNotice(say('copied'));
  }, 'copyFailed');
  const [withShot, setWithShot] = useState(true);
  const copyCode = (kind: 'brief' | 'page') => run(async () => {
    const { doc } = editor.state;
    const text = await engine.exportCode(doc, selection[0], kind);
    if (kind === 'page' || !withShot) { await navigator.clipboard.writeText(text); host.onNotice(say('copied')); return; }
    host.onNotice(say(await copyWithPicture(text, () => screenshot(engine, doc, selection[0])) ? 'copiedWithShot' : 'copiedNoShot'));
  }, 'copyFailed');
  const place = (kind: 'live' | 'image') => run(async () => {
    const { doc } = editor.state;
    for (const id of selection) {
      const box = engine.exportBounds(doc, id);
      const picture = kind === 'live' ? await drawPicture(engine, doc, id)
        : await engine.exportNode(doc, id, Math.min(Number(scale), 4096 / Math.max(box.width, box.height)), 'png');
      await host.toCanvas!(kind, id, layerName(doc.nodes[id]), picture, box.width, box.height);
    }
    host.onNotice(say('toCanvasDone'));
  }, 'toCanvasFailed');

  return (
    <>
      <Section title={say('export')}>
        <div className="de-grid">
          {format !== 'svg' && format !== 'pdf' && <SelectField label={say('exportScale')} value={scale} onChange={setScale} options={[...['0.5', '1', '2', '3', '4'].map((v) => ({ value: v, label: `${v}x` })), ...(printScale ? [{ value: String(printScale), label: '300 dpi' }] : [])]} />}
          {format === 'pdf' && (
            <SelectField<'vector' | 'raster'>
              label={say('pdfMode')}
              value={pdfMode}
              onChange={setPdfMode}
              options={[
                { value: 'vector', label: say('pdfVector') },
                { value: 'raster', label: say('pdfRaster') },
              ]}
            />
          )}
          <SelectField<ExportFormat> label={say('exportFormat')} value={format} onChange={setFormat} options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }, { value: 'webp', label: 'WebP' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }]} />
        </div>
        {format === 'pdf' && (
          <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
            <SelectField<'0' | '3' | '5'>
              label={say('pdfBleed')}
              value={pdfBleed}
              onChange={setPdfBleed}
              options={[
                { value: '0', label: say('pdfBleedNone') },
                { value: '3', label: '3 mm' },
                { value: '5', label: '5 mm' },
              ]}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input type="checkbox" checked={pdfCropMarks} onChange={(e) => setPdfCropMarks(e.target.checked)} />
              <span>{say('pdfCropMarks')}</span>
            </label>
            <label className="de-check"><input type="checkbox" checked={pdfCmyk} onChange={(e) => setPdfCmyk(e.target.checked)} /><span>{say('pdfCmyk')}</span></label>
            {pdfCmyk && (
              <>
                <p className="de-hint">{say('pdfCmykHint')}</p>
                <label className="de-check"><input type="checkbox" checked={proof} onChange={(e) => editor.set({ proof: e.target.checked })} /><span>{say('proof')}</span></label>
              </>
            )}
          </div>
        )}
        {format === 'svg' && <label className="de-check"><input type="checkbox" checked={svgShapes} onChange={(e) => setSvgShapes(e.target.checked)} />{say('svgShapes')}</label>}
        {(format === 'svg' || format === 'pdf') && <p className="de-hint">{say(format === 'svg' ? (svgShapes ? 'svgShapesHint' : 'svgHint') : pdfMode === 'vector' ? 'pdfHintVector' : 'pdfHintRaster')}</p>}
        {pictures.page && <p className="de-hint">{say('exportPagePicture')}</p>}
        {format === 'svg' && selection.some((id) => losesBackdrop(editor.state.doc, id)) && <p className="de-hint">{say('exportNoBackdrop')}</p>}
        {!pictures.page && pictures.names.length > 0 && <p className="de-hint">{say('exportPictures', { names: shortList(pictures.names.map(shownName), say) })}</p>}
        {size !== null && <p className="de-hint" role="status">{say('exportSize', { size: sizeText(size, lang) })}</p>}
        <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={busy} onClick={() => void download()}>
          <Download size={15} />
          <span>{selection.length > 1 && format !== 'pdf' ? say('downloadZip', { count: selection.length }) : say('download', { name: nodes[selection[0]] ? layerName(nodes[selection[0]]) : '' })}</span>
        </button>
        <div className="de-grid">
          {selection.length === 1 && <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void copyPng()}>{say('copyAsPng')}</button>}
          {screens.length > 1 && <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void run(() => downloadZip(screens), 'exportFailed')}>{say('allScreensZip', { count: screens.length })}</button>}
        </div>
        {!inspectOnly && host.exports && format !== 'svg' && <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={busy} onClick={() => void keepOnline()}>{say('exportToLink')}</button>}
        {link && <label className="de-export-link"><span className="sr-only">{say('exportLink')}</span><input className="de-hex" type="text" readOnly value={link} onFocus={(e) => e.currentTarget.select()} /></label>}
        {added > 0 && host.exports && <SavedExports api={host.exports} version={added} onNotice={host.onNotice} />}
        {!inspectOnly && <button type="button" className="de-link" onClick={keep}>{say('exportKeep')}</button>}
        {lone?.exports && lone.exports.length > 0 && (
          <ul className="de-saved-exports" aria-label={say('exportSaved')}>
            {lone.exports.map((s) => (
              <li key={s.id}><span>{s.format.toUpperCase()}{s.format === 'svg' || s.format === 'pdf' ? '' : ` ${s.suffix.replace(/^[@-]/, '') || '1x'}`}</span><IconButton label={say('remove')} onClick={() => actions.patch((n) => ({ exports: (n.exports ?? []).length > 1 ? n.exports!.filter((k) => k.id !== s.id) : undefined }))}><Minus size={13} /></IconButton></li>
            ))}
          </ul>
        )}
        {credits.length > 0 && (
          <div className="de-credits">
            <strong>{say('credits')}</strong>
            <ul>{credits.map((c) => <li key={c}>{c}</li>)}</ul>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => void run(async () => { await navigator.clipboard.writeText(credits.join('\n')); host.onNotice(say('copied')); }, 'copyFailed')}>{say('creditsCopy')}</button>
            <p className="de-hint">{say('creditsHint')}</p>
          </div>
        )}
        {everything > 0 && <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={busy} onClick={() => void downloadAll()}><Download size={15} /><span>{say('exportAllZip', { count: everything })}</span></button>}
      </Section>
      {!inspectOnly && selection.length === 1 && (
        <Section title={say('code')}>
          <div className="de-grid">
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void copyCode('brief')}>{say('copyForAi')}</button>
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void copyCode('page')}>{say('copyHtml')}</button>
          </div>
          <label className="de-check"><input type="checkbox" checked={withShot} onChange={(e) => setWithShot(e.target.checked)} /><span>{say('withShot')}</span></label>
          <p className="de-hint">{say('codeHint')}</p>
        </Section>
      )}
      {!inspectOnly && host.toCanvas && (
        <Section title={say('toCanvas')}>
          <div className="de-grid">
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void place('live')}>{say('toCanvasLive')}</button>
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void place('image')}>{say('toCanvasImage')}</button>
          </div>
        </Section>
      )}
    </>
  );
}
