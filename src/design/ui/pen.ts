import type { Editor } from '../editorStore';
import { setPaths } from '../model/commands';
import { createNode, newId, solid, worldMatrix } from '../model/document';
import { applyTo, invert, type Matrix } from '../model/geometry';
import { frameAt } from '../model/hit';
import type { DesignNode, Point, VectorPath, VectorPoint } from '../model/types';
import { deletePoints, hasPoint, movePoints, samePoint, widenPoints, type PointRef } from '../model/points';
import { localPaths, nearestOn, splitAt, toggleSmooth } from '../model/vector';
import type { Gesture, Pointer } from './pointer';

const REACH = 8;

type Grip = PointRef & { part: 'point' | 'in' | 'out' };

/** What the overlay shows while drawing or editing a shape. All in page coordinates. */
export interface PenView {
  paths: VectorPath[];
  selected: PointRef | null;
  points: PointRef[];
  /** From the last point to the pointer, while drawing. */
  next: { from: VectorPoint; to: Point } | null;
  closing: boolean;
}

/** The pen tool, and moving the points of a shape that's already there. */
export class PenTool {
  get selected(): PointRef | null { return this.editor.state.selectedVectorPoint; }
  set selected(v: PointRef | null) { this.editor.set({ selectedVectorPoint: v }); }
  private editor: Editor;
  private toPage: (p: Point) => Point;
  /** The path being drawn, in the parent's space. The layer exists once there are two points. */
  private draft: { id: string; parentId: string; points: VectorPoint[]; written: DesignNode | null } | null = null;
  private pointer: Point | null = null;

  constructor(editor: Editor, toPage: (p: Point) => Point) {
    this.editor = editor;
    this.toPage = toPage;
  }

  get drawing(): boolean { return !!this.draft; }

  private get zoom(): number { return this.editor.state.camera.zoom; }
  private matrix(id: string) { return worldMatrix(this.editor.state.doc.nodes, id); }
  private near(a: Point, b: Point): boolean { return Math.hypot(a.x - b.x, a.y - b.y) * this.zoom <= REACH; }

  // ---------------------------------------------------------------- drawing

  /** Undo, or a change from somewhere else, can pull the layer out from under the pen. */
  private sync(): void {
    const d = this.draft;
    if (!d?.written) return;
    const now = this.editor.state.doc.nodes[d.id];
    if (now === d.written) return;
    if (!now?.vector || now.vector.paths.length !== 1 || now.vector.paths[0].closed) { this.draft = null; return; }
    d.points = localPaths(now)[0].points.map((p) => ({ ...p, x: p.x + now.x, y: p.y + now.y }));
    d.written = now;
  }

  private write(points: VectorPoint[], closed: boolean, final: boolean): void {
    const d = this.draft!;
    if (points.length < 2) return;
    const change = (e: Parameters<Parameters<Editor['edit']>[0]>[0]) => {
      if (!e.nodes[d.id]) {
        e.insert(createNode('vector', {
          id: d.id, parentId: d.parentId, order: e.topOrder(d.parentId), x: 0, y: 0, width: 1, height: 1,
          fills: [], strokes: [solid('#16161A')], strokeWidth: 2, strokeAlign: 'center',
        }));
      }
      const n = e.nodes[d.id];
      setPaths(e, d.id, [{ closed, points: points.map((p) => ({ ...p, x: p.x - n.x, y: p.y - n.y })) }]);
      return [d.id];
    };
    this.editor.preview(change);
    if (final) {
      this.editor.commit();
      d.written = this.editor.state.doc.nodes[d.id];
    }
  }

  startPoint(p: Pointer): Gesture {
    this.sync();
    const page = this.toPage(p);
    if (!this.draft) {
      const { doc, pageId } = this.editor.state;
      this.draft = { id: newId(), parentId: frameAt(doc.nodes, pageId, page), points: [], written: null };
      this.editor.select([]);
    }
    const d = this.draft;
    const back = invert(this.matrix(d.parentId));
    const whole = (q: Pointer): Point => { const at = applyTo(back, this.toPage(q)); return { x: Math.round(at.x), y: Math.round(at.y) }; };
    const first = d.points[0];
    const closing = d.points.length > 1 && this.near(page, applyTo(this.matrix(d.parentId), first));
    const anchor: VectorPoint = closing ? { ...first } : p.shift && d.points.length ? PenTool.straight(d.points[d.points.length - 1], whole(p)) : whole(p);
    const kept = d.points;
    this.editor.begin();
    const put = (handle: Point | null) => {
      const point: VectorPoint = { ...anchor };
      if (handle) { point.out = closing ? anchor.out : handle; point.in = { x: -handle.x, y: -handle.y }; }
      if (closing && handle && !point.out) delete point.out;
      return closing ? [point, ...kept.slice(1)] : [...kept, point];
    };
    let points = put(null);
    this.write(points, closing, false);
    return {
      move: (q) => {
        const at = applyTo(back, this.toPage(q));
        points = put({ x: Math.round(at.x - anchor.x), y: Math.round(at.y - anchor.y) });
        d.points = closing ? kept : points;
        this.pointer = null;
        this.write(points, closing, false);
      },
      end: () => {
        d.points = points;
        this.write(points, closing, true);
        if (points.length < 2) this.editor.commit();
        if (closing) this.finish();
      },
      cancel: () => { d.points = kept; },
    };
  }

  private static straight(from: Point, to: Point): Point {
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return { x: Math.round(from.x + Math.cos(angle) * length), y: Math.round(from.y + Math.sin(angle) * length) };
  }

  hover(p: Pointer): void {
    this.sync();
    this.pointer = this.draft ? this.toPage(p) : null;
  }

  leave(): void {
    this.draft = null;
    this.pointer = null;
  }

  /** Ends the path as it is and goes back to the select tool. */
  finish(): void {
    const made = this.draft?.written ? this.draft.id : null;
    this.draft = null;
    this.pointer = null;
    this.editor.set({ tool: 'select' });
    if (made) this.editor.select([made]);
  }

  // ---------------------------------------------------------------- editing points

  private shape(): { node: DesignNode; paths: VectorPath[] } | null {
    const { doc, editingVector } = this.editor.state;
    const node = editingVector ? doc.nodes[editingVector] : undefined;
    return node?.vector ? { node, paths: localPaths(node) } : null;
  }

  private grip(paths: VectorPath[], toPage: (p: Point) => Point, page: Point): Grip | null {
    // Handles show on the selected point only, and sit on top of everything.
    const s = this.selected;
    const p = s && paths[s.path]?.points[s.index];
    if (s && p) {
      for (const part of ['in', 'out'] as const) {
        const h = p[part];
        if (h && this.near(page, toPage({ x: p.x + h.x, y: p.y + h.y }))) return { ...s, part };
      }
      // After a cut two ends share one spot; the selected one is the one to drag.
      if (this.near(page, toPage(p))) return { ...s, part: 'point' };
    }
    for (let path = 0; path < paths.length; path++) {
      const index = paths[path].points.findIndex((q) => this.near(page, toPage(q)));
      if (index >= 0) return { path, index, part: 'point' };
    }
    return null;
  }

  /** Starts dragging a point or handle, or adds a point on the line. Null when the click was somewhere else. */
  startEdit(p: Pointer, double: boolean): Gesture | 'done' | null {
    const shape = this.shape();
    if (!shape) return null;
    const { node, paths } = shape;
    const m = this.matrix(node.id);
    const back = invert(m);
    const page = this.toPage(p);
    const grip = this.grip(paths, (q) => applyTo(m, q), page);
    const save = (path: number, next: VectorPath) => this.editor.edit((e) => setPaths(e, node.id, paths.map((o, i) => (i === path ? next : o))));
    if (!grip) {
      const at = applyTo(back, page);
      const hit = nearestOn(paths, at);
      if (!hit || hit.distance * this.zoom > REACH) return null;
      save(hit.path, splitAt(paths[hit.path], hit.segment, hit.t));
      this.selected = { path: hit.path, index: hit.segment + 1 };
      return 'done';
    }
    const ref = { path: grip.path, index: grip.index };
    const chosen = this.editor.state.vectorPoints;
    if (p.shift && grip.part === 'point' && !double) {
      const list = hasPoint(chosen, ref) ? chosen.filter((q) => !samePoint(q, ref)) : [...chosen, ref];
      this.editor.set({ selectedVectorPoint: list.at(-1) ?? null, vectorPoints: list });
      return 'done';
    }
    // Grabbing one of several selected points moves them all.
    const together = grip.part === 'point' && !double && chosen.length > 1 && hasPoint(chosen, ref);
    if (together) this.editor.set({ selectedVectorPoint: ref, vectorPoints: chosen });
    else this.selected = ref;
    if (double) {
      if (grip.part === 'point') save(grip.path, toggleSmooth(paths[grip.path], grip.index));
      return 'done';
    }
    const from = applyTo(back, page);
    let moved = false;
    this.editor.begin();
    return {
      move: (q) => {
        moved = true;
        const at = applyTo(back, this.toPage(q));
        const d = { x: Math.round(at.x - from.x), y: Math.round(at.y - from.y) };
        if (q.shift) d[Math.abs(d.x) > Math.abs(d.y) ? 'y' : 'x'] = 0;
        if (together) { this.editor.preview((e) => setPaths(e, node.id, movePoints(paths, chosen, d))); return; }
        const next = paths.map((path, pi) => (pi !== grip.path ? path : {
          closed: path.closed,
          points: path.points.map((o, i) => {
            if (i !== grip.index) return o;
            if (grip.part === 'point') return { ...o, x: o.x + d.x, y: o.y + d.y };
            const h = { x: o[grip.part]!.x + d.x, y: o[grip.part]!.y + d.y };
            const twin = grip.part === 'in' ? 'out' : 'in';
            // The other side turns along, unless Alt breaks them apart.
            const size = o[twin] && Math.hypot(o[twin]!.x, o[twin]!.y);
            const length = Math.hypot(h.x, h.y);
            const other = !q.alt && size && length ? { x: (-h.x / length) * size, y: (-h.y / length) * size } : o[twin];
            return { ...o, [grip.part]: h, [twin]: other };
          }),
        }));
        this.editor.preview((e) => setPaths(e, node.id, next));
      },
      end: () => { this.editor.commit(); if (together && !moved) this.selected = ref; },
    };
  }

  /** Points of the shape being edited, on the page. */
  private pagePoints(): { ref: PointRef; at: Point }[] {
    const shape = this.shape();
    if (!shape) return [];
    const m = this.matrix(shape.node.id);
    return shape.paths.flatMap((path, pi) => path.points.map((q, index) => ({ ref: { path: pi, index }, at: applyTo(m, q) })));
  }

  /** Selects every point that `inside` accepts. With `keep`, on top of what was selected. */
  selectPoints(inside: (at: Point) => boolean, keep: PointRef[] = []): void {
    const found = this.pagePoints().filter((q) => inside(q.at)).map((q) => q.ref);
    const list = [...keep.filter((k) => !hasPoint(found, k)), ...found];
    this.editor.set({ selectedVectorPoint: list.at(-1) ?? null, vectorPoints: list });
  }

  /** Width tool: drags the line thicker or thinner where it was grabbed. Null when it isn't on the line. */
  startWidth(p: Pointer, double: boolean, badge: (text: string | null) => void): Gesture | 'done' | null {
    const shape = this.shape();
    if (!shape) return null;
    const { node } = shape;
    const m = this.matrix(node.id);
    const at = applyTo(invert(m), this.toPage(p));
    const hit = nearestOn(shape.paths, at);
    const base = Math.max(0.5, node.strokeWidth);
    const thick = hit ? base * Math.max(shape.paths[hit.path].points[hit.segment].w ?? 1, shape.paths[hit.path].points[(hit.segment + 1) % shape.paths[hit.path].points.length].w ?? 1) : 0;
    const near = this.pagePoints().find((q) => this.near(q.at, applyTo(m, at)));
    if (!near && (!hit || hit.distance > thick / 2 + REACH / this.zoom)) return null;
    const ref = near?.ref ?? { path: hit!.path, index: hit!.segment + 1 };
    const paths = near ? shape.paths : shape.paths.map((path, i) => (i === ref.path ? splitAt(path, hit!.segment, hit!.t) : path));
    this.selected = ref;
    if (double) {
      if (near) this.editor.edit((e) => setPaths(e, node.id, widenPoints(paths, [ref], 1)));
      return 'done';
    }
    const point = paths[ref.path].points[ref.index];
    this.editor.begin();
    return {
      move: (q) => {
        const to = applyTo(invert(m), this.toPage(q));
        const step = q.shift ? 0.25 : 0.05;
        const w = Math.min(100, Math.round((Math.hypot(to.x - point.x, to.y - point.y) * 2) / base / step) * step);
        badge(`${Math.round(w * base * 10) / 10} px`);
        this.editor.preview((e) => setPaths(e, node.id, widenPoints(paths, [ref], Math.round(w * 100) / 100)));
      },
      end: () => this.editor.commit(),
    };
  }

  /** Removes the selected point. The whole layer goes when too little is left. */
  deletePoint(): boolean {
    const shape = this.shape();
    const s = this.selected;
    if (!shape || !s) return false;
    const { node, paths } = shape;
    const next = deletePoints(paths, this.editor.state.vectorPoints);
    this.selected = null;
    this.editor.edit((e) => {
      if (next.length) setPaths(e, node.id, next);
      else e.remove(node.id);
    });
    if (!next.length) this.editor.set({ editingVector: null });
    return true;
  }

  view(): PenView | null {
    const d = this.draft;
    if (d) {
      const m = this.matrix(d.parentId);
      const paths = [{ closed: false, points: d.points }];
      const last = d.points[d.points.length - 1];
      const closing = !!this.pointer && d.points.length > 1 && this.near(this.pointer, applyTo(m, d.points[0]));
      return {
        paths: toPagePaths(paths, m), selected: last ? { path: 0, index: d.points.length - 1 } : null, points: [], closing,
        next: last && this.pointer ? { from: toPagePaths([{ closed: false, points: [last] }], m)[0].points[0], to: closing ? applyTo(m, d.points[0]) : this.pointer } : null,
      };
    }
    const shape = this.shape();
    if (!shape) { this.selected = null; return null; }
    return { paths: toPagePaths(shape.paths, this.matrix(shape.node.id)), selected: this.selected, points: this.editor.state.vectorPoints, next: null, closing: false };
  }
}

const toPagePaths = (paths: VectorPath[], m: Matrix): VectorPath[] => paths.map((path) => ({
  closed: path.closed,
  points: path.points.map((p) => {
    const turn = (v?: Point) => v && { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
    return { ...applyTo(m, p), in: turn(p.in), out: turn(p.out) };
  }),
}));
