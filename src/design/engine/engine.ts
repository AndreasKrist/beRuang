import CanvasKitInit from 'canvaskit-wasm';
import type {
  Canvas, CanvasKit, GrDirectContext, Image as SkImage, Paint as SkPaint, Paragraph, Path, Shader, Surface, TypefaceFontProvider,
} from 'canvaskit-wasm';
import wasmUrl from 'canvaskit-wasm/bin/canvaskit.wasm?url';
import { childrenOf, hasChildren, worldBounds, worldMatrix } from '../model/document';
import { intersects, localMatrix, multiply, polygonPoints, transformRect, type Matrix } from '../model/geometry';
import type { BlendMode, DesignDocument, DesignNode, Effect, GradientPaint, ImagePaint, Paint, Rect, VectorPath, VectorShape } from '../model/types';
import { fromPathText, isStraight, localPaths, segmentsOf } from '../model/vector';
import type { CombineShapes } from '../model/commands';
import { writePdf, type PdfPage } from '../model/pdf';
import { toBrief, toCode, toPage } from '../model/codeExport';
import { toSvg, type SvgHelp, type TextLine } from '../model/svgExport';
import { FALLBACK_FONT, fetchFont, findFont, fontAlias, hasItalic } from './fonts';

export interface Camera { x: number; y: number; zoom: number }
export type ExportFormat = 'png' | 'jpg' | 'webp' | 'svg' | 'pdf';
type PictureFormat = 'png' | 'jpg' | 'webp';
export const MAX_EXPORT_SIDE = 8192;

let loading: Promise<CanvasKit> | null = null;
function loadCanvasKit(): Promise<CanvasKit> {
  loading ??= CanvasKitInit({ locateFile: () => wasmUrl }).catch((e: unknown) => {
    loading = null; // Let "try again" really try again.
    throw e;
  });
  return loading;
}

const visiblePaints = (paints: Paint[]): Paint[] => paints.filter((p) => p.visible && p.opacity > 0);
const toMat3 = (m: Matrix): number[] => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];

/** How far a layer's shadows, blur and outer strokes reach past its box. */
export function overflowOf(n: DesignNode): number {
  let reach = visiblePaints(n.strokes).length
    ? n.strokeWidth * (n.type === 'line' ? (n.arrowStart || n.arrowEnd ? 5 : 1) : n.strokeAlign === 'outside' ? 1 : 0.5)
    : 0;
  for (const e of n.effects) {
    if (!e.visible) continue;
    if (e.type === 'layer-blur') reach += e.blur * 1.5;
    else if (e.type === 'drop-shadow') reach = Math.max(reach, e.blur * 1.5 + Math.max(Math.abs(e.x), Math.abs(e.y)));
  }
  return reach;
}

interface CachedText { node: DesignNode; fontsReady: number; paragraph: Paragraph }
interface CachedPath { key: string; path: Path; shape?: VectorShape }

/** Draws design documents with Skia. Holds no document state, only caches keyed by layer. */
export class Engine {
  readonly ck: CanvasKit;
  private provider: TypefaceFontProvider;
  private fonts = new Map<string, 'loading' | 'ready' | 'failed'>();
  private fontsReady = 0;
  private texts = new Map<string, CachedText>();
  private paths = new Map<string, CachedPath>();
  private images = new Map<string, SkImage | 'loading' | 'failed'>();
  private loadImage: (id: string) => Promise<Blob | null>;
  /** Called when a font or image arrives and the design should be measured and drawn again. */
  onAssets: (kind: 'font' | 'image') => void = () => {};

  private constructor(ck: CanvasKit, loadImage: (id: string) => Promise<Blob | null>) {
    this.ck = ck;
    this.loadImage = loadImage;
    this.provider = ck.TypefaceFontProvider.Make();
  }

  static async create(loadImage: (id: string) => Promise<Blob | null>): Promise<Engine> {
    const engine = new Engine(await loadCanvasKit(), loadImage);
    await engine.ensureFont(FALLBACK_FONT, false);
    return engine;
  }

  dispose(): void {
    this.onAssets = () => {};
    for (const t of this.texts.values()) t.paragraph.delete();
    for (const p of this.paths.values()) p.path.delete();
    for (const i of this.images.values()) if (typeof i !== 'string') i.delete();
    this.texts.clear();
    this.paths.clear();
    this.images.clear();
    this.provider.delete();
  }

  // ---------------------------------------------------------------- assets

  async ensureFont(family: string, italic: boolean): Promise<void> {
    const alias = fontAlias(family, italic);
    if (this.fonts.has(alias)) return;
    this.fonts.set(alias, 'loading');
    try {
      const files = await fetchFont(family, italic);
      const font = findFont(family);
      files.forEach((bytes, i) => {
        // The second file holds extra Latin letters and only fills gaps.
        this.provider.registerFont(bytes, i ? `${alias} Ext` : alias);
        const face = new FontFace(alias, bytes, {
          weight: `${font?.min ?? 400} ${font?.max ?? 400}`,
          ...(i ? { unicodeRange: 'U+0100-02BA, U+1E00-1E9F, U+1EF2-1EFF, U+20A0-20C0' } : {}),
        });
        document.fonts.add(face);
        void face.load().catch(() => {});
      });
      this.fonts.set(alias, files.length ? 'ready' : 'failed');
    } catch {
      this.fonts.set(alias, 'failed');
    }
    this.fontsReady++;
    this.onAssets('font');
  }

  /** Waits until every font and image in a design is there, e.g. before exporting it. */
  async ready(doc: DesignDocument): Promise<void> {
    const pending = () => {
      let waiting = false;
      for (const n of Object.values(doc.nodes)) {
        if (n.textStyle) {
          this.familyFor(n);
          waiting ||= this.fonts.get(fontAlias(n.textStyle.fontFamily, this.italic(n))) === 'loading';
        }
        for (const p of n.fills) {
          if (p.type !== 'image') continue;
          this.imageFor(p.imageId);
          waiting ||= this.images.get(p.imageId) === 'loading';
        }
      }
      return waiting;
    };
    for (let i = 0; i < 200 && pending(); i++) await new Promise((r) => setTimeout(r, 50));
  }

  private italic(n: DesignNode): boolean {
    return !!n.textStyle?.italic && hasItalic(n.textStyle.fontFamily);
  }

  private familyFor(n: DesignNode): string[] {
    const alias = fontAlias(n.textStyle!.fontFamily, this.italic(n));
    const state = this.fonts.get(alias);
    if (!state) void this.ensureFont(n.textStyle!.fontFamily, this.italic(n));
    const fallback = fontAlias(FALLBACK_FONT, false);
    return [...(state === 'ready' ? [alias, `${alias} Ext`] : []), fallback, `${fallback} Ext`];
  }

  private imageFor(id: string): SkImage | null {
    const known = this.images.get(id);
    if (known) return typeof known === 'string' ? null : known;
    this.images.set(id, 'loading');
    void (async () => {
      let image: SkImage | null = null;
      try {
        const blob = await this.loadImage(id);
        if (blob) {
          const bitmap = await createImageBitmap(blob);
          const raw = this.ck.MakeImageFromCanvasImageSource(bitmap);
          bitmap.close();
          image = raw.makeCopyWithDefaultMipmaps();
          raw.delete();
        }
      } catch { /* Shown as a placeholder. */ }
      this.images.set(id, image ?? 'failed');
      this.onAssets('image');
    })();
    return null;
  }

  /** Tries failed images again, e.g. after coming back online. */
  retryImages(): void {
    for (const [id, state] of this.images) if (state === 'failed') this.images.delete(id);
  }

  imageMissing(id: string): boolean {
    return this.images.get(id) === 'failed';
  }

  // ---------------------------------------------------------------- text

  private buildParagraph(n: DesignNode, paint?: SkPaint): Paragraph {
    const { ck } = this;
    const s = n.textStyle!;
    const fill = visiblePaints(n.fills);
    const color = fill.length === 1 && fill[0].type === 'solid' ? ck.Color4f(...rgb(fill[0].color), fill[0].opacity) : ck.BLACK;
    const style = {
      color,
      fontFamilies: this.familyFor(n),
      fontSize: Math.max(1, s.fontSize),
      heightMultiplier: s.lineHeight,
      halfLeading: true,
      letterSpacing: s.letterSpacing,
      fontVariations: [{ axis: 'wght', value: s.fontWeight }],
      decoration: s.decoration === 'underline' ? ck.UnderlineDecoration : s.decoration === 'line-through' ? ck.LineThroughDecoration : ck.NoDecoration,
      decorationColor: color,
      decorationThickness: 1,
    };
    const builder = ck.ParagraphBuilder.MakeFromFontProvider(new ck.ParagraphStyle({
      textStyle: style,
      textAlign: { left: ck.TextAlign.Left, center: ck.TextAlign.Center, right: ck.TextAlign.Right }[s.align],
    }), this.provider);
    if (paint) {
      const none = new ck.Paint();
      none.setAlphaf(0);
      builder.pushPaintStyle(new ck.TextStyle(style), paint, none);
      none.delete();
    }
    // A trailing empty line only gets its height when something is on it.
    const text = n.text || '\u200b';
    builder.addText(text.endsWith('\n') ? `${text}\u200b` : text);
    const paragraph = builder.build();
    builder.delete();
    return paragraph;
  }

  private layout(paragraph: Paragraph, n: DesignNode): void {
    if (n.textResize !== 'auto-width') {
      paragraph.layout(Math.max(1, n.width + 0.01));
      return;
    }
    paragraph.layout(100_000);
    paragraph.layout(Math.ceil(paragraph.getMaxIntrinsicWidth()) + 1);
  }

  private textFor(n: DesignNode): Paragraph {
    const old = this.texts.get(n.id);
    if (old && old.fontsReady === this.fontsReady && (old.node === n || (
      old.node.text === n.text && old.node.textStyle === n.textStyle && old.node.fills === n.fills &&
      old.node.textResize === n.textResize && (n.textResize === 'auto-width' || old.node.width === n.width)
    ))) return old.paragraph;
    old?.paragraph.delete();
    const paragraph = this.buildParagraph(n);
    this.layout(paragraph, n);
    this.texts.set(n.id, { node: n, fontsReady: this.fontsReady, paragraph });
    return paragraph;
  }

  measureText = (n: DesignNode): { width: number; height: number } => {
    const p = this.textFor(n);
    return { width: Math.max(1, Math.ceil(p.getMaxIntrinsicWidth())), height: Math.max(1, Math.round(p.getHeight() * 100) / 100) };
  };

  private textTop(n: DesignNode, p: Paragraph): number {
    const free = n.height - p.getHeight();
    return { top: 0, middle: free / 2, bottom: free }[n.textStyle!.verticalAlign];
  }

  // ---------------------------------------------------------------- shapes

  private pathFor(n: DesignNode): Path {
    const key = `${n.type},${n.width},${n.height},${n.radius},${n.sides},${n.starRatio}`;
    const old = this.paths.get(n.id);
    if (old?.key === key && old.shape === n.vector) return old.path;
    old?.path.delete();
    const path = this.makePath(n);
    this.paths.set(n.id, { key, path, shape: n.vector });
    return path;
  }

  private makePath(n: DesignNode): Path {
    const { ck } = this;
    if (n.type === 'vector') return this.tracePaths(localPaths(n), !!n.vector!.evenOdd);
    const b = new ck.PathBuilder();
    const box = ck.LTRBRect(0, 0, n.width, n.height);
    if (n.type === 'ellipse') b.addOval(box);
    else if (n.type === 'polygon') {
      b.addPolygon(polygonPoints(n.width, n.height, n.sides ?? 3, n.starRatio).flatMap((p) => [p.x, p.y]), true);
    } else if (n.type === 'line') b.moveTo(0, 0).lineTo(n.width, 0);
    else if (n.radius.some((r) => r > 0)) {
      b.addRRect(new Float32Array([0, 0, n.width, n.height, ...n.radius.flatMap((r) => [r, r])]));
    } else b.addRect(box);
    return b.detachAndDelete();
  }

  private tracePaths(paths: VectorPath[], evenOdd: boolean): Path {
    const { ck } = this;
    const b = new ck.PathBuilder();
    for (const path of paths) {
      if (path.points.length < 2) continue;
      b.moveTo(path.points[0].x, path.points[0].y);
      segmentsOf(path).forEach(([, c1, c2, to], i) => {
        if (isStraight(path.points[i], path.points[(i + 1) % path.points.length])) b.lineTo(to.x, to.y);
        else b.cubicTo(c1.x, c1.y, c2.x, c2.y, to.x, to.y);
      });
      if (path.closed) b.close();
    }
    b.setFillType(evenOdd ? ck.FillType.EvenOdd : ck.FillType.Winding);
    return b.detachAndDelete();
  }

  /** Merges outlines with Skia's path arithmetic. `shapes` run back to front. */
  combine: CombineShapes = (shapes, op) => {
    const { ck } = this;
    const how = { union: ck.PathOp.Union, subtract: ck.PathOp.Difference, intersect: ck.PathOp.Intersect, exclude: ck.PathOp.XOR }[op];
    let out: Path | null = null;
    for (const s of shapes) {
      const next = this.tracePaths(s.paths, s.evenOdd);
      if (!out) { out = next; continue; }
      const merged: Path | null = ck.Path.MakeFromOp(out, next, how);
      out.delete();
      next.delete();
      if (!merged) return null;
      out = merged;
    }
    if (!out) return null;
    const result = { paths: fromPathText(out.toSVGString()), evenOdd: out.getFillType() === ck.FillType.EvenOdd };
    out.delete();
    return result;
  };

  private gradient(p: GradientPaint, w: number, h: number): Shader {
    const { ck } = this;
    const stops = [...p.stops].sort((a, b) => a.offset - b.offset);
    const colors = stops.map((s) => ck.Color4f(...rgba(s.color)));
    const offsets = stops.map((s) => s.offset);
    if (p.type === 'radial') {
      return ck.Shader.MakeRadialGradient([0.5, 0.5], 0.5, colors, offsets, ck.TileMode.Clamp, [w || 1, 0, 0, 0, h || 1, 0, 0, 0, 1]);
    }
    // Same geometry as CSS linear-gradient(), so exported code will match.
    const a = (p.angle * Math.PI) / 180;
    const half = (Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))) / 2;
    const dx = Math.sin(a) * half;
    const dy = -Math.cos(a) * half;
    return ck.Shader.MakeLinearGradient([w / 2 - dx, h / 2 - dy], [w / 2 + dx, h / 2 + dy], colors, offsets, ck.TileMode.Clamp);
  }

  private withPaint(p: Paint, n: DesignNode, use: (paint: SkPaint) => void): void {
    const { ck } = this;
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    let shader: Shader | null = null;
    if (p.type === 'solid') paint.setColor(ck.Color4f(...rgb(p.color), p.opacity));
    else if (p.type !== 'image') {
      shader = this.gradient(p, n.width, n.height);
      paint.setShader(shader);
      paint.setAlphaf(p.opacity);
    }
    use(paint);
    paint.delete();
    shader?.delete();
  }

  private drawImage(c: Canvas, p: ImagePaint, n: DesignNode): void {
    const { ck } = this;
    const image = this.imageFor(p.imageId);
    const paint = new ck.Paint();
    if (!image) {
      paint.setColor(ck.Color4f(0.5, 0.5, 0.5, 0.25 * p.opacity));
      c.drawRect(ck.LTRBRect(0, 0, n.width, n.height), paint);
    } else {
      paint.setAlphaf(p.opacity);
      const r = imageBox(p, image.width(), image.height(), n.width, n.height);
      c.drawImageRectOptions(
        image, ck.LTRBRect(0, 0, image.width(), image.height()), ck.XYWHRect(r.x, r.y, r.width, r.height),
        ck.FilterMode.Linear, ck.MipmapMode.Linear, paint,
      );
    }
    paint.delete();
  }

  private drawFills(c: Canvas, n: DesignNode, path: Path): void {
    const { ck } = this;
    for (const p of visiblePaints(n.fills)) {
      if (p.type === 'image') {
        c.save();
        c.clipPath(path, ck.ClipOp.Intersect, true);
        this.drawImage(c, p, n);
        c.restore();
      } else this.withPaint(p, n, (paint) => c.drawPath(path, paint));
    }
  }

  private drawStrokes(c: Canvas, n: DesignNode, path: Path): void {
    const { ck } = this;
    const strokes = visiblePaints(n.strokes).filter((p) => p.type !== 'image');
    if (!strokes.length || n.strokeWidth <= 0) return;
    // An open line has no inside, so its stroke can only sit on it.
    const open = n.type === 'line' || !!n.vector?.paths.some((p) => !p.closed);
    const center = n.strokeAlign === 'center' || open;
    c.save();
    if (!center) c.clipPath(path, n.strokeAlign === 'inside' ? ck.ClipOp.Intersect : ck.ClipOp.Difference, true);
    const dash = n.strokeDash > 0 ? ck.PathEffect.MakeDash([n.strokeDash, n.strokeDash]) : null;
    for (const p of strokes) {
      this.withPaint(p, n, (paint) => {
        paint.setStyle(ck.PaintStyle.Stroke);
        paint.setStrokeWidth(center ? n.strokeWidth : n.strokeWidth * 2);
        paint.setStrokeJoin(n.type === 'vector' ? ck.StrokeJoin.Round : ck.StrokeJoin.Miter);
        if (n.type === 'vector') paint.setStrokeCap(ck.StrokeCap.Round);
        if (dash) paint.setPathEffect(dash);
        c.drawPath(path, paint);
        if (n.type !== 'line') return;
        if (dash) paint.setPathEffect(null);
        const size = n.strokeWidth * 4;
        const head = (tip: number, dir: 1 | -1) => {
          const b = new ck.PathBuilder();
          b.moveTo(tip - dir * size, -size * 0.8).lineTo(tip, 0).lineTo(tip - dir * size, size * 0.8);
          const arrow = b.detachAndDelete();
          c.drawPath(arrow, paint);
          arrow.delete();
        };
        if (n.arrowStart) head(0, -1);
        if (n.arrowEnd) head(n.width, 1);
      });
    }
    dash?.delete();
    c.restore();
  }

  private drawText(c: Canvas, n: DesignNode): void {
    const { ck } = this;
    const paragraph = this.textFor(n);
    const top = this.textTop(n, paragraph);
    const fills = visiblePaints(n.fills);
    if (fills.length === 1 && fills[0].type === 'solid') c.drawParagraph(paragraph, 0, top);
    else {
      // Gradients, images and stacked fills: draw the letters, then keep the fill only where they are.
      for (const p of fills) {
        c.saveLayer();
        c.drawParagraph(paragraph, 0, top);
        const mask = new ck.Paint();
        mask.setBlendMode(ck.BlendMode.SrcIn);
        c.saveLayer(mask);
        if (p.type === 'image') this.drawImage(c, p, n);
        else {
          const reach = n.textStyle!.fontSize;
          this.withPaint(p, n, (paint) => c.drawRect(ck.LTRBRect(-reach, -reach, n.width + reach, n.height + reach), paint));
        }
        c.restore();
        c.restore();
        mask.delete();
      }
    }
    for (const p of visiblePaints(n.strokes)) {
      if (p.type === 'image' || n.strokeWidth <= 0) continue;
      this.withPaint(p, n, (paint) => {
        paint.setStyle(ck.PaintStyle.Stroke);
        paint.setStrokeWidth(n.strokeWidth);
        paint.setStrokeJoin(ck.StrokeJoin.Round);
        const outline = this.buildParagraph(n, paint);
        this.layout(outline, n);
        c.drawParagraph(outline, 0, top);
        outline.delete();
      });
    }
  }

  // ---------------------------------------------------------------- effects

  private drawBoxShadow(c: Canvas, n: DesignNode, path: Path, e: Extract<Effect, { color: string }>): void {
    const { ck } = this;
    const inner = e.type === 'inner-shadow';
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    paint.setColor(ck.Color4f(...rgb(e.color), e.opacity));
    const blur = e.blur > 0 ? ck.MaskFilter.MakeBlur(ck.BlurStyle.Normal, e.blur / 2, true) : null;
    if (blur) paint.setMaskFilter(blur);
    c.save();
    // Like CSS box-shadow: the shadow never shows through a see-through fill.
    c.clipPath(path, inner ? ck.ClipOp.Intersect : ck.ClipOp.Difference, true);
    c.translate(e.x, e.y);
    if (inner) {
      const reach = e.blur * 2 + Math.max(Math.abs(e.x), Math.abs(e.y)) + 10;
      const b = new ck.PathBuilder();
      b.addRect(ck.LTRBRect(-reach, -reach, n.width + reach, n.height + reach));
      b.addPath(path);
      b.setFillType(ck.FillType.EvenOdd);
      const ring = b.detachAndDelete();
      c.drawPath(ring, paint);
      ring.delete();
    } else c.drawPath(path, paint);
    c.restore();
    blur?.delete();
    paint.delete();
  }

  // ---------------------------------------------------------------- tree

  private drawNode(c: Canvas, doc: DesignDocument, n: DesignNode, parent: Matrix, view: Rect | null, skip: string | null): void {
    if (!n.visible || n.opacity <= 0 || n.id === skip) return;
    const { ck } = this;
    const local = localMatrix(n);
    const world = multiply(parent, local);
    const kids = hasChildren(n) ? childrenOf(doc.nodes, n.id) : [];
    const selfContained = n.type !== 'group' && (!kids.length || n.clip);
    if (view && selfContained) {
      const o = overflowOf(n) + (n.type === 'text' ? n.textStyle!.fontSize * 0.5 : 0);
      if (!intersects(transformRect(world, { x: -o, y: -o, width: n.width + o * 2, height: n.height + o * 2 }), view)) return;
    }
    const shape = n.type !== 'text' && n.type !== 'group';
    const path = shape ? this.pathFor(n) : null;
    const effects = n.effects.filter((e) => e.visible);
    const boxShadow = !!path && n.type !== 'line' && visiblePaints(n.fills).length > 0;
    const blur = effects.reduce((sum, e) => (e.type === 'layer-blur' ? sum + e.blur : sum), 0);
    const castShadows = boxShadow ? [] : effects.filter((e) => e.type === 'drop-shadow');

    c.save();
    c.concat(toMat3(local));
    let layers = 0;
    if (n.opacity < 1 || n.blendMode !== 'normal' || blur > 0) {
      const paint = new ck.Paint();
      paint.setAlphaf(n.opacity);
      paint.setBlendMode(blendOf(ck, n.blendMode));
      const filter = blur > 0 ? ck.ImageFilter.MakeBlur(blur / 2, blur / 2, ck.TileMode.Decal, null) : null;
      if (filter) paint.setImageFilter(filter);
      c.saveLayer(paint);
      filter?.delete();
      paint.delete();
      layers++;
    }
    for (const e of castShadows) {
      if (e.type !== 'drop-shadow') continue;
      const paint = new ck.Paint();
      const filter = ck.ImageFilter.MakeDropShadow(e.x, e.y, e.blur / 2, e.blur / 2, ck.Color4f(...rgb(e.color), e.opacity), null);
      paint.setImageFilter(filter);
      c.saveLayer(paint);
      filter.delete();
      paint.delete();
      layers++;
    }

    if (path) {
      if (boxShadow) for (const e of effects) if (e.type === 'drop-shadow') this.drawBoxShadow(c, n, path, e);
      this.drawFills(c, n, path);
      if (n.type !== 'line') for (const e of effects) if (e.type === 'inner-shadow') this.drawBoxShadow(c, n, path, e);
    } else if (n.type === 'text') this.drawText(c, n);

    if (kids.length) {
      c.save();
      if (n.clip && path) c.clipPath(path, ck.ClipOp.Intersect, true);
      this.drawList(c, doc, kids, world, view, skip);
      c.restore();
    }
    if (path) this.drawStrokes(c, n, path);
    for (; layers > 0; layers--) c.restore();
    c.restore();
  }

  /** Draws layers back to front. A mask hides whatever comes after it, up to the next mask. */
  private drawList(c: Canvas, doc: DesignDocument, list: DesignNode[], parent: Matrix, view: Rect | null, skip: string | null): void {
    if (!list.some((n) => n.mask && n.visible)) {
      for (const n of list) this.drawNode(c, doc, n, parent, view, skip);
      return;
    }
    const { ck } = this;
    const keep = new ck.Paint();
    keep.setBlendMode(ck.BlendMode.DstIn);
    let mask: DesignNode | null = null;
    const close = () => {
      if (!mask) return;
      c.saveLayer(keep);
      this.drawNode(c, doc, mask, parent, null, null);
      c.restore();
      c.restore();
      mask = null;
    };
    for (const n of list) {
      if (n.mask && n.visible) {
        close();
        mask = n;
        c.saveLayer();
      } else this.drawNode(c, doc, n, parent, view, skip);
    }
    close();
    keep.delete();
  }

  drawPage(c: Canvas, doc: DesignDocument, pageId: string, camera: Camera, width: number, height: number, dpr: number, skip: string | null): void {
    const page = doc.pages[pageId];
    c.clear(this.ck.Color4f(...rgb(page?.background ?? '#E7E5E1'), 1));
    c.save();
    const s = camera.zoom * dpr;
    c.scale(s, s);
    c.translate(-camera.x, -camera.y);
    const view = { x: camera.x, y: camera.y, width: width / camera.zoom, height: height / camera.zoom };
    this.drawList(c, doc, childrenOf(doc.nodes, pageId), [1, 0, 0, 1, 0, 0], view, skip);
    c.restore();
  }

  /** Frees cached text and shapes of layers that are gone. */
  sweep(doc: DesignDocument): void {
    for (const [id, t] of this.texts) if (!doc.nodes[id]) { t.paragraph.delete(); this.texts.delete(id); }
    for (const [id, p] of this.paths) if (!doc.nodes[id]) { p.path.delete(); this.paths.delete(id); }
  }

  // ---------------------------------------------------------------- export

  /** The part of the page an export of this layer covers: a frame is exactly its box, the rest includes shadows. */
  exportBounds(doc: DesignDocument, id: string): Rect {
    const n = doc.nodes[id];
    const b = worldBounds(doc.nodes, id);
    const reach = (m: DesignNode): number =>
      Math.max(overflowOf(m), ...(m.type === 'group' ? childrenOf(doc.nodes, m.id).map(reach) : [0]));
    const o = n.type === 'frame' ? 0 : Math.ceil(reach(n));
    return { x: b.x - o, y: b.y - o, width: b.width + o * 2, height: b.height + o * 2 };
  }

  /** Where each line of a text layer sits, for formats that can't wrap text themselves. */
  private linesOf = (n: DesignNode): TextLine[] => {
    const paragraph = this.textFor(n);
    const top = this.textTop(n, paragraph);
    const text = n.text ?? '';
    return paragraph.getLineMetrics().map((l) => ({
      text: text.slice(l.startIndex, l.endExcludingWhitespaces), x: l.left, baseline: top + l.baseline,
    })).filter((l) => l.text);
  };

  async exportCode(doc: DesignDocument, id: string, kind: 'page' | 'brief'): Promise<string> {
    const code = toCode(doc, id, await this.svgHelp(doc));
    return kind === 'page' ? toPage(doc, id, code) : toBrief(doc, id, code);
  }

  async exportSvg(doc: DesignDocument, id: string): Promise<Blob> {
    return new Blob([toSvg(doc, id, this.exportBounds(doc, id), await this.svgHelp(doc))], { type: 'image/svg+xml' });
  }

  private async svgHelp(doc: DesignDocument): Promise<SvgHelp> {
    await this.ready(doc);
    const pictures = new Map<string, string>();
    for (const image of Object.values(doc.images)) {
      if (!Object.values(doc.nodes).some((n) => n.fills.some((p) => p.type === 'image' && p.imageId === image.id))) continue;
      const blob = await this.loadImage(image.id).catch(() => null);
      if (blob) pictures.set(image.id, await toDataUrl(blob));
    }
    return {
      lines: this.linesOf, imageBox,
      image: (imageId) => (pictures.has(imageId) ? { href: pictures.get(imageId)!, width: doc.images[imageId].width, height: doc.images[imageId].height } : null),
    };
  }

  /** One page per layer, as a picture at twice its size. A design pixel is 1/96 inch, as on the web. */
  async exportPdf(doc: DesignDocument, ids: string[]): Promise<Blob> {
    const pages: PdfPage[] = [];
    for (const id of ids) {
      const b = this.exportBounds(doc, id);
      const scale = Math.min(3, MAX_EXPORT_SIDE / Math.max(b.width, b.height));
      const jpeg = await this.exportNode(doc, id, scale, 'jpg');
      pages.push({
        jpeg: new Uint8Array(await jpeg.arrayBuffer()), width: b.width * 0.75, height: b.height * 0.75,
        pixelWidth: Math.max(1, Math.round(b.width * scale)), pixelHeight: Math.max(1, Math.round(b.height * scale)),
      });
    }
    return new Blob([writePdf(pages)], { type: 'application/pdf' });
  }

  async exportNode(doc: DesignDocument, id: string, scale: number, format: PictureFormat): Promise<Blob> {
    await this.ready(doc);
    const { ck } = this;
    const b = this.exportBounds(doc, id);
    const width = Math.max(1, Math.round(b.width * scale));
    const height = Math.max(1, Math.round(b.height * scale));
    if (Math.max(width, height) > MAX_EXPORT_SIDE) throw new Error('export-too-large');
    const surface = ck.MakeSurface(width, height);
    if (!surface) throw new Error('export-failed');
    try {
      const c = surface.getCanvas();
      c.clear(format === 'jpg' ? ck.WHITE : ck.TRANSPARENT);
      c.scale(width / b.width, height / b.height);
      c.translate(-b.x, -b.y);
      const n = doc.nodes[id];
      const parent = worldMatrix(doc.nodes, n.parentId);
      c.concat(toMat3(parent));
      this.drawNode(c, doc, { ...n, visible: true }, parent, null, null);
      surface.flush();
      const image = surface.makeImageSnapshot();
      const bytes = image.encodeToBytes(ck.ImageFormat.PNG, 100);
      image.delete();
      if (!bytes) throw new Error('export-failed');
      const png = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' });
      return format === 'png' ? png : await reencode(png, format);
    } finally {
      surface.delete();
    }
  }
}

const toDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Skia is built with PNG only, so the browser writes the other formats. */
async function reencode(png: Blob, format: 'jpg' | 'webp'): Promise<Blob> {
  const bitmap = await createImageBitmap(png);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const type = format === 'jpg' ? 'image/jpeg' : 'image/webp';
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
  if (!blob || blob.type !== type) throw new Error('export-failed');
  return blob;
}

/** Where an image lands inside a w x h box. */
export function imageBox(p: ImagePaint, iw: number, ih: number, w: number, h: number): Rect {
  if (p.fit === 'stretch') return { x: 0, y: 0, width: w, height: h };
  const ratio = p.fit === 'fit' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih) * p.zoom;
  const width = iw * ratio;
  const height = ih * ratio;
  const pan = p.fit === 'fill';
  return {
    x: ((w - width) / 2) * (1 + (pan ? p.panX : 0)), y: ((h - height) / 2) * (1 + (pan ? p.panY : 0)), width, height,
  };
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
const rgba = (hex: string): [number, number, number, number] =>
  [...rgb(hex), hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1];

function blendOf(ck: CanvasKit, mode: BlendMode) {
  const b = ck.BlendMode;
  return {
    normal: b.SrcOver, multiply: b.Multiply, screen: b.Screen, overlay: b.Overlay, darken: b.Darken, lighten: b.Lighten,
    'color-dodge': b.ColorDodge, 'color-burn': b.ColorBurn, 'hard-light': b.HardLight, 'soft-light': b.SoftLight,
    difference: b.Difference, exclusion: b.Exclusion,
  }[mode] ?? b.SrcOver;
}

/** One on-screen canvas. Uses the GPU, and falls back to the processor where there is none. */
export class Screen {
  readonly canvas: HTMLCanvasElement;
  private engine: Engine;
  private gl = 0;
  private context: GrDirectContext | null = null;
  private surface: Surface | null = null;
  private software = false;
  private lost = false;

  constructor(engine: Engine, canvas: HTMLCanvasElement, onRestore: () => void) {
    this.engine = engine;
    this.canvas = canvas;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.release();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.connect();
      onRestore();
    });
    this.connect();
  }

  private connect(): void {
    const { ck } = this.engine;
    this.gl = ck.GetWebGLContext(this.canvas, { antialias: 0, preserveDrawingBuffer: 0 });
    this.context = this.gl ? ck.MakeWebGLContext(this.gl) : null;
    this.context?.setResourceCacheLimitBytes(256 * 1024 * 1024);
    this.software = !this.context;
  }

  private release(): void {
    this.surface?.delete();
    this.surface = null;
    this.context?.delete();
    this.context = null;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.surface && this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.surface?.delete();
    this.surface = null;
  }

  draw(paint: (c: Canvas) => void): void {
    if (this.lost) return;
    const { ck } = this.engine;
    if (!this.surface) {
      const { width, height } = this.canvas;
      if (this.context) this.surface = ck.MakeOnScreenGLSurface(this.context, width, height, ck.ColorSpace.SRGB);
      else if (this.software) this.surface = ck.MakeSWCanvasSurface(this.canvas);
    }
    if (!this.surface) return;
    paint(this.surface.getCanvas());
    this.surface.flush();
  }

  dispose(): void {
    this.release();
    if (this.gl) this.engine.ck.deleteContext(this.gl);
  }
}
