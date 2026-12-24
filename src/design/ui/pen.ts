import type { Editor } from '../editorStore';
import { setNetwork, setPaths, withPoints } from '../model/commands';
import { createNode, newId, solid, worldMatrix, type Edit } from '../model/document';
import { applyTo, invert, localMatrix, multiply, type Matrix } from '../model/geometry';
import { drawParent } from '../model/place';
import { addVertex, bendSegment, connect, deleteSegments, deleteVertices, keepFills, localNetwork, mergeVertices, moveVertices, nearestLine, setHandle, setVertexMode, splitSegment, toChains, type Chains } from '../model/network';
import type { DesignNode, Point, VectorNetwork, VectorPath, VectorPoint } from '../model/types';
import { hasPoint, samePoint, type PointRef } from '../model/points';
import { localPaths } from '../model/vector';
import type { Gesture, Pointer } from './pointer';

const REACH = 8;
/** Dropped this close to another point, a point joins it. */
const JOIN = 6;

type Grip = { vertex: number; /** A curve handle: whose line, and at which end. */ handle?: { segment: number; end: 'a' | 'b' } };

/** Points on the screen are places in `paths`; a point where lines branch has several. This tells which. */
export const vertexOf = (chains: Chains, p: PointRef): number | undefined => chains.vertices[p.path]?.[p.index];
export function refOf(chains: Chains, vertex: number): PointRef | null {
  for (let path = 0; path < chains.vertices.length; path++) { const index = chains.vertices[path].indexOf(vertex); if (index >= 0) return { path, index }; }
  return null;
}

/** What the overlay shows while drawing or editing a shape. All in page coordinates. */
export interface PenView {
  paths: VectorPath[];
  selected: PointRef | null;
  points: PointRef[];
  /** Curve handles of the selected point: from the point to the handle. */
  handles: { from: Point; to: Point }[];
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
  /** Going on from a point or line of a shape that is there already: the last point, on the page, and the way the line leaves it. */
  private branch: { id: string; from: Point; out: Point | null } | null = null;

  constructor(editor: Editor, toPage: (p: Point) => Point) {
    this.editor = editor;
    this.toPage = toPage;
  }

  get drawing(): boolean { return !!this.draft || !!this.branch; }

  private get zoom(): number { return this.editor.state.camera.zoom; }
  /** From a layer to the page. A basic shape counts as the drawn one it is about to become, whose box can be another. */
  private matrix(id: string): Matrix {
    const { doc } = this.editor.state;
    const n = doc.nodes[id];
    const shape = n && !n.vector ? withPoints(doc, id) : null;
    return shape ? multiply(worldMatrix(doc.nodes, n.parentId), localMatrix(shape)) : worldMatrix(doc.nodes, id);
  }
  private node(id: string | null): DesignNode | null { return withPoints(this.editor.state.doc, id); }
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

  /** The drawn shape the pen can go on in: the one being edited, or the one that is selected. */
  private open(): DesignNode | null {
    const { doc, editingVector, selection } = this.editor.state;
    const only = selection.length === 1 && doc.nodes[selection[0]]?.vector ? selection[0] : null;
    const n = this.node(editingVector ?? only);
    return n && !n.warp && !n.locked ? n : null;
  }
  /** What of a shape is under a spot on the page: one of its points, or a line. */
  private target(n: DesignNode, page: Point): { vertex: number } | { segment: number; t: number } | null {
    const net = localNetwork(n);
    const m = this.matrix(n.id);
    const v = net.vertices.map((x) => ({ x, d: far(applyTo(m, x), page) })).sort((a, b) => a.d - b.d)[0];
    if (v && v.d * this.zoom <= REACH) return { vertex: v.x.id };
    const hit = nearestLine(net, applyTo(invert(m), page));
    return hit && far(applyTo(m, hit.at), page) * this.zoom <= REACH ? { segment: hit.segment, t: hit.t } : null;
  }

  /** One more line in a shape that is there already. It ends on a point or line of the shape, or in the open. */
  private branchTo(p: Pointer): Gesture {
    const { editor } = this;
    const { id, from, out } = this.branch!;
    const n = this.node(id)!;
    const net = localNetwork(n);
    const m = this.matrix(id);
    const back = invert(m);
    const page = this.toPage(p);
    const start = applyTo(back, from);
    const aim = this.target(n, page);
    const whole = p.shift ? PenTool.straight(from, { x: Math.round(page.x), y: Math.round(page.y) }) : { x: Math.round(page.x), y: Math.round(page.y) };
    const known = net.vertices.find((v) => far(v, start) < 0.01);
    const place = (): { net: VectorNetwork; a: number; b: number } => {
      const first = known ? { net, vertex: known.id } : addVertex(net, start);
      const last = !aim ? addVertex(first.net, applyTo(back, whole)) : 'vertex' in aim ? { net: first.net, vertex: aim.vertex } : splitSegment(first.net, aim.segment, aim.t);
      return { net: last.net, a: first.vertex, b: last.vertex };
    };
    const { net: ready, a, b } = place();
    const spot = ready.vertices.find((v) => v.id === b)!;
    const end = applyTo(m, spot);
    let handle: Point | null = null;
    const put = () => connect(ready, a, b, out ? turnBack(back, out) : undefined, handle ? turnBack(back, { x: -handle.x, y: -handle.y }) : undefined);
    const show = () => editor.preview((e) => { const next = put(); if (next) setNetwork(e, id, keepFills(next, { ...n.vector!, paths: localPaths(n), network: net })); return [id]; });
    editor.begin();
    show();
    return {
      move: (q) => { const at = this.toPage(q); handle = { x: Math.round(at.x - end.x), y: Math.round(at.y - end.y) }; this.pointer = null; show(); },
      end: () => {
        editor.commit();
        // Back in the shape, this line is done; the next click starts another.
        if (aim) { this.branch = null; this.pointer = null; } else this.branch = { id, from: end, out: handle };
        this.pick(id, end);
      },
    };
  }

  /** Selects the point of a shape at a spot on the page, and keeps the shape open. */
  private pick(id: string, page: Point): void {
    const n = this.node(id);
    if (!n) return;
    this.editor.set({ selection: [id], editingVector: id });
    const at = applyTo(invert(this.matrix(id)), page);
    const chains = toChains(localNetwork(n));
    const v = localNetwork(n).vertices.find((x) => far(x, at) < 0.02);
    this.selected = v ? refOf(chains, v.id) : null;
  }

  startPoint(p: Pointer): Gesture {
    this.sync();
    const page = this.toPage(p);
    if (this.branch && !this.node(this.branch.id)) this.branch = null;
    if (this.branch) return this.branchTo(p);
    const shape = this.draft ? null : this.open();
    const hit = shape && this.target(shape, page);
    if (shape && hit) {
      const { id } = shape;
      const net = localNetwork(shape);
      const m = this.matrix(id);
      if ('segment' in hit) this.editor.edit((e) => setNetwork(e, id, splitSegment(net, hit.segment, hit.t).net));
      const at = 'vertex' in hit ? net.vertices.find((v) => v.id === hit.vertex)! : nearestLine(net, applyTo(invert(m), page))!.at;
      const from = applyTo(m, at);
      this.branch = { id, from, out: null };
      this.pick(id, from);
      // Pulling away from the first point gives the line that follows a curve.
      return { move: (q) => { const to = this.toPage(q); this.branch = { id, from, out: { x: Math.round(to.x - from.x), y: Math.round(to.y - from.y) } }; }, end: () => {} };
    }
    if (!this.draft) {
      const { doc, pageId, selection } = this.editor.state;
      this.draft = { id: newId(), parentId: drawParent(doc.nodes, pageId, selection, page), points: [], written: null };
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
    this.pointer = this.drawing ? this.toPage(p) : null;
  }

  leave(): void {
    this.draft = null;
    this.branch = null;
    this.pointer = null;
  }

  /** Ends the path as it is and goes back to the select tool. */
  finish(): void {
    const made = this.draft?.written ? this.draft.id : null;
    this.draft = null;
    this.branch = null;
    this.pointer = null;
    this.editor.set({ tool: 'select' });
    if (made) this.editor.select([made]);
  }

  // ---------------------------------------------------------------- editing points

  private shape(): { node: DesignNode; paths: VectorPath[]; net: VectorNetwork; chains: Chains } | null {
    const node = this.node(this.editor.state.editingVector);
    if (!node) return null;
    const net = localNetwork(node);
    const chains = toChains(net);
    return { node, paths: chains.paths, net, chains };
  }

  /** The curve handles at a point, in the space of the layer. */
  private static handlesAt(net: VectorNetwork, vertex: number): { handle: { segment: number; end: 'a' | 'b' }; at: Point }[] {
    const v = net.vertices.find((x) => x.id === vertex);
    if (!v) return [];
    const at = (o: Point): Point => ({ x: v.x + o.x, y: v.y + o.y });
    return net.segments.flatMap((s) => [
      ...(s.a === vertex && s.ao ? [{ handle: { segment: s.id, end: 'a' as const }, at: at(s.ao) }] : []),
      ...(s.b === vertex && s.bo ? [{ handle: { segment: s.id, end: 'b' as const }, at: at(s.bo) }] : []),
    ]);
  }

  private grip(net: VectorNetwork, chains: Chains, toPage: (p: Point) => Point, page: Point): Grip | null {
    // Handles show on the selected point only, and sit on top of everything.
    const vertex = this.selected ? vertexOf(chains, this.selected) : undefined;
    const v = net.vertices.find((x) => x.id === vertex);
    if (v) {
      for (const h of PenTool.handlesAt(net, v.id)) if (this.near(page, toPage(h.at))) return { vertex: v.id, handle: h.handle };
      // After a cut two ends share one spot; the selected one is the one to drag.
      if (this.near(page, toPage(v))) return { vertex: v.id };
    }
    const hit = net.vertices.find((x) => this.near(page, toPage(x)));
    return hit ? { vertex: hit.id } : null;
  }

  /**
   * Starts dragging a point or handle. On a line, a click adds a point, a drag bends it and Alt+click removes it.
   * Null when the click was somewhere else.
   */
  startEdit(p: Pointer, double: boolean): Gesture | 'done' | null {
    const shape = this.shape();
    if (!shape) return null;
    const { node, net, chains } = shape;
    const before = { ...node.vector!, paths: chains.paths, network: net };
    const m = this.matrix(node.id);
    const back = invert(m);
    const page = this.toPage(p);
    const grip = this.grip(net, chains, (q) => applyTo(m, q), page);
    const write = (next: VectorNetwork) => (e: Edit) => setNetwork(e, node.id, keepFills(next, before));
    const select = (next: VectorNetwork, vertex: number) => { this.selected = refOf(toChains(next), vertex); };
    const from = applyTo(back, page);
    if (!grip) {
      const hit = nearestLine(net, from);
      if (!hit || far(applyTo(m, hit.at), page) * this.zoom > REACH) return null;
      if (p.alt) {
        const next = deleteSegments(net, [hit.segment]);
        this.selected = null;
        if (next.segments.length) this.editor.edit(write(next)); else { this.editor.edit((e) => e.remove(node.id)); this.editor.set({ editingVector: null }); }
        return 'done';
      }
      if (double) return 'done';
      this.editor.begin();
      return {
        move: (q) => { const at = applyTo(back, this.toPage(q)); this.editor.preview(write(bendSegment(net, hit.segment, hit.t, { x: Math.round(at.x), y: Math.round(at.y) }))); },
        end: (_q, moved) => {
          if (moved) { this.editor.commit(); return; }
          this.editor.cancel();
          const { net: next, vertex } = splitSegment(net, hit.segment, hit.t);
          this.editor.edit(write(next));
          select(next, vertex);
        },
      };
    }
    const ref = refOf(chains, grip.vertex)!;
    const chosen = this.editor.state.vectorPoints;
    if (p.shift && !grip.handle && !double) {
      const list = hasPoint(chosen, ref) ? chosen.filter((q) => !samePoint(q, ref)) : [...chosen, ref];
      this.editor.set({ selectedVectorPoint: list.at(-1) ?? null, vectorPoints: list });
      return 'done';
    }
    // Grabbing one of several selected points moves them all.
    const together = !grip.handle && !double && chosen.length > 1 && hasPoint(chosen, ref);
    if (together) this.editor.set({ selectedVectorPoint: ref, vectorPoints: chosen });
    else this.selected = ref;
    if (double) {
      if (!grip.handle) this.editor.edit(write(setVertexMode(net, grip.vertex, PenTool.handlesAt(net, grip.vertex).length ? 'corner' : 'smooth')));
      return 'done';
    }
    const ids = together ? chosen.flatMap((q) => vertexOf(chains, q) ?? []) : [grip.vertex];
    const own = net.vertices.find((v) => v.id === grip.vertex)!;
    const line = grip.handle && net.segments.find((s) => s.id === grip.handle!.segment)!;
    const twins = net.segments.filter((s) => s !== line && (s.a === grip.vertex || s.b === grip.vertex));
    const twin = grip.handle && twins.length === 1 ? { segment: twins[0].id, end: twins[0].a === grip.vertex ? 'a' as const : 'b' as const } : undefined;
    let moved = false;
    let next = net;
    let onto: number | null = null;
    this.editor.begin();
    return {
      move: (q) => {
        moved = true;
        const at = applyTo(back, this.toPage(q));
        const d = { x: Math.round(at.x - from.x), y: Math.round(at.y - from.y) };
        if (q.shift) d[Math.abs(d.x) > Math.abs(d.y) ? 'y' : 'x'] = 0;
        onto = null;
        if (grip.handle) {
          const was = (grip.handle.end === 'a' ? line!.ao : line!.bo)!;
          // The other side turns along, unless Alt breaks them apart.
          next = setHandle(net, grip.handle.segment, grip.handle.end, { x: was.x + d.x, y: was.y + d.y }, q.alt ? undefined : twin);
        } else {
          const spot = { x: own.x + d.x, y: own.y + d.y };
          const beside = together || q.ctrl ? undefined : net.vertices.find((v) => v.id !== own.id && far(applyTo(m, v), applyTo(m, spot)) * this.zoom <= JOIN);
          onto = beside?.id ?? null;
          next = moveVertices(net, ids, beside ? { x: beside.x - own.x, y: beside.y - own.y } : d);
        }
        this.editor.preview(write(next));
      },
      end: () => {
        if (moved && onto !== null) { next = mergeVertices(next, onto, grip.vertex); this.editor.preview(write(next)); }
        this.editor.commit();
        if (moved && onto !== null) select(next, onto); else if (together && !moved) this.selected = ref;
      },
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
    // A point where lines branch is in several of them, but it is one point.
    const chains = this.shape()?.chains;
    const seen = new Set<number | undefined>();
    const list = [...keep.filter((k) => !hasPoint(found, k)), ...found].filter((q) => { const v = chains && vertexOf(chains, q); if (v === undefined) return true; return !seen.has(v) && !!seen.add(v); });
    this.editor.set({ selectedVectorPoint: list.at(-1) ?? null, vectorPoints: list });
  }

  /** Width tool: drags the line thicker or thinner where it was grabbed. Null when it isn't on the line. */
  startWidth(p: Pointer, double: boolean, badge: (text: string | null) => void): Gesture | 'done' | null {
    const shape = this.shape();
    if (!shape) return null;
    const { node, net, chains } = shape;
    const before = { ...node.vector!, paths: chains.paths, network: net };
    const m = this.matrix(node.id);
    const at = applyTo(invert(m), this.toPage(p));
    const hit = nearestLine(net, at);
    const base = Math.max(0.5, node.strokeWidth);
    const wide = (id: number) => net.vertices.find((v) => v.id === id)?.w ?? 1;
    const line = net.segments.find((s) => s.id === hit?.segment);
    const thick = line ? base * Math.max(wide(line.a), wide(line.b)) : 0;
    const near = net.vertices.find((v) => this.near(applyTo(m, v), applyTo(m, at)));
    if (!near && (!hit || hit.distance > thick / 2 + REACH / this.zoom)) return null;
    const { net: ready, vertex } = near ? { net, vertex: near.id } : splitSegment(net, hit!.segment, hit!.t);
    const widen = (w: number) => (e: Edit) => setNetwork(e, node.id, keepFills({ ...ready, vertices: ready.vertices.map(({ w: old, ...v }) => (v.id !== vertex ? { ...v, ...(old === undefined ? {} : { w: old }) } : w === 1 ? v : { ...v, w: Math.max(0, w) })) }, before));
    this.selected = refOf(toChains(ready), vertex);
    if (double) {
      if (near) this.editor.edit(widen(1));
      return 'done';
    }
    const point = ready.vertices.find((v) => v.id === vertex)!;
    this.editor.begin();
    return {
      move: (q) => {
        const to = applyTo(invert(m), this.toPage(q));
        const step = q.shift ? 0.25 : 0.05;
        const w = Math.min(100, Math.round((Math.hypot(to.x - point.x, to.y - point.y) * 2) / base / step) * step);
        badge(`${Math.round(w * base * 10) / 10} px`);
        this.editor.preview(widen(Math.round(w * 100) / 100));
      },
      end: () => this.editor.commit(),
    };
  }

  /** Removes the selected points. The whole layer goes when too little is left. */
  deletePoint(): boolean {
    const shape = this.shape();
    if (!shape || !this.selected) return false;
    const { node, net, chains } = shape;
    const next = deleteVertices(net, [...new Set(this.editor.state.vectorPoints.flatMap((q) => vertexOf(chains, q) ?? []))]);
    this.selected = null;
    this.editor.edit((e) => {
      if (next.segments.length) setNetwork(e, node.id, keepFills(next, { ...node.vector!, paths: chains.paths, network: net }));
      else e.remove(node.id);
    });
    if (!next.segments.length) this.editor.set({ editingVector: null });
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
        handles: last ? [last.in, last.out].flatMap((h) => (h ? [{ from: applyTo(m, last), to: applyTo(m, { x: last.x + h.x, y: last.y + h.y }) }] : [])) : [],
        next: last && this.pointer ? { from: toPagePaths([{ closed: false, points: [last] }], m)[0].points[0], to: closing ? applyTo(m, d.points[0]) : this.pointer } : null,
      };
    }
    const shape = this.shape();
    if (!shape) { if (this.selected) this.selected = null; return null; }
    const { net, chains, node } = shape;
    const m = this.matrix(node.id);
    // Every place of a selected point is shown as selected, also where lines branch.
    const ids = new Set(this.editor.state.vectorPoints.flatMap((q) => vertexOf(chains, q) ?? []));
    const points = chains.vertices.flatMap((list, path) => list.flatMap((v, index) => (ids.has(v) ? [{ path, index }] : [])));
    const { branch, pointer } = this;
    return {
      paths: toPagePaths(shape.paths, m), selected: this.selected, points, closing: false,
      handles: ids.size === 1 ? PenTool.handlesAt(net, [...ids][0]).map((h) => ({ from: applyTo(m, net.vertices.find((v) => ids.has(v.id))!), to: applyTo(m, h.at) })) : [],
      next: branch && pointer ? { from: { ...branch.from, ...(branch.out ? { out: branch.out } : {}) }, to: pointer } : null,
    };
  }
}

const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
/** A direction on the page, as the layer sees it. */
const turnBack = (back: Matrix, v: Point): Point => ({ x: back[0] * v.x + back[2] * v.y, y: back[1] * v.x + back[3] * v.y });

const toPagePaths = (paths: VectorPath[], m: Matrix): VectorPath[] => paths.map((path) => ({
  closed: path.closed,
  points: path.points.map((p) => {
    const turn = (v?: Point) => v && { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
    return { ...applyTo(m, p), in: turn(p.in), out: turn(p.out) };
  }),
}));
