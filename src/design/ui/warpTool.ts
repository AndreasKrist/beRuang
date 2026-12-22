import type { Editor } from '../editorStore';
import { worldMatrix } from '../model/document';
import { applyTo, invert } from '../model/geometry';
import type { DesignNode, Point, Warp } from '../model/types';
import { flatWarp, pagePoint, tidyWarp, unwarpPoint } from '../model/warp';
import type { Gesture, Pointer } from './pointer';

const warpOf = (n: DesignNode, size: number): Warp => (n.warp?.cols === size ? n.warp : flatWarp(size, size));

/** From the page into the space a layer is bent in: through everything around it, but not its own bend. */
export function intoLayer(nodes: Record<string, DesignNode>, id: string, page: Point): Point {
  const chain: DesignNode[] = [];
  for (let n: DesignNode | undefined = nodes[id]; n; n = nodes[n.parentId]) chain.unshift(n);
  let at = page;
  for (const n of chain) {
    at = applyTo(invert(worldMatrix({ [n.id]: { ...n, parentId: '' } }, n.id)), at);
    if (n.id !== id) at = unwarpPoint(n, at);
  }
  return at;
}

/** The handles of the bend being edited and the lines between them, on the page. */
export function warpHandles(editor: Editor): { points: Point[]; lines: Point[][]; size: number } | null {
  const { doc, editingWarp } = editor.state;
  const n = editingWarp && doc.nodes[editingWarp.id];
  if (!n) return null;
  const { size } = editingWarp;
  const w = warpOf(n, size);
  const bent = { ...n, warp: w };
  const nodes = { ...doc.nodes, [n.id]: bent };
  const at = (u: number, v: number) => pagePoint(nodes, n.id, { x: u * n.width, y: v * n.height });
  const steps = size === 2 ? 1 : 16;
  const lines: Point[][] = [];
  for (let i = 0; i < size; i++) {
    lines.push(Array.from({ length: steps + 1 }, (_, k) => at(k / steps, i / (size - 1))));
    lines.push(Array.from({ length: steps + 1 }, (_, k) => at(i / (size - 1), k / steps)));
  }
  return { size, lines, points: flatWarp(size, size).points.map((p) => at(p.x, p.y)) };
}

/** Drags the handles of a bend. Shift on a corner moves the one next to it the other way. */
export class WarpTool {
  private editor: Editor;
  private toPage: (p: Point) => Point;
  constructor(editor: Editor, toPage: (p: Point) => Point) { this.editor = editor; this.toPage = toPage; }

  at(p: Point): number {
    const handles = warpHandles(this.editor);
    if (!handles) return -1;
    const page = this.toPage(p);
    const reach = 12 / this.editor.state.camera.zoom;
    let best = -1;
    let near = reach;
    handles.points.forEach((h, i) => { const d = Math.hypot(h.x - page.x, h.y - page.y); if (d <= near) { near = d; best = i; } });
    return best;
  }

  start(p: Pointer): Gesture | null {
    const { editor } = this;
    const { doc, editingWarp } = editor.state;
    const i = this.at(p);
    if (i < 0 || !editingWarp) return null;
    const { id, size } = editingWarp;
    const n = doc.nodes[id];
    const w = warpOf(n, size);
    const handle = w.points[i];
    editor.begin();
    return {
      move: (q) => {
        const at = intoLayer(doc.nodes, id, this.toPage(q));
        const to = { x: at.x / (n.width || 1), y: at.y / (n.height || 1) };
        const points = w.points.map((c) => ({ ...c }));
        if (size === 2 && q.shift) {
          const wide = Math.abs((to.x - handle.x) * n.width) > Math.abs((to.y - handle.y) * n.height);
          const other = i ^ (wide ? 1 : 2);
          if (wide) { points[i].x = to.x; points[other].x -= to.x - handle.x; } else { points[i].y = to.y; points[other].y -= to.y - handle.y; }
        } else points[i] = to;
        editor.preview((e) => e.patch(id, { warp: tidyWarp({ cols: size, rows: size, points }) }));
      },
      end: () => editor.commit(),
    };
  }
}

