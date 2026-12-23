import type { Editor, Tool } from './editorStore';
import { shownName } from './strings';
import { turnTo,
  flattenRepeat, setSize,
  addLayout, align, canCombine, canOutlineStroke, combineShapes, createBooleanGroup, createComponents, flattenBoolean, maskWith, outlineStroke, replaceColorAcrossDoc, replaceFontAcrossDoc, replaceWithShapes, scaleSelection, setNetwork, setPaths, setText, tidyUpSelection, toVector, arrange, canClipBelow, distribute, duplicate, isInFlow, maskTogether, toggleClipBelow, moveBy, pasteNodes, removeAll, removeLayout, unwrap, wrap, type AlignTo, type Arrange, type BooleanOp, type Clip,
} from './model/commands';
import { addPointAfter, deleteVectorPoint, joinEnds, localPaths, splitPathAt } from './model/vector';
import { addInstance, componentAbove, detach, instanceRoot, isInsideInstance, resetNodeOverride, resetOverrides, resetSlot, resolveInstanceInsertTarget, toggleSlot } from './model/components';
import { ancestorsOf, childrenOf, createNode, hasChildren, newId, pageOf, topLevel, worldBounds, worldMatrix, type Edit } from './model/document';
import { imageOf } from './model/crop';
import { canHoldPhoto, fillWithImage, hasPhoto, isWaiting, togglePlaceholder } from './model/photos';
import { flip, quarterTurn, type FlipAxis } from './model/flip';
import { connect, deleteSegments, deleteVertices, keepFills, localNetwork, mapOwnFills, mergeVertices, setVertexMode, splitSegment, splitVertex, toChains, type Chains } from './model/network';
import { flatWarp, warpPoint } from './model/warp';
import { addVariant, combineVariants } from './model/variants';
import { applyTo, intersects, invert, unionRects } from './model/geometry';
import { shownBounds } from './model/repeat';
import { placeSvg, readSvg, type SvgDrawing } from './engine/svgImport';
import { frameAt, holdsData } from './model/hit';
import { alignPoints, deletePoints, movePoints, setPointModes, widenPoints, type PointRef } from './model/points';
import type { DesignImage, DesignNode, Point, PrintSettings, Repeat, VectorNetwork, VectorPath, VectorShape } from './model/types';

const CLIP_PREFIX = 'beruang-design:';

/** The name shown for a layer: untouched text layers show their words. */
export const layerName = (n: DesignNode): string =>
  (n.type === 'text' && n.name === 'Text' && n.text?.trim().split('\n')[0].slice(0, 60)) || shownName(n.name);

/** Menu, shortcut and button actions. Each one is a single undo step. */
export class Actions {
  readonly editor: Editor;
  private pastes = 0;
  private copiedStyle: Partial<DesignNode> | null = null;
  constructor(editor: Editor) { this.editor = editor; }

  private get s() { return this.editor.state; }
  get has(): boolean { return this.s.selection.length > 0; }
  private withSelection(run: (ids: string[]) => void): void { if (this.has) run(this.s.selection); }

  setTool = (tool: Tool) => this.editor.set({ tool, editingText: null, editingCrop: null, ...(['select', 'lasso', 'width-tool', 'pen'].includes(tool) ? {} : { editingVector: null }) });

  combineShapes = (op: BooleanOp) => this.withSelection((ids) => {
    this.editor.edit((e) => {
      const made = createBooleanGroup(e, ids, op);
      return made ? [made] : undefined;
    });
  });
  flatten = () => this.withSelection((ids) => {
    const { doc } = this.s;
    const { combine } = this.editor;
    if (ids.length === 1 && doc.nodes[ids[0]]?.type === 'group' && doc.nodes[ids[0]]?.booleanOp && combine) {
      this.editor.edit((e) => {
        const made = flattenBoolean(e, ids[0], combine);
        return made ? [made] : undefined;
      });
      return;
    }
    if (canCombine(doc.nodes, ids) && combine) {
      this.editor.edit((e) => {
        const made = combineShapes(e, ids, 'union', combine);
        return made ? [made] : undefined;
      });
    } else this.editor.edit((e) => ids.forEach((id) => toVector(e, id)));
  });

  // ---- Pen path editing actions (add/delete points, split/join paths, corner/smooth) ----
  /** The shape being edited as a network, when it is one or is about to become one. */
  private activeNetwork(): { id: string; net: VectorNetwork; chains: Chains; picked: number[]; before: VectorShape } | null {
    const v = this.activeVector();
    if (!v) return null;
    const n = this.s.doc.nodes[v.id];
    const net = localNetwork(n);
    const chains = toChains(net);
    const list = this.points.length ? this.points : this.s.selectedVectorPoint ? [this.s.selectedVectorPoint] : [];
    return { id: v.id, net, chains, picked: [...new Set(list.flatMap((p) => chains.vertices[p.path]?.[p.index] ?? []))], before: { ...n.vector!, paths: chains.paths, network: net } };
  }
  private writeNetwork(v: { id: string; before: VectorShape }, next: VectorNetwork, vertex?: number): void {
    this.editor.edit((e) => { if (next.segments.length) setNetwork(e, v.id, keepFills(next, v.before)); else e.remove(v.id); });
    if (!next.segments.length) { this.editor.set({ editingVector: null, selectedVectorPoint: null }); return; }
    const chains = toChains(next);
    const path = vertex === undefined ? -1 : chains.vertices.findIndex((list) => list.includes(vertex));
    this.editor.set({ editingVector: v.id, selectedVectorPoint: path >= 0 ? { path, index: chains.vertices[path].indexOf(vertex!) } : null });
  }
  /** The line between the two selected points, if there is one. */
  get pickedLine(): number | null {
    const v = this.s.editingVector ? this.activeNetwork() : null;
    if (!v || v.picked.length !== 2) return null;
    const [a, b] = v.picked;
    return v.net.segments.find((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a))?.id ?? null;
  }
  /** Takes away the line between two selected points. */
  deleteLine = (): void => {
    const v = this.activeNetwork();
    const line = this.pickedLine;
    if (v && line !== null) this.writeNetwork(v, deleteSegments(v.net, [line]));
  };
  /** Areas go back to the fill of the whole layer. */
  clearAreaColors = () => this.withSelection((ids) => this.editor.edit((e) => { for (const id of ids) { const n = e.nodes[id]; if (n.vector?.network) setNetwork(e, id, { ...localNetwork(n), regions: localNetwork(n).regions.filter((r) => !r.fills.length) }); } }));
  setAreaColor = (from: string, to: string) => this.withSelection((ids) => this.editor.edit((e) => { for (const id of ids) { const n = e.nodes[id]; if (n.vector?.network) e.patch(id, { vector: mapOwnFills(n.vector, (p) => (p.type === 'solid' && p.color === from ? { ...p, color: to } : p)) }); } }, `area:${ids}`));

  private activeVector(): { id: string; paths: ReturnType<typeof localPaths>; sel: { path: number; index: number } } | null {
    const { doc, editingVector, selection, selectedVectorPoint } = this.s;
    const id = editingVector ?? (selection.length === 1 ? selection[0] : null);
    const n = id ? doc.nodes[id] : undefined;
    if (!n?.vector || !n.vector.paths.length) return null;
    const paths = localPaths(n);
    const sel = selectedVectorPoint && paths[selectedVectorPoint.path]?.points[selectedVectorPoint.index]
      ? selectedVectorPoint
      : { path: 0, index: 0 };
    return { id: n.id, paths, sel };
  }

  /** The points selected in the shape being edited. */
  private get points(): PointRef[] { return this.s.editingVector ? this.s.vectorPoints : []; }
  private editPoints(change: (paths: VectorPath[], list: PointRef[]) => VectorPath[], key?: string): boolean {
    const v = this.activeVector();
    const list = this.points;
    if (!v || !list.length) return false;
    const w = this.activeNetwork();
    if (w && this.s.doc.nodes[w.id].vector!.network) {
      // Worked out on the lines as they are drawn, and put back on the points they belong to.
      const all = w.chains.vertices.flatMap((ids, path) => ids.flatMap((id, index) => (w.picked.includes(id) ? [{ path, index }] : [])));
      const moved = change(w.chains.paths, all);
      const now = new Map(w.chains.vertices.flatMap((ids, path) => ids.map((id, index) => [id, moved[path].points[index]] as const)));
      this.editor.edit((e) => setNetwork(e, w.id, { ...w.net, vertices: w.net.vertices.map((x) => { const p = now.get(x.id)!; return { id: x.id, x: p.x, y: p.y, ...(p.w === undefined ? {} : { w: p.w }) }; }) }), key);
      return true;
    }
    this.editor.edit((e) => setPaths(e, v.id, change(v.paths, list)), key);
    return true;
  }
  setPointWidth = (w: number) => { this.editPoints((paths, list) => widenPoints(paths, list, w), 'point-width'); };

  toggleEditVector = () => {
    const { doc, editingVector, selection } = this.s;
    if (editingVector) {
      this.editor.set({ editingVector: null, selectedVectorPoint: null });
      return;
    }
    if (selection.length !== 1) return;
    const id = selection[0];
    const n = doc.nodes[id];
    if (!n) return;
    if (n.type !== 'vector') {
      this.editor.edit((e) => { toVector(e, id); });
    }
    if (this.s.doc.nodes[id]?.vector) {
      this.editor.set({ editingVector: id, selectedVectorPoint: { path: 0, index: 0 }, editingText: null, editingCrop: null });
    }
  };

  resizeEach = (size: (n: DesignNode) => { width?: number; height?: number }) => this.withSelection((ids) => this.editor.edit((e) => ids.forEach((id) => setSize(e, id, size(e.nodes[id])))));

  /** Repeats what is selected, changes how, or stops with null. */
  setRepeat = (change: ((r: Repeat | undefined, n: DesignNode) => Repeat) | null, key?: string) =>
    this.patch((n) => ({ repeat: change ? change(n.repeat, n) : undefined }), key);
  flattenRepeat = () => this.withSelection((ids) => this.editor.edit((e) => ids.map((id) => flattenRepeat(e, id) ?? id)));

  addVectorPoint = () => {
    const w = this.activeNetwork();
    if (w && this.s.doc.nodes[w.id].vector!.network) {
      const { path, index } = this.s.selectedVectorPoint ?? { path: 0, index: 0 };
      const line = this.pickedLine ?? w.chains.segments[path]?.[Math.min(index, w.chains.segments[path].length - 1)] ?? w.net.segments[0].id;
      const { net, vertex } = splitSegment(w.net, line, 0.5);
      this.writeNetwork(w, net, vertex);
      return;
    }
    const v = this.activeVector();
    if (!v) return;
    const { path: nextPath, insertedIndex } = addPointAfter(v.paths[v.sel.path], v.sel.index);
    const next = v.paths.map((p, i) => (i === v.sel.path ? nextPath : p));
    this.editor.edit((e) => setPaths(e, v.id, next));
    this.editor.set({ selectedVectorPoint: { path: v.sel.path, index: insertedIndex } });
  };

  deleteVectorPoint = () => {
    const w = this.activeNetwork();
    if (w && this.s.doc.nodes[w.id].vector!.network) {
      const next = deleteVertices(w.net, w.picked.length ? w.picked : [w.net.vertices[0].id]);
      this.writeNetwork(w, next, next.vertices[0]?.id);
      return;
    }
    const v = this.activeVector();
    if (!v) return;
    const next = this.points.length > 1 ? deletePoints(v.paths, this.points) : deleteVectorPoint(v.paths, v.sel.path, v.sel.index);
    this.editor.edit((e) => {
      if (next.length) setPaths(e, v.id, next);
      else e.remove(v.id);
    });
    this.editor.set({ selectedVectorPoint: next.length ? { path: Math.min(v.sel.path, next.length - 1), index: 0 } : null, ...(next.length ? {} : { editingVector: null }) });
  };

  setVectorPointMode = (mode: 'corner' | 'smooth') => {
    const w = this.activeNetwork();
    if (w && this.s.doc.nodes[w.id].vector!.network) {
      this.editor.edit((e) => setNetwork(e, w.id, w.picked.reduce((net, id) => setVertexMode(net, id, mode), w.net)));
      return;
    }
    const v = this.activeVector();
    if (!v) return;
    const next = setPointModes(v.paths, this.points.length ? this.points : [v.sel], mode);
    this.editor.edit((e) => setPaths(e, v.id, next));
  };

  /** Cuts the line at the selected point. Says so when there is nothing to cut. */
  splitVectorPath = (): 'split' | 'pick-point' | 'end-point' => {
    const v = this.activeVector();
    if (!v || !this.s.selectedVectorPoint || !this.s.editingVector) {
      // Show the points, so there is one to pick.
      if (v) this.editor.set({ editingVector: v.id, selectedVectorPoint: null });
      return 'pick-point';
    }
    const w = this.activeNetwork();
    if (w && this.s.doc.nodes[w.id].vector!.network && w.picked.length) {
      const cut = splitVertex(w.net, w.picked[w.picked.length - 1]);
      if (!cut) return 'end-point';
      this.writeNetwork(w, cut.net, cut.vertex);
      return 'split';
    }
    const wasClosed = v.paths[v.sel.path].closed;
    const next = splitPathAt(v.paths, v.sel.path, v.sel.index);
    if (next === v.paths) return 'end-point';
    this.editor.edit((e) => setPaths(e, v.id, next));
    // One of the two new ends is ready to be dragged away from the other.
    this.editor.set({ selectedVectorPoint: { path: wasClosed ? v.sel.path : v.sel.path + 1, index: 0 } });
    return 'split';
  };

  joinVectorPaths = (): 'joined' | 'nothing' => {
    const w = this.activeNetwork();
    // Two points: a line between them, or one point when they are on the same spot.
    if (w && w.picked.length === 2) {
      const [a, b] = w.picked;
      const [p, q] = [a, b].map((id) => w.net.vertices.find((x) => x.id === id)!);
      const next = Math.hypot(p.x - q.x, p.y - q.y) < 0.01 ? mergeVertices(w.net, a, b) : connect(w.net, a, b);
      if (!next) return 'nothing';
      this.writeNetwork(w, next, b);
      return 'joined';
    }
    if (w && this.s.doc.nodes[w.id].vector!.network) return 'nothing';
    const v = this.activeVector();
    const joined = v && joinEnds(v.paths, this.s.selectedVectorPoint);
    if (!v || !joined) return 'nothing';
    this.editor.edit((e) => setPaths(e, v.id, joined.paths));
    this.editor.set({ editingVector: v.id, selectedVectorPoint: joined.point });
    return 'joined';
  };
  flip = (axis: FlipAxis) => this.withSelection((ids) => this.editor.edit((e) => flip(e, ids, axis)));
  turnTo = (rotation: number) => this.withSelection((ids) => this.editor.edit((e) => { turnTo(e, ids, rotation); return ids; }, `rotation:${ids}`));
  setPivot = (pivot: Point | undefined) => this.withSelection((ids) => this.editor.edit((e) => { for (const id of ids) e.patch(id, { pivot }); return ids; }, `pivot:${ids}`));
  quarterTurn = () => this.withSelection((ids) => this.editor.edit((e) => quarterTurn(e, ids)));
  scaleBy = (factor: number) => this.withSelection((ids) => this.editor.edit((e) => scaleSelection(e, ids, factor)));
  clearGuides = () => this.editor.edit((e) => e.patchPage(this.s.pageId, { guides: undefined }));

  get hasCopiedStyle(): boolean { return this.copiedStyle !== null; }

  copyStyle = (): boolean => {
    const [id] = this.s.selection;
    const n = id ? this.s.doc.nodes[id] : undefined;
    if (!n) return false;
    this.copiedStyle = {
      fills: n.fills.map((p) => ({ ...p, id: newId() })),
      strokes: n.strokes.map((p) => ({ ...p, id: newId() })),
      strokeWidth: n.strokeWidth,
      ...(n.strokeSides ? { strokeSides: [...n.strokeSides] as DesignNode['strokeSides'] } : {}),
      strokeAlign: n.strokeAlign,
      strokeDash: n.strokeDash,
      radius: [...n.radius] as DesignNode['radius'],
      opacity: n.opacity,
      blendMode: n.blendMode,
      effects: n.effects.map((e) => ({ ...e, id: newId() })),
      ...(n.textStyle ? { textStyle: { ...n.textStyle } } : {}),
      ...(n.textStyleId ? { textStyleId: n.textStyleId } : {}),
      ...(n.tokenRefs ? { tokenRefs: { ...n.tokenRefs } } : {}),
    };
    return true;
  };

  pasteStyle = (): boolean => {
    const style = this.copiedStyle;
    if (!style || !this.has) return false;
    this.withSelection((ids) => this.editor.edit((e) => {
      for (const id of ids) {
        const n = e.nodes[id];
        if (!n) continue;
        const patch: Partial<DesignNode> = {
          opacity: style.opacity,
          blendMode: style.blendMode,
          effects: style.effects?.map((fx) => ({ ...fx, id: newId() })),
          ...(n.type !== 'group' && n.type !== 'line' && style.fills ? { fills: style.fills.map((p) => ({ ...p, id: newId() })) } : {}),
          ...(n.type !== 'group' && style.strokes ? {
            strokes: style.strokes.map((p) => ({ ...p, id: newId() })),
            strokeWidth: style.strokeWidth,
            strokeSides: (n.type === 'rectangle' || n.type === 'frame') && style.strokeSides ? [...style.strokeSides] as DesignNode['strokeSides'] : undefined,
            strokeAlign: style.strokeAlign,
            strokeDash: style.strokeDash,
          } : {}),
          ...((n.type === 'rectangle' || n.type === 'frame') && style.radius ? { radius: [...style.radius] as DesignNode['radius'] } : {}),
          ...(n.type === 'text' && style.textStyle ? { textStyle: { ...style.textStyle }, textStyleId: style.textStyleId } : {}),
          ...(style.tokenRefs ? { tokenRefs: { ...style.tokenRefs } } : {}),
        };
        e.patch(id, patch);
      }
    }));
    return true;
  };

  replaceColor = (fromHex: string, toHex: string): number => {
    let count = 0;
    this.editor.edit((e) => { count = replaceColorAcrossDoc(e, fromHex, toHex); });
    return count;
  };

  replaceFont = (fromFont: string, toFont: string): number => {
    let count = 0;
    this.editor.edit((e) => { count = replaceFontAcrossDoc(e, fromFont, toFont); });
    return count;
  };
  get canCrop(): boolean {
    const { doc, selection } = this.s;
    return selection.length === 1 && Boolean(imageOf(doc.nodes[selection[0]]));
  }
  startCrop = () => {
    const { doc, selection } = this.s;
    if (selection.length !== 1) return;
    const node = doc.nodes[selection[0]];
    if (!imageOf(node)) return;
    this.editor.set({ editingCrop: node.id, editingText: null, editingVector: null });
  };

  get isText(): boolean { return this.has && this.s.selection.every((id) => this.s.doc.nodes[id].type === 'text'); }

  /** Turns text into shapes. Resolves to false when a font couldn't be read. */
  outlineText = async (): Promise<boolean> => {
    const { outline } = this.editor;
    const { doc, selection } = this.s;
    if (!outline) return false;
    const done = new Map<string, NonNullable<Awaited<ReturnType<typeof outline>>>>();
    for (const id of selection) {
      const n = doc.nodes[id];
      const shapes = n?.type === 'text' ? await outline(n) : null;
      if (!shapes?.length) return false;
      done.set(id, shapes);
    }
    // Fonts take a moment to load; don't turn old words into shapes.
    if (selection.some((id) => this.s.doc.nodes[id] !== doc.nodes[id])) return false;
    this.editor.edit((e) => [...done].flatMap(([id, shapes]) => replaceWithShapes(e, id, shapes) ?? []));
    return true;
  };
  mask = () => this.withSelection((ids) => this.editor.edit((e) => maskWith(e, ids)));
  maskTogether = () => this.withSelection((ids) => this.editor.edit((e) => maskTogether(e, ids)));
  get canClip(): boolean { return this.has && canClipBelow(this.s.doc.nodes, this.s.selection); }
  get isClipped(): boolean { return this.has && this.s.selection.every((id) => this.s.doc.nodes[id].clipBelow); }
  clipBelow = (id?: string) => {
    const ids = id ? [id] : this.s.selection;
    if (ids.length && canClipBelow(this.s.doc.nodes, ids)) this.editor.edit((e) => { toggleClipBelow(e, ids); });
  };

  /** Opens the handles of a bend: 2 for the corners, 3 or 4 for a grid. */
  editWarp = (size: 2 | 3 | 4) => {
    const { doc, selection, editingWarp } = this.s;
    if (selection.length !== 1) return;
    const n = doc.nodes[selection[0]];
    const same = n.warp?.cols === size;
    if (editingWarp?.id === n.id && editingWarp.size === size) { this.editor.set({ editingWarp: null }); return; }
    // Another kind of bend starts from the shape the layer has now.
    if (n.warp && !same) {
      const points = flatWarp(size, size).points.map((p) => { const q = warpPoint(n, { x: p.x * n.width, y: p.y * n.height }); return { x: q.x / n.width, y: q.y / n.height }; });
      this.editor.edit((e) => e.patch(n.id, { warp: { cols: size, rows: size, points } }));
    }
    this.editor.set({ editingWarp: { id: n.id, size }, editingText: null, editingVector: null, editingCrop: null, tool: 'select' });
  };
  resetTransform = () => {
    this.patch({ warp: undefined, skewX: undefined, skewY: undefined });
    this.editor.set({ editingWarp: null });
  };
  get canCombine(): boolean { return canCombine(this.s.doc.nodes, this.s.selection); }
  get canOutlineStroke(): boolean { return !!this.editor.outlineStroke && canOutlineStroke(this.s.doc.nodes, this.s.selection); }
  outlineStroke = () => this.withSelection((ids) => {
    const fn = this.editor.outlineStroke;
    if (!fn) return;
    this.editor.edit((e) => outlineStroke(e, ids, fn));
  });
  tidyUp = () => this.withSelection((ids) => this.editor.edit((e) => tidyUpSelection(e, ids)));


  delete = () => this.withSelection((ids) => this.editor.edit((e) => { removeAll(e, ids); return []; }));

  duplicate = () => this.withSelection((ids) => {
    const { doc } = this.s;
    const box = unionRects(ids.map((id) => worldBounds(doc.nodes, id)))!;
    // Screens go side by side; everything else lands just off the original.
    const screens = ids.every((id) => doc.nodes[id].type === 'frame' && doc.pages[doc.nodes[id].parentId]);
    this.editor.edit((e) => duplicate(e, ids, screens ? { x: box.width + 80, y: 0 } : { x: 10, y: 10 }));
  });

  group = () => this.withSelection((ids) => this.editor.edit((e) => [wrap(e, ids, 'group')!]));
  frame = () => this.withSelection((ids) => this.editor.edit((e) => [wrap(e, ids, 'frame')!]));
  ungroup = () => this.withSelection((ids) => this.editor.edit((e) => unwrap(e, ids)));
  arrange = (how: Arrange) => this.withSelection((ids) => this.editor.edit((e) => arrange(e, ids, how)));
  align = (to: AlignTo) => (this.points.length > 1 ? this.editPoints((paths, list) => alignPoints(paths, list, to)) : this.alignLayers(to));
  private alignLayers = (to: AlignTo) => this.withSelection((ids) => this.editor.edit((e) => align(e, ids, to)));
  distribute = (axis: 'x' | 'y') => this.withSelection((ids) => this.editor.edit((e) => distribute(e, ids, axis)));
  makeComponents = () => this.withSelection((ids) => this.editor.edit((e) => createComponents(e, ids)));
  addVariant = (property: string) => this.withSelection((ids) => this.editor.edit((e) => {
    const made = addVariant(e, ids[0], property);
    return made ? [made] : undefined;
  }));
  combineVariants = (property: string) => this.withSelection((ids) => this.editor.edit((e) => {
    const set = combineVariants(e, ids, property);
    return set ? [set] : undefined;
  }));

  /** Every layer on the page that shares the first fill, or the font, of the selected one. */
  selectSame = (what: 'fill' | 'font') => this.withSelection(([id]) => {
    const { doc, pageId } = this.s;
    const key = (n: DesignNode) => {
      if (what === 'font') return n.textStyle && `${n.textStyle.fontFamily} ${n.textStyle.fontSize} ${n.textStyle.fontWeight}`;
      const p = [...n.fills].reverse().find((f) => f.visible);
      return p?.type === 'solid' ? p.style ?? p.color : undefined;
    };
    const wanted = key(doc.nodes[id]);
    if (!wanted) return;
    this.editor.select(Object.values(doc.nodes).filter((n) => key(n) === wanted && n.visible && pageOf(doc.nodes, n.id) === pageId).map((n) => n.id));
  });

  /** Swaps words in text layers of the whole file. Returns how many layers changed. */
  replaceText = (find: string, by: string): number => {
    if (!find) return 0;
    const pattern = new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let count = 0;
    this.editor.edit((e) => {
      for (const n of Object.values(e.nodes)) {
        const text = n.text?.replace(pattern, () => by);
        if (text !== undefined && text !== n.text) { setText(e, n.id, text); count++; }
      }
    });
    return count;
  };

  detachInstances = () => this.withSelection((ids) => this.editor.edit((e) => detach(e, ids)));
  resetChanges = () => this.withSelection((ids) => this.editor.edit((e) => resetOverrides(e, ids)));
  resetProperty = (keys: (keyof DesignNode)[]) => this.withSelection((ids) => this.editor.edit((e) => {
    for (const id of ids) resetNodeOverride(e, id, keys);
  }));
  toggleSlot = (id?: string) => {
    const target = id ?? this.s.selection[0];
    if (!target) return;
    this.editor.edit((e) => { toggleSlot(e, target); });
  };
  resetSlot = (id?: string) => {
    const target = id ?? this.s.selection[0];
    if (!target) return;
    this.editor.edit((e) => { resetSlot(e, target); });
  };

  /** What the component commands can do with the selection. */
  get components(): { canMake: boolean; canCombine: boolean; isMain: boolean; instances: boolean; changed: boolean; main: string | null } {
    const { doc: { nodes }, selection } = this.s;
    const some = selection.length > 0;
    const top = selection.length === 1 ? instanceRoot(nodes, selection[0]) : null;
    const main = top ? nodes[top].instanceOf! : null;
    const changed = (id: string): boolean => !!nodes[id].overrides?.length || !!nodes[id].slotOverridden || childrenOf(nodes, id).some((k) => changed(k.id));
    return {
      canMake: some && selection.every((id) => !instanceRoot(nodes, id) && !componentAbove(nodes, id)),
      canCombine: selection.length > 1 && selection.every((id) => nodes[id].component && !nodes[nodes[id].parentId]?.variantSet),
      isMain: selection.length === 1 && !!nodes[selection[0]].component,
      instances: some && selection.every((id) => !!nodes[id].instanceOf && instanceRoot(nodes, id) === id),
      changed: some && selection.every((id) => !!instanceRoot(nodes, id)) && selection.some(changed),
      main: main && nodes[main] ? main : null,
    };
  }

  goToMain = () => {
    const { main } = this.components;
    if (main) this.editor.reveal(main);
  };

  /** Puts an instance inside a selected instance slot, or at a safe insert position on the page/frame (never inside its own main component). */
  insertInstance = (mainId: string) => {
    const { doc, pageId, selection } = this.s;
    if (!doc.nodes[mainId]) return;
    const target = resolveInstanceInsertTarget(doc.nodes, pageId, mainId, this.center(), selection);
    this.editor.edit((e) => {
      const id = addInstance(e, mainId, target.parentId, target.x, target.y);
      return id ? [id] : undefined;
    });
  };

  autoLayout = () => this.withSelection((ids) => this.editor.edit((e) => addLayout(e, ids)));
  dropLayout = () => this.withSelection((ids) => this.editor.edit((e) => removeLayout(e, ids)));

  /** Arrow keys: moves a layer, or moves it up and down the line inside auto layout. */
  nudge = (delta: Point) => this.withSelection((ids) => {
    if (this.editPoints((paths, list) => movePoints(paths, list, delta), 'nudge')) return;
    const { nodes } = this.s.doc;
    if (ids.every((id) => isInFlow(nodes, id))) this.arrange(delta.x + delta.y < 0 ? 'backward' : 'forward');
    else this.editor.edit((e) => moveBy(e, ids, delta), 'nudge');
  });

  /** Changes every selected layer the same way. */
  patch = (change: Partial<DesignNode> | ((n: DesignNode) => Partial<DesignNode>), mergeKey?: string) =>
    this.withSelection((ids) => this.editor.edit((e) => {
      for (const id of ids) if (e.nodes[id]) e.patch(id, typeof change === 'function' ? change(e.nodes[id]) : change);
    }, mergeKey && `${mergeKey}:${ids.join()}`));

  patchOne = (id: string, change: Partial<DesignNode>) => this.editor.edit((e) => e.patch(id, change));

  toggleHidden = () => this.withSelection((ids) => {
    const show = ids.every((id) => !this.s.doc.nodes[id].visible);
    this.patch((n) => ({
      visible: show,
      ...(n.tokenRefs?.visible ? { tokenRefs: { ...n.tokenRefs, visible: undefined } } : {}),
    }));
  });

  toggleLocked = () => this.withSelection((ids) => {
    const lock = ids.some((id) => !this.s.doc.nodes[id].locked);
    this.patch({ locked: lock });
  });

  selectAll = () => {
    const { doc, selection, pageId } = this.s;
    const parent = selection.length ? doc.nodes[selection[0]].parentId : pageId;
    this.editor.select(childrenOf(doc.nodes, parent).filter((n) => n.visible && !n.locked).map((n) => n.id));
  };

  selectChildren = () => this.withSelection((ids) => {
    const { doc } = this.s;
    const [only] = ids;
    if (ids.length === 1 && doc.nodes[only].type === 'text') { this.editor.set({ editingText: only }); return; }
    if (ids.length === 1 && imageOf(doc.nodes[only]) && !childrenOf(doc.nodes, only).length) { this.editor.set({ editingCrop: only }); return; }
    if (ids.length === 1 && doc.nodes[only].type === 'vector' && !isInsideInstance(doc.nodes, only)) { this.editor.set({ editingVector: only }); return; }
    const kids = ids.flatMap((id) => childrenOf(doc.nodes, id)).map((n) => n.id);
    if (kids.length) this.editor.select(kids);
  });

  selectParent = () => this.withSelection((ids) => {
    const { doc } = this.s;
    this.editor.select(ids.map((id) => doc.nodes[id].parentId));
  });

  selectSibling = (step: 1 | -1) => {
    const { doc, selection, pageId } = this.s;
    const current = selection.at(-1);
    const kids = childrenOf(doc.nodes, current ? doc.nodes[current].parentId : pageId);
    if (!kids.length) return;
    const at = kids.findIndex((n) => n.id === current);
    this.editor.select([kids[at < 0 ? 0 : (at + step + kids.length) % kids.length].id]);
  };

  // ---------------------------------------------------------------- clipboard

  /** Text for the system clipboard, so copies also work between files and tabs. */
  clipboardText(): string | null {
    const clip = this.editor.copy();
    this.pastes = 0;
    return clip && CLIP_PREFIX + JSON.stringify(clip);
  }

  static readClip(text: string): Clip | null {
    if (!text.startsWith(CLIP_PREFIX)) return null;
    try {
      const clip = JSON.parse(text.slice(CLIP_PREFIX.length)) as Clip;
      return Array.isArray(clip.nodes) && Array.isArray(clip.roots) && Array.isArray(clip.images) ? clip : null;
    } catch {
      return null;
    }
  }

  private center(): Point {
    const { camera: c, viewport: v } = this.s;
    return { x: Math.round(c.x + v.width / 2 / c.zoom), y: Math.round(c.y + v.height / 2 / c.zoom) };
  }

  /** Into the selected frame, otherwise next to what is selected. */
  private pasteParent(roots: string[] = []): string {
    const { doc, selection, pageId } = this.s;
    if (selection.length !== 1) return selection.length ? doc.nodes[selection[0]].parentId : pageId;
    const n = doc.nodes[selection[0]];
    if (n.slot && n.type === 'frame' && !roots.includes(n.id)) return n.id;
    const instance = instanceRoot(doc.nodes, n.id);
    if (instance) return doc.nodes[instance].parentId;
    return n.type === 'frame' && !roots.includes(n.id) ? n.id : n.parentId;
  }

  paste(clip: Clip): void {
    const { doc, camera: c, viewport: v } = this.s;
    const roots = clip.nodes.filter((n) => clip.roots.includes(n.id));
    const box = unionRects(roots.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })));
    if (!box) return;
    const parentId = this.pasteParent(clip.roots);
    const parent = doc.nodes[parentId];
    const view = { x: c.x, y: c.y, width: v.width / c.zoom, height: v.height / c.zoom };
    const area = parent ? worldBounds(doc.nodes, parentId) : view;
    let offset: Point;
    if (intersects(box, area) && intersects(box, view)) {
      // Step aside from the original, and from earlier pastes of it.
      const step = 10 * ++this.pastes;
      offset = { x: step, y: step };
    } else offset = { x: Math.round(area.x + (area.width - box.width) / 2 - box.x), y: Math.round(area.y + (area.height - box.height) / 2 - box.y) };
    this.editor.edit((e) => pasteNodes(e, clip, parentId, offset));
  }

  pasteText(text: string): void {
    if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) {
      const drawing = readSvg(text);
      if (drawing) { this.addDrawing(drawing, 'SVG'); return; }
    }
    const { parentId, ...local } = this.spot();
    const long = text.length > 60;
    this.editor.edit((e) => [e.insert(createNode('text', {
      parentId, order: e.topOrder(parentId), text, x: Math.round(local.x - (long ? 200 : 60)), y: Math.round(local.y - 16),
      width: long ? 400 : 120, textResize: long ? 'auto-height' : 'auto-width',
    })).id]);
  }

  /** Puts a picture into shapes. Ones that have a picture keep their crop, filters and effects. */
  fillWithImage = (ids: string[], imageId: string) => this.editor.edit((e) => { ids.forEach((id) => fillWithImage(e, id, imageId)); return ids; });
  togglePlaceholder = () => this.withSelection((ids) => this.editor.edit((e) => togglePlaceholder(e, ids)));
  get holdsPhoto(): boolean { return this.has && this.s.selection.every((id) => canHoldPhoto(this.s.doc.nodes[id])); }
  get hasPhoto(): boolean { return this.has && this.s.selection.every((id) => hasPhoto(this.s.doc.nodes[id])); }
  get isPlaceholder(): boolean { return this.has && this.s.selection.every((id) => this.s.doc.nodes[id].placeholder); }

  addImages(images: DesignImage[], at?: Point, into: string | null = null): void {
    if (!images.length) return;
    const waiting = !at && this.s.selection.length === 1 && isWaiting(this.s.doc.nodes[this.s.selection[0]]) ? this.s.selection[0] : null;
    const target = into ?? waiting;
    if (target && images.length === 1) {
      const [image] = images;
      this.editor.edit((e) => { e.images = { ...e.images, [image.id]: image }; fillWithImage(e, target, image.id); return [target]; });
      return;
    }
    const { doc, pageId } = this.s;
    const free = at ? null : this.spot();
    const parentId = free?.parentId ?? frameAt(doc.nodes, pageId, at!);
    const parent = doc.nodes[parentId];
    const most = parent ? Math.min(parent.width, parent.height) : 800;
    const middle = free ?? applyTo(invert(worldMatrix(doc.nodes, parentId)), at!);
    this.editor.edit((e) => {
      const ids: string[] = [];
      let x = middle.x;
      for (const image of images) {
        const scale = Math.min(1, most / Math.max(image.width, image.height));
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        e.images = { ...e.images, [image.id]: image };
        ids.push(e.insert(createNode('rectangle', {
          lockRatio: true, parentId, order: e.topOrder(parentId), name: image.name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Image',
          x: Math.round(x - width / 2), y: Math.round(middle.y - height / 2), width, height,
          fills: [{ id: newId(), type: 'image', imageId: image.id, fit: 'fill', zoom: 1, panX: 0, panY: 0, opacity: 1, visible: true }],
        })).id);
        x += width + 20;
      }
      return ids;
    });
  }

  /**
   * Where a new thing goes: the middle of the selected frame, or of the frame in the middle of the screen.
   * A frame that can't be seen there gets nothing: then it goes on the page. `room` is how wide it may be.
   */
  spot(): { parentId: string; x: number; y: number; room: number; space: { width: number; height: number } } {
    const { doc: { nodes }, pageId, camera: c, viewport: v } = this.s;
    // Something small, like the icon that was just added, is not a place to put things in. Neither is a chart.
    const roomy = (id: string): string => {
      const data = nodes[id] && [id, ...ancestorsOf(nodes, id)].filter((a) => nodes[a] && holdsData(nodes[a])).at(-1);
      let at = data ? nodes[data].parentId : id;
      while (nodes[at] && Math.min(nodes[at].width, nodes[at].height) < 100) at = nodes[at].parentId;
      return at;
    };
    const middleOf = (id: string): Point => applyTo(worldMatrix(nodes, id), { x: nodes[id].width / 2, y: nodes[id].height / 2 });
    const seen = (id: string): boolean => { const p = middleOf(id); return p.x >= c.x && p.y >= c.y && p.x <= c.x + v.width / c.zoom && p.y <= c.y + v.height / c.zoom; };
    const center = this.center();
    let parentId = roomy(this.pasteParent());
    if (!nodes[parentId] || !seen(parentId)) parentId = roomy(frameAt(nodes, pageId, center));
    const parent = nodes[parentId];
    const at = !parent ? center : seen(parentId) ? { x: parent.width / 2, y: parent.height / 2 } : applyTo(invert(worldMatrix(nodes, parentId)), center);
    const view = { x: c.x, y: c.y, width: v.width / c.zoom, height: v.height / c.zoom };
    // Next to frames, things shouldn't be bigger than those, however far the page is zoomed out.
    const frame = parent ?? childrenOf(nodes, pageId).filter((n) => n.type === 'frame' && n.visible && Math.min(n.width, n.height) >= 100 && intersects(worldBounds(nodes, n.id), view)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const space = parent ? { width: parent.width, height: parent.height } : { width: Math.min(view.width, frame?.width ?? Infinity), height: Math.min(view.height, frame?.height ?? Infinity) };
    const room = Math.round(Math.min(space.width, space.height));
    // Step aside when the same spot was just used.
    const middles = childrenOf(nodes, parentId).map((n) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2, big: parent && n.width >= parent.width }));
    const step = Math.max(8, Math.round(room * 0.04));
    while (middles.some((m) => !m.big && Math.abs(m.x - at.x) < 2 && Math.abs(m.y - at.y) < 2)) { at.x += step; at.y += step; }
    return { parentId, ...at, room, space };
  }

  /** Puts a whole screen or poster on the page, next to what is there, and shows it. */
  placeFrame(width: number, height: number, make: (edit: Edit, parentId: string, x: number, y: number) => string | null): void {
    const { doc, pageId } = this.s;
    const all = unionRects(childrenOf(doc.nodes, pageId).map((n) => shownBounds(doc.nodes, n.id)));
    const c = this.center();
    const x = all ? Math.round(all.x + all.width + 80) : c.x - Math.round(width / 2);
    const y = all ? Math.round(all.y) : c.y - Math.round(height / 2);
    this.editor.edit((e) => { const made = make(e, pageId, x, y); return made ? [made] : undefined; });
    this.setTool('select');
    if (this.has) this.editor.showRect(shownBounds(this.s.doc.nodes, this.s.selection[0]));
  }

  addDrawing(drawing: SvgDrawing, name: string, at?: Point, resolvedImages?: Map<string, DesignImage>): void {
    const { doc, pageId } = this.s;
    // Several in a row step aside, so none of them hides another.
    const free = at ? null : this.spot();
    const parentId = free?.parentId ?? frameAt(doc.nodes, pageId, at!);
    const local = free ?? applyTo(invert(worldMatrix(doc.nodes, parentId)), at!);
    this.editor.edit((e) => [placeSvg(e, drawing, name, parentId, Math.round(local.x - drawing.width / 2), Math.round(local.y - drawing.height / 2), resolvedImages)]);
  }

  addFrame(name: string, width: number, height: number, print?: PrintSettings): void {
    const { doc, pageId } = this.s;
    const others = childrenOf(doc.nodes, pageId).map((n) => shownBounds(doc.nodes, n.id));
    const all = unionRects(others);
    const c = this.center();
    const spot = { x: c.x - Math.round(width / 2), y: c.y - Math.round(height / 2), width, height };
    const free = !others.some((o) => intersects(o, spot));
    this.editor.edit((e) => [e.insert(createNode('frame', {
      parentId: pageId, order: e.topOrder(pageId), name, width, height, ...(print ? { print } : {}),
      x: free || !all ? spot.x : Math.round(all.x + all.width + 80), y: free || !all ? spot.y : Math.round(all.y),
    })).id]);
    this.setTool('select');
    this.editor.showRect(worldBounds(this.s.doc.nodes, this.s.selection[0]));
  }

  /** What "Ungroup" would apply to. */
  get canUngroup(): boolean {
    const { doc, selection } = this.s;
    return topLevel(doc.nodes, selection).some((id) => hasChildren(doc.nodes[id]));
  }
}
