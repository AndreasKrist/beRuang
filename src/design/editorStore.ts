import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Camera } from './engine/engine';
import type { Peer } from './live';
import { copyNodes, withPoints, type Clip, type CombineShapes, type OutlineStroke } from './model/commands';
import { imageOf } from './model/crop';
import { Edit, pageOf, sortedPages, type TextMeasure } from './model/document';
import { learn, type LastLooks } from './model/defaults';
import { containsRect, unionRects } from './model/geometry';
import { applyPatch, diffDocs, type DocPatch } from './model/patch';
import { shownBounds } from './model/repeat';
import type { DesignDocument, DesignNode, Rect, ToneChannel, VectorPath } from './model/types';

export type Tool = 'select' | 'scale' | 'hand' | 'frame' | 'rectangle' | 'ellipse' | 'polygon' | 'star' | 'line' | 'arrow' | 'text' | 'pen' | 'pencil' | 'brush' | 'eraser' | 'lasso' | 'width-tool' | 'shape-builder' | 'knife' | 'scissors' | 'bucket' | 'comment';

interface Snapshot { doc: DesignDocument; selection: string[]; pageId: string; /** How many changes of others it already has. */ seen: number; /** Who wants to know when the step after this state is taken back or done again. */ tell?: ((there: boolean) => void)[] }

export interface EditorState {
  doc: DesignDocument;
  pageId: string;
  selection: string[];
  hover: string | null;
  tool: Tool;
  camera: Camera;
  /** Size of the canvas on screen, in CSS pixels. */
  viewport: { width: number; height: number };
  editingText: string | null;
  /** Shape whose points are being edited. */
  editingVector: string | null;
  /** Currently selected anchor point while editing a vector path. */
  selectedVectorPoint: { path: number; index: number } | null;
  /** Every selected point, the one above included. Setting only that one selects just it. */
  vectorPoints: { path: number; index: number }[];
  /** Layer whose picture is being cropped. */
  editingCrop: string | null;
  /** Layer whose bend is being edited, and how many handles it shows each way. */
  editingWarp: { id: string; size: 2 | 3 | 4 } | null;
  /** Shows the point the selected layer turns around, so it can be dragged. */
  showPivot: boolean;
  /** Selected words in the text being edited. */
  textRange: { start: number; end: number } | null;
  /** True while a pointer gesture is changing the document. */
  busy: boolean;
  panelsHidden: boolean;
  /** Read-only Inspect / Dev mode: locks editing and shows measurements, tokens & code. */
  devMode: boolean;
  /** Interactive Prototype mode: shows flow noodles & lets designers drag links between frames. */
  protoMode: boolean;
  /** Active linear gradient fill being dragged directly on the canvas. */
  editingGradient: { nodeId: string; fillIndex: number } | null;
  /** Toggleable Figma-style top & left pixel rulers with draggable guides. */
  showRulers: boolean;
  /** Shows the page in the colors that print can make (CMYK). */
  proof: boolean;
  /** Brush stroke thickness in px when using the Brush tool (3.15). */
  brushWidth: number;
  /** What the paint bucket fills with. */
  bucketColor: string;
  /** Other people who have this design open right now. */
  peers: Peer[];
  canUndo: boolean;
  canRedo: boolean;
  /** Layers that wait for another picture or icon to be picked from the library. */
  replacing: { kind: 'photo' | 'icon'; ids: string[] } | null;
  /** Goes up when a font arrives, for whatever is worked out from letters. */
  fontsSeen: number;
  /** Increments ONLY when the user edits, undoes, redoes, or restores the document (not on font refit, selection, zoom, or pan). */
  userChangeVersion: number;
}

const HISTORY = 200;
const MERGE_MS = 900;
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;
/** Where the zoom buttons and keys stop on the way. */
export const ZOOM_STEPS = [0.02, 0.03, 0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64];
/** The closest a selection is shown by itself: a small text needn't fill the screen. */
const CLOSEST = 1.5;

/** Everything the editor can do to a document. The screen, shortcuts and panels all call this. */
export class Editor {
  readonly store: StoreApi<EditorState>;
  measure?: TextMeasure;
  combine?: CombineShapes;
  outline?: (n: DesignNode) => Promise<{ color?: string; paths: VectorPath[] }[] | null>;
  outlineStroke?: OutlineStroke;
  /** An address to show a picture of the design with, in a panel. */
  picture?: (imageId: string) => Promise<string | null>;
  /** What of a text no font can draw. */
  missing?: (n: DesignNode) => string;
  /** How often every brightness occurs in a picture, once it is loaded. */
  histogram?: (imageId: string) => Record<ToneChannel, number[]> | null;
  /** Called before the selection changes, for what was typed for the old one but not taken over yet. */
  beforeSelect: (() => void) | null = null;
  /** Told after every undo and redo, with the layers it changed. Null when there was nothing to do. */
  onStep: ((kind: 'undo' | 'redo', changed: DesignNode[] | null) => void) | null = null;
  /** Where the mouse is on the page, for the others to see. Null when it isn't over the canvas. */
  pointer: { x: number; y: number } | null = null;
  /** The looks that were chosen last, for new layers to start with. */
  looks: LastLooks = {};
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private merge: { key: string; at: number } | null = null;
  private start: Snapshot | null = null;
  /** What other people changed, for the older states in the history that don't know about it yet. */
  private others: DocPatch[] = [];

  constructor(doc: DesignDocument) {
    this.store = createStore<EditorState>(() => ({
      doc, pageId: sortedPages(doc)[0].id, selection: [], hover: null, tool: 'select',
      camera: { x: 0, y: 0, zoom: 1 }, viewport: { width: 0, height: 0 },
      editingText: null, editingVector: null, selectedVectorPoint: null, vectorPoints: [], editingCrop: null, editingWarp: null, showPivot: false, textRange: null, busy: false, panelsHidden: false, devMode: false, protoMode: false, editingGradient: null, showRulers: false, proof: false, brushWidth: 14, bucketColor: '#2653F5', peers: [], canUndo: false, canRedo: false, replacing: null, fontsSeen: 0, userChangeVersion: 0,
    }));
  }

  setDevMode(devMode: boolean): void {
    this.commit();
    this.set({ devMode, ...(devMode ? { protoMode: false } : {}), tool: 'select', editingText: null, editingVector: null, editingCrop: null, editingWarp: null, editingGradient: null, textRange: null });
  }

  setProtoMode(protoMode: boolean): void {
    this.commit();
    this.set({ protoMode, ...(protoMode ? { devMode: false } : {}), tool: 'select', editingText: null, editingVector: null, editingCrop: null, editingWarp: null, editingGradient: null, textRange: null });
  }

  /** Replaces the whole document as a single undoable step (used for restoring a version snapshot). */
  replaceDocument(nextDoc: DesignDocument): void {
    this.commit();
    this.remember(this.snapshot());
    this.merge = null;
    const pageId = nextDoc.pages[this.state.pageId] ? this.state.pageId : sortedPages(nextDoc)[0].id;
    this.set({
      doc: nextDoc,
      pageId,
      selection: [],
      hover: null,
      editingText: null,
      editingVector: null,
      editingCrop: null,
      editingWarp: null,
      editingGradient: null,
      userChangeVersion: this.state.userChangeVersion + 1,
    });
  }

  get state(): EditorState { return this.store.getState(); }
  set(patch: Partial<EditorState>): void {
    const one = patch.selectedVectorPoint;
    const { selection, showPivot } = this.state;
    // The turning point belongs to the layer it was switched on for.
    if (showPivot && patch.showPivot === undefined && patch.selection && (patch.selection.length !== selection.length || patch.selection.some((id, i) => id !== selection[i]))) patch = { ...patch, showPivot: false };
    this.store.setState(one !== undefined && !patch.vectorPoints ? { ...patch, vectorPoints: one ? [one] : [] } : patch);
  }

  private snapshot(): Snapshot {
    const { doc, selection, pageId } = this.state;
    return { doc, selection, pageId, seen: this.others.length };
  }

  /** An older state with everything others did since. Undoing then only takes back what this person did. */
  private upToDate(s: Snapshot): Snapshot {
    return s.seen >= this.others.length ? s : { ...s, doc: this.others.slice(s.seen).reduce(applyPatch, s.doc), seen: this.others.length };
  }

  /** Something another person changed. Never an undo step, also not in the middle of a drag. */
  applyRemote(patch: DocPatch): void {
    this.others.push(patch);
    if (this.start) this.start = this.upToDate(this.start);
    if (this.others.length > 1500) {
      this.past = this.past.map((s) => this.upToDate(s));
      this.future = this.future.map((s) => this.upToDate(s));
      this.others = [];
      for (const s of [...this.past, ...this.future, ...(this.start ? [this.start] : [])]) s.seen = 0;
    }
    this.merge = null;
    const { editingText, hover } = this.state;
    const doc = applyPatch(this.state.doc, patch);
    this.apply(doc);
    this.set({ ...(editingText && !doc.nodes[editingText] ? { editingText: null, textRange: null } : {}), ...(hover && !doc.nodes[hover] ? { hover: null } : {}) });
  }

  private run(base: DesignDocument, change: (edit: Edit) => string[] | void): { doc: DesignDocument; selection?: string[] } {
    const edit = new Edit(base, this.measure);
    const selection = change(edit);
    return { doc: edit.finish(), selection: selection ?? undefined };
  }

  private apply(doc: DesignDocument, selection?: string[], markUserChange = false): void {
    const next = (selection ?? this.state.selection).filter((id) => doc.nodes[id]);
    const pageId = doc.pages[this.state.pageId] ? this.state.pageId : sortedPages(doc)[0].id;
    const same = next.length === this.state.selection.length && next.every((id, i) => id === this.state.selection[i]);
    const { editingVector } = this.state;
    const stale = !!editingVector && !withPoints(doc, editingVector);
    this.set({
      doc,
      pageId,
      ...(same ? {} : { selection: next }),
      ...(stale ? { editingVector: null } : {}),
      ...(this.state.editingCrop && !doc.nodes[this.state.editingCrop] ? { editingCrop: null } : {}),
      ...(this.state.editingWarp && !doc.nodes[this.state.editingWarp.id] ? { editingWarp: null } : {}),
      ...(markUserChange ? { userChangeVersion: this.state.userChangeVersion + 1 } : {}),
    });
  }

  private remember(snapshot: Snapshot): void {
    this.past.push(snapshot);
    if (this.past.length > HISTORY) this.past.shift();
    this.future = [];
    this.set({ canUndo: true, canRedo: false });
  }

  /**
   * Changes the document as one undo step. Return ids from `change` to select them.
   * Quick repeats with the same `mergeKey` (nudging, dragging a slider) become a single step.
   */
  edit(change: (edit: Edit) => string[] | void, mergeKey?: string): void {
    this.commit();
    const before = this.snapshot();
    const { doc, selection } = this.run(before.doc, change);
    const changed = doc !== before.doc;
    if (changed) {
      const now = Date.now();
      const merged = !!mergeKey && this.merge?.key === mergeKey && now - this.merge.at < MERGE_MS && this.past.length > 0;
      if (!merged) this.remember(before);
      this.merge = mergeKey ? { key: mergeKey, at: now } : null;
      const { selection: ids } = this.state;
      if (ids.length < 50) for (const id of ids) this.looks = learn(this.looks, before.doc.nodes[id], doc.nodes[id]);
    }
    this.apply(doc, selection, changed);
  }

  /**
   * Takes over a document that was made elsewhere from the one open now, like an import, as one undo step. `tell` hears
   * about it whenever that step is undone (false) or done again (true).
   */
  adopt(doc: DesignDocument, selection: string[], tell?: (there: boolean) => void): void {
    this.commit();
    this.remember({ ...this.snapshot(), ...(tell ? { tell: [tell] } : {}) });
    this.merge = null;
    this.apply(doc, selection, true);
  }

  /** Starts a gesture: every `preview` replaces the last one, and `commit` makes one undo step of it. */
  begin(): void {
    this.commit();
    this.start = this.snapshot();
    this.merge = null;
    this.set({ busy: true });
  }

  preview(change: (edit: Edit) => string[] | void): void {
    if (!this.start) this.begin();
    const { doc, selection } = this.run(this.start!.doc, change);
    this.apply(doc, selection);
  }

  commit(): void {
    const { start } = this;
    if (!start) return;
    this.start = null;
    const changed = this.state.doc !== start.doc;
    if (changed) this.remember(start);
    this.set({
      busy: false,
      ...(changed ? { userChangeVersion: this.state.userChangeVersion + 1 } : {}),
    });
  }

  cancel(): void {
    const { start } = this;
    if (!start) return;
    this.start = null;
    const { seen: _seen, ...state } = start;
    this.set({ ...state, busy: false });
  }

  undo(): void { this.step(this.past, this.future, 'undo'); }
  redo(): void { this.step(this.future, this.past, 'redo'); }

  private step(from: Snapshot[], to: Snapshot[], kind: 'undo' | 'redo'): void {
    if (this.start) { this.cancel(); return; }
    let found: Snapshot | undefined;
    const tell: NonNullable<Snapshot['tell']> = [];
    // Skips steps that others have made pointless, so every undo does something that can be seen.
    do { const next = from.pop(); if (next?.tell) tell.push(...next.tell); found = next && this.upToDate(next); } while (found && !diffDocs(found.doc, this.state.doc) && from.length);
    if (!found) { this.onStep?.(kind, null); return; }
    const { seen: _seen, tell: _tell, ...target } = found;
    const { doc: { nodes: before } } = this.state;
    to.push({ ...this.snapshot(), ...(tell.length ? { tell } : {}) });
    this.merge = null;
    const { editingText, editingCrop } = this.state;
    this.set({
      ...target, editingText: editingText && target.doc.nodes[editingText] ? editingText : null,
      editingCrop: editingCrop && imageOf(target.doc.nodes[editingCrop]) ? editingCrop : null, editingVector: withPoints(target.doc, this.state.editingVector) ? this.state.editingVector : null, hover: null, canUndo: this.past.length > 0, canRedo: this.future.length > 0,
      userChangeVersion: this.state.userChangeVersion + 1,
    });
    for (const hear of tell) hear(kind === 'redo');
    if (!this.onStep) return;
    const { nodes } = target.doc;
    // A frame that only got bigger or smaller with what is in it says less than the layer itself.
    const all = [...new Set([...Object.keys(before), ...Object.keys(nodes)])].filter((id) => before[id] !== nodes[id]).map((id) => nodes[id] ?? before[id]);
    const inner = all.filter((n) => !all.some((o) => o.parentId === n.id));
    this.onStep(kind, inner);
  }

  /** Re-measures text after a font arrives. Not an undo step: the person didn't change anything. */
  refitText(): void {
    if (this.start) return;
    const { doc } = this.run(this.state.doc, (e) => {
      for (const n of Object.values(e.nodes)) if (n.type === 'text') e.touch(n.id);
    });
    if (doc !== this.state.doc) this.set({ doc });
  }

  /** Stores where an image was uploaded. Not an undo step, and it has to survive undoing. */
  setImageStorage(imageId: string, storageId: string | undefined): void {
    const add = (doc: DesignDocument): DesignDocument => (doc.images[imageId]
      ? { ...doc, images: { ...doc.images, [imageId]: { ...doc.images[imageId], storageId } } } : doc);
    for (const s of [...this.past, ...this.future]) s.doc = add(s.doc);
    if (this.start) this.start.doc = add(this.start.doc);
    this.set({ doc: add(this.state.doc) });
  }

  // ---------------------------------------------------------------- selection

  select(ids: string[]): void {
    this.beforeSelect?.();
    this.merge = null;
    const { editingVector } = this.state;
    this.set({
      selection: ids.filter((id, i) => this.state.doc.nodes[id] && ids.indexOf(id) === i),
      ...(this.state.replacing?.ids.some((id) => !ids.includes(id)) ? { replacing: null } : {}),
      ...(editingVector && !ids.includes(editingVector) ? { editingVector: null } : {}),
      ...(this.state.editingCrop && !ids.includes(this.state.editingCrop) ? { editingCrop: null } : {}),
      ...(this.state.editingWarp && !ids.includes(this.state.editingWarp.id) ? { editingWarp: null } : {}),
      ...(this.state.editingGradient && !ids.includes(this.state.editingGradient.nodeId) ? { editingGradient: null } : {}),
    });
  }

  openPage(pageId: string): void {
    if (pageId === this.state.pageId) return;
    this.commit();
    this.set({ pageId, selection: [], hover: null, editingText: null, editingVector: null, editingCrop: null, editingWarp: null });
    this.zoomToFit();
  }

  /** Selects a layer wherever it is, and brings it into view. The zoom stays, unless it should fill the screen. */
  reveal(id: string, zoom = false): void {
    const { doc, pageId } = this.state;
    if (!doc.nodes[id]) return;
    const page = pageOf(doc.nodes, id);
    if (page !== pageId) {
      const { zoom: old } = this.state.camera;
      this.openPage(page);
      if (!zoom) this.zoomTo(old);
    }
    this.select([id]);
    if (zoom) this.zoomToSelection(); else this.bringIntoView(shownBounds(doc.nodes, id));
  }

  copy(): Clip | null {
    const { doc, selection } = this.state;
    return selection.length ? copyNodes(doc.nodes, doc.images, selection) : null;
  }

  // ---------------------------------------------------------------- camera

  zoomAt(screenX: number, screenY: number, zoom: number): void {
    const { camera } = this.state;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.set({
      camera: {
        x: camera.x + screenX / camera.zoom - screenX / next,
        y: camera.y + screenY / camera.zoom - screenY / next,
        zoom: next,
      },
    });
  }

  /** The next stop in or out, from the middle of the screen. */
  zoomStep(way: 1 | -1): void {
    const { zoom } = this.state.camera;
    const next = way > 0 ? ZOOM_STEPS.find((z) => z > zoom * 1.02) : [...ZOOM_STEPS].reverse().find((z) => z < zoom * 0.98);
    this.zoomTo(next ?? zoom);
  }

  /** Moves the view as little as needed to show something, at the zoom it has. Leaves it alone when most of it shows already. */
  bringIntoView(rect: Rect): void {
    const { camera: c, viewport: v } = this.state;
    if (!v.width || !v.height) return;
    const view = { x: c.x, y: c.y, width: v.width / c.zoom, height: v.height / c.zoom };
    const seen = Math.max(0, Math.min(rect.x + rect.width, view.x + view.width) - Math.max(rect.x, view.x)) * Math.max(0, Math.min(rect.y + rect.height, view.y + view.height) - Math.max(rect.y, view.y));
    const thin = { width: Math.max(rect.width, 0.01), height: Math.max(rect.height, 0.01) };
    if (containsRect(view, rect) || seen >= Math.min(thin.width * thin.height, view.width * view.height) * 0.6) return;
    // What is bigger than the screen starts at its top left; the rest comes to the middle, clear of the toolbar.
    const room = 40 / c.zoom;
    const x = rect.width <= view.width ? rect.x + rect.width / 2 - view.width / 2 : rect.x - room;
    const y = rect.height <= view.height ? rect.y + rect.height / 2 - view.height / 2 : rect.y - room;
    this.set({ camera: { ...c, x, y } });
  }

  zoomTo(zoom: number): void {
    const { viewport } = this.state;
    this.zoomAt(viewport.width / 2, viewport.height / 2, zoom);
  }

  pan(dx: number, dy: number): void {
    const { camera } = this.state;
    this.set({ camera: { ...camera, x: camera.x - dx / camera.zoom, y: camera.y - dy / camera.zoom } });
  }

  showRect(rect: Rect | null, maxZoom = 1): void {
    const { viewport: v } = this.state;
    if (!v.width || !v.height) return;
    // Reserve space at the bottom for the floating toolbar so frames fit completely above it.
    const bottomReserve = Math.min(76, Math.round(v.height * 0.16));
    const usableH = Math.max(80, v.height - bottomReserve);
    if (!rect) {
      this.set({ camera: { x: -v.width / 2, y: -usableH / 2, zoom: 1 } });
      return;
    }
    const room = v.width <= 600 ? 0.86 : 0.82;
    const zoom = Math.min(
      maxZoom,
      MAX_ZOOM,
      Math.max(MIN_ZOOM, Math.min((v.width * room) / Math.max(1, rect.width), (usableH * room) / Math.max(1, rect.height))),
    );
    this.set({
      camera: {
        x: rect.x + rect.width / 2 - v.width / 2 / zoom,
        y: rect.y + rect.height / 2 - usableH / 2 / zoom,
        zoom,
      },
    });
  }

  zoomToFit(): void {
    const { doc, pageId } = this.state;
    const top = Object.values(doc.nodes).filter((n) => n.parentId === pageId && n.visible);
    this.showRect(unionRects(top.map((n) => shownBounds(doc.nodes, n.id))));
    this.fitted = { camera: this.state.camera, to: 'page' };
  }

  /** Fits again after the canvas got another size, when the view is still just as fitting left it. */
  refit(): void {
    if (this.state.camera !== this.fitted?.camera) return;
    if (this.fitted.to === 'page') this.zoomToFit(); else this.zoomToSelection();
  }
  /** Still showing the whole page, just as `zoomToFit` left it. */
  get isFitted(): boolean { return this.fitted?.to === 'page' && this.state.camera === this.fitted.camera; }
  private fitted: { camera: Camera; to: 'page' | 'selection' } | null = null;

  zoomToSelection(): void {
    const { doc, selection } = this.state;
    if (!selection.length) return;
    this.showRect(unionRects(selection.map((id) => shownBounds(doc.nodes, id))), CLOSEST);
    this.fitted = { camera: this.state.camera, to: 'selection' };
  }
}
