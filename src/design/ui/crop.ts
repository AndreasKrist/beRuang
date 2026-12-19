import type { Editor } from '../editorStore';
import { stretch } from '../model/layout';
import { cropTo, imageBox, imageOf, MAX_CROP } from '../model/crop';
import { worldMatrix, worldRotation, type Edit } from '../model/document';
import { applyTo, corners, invert, multiply, rectFrom } from '../model/geometry';
import type { DesignImage, DesignNode, ImagePaint, Point, Rect } from '../model/types';
import { cameraMatrix, handleAt, handleCursor, type Gesture, type Pointer } from './pointer';

interface Cropping { node: DesignNode; paint: ImagePaint; file: DesignImage; image: Rect }

/** Moves and sizes a picture inside its frame, or the frame over a picture that stays put. */
export class CropTool {
  private editor: Editor;
  private toPage: (p: Point) => Point;

  constructor(editor: Editor, toPage: (p: Point) => Point) {
    this.editor = editor;
    this.toPage = toPage;
  }

  /** What is being cropped. `image` is the whole picture, in the layer's own space. */
  current(): Cropping | null {
    const { doc, editingCrop } = this.editor.state;
    const node = editingCrop ? doc.nodes[editingCrop] : undefined;
    const paint = imageOf(node);
    const file = paint && doc.images[paint.imageId];
    return node && paint && file ? { node, paint, file, image: imageBox(paint, file.width, file.height, node.width, node.height) } : null;
  }

  private screen(c: Cropping) {
    return multiply(cameraMatrix(this.editor.state.camera), worldMatrix(this.editor.state.doc.nodes, c.node.id));
  }

  private frameHandle(c: Cropping, p: Point) {
    const { doc, camera } = this.editor.state;
    const h = handleAt({ m: worldMatrix(doc.nodes, c.node.id), width: c.node.width, height: c.node.height, rotation: 0, node: c.node }, camera, p);
    return h?.kind === 'resize' ? h : null;
  }

  private imageCorner(c: Cropping, p: Point): number {
    const m = this.screen(c);
    return corners(c.image).map((q) => applyTo(m, q)).findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < 10);
  }

  cursor(p: Pointer): string | null {
    const c = this.current();
    if (!c) return null;
    const turn = worldRotation(this.editor.state.doc.nodes, c.node.id);
    const h = this.frameHandle(c, p);
    if (h) return handleCursor(h, turn);
    const corner = this.imageCorner(c, p);
    if (corner >= 0) return handleCursor({ kind: 'resize', hx: corner === 0 || corner === 3 ? -1 : 1, hy: corner < 2 ? -1 : 1 }, turn);
    return this.over(c, p) ? 'move' : null;
  }

  private over(c: Cropping, p: Point): boolean {
    const q = applyTo(invert(this.screen(c)), p);
    return q.x >= c.image.x && q.y >= c.image.y && q.x <= c.image.x + c.image.width && q.y <= c.image.y + c.image.height;
  }

  /** Null when the press was off the picture, which ends cropping. */
  start(p: Pointer): Gesture | null {
    const c = this.current();
    if (!c) return null;
    const { editor } = this;
    const { node, file, image } = c;
    const back = invert(worldMatrix(editor.state.doc.nodes, node.id));
    const local = (q: Point) => applyTo(back, this.toPage(q));
    const from = local(p);
    const save = (e: Edit, rect: Rect, box?: Rect) => {
      const w = box?.width ?? node.width;
      const h = box?.height ?? node.height;
      const crop = cropTo(box ? { ...rect, x: rect.x - box.x, y: rect.y - box.y } : rect, file.width, file.height, w, h);
      if (box) { stretch(e, node.id, box); e.patch(node.id, { sizeX: undefined, sizeY: undefined }); }
      e.patch(node.id, { fills: e.nodes[node.id].fills.map((f) => (f.id === c.paint.id ? { ...c.paint, ...crop } : f)) });
    };
    const gesture = (move: (d: Point, q: Pointer) => void): Gesture => {
      editor.begin();
      return { move: (q) => { const at = local(q); move({ x: at.x - from.x, y: at.y - from.y }, q); }, end: () => editor.commit() };
    };

    const h = this.frameHandle(c, p);
    if (h) {
      return gesture((d) => {
        const right = image.x + image.width;
        const bottom = image.y + image.height;
        const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
        // The frame can't reach past the picture, and the picture can only be enlarged so far.
        const least = { x: Math.max(4, image.width / MAX_CROP), y: Math.max(4, image.height / MAX_CROP) };
        const x1 = h.hx < 0 ? clamp(Math.round(d.x), image.x, node.width - least.x) : 0;
        const x2 = h.hx > 0 ? clamp(Math.round(node.width + d.x), least.x, right) : node.width;
        const y1 = h.hy < 0 ? clamp(Math.round(d.y), image.y, node.height - least.y) : 0;
        const y2 = h.hy > 0 ? clamp(Math.round(node.height + d.y), least.y, bottom) : node.height;
        editor.preview((e) => save(e, image, rectFrom({ x: x1, y: y1 }, { x: x2, y: y2 })));
      });
    }
    const corner = this.imageCorner(c, p);
    if (corner >= 0) {
      const left = corner === 0 || corner === 3;
      const up = corner < 2;
      const fixed = { x: left ? image.x + image.width : image.x, y: up ? image.y + image.height : image.y };
      return gesture((d) => {
        const grow = Math.max((image.width + (left ? -d.x : d.x)) / image.width, (image.height + (up ? -d.y : d.y)) / image.height);
        // Keep the frame covered from the corner that stays put.
        const need = Math.max((left ? fixed.x : node.width - fixed.x) / image.width, (up ? fixed.y : node.height - fixed.y) / image.height);
        const scale = Math.max(need, grow);
        const width = image.width * scale;
        const height = image.height * scale;
        editor.preview((e) => save(e, { x: left ? fixed.x - width : fixed.x, y: up ? fixed.y - height : fixed.y, width, height }));
      });
    }
    if (!this.over(c, p)) return null;
    return gesture((d, q) => {
      const move = q.shift ? (Math.abs(d.x) > Math.abs(d.y) ? { x: d.x, y: 0 } : { x: 0, y: d.y }) : d;
      const x = Math.min(0, Math.max(node.width - image.width, image.x + move.x));
      const y = Math.min(0, Math.max(node.height - image.height, image.y + move.y));
      editor.preview((e) => save(e, { ...image, x, y }));
    });
  }

  /** Corners of the picture and the frame on the page, for the overlay. */
  view(): { image: Point[]; frame: Point[] } | null {
    const c = this.current();
    if (!c) return null;
    const m = worldMatrix(this.editor.state.doc.nodes, c.node.id);
    return { image: corners(c.image).map((p) => applyTo(m, p)), frame: corners({ x: 0, y: 0, width: c.node.width, height: c.node.height }).map((p) => applyTo(m, p)) };
  }
}
