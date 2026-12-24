import { printGuides } from '../model/units';
import { cutAlong, cutAt, pathNear } from '../model/cut';
import { eraseAlong, lassoPick } from '../model/erase';
import type { Editor, Tool } from '../editorStore';
import { spotFor } from '../spot';
import { dressNew } from '../model/defaults';
import { drawParent } from '../model/place';
import type { Camera } from '../engine/engine';
import { addPageGuide, dropBefore, duplicate, isInFlow, lineToVector, moveBy, movePageGuide, removePageGuide, reparent, resizeLocal, resizeMany, pivotOf, rotateBy, scaleSelection, setPaths, withPoints } from '../model/commands';
import { isInsideInstance } from '../model/components';
import { childrenOf, createNode, newId, solid, worldBounds, worldMatrix, worldRotation, type Edit } from '../model/document';
import { applyTo, corners, invert, localMatrix, multiply, normalizeAngle, rectFrom, transformRect, unionRects, type Matrix } from '../model/geometry';
import { imageOf } from '../model/crop';
import { hasPhoto, isWaiting, photoTarget } from '../model/photos';
import { smoothFreehandPath } from '../model/pencil';
import { brushStrokeToVector } from '../model/brush';
import { shapeBuilderApply } from '../model/shapeBuilder';
import { addInteraction, screenFramesOf } from '../model/prototype';
import { CropTool } from './crop';
import { WarpTool } from './warpTool';
import { PenTool } from './pen';
import { frameAt, hitPath, homeOf, inPolygon, marqueePick, pickFrom } from '../model/hit';
import { flatWarp, tidyWarp, warpPoint } from '../model/warp';
import { columnsOf, guidesFor, snapEdges, snapMove, type Gap, type Guide } from '../model/snap';
import { areaAt, pourAt } from '../model/bucket';
import type { DesignNode, NodeType, Point, Rect, VectorPath } from '../model/types';

/** Passing things drawn over the design while a gesture runs. */
export interface Overlay {
  marquee: Rect | null;
  guides: Guide[];
  gaps: Gap[];
  badge: string | null;
  /** Frame that will receive what is being dragged or drawn. */
  target: string | null;
  measure: boolean;
  labels: { id: string; rect: Rect }[];
  /** Live freehand pencil trail in page coordinates. */
  pencil: Point[] | null;
  /** The trail is this wide on the page, for the brush and the eraser. */
  wide: number | null;
  /** The trail closes on itself: it is a lasso. */
  loop: boolean;
  /** Live prototype connector drag in page coordinates. */
  /** Where the scissors would cut, on the page. */
  spot: Point | null;
  /** What the paint bucket would fill, on the page. */
  area: VectorPath[] | null;
  protoDrag: { fromId: string; from: Point; to: Point; targetFrameId: string | null } | null;
}
export const emptyOverlay = (): Overlay => ({ marquee: null, guides: [], gaps: [], badge: null, target: null, measure: false, labels: [], pencil: null, wide: null, loop: false, spot: null, area: null, protoDrag: null });
export const RULER_SIZE = 20;

/** Page-space endpoints of a node's linear gradient for on-canvas dragging. */
export function gradientHandlesOf(node: DesignNode, m: Matrix, angle: number): { start: Point; end: Point } {
  const rad = (angle * Math.PI) / 180;
  const half = (Math.abs(node.width * Math.sin(rad)) + Math.abs(node.height * Math.cos(rad))) / 2;
  const dx = Math.sin(rad) * half;
  const dy = -Math.cos(rad) * half;
  const cx = node.width / 2;
  const cy = node.height / 2;
  return {
    start: applyTo(m, { x: cx - dx, y: cy - dy }),
    end: applyTo(m, { x: cx + dx, y: cy + dy }),
  };
}

/** The box around the selection: `m` maps its own space to the page. */
export interface SelectionBox { m: Matrix; width: number; height: number; rotation: number; node: DesignNode | null }

export function selectionBox(editor: Editor): SelectionBox | null {
  const { doc, selection } = editor.state;
  const nodes = selection.map((id) => doc.nodes[id]).filter(Boolean);
  if (!nodes.length) return null;
  if (nodes.length === 1) {
    const [n] = nodes;
    return { m: worldMatrix(doc.nodes, n.id), width: n.width, height: n.height, rotation: worldRotation(doc.nodes, n.id), node: n };
  }
  const b = unionRects(nodes.map((n) => worldBounds(doc.nodes, n.id)))!;
  return { m: [1, 0, 0, 1, b.x, b.y], width: b.width, height: b.height, rotation: 0, node: null };
}

/** The point the one selected layer turns around, while it is shown. */
export function shownPivot(editor: Editor): { id: string; at: Point } | null {
  const { doc, selection, tool, showPivot, editingText, editingVector, editingCrop, editingWarp, devMode, protoMode } = editor.state;
  const n = selection.length === 1 ? doc.nodes[selection[0]] : null;
  if (!n || n.type === 'line' || tool !== 'select' || (!showPivot && !n.pivot) || editingText || editingVector || editingCrop || editingWarp || devMode || protoMode) return null;
  return { id: n.id, at: pivotOf(doc.nodes, n.id) };
}

/** The corners of the selection on the page, also when the layer is bent. */
export const boxCorners = (box: SelectionBox): Point[] =>
  corners({ x: 0, y: 0, width: box.width, height: box.height }).map((c) => applyTo(box.m, box.node ? warpPoint(box.node, c) : c));

export const cameraMatrix = (c: Camera): Matrix => [c.zoom, 0, 0, c.zoom, -c.x * c.zoom, -c.y * c.zoom];

type Side = -1 | 0 | 1;
export type Handle = { kind: 'resize'; hx: Side; hy: Side } | { kind: 'rotate' };

const CORNERS: [Side, Side][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const EDGES: [Side, Side][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** `p` in screen pixels. Corners win over edges, edges over the turning zone outside the corners. */
export function handleAt(box: SelectionBox, camera: Camera, p: Point, touch = false): Handle | null {
  const m = multiply(cameraMatrix(camera), box.m);
  const pts = boxCorners(box).map((c) => applyTo(cameraMatrix(camera), c));
  const grow = touch ? 2.5 : 1;
  const dist = pts.map((c) => Math.hypot(p.x - c.x, p.y - c.y));
  if (box.node?.type === 'line') {
    if (dist[0] < 8 * grow) return { kind: 'resize', hx: -1, hy: 0 };
    if (dist[1] < 8 * grow) return { kind: 'resize', hx: 1, hy: 0 };
    return null;
  }
  const near = dist.indexOf(Math.min(...dist));
  if (dist[near] < 7 * grow) return { kind: 'resize', hx: CORNERS[near][0], hy: CORNERS[near][1] };
  const sides = [0, 1, 2, 3].map((i) => segmentDistance(p, pts[i], pts[(i + 1) % 4]));
  const side = sides.indexOf(Math.min(...sides));
  // Leave small layers room to be dragged.
  const long = [box.width, box.height][(side + 1) % 2] * camera.zoom > 20;
  if (sides[side] < 4 * grow && long) return { kind: 'resize', hx: EDGES[side][0], hy: EDGES[side][1] };
  const inner = applyTo(invert(m), p);
  const outside = inner.x < 0 || inner.y < 0 || inner.x > box.width || inner.y > box.height;
  return outside && dist[near] < 20 * grow ? { kind: 'rotate' } : null;
}

export function handleCursor(h: Handle, rotation: number): string {
  if (h.kind === 'rotate') return 'grab';
  const angle = (Math.atan2(h.hy, h.hx) * 180) / Math.PI + rotation;
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][((Math.round(angle / 45) % 4) + 4) % 4];
}

export interface Pointer { x: number; y: number; shift: boolean; alt: boolean; ctrl: boolean }
export interface Gesture { move: (p: Pointer) => void; end: (p: Pointer, moved: boolean) => void; cancel?: () => void }

const SHAPES: Partial<Record<Tool, NodeType>> = {
  frame: 'frame', rectangle: 'rectangle', ellipse: 'ellipse', polygon: 'polygon', star: 'polygon', line: 'line', arrow: 'line', text: 'text',
};

/** Turns pointer input into edits. Screen points are relative to the canvas. */
export class PointerTools {
  overlay = emptyOverlay();
  space = false;
  readonly pen: PenTool;
  readonly crop: CropTool;
  readonly warp: WarpTool;
  private gesture: Gesture | null = null;
  private down: Pointer = { x: 0, y: 0, shift: false, alt: false, ctrl: false };
  private last: Pointer = this.down;
  private moved = false;
  private editor: Editor;
  private redraw: () => void;

  constructor(editor: Editor, redraw: () => void) {
    this.editor = editor;
    this.redraw = redraw;
    this.pen = new PenTool(editor, (p) => this.toPage(p));
    this.crop = new CropTool(editor, (p) => this.toPage(p));
    this.warp = new WarpTool(editor, (p) => this.toPage(p));
  }

  /** The pointer is on the canvas, so holding Ctrl may light up something else there. */
  over = false;

  get active(): boolean { return !!this.gesture; }

  toPage(p: Point): Point {
    const { camera } = this.editor.state;
    return { x: camera.x + p.x / camera.zoom, y: camera.y + p.y / camera.zoom };
  }

  private path(p: Point): string[] | null {
    const { doc, pageId, camera } = this.editor.state;
    return hitPath(doc.nodes, pageId, this.toPage(p), 4 / camera.zoom);
  }

  private labelAt(p: Point): string | null {
    return this.overlay.labels.find(({ rect: r }) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height)?.id ?? null;
  }

  /** The layer a click at this point would pick. */
  pick(p: Pointer): string | null {
    const { doc, selection } = this.editor.state;
    const label = this.labelAt(p);
    if (label) return label;
    const path = this.path(p);
    return path && pickFrom(doc.nodes, path, selection, p.ctrl);
  }

  private guideAt(p: Point): { id: string; axis: 'x' | 'y'; at: number } | null {
    const { doc, pageId, camera, showRulers } = this.editor.state;
    if (!showRulers) return null;
    const guides = doc.pages[pageId]?.guides;
    if (!guides?.length) return null;
    const page = this.toPage(p);
    const tol = 5 / camera.zoom;
    for (const g of guides) {
      if (g.axis === 'x' && Math.abs(page.x - g.at) <= tol) return g;
      if (g.axis === 'y' && Math.abs(page.y - g.at) <= tol) return g;
    }
    return null;
  }

  private protoPortAt(p: Point): { id: string; port: Point } | null {
    const { doc, selection, camera, protoMode } = this.editor.state;
    if (!protoMode || selection.length !== 1) return null;
    const id = selection[0];
    const n = doc.nodes[id];
    if (!n) return null;
    const b = worldBounds(doc.nodes, id);
    const port = { x: b.x + b.width, y: b.y + b.height / 2 };
    const screenPort = applyTo(cameraMatrix(camera), port);
    return Math.hypot(p.x - screenPort.x, p.y - screenPort.y) <= 12 ? { id, port } : null;
  }

  private gradientHandleAt(p: Point): { nodeId: string; fillIndex: number; end: 'start' | 'end' } | null {
    const { doc, editingGradient, camera } = this.editor.state;
    if (!editingGradient) return null;
    const n = doc.nodes[editingGradient.nodeId];
    const fill = n?.fills[editingGradient.fillIndex];
    if (!n || fill?.type !== 'linear') return null;
    const cam = cameraMatrix(camera);
    const h = gradientHandlesOf(n, worldMatrix(doc.nodes, n.id), fill.angle);
    const s1 = applyTo(cam, h.start);
    const s2 = applyTo(cam, h.end);
    if (Math.hypot(p.x - s2.x, p.y - s2.y) <= 12) return { ...editingGradient, end: 'end' };
    if (Math.hypot(p.x - s1.x, p.y - s1.y) <= 12) return { ...editingGradient, end: 'start' };
    return null;
  }

  cursor(p: Pointer, touch = false): string {
    const { tool, camera, editingText, devMode, protoMode, showRulers } = this.editor.state;
    if (this.space || tool === 'hand') return this.gesture ? 'grabbing' : 'grab';
    if (devMode) return 'default';
    if (protoMode) return this.protoPortAt(p) ? 'crosshair' : 'default';
    if (this.gradientHandleAt(p)) return 'grab';
    if (showRulers) {
      if (p.y < RULER_SIZE && p.x >= RULER_SIZE) return 'ns-resize';
      if (p.x < RULER_SIZE && p.y >= RULER_SIZE) return 'ew-resize';
      const hitGuide = this.guideAt(p);
      if (hitGuide) return hitGuide.axis === 'x' ? 'ew-resize' : 'ns-resize';
    }
    if (tool === 'comment') return 'crosshair';
    if (tool === 'text') return 'text';
    if (tool !== 'select' && tool !== 'scale') return 'crosshair';
    if (this.editor.state.editingCrop) return this.crop.cursor(p) ?? 'default';
    if (this.editor.state.editingWarp) return this.warp.at(p) >= 0 ? 'grab' : 'default';
    if (this.overPivot(p, touch)) return 'move';
    const box = editingText || this.editor.state.editingVector ? null : selectionBox(this.editor);
    const handle = box && handleAt(box, camera, p, touch);
    return handle ? handleCursor(handle, box.rotation) : 'default';
  }

  hover(p: Pointer): void {
    const { tool, hover, devMode } = this.editor.state;
    if (devMode) {
      const id = !this.space ? this.pick({ ...p, ctrl: true }) : null;
      this.overlay.measure = true;
      if (id !== hover) this.editor.set({ hover: id });
      else this.redraw();
      return;
    }
    if (tool === 'pen') this.pen.hover(p);
    if (tool === 'scissors') { const { doc, pageId, camera } = this.editor.state; this.overlay.spot = pathNear(doc.nodes, pageId, this.toPage(p), 9 / camera.zoom)?.at ?? null; }
    if (tool === 'bucket') { const { doc, pageId } = this.editor.state; this.overlay.area = areaAt(doc.nodes, pageId, this.toPage(p))?.paths ?? null; }
    const id = (tool === 'select' || tool === 'scale') && !this.space ? this.pick(p) : null;
    this.overlay.measure = p.alt;
    if (id !== hover) this.editor.set({ hover: id });
    else this.redraw();
  }

  start(p: Pointer, options: { pan?: boolean; double?: boolean; touch?: boolean } = {}): void {
    this.down = this.last = p;
    this.moved = false;
    const { tool, camera, editingText, devMode, protoMode, showRulers } = this.editor.state;
    if (options.pan || this.space || tool === 'hand') { this.gesture = this.panning(); return; }
    if (devMode) {
      // Read-only inspect mode: click selects any layer directly (deep-select), never mutates.
      const target = this.pick({ ...p, ctrl: !options.double ? true : false });
      if (target) this.editor.select([target]);
      else this.editor.select([]);
      this.redraw();
      return;
    }
    if (protoMode) {
      const port = this.protoPortAt(p);
      if (port) { this.gesture = this.draggingProto(port.id, port.port); return; }
      const target = this.pick({ ...p, ctrl: !options.double ? true : false });
      this.editor.select(target ? [target] : []);
      this.redraw();
      return;
    }
    const gradHandle = this.gradientHandleAt(p);
    if (gradHandle) { this.gesture = this.draggingGradient(gradHandle.nodeId, gradHandle.fillIndex, gradHandle.end); return; }
    if (showRulers) {
      if (p.y < RULER_SIZE && p.x >= RULER_SIZE) { this.gesture = this.draggingGuide('y', null, p); return; }
      if (p.x < RULER_SIZE && p.y >= RULER_SIZE) { this.gesture = this.draggingGuide('x', null, p); return; }
      const hitGuide = !options.double ? this.guideAt(p) : null;
      if (hitGuide) { this.gesture = this.draggingGuide(hitGuide.axis, hitGuide.id, p); return; }
    }
    if (tool === 'comment') return;
    if (tool === 'pen') this.gesture = this.pen.startPoint(p);
    else if (tool === 'pencil') this.gesture = this.pencilDrawing(p);
    else if (tool === 'brush') this.gesture = this.brushDrawing(p);
    else if (tool === 'eraser') this.gesture = this.erasing(p);
    else if (tool === 'lasso') this.gesture = this.lassoing(p);
    else if (tool === 'width-tool') this.gesture = this.widening(p, !!options.double);
    else if (tool === 'knife') this.gesture = this.knifing(p);
    else if (tool === 'scissors') this.snip(p, options.touch);
    else if (tool === 'bucket') this.pour(p);
    else if (tool === 'shape-builder') this.gesture = this.shapeBuilderGesture(p);
    else if (tool === 'text') this.gesture = this.drawing(p, 'text');
    else if (tool !== 'select' && tool !== 'scale') this.gesture = this.drawing(p, tool);
    else {
      if (this.editor.state.editingCrop) {
        const crop = options.double ? null : this.crop.start(p);
        if (crop) { this.gesture = crop; return; }
        this.editor.set({ editingCrop: null });
        if (options.double) return;
      }
      if (this.editor.state.editingWarp) {
        const drag = this.warp.start(p);
        if (drag) { this.gesture = drag; return; }
        this.editor.set({ editingWarp: null });
      }
      const point = this.editor.state.editingVector ? this.pen.startEdit(p, !!options.double) : null;
      if (point === 'done') { this.redraw(); return; }
      if (point) { this.gesture = point; this.redraw(); return; }
      if (this.editor.state.editingVector && !options.double) { this.gesture = this.pointMarquee(p); return; }
      if (this.editor.state.editingVector) this.editor.set({ editingVector: null });
      if (this.overPivot(p, options.touch)) {
        if (options.double) { const { id } = shownPivot(this.editor)!; this.editor.edit((e) => e.patch(id, { pivot: undefined })); } else this.gesture = this.movingPivot();
        return;
      }
      const box = editingText ? null : selectionBox(this.editor);
      const handle = box && !options.double ? handleAt(box, camera, p, options.touch) : null;
      if (handle?.kind === 'rotate') this.gesture = this.rotating(p, box!);
      else if (handle?.kind === 'resize') {
        // Ctrl on a handle bends the layer, like in photo editors.
        const bends = p.ctrl && tool === 'select' && !!box!.node && box!.node.type !== 'line' && !isInsideInstance(this.editor.state.doc.nodes, box!.node.id);
        if (bends && handle.hx && handle.hy) this.gesture = this.distorting(handle.hx, handle.hy, box!.node!);
        else if (bends) this.gesture = this.skewing(p, handle.hx, handle.hy, box!);
        else if (tool === 'scale') this.gesture = this.scaling(p, handle.hx, handle.hy, box!);
        else this.gesture = box!.node?.type === 'line' ? this.lineEnd(handle.hx, box!) : this.resizing(p, handle.hx, handle.hy, box!);
      } else if (options.double) this.goDeeper(p);
      else this.gesture = this.selecting(p);
    }
  }

  get placesShapes(): boolean { return this.editor.state.tool in SHAPES; }

  /** Puts a shape in the middle of the selected frame, or of what can be seen. For the keyboard. */
  placeInMiddle(): void {
    const { editor } = this;
    const { tool } = editor.state;
    const type = SHAPES[tool]!;
    const { parentId, x, y, room } = spotFor(editor);
    const size = Math.max(8, Math.min(100, Math.round(room * 0.6)));
    const id = newId();
    editor.edit((e) => {
      const n = e.insert(createNode(type, { ...PointerTools.shapeOf(tool), id, parentId, order: e.topOrder(parentId), x: Math.round(x - size / 2), y: Math.round(y - (type === 'line' ? 0 : size / 2)), width: size, height: type === 'line' ? 0 : size }));
      dressNew(e, id, editor.looks);
      if (type === 'text') { const { fontSize, lineHeight } = e.nodes[id].textStyle!; e.patch(n.id, { x: Math.round(x), y: Math.round(y - (fontSize * lineHeight) / 2), width: 1, height: Math.round(fontSize * lineHeight) }); }
      return [id];
    });
    editor.set({ tool: 'select', ...(type === 'text' ? { editingText: id } : {}) });
  }

  private static shapeOf(tool: Tool): Partial<DesignNode> {
    return tool === 'star' ? { name: 'Star', sides: 5, starRatio: 0.45 } : tool === 'arrow' ? { name: 'Arrow', arrowEnd: true } : {};
  }

  move(p: Pointer): void {
    this.last = p;
    if (!this.gesture) return;
    if (!this.moved && Math.hypot(p.x - this.down.x, p.y - this.down.y) < 3) return;
    this.moved = true;
    this.gesture.move(p);
    this.redraw();
  }

  /** Re-runs the gesture when Shift, Alt or Ctrl changes without the pointer moving. */
  modifiers(keys: Pick<Pointer, 'shift' | 'alt' | 'ctrl'>): void {
    if (this.gesture && this.moved) this.move({ ...this.last, ...keys });
    else if (!this.gesture && this.over) this.hover({ ...this.last, ...keys });
  }

  end(p: Pointer): void {
    const { gesture } = this;
    if (!gesture) return;
    this.gesture = null;
    gesture.end(p, this.moved);
    this.clear();
  }

  cancel(): void {
    const { gesture } = this;
    this.gesture = null;
    gesture?.cancel?.();
    this.editor.cancel();
    this.clear();
  }

  private clear(): void {
    this.overlay = { ...emptyOverlay(), labels: this.overlay.labels };
    this.redraw();
  }

  // ---------------------------------------------------------------- gestures

  private panning(): Gesture {
    let last = this.down;
    const move = (p: Pointer) => {
      this.editor.pan(p.x - last.x, p.y - last.y);
      last = p;
    };
    return { move, end: () => {} };
  }

  private goDeeper(p: Pointer): void {
    const { doc, selection } = this.editor.state;
    const path = this.path(p);
    if (!path) return;
    const current = pickFrom(doc.nodes, path, selection);
    const at = selection.includes(current) ? path.indexOf(current) : path.indexOf(current) - 1;
    const id = path[Math.min(at + 1, path.length - 1)];
    const editText = doc.nodes[id].type === 'text' && (selection.includes(id) || id === path[path.length - 1]);
    this.editor.select([id]);
    if (editText) this.editor.set({ editingText: id });
    else if (imageOf(doc.nodes[id]) && (selection.includes(id) || id === path[path.length - 1]) && !childrenOf(doc.nodes, id).length) this.editor.set({ editingCrop: id });
    else if (selection.includes(id) && withPoints(doc, id)) this.editor.set({ editingVector: id });
  }

  private selecting(p: Pointer): Gesture {
    const { editor } = this;
    const { doc, selection } = editor.state;
    const path = this.labelAt(p) ? null : this.path(p);
    const target = this.pick(p);
    // Dragging anything inside a selected layer moves the selection; only a click picks what's inside.
    const held = !p.ctrl && (path?.some((id) => selection.includes(id)) || (!!target && selection.includes(target)));
    const node = target ? doc.nodes[target] : null;
    const backdrop = !!node && node.type === 'frame' && !!doc.pages[node.parentId] && !this.labelAt(p)
      && childrenOf(doc.nodes, node.id).length > 0 && !held;

    const click = () => {
      if (!target) { if (!p.shift) editor.select([]); return; }
      if (!p.shift) editor.select([target]);
      else editor.select(selection.includes(target) ? selection.filter((id) => id !== target) : [...selection, target]);
    };
    if (!target || backdrop) return this.marquee(p, selection, click);
    if (!held && !p.shift) editor.select([target]);
    let drag: Gesture | null = null;
    return {
      move: (q) => {
        if (!drag) {
          if (!held && p.shift) editor.select([...selection, target]);
          drag = this.moving(p);
        }
        drag.move(q);
      },
      end: (q, moved) => {
        if (moved && drag) drag.end(q, true);
        else if (held || p.shift) click();
      },
    };
  }

  private marquee(p: Pointer, before: string[], click: () => void): Gesture {
    const { editor } = this;
    const from = this.toPage(p);
    return {
      move: (q) => {
        const rect = rectFrom(from, this.toPage(q));
        this.overlay.marquee = rect;
        const { doc, pageId } = editor.state;
        const found = marqueePick(doc.nodes, pageId, rect);
        editor.select(p.shift ? [...before.filter((id) => !found.includes(id)), ...found.filter((id) => !before.includes(id))] : found);
      },
      end: (_q, moved) => { if (!moved) click(); },
      cancel: () => editor.select(before),
    };
  }

  /** Around points of the shape being edited. A plain click is done with editing it. */
  private pointMarquee(p: Pointer): Gesture {
    const { editor } = this;
    const from = this.toPage(p);
    const before = p.shift ? editor.state.vectorPoints : [];
    return {
      move: (q) => {
        const rect = rectFrom(from, this.toPage(q));
        this.overlay.marquee = rect;
        this.pen.selectPoints((at) => at.x >= rect.x && at.y >= rect.y && at.x <= rect.x + rect.width && at.y <= rect.y + rect.height, before);
      },
      end: (q, moved) => {
        if (moved) return;
        editor.set({ editingVector: null });
        this.selecting(p).end(q, false);
      },
    };
  }

  /** A trail in page coordinates that grows with the pointer. */
  private trail(p: Pointer, step: number): { points: Point[]; add: (q: Pointer) => void } {
    const points = [this.toPage(p)];
    this.overlay.pencil = points;
    return {
      points,
      add: (q) => {
        const at = this.toPage(q);
        const last = points[points.length - 1];
        if (Math.hypot(at.x - last.x, at.y - last.y) >= step / this.editor.state.camera.zoom) points.push(at);
      },
    };
  }

  /** Lasso (Q): picks layers, or points while a shape is being edited. */
  private lassoing(p: Pointer): Gesture {
    const { editor } = this;
    const { doc, pageId, selection, editingVector, vectorPoints } = editor.state;
    const { points, add } = this.trail(p, 3);
    this.overlay.loop = true;
    const pick = () => {
      if (editingVector) this.pen.selectPoints((at) => inPolygon(points, at), p.shift ? vectorPoints : []);
      else {
        const found = lassoPick(doc.nodes, pageId, points);
        editor.select(p.shift ? [...selection.filter((id) => !found.includes(id)), ...found.filter((id) => !selection.includes(id))] : found);
      }
    };
    return {
      move: (q) => { add(q); if (points.length > 2) pick(); },
      end: (_q, moved) => {
        if (!moved && !p.shift) { if (editingVector) editor.set({ selectedVectorPoint: null }); else editor.select([]); }
        // What was picked is there to be moved.
        if (moved) editor.set({ tool: 'select' });
      },
      cancel: () => (editingVector ? editor.set({ selectedVectorPoint: vectorPoints.at(-1) ?? null, vectorPoints }) : editor.select(selection)),
    };
  }

  /** Eraser (E): rubs out shapes and lines along the way. */
  private erasing(p: Pointer): Gesture {
    const { editor } = this;
    const { pageId, selection, brushWidth } = editor.state;
    const { points, add } = this.trail(p, 2);
    this.overlay.wide = brushWidth;
    return {
      move: add,
      end: () => {
        const { combine, outlineStroke } = editor;
        if (!combine || !outlineStroke) return;
        editor.edit((e) => {
          eraseAlong(e, pageId, selection, points, brushWidth, combine, outlineStroke);
          return selection.filter((id) => e.nodes[id]);
        });
      },
    };
  }

  /** Knife (Shift+K): cuts along the way. Shift keeps the cut straight, in steps of 15 degrees. */
  private knifing(p: Pointer): Gesture {
    const { editor } = this;
    const { pageId, selection } = editor.state;
    const { points, add } = this.trail(p, 2);
    return {
      move: (q) => { if (q.shift) points.splice(1, Infinity, PointerTools.straighten(points[0], this.toPage(q))); else add(q); },
      end: (_q, moved) => {
        const { combine } = editor;
        if (!moved || !combine) return;
        let made: string[] = [];
        editor.edit((e) => { made = cutAlong(e, pageId, selection, points, combine); return made.length ? made : selection; });
      },
    };
  }

  /** Scissors (Shift+C): opens the path under the pointer. */
  private snip(p: Pointer, touch = false): void {
    const { editor } = this;
    const { pageId, camera, selection } = editor.state;
    let made: string[] = [];
    editor.edit((e) => { made = cutAt(e, pageId, this.toPage(p), (touch ? 20 : 9) / camera.zoom); return made.length ? made : selection; });
    this.overlay.spot = null;
    this.redraw();
  }

  /** Paint bucket (Shift+B): fills the area under the pointer. Alt empties it. */
  private pour(p: Pointer): void {
    const { editor } = this;
    const { pageId, bucketColor } = editor.state;
    editor.edit((e) => { const id = pourAt(e, pageId, this.toPage(p), p.alt ? null : bucketColor); return id ? [id] : undefined; });
    this.hover(p);
  }

  private overPivot(p: Point, touch = false): boolean {
    const pivot = shownPivot(this.editor);
    if (!pivot) return false;
    const at = applyTo(cameraMatrix(this.editor.state.camera), pivot.at);
    return Math.hypot(at.x - p.x, at.y - p.y) < (touch ? 18 : 9);
  }

  /** Moves the point a layer turns around. It sticks to the corners, sides and middle; Ctrl lets it go anywhere. */
  private movingPivot(): Gesture {
    const { editor } = this;
    const { id } = shownPivot(editor)!;
    const n = editor.state.doc.nodes[id];
    const back = invert(worldMatrix(editor.state.doc.nodes, id));
    editor.begin();
    return {
      move: (q) => {
        const at = applyTo(back, this.toPage(q));
        const stick = (v: number, size: number) => { const near = [0, 0.5, 1].find((k) => Math.abs(k * size - v) < 8 / editor.state.camera.zoom); return q.ctrl || near === undefined ? Math.round((v / (size || 1)) * 1000) / 1000 : near; };
        const pivot = { x: stick(at.x, n.width), y: stick(at.y, n.height) };
        this.overlay.badge = `${Math.round(pivot.x * 100)}% ${Math.round(pivot.y * 100)}%`;
        editor.preview((e) => e.patch(id, { pivot: pivot.x === 0.5 && pivot.y === 0.5 ? undefined : pivot }));
      },
      end: () => editor.commit(),
    };
  }

  /** Width tool (Shift+W): pull a line thicker or thinner at any spot. */
  private widening(p: Pointer, double: boolean): Gesture | null {
    const { editor } = this;
    const badge = (text: string | null) => { this.overlay.badge = text; };
    const start = (): Gesture | 'done' | null => (editor.state.editingVector ? this.pen.startWidth(p, double, badge) : null);
    let found = start();
    if (!found) {
      const id = this.pick({ ...p, ctrl: true });
      const n = id ? editor.state.doc.nodes[id] : null;
      const usable = !!n && ['vector', 'line', 'rectangle', 'ellipse', 'polygon'].includes(n.type) && n.strokeWidth > 0 && n.strokes.some((s) => s.visible) && !isInsideInstance(editor.state.doc.nodes, n.id);
      if (usable && n.type === 'line') editor.edit((e) => { lineToVector(e, n.id); });
      if (usable) editor.select([n.id]);
      editor.set({ editingVector: usable ? n.id : null, selectedVectorPoint: null });
      found = start();
    }
    this.redraw();
    return found === 'done' ? null : found;
  }

  /** Boxes to snap to: what's next to the layer in its frame, and the frame itself. */
  private snapTargets(parentId: string, moving: Set<string>): Rect[] {
    const { doc, camera, viewport } = this.editor.state;
    const { nodes } = doc;
    const view = { x: camera.x, y: camera.y, width: viewport.width / camera.zoom, height: viewport.height / camera.zoom };
    // Turned layers have fractional bounds; snapping to those would leave everything between pixels.
    const whole = (b: Rect): Rect => {
      const x = Math.round(b.x);
      const y = Math.round(b.y);
      return { x, y, width: Math.round(b.x + b.width) - x, height: Math.round(b.y + b.height) - y };
    };
    const list = childrenOf(nodes, parentId)
      .filter((n) => n.visible && !moving.has(n.id))
      .map((n) => whole(worldBounds(nodes, n.id)))
      .filter((b) => b.x < view.x + view.width && b.y < view.y + view.height && b.x + b.width > view.x && b.y + b.height > view.y);
    const parent = nodes[parentId];
    const pageGuides = (doc.pages[this.editor.state.pageId]?.guides ?? []).map((g): Rect =>
      g.axis === 'x'
        ? { x: g.at, y: view.y, width: 0, height: view.height }
        : { x: view.x, y: g.at, width: view.width, height: 0 },
    );
    if (!parent) return [...list, ...pageGuides];
    const m = worldMatrix(nodes, parentId);
    return [whole(worldBounds(nodes, parentId)), ...columnsOf(parent).map((r) => whole(transformRect(m, r))), ...printGuides(parent).filter((g) => g.kind !== 'bleed').map((g) => whole(transformRect(m, g.rect))), ...list, ...pageGuides];
  }

  private moving(p: Pointer): Gesture {
    const { editor } = this;
    const from = this.toPage(p);
    const base = editor.state.doc;
    const original = editor.state.selection;
    const bounds = unionRects(original.map((id) => worldBounds(base.nodes, id)))!;
    const homes = new Set(original.map((id) => homeOf(base.nodes, id)));
    const targets = new Map<string, Rect[]>();
    const moving = new Set(original);
    // A photo let go over an empty photo frame goes into it.
    const lone = original.length === 1 ? base.nodes[original[0]] : null;
    const isPhoto = !!lone && !lone.placeholder && hasPhoto(lone) && !childrenOf(base.nodes, lone.id).length;
    const photoOver = (q: Pointer): string | null => {
      if (!isPhoto || q.alt || q.ctrl) return null;
      const id = photoTarget(base.nodes, editor.state.pageId, this.toPage(q), moving);
      return id && isWaiting(base.nodes[id]) ? id : null;
    };
    editor.begin();
    return {
      move: (q) => {
        const now = this.toPage(q);
        const delta = { x: now.x - from.x, y: now.y - from.y };
        if (q.shift) delta[Math.abs(delta.x) > Math.abs(delta.y) ? 'y' : 'x'] = 0;
        const home = frameAt(base.nodes, editor.state.pageId, now, q.alt ? undefined : moving);
        const changesHome = homes.size > 1 || !homes.has(home);
        // Inside auto layout a drag picks the place in line, not a position.
        if (base.nodes[home]?.layout && !original.some((id) => base.nodes[id].absolute && !changesHome)) {
          const before = dropBefore(base.nodes, home, applyTo(invert(worldMatrix(base.nodes, home)), now), q.alt ? new Set() : moving);
          this.overlay.guides = [];
          this.overlay.gaps = [];
          this.overlay.target = home;
          editor.preview((e) => {
            const ids = q.alt ? duplicate(e, original, { x: 0, y: 0 }) : original;
            reparent(e, ids, home, before);
            return ids;
          });
          return;
        }
        if (!targets.has(home)) targets.set(home, this.snapTargets(home, q.alt ? new Set() : moving));
        const box = { ...bounds, x: Math.round(bounds.x + delta.x), y: Math.round(bounds.y + delta.y) };
        if (q.shift && !delta.x) box.x = bounds.x;
        if (q.shift && !delta.y) box.y = bounds.y;
        const snap = q.ctrl ? null : snapMove(box, targets.get(home)!, 5 / editor.state.camera.zoom);
        if (snap && !(q.shift && !delta.x)) box.x += snap.dx;
        if (snap && !(q.shift && !delta.y)) box.y += snap.dy;
        this.overlay.guides = snap?.guides ?? [];
        this.overlay.gaps = snap?.gaps ?? [];
        this.overlay.target = photoOver(q) ?? (changesHome && base.nodes[home] ? home : null);
        editor.preview((e) => {
          const ids = q.alt ? duplicate(e, original, { x: 0, y: 0 }) : original;
          moveBy(e, ids, { x: box.x - bounds.x, y: box.y - bounds.y });
          if (changesHome) reparent(e, ids, home);
          return ids;
        });
      },
      end: (q) => {
        const into = photoOver(q);
        if (into) {
          const photo = [...base.nodes[original[0]].fills].reverse().find((f) => f.type === 'image')!;
          editor.preview((e) => { e.patch(into, { fills: [{ ...photo, id: newId() }] }); e.remove(original[0]); return [into]; });
        }
        editor.commit();
      },
    };
  }

  private resizing(p: Pointer, hx: Side, hy: Side, box: SelectionBox): Gesture {
    const { editor } = this;
    const { doc, selection } = editor.state;
    const back = invert(box.m);
    const grab = applyTo(back, this.toPage(p));
    const offset = { x: hx ? grab.x - (hx > 0 ? box.width : 0) : 0, y: hy ? grab.y - (hy > 0 ? box.height : 0) : 0 };
    const straight = normalizeAngle(box.rotation) === 0;
    const flows = selection.some((id) => isInFlow(doc.nodes, id));
    const targets = flows ? [] : this.snapTargets(box.node ? box.node.parentId : homeOf(doc.nodes, selection[0]), new Set(selection));
    const from: Rect = { x: box.m[4], y: box.m[5], width: box.width, height: box.height };
    editor.begin();
    return {
      move: (q) => {
        let at = applyTo(back, this.toPage(q));
        at = { x: at.x - offset.x, y: at.y - offset.y };
        if (straight) {
          // Land on whole pixels of the page, or on a neighbour's edge.
          const page = { x: Math.round(at.x + from.x), y: Math.round(at.y + from.y) };
          const s = q.ctrl ? page : snapEdges(hx ? page.x : null, hy ? page.y : null, targets, 5 / editor.state.camera.zoom);
          at = { x: (s.x ?? page.x) - from.x, y: (s.y ?? page.y) - from.y };
        }
        let x1 = hx < 0 ? at.x : 0;
        let x2 = hx > 0 ? at.x : box.width;
        let y1 = hy < 0 ? at.y : 0;
        let y2 = hy > 0 ? at.y : box.height;
        if (q.alt) {
          if (hx) [x1, x2] = hx < 0 ? [x1, box.width - x1] : [box.width - x2, x2];
          if (hy) [y1, y2] = hy < 0 ? [y1, box.height - y1] : [box.height - y2, y2];
        }
        if (q.shift !== !!box.node?.lockRatio && box.width && box.height) {
          const sx = Math.abs(x2 - x1) / box.width;
          const sy = Math.abs(y2 - y1) / box.height;
          const scale = !hx ? sy : !hy ? sx : Math.max(sx, sy);
          const grow = (a: number, b: number, side: Side, size: number): [number, number] => {
            const length = scale * size * (b < a ? -1 : 1);
            if (q.alt || !side) return [size / 2 - length / 2, size / 2 + length / 2];
            return side > 0 ? [a, a + length] : [b - length, b];
          };
          [x1, x2] = grow(x1, x2, hx, box.width);
          [y1, y2] = grow(y1, y2, hy, box.height);
        }
        if (!straight) {
          // Keep turned layers at whole sizes too.
          if (hx) { const w = Math.round(x2 - x1); if (hx > 0) x2 = x1 + w; else x1 = x2 - w; }
          if (hy) { const h = Math.round(y2 - y1); if (hy > 0) y2 = y1 + h; else y1 = y2 - h; }
        }
        const next = rectFrom({ x: x1, y: y1 }, { x: x2, y: y2 });
        next.width = Math.max(1, next.width);
        next.height = Math.max(1, next.height);
        this.overlay.guides = straight && !q.ctrl ? guidesFor({ ...next, x: next.x + from.x, y: next.y + from.y }, targets) : [];
        editor.preview((e) => {
          if (box.node) resizeLocal(e, box.node.id, next);
          else resizeMany(e, selection, from, { ...next, x: next.x + from.x, y: next.y + from.y });
        });
      },
      end: () => editor.commit(),
    };
  }

  /** Pulls one corner. With Shift the corner next to it goes the other way, which looks like depth. */
  private distorting(hx: Side, hy: Side, node: DesignNode): Gesture {
    const { editor } = this;
    const start = node.warp?.cols === 2 ? node.warp : { ...flatWarp(2, 2), ...(node.warp ? { points: flatWarp(2, 2).points.map((c) => {
      const q = warpPoint(node, { x: c.x * node.width, y: c.y * node.height });
      return { x: q.x / node.width, y: q.y / node.height };
    }) } : {}) };
    const at = (hy > 0 ? 2 : 0) + (hx > 0 ? 1 : 0);
    const back = invert(worldMatrix(editor.state.doc.nodes, node.id));
    const from = start.points[at];
    editor.begin();
    return {
      move: (q) => {
        const p = applyTo(back, this.toPage(q));
        const to = { x: p.x / (node.width || 1), y: p.y / (node.height || 1) };
        const d = { x: to.x - from.x, y: to.y - from.y };
        const points = start.points.map((c) => ({ ...c }));
        if (q.shift) {
          const wide = Math.abs(d.x * node.width) > Math.abs(d.y * node.height);
          const other = wide ? at ^ 1 : at ^ 2;
          if (wide) { points[at].x += d.x; points[other].x -= d.x; } else { points[at].y += d.y; points[other].y -= d.y; }
        } else points[at] = to;
        editor.preview((e) => e.patch(node.id, { warp: tidyWarp({ cols: 2, rows: 2, points }) }));
      },
      end: () => editor.commit(),
    };
  }

  /** Slants a layer by one of its sides; the opposite side stays where it is. */
  private skewing(p: Pointer, hx: Side, hy: Side, box: SelectionBox): Gesture {
    const { editor } = this;
    const node = box.node!;
    const straight = invert(multiply(worldMatrix(editor.state.doc.nodes, node.parentId), localMatrix({ ...node, skewX: undefined, skewY: undefined })));
    const from = applyTo(straight, this.toPage(p));
    editor.begin();
    return {
      move: (q) => {
        const at = applyTo(straight, this.toPage(q));
        const limit = (deg: number) => Math.max(-80, Math.min(80, q.shift ? Math.round(deg / 15) * 15 : Math.round(deg)));
        const slant = (moved: number, reach: number) => (Math.atan(moved / (reach || 1)) * 180) / Math.PI;
        const change = hy
          ? { skewX: limit((node.skewX ?? 0) + slant((at.x - from.x) * hy, node.height)) || undefined }
          : { skewY: limit((node.skewY ?? 0) + slant((at.y - from.y) * hx, node.width)) || undefined };
        this.overlay.badge = `${Object.values(change)[0] ?? 0}°`;
        editor.preview((e) => {
          const fixed = applyTo(localMatrix(e.nodes[node.id]), { x: hx ? (hx > 0 ? 0 : node.width) : node.width / 2, y: hy ? (hy > 0 ? 0 : node.height) : node.height / 2 });
          e.patch(node.id, change);
          const now = applyTo(localMatrix(e.nodes[node.id]), { x: hx ? (hx > 0 ? 0 : node.width) : node.width / 2, y: hy ? (hy > 0 ? 0 : node.height) : node.height / 2 });
          e.patch(node.id, { x: node.x + fixed.x - now.x, y: node.y + fixed.y - now.y });
        });
      },
      end: () => editor.commit(),
    };
  }

  /** Points a line from one place to another, in the parent's space. */
  private static aimLine(edit: Edit, id: string, a: Point, b: Point): void {
    const width = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    edit.patch(id, {
      x: center.x - width / 2, y: center.y, width, height: 0, rotation: normalizeAngle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI),
    });
  }

  private static straighten(from: Point, to: Point): Point {
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length };
  }

  private lineEnd(hx: Side, box: SelectionBox): Gesture {
    const { editor } = this;
    const node = box.node!;
    const { doc } = editor.state;
    const toParent = invert(worldMatrix(doc.nodes, node.parentId));
    const fixed = applyTo(toParent, applyTo(box.m, { x: hx > 0 ? 0 : box.width, y: 0 }));
    editor.begin();
    return {
      move: (q) => {
        const raw = applyTo(toParent, this.toPage(q));
        const at = q.shift ? PointerTools.straighten(fixed, raw) : { x: Math.round(raw.x), y: Math.round(raw.y) };
        this.overlay.badge = `${Math.round(Math.hypot(at.x - fixed.x, at.y - fixed.y))}`;
        editor.preview((e) => PointerTools.aimLine(e, node.id, hx > 0 ? fixed : at, hx > 0 ? at : fixed));
      },
      end: () => editor.commit(),
    };
  }

  private rotating(p: Pointer, box: SelectionBox): Gesture {
    const { editor } = this;
    const { selection } = editor.state;
    const pivot = box.node ? pivotOf(editor.state.doc.nodes, box.node.id) : applyTo(box.m, { x: box.width / 2, y: box.height / 2 });
    const angleOf = (q: Point) => {
      const at = this.toPage(q);
      return (Math.atan2(at.y - pivot.y, at.x - pivot.x) * 180) / Math.PI;
    };
    const from = angleOf(p);
    editor.begin();
    return {
      move: (q) => {
        const raw = box.rotation + angleOf(q) - from;
        const to = q.shift ? Math.round(raw / 15) * 15 : Math.round(raw);
        this.overlay.badge = `${normalizeAngle(to)}°`;
        editor.preview((e) => rotateBy(e, selection, to - box.rotation, pivot));
      },
      end: () => editor.commit(),
    };
  }

  private drawing(p: Pointer, tool: Tool): Gesture {
    const { editor } = this;
    const { doc, pageId, camera } = editor.state;
    const type = SHAPES[tool]!;
    const parentId = drawParent(doc.nodes, pageId, editor.state.selection, this.toPage(p));
    const toParent = invert(worldMatrix(doc.nodes, parentId));
    const targets = this.snapTargets(parentId, new Set());
    const straight = normalizeAngle(worldRotation(doc.nodes, parentId)) === 0;
    const id = newId();
    const place = (q: Pointer): Point => {
      const at = this.toPage(q);
      const whole = { x: Math.round(at.x), y: Math.round(at.y) };
      const s = straight && !q.ctrl ? snapEdges(whole.x, whole.y, targets, 5 / camera.zoom) : whole;
      return applyTo(toParent, { x: s.x ?? whole.x, y: s.y ?? whole.y });
    };
    const from = place(p);
    let look: Partial<DesignNode> | null = null;
    const make = (e: Edit) => {
      const n = e.insert(createNode(type, { ...PointerTools.shapeOf(tool), ...look, id, parentId, order: e.topOrder(parentId), ...(look ? {} : { x: from.x, y: from.y, width: 1, height: type === 'line' ? 0 : 1 }) }));
      if (look) return n;
      // Decided once, by where it starts: the colors shouldn't change on the way.
      dressNew(e, id, editor.looks);
      const { fills, strokes, textStyle, textStyleId } = e.nodes[id];
      look = { fills, strokes, ...(textStyle ? { textStyle, textStyleId } : {}) };
      return e.nodes[id];
    };
    this.overlay.target = doc.nodes[parentId] ? parentId : null;
    editor.begin();
    return {
      move: (q) => {
        let to = place(q);
        if (type === 'line') {
          if (q.shift) to = PointerTools.straighten(from, to);
          this.overlay.badge = `${Math.round(Math.hypot(to.x - from.x, to.y - from.y))}`;
          editor.preview((e) => { make(e); PointerTools.aimLine(e, id, from, to); return [id]; });
          return;
        }
        if (q.shift) {
          const side = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
          to = { x: from.x + side * (Math.sign(to.x - from.x) || 1), y: from.y + side * (Math.sign(to.y - from.y) || 1) };
        }
        const r = rectFrom(q.alt ? { x: 2 * from.x - to.x, y: 2 * from.y - to.y } : from, to);
        editor.preview((e) => {
          make(e);
          e.patch(id, {
            x: r.x, y: r.y, width: Math.max(1, r.width), height: Math.max(1, r.height),
            ...(type === 'text' ? { textResize: 'auto-height' as const } : {}),
          });
          return [id];
        });
      },
      end: (_q, moved) => {
        if (!moved) {
          editor.preview((e) => {
            make(e);
            if (type === 'line') PointerTools.aimLine(e, id, from, { x: from.x + 100, y: from.y });
            else if (type === 'text') e.patch(id, { x: from.x, y: Math.round(from.y - (e.nodes[id].textStyle!.fontSize * e.nodes[id].textStyle!.lineHeight) / 2) });
            else e.patch(id, { x: from.x, y: from.y, width: 100, height: 100 });
            return [id];
          });
        }
        editor.commit();
        editor.set({ tool: 'select', ...(type === 'text' ? { editingText: id } : {}) });
      },
    };
  }

  /** Scale tool (K): drags a handle to scale shapes, text sizes, strokes, radii and shadows together. */
  private scaling(p: Pointer, hx: Side, hy: Side, box: SelectionBox): Gesture {
    const { editor } = this;
    const { selection } = editor.state;
    const back = invert(box.m);
    const startLocal = applyTo(back, this.toPage(p));
    const anchorLocal: Point = {
      x: hx > 0 ? 0 : hx < 0 ? box.width : box.width / 2,
      y: hy > 0 ? 0 : hy < 0 ? box.height : box.height / 2,
    };
    const anchorPage = applyTo(box.m, anchorLocal);
    const baseDx = startLocal.x - anchorLocal.x;
    const baseDy = startLocal.y - anchorLocal.y;
    editor.begin();
    return {
      move: (q) => {
        const curLocal = applyTo(back, this.toPage(q));
        const kx = hx && Math.abs(baseDx) > 1 ? (curLocal.x - anchorLocal.x) / baseDx : null;
        const ky = hy && Math.abs(baseDy) > 1 ? (curLocal.y - anchorLocal.y) / baseDy : null;
        const raw = kx !== null && ky !== null ? Math.max(kx, ky) : (kx ?? ky ?? 1);
        const factor = Math.max(0.1, Math.min(10, Math.round(raw * 100) / 100));
        this.overlay.badge = `${factor}×`;
        editor.preview((e) => scaleSelection(e, selection, factor, anchorPage));
      },
      end: () => editor.commit(),
    };
  }

  /** Pencil tool (Shift+P): freehand sketch turned into a smooth editable vector layer. */
  private pencilDrawing(p: Pointer): Gesture {
    const { editor } = this;
    const { doc, pageId, camera, selection } = editor.state;
    const first = this.toPage(p);
    const trail: Point[] = [first];
    this.overlay.pencil = trail;
    return {
      move: (q) => {
        const pt = this.toPage(q);
        const last = trail[trail.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 2 / camera.zoom) trail.push(pt);
        this.overlay.pencil = trail;
      },
      end: (_q, moved) => {
        this.overlay.pencil = null;
        if (!moved || trail.length < 2) return;
        const parentId = drawParent(doc.nodes, pageId, selection, first);
        const toParent = invert(worldMatrix(doc.nodes, parentId));
        const localPts = trail.map((pt) => applyTo(toParent, pt));
        const path = smoothFreehandPath(localPts, Math.max(1.2, 2.2 / camera.zoom));
        editor.edit((e) => {
          const v = e.insert(createNode('vector', {
            parentId,
            order: e.topOrder(parentId),
            name: 'Pencil',
            fills: [],
            strokes: [solid('#16161A')],
            strokeWidth: 2,
            strokeAlign: 'center',
          }));
          setPaths(e, v.id, [path], false);
          return [v.id];
        });
      },
    };
  }

  /** Brush tool (B): pressure-free freehand stroke converted into an editable filled vector path. */
  private brushDrawing(p: Pointer): Gesture {
    const { editor } = this;
    const { doc, pageId, camera, brushWidth, selection } = editor.state;
    const first = this.toPage(p);
    const trail: Point[] = [first];
    this.overlay.pencil = trail;
    this.overlay.wide = brushWidth;
    return {
      move: (q) => {
        const pt = this.toPage(q);
        const last = trail[trail.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 2 / camera.zoom) trail.push(pt);
        this.overlay.pencil = trail;
      },
      end: () => {
        this.overlay.pencil = null;
        const parentId = drawParent(doc.nodes, pageId, selection, first);
        const toParent = invert(worldMatrix(doc.nodes, parentId));
        const localPts = trail.map((pt) => applyTo(toParent, pt));
        const path = brushStrokeToVector(localPts, brushWidth, Math.max(1.2, 2 / camera.zoom));
        editor.edit((e) => {
          const v = e.insert(createNode('vector', {
            parentId,
            order: e.topOrder(parentId),
            name: 'Brush',
            fills: [solid('#16161A')],
            strokes: [],
            strokeWidth: 0,
          }));
          setPaths(e, v.id, [path], false);
          return [v.id];
        });
      },
    };
  }

  /** Shape Builder tool (Shift+M): click or drag across overlapping shapes to merge; Alt+click/drag to subtract. */
  private shapeBuilderGesture(p: Pointer): Gesture {
    const { editor } = this;
    const { pageId, selection, camera } = editor.state;
    const first = this.toPage(p);
    const trail: Point[] = [first];
    this.overlay.pencil = trail;
    this.overlay.badge = p.alt ? '−' : '+';
    return {
      move: (q) => {
        const pt = this.toPage(q);
        const last = trail[trail.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 4 / camera.zoom) trail.push(pt);
        this.overlay.pencil = trail;
        this.overlay.badge = q.alt ? '−' : '+';
      },
      end: (q) => {
        this.overlay.pencil = null;
        this.overlay.badge = null;
        if (!editor.combine) return;
        const mode = q.alt ? 'subtract' : 'merge';
        editor.edit((e) => {
          const created = shapeBuilderApply(e, pageId, selection, trail, mode, editor.combine!);
          return created ? [created] : selection;
        });
      },
    };
  }

  /** Creates, moves, or deletes a page guide line dragged from/to the rulers. */
  private draggingGuide(axis: 'x' | 'y', existingId: string | null, start: Pointer): Gesture {
    const { editor } = this;
    const { pageId } = editor.state;
    editor.begin();
    const apply = (q: Pointer) => {
      const offCanvas = axis === 'x' ? q.x < RULER_SIZE : q.y < RULER_SIZE;
      const at = Math.round(axis === 'x' ? this.toPage(q).x : this.toPage(q).y);
      this.overlay.badge = offCanvas ? null : `${axis.toUpperCase()} ${at}`;
      editor.preview((e) => {
        if (offCanvas) {
          if (existingId) removePageGuide(e, pageId, existingId);
          return;
        }
        if (existingId) movePageGuide(e, pageId, existingId, at);
        else addPageGuide(e, pageId, axis, at);
      });
    };
    if (existingId) apply(start);
    return {
      move: apply,
      end: (q, moved) => {
        if (!moved && !existingId) { editor.cancel(); return; }
        apply(q);
        editor.commit();
      },
    };
  }

  /** Prototype mode: drag from a layer's connector port to any top-level screen frame to wire a Click -> Navigate link. */
  private draggingProto(fromId: string, from: Point): Gesture {
    const { editor } = this;
    const { doc, pageId } = editor.state;
    const screens = screenFramesOf(doc, pageId);
    const findScreen = (pt: Point): string | null => {
      for (const s of screens) {
        const b = worldBounds(doc.nodes, s.id);
        if (pt.x >= b.x && pt.y >= b.y && pt.x <= b.x + b.width && pt.y <= b.y + b.height) return s.id;
      }
      return null;
    };
    this.overlay.protoDrag = { fromId, from, to: from, targetFrameId: null };
    return {
      move: (q) => {
        const to = this.toPage(q);
        const targetFrameId = findScreen(to);
        this.overlay.protoDrag = { fromId, from, to, targetFrameId };
        this.overlay.target = targetFrameId;
      },
      end: (q, moved) => {
        const to = this.toPage(q);
        const targetFrameId = moved ? findScreen(to) : null;
        this.overlay.protoDrag = null;
        this.overlay.target = null;
        if (targetFrameId) {
          editor.edit((e) => {
            addInteraction(e, fromId, { trigger: 'click', action: 'navigate', targetFrameId, transition: 'dissolve' });
          });
        }
      },
    };
  }

  /** Drags a linear gradient handle directly on the canvas to adjust gradient angle live. */
  private draggingGradient(nodeId: string, fillIndex: number, end: 'start' | 'end'): Gesture {
    const { editor } = this;
    const n = editor.state.doc.nodes[nodeId];
    const center = applyTo(worldMatrix(editor.state.doc.nodes, nodeId), { x: n.width / 2, y: n.height / 2 });
    editor.begin();
    return {
      move: (q) => {
        const at = this.toPage(q);
        const dx = end === 'end' ? at.x - center.x : center.x - at.x;
        const dy = end === 'end' ? at.y - center.y : center.y - at.y;
        const deg = Math.round(((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360);
        this.overlay.badge = `${deg}°`;
        editor.preview((e) => {
          const cur = e.nodes[nodeId];
          if (!cur) return;
          const fills = cur.fills.map((f, i) => (i === fillIndex && f.type === 'linear' ? { ...f, angle: deg } : f));
          e.patch(nodeId, { fills });
        });
      },
      end: () => editor.commit(),
    };
  }
}
