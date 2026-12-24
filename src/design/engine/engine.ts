import CanvasKitInit from 'canvaskit-wasm';
import type {
  Canvas, CanvasKit, GrDirectContext, Image as SkImage, Paint as SkPaint, Paragraph, Path, Shader, Surface, TypefaceFontProvider,
} from 'canvaskit-wasm';
import wasmUrl from 'canvaskit-wasm/bin/canvaskit.wasm?url';
import { childrenOf, hasChildren, worldBounds, worldMatrix } from '../model/document';
import { intersects, localMatrix, multiply, polygonPoints, transformRect, type Matrix } from '../model/geometry';
import type { BlendMode, DesignDocument, DesignNode, Effect, GradientPaint, ImagePaint, NoisePaint, Paint, PatternPaint, ProgressiveBlur, Rect, TextRunLook, TextStyle, VectorPath, VectorShape, ToneChannel } from '../model/types';
import { imageBox, imageOf } from '../model/crop';
import { piecesOf, styleWith } from '../model/richText';
import { applyTextCase } from '../model/contrast';
import { fromPathText, isStraight, linesOf, localPaths, outlineOf, segmentsOf, transformPaths } from '../model/vector';
import { areasOf } from '../model/network';
import { printProfile } from './print';
import { hasParagraphs, markNode, paraNode, parasOf, plainStyle } from '../model/paragraphs';
import { buildPathPolyline, isOnPath, layoutCharsOnPath, resolveTextPathInLocalSpace, splitGraphemes } from '../model/textPath';
import { fontVariationsList, openTypeFeatureList, SMALL_CAP_SCALE, smallCapsRuns } from '../model/typography';
import { isAdvanced } from '../model/adjust';
import { pixelsToCmyk, PROOF_STEPS, proofTable, type PrintProfile } from '../model/icc';
import { toneTable } from '../model/tone';
import { isVertical, layoutVertical } from '../model/verticalText';
import { ptPerPx } from '../model/units';
import { evenBlur, isShade, progressiveBlur, progressiveLine, shadeOf, textureOf, type BlurEffect, type Shade, type TextureEffect } from '../model/effects';
import { expandRepeats, repeatNodes, repeats } from '../model/repeat';
import { hasWidths, widthOutline } from '../model/widths';
import { isWaiting } from '../model/photos';
import { bendsAsPath, overflowOf, pageIsPicture, pictureJobs, visualBox, type ExportTarget, type PictureJob } from '../model/fallback';
import { isPlainList, runsOf } from '../model/runs';
import { isPerspective, perspectiveMatrix, warpedBox, warpMesh, warpPaths } from '../model/warp';
import { isInSrgbGamut, oklchToDisplayP3, supportsDisplayP3 } from '../model/colorSpace';
import type { CombineShapes, OutlineStroke } from '../model/commands';
import { writePdf, writeVectorPdf, type PdfPage, type PdfPrintOptions, type PdfPicture, type VectorPdfFont, type VectorPdfImage } from '../model/pdf';
import { toBrief, toCode, toPage } from '../model/codeExport';
import { toSvg, type SvgHelp, type TextLine } from '../model/svgExport';
import { Lenses, type Soft } from './lenses';
import { FALLBACK_FONT, fetchFontFaces, fetchScriptFallback, fontAlias, hasItalic, isBundledFont } from './fonts';
import { detectScripts, extractScriptChars, isRtlText, SCRIPT_FALLBACK_FONTS, type ScriptKind } from '../model/fontCatalog';

export interface Camera { x: number; y: number; zoom: number }
export type ExportFormat = 'png' | 'jpg' | 'webp' | 'svg' | 'pdf';
type PictureFormat = 'png' | 'jpg' | 'webp';
/** What a browser can still make a picture of. A landing page of 1440 x 6240 fits at 2x. */
export const MAX_EXPORT_SIDE = 16_384;
const MAX_EXPORT_PIXELS = 80_000_000;
/** Pages of a PDF that are pictures get no bigger than this. */
const MAX_PDF_SIDE = 8192;

let loading: Promise<CanvasKit> | null = null;
function loadCanvasKit(): Promise<CanvasKit> {
  loading ??= CanvasKitInit({ locateFile: () => wasmUrl }).catch((e: unknown) => {
    loading = null; // Let "try again" really try again.
    throw e;
  });
  return loading;
}

const aliasOf = (s: TextStyle): string => fontAlias(s.fontFamily, s.italic && hasItalic(s.fontFamily), s.fontWeight);
const visiblePaints = (paints: Paint[]): Paint[] => paints.filter((p) => p.visible && p.opacity > 0);
const toMat3 = (m: Matrix): number[] => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];

export { overflowOf } from '../model/fallback';

/** A layer that is drawn flat first and then bent. Kept until something in it changes. */
interface BentPicture { signature: unknown[]; image: SkImage; box: Rect; scale: number }
interface TextBlock { p: Paragraph; node: DesignNode; x: number; y: number; /** Where it begins in the layer's text. */ start: number; mark?: true }
interface TextLayout { blocks: TextBlock[]; width: number; height: number }
interface CachedText { node: DesignNode; fontsReady: number; layout: TextLayout }
const freeText = (l: TextLayout): void => l.blocks.forEach((b) => b.p.delete())
interface CachedPath { key: string; path: Path; shape?: VectorShape }

/** `job` goes up with every change, so work on an older one stops. */
interface Baked { wanted: unknown[]; image: SkImage | null; job: number; busy: boolean; looked?: { image: SkImage; area: Rect } | null }
const BAKE_QUICK = 40_000;
const BAKE_FINE = 1_000_000;
const filedKey = (p: ImagePaint, n: DesignNode): string => JSON.stringify([p.imageId, p.fit, p.zoom, p.panX, p.panY, p.flipX, p.flipY, p.adjust, n.width, n.height]);
/** Lets the page answer. A timer would be held back to a few times a second in a tab that isn't in front. */
const rest = (): Promise<void> => new Promise((done) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); done(); }; port2.postMessage(0); });

/** Draws design documents with Skia. Holds no document state, only caches keyed by layer. */
export class Engine {
  readonly ck: CanvasKit;
  private provider: TypefaceFontProvider;
  private fonts = new Map<string, 'loading' | 'ready' | 'failed'>();
  private fontAliases = new Map<string, string[]>();
  private fontPromises = new Map<string, Promise<void>>();
  private scriptStates = new Map<ScriptKind, 'loading' | 'ready' | 'failed'>();
  private scriptLoadedChars = new Map<ScriptKind, Set<string>>();
  private scriptAliases = new Map<ScriptKind, string[]>();
  private scriptPromises = new Set<Promise<void>>();
  /** Files of the fonts that step in for other alphabets, to read letter shapes from. */
  private scriptFiles: ArrayBuffer[] = [];
  private fontsReady = 0;
  /** Which fonts bring their own small caps. */
  private smallCaps = new Map<string, boolean>();
  private texts = new Map<string, CachedText>();
  private short = new WeakMap<DesignNode, { fontsReady: number; node: DesignNode }>();
  private paths = new Map<string, CachedPath>();
  private images = new Map<string, SkImage | 'loading' | 'failed'>();
  private noiseCache = new Map<string, SkImage>();
  private patternDepth = 0;
  private bent = new Map<string, BentPicture>();
  /** While making a picture of one layer: leave out what's in it. */
  private bare: string | null = null;
  private imagesReady = 0;
  private diamondEffect: ReturnType<CanvasKit['RuntimeEffect']['Make']> | undefined;
  private photoEffect: ReturnType<CanvasKit['RuntimeEffect']['Make']> | undefined;
  private dotsEffect: ReturnType<CanvasKit['RuntimeEffect']['Make']> | undefined;
  /** Photos blurred like by a camera, made in the background. */
  private lenses: Lenses;
  /** Photos with their filters, for screens that have no graphics card to do them. */
  private baked = new Map<string, Baked>();
  /** Set by a screen that has to draw everything with the processor. */
  slow = false;
  private cropping = false;
  /** Shows where a picture still has to go. Always on while editing, never in exports. */
  hints = false;
  private loadImage: (id: string) => Promise<Blob | null>;
  /** Called when a font or image arrives and the design should be measured and drawn again. */
  onAssets: (kind: 'font' | 'image') => void = () => {};

  private constructor(ck: CanvasKit, loadImage: (id: string) => Promise<Blob | null>) {
    this.ck = ck;
    this.loadImage = loadImage;
    this.provider = ck.TypefaceFontProvider.Make();
    this.lenses = new Lenses(ck, () => this.onAssets('image'));
  }

  static async create(loadImage: (id: string) => Promise<Blob | null>): Promise<Engine> {
    const engine = new Engine(await loadCanvasKit(), loadImage);
    await engine.ensureFont(FALLBACK_FONT, false);
    return engine;
  }

  dispose(): void {
    this.onAssets = () => {};
    for (const t of this.texts.values()) freeText(t.layout);
    for (const p of this.paths.values()) p.path.delete();
    for (const i of this.images.values()) if (typeof i !== 'string') i.delete();
    for (const i of this.noiseCache.values()) i.delete();
    for (const b of this.bent.values()) b.image.delete();
    this.bent.clear();
    this.lenses.dispose();
    for (const b of this.baked.values()) { b.job++; b.image?.delete(); }
    this.baked.clear();
    for (const b of this.filed.values()) b.image.delete();
    this.filed.clear();
    this.texts.clear();
    this.paths.clear();
    this.images.clear();
    this.noiseCache.clear();
    this.diamondEffect?.delete();
    this.diamondEffect = undefined;
    this.photoEffect?.delete();
    this.photoEffect = undefined;
    this.dotsEffect?.delete();
    this.dotsEffect = undefined;
    this.provider.delete();
  }

  // ---------------------------------------------------------------- assets

  private registerBrowserFace(cssFamily: string, bytes: ArrayBuffer, weight: string, style: string, unicodeRange?: string): void {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
    try {
      const face = new FontFace(cssFamily, bytes, {
        weight,
        style,
        ...(unicodeRange ? { unicodeRange } : {}),
      });
      document.fonts.add(face);
      void face.load().catch(() => {});
    } catch {
      // Ignore unsupported font descriptors in the browser CSS font table; Skia still renders it.
    }
  }

  async ensureFont(family: string, italic: boolean, weight = 400): Promise<void> {
    const alias = fontAlias(family, italic, weight);
    if (this.fonts.has(alias)) return this.fontPromises.get(alias) ?? Promise.resolve();
    this.fonts.set(alias, 'loading');
    const task = (async () => {
      try {
        const faces = await fetchFontFaces(family, italic, weight);
        const registered: string[] = [];
        const bundled = isBundledFont(family);
        faces.forEach((face, i) => {
          const regName = i === 0 ? alias : `${alias} #${i}`;
          try {
            this.provider.registerFont(face.bytes, regName);
            registered.push(regName);
          } catch {
            // Skip malformed or unreadable font bytes; other faces or fallback font still render.
          }
          const cssWeight = bundled || face.weight.includes(' ') ? face.weight : '100 900';
          this.registerBrowserFace(alias, face.bytes, cssWeight, face.style, face.unicodeRange);
        });
        if (registered.length) this.fontAliases.set(alias, registered);
        this.fonts.set(alias, registered.length ? 'ready' : 'failed');
      } catch {
        this.fonts.set(alias, 'failed');
      } finally {
        this.fontPromises.delete(alias);
      }
      this.fontsReady++;
      this.onAssets('font');
    })();
    this.fontPromises.set(alias, task);
    return task;
  }

  private trackScriptTask(run: () => Promise<void>): void {
    const p = run().finally(() => {
      this.scriptPromises.delete(p);
      // Only now is it certain which signs have no font at all.
      if (!this.scriptPromises.size) this.onAssets('font');
    });
    this.scriptPromises.add(p);
  }

  private ensureScriptsForText(text: string): ScriptKind[] {
    const scripts = detectScripts(text);
    for (const script of scripts) {
      const spec = SCRIPT_FALLBACK_FONTS[script];
      if (!spec.subsetText) {
        if (this.scriptStates.has(script)) continue;
        this.scriptStates.set(script, 'loading');
        this.trackScriptTask(async () => {
          try {
            const faces = await fetchScriptFallback(script);
            const list = this.scriptAliases.get(script) ?? [];
            for (const face of faces) {
              const regName = `Design Fallback ${script} #${list.length}`;
              try {
                this.provider.registerFont(face.bytes, regName);
                list.push(regName);
                if (script !== 'emoji') this.scriptFiles.push(face.bytes);
              } catch {
                // Ignore corrupt face
              }
              this.registerBrowserFace(`Design Fallback ${script}`, face.bytes, face.weight, face.style, face.unicodeRange);
            }
            if (list.length) this.scriptAliases.set(script, list);
            this.scriptStates.set(script, list.length ? 'ready' : 'failed');
          } catch {
            this.scriptStates.set(script, 'failed');
          }
          this.fontsReady++;
          this.onAssets('font');
        });
      } else {
        const needed = extractScriptChars(text, script);
        if (!needed) continue;
        let seen = this.scriptLoadedChars.get(script);
        if (!seen) {
          seen = new Set<string>();
          this.scriptLoadedChars.set(script, seen);
        }
        let missing = '';
        for (const ch of needed) {
          if (!seen.has(ch)) {
            seen.add(ch);
            missing += ch;
          }
        }
        if (!missing) continue;
        this.trackScriptTask(async () => {
          try {
            const faces = await fetchScriptFallback(script, missing);
            const list = this.scriptAliases.get(script) ?? [];
            for (const face of faces) {
              const regName = `Design Fallback ${script} #${list.length}`;
              try {
                this.provider.registerFont(face.bytes, regName);
                list.push(regName);
                if (script !== 'emoji') this.scriptFiles.push(face.bytes);
              } catch {
                // Ignore corrupt face
              }
              this.registerBrowserFace(`Design Fallback ${script}`, face.bytes, '100 900', face.style, face.unicodeRange);
            }
            if (list.length) this.scriptAliases.set(script, list);
          } catch {
            // Non-fatal: fallback gracefully without blocking rendering
          }
          this.fontsReady++;
          this.onAssets('font');
        });
      }
    }
    return scripts;
  }

  /** Waits until every font, script fallback, and image in a design is loaded (bounded timeout so offline never hangs). */
  async ready(doc: DesignDocument): Promise<void> {
    const startPending = () => {
      for (const n of Object.values(doc.nodes)) {
        if (n.textStyle) {
          const text = applyTextCase(n.text ?? '', n.textStyle.textCase);
          this.ensureScriptsForText(text);
          for (const p of piecesOf(n)) {
            const style = styleWith(n.textStyle, p.look);
            this.familyFor(style, text.slice(p.start, p.end));
          }
        }
        for (const p of n.fills) {
          if (p.type === 'image') this.imageFor(p.imageId);
          else if (p.type === 'pattern' && p.imageId) this.imageFor(p.imageId);
        }
      }
    };
    const hasPendingImages = () => Object.values(doc.nodes).some((n) =>
      n.fills.some((p) =>
        (p.type === 'image' && this.images.get(p.imageId) === 'loading') ||
        (p.type === 'pattern' && p.imageId && this.images.get(p.imageId) === 'loading'),
      ),
    );

    startPending();
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const waits: Promise<unknown>[] = [...this.fontPromises.values(), ...this.scriptPromises];
      if (waits.length) {
        const remaining = Math.max(50, deadline - Date.now());
        await Promise.race([
          Promise.allSettled(waits),
          new Promise((r) => setTimeout(r, remaining)),
        ]);
      } else if (hasPendingImages()) {
        await new Promise((r) => setTimeout(r, 50));
      } else {
        break;
      }
    }
  }

  private familyFor(style: TextStyle, text = ''): string[] {
    const italic = style.italic && hasItalic(style.fontFamily);
    const alias = fontAlias(style.fontFamily, italic, style.fontWeight);
    const state = this.fonts.get(alias);
    if (!state) void this.ensureFont(style.fontFamily, italic, style.fontWeight);
    const scripts = text ? this.ensureScriptsForText(text) : [];
    const primary = state === 'ready' ? (this.fontAliases.get(alias) ?? []) : [];
    const emoji = scripts.includes('emoji') ? (this.scriptAliases.get('emoji') ?? []) : [];
    const fallback = this.fontAliases.get(fontAlias(FALLBACK_FONT, false)) ?? [];
    const otherScripts: string[] = [];
    for (const sc of scripts) {
      if (sc === 'emoji') continue;
      const list = this.scriptAliases.get(sc);
      if (list?.length) otherScripts.push(...list);
    }
    return [...primary, ...emoji, ...fallback, ...otherScripts];
  }

  /** Whether the font has real small caps. Not known at first: then they are made, and drawn again if it does. */
  private hasSmallCaps(style: TextStyle): boolean {
    const italic = style.italic && hasItalic(style.fontFamily);
    const key = fontAlias(style.fontFamily, italic, style.fontWeight);
    const known = this.smallCaps.get(key);
    if (known !== undefined) return known;
    this.smallCaps.set(key, false);
    this.trackScriptTask(async () => {
      try {
        const { inspectFontTypography } = await import('./glyphs');
        const { features } = await inspectFontTypography(style.fontFamily, italic, style.fontWeight);
        if (!features.includes('smcp')) return;
        this.smallCaps.set(key, true);
        this.fontsReady++;
        this.onAssets('font');
      } catch {
        // Made small caps stay.
      }
    });
    return false;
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
      this.imagesReady++;
      this.onAssets('image');
    })();
    return null;
  }

  private histograms = new Map<string, Record<ToneChannel, number[]>>();
  /** Counted on a small copy, which looks the same. Null while the picture isn't there. */
  histogram = (id: string): Record<ToneChannel, number[]> | null => {
    const known = this.histograms.get(id);
    if (known) return known;
    const image = this.images.get(id);
    const { ck } = this;
    if (!image || typeof image === 'string') return null;
    const k = Math.min(1, 256 / Math.max(image.width(), image.height()));
    const [w, h] = [Math.max(1, Math.round(image.width() * k)), Math.max(1, Math.round(image.height() * k))];
    const surface = ck.MakeSurface(w, h);
    if (!surface) return null;
    const paint = new ck.Paint();
    const c = surface.getCanvas();
    c.clear(ck.TRANSPARENT);
    c.drawImageRectOptions(image, ck.LTRBRect(0, 0, image.width(), image.height()), ck.XYWHRect(0, 0, w, h), ck.FilterMode.Linear, ck.MipmapMode.Linear, paint);
    const px = c.readPixels(0, 0, { width: w, height: h, alphaType: ck.AlphaType.Unpremul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB });
    paint.delete();
    surface.delete();
    if (!px) return null;
    const out: Record<ToneChannel, number[]> = { rgb: Array(256).fill(0) as number[], r: Array(256).fill(0) as number[], g: Array(256).fill(0) as number[], b: Array(256).fill(0) as number[] };
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 8) continue;
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      out.r[r]++; out.g[g]++; out.b[b]++;
      out.rgb[Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722)]++;
    }
    this.histograms.set(id, out);
    return out;
  };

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
    const base = n.textStyle!;
    const fill = visiblePaints(n.fills);
    const solid = fill.length === 1 && fill[0].type === 'solid' ? fill[0] : null;
    const text = applyTextCase(n.text ?? '', n.textStyle?.textCase);
    const styleOf = (look: TextRunLook, made?: 'big' | 'small') => {
      const s = styleWith(base, look);
      const color = solid ? ck.Color4f(...rgb(look.color ?? solid.color), solid.opacity) : ck.BLACK;
      const features = openTypeFeatureList(s.openType).filter((f) => !made || f.name !== 'smcp');
      return {
        color,
        fontFamilies: this.familyFor(s, text),
        fontSize: Math.max(1, s.fontSize * (made === 'small' ? SMALL_CAP_SCALE : 1)),
        heightMultiplier: s.lineHeight,
        halfLeading: true,
        letterSpacing: s.letterSpacing,
        fontVariations: fontVariationsList(s),
        ...(features.length ? { fontFeatures: features } : {}),
        decoration: s.decoration === 'underline' ? ck.UnderlineDecoration : s.decoration === 'line-through' ? ck.LineThroughDecoration : ck.NoDecoration,
        decorationColor: color,
        decorationThickness: 1,
      };
    };
    const builder = ck.ParagraphBuilder.MakeFromFontProvider(new ck.ParagraphStyle({
      textStyle: styleOf({}),
      textAlign: { left: ck.TextAlign.Left, center: ck.TextAlign.Center, right: ck.TextAlign.Right }[base.align],
      textDirection: isRtlText(text) ? ck.TextDirection.RTL : ck.TextDirection.LTR,
    }), this.provider);
    const none = new ck.Paint();
    none.setAlphaf(0);
    for (const p of piecesOf(n)) {
      const push = (made?: 'big' | 'small') => {
        if (paint) builder.pushPaintStyle(new ck.TextStyle(styleOf(p.look, made)), paint, none);
        else builder.pushStyle(new ck.TextStyle(styleOf(p.look, made)));
      };
      // A trailing empty line only gets its height when something is on it.
      const words = text.slice(p.start, p.end);
      const tail = p.end === text.length && (!text || text.endsWith('\n')) ? '\u200b' : '';
      if (words && styleWith(base, p.look).openType?.smallCaps && !this.hasSmallCaps(styleWith(base, p.look))) {
        smallCapsRuns(words).forEach((run, i, all) => {
          push(run.small ? 'small' : 'big');
          builder.addText(run.text + (i === all.length - 1 ? tail : ''));
          builder.pop();
        });
        continue;
      }
      push();
      builder.addText(words + tail);
      builder.pop();
    }
    none.delete();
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

  /** How a text layer is laid out: one block for all of it, or one for each paragraph. */
  private textFor(n: DesignNode): TextLayout {
    const old = this.texts.get(n.id);
    if (old && old.fontsReady === this.fontsReady && (old.node === n || (
      old.node.text === n.text && old.node.runs === n.runs && old.node.textStyle === n.textStyle && old.node.fills === n.fills &&
      old.node.textResize === n.textResize && (n.textResize === 'auto-width' || (old.node.width === n.width && (!n.textStyle?.vertical || old.node.height === n.height)))
    ))) return old.layout;
    if (old) freeText(old.layout);
    const layout = this.layOut(n);
    this.texts.set(n.id, { node: n, fontsReady: this.fontsReady, layout });
    return layout;
  }

  private layOut(full: DesignNode, paint?: SkPaint): TextLayout {
    if (isVertical(full)) return this.layOutVertical(full, paint);
    const n = full.textStyle!.maxLines ? this.shortened(full) : full;
    if (!hasParagraphs(n)) {
      const p = this.buildParagraph(n, paint);
      this.layout(p, n);
      return { blocks: [{ p, node: n, x: 0, y: 0, start: 0 }], width: p.getMaxIntrinsicWidth(), height: p.getHeight() };
    }
    const auto = n.textResize === 'auto-width';
    const rtl = isRtlText(n.text ?? '');
    const paras = parasOf(n).map((para) => {
      const node = paraNode(n, para);
      const p = this.buildParagraph(node, paint);
      p.layout(auto ? 100_000 : Math.max(1, n.width - para.indent) + 0.01);
      return { para, node, p };
    });
    const width = Math.max(1, ...paras.map(({ para, p }) => para.indent + Math.ceil(p.getMaxIntrinsicWidth())));
    const room = auto ? width : n.width;
    if (auto) for (const { para, p } of paras) p.layout(width - para.indent + 1);
    const blocks: TextBlock[] = [];
    let y = 0;
    paras.forEach(({ para, node, p }, i) => {
      if (para.mark) {
        const sign = markNode(n, para);
        const m = this.buildParagraph(sign, paint);
        m.layout(100_000);
        const w = m.getMaxIntrinsicWidth();
        m.layout(Math.ceil(w) + 1);
        const gap = para.indent - w - styleWith(n.textStyle!, para.look).fontSize * 0.4;
        blocks.push({ p: m, node: sign, x: rtl ? room - gap - w : gap, y, start: para.start, mark: true });
      }
      blocks.push({ p, node, x: rtl ? 0 : para.indent, y, start: para.start });
      y += p.getHeight() + (i < paras.length - 1 ? n.textStyle!.paragraphSpacing ?? 0 : 0);
    });
    return { blocks, width, height: y };
  }

  /** One block for every letter, so everything that draws or exports blocks can do vertical text too. */
  private layOutVertical(n: DesignNode, paint?: SkPaint): TextLayout {
    const { letters, width, height } = layoutVertical(n);
    const style = { ...plainStyle(n.textStyle!), align: 'left' as const, letterSpacing: 0 };
    // "Title Case" has to be decided by the word, before it falls apart into letters.
    const cased = applyTextCase(n.text ?? '', style.textCase);
    const whole = cased.length === (n.text ?? '').length ? cased : null;
    const blocks = letters.map(({ text, start, look, size, cx, y }): TextBlock => {
      const node: DesignNode = { ...n, text: whole?.slice(start, start + text.length) ?? text, textStyle: { ...style, textCase: whole ? 'none' : style.textCase }, textResize: 'auto-width', runs: Object.keys(look).length ? [{ start: 0, end: text.length, look: { ...look, letterSpacing: undefined, list: undefined } }] : undefined };
      const p = this.buildParagraph(node, paint);
      p.layout(100_000);
      const w = p.getMaxIntrinsicWidth();
      p.layout(Math.ceil(w) + 1);
      return { p, node, x: cx - w / 2, y: y + (size - p.getHeight()) / 2, start };
    });
    return { blocks, width, height };
  }

  /** The text up to where it still fits in its number of lines, with "…" at the end. */
  private shortened(n: DesignNode): DesignNode {
    const old = this.short.get(n);
    if (old?.fontsReady === this.fontsReady) return old.node;
    const { maxLines, ...textStyle } = n.textStyle!;
    const fits = (node: DesignNode): boolean => {
      const l = this.layOut(node);
      const lines = l.blocks.reduce((sum, b) => sum + (b.mark ? 0 : b.p.getLineMetrics().length), 0);
      freeText(l);
      return lines <= maxLines!;
    };
    const cut = (at: number): DesignNode => ({ ...n, textStyle, text: `${n.text!.slice(0, at).trimEnd()}…` });
    let node: DesignNode = { ...n, textStyle };
    if (!fits(node)) {
      let [low, high] = [0, n.text!.length];
      while (low < high) { const mid = (low + high + 1) >> 1; if (fits(cut(mid))) low = mid; else high = mid - 1; }
      // Never through the middle of an emoji.
      if (/[\ud800-\udbff]/.test(n.text![low - 1] ?? '')) low--;
      node = cut(low);
    }
    this.short.set(n, { fontsReady: this.fontsReady, node });
    return node;
  }

  private drawBlocks(c: Canvas, l: TextLayout, top: number): void {
    for (const b of l.blocks) c.drawParagraph(b.p, b.x, top + b.y);
  }

  /** Characters of a text that no font could draw. Empty while fonts are still on their way. */
  missingGlyphs = (n: DesignNode): string => {
    if (this.fontPromises.size || this.scriptPromises.size) return '';
    const codes = new Set(this.textFor(n).blocks.flatMap((b) => b.p.unresolvedCodepoints()));
    // Joiners and the like have no shape of their own.
    return [...codes].map((c) => String.fromCodePoint(c)).filter((ch) => !/[\p{C}\p{Z}\p{M}\uFE0E\uFE0F]/u.test(ch)).join(' ');
  };

  measureText = (n: DesignNode): { width: number; height: number } => {
    const l = this.textFor(n);
    return { width: Math.max(1, Math.ceil(l.width)), height: Math.max(1, Math.round(l.height * 100) / 100) };
  };

  private textTop(n: DesignNode, height: number): number {
    if (isVertical(n)) return 0;
    const free = n.height - height;
    return { top: 0, middle: free / 2, bottom: free }[n.textStyle!.verticalAlign];
  }

  // ---------------------------------------------------------------- shapes

  private pathFor(n: DesignNode): Path {
    const key = `${n.type},${n.width},${n.height},${n.radius},${n.sides},${n.starRatio},${n.arc ? `${n.arc.start},${n.arc.sweep},${n.arc.innerRatio}` : ''}`;
    const old = this.paths.get(n.id);
    if (old?.key === key && old.shape === n.vector) return old.path;
    old?.path.delete();
    const path = this.makePath(n);
    this.paths.set(n.id, { key, path, shape: n.vector });
    return path;
  }

  /** A path that belongs to a drawn layer, made again only when the layer changed. */
  private keptPath(n: DesignNode, what: string, key: string, make: () => Path): Path {
    const id = `${n.id}:${what}`;
    const old = this.paths.get(id);
    if (old?.key === key && old.shape === n.vector) return old.path;
    old?.path.delete();
    const path = make();
    this.paths.set(id, { key, path, shape: n.vector });
    return path;
  }
  /** The filled shape of a stroke that gets thicker and thinner. */
  private widthPath(n: DesignNode): Path {
    return this.keptPath(n, 'width', `${n.width},${n.height},${n.strokeWidth},${n.strokeCap ?? ''}`, () => this.tracePaths(widthOutline(n), false));
  }
  private bendKey = (n: DesignNode): string => `${n.width},${n.height},${n.warp && bendsAsPath(n) ? JSON.stringify(n.warp.points) : ''}`;
  private bentPaths = (n: DesignNode, paths: VectorPath[]): VectorPath[] => (n.warp && !isPerspective(n.warp) && bendsAsPath(n) ? warpPaths(n, paths) : paths);
  /** Every line of a shape whose lines branch. Its outline alone would leave the inner ones out. */
  private linePath(n: DesignNode): Path {
    return this.keptPath(n, 'lines', this.bendKey(n), () => this.tracePaths(this.bentPaths(n, localPaths(n)), !!n.vector!.evenOdd));
  }

  private makePath(n: DesignNode): Path {
    const { ck } = this;
    if (n.type === 'vector') { const o = outlineOf(n)!; return this.tracePaths(o.paths, o.evenOdd); }
    if (n.type === 'ellipse' && n.arc && (n.arc.sweep < 360 || n.arc.innerRatio > 0)) {
      const o = outlineOf(n)!;
      return this.tracePaths(o.paths, o.evenOdd);
    }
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

  /** Turns a layer's stroke into a filled vector outline using Skia path stroking. */
  outlineStroke: OutlineStroke = (n) => {
    if (n.strokeWidth <= 0 || !n.strokes.some((s) => s.visible && s.opacity > 0)) return null;
    if (!['rectangle', 'ellipse', 'polygon', 'line', 'vector'].includes(n.type)) return null;
    const { ck } = this;
    if (hasWidths(n)) {
      const shape = { paths: widthOutline(n), evenOdd: false };
      return this.combine([shape, shape], 'union');
    }
    const lines = n.vector?.network ? linesOf(n) : null;
    const base = lines ? this.tracePaths(lines.paths, lines.evenOdd) : this.makePath(n);
    const cap = { butt: ck.StrokeCap.Butt, round: ck.StrokeCap.Round, square: ck.StrokeCap.Square }[n.strokeCap ?? 'butt'];
    const join = { miter: ck.StrokeJoin.Miter, round: ck.StrokeJoin.Round, bevel: ck.StrokeJoin.Bevel }[n.strokeJoin ?? 'miter'];
    const stroked = base.makeStroked({ width: n.strokeWidth, cap, join, miter_limit: 4 });
    base.delete();
    if (!stroked) return null;
    const result = { paths: fromPathText(stroked.toSVGString()), evenOdd: stroked.getFillType() === ck.FillType.EvenOdd };
    stroked.delete();
    return result.paths.length ? result : null;
  };

  private gradient(p: GradientPaint, w: number, h: number): Shader {
    const { ck } = this;
    const stops = [...p.stops].sort((a, b) => a.offset - b.offset);
    const colors = stops.map((s) => ck.Color4f(...rgba(s.color)));
    const offsets = stops.map((s) => s.offset);
    if (p.type === 'radial') {
      return ck.Shader.MakeRadialGradient([0.5, 0.5], 0.5, colors, offsets, ck.TileMode.Clamp, [w || 1, 0, 0, 0, h || 1, 0, 0, 0, 1]);
    }
    if (p.type === 'angular') {
      const rad = ((p.angle - 90) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const mat = [cos, -sin, w / 2, sin, cos, h / 2, 0, 0, 1];
      return ck.Shader.MakeSweepGradient(0, 0, colors, offsets, ck.TileMode.Clamp, mat);
    }
    if (p.type === 'diamond') {
      if (this.diamondEffect === undefined && ck.RuntimeEffect?.Make) {
        this.diamondEffect = ck.RuntimeEffect.Make(`
          uniform shader grad;
          uniform float2 size;
          uniform float2 sc;
          half4 main(float2 p) {
            float2 u = (p / max(size, float2(1.0))) * 2.0 - 1.0;
            float2 r = float2(u.x * sc.y - u.y * sc.x, u.x * sc.x + u.y * sc.y);
            float d = abs(r.x) + abs(r.y);
            return grad.eval(float2(clamp(d, 0.0, 1.0), 0.0));
          }
        `);
      }
      if (this.diamondEffect) {
        const rad = (-p.angle * Math.PI) / 180;
        const grad1d = ck.Shader.MakeLinearGradient([0, 0], [1, 0], colors, offsets, ck.TileMode.Clamp);
        const shader = this.diamondEffect.makeShaderWithChildren(
          [Math.max(1, w), Math.max(1, h), Math.sin(rad), Math.cos(rad)],
          [grad1d],
        );
        grad1d.delete();
        return shader;
      }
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
    if (p.blendMode && n.type !== 'text') paint.setBlendMode(blendOf(ck, p.blendMode));
    let shader: Shader | null = null;
    if (p.type === 'solid') {
      if (p.oklch && !isInSrgbGamut({ l: p.oklch[0], c: p.oklch[1], h: p.oklch[2] }) && ck.ColorSpace?.DISPLAY_P3) {
        const [pr, pg, pb] = oklchToDisplayP3({ l: p.oklch[0], c: p.oklch[1], h: p.oklch[2] });
        paint.setColorComponents(pr, pg, pb, p.opacity, ck.ColorSpace.DISPLAY_P3);
      } else {
        paint.setColor(ck.Color4f(...rgb(p.color), p.opacity));
      }
    }
    else if (p.type === 'linear' || p.type === 'radial' || p.type === 'angular' || p.type === 'diamond') {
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
      if (p.blendMode && n.type !== 'text') paint.setBlendMode(blendOf(ck, p.blendMode));
      if (isAdvanced(p.adjust) && this.drawFiltered(c, p, n, image, paint)) { paint.delete(); return; }
      let colorFilter = null;
      if (p.adjust && (p.adjust.exposure || p.adjust.contrast || p.adjust.saturation)) {
        const exp = Math.pow(2, p.adjust.exposure);
        const con = 1 + p.adjust.contrast;
        const sat = 1 + p.adjust.saturation;
        const lr = 0.2126 * (1 - sat);
        const lg = 0.7152 * (1 - sat);
        const lb = 0.0722 * (1 - sat);
        const scale = exp * con;
        const shift = 0.5 * (1 - con);
        colorFilter = ck.ColorFilter.MakeMatrix(new Float32Array([
          (lr + sat) * scale, lg * scale, lb * scale, 0, shift,
          lr * scale, (lg + sat) * scale, lb * scale, 0, shift,
          lr * scale, lg * scale, (lb + sat) * scale, 0, shift,
          0, 0, 0, 1, 0,
        ]));
        paint.setColorFilter(colorFilter);
      }
      const r = imageBox(p, image.width(), image.height(), n.width, n.height);
      c.save();
      if (p.flipX || p.flipY) {
        c.translate(p.flipX ? r.x * 2 + r.width : 0, p.flipY ? r.y * 2 + r.height : 0);
        c.scale(p.flipX ? -1 : 1, p.flipY ? -1 : 1);
      }
      c.drawImageRectOptions(
        image, ck.LTRBRect(0, 0, image.width(), image.height()), ck.XYWHRect(r.x, r.y, r.width, r.height),
        ck.FilterMode.Linear, ck.MipmapMode.Linear, paint,
      );
      c.restore();
      colorFilter?.delete();
    }
    paint.delete();
  }

  /** The filters a color matrix can't do. False where shaders aren't available. */
  private drawFiltered(c: Canvas, p: ImagePaint, n: DesignNode, image: SkImage, paint: SkPaint): boolean {
    const { ck } = this;
    this.photoEffect ??= ck.RuntimeEffect.Make(PHOTO_SHADER) ?? undefined;
    if (!this.photoEffect) return false;
    const a = p.adjust!;
    const r = imageBox(p, image.width(), image.height(), n.width, n.height);
    const filed = this.hints || this.baking ? undefined : this.filed.get(filedKey(p, n));
    if (filed) {
      const { image: made, area } = filed;
      c.drawImageRectOptions(made, ck.LTRBRect(0, 0, made.width(), made.height()), ck.XYWHRect(area.x, area.y, area.width, area.height), ck.FilterMode.Linear, ck.MipmapMode.None, paint);
      return true;
    }
    const { looked } = this;
    const soft = looked ? null : this.softOf(p, n, image);
    if (this.slow && this.hints && !this.baking) return this.drawBaked(c, p, n, image, soft, paint, r);
    const sx = r.width / image.width();
    const sy = r.height / image.height();
    const source = image.makeShaderOptions(ck.TileMode.Clamp, ck.TileMode.Clamp, ck.FilterMode.Linear, ck.MipmapMode.Linear, [sx, 0, r.x, 0, sy, r.y, 0, 0, 1]);
    const turn = (a.hue ?? 0) * Math.PI;
    const colors = a.map?.colors ?? ['#000000', '#FFFFFF'];
    const [dark, mid, light] = colors.length > 2 ? colors : [colors[0], null, colors[1]];
    const [d, l] = [rgb(dark!), rgb(light!)];
    const table = toneTable(a);
    // One row of 256 pixels says what every brightness becomes.
    const tones = ck.MakeImage({ width: 256, height: 1, alphaType: ck.AlphaType.Unpremul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB }, table ?? new Uint8Array(1024), 1024)!;
    const tone = tones.makeShaderOptions(ck.TileMode.Clamp, ck.TileMode.Clamp, ck.FilterMode.Linear, ck.MipmapMode.None);
    const blurred = soft?.image.makeShaderOptions(ck.TileMode.Clamp, ck.TileMode.Clamp, ck.FilterMode.Linear, ck.MipmapMode.None, [r.width / soft.cols, 0, r.x, 0, r.height / soft.rows, r.y, 0, 0, 1]);
    const plain = looked?.image.makeShaderOptions(ck.TileMode.Clamp, ck.TileMode.Clamp, ck.FilterMode.Linear, ck.MipmapMode.None, [looked.area.width / looked.image.width(), 0, looked.area.x, 0, looked.area.height / looked.image.height(), looked.area.y, 0, 0, 1]);
    const m = c.getTotalMatrix();
    const pixel = 1 / Math.max(0.01, Math.hypot(m[0], m[3]));
    const h = a.halftone;
    const rad = ((h?.angle ?? 0) * Math.PI) / 180;
    if (looked) this.dotsEffect ??= ck.RuntimeEffect.Make(DOTS_SHADER) ?? undefined;
    const shader = ((looked && this.dotsEffect) || this.photoEffect).makeShaderWithChildren([
      Math.max(sx, 0.75), Math.max(sy, 0.75), n.width || 1, n.height || 1, p.flipX ? 1 : 0, p.flipY ? 1 : 0,
      a.exposure, a.contrast, a.saturation, a.highlights ?? 0, a.shadows ?? 0, a.vibrance ?? 0, a.temperature ?? 0, a.tint ?? 0,
      Math.cos(turn), Math.sin(turn), a.sharpen ?? 0, a.vignette ?? 0, a.map?.amount ?? 0,
      ...d, ...(mid ? rgb(mid) : d.map((v, i) => (v + l[i]) / 2)), ...l,
      table ? 1 : 0, h ? { dots: 1, lines: 2, color: 3 }[h.kind] : 0, Math.max(1.5, h?.size ?? 8), rad, pixel, ...rgb(h?.ink ?? '#16161A'), ...rgb(h?.paper ?? '#FFFFFF'),
      blurred ? a.bokeh!.radius : 0, a.bokeh?.focus ?? 0, soft ? r.width / soft.cols : 1,
    ], [source, blurred ?? source, plain ?? source, tone]);
    paint.setShader(shader);
    c.save();
    if (p.flipX || p.flipY) {
      c.translate(p.flipX ? r.x * 2 + r.width : 0, p.flipY ? r.y * 2 + r.height : 0);
      c.scale(p.flipX ? -1 : 1, p.flipY ? -1 : 1);
    }
    c.drawRect(ck.XYWHRect(r.x, r.y, r.width, r.height), paint);
    c.restore();
    shader.delete();
    source.delete();
    blurred?.delete();
    plain?.delete();
    tone.delete();
    tones.delete();
    return true;
  }

  private softOf(p: ImagePaint, n: DesignNode, image: SkImage): Soft | null {
    const { bokeh } = p.adjust!;
    if (!bokeh) return null;
    const place = { box: imageBox(p, image.width(), image.height(), n.width, n.height), width: n.width, height: n.height };
    return this.hints ? this.lenses.show(`${n.id}:${p.id}`, p.imageId, image, bokeh, place) : this.lenses.now(p.imageId, image, bokeh, place);
  }

  private baking = false;
  /** Without a graphics card filters take long, so they are made in small bites and the finished picture is kept. Until then the last one stays. */
  private drawBaked(c: Canvas, p: ImagePaint, n: DesignNode, image: SkImage, soft: Soft | null, paint: SkPaint, r: Rect): boolean {
    const { ck } = this;
    const [x, y] = this.cropping ? [r.x, r.y] : [Math.max(0, r.x), Math.max(0, r.y)];
    const area = this.cropping ? r : { x, y, width: Math.min(n.width, r.x + r.width) - x, height: Math.min(n.height, r.y + r.height) - y };
    if (area.width <= 0 || area.height <= 0) return true;
    const m = c.getTotalMatrix();
    const sharp = Math.min(2 ** Math.ceil(Math.log2(Math.max(0.125, Math.min(4, Math.hypot(m[0], m[3]) || 1)))), Math.sqrt(BAKE_FINE / (area.width * area.height)));
    const key = `${n.id}:${p.id}`;
    const wanted = [p.adjust, p.imageId, p.flipX, p.flipY, image, soft?.image, n.width, n.height, area.x, area.y, area.width, area.height, r.x, r.y, r.width, r.height, sharp];
    const b = this.baked.get(key) ?? { wanted: [], image: null, job: 0, busy: false };
    this.baked.set(key, b);
    if (b.wanted.length !== wanted.length || b.wanted.some((v, i) => v !== wanted[i])) {
      b.wanted = wanted;
      b.job++;
      void this.bake(b, { ...p, opacity: 1, blendMode: undefined }, n, area, sharp);
    }
    if (!b.image) return false;
    // The last one may be of another size: it is stretched until the new one is there.
    c.drawImageRectOptions(b.image, ck.LTRBRect(0, 0, b.image.width(), b.image.height()), ck.XYWHRect(area.x, area.y, area.width, area.height), ck.FilterMode.Linear, ck.MipmapMode.None, paint);
    return true;
  }

  private async bake(b: Baked, p: ImagePaint, n: DesignNode, area: Rect, sharp: number): Promise<void> {
    if (b.busy) return; // It looks again when it is done.
    b.busy = true;
    const job = b.job;
    const quick = Math.min(sharp, Math.sqrt(BAKE_QUICK / (area.width * area.height)));
    for (const scale of quick < sharp ? [quick, sharp] : [sharp]) {
      // A rough one is always finished, or nothing would be seen while a slider keeps moving.
      const image = await this.inBites(p, n, area, scale, true, () => this.baked.get(`${n.id}:${p.id}`) === b && (scale === quick || b.job === job));
      if (image) { b.image?.delete(); b.image = image; this.onAssets('image'); }
      if (b.job !== job) break;
    }
    b.busy = false;
    // Something changed meanwhile: drawing it again asks for the new one.
    if (b.job !== job) { b.wanted = []; this.onAssets('image'); }
  }

  /** A photo with its filters, drawn by the processor a few rows at a time, so the page can do other things in between. */
  private async inBites(p: ImagePaint, n: DesignNode, area: Rect, scale: number, hints: boolean, wanted: () => boolean): Promise<SkImage | null> {
    const source = this.imageFor(p.imageId);
    if (!source) return null;
    const { halftone, ...rest } = p.adjust!;
    let looked: Baked['looked'] = null;
    if (halftone) {
      // A dot has one color, so the filters below it are done once for a small picture, not again for every pixel and its neighbours.
      const r = imageBox(p, source.width(), source.height(), n.width, n.height);
      const from = { ...area, x: p.flipX ? r.x * 2 + r.width - area.x - area.width : area.x, y: p.flipY ? r.y * 2 + r.height - area.y - area.height : area.y };
      const image = await this.bites({ ...p, adjust: rest, flipX: false, flipY: false }, n, from, Math.max(1 / 3, Math.min(scale, 4 / halftone.size)), hints, null, wanted);
      if (!image) return null;
      looked = { image, area: from };
    }
    try { return await this.bites(p, n, area, scale, hints, looked, wanted); } finally { looked?.image.delete(); }
  }

  private async bites(p: ImagePaint, n: DesignNode, area: Rect, scale: number, onScreen: boolean, looked: Baked['looked'], wanted: () => boolean): Promise<SkImage | null> {
    const { ck } = this;
    const [w, h] = [Math.max(1, Math.round(area.width * scale)), Math.max(1, Math.round(area.height * scale))];
    const surface = ck.MakeSurface(w, h);
    if (!surface) return null;
    try {
      const c = surface.getCanvas();
      c.clear(ck.TRANSPARENT);
      let rows = 8;
      for (let y = 0; y < h;) {
        const image = this.imageFor(p.imageId);
        if (!image || !wanted()) return null;
        const began = performance.now();
        const paint = new ck.Paint();
        c.save();
        c.clipRect(ck.XYWHRect(0, y, w, rows), ck.ClipOp.Intersect, false);
        c.scale(w / area.width, h / area.height);
        c.translate(-area.x, -area.y);
        const { hints } = this;
        this.baking = true;
        this.hints = onScreen;
        this.looked = looked;
        try { this.drawFiltered(c, p, n, image, paint); } finally { this.baking = false; this.hints = hints; this.looked = null; }
        c.restore();
        paint.delete();
        surface.flush();
        y += rows;
        rows = Math.max(1, Math.min(256, Math.round(rows * Math.max(0.25, Math.min(3, 12 / Math.max(0.5, performance.now() - began))))));
        if (y < h) await rest();
      }
      return wanted() ? surface.makeImageSnapshot() : null;
    } finally {
      surface.delete();
    }
  }

  /** Photos with their filters for a file that is being made. Without this, drawing them would hold up the page. */
  private filed = new Map<string, { image: SkImage; area: Rect; scale: number }>();
  private filing = 0;
  private async withPhotos<T>(doc: DesignDocument, ids: string[], scale: number, make: () => Promise<T>): Promise<T> {
    this.filing++;
    try {
      for (const n of ids.flatMap((id) => [doc.nodes[id], ...descendantsOf(doc, id)])) for (const p of n.fills) {
        const image = p.type === 'image' && p.visible && isAdvanced(p.adjust) ? this.imageFor(p.imageId) : null;
        if (!image || p.type !== 'image') continue;
        const key = filedKey(p, n);
        if ((this.filed.get(key)?.scale ?? 0) >= scale) continue;
        const r = imageBox(p, image.width(), image.height(), n.width, n.height);
        const { bokeh } = p.adjust!;
        if (bokeh) await this.lenses.prepare(`${n.id}:${p.id}`, p.imageId, image, bokeh, { box: r, width: n.width, height: n.height });
        const [x, y] = [Math.max(0, r.x), Math.max(0, r.y)];
        const area = { x, y, width: Math.min(n.width, r.x + r.width) - x, height: Math.min(n.height, r.y + r.height) - y };
        if (area.width <= 0 || area.height <= 0) continue;
        const sharp = Math.min(scale, Math.sqrt(12_000_000 / (area.width * area.height)));
        const made = await this.inBites({ ...p, opacity: 1, blendMode: undefined }, n, area, sharp, false, () => true);
        if (made) { this.filed.get(key)?.image.delete(); this.filed.set(key, { image: made, area, scale }); }
      }
      return await make();
    } finally {
      // Several files can be made at once. The last one tidies up.
      if (!--this.filing) { for (const f of this.filed.values()) f.image.delete(); this.filed.clear(); }
    }
  }
  private looked: Baked['looked'] = null;

  /** A small picture sign in the middle of a shape that waits for one. */
  private drawWaiting(c: Canvas, n: DesignNode): void {
    const { ck } = this;
    const size = Math.max(10, Math.min(72, Math.min(n.width, n.height) * 0.3));
    const k = size / 24;
    const sign = ck.Path.MakeFromSVGString('M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21M7 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0');
    if (!sign) return;
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    paint.setStyle(ck.PaintStyle.Stroke);
    paint.setStrokeWidth(1.6);
    paint.setStrokeCap(ck.StrokeCap.Round);
    paint.setStrokeJoin(ck.StrokeJoin.Round);
    const under = n.fills.find((f) => f.visible && f.type === 'solid');
    const [r, g, b] = under?.type === 'solid' ? rgb(under.color) : [1, 1, 1];
    paint.setColor(r * 0.3 + g * 0.59 + b * 0.11 > 0.45 ? ck.Color4f(0.09, 0.09, 0.1, 0.45) : ck.Color4f(1, 1, 1, 0.6));
    c.save();
    c.translate(n.width / 2 - size / 2, n.height / 2 - size / 2);
    c.scale(k, k);
    c.drawPath(sign, paint);
    c.restore();
    sign.delete();
    paint.delete();
  }

  private noiseTile(mono: boolean, amount: number): SkImage | null {
    const amt = Math.max(0.02, Math.min(1, Math.round(amount * 50) / 50));
    const key = `${mono ? 'm' : 'c'}:${amt}`;
    const cached = this.noiseCache.get(key);
    if (cached) return cached;
    const { ck } = this;
    const dim = 128;
    const bytes = new Uint8Array(dim * dim * 4);
    let seed = mono ? 0x9e3779b9 : 0x85ebca6b;
    const next = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) & 255;
    };
    const alphaByte = Math.round(amt * 255);
    for (let i = 0; i < dim * dim * 4; i += 4) {
      if (mono) {
        const v = next();
        bytes[i] = v;
        bytes[i + 1] = v;
        bytes[i + 2] = v;
      } else {
        bytes[i] = next();
        bytes[i + 1] = next();
        bytes[i + 2] = next();
      }
      bytes[i + 3] = Math.round((next() / 255) * alphaByte);
    }
    const img = ck.MakeImage(
      { width: dim, height: dim, alphaType: ck.AlphaType.Unpremul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB },
      bytes,
      dim * 4,
    );
    if (img) this.noiseCache.set(key, img);
    return img;
  }

  private drawNoise(c: Canvas, p: NoisePaint, path: Path): void {
    const tile = this.noiseTile(p.mono, p.amount);
    if (!tile) return;
    const { ck } = this;
    const s = Math.max(1, Math.min(16, p.size || 1));
    const shader = tile.makeShaderOptions(ck.TileMode.Repeat, ck.TileMode.Repeat, ck.FilterMode.Nearest, ck.MipmapMode.None, [s, 0, 0, 0, s, 0, 0, 0, 1]);
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    paint.setShader(shader);
    paint.setAlphaf(p.opacity);
    if (p.blendMode) paint.setBlendMode(blendOf(ck, p.blendMode));
    c.drawPath(path, paint);
    paint.delete();
    shader.delete();
  }

  private drawPattern(c: Canvas, doc: DesignDocument, p: PatternPaint, path: Path): void {
    const { ck } = this;
    let sourceImg: SkImage | null = null;
    /** Pixels of the source for one unit of the design. */
    let sharp = 1;
    if (p.sourceFrameId && this.patternDepth < 2) {
      const src = doc.nodes[p.sourceFrameId];
      if (src && src.width > 0 && src.height > 0) {
        this.patternDepth++;
        const flat = { ...src, x: 0, y: 0, rotation: 0, skewX: undefined, skewY: undefined, visible: true };
        const own = this.flatPicture(c, doc, src, `${src.id}:tile`, { x: 0, y: 0, width: src.width, height: src.height }, flat, null);
        this.patternDepth--;
        if (own) { sourceImg = own.image; sharp = own.scale; }
      }
    } else if (p.imageId) {
      sourceImg = this.imageFor(p.imageId);
    }

    if (!sourceImg) {
      const paint = new ck.Paint();
      paint.setColor(ck.Color4f(0.5, 0.5, 0.5, 0.16 * p.opacity));
      c.drawPath(path, paint);
      paint.delete();
      return;
    }

    const scale = Math.max(0.1, Math.min(5, p.scale || 1));
    const spacing = Math.max(0, Math.min(200, p.spacing || 0));
    const ox = p.offsetX || 0;
    const oy = p.offsetY || 0;
    let tileImg: SkImage = sourceImg;
    let ownTile = false;
    let mat: number[] = [scale / sharp, 0, ox, 0, scale / sharp, oy, 0, 0, 1];

    const once = p.cover || p.contain;
    if (once) {
      const [x1, y1, x2, y2] = path.getBounds();
      const k = Math[p.contain ? 'min' : 'max']((x2 - x1) / sourceImg.width(), (y2 - y1) / sourceImg.height());
      mat = [k, 0, x1 + (x2 - x1 - sourceImg.width() * k) / 2, 0, k, y1 + (y2 - y1 - sourceImg.height() * k) / 2, 0, 0, 1];
    } else if (spacing > 0) {
      const dw = Math.max(1, Math.min(1024, Math.round((sourceImg.width() * scale) / sharp)));
      const dh = Math.max(1, Math.min(1024, Math.round((sourceImg.height() * scale) / sharp)));
      const cw = Math.max(1, Math.min(1280, Math.round(dw + spacing)));
      const ch = Math.max(1, Math.min(1280, Math.round(dh + spacing)));
      const surf = ck.MakeSurface(cw, ch);
      if (surf) {
        const sc = surf.getCanvas();
        sc.clear(ck.TRANSPARENT);
        const drawPaint = new ck.Paint();
        sc.drawImageRectOptions(
          sourceImg,
          ck.LTRBRect(0, 0, sourceImg.width(), sourceImg.height()),
          ck.XYWHRect(0, 0, dw, dh),
          ck.FilterMode.Linear,
          ck.MipmapMode.Linear,
          drawPaint,
        );
        drawPaint.delete();
        surf.flush();
        tileImg = surf.makeImageSnapshot();
        ownTile = true;
        surf.delete();
        mat = [1, 0, ox, 0, 1, oy, 0, 0, 1];
      }
    }

    const shader = tileImg.makeShaderOptions(p.contain ? ck.TileMode.Clamp : ck.TileMode.Repeat, p.contain ? ck.TileMode.Clamp : ck.TileMode.Repeat, ck.FilterMode.Linear, ck.MipmapMode.Linear, mat);
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    paint.setShader(shader);
    paint.setAlphaf(p.opacity);
    if (p.blendMode) paint.setBlendMode(blendOf(ck, p.blendMode));
    if (p.contain) {
      // Cut off a hair inside the picture: its outermost pixels are half see-through and would draw a thin line.
      const [k, , left, , , top] = mat;
      c.save();
      c.clipRect(ck.LTRBRect(left + k, top + k, left + (tileImg.width() - 1) * k, top + (tileImg.height() - 1) * k), ck.ClipOp.Intersect, true);
      c.drawPath(path, paint);
      c.restore();
    } else c.drawPath(path, paint);
    paint.delete();
    shader.delete();
    if (ownTile) tileImg.delete();
  }

  private drawFills(c: Canvas, doc: DesignDocument, n: DesignNode, path: Path): void {
    const areas = areasOf(n);
    if (!areas) { this.drawFillsIn(c, doc, n, n.fills, path); return; }
    areas.forEach((a, i) => this.drawFillsIn(c, doc, n, a.fills ?? n.fills, this.keptPath(n, `area${i}`, this.bendKey(n), () => this.tracePaths(this.bentPaths(n, a.paths), a.evenOdd))));
  }

  private drawFillsIn(c: Canvas, doc: DesignDocument, n: DesignNode, paints: Paint[], path: Path): void {
    const { ck } = this;
    const fills = visiblePaints(paints);
    // Fills mix with each other, never with what is behind the layer. That is also how CSS does it.
    const mixes = fills.some((p) => p.blendMode && p.blendMode !== 'normal');
    if (mixes) c.saveLayer();
    for (const p of fills) {
      if (p.type === 'image') {
        c.save();
        c.clipPath(path, ck.ClipOp.Intersect, true);
        this.drawImage(c, p, n);
        c.restore();
      } else if (p.type === 'noise') {
        this.drawNoise(c, p, path);
      } else if (p.type === 'pattern') {
        this.drawPattern(c, doc, p, path);
      } else this.withPaint(p, n, (paint) => c.drawPath(path, paint));
    }
    if (mixes) c.restore();
  }

  private drawStrokes(c: Canvas, n: DesignNode, path: Path): void {
    const { ck } = this;
    const strokes = visiblePaints(n.strokes).filter((p) => p.type !== 'image' && p.type !== 'noise' && p.type !== 'pattern');
    const sides = (n.type === 'rectangle' || n.type === 'frame') ? n.strokeSides : undefined;
    const hasPerSide = Boolean(sides && sides.some((w) => w > 0));
    if (!strokes.length || (!hasPerSide && n.strokeWidth <= 0)) return;
    if (hasPerSide && sides) {
      const [t, r, b, l] = sides.map((v) => Math.max(0, v));
      const outScale = n.strokeAlign === 'inside' ? 0 : n.strokeAlign === 'center' ? 0.5 : 1;
      const inScale = 1 - outScale;
      const makeBoxPath = (x1: number, y1: number, x2: number, y2: number, radii: number[]) => {
        const pb = new ck.PathBuilder();
        if (x2 > x1 && y2 > y1) {
          if (radii.some((rv) => rv > 0)) {
            pb.addRRect(new Float32Array([x1, y1, x2, y2, ...radii.flatMap((rv) => [rv, rv])]));
          } else {
            pb.addRect(ck.LTRBRect(x1, y1, x2, y2));
          }
        }
        return pb.detachAndDelete();
      };
      const outRadii = n.radius.map((rv, i) => {
        const adj = i === 0 ? Math.max(t, l) : i === 1 ? Math.max(t, r) : i === 2 ? Math.max(b, r) : Math.max(b, l);
        return rv > 0 ? rv + adj * outScale : 0;
      });
      const inRadii = n.radius.map((rv, i) => {
        const adj = i === 0 ? Math.max(t, l) : i === 1 ? Math.max(t, r) : i === 2 ? Math.max(b, r) : Math.max(b, l);
        return Math.max(0, rv - adj * inScale);
      });
      const outer = makeBoxPath(-l * outScale, -t * outScale, n.width + r * outScale, n.height + b * outScale, outRadii);
      const inner = makeBoxPath(l * inScale, t * inScale, n.width - r * inScale, n.height - b * inScale, inRadii);
      c.save();
      c.clipPath(outer, ck.ClipOp.Intersect, true);
      c.clipPath(inner, ck.ClipOp.Difference, true);
      for (const p of strokes) {
        this.withPaint(p, n, (paint) => c.drawPath(outer, paint));
      }
      c.restore();
      outer.delete();
      inner.delete();
      return;
    }
    if (hasWidths(n)) {
      const outline = this.widthPath(n);
      for (const p of strokes) this.withPaint(p, n, (paint) => c.drawPath(outline, paint));
      return;
    }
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
        const join = n.strokeJoin ?? (n.type === 'vector' ? 'round' : 'miter');
        const cap = n.strokeCap ?? (n.type === 'vector' ? 'round' : 'butt');
        paint.setStrokeJoin({ miter: ck.StrokeJoin.Miter, round: ck.StrokeJoin.Round, bevel: ck.StrokeJoin.Bevel }[join]);
        paint.setStrokeCap({ butt: ck.StrokeCap.Butt, round: ck.StrokeCap.Round, square: ck.StrokeCap.Square }[cap]);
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

  private drawText(c: Canvas, doc: DesignDocument, n: DesignNode): void {
    if (isOnPath(n)) {
      const path = resolveTextPathInLocalSpace(doc.nodes, n);
      if (path) {
        this.drawTextOnPath(c, n, path);
        return;
      }
    }
    const { ck } = this;
    const laid = this.textFor(n);
    const top = this.textTop(n, laid.height);
    const fills = visiblePaints(n.fills);
    if (fills.length === 1 && fills[0].type === 'solid') this.drawBlocks(c, laid, top);
    else {
      const mixes = fills.some((p) => p.blendMode && p.blendMode !== 'normal');
      if (mixes) c.saveLayer();
      // Gradients, images and stacked fills: draw the letters, then keep the fill only where they are.
      for (const p of fills) {
        const mix = new ck.Paint();
        if (p.blendMode) mix.setBlendMode(blendOf(ck, p.blendMode));
        c.saveLayer(mix);
        mix.delete();
        this.drawBlocks(c, laid, top);
        const mask = new ck.Paint();
        mask.setBlendMode(ck.BlendMode.SrcIn);
        c.saveLayer(mask);
        const reach = n.textStyle!.fontSize;
        if (p.type === 'image') this.drawImage(c, p, n);
        else if (p.type === 'noise' || p.type === 'pattern') {
          const area = new ck.PathBuilder();
          area.addRect(ck.LTRBRect(-reach, -reach, n.width + reach, n.height + reach));
          const box = area.detachAndDelete();
          if (p.type === 'noise') this.drawNoise(c, { ...p, blendMode: undefined }, box);
          else this.drawPattern(c, doc, { ...p, blendMode: undefined }, box);
          box.delete();
        } else this.withPaint(p, n, (paint) => c.drawRect(ck.LTRBRect(-reach, -reach, n.width + reach, n.height + reach), paint));
        c.restore();
        c.restore();
        mask.delete();
      }
      if (mixes) c.restore();
    }
    for (const p of visiblePaints(n.strokes)) {
      if (p.type === 'image' || n.strokeWidth <= 0) continue;
      this.withPaint(p, n, (paint) => {
        paint.setStyle(ck.PaintStyle.Stroke);
        paint.setStrokeWidth(n.strokeWidth);
        paint.setStrokeJoin(ck.StrokeJoin.Round);
        const outline = this.layOut(n, paint);
        this.drawBlocks(c, outline, top);
        freeText(outline);
      });
    }
  }

  private drawTextOnPath(c: Canvas, n: DesignNode, path: VectorPath): void {
    const cfg = n.textPath;
    if (!cfg || !n.textStyle) return;
    const text = applyTextCase(n.text ?? '', n.textStyle.textCase).replace(/\r?\n/g, ' ');
    const chars = splitGraphemes(text);
    if (!chars.length) return;

    const poly = buildPathPolyline(path);
    if (poly.totalLength <= 1e-3) return;

    const { ck } = this;
    const fills = visiblePaints(n.fills);
    const spaceFallback = n.textStyle.fontSize * 0.28;
    const paras: { p: Paragraph; w: number; base: number }[] = [];
    for (const ch of chars) {
      const glyphNode: DesignNode = { ...n, text: ch, runs: undefined, textResize: 'auto-width' };
      const p = this.buildParagraph(glyphNode);
      p.layout(100_000);
      const rawW = p.getMaxIntrinsicWidth();
      const w = ch.trim() === '' ? Math.max(rawW, spaceFallback) : Math.max(0.5, rawW);
      const base = p.getAlphabeticBaseline();
      paras.push({ p, w, base });
    }
    const placed = layoutCharsOnPath(poly, paras.map((g) => g.w), n.textStyle.letterSpacing, cfg);

    const drawGlyphs = (list: { p: Paragraph; w: number; base: number }[]) => {
      for (let i = 0; i < list.length; i++) {
        const pt = placed[i];
        if (!pt?.visible) continue;
        const g = list[i];
        c.save();
        c.translate(pt.x, pt.y);
        c.rotate((pt.angle * 180) / Math.PI, 0, 0);
        c.drawParagraph(g.p, -g.w / 2, -g.base);
        c.restore();
      }
    };

    try {
      if (fills.length === 1 && fills[0].type === 'solid') {
        drawGlyphs(paras);
      } else {
        for (const paintDef of fills) {
          c.saveLayer();
          drawGlyphs(paras);
          const mask = new ck.Paint();
          mask.setBlendMode(ck.BlendMode.SrcIn);
          c.saveLayer(mask);
          if (paintDef.type === 'image') this.drawImage(c, paintDef, n);
          else {
            const reach = Math.max(poly.totalLength, n.textStyle.fontSize * 4);
            this.withPaint(paintDef, n, (paint) => c.drawRect(ck.LTRBRect(-reach, -reach, n.width + reach, n.height + reach), paint));
          }
          c.restore();
          c.restore();
          mask.delete();
        }
      }

      for (const strokeDef of visiblePaints(n.strokes)) {
        if (strokeDef.type === 'image' || strokeDef.type === 'noise' || strokeDef.type === 'pattern' || n.strokeWidth <= 0) continue;
        this.withPaint(strokeDef, n, (paint) => {
          paint.setStyle(ck.PaintStyle.Stroke);
          paint.setStrokeWidth(n.strokeWidth);
          paint.setStrokeJoin(ck.StrokeJoin.Round);
          const strokeParas: { p: Paragraph; w: number; base: number }[] = [];
          try {
            for (let i = 0; i < chars.length; i++) {
              const glyphNode: DesignNode = { ...n, text: chars[i], runs: undefined, textResize: 'auto-width' };
              const p = this.buildParagraph(glyphNode, paint);
              p.layout(100_000);
              strokeParas.push({ p, w: paras[i].w, base: paras[i].base });
            }
            drawGlyphs(strokeParas);
          } finally {
            for (const g of strokeParas) g.p.delete();
          }
        });
      }
    } finally {
      for (const g of paras) g.p.delete();
    }
  }

  // ---------------------------------------------------------------- effects

  private drawBoxShadow(c: Canvas, n: DesignNode, path: Path, e: Shade): void {
    const { ck } = this;
    const { inner } = e;
    // Spread moves the edge that is blurred: outward for a glow around, inward for one inside.
    const edge = e.spread > 0 ? path.makeStroked({ width: e.spread * 2, join: ck.StrokeJoin.Round }) : null;
    const wide = edge && ck.Path.MakeFromOp(path, edge, inner ? ck.PathOp.Difference : ck.PathOp.Union);
    edge?.delete();
    const from = wide ?? path;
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
      b.addPath(from);
      b.setFillType(ck.FillType.EvenOdd);
      const ring = b.detachAndDelete();
      c.drawPath(ring, paint);
      ring.delete();
    } else c.drawPath(from, paint);
    c.restore();
    wide?.delete();
    blur?.delete();
    paint.delete();
  }

  // ---------------------------------------------------------------- tree

  /** Live-combines children of a non-destructive boolean group into a Skia Path in the group's own space. */
  private booleanPath(doc: DesignDocument, n: DesignNode): Path | null {
    if (!n.booleanOp) return null;
    const { ck } = this;
    const how = { union: ck.PathOp.Union, subtract: ck.PathOp.Difference, intersect: ck.PathOp.Intersect, exclude: ck.PathOp.XOR }[n.booleanOp];
    const kids = childrenOf(doc.nodes, n.id).filter((k) => k.visible);
    let out: Path | null = null;
    for (const k of kids) {
      const raw = k.type === 'group' && k.booleanOp ? this.booleanPath(doc, k) : (k.type !== 'text' && k.type !== 'group' ? this.makePath(k) : null);
      if (!raw) continue;
      const pb = new ck.PathBuilder();
      pb.addPath(raw);
      pb.transform(toMat3(localMatrix(k)));
      raw.delete();
      const childPath = pb.detachAndDelete();
      if (!out) {
        out = childPath;
        continue;
      }
      const merged = ck.Path.MakeFromOp(out, childPath, how);
      out.delete();
      childPath.delete();
      if (!merged) return null;
      out = merged;
    }
    return out;
  }

  private drawNode(c: Canvas, doc: DesignDocument, n: DesignNode, parent: Matrix, view: Rect | null, skip: string | null): void {
    if (!n.visible || n.opacity <= 0 || n.id === skip) return;
    if (repeats(n)) {
      for (const k of repeatNodes(n)) this.drawNode(c, doc, k, parent, view, skip);
      return;
    }
    const { ck } = this;
    const local = localMatrix(n);
    const world = multiply(parent, local);
    const isBoolGroup = n.type === 'group' && Boolean(n.booleanOp);
    const kids = hasChildren(n) && this.bare !== n.id ? childrenOf(doc.nodes, n.id) : [];
    const selfContained = n.type !== 'group' && (!kids.length || n.clip) && !n.textPath?.targetId;
    if (view && selfContained) {
      const o = overflowOf(n) + (n.type === 'text' ? n.textStyle!.fontSize * (n.runs || n.textStyle!.openType ? 1.5 : 0.5) : 0);
      const b = warpedBox(n, { x: 0, y: 0, width: n.width, height: n.height });
      if (!intersects(transformRect(world, { x: b.x - o, y: b.y - o, width: b.width + o * 2, height: b.height + o * 2 }), view)) return;
    }
    const shape = (n.type !== 'text' && n.type !== 'group') || isBoolGroup;
    const boolPathOwned = isBoolGroup ? this.booleanPath(doc, n) : null;
    const flat = isBoolGroup ? boolPathOwned : (shape ? this.pathFor(n) : null);
    const byPath = !!n.warp && !isPerspective(n.warp) && bendsAsPath(n);
    const path = byPath ? this.tracePaths(warpPaths(n, outlineOf(n)!.paths), outlineOf(n)!.evenOdd) : flat;
    const effects = n.effects.filter((e) => e.visible);
    const boxShadow = !!path && n.type !== 'line' && !n.warp && visiblePaints(n.fills).length > 0;
    const soft = progressiveBlur(n, 'layer-blur');
    const blur = soft ? 0 : evenBlur(n, 'layer-blur');
    const bgBlur = evenBlur(n, 'background-blur');
    const shades = effects.filter(isShade).map(shadeOf);
    const castShadows = boxShadow || soft ? [] : shades.filter((e) => !e.inner);
    const texture = soft ? undefined : textureOf(n);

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
    // Grain goes over all that follows, so it waits underneath until the rest is there.
    const beforeGrain = layers;
    if (texture) { c.saveLayer(); layers++; }
    const finish = () => {
      if (texture) {
        for (; layers > beforeGrain + 1; layers--) c.restore();
        this.drawGrain(c, visualBox(doc.nodes, n), texture);
      }
      boolPathOwned?.delete();
      if (byPath) path?.delete();
      for (; layers > 0; layers--) c.restore();
      c.restore();
    };
    if (soft) {
      this.drawSoft(c, doc, n, soft, skip);
      finish();
      return;
    }
    for (const e of castShadows) {
      const paint = new ck.Paint();
      const filter = ck.ImageFilter.MakeDropShadow(e.x, e.y, e.blur / 2, e.blur / 2, ck.Color4f(...rgb(e.color), e.opacity), null);
      paint.setImageFilter(filter);
      c.saveLayer(paint);
      filter.delete();
      paint.delete();
      layers++;
    }

    if (n.warp && !byPath) {
      // Pictures look rough when they are squeezed into depth directly, so those go the other way too.
      if (isPerspective(n.warp) && !hasPictures(doc, n)) c.concat(perspectiveMatrix(n));
      else {
        this.drawBent(c, doc, n, skip);
        finish();
        return;
      }
    }

    if (path) {
      if (boxShadow) for (const e of shades) if (!e.inner) this.drawBoxShadow(c, n, path, e);
      if (bgBlur > 0 && n.type !== 'line') {
        c.save();
        c.clipPath(path, ck.ClipOp.Intersect, true);
        const backdrop = ck.ImageFilter.MakeBlur(bgBlur / 2, bgBlur / 2, ck.TileMode.Clamp, null);
        c.saveLayer(undefined, undefined, backdrop);
        c.restore();
        backdrop.delete();
        c.restore();
      }
      const fade = n.type !== 'line' && progressiveBlur(n, 'background-blur');
      if (fade) this.drawSoftBackdrop(c, n, path, fade);
      this.drawFills(c, doc, n, path);
      if (this.hints && isWaiting(n)) this.drawWaiting(c, n);
      if (n.type !== 'line') for (const e of shades) if (e.inner) this.drawBoxShadow(c, n, path, e);
    } else if (n.type === 'text') this.drawText(c, doc, n);

    if (kids.length && !isBoolGroup) {
      c.save();
      if (n.clip && path) c.clipPath(path, ck.ClipOp.Intersect, true);
      this.drawList(c, doc, kids, world, n.warp ? null : view, skip);
      c.restore();
    }
    if (path) this.drawStrokes(c, n, n.vector?.network && !hasWidths(n) ? this.linePath(n) : path);
    finish();
  }

  /** A layer as a picture, made again only when something in it changed or it has to be sharper. */
  private flatPicture(c: Canvas, doc: DesignDocument, n: DesignNode, key: string, area: Rect, draw: DesignNode, skip: string | null): BentPicture | null {
    const m = c.getTotalMatrix();
    const onScreen = Math.hypot(m[0], m[3]) || 1;
    const most = 4096 / Math.max(area.width, area.height);
    const scale = Math.min(most, 2 ** Math.ceil(Math.log2(Math.max(0.25, Math.min(4, onScreen)))));
    const parts: unknown[] = [skip, this.fontsReady, this.imagesReady, scale, area.width, area.height];
    const collect = (k: DesignNode, depth: number) => {
      parts.push(k);
      for (const p of k.fills) if (p.type === 'image' && this.hints && isAdvanced(p.adjust)) { const image = this.imageFor(p.imageId); parts.push(image && this.softOf(p, k, image)?.image, this.baked.get(`${k.id}:${p.id}`)?.image); }
      for (const p of k.fills) if (p.type === 'pattern' && p.sourceFrameId && doc.nodes[p.sourceFrameId] && depth < 3) collect(doc.nodes[p.sourceFrameId], depth + 1);
      for (const child of childrenOf(doc.nodes, k.id)) collect(child, depth);
    };
    collect(n, 0);
    const old = this.bent.get(key);
    if (old && old.signature.length === parts.length && old.signature.every((v, i) => v === parts[i])) return old;
    const image = this.snapshot(area, scale, (sc) => this.drawNode(sc, doc, draw, [1, 0, 0, 1, 0, 0], null, skip));
    if (!image) return null;
    old?.image.delete();
    const made = { signature: parts, image, box: area, scale };
    this.bent.set(key, made);
    return made;
  }

  /** Grain over what is on the canvas already, and nowhere else. */
  private drawGrain(c: Canvas, area: Rect, e: TextureEffect): void {
    const { ck } = this;
    const tile = this.noiseTile(e.mono, e.amount);
    if (!tile) return;
    const s = Math.max(1, Math.min(16, e.size));
    const shader = tile.makeShaderOptions(ck.TileMode.Repeat, ck.TileMode.Repeat, ck.FilterMode.Nearest, ck.MipmapMode.None, [s, 0, 0, 0, s, 0, 0, 0, 1]);
    const paint = new ck.Paint();
    paint.setShader(shader);
    paint.setAlphaf(e.opacity);
    paint.setBlendMode(ck.BlendMode.SrcATop);
    c.drawRect(ck.XYWHRect(area.x, area.y, area.width, area.height), paint);
    paint.delete();
    shader.delete();
  }

  /** Keeps what is in the current layer only where the blur has this strength: between two steps on either side. */
  private keepStep(c: Canvas, n: DesignNode, p: ProgressiveBlur, area: Rect, stops: [number, number][]): void {
    const { ck } = this;
    const [x1, y1, x2, y2] = progressiveLine(n, p);
    const shader = ck.Shader.MakeLinearGradient([x1, y1], [x2, y2], stops.map(([, a]) => ck.Color4f(0, 0, 0, a)), stops.map(([t]) => t), ck.TileMode.Clamp);
    const paint = new ck.Paint();
    paint.setShader(shader);
    paint.setBlendMode(ck.BlendMode.DstIn);
    c.drawRect(ck.XYWHRect(area.x, area.y, area.width, area.height), paint);
    paint.delete();
    shader.delete();
  }

  /** Blur that grows across the layer: a few even blurs that fade into each other. */
  private drawSoft(c: Canvas, doc: DesignDocument, n: DesignNode, e: BlurEffect & { progressive: ProgressiveBlur }, skip: string | null): void {
    const { ck } = this;
    const sharp: DesignNode = { ...flatten(n), warp: n.warp, effects: n.effects.filter((k) => k !== e) };
    const box = visualBox(doc.nodes, sharp);
    const room = e.blur * 1.5 + 2;
    const area = { x: box.x - room, y: box.y - room, width: box.width + room * 2, height: box.height + room * 2 };
    const own = this.flatPicture(c, doc, n, `${n.id}:soft`, area, sharp, skip);
    if (!own) return;
    const last = SOFT_STEPS - 1;
    c.saveLayer();
    for (let i = 0; i <= last; i++) {
      const add = new ck.Paint();
      add.setBlendMode(ck.BlendMode.Plus);
      c.saveLayer(add);
      const paint = new ck.Paint();
      const sigma = (e.blur / 2) * (i / last);
      const filter = sigma > 0 ? ck.ImageFilter.MakeBlur(sigma, sigma, ck.TileMode.Decal, null) : null;
      if (filter) paint.setImageFilter(filter);
      c.drawImageRectOptions(own.image, ck.LTRBRect(0, 0, own.image.width(), own.image.height()), ck.XYWHRect(area.x, area.y, area.width, area.height), ck.FilterMode.Linear, ck.MipmapMode.None, paint);
      this.keepStep(c, n, e.progressive, area, [...(i > 0 ? [[(i - 1) / last, 0] as [number, number]] : []), [i / last, 1], ...(i < last ? [[(i + 1) / last, 0] as [number, number]] : [])]);
      c.restore();
      filter?.delete();
      paint.delete();
      add.delete();
    }
    c.restore();
  }

  private drawSoftBackdrop(c: Canvas, n: DesignNode, path: Path, e: BlurEffect & { progressive: ProgressiveBlur }): void {
    const { ck } = this;
    const last = SOFT_STEPS - 1;
    c.save();
    c.clipPath(path, ck.ClipOp.Intersect, true);
    for (let i = 1; i <= last; i++) {
      // Each step blurs what the one before left, so together they add up to the whole.
      const sigma = (e.blur / 2) * Math.sqrt((i * i - (i - 1) * (i - 1)) / (last * last));
      const filter = ck.ImageFilter.MakeBlur(sigma, sigma, ck.TileMode.Clamp, null);
      c.saveLayer(undefined, undefined, filter);
      this.keepStep(c, n, e.progressive, { x: 0, y: 0, width: n.width, height: n.height }, [[(i - 1) / last, 0], [i / last, 1]]);
      c.restore();
      filter.delete();
    }
    c.restore();
  }

  /** Draws the layer flat into a picture, and that picture on a bent grid. */
  private drawBent(c: Canvas, doc: DesignDocument, n: DesignNode, skip: string | null): void {
    const { ck } = this;
    const box = visualBox(doc.nodes, { ...n, warp: undefined, effects: [] });
    // Empty room around it keeps the bent edges smooth, and slanted letters whole.
    const room = 2 + (n.type === 'text' ? n.textStyle!.fontSize * 0.35 : 0);
    const own = this.flatPicture(c, doc, n, `${n.id}:bent`, { x: box.x - room, y: box.y - room, width: box.width + room * 2, height: box.height + room * 2 }, flatten(n), skip);
    if (!own) return;
    const mesh = warpMesh(n, own.box);
    const toPicture = (v: number, i: number) => (i % 2 ? (v - own.box.y) * own.scale : (v - own.box.x) * own.scale);
    const vertices = ck.MakeVertices(ck.VertexMode.Triangles, mesh.positions, mesh.from.map(toPicture), null, mesh.indices);
    const shader = own.image.makeShaderOptions(ck.TileMode.Decal, ck.TileMode.Decal, ck.FilterMode.Linear, ck.MipmapMode.None);
    const paint = new ck.Paint();
    paint.setAntiAlias(true);
    paint.setShader(shader);
    c.drawVertices(vertices, ck.BlendMode.Src, paint);
    paint.delete();
    shader.delete();
    vertices.delete();
  }

  /** A see-through picture of part of a design. */
  private snapshot(area: Rect, scale: number, draw: (c: Canvas) => void): SkImage | null {
    const { ck } = this;
    const surface = ck.MakeSurface(Math.max(1, Math.ceil(area.width * scale)), Math.max(1, Math.ceil(area.height * scale)));
    if (!surface) return null;
    try {
      const c = surface.getCanvas();
      c.clear(ck.TRANSPARENT);
      c.scale(scale, scale);
      c.translate(-area.x, -area.y);
      draw(c);
      surface.flush();
      return surface.makeImageSnapshot();
    } finally {
      surface.delete();
    }
  }

  /** Draws layers back to front, with the masks and clips between them. */
  private drawList(c: Canvas, doc: DesignDocument, list: DesignNode[], parent: Matrix, view: Rect | null, skip: string | null): void {
    if (isPlainList(list)) {
      for (const n of list) this.drawNode(c, doc, n, parent, view, skip);
      return;
    }
    const { ck } = this;
    for (const run of runsOf(list)) {
      if (run.kind === 'plain') { this.drawNode(c, doc, run.node, parent, view, skip); continue; }
      if (run.kind === 'mask') {
        const [first] = run.masks;
        c.saveLayer();
        this.drawList(c, doc, run.content, parent, view, skip);
        const keep = new ck.Paint();
        keep.setBlendMode(first.maskInvert ? ck.BlendMode.DstOut : ck.BlendMode.DstIn);
        const light = first.maskMode === 'luminance' ? ck.ColorFilter.MakeLuma() : null;
        if (light) keep.setColorFilter(light);
        c.saveLayer(keep);
        for (const m of run.masks) this.drawNode(c, doc, m, parent, null, null);
        c.restore();
        c.restore();
        light?.delete();
        keep.delete();
        continue;
      }
      const { base, clipped } = run;
      if (!base.visible || base.opacity <= 0) continue;
      // Shadows belong under the group; what is clipped only shows on the layer itself.
      const casts = base.effects.some((e) => e.visible && e.type === 'drop-shadow');
      if (casts) this.drawNode(c, doc, base, parent, view, skip);
      const whole = new ck.Paint();
      whole.setAlphaf(base.opacity);
      whole.setBlendMode(blendOf(ck, base.blendMode));
      c.saveLayer(whole);
      whole.delete();
      const bare = { ...base, opacity: 1, blendMode: 'normal' as const, ...(casts ? { effects: base.effects.filter((e) => e.type !== 'drop-shadow') } : {}) };
      this.drawNode(c, doc, bare, parent, view, skip);
      let spilled = false;
      for (const n of clipped) {
        if (n.blendMode === 'normal') {
          const on = new ck.Paint();
          on.setBlendMode(ck.BlendMode.SrcATop);
          c.saveLayer(on);
          on.delete();
          this.drawNode(c, doc, n, parent, view, skip);
          c.restore();
        } else {
          // Mixing modes also draw outside the base, so that is cut away afterwards.
          this.drawNode(c, doc, n, parent, view, skip);
          spilled = true;
        }
      }
      if (spilled) {
        const keep = new ck.Paint();
        keep.setBlendMode(ck.BlendMode.DstIn);
        c.saveLayer(keep);
        keep.delete();
        this.drawNode(c, doc, bare, parent, null, null);
        c.restore();
      }
      c.restore();
    }
  }

  private proof: { effect: NonNullable<ReturnType<CanvasKit['RuntimeEffect']['Make']>>; table: SkImage } | null | undefined;
  /** Swaps every color that was drawn for what the printed one looks like. Until the profile is here, nothing happens. */
  drawProof(surface: Surface): void {
    const { ck } = this;
    if (this.proof === undefined) {
      this.proof = null;
      void printProfile().then((profile) => {
        const effect = ck.RuntimeEffect.Make(PROOF_SHADER);
        const n = PROOF_STEPS;
        const table = effect && ck.MakeImage({ width: n * n, height: n, alphaType: ck.AlphaType.Opaque, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB }, proofTable(profile), n * n * 4);
        if (effect && table) { this.proof = { effect, table }; this.onAssets('image'); }
      }).catch(() => { this.proof = undefined; });
    }
    if (!this.proof) return;
    const image = surface.makeImageSnapshot();
    const { Clamp } = ck.TileMode;
    const source = image.makeShaderOptions(Clamp, Clamp, ck.FilterMode.Nearest, ck.MipmapMode.None);
    const table = this.proof.table.makeShaderOptions(Clamp, Clamp, ck.FilterMode.Linear, ck.MipmapMode.None);
    const shader = this.proof.effect.makeShaderWithChildren([], [source, table]);
    const paint = new ck.Paint();
    paint.setShader(shader);
    paint.setBlendMode(ck.BlendMode.Src);
    const c = surface.getCanvas();
    c.save();
    c.drawRect(ck.LTRBRect(0, 0, image.width(), image.height()), paint);
    c.restore();
    for (const x of [paint, shader, table, source, image]) x.delete();
  }

  drawPage(c: Canvas, doc: DesignDocument, pageId: string, camera: Camera, width: number, height: number, dpr: number, skip: string | null, crop: string | null = null): void {
    const page = doc.pages[pageId];
    c.clear(this.ck.Color4f(...rgb(page?.background ?? '#E7E5E1'), 1));
    c.save();
    const s = camera.zoom * dpr;
    c.scale(s, s);
    c.translate(-camera.x, -camera.y);
    const view = { x: camera.x, y: camera.y, width: width / camera.zoom, height: height / camera.zoom };
    const { hints } = this;
    this.hints = true;
    this.drawList(c, doc, childrenOf(doc.nodes, pageId), [1, 0, 0, 1, 0, 0], view, skip);
    this.hints = hints;
    if (crop && doc.nodes[crop]) this.drawCropped(c, doc, doc.nodes[crop]);
    c.restore();
  }

  /** While cropping: the whole picture, faint, with the part that stays on top of everything. */
  private drawCropped(c: Canvas, doc: DesignDocument, n: DesignNode): void {
    const paint = imageOf(n);
    if (!paint) return;
    const parent = worldMatrix(doc.nodes, n.parentId);
    c.save();
    c.concat(toMat3(parent));
    c.save();
    c.concat(toMat3(localMatrix(n)));
    this.cropping = true;
    try { this.drawImage(c, { ...paint, opacity: paint.opacity * 0.35 }, n); } finally { this.cropping = false; }
    c.restore();
    this.drawNode(c, doc, n, parent, null, null);
    c.restore();
  }

  /** Frees cached text and shapes of layers that are gone. */
  sweep(doc: DesignDocument): void {
    for (const [id, t] of this.texts) if (!doc.nodes[id]) { freeText(t.layout); this.texts.delete(id); }
    for (const [id, p] of this.paths) if (!doc.nodes[id.split(':')[0]]) { p.path.delete(); this.paths.delete(id); }
    this.lenses.sweep((id) => !!doc.nodes[id]);
    for (const [key, b] of this.baked) if (!doc.nodes[key.split(':')[0]]) { b.image?.delete(); this.baked.delete(key); }
    for (const [key, b] of this.bent) {
      const [id, use] = key.split(':');
      const n = doc.nodes[id];
      if (n && (use !== 'bent' || n.warp) && (use !== 'soft' || progressiveBlur(n, 'layer-blur'))) continue;
      b.image.delete();
      this.bent.delete(key);
    }
  }

  // ---------------------------------------------------------------- export

  /** The part of the page an export of this layer covers: a frame is exactly its box, the rest includes shadows. */
  exportBounds(doc: DesignDocument, id: string): Rect {
    const n = doc.nodes[id];
    const plain = n.type === 'frame' && !n.warp;
    const b = plain ? worldBounds(doc.nodes, id) : transformRect(worldMatrix(doc.nodes, id), visualBox(doc.nodes, n));
    if (plain) return b;
    const x = Math.floor(b.x + 0.001);
    const y = Math.floor(b.y + 0.001);
    return { x, y, width: Math.ceil(b.x + b.width - x - 0.002), height: Math.ceil(b.y + b.height - y - 0.002) };
  }

  /** Pictures of the layers a kind of file can't describe, in the space they have to be placed in. */
  private pictures(doc: DesignDocument, jobs: PictureJob[]): Map<string, { image: SkImage; box: Rect }> {
    const out = new Map<string, { image: SkImage; box: Rect }>();
    for (const job of jobs) {
      if (out.has(job.key)) continue;
      const nodes = job.ids.map((id) => doc.nodes[id]);
      const [n] = nodes;
      let box: Rect;
      let draw: (c: Canvas) => void;
      if (job.kind === 'run') {
        const parts = nodes.filter((k) => k.visible).map((k) => transformRect(localMatrix(k), visualBox(doc.nodes, k)));
        box = parts.reduce((a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x), height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y) }));
        draw = (c) => this.drawList(c, doc, nodes, [1, 0, 0, 1, 0, 0], null, null);
      } else {
        const bare = job.kind === 'self';
        const inside = bare && hasChildren(n) && childrenOf(doc.nodes, n.id).length > 0;
        const one = {
          ...flatten(n), warp: n.warp, effects: job.effects ? n.effects : [],
          // A frame's stroke lies over its content, so the file draws that itself.
          ...(inside ? { strokes: [] } : {}),
        };
        box = visualBox(doc.nodes, one, bare);
        draw = (c) => {
          this.bare = bare ? n.id : null;
          try { this.drawNode(c, doc, one, [1, 0, 0, 1, 0, 0], null, null); } finally { this.bare = null; }
        };
      }
      const room = n.type === 'text' ? Math.ceil(n.textStyle!.fontSize * 0.35) : 0;
      const area = { x: Math.floor(box.x) - room, y: Math.floor(box.y) - room, width: Math.ceil(box.width) + 1 + room * 2, height: Math.ceil(box.height) + 1 + room * 2 };
      const image = this.snapshot(area, Math.min(2, 4096 / Math.max(area.width, area.height)), draw);
      if (image) out.set(job.key, { image, box: area });
    }
    return out;
  }

  private pictureUrls(doc: DesignDocument, id: string, targets: ExportTarget[]): Map<string, { href: string } & Rect> {
    const out = new Map<string, { href: string } & Rect>();
    for (const [key, { image, box }] of this.pictures(doc, targets.flatMap((t) => pictureJobs(doc, id, t)))) {
      const bytes = image.encodeToBytes(this.ck.ImageFormat.PNG, 100);
      image.delete();
      if (bytes) out.set(key, { href: `data:image/png;base64,${toBase64(bytes)}`, ...box });
    }
    return out;
  }

  /** Where each line of a text layer sits, for formats that can't wrap text themselves. */
  private linesOf = (n: DesignNode): TextLine[] => {
    const laid = this.textFor(n);
    const top = this.textTop(n, laid.height);
    return laid.blocks.flatMap(({ p, node, x, y, start, mark }) => {
      const text = applyTextCase(node.text ?? '', node.textStyle?.textCase);
      const metrics = p.getLineMetrics();
      // Skia paints on these rounded baselines, which can be most of a pixel away from the ones in the metrics.
      const shaped = p.getShapedLines();
      return metrics.map((l, i) => ({
        text: text.slice(l.startIndex, l.endExcludingWhitespaces), start: start + l.startIndex, x: x + l.left,
        baseline: top + y + (shaped.length === metrics.length ? shaped[i].baseline : l.baseline), ...(mark ? { mark } : {}),
      }));
    }).filter((l) => l.text);
  };

  /** The outlines of a text layer in its own space, one entry per color. Null when a font can't be read. */
  async outlineText(n: DesignNode, doc?: DesignDocument): Promise<{ color?: string; paths: VectorPath[] }[] | null> {
    const curve = doc && isOnPath(n) ? resolveTextPathInLocalSpace(doc.nodes, n) : null;
    if (curve) return this.outlineCurve(n, curve);
    const pieces = piecesOf(n);
    for (let i = 0; i < 100 && pieces.some((p) => { const s = styleWith(n.textStyle!, p.look); this.familyFor(s); return this.fonts.get(aliasOf(s)) === 'loading'; }); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const { openGlyphs } = await import('./glyphs');
    const laid = this.textFor(n);
    const top = this.textTop(n, laid.height);
    const byColor = new Map<string, { color?: string; paths: VectorPath[] }>();
    for (const { p: paragraph, node, x, y } of laid.blocks) {
      const text = applyTextCase(node.text ?? '', node.textStyle?.textCase);
      const own = piecesOf(node);
      // Skia counts bytes here, strings count UTF-16 units.
      const unitAt: number[] = [];
      const encoder = new TextEncoder();
      for (let i = 0; i < text.length;) {
        const ch = String.fromCodePoint(text.codePointAt(i)!);
        for (let k = encoder.encode(ch).length; k > 0; k--) unitAt.push(i);
        i += ch.length;
      }
      // Use these positions as they are: Skia really paints on the rounded baseline, not the one in the line metrics.
      const lines = paragraph.getShapedLines().flatMap((l) => l.runs.map((r) => ({
        size: r.size, glyphs: Array.from(r.glyphs), positions: Array.from(r.positions), offsets: Array.from(r.offsets),
      })));
      for (const run of lines) {
        for (let i = 0; i < run.glyphs.length; i++) {
          const unit = unitAt[run.offsets[i]];
          if (unit === undefined) continue;
          const look = own.find((q) => unit >= q.start && unit < q.end)?.look ?? {};
          const style = styleWith(node.textStyle!, look);
          const outline = await openGlyphs(style, text.codePointAt(unit)!, run.glyphs[i], this.scriptFiles);
          if (!outline) return null;
          const key = look.color ?? '';
          const entry = byColor.get(key) ?? { color: look.color, paths: [] };
          byColor.set(key, entry);
          const k = run.size / outline.unitsPerEm;
          entry.paths.push(...transformPaths(outline.paths, [k, 0, 0, -k, x + run.positions[i * 2], run.positions[i * 2 + 1] + top + y]));
        }
      }
    }
    return [...byColor.values()].filter((e) => e.paths.length);
  }

  /** Letters along a path, each one turned into place just like on the canvas. */
  private async outlineCurve(n: DesignNode, path: VectorPath): Promise<{ color?: string; paths: VectorPath[] }[] | null> {
    const chars = splitGraphemes(applyTextCase(n.text ?? '', n.textStyle!.textCase).replace(/\r?\n/g, ' '));
    const poly = buildPathPolyline(path);
    if (!chars.length || poly.totalLength <= 1e-3) return null;
    const letters = chars.map((text, i) => {
      const node: DesignNode = { ...n, id: `${n.id}:curve${i}`, text, runs: undefined, textResize: 'auto-width', textPath: undefined, textStyle: plainStyle(n.textStyle!) };
      const { p } = this.textFor(node).blocks[0];
      const raw = p.getMaxIntrinsicWidth();
      return { node, base: p.getAlphabeticBaseline() + this.textTop({ ...node, height: p.getHeight() }, p.getHeight()), width: text.trim() ? Math.max(0.5, raw) : Math.max(raw, n.textStyle!.fontSize * 0.28) };
    });
    const placed = layoutCharsOnPath(poly, letters.map((l) => l.width), n.textStyle!.letterSpacing, n.textPath!);
    const paths: VectorPath[] = [];
    for (const [i, l] of letters.entries()) {
      const at = placed[i];
      if (!at?.visible || !l.node.text!.trim()) continue;
      const cos = Math.cos(at.angle);
      const sin = Math.sin(at.angle);
      const shapes = await this.outlineText({ ...l.node, height: this.textFor(l.node).height });
      if (!shapes) return null;
      const m = multiply([cos, sin, -sin, cos, at.x, at.y], [1, 0, 0, 1, -l.width / 2, -l.base]);
      for (const s of shapes) paths.push(...transformPaths(s.paths, m));
    }
    for (const l of letters) { const t = this.texts.get(l.node.id); if (t) freeText(t.layout); this.texts.delete(l.node.id); }
    return paths.length ? [{ paths }] : null;
  }

  async exportCode(doc: DesignDocument, id: string, kind: 'page' | 'brief'): Promise<string> {
    doc = expandRepeats(doc);
    const code = toCode(doc, id, await this.svgHelp(doc, id, ['svg', 'code']));
    return kind === 'page' ? toPage(doc, id, code) : toBrief(doc, id, code);
  }

  async exportSvg(doc: DesignDocument, id: string, shapes = false): Promise<Blob> {
    doc = expandRepeats(doc);
    const help = await this.svgHelp(doc, id, ['svg']);
    if (shapes) {
      const letters = new Map<string, { color?: string; paths: VectorPath[] }[]>();
      for (const n of [doc.nodes[id], ...descendantsOf(doc, id)]) {
        const found = n.type === 'text' && n.visible ? await this.outlineText(n, doc).catch(() => null) : null;
        if (found) letters.set(n.id, found);
      }
      help.letters = (nodeId) => letters.get(nodeId) ?? null;
    }
    return new Blob([toSvg(doc, id, this.exportBounds(doc, id), help)], { type: 'image/svg+xml' });
  }

  private async svgHelp(doc: DesignDocument, id: string, targets: ExportTarget[]): Promise<SvgHelp> {
    await this.ready(doc);
    const drawn = await this.withPhotos(doc, [id], 2, async () => this.pictureUrls(doc, id, targets));
    const pictures = new Map<string, string>();
    for (const image of Object.values(doc.images)) {
      if (!Object.values(doc.nodes).some((n) => n.fills.some((p) => p.type === 'image' && p.imageId === image.id))) continue;
      const blob = await this.loadImage(image.id).catch(() => null);
      if (blob) pictures.set(image.id, await toDataUrl(blob));
    }
    return {
      lines: this.linesOf, imageBox,
      picture: (key) => drawn.get(key) ?? null,
      image: (imageId) => (pictures.has(imageId) ? { href: pictures.get(imageId)!, width: doc.images[imageId].width, height: doc.images[imageId].height } : null),
    };
  }

  /** Exports selected layers to PDF: true Vector PDF by default (with bleed, crop marks & optional DeviceCMYK), plus raster fallback. */
  async exportPdf(doc: DesignDocument, ids: string[], opts?: { mode?: 'vector' | 'raster' } & PdfPrintOptions): Promise<Blob> {
    doc = expandRepeats(doc);
    await this.ready(doc);
    return await this.withPhotos(doc, ids, 3, () => this.makePdf(doc, ids, opts));
  }

  private async makePdf(doc: DesignDocument, ids: string[], opts?: { mode?: 'vector' | 'raster' } & PdfPrintOptions): Promise<Blob> {
    const printOpts: PdfPrintOptions = {
      bleedMm: opts?.bleedMm ?? 0,
      cropMarks: Boolean(opts?.cropMarks),
      colorSpace: opts?.colorSpace ?? 'rgb',
      profile: opts?.colorSpace === 'cmyk' ? await printProfile() : undefined,
    };
    const { profile } = printOpts;
    if (opts?.mode === 'raster') {
      const pages: PdfPage[] = [];
      for (const id of ids) {
        const pt = ptPerPx(doc.nodes[id]);
        const bleedPx = (((printOpts.bleedMm ?? 0) / 25.4) * 72) / pt;
        const b = this.exportBounds(doc, id);
        const capW = b.width + bleedPx * 2;
        const capH = b.height + bleedPx * 2;
        const scale = Math.min(3, MAX_PDF_SIDE / Math.max(capW, capH));
        const picture = await this.exportNode(doc, id, scale, profile ? 'png' : 'jpg', bleedPx);
        const inks = profile && await inksOf(picture, profile);
        pages.push({
          jpeg: inks ? new Uint8Array() : new Uint8Array(await picture.arrayBuffer()), ...(inks ? { inks: inks.inks } : {}), width: b.width * pt, height: b.height * pt,
          pixelWidth: Math.max(1, Math.round(capW * scale)), pixelHeight: Math.max(1, Math.round(capH * scale)),
        });
      }
      return new Blob([writePdf(pages, printOpts)], { type: 'application/pdf' });
    }

    // Vector PDF mode: collect individual JPEG image XObjects + any raw TrueType fonts
    const imageMap = new Map<string, VectorPdfImage>();
    for (const image of Object.values(doc.images)) {
      if (!Object.values(doc.nodes).some((n) => n.fills.some((p) => p.type === 'image' && p.imageId === image.id))) continue;
      const blob = await this.loadImage(image.id).catch(() => null);
      if (!blob) continue;
      try {
        const inks = profile && await inksOf(blob, profile, 3000);
        if (inks) { imageMap.set(image.id, { jpeg: new Uint8Array(), ...inks }); continue; }
        const jpg = blob.type === 'image/jpeg' ? blob : await reencode(blob, 'jpg');
        imageMap.set(image.id, {
          jpeg: new Uint8Array(await jpg.arrayBuffer()),
          pixelWidth: Math.max(1, image.width),
          pixelHeight: Math.max(1, image.height),
        });
      } catch {
        // Skip unencodable image cleanly
      }
    }

    const drawn = new Map<string, PdfPicture>();
    const letters = new Map<string, { color?: string; paths: VectorPath[] }[]>();
    for (const id of ids) {
      if (pageIsPicture(doc, id)) {
        const box = this.exportBounds(doc, id);
        const image = this.snapshot(box, Math.min(3, 4096 / Math.max(box.width, box.height)), (c) => {
          const parent = worldMatrix(doc.nodes, doc.nodes[id].parentId);
          c.concat(toMat3(parent));
          this.drawNode(c, doc, { ...doc.nodes[id], visible: true }, parent, null, null);
        });
        const picture = image && await packPicture(this.ck, image, box, profile);
        if (picture) drawn.set(`${id} page`, picture);
        continue;
      }
      for (const [key, { image, box }] of this.pictures(doc, pictureJobs(doc, id, 'pdf'))) {
        const picture = await packPicture(this.ck, image, box, profile);
        if (picture) drawn.set(`${id} ${key}`, picture);
      }
      for (const n of [doc.nodes[id], ...descendantsOf(doc, id)]) {
        if (n.type !== 'text' || !n.visible || letters.has(n.id)) continue;
        const shapes = await this.outlineText(n, doc).catch(() => null);
        if (shapes) letters.set(n.id, shapes);
      }
    }

    const fontMap = new Map<string, VectorPdfFont>();
    for (const n of ids.flatMap((id) => [doc.nodes[id], ...descendantsOf(doc, id)])) {
      if (n.type !== 'text' || !n.textStyle || letters.has(n.id)) continue;
      const s = n.textStyle;
      const key = `${s.fontFamily}|${s.fontWeight}|${s.italic ? 1 : 0}`;
      if (fontMap.has(key)) continue;
      const faces = await fetchFontFaces(s.fontFamily, s.italic && hasItalic(s.fontFamily), s.fontWeight).catch(() => []);
      const firstBytes = faces[0] ? new Uint8Array(faces[0].bytes) : undefined;
      const isTtf = Boolean(
        firstBytes && firstBytes.length >= 12 && (
          (firstBytes[0] === 0x00 && firstBytes[1] === 0x01 && firstBytes[2] === 0x00 && firstBytes[3] === 0x00) ||
          (firstBytes[0] === 0x74 && firstBytes[1] === 0x72 && firstBytes[2] === 0x75 && firstBytes[3] === 0x65)
        ),
      );
      fontMap.set(key, {
        key,
        family: s.fontFamily,
        weight: s.fontWeight,
        italic: s.italic,
        ...(isTtf && firstBytes ? { ttfBytes: firstBytes } : {}),
      });
    }

    const pages = ids.map((id) => ({ doc, id, bounds: this.exportBounds(doc, id) }));
    const bytes = writeVectorPdf(pages, {
      lines: this.linesOf,
      imageBox,
      picture: (page, key) => drawn.get(`${page} ${key}`) ?? null,
      letters: (_page, nodeId) => letters.get(nodeId) ?? null,
      image: (imageId) => imageMap.get(imageId) ?? null,
      font: (family, weight, italic) => fontMap.get(`${family}|${weight}|${italic ? 1 : 0}`) ?? null,
      booleanOutline: (d, node) => {
        const p = this.booleanPath(d, node);
        if (!p) return null;
        const out = { paths: fromPathText(p.toSVGString()), evenOdd: p.getFillType() === this.ck.FillType.EvenOdd };
        p.delete();
        return out;
      },
    }, printOpts);
    return new Blob([bytes], { type: 'application/pdf' });
  }

  async exportNode(doc: DesignDocument, id: string, scale: number, format: PictureFormat, extraBleedPx = 0): Promise<Blob> {
    await this.ready(doc);
    return await this.withPhotos(doc, [id], scale, () => this.drawFile(doc, id, scale, format, extraBleedPx));
  }

  private async drawFile(doc: DesignDocument, id: string, scale: number, format: PictureFormat, extraBleedPx: number): Promise<Blob> {
    const { ck } = this;
    const rawB = this.exportBounds(doc, id);
    const b = extraBleedPx > 0
      ? { x: rawB.x - extraBleedPx, y: rawB.y - extraBleedPx, width: rawB.width + extraBleedPx * 2, height: rawB.height + extraBleedPx * 2 }
      : rawB;
    const width = Math.max(1, Math.round(b.width * scale));
    const height = Math.max(1, Math.round(b.height * scale));
    if (Math.max(width, height) > MAX_EXPORT_SIDE || width * height > MAX_EXPORT_PIXELS) throw new Error('export-too-large');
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

/** The layer on its own, straight, at 0,0 and without anything that depends on what's around it. */
const flatten = (n: DesignNode): DesignNode => ({
  ...n, x: 0, y: 0, rotation: 0, skewX: undefined, skewY: undefined, opacity: 1, blendMode: 'normal', visible: true, warp: undefined, effects: [], mask: undefined, clipBelow: undefined,
});

const hasPictures = (doc: DesignDocument, n: DesignNode): boolean =>
  n.fills.some((p) => p.visible && (p.type === 'image' || p.type === 'pattern' || p.type === 'noise')) || childrenOf(doc.nodes, n.id).some((k) => hasPictures(doc, k));

const descendantsOf = (doc: DesignDocument, id: string): DesignNode[] =>
  childrenOf(doc.nodes, id).flatMap((k) => [k, ...descendantsOf(doc, k.id)]);

/** A picture as PDF wants it: colors and see-through apart, both packed. Frees the picture. */
const deflate = async (bytes: Uint8Array<ArrayBuffer>) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

/** Ink amounts, each pixel as the difference to the one left of it, which packs far smaller. */
async function packInks(px: Uint8Array, width: number, profile: PrintProfile): Promise<Uint8Array> {
  const inks = pixelsToCmyk(profile, px, 1);
  for (let row = 0; row < inks.length; row += width * 4) for (let i = row + width * 4 - 1; i >= row + 4; i--) inks[i] = (inks[i] - inks[i - 4]) & 255;
  return await deflate(inks);
}

/** A picture file in ink amounts, no longer than `most` on its longest side. See-through parts are kept apart. */
async function inksOf(blob: Blob, profile: PrintProfile, most = Infinity): Promise<{ inks: Uint8Array; alpha?: Uint8Array; pixelWidth: number; pixelHeight: number } | null> {
  const bitmap = await createImageBitmap(blob);
  const k = Math.min(1, most / Math.max(bitmap.width, bitmap.height));
  const [width, height] = [Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k))];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const px = new Uint8Array(c.getImageData(0, 0, width, height).data.buffer);
  const alpha = new Uint8Array(width * height);
  let clear = false;
  for (let i = 0; i < alpha.length; i++) { alpha[i] = px[i * 4 + 3]; if (alpha[i] < 255) clear = true; }
  return { inks: await packInks(px, width, profile), ...(clear ? { alpha: await deflate(alpha) } : {}), pixelWidth: width, pixelHeight: height };
}

async function packPicture(ck: CanvasKit, image: SkImage, box: Rect, profile?: PrintProfile): Promise<PdfPicture | null> {
  const width = image.width();
  const height = image.height();
  const px = image.readPixels(0, 0, { width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB }) as Uint8Array | null;
  image.delete();
  if (!px) return null;
  const rgb = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < alpha.length; i++) {
    rgb[j++] = px[i * 4];
    rgb[j++] = px[i * 4 + 1];
    rgb[j++] = px[i * 4 + 2];
    alpha[i] = px[i * 4 + 3];
  }
  if (profile) return { rgb: await packInks(px, width, profile), inks: true, alpha: await deflate(alpha), pixelWidth: width, pixelHeight: height, box };
  return { rgb: await deflate(rgb), alpha: await deflate(alpha), pixelWidth: width, pixelHeight: height, box };
}

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

const toDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

/** Looks a color up in the strip of squares that `proofTable` makes, between the two nearest squares. */
const PROOF_SHADER = `
uniform shader img;
uniform shader table;
half4 main(float2 p) {
  half4 c = img.eval(p);
  float3 v = clamp(float3(c.rgb), float3(0.0), float3(1.0)) * 31.0;
  float b = min(floor(v.b), 30.0);
  half3 near = table.eval(float2(b * 32.0 + v.r + 0.5, v.g + 0.5)).rgb;
  half3 far = table.eval(float2((b + 1.0) * 32.0 + v.r + 0.5, v.g + 0.5)).rgb;
  return half4(mix(near, far, half(v.b - b)), c.a);
}`;

/** Photo filters, in the order a photo editor does them: light, then color, then the edges. */
const PHOTO_START = `
uniform shader img;
uniform float2 px;
uniform float2 size;
uniform float2 flipped;
uniform float exposure; uniform float contrast; uniform float saturation;
uniform float highlights; uniform float shadows; uniform float vibrance;
uniform float temperature; uniform float tint;
uniform float hueCos; uniform float hueSin;
uniform float sharpen; uniform float vignette; uniform float mapAmount;
uniform float3 mapDark; uniform float3 mapMid; uniform float3 mapLight;
uniform float toned;
uniform float dots; uniform float dotSize; uniform float dotAngle; uniform float pixel;
uniform float3 ink; uniform float3 paper;
uniform float bokeh; uniform float focus; uniform float softPixel;
uniform shader soft;
uniform shader plain;
uniform shader tones;
const float3 LUMA = float3(0.2126, 0.7152, 0.0722);

`;
const PHOTO_LOOK = `
// The blur itself is made beforehand. Where it hardly blurs, the picture itself is sharper.
float4 lens(float2 p) {
  float2 q = (p / size - 0.5) * 2.0;
  float r = bokeh * (focus > 0.0 ? smoothstep(focus, focus + 0.45, length(q)) : 1.0);
  return mix(float4(img.eval(p)), float4(soft.eval(p)), smoothstep(0.3, max(1.2, softPixel * 1.5), r));
}

float4 look(float2 p) {
  float4 c = bokeh > 0.0 ? lens(p) : float4(img.eval(p));
  if (sharpen > 0.0) {
    float4 around = float4(img.eval(p + float2(px.x, 0.0))) + float4(img.eval(p - float2(px.x, 0.0))) + float4(img.eval(p + float2(0.0, px.y))) + float4(img.eval(p - float2(0.0, px.y)));
    c.rgb = clamp(c.rgb + (c.rgb - around.rgb * 0.25) * sharpen * 2.5, float3(0.0), float3(c.a));
  }
  float a = c.a;
  float3 v = a > 0.0 ? c.rgb / a : c.rgb;
  v = v * exp2(exposure);
  v += float3(temperature * 0.13 + tint * 0.06, -tint * 0.1, -temperature * 0.13 + tint * 0.06);
  v = (v - 0.5) * (1.0 + contrast) + 0.5;
  float l = clamp(dot(v, LUMA), 0.0, 1.0);
  v += highlights * 0.35 * smoothstep(0.4, 1.0, l) + shadows * 0.35 * (1.0 - smoothstep(0.0, 0.6, l));
  l = dot(v, LUMA);
  float spread = clamp(max(v.r, max(v.g, v.b)) - min(v.r, min(v.g, v.b)), 0.0, 1.0);
  v = mix(float3(l), v, (1.0 + vibrance * (1.0 - spread)) * (1.0 + saturation));
  if (hueSin != 0.0 || hueCos < 1.0) {
    v = float3(
      dot(v, float3(0.213 + hueCos * 0.787 - hueSin * 0.213, 0.715 - hueCos * 0.715 - hueSin * 0.715, 0.072 - hueCos * 0.072 + hueSin * 0.928)),
      dot(v, float3(0.213 - hueCos * 0.213 + hueSin * 0.143, 0.715 + hueCos * 0.285 + hueSin * 0.140, 0.072 - hueCos * 0.072 - hueSin * 0.283)),
      dot(v, float3(0.213 - hueCos * 0.213 - hueSin * 0.787, 0.715 - hueCos * 0.715 + hueSin * 0.715, 0.072 + hueCos * 0.928 + hueSin * 0.072)));
  }
  if (toned > 0.0) {
    float3 at = clamp(v, float3(0.0), float3(1.0)) * 255.0 + 0.5;
    v = float3(float(tones.eval(float2(at.r, 0.5)).r), float(tones.eval(float2(at.g, 0.5)).g), float(tones.eval(float2(at.b, 0.5)).b));
  }
  if (mapAmount > 0.0) {
    float t = clamp(dot(v, LUMA), 0.0, 1.0);
    float3 g = t < 0.5 ? mix(mapDark, mapMid, t * 2.0) : mix(mapMid, mapLight, t * 2.0 - 1.0);
    v = mix(v, g, mapAmount);
  }
  float edge = smoothstep(0.35, 1.0, length(p / size - 0.5) * 1.4142);
  v = vignette > 0.0 ? v * (1.0 - vignette * edge) : mix(v, float3(1.0), -vignette * edge);
  return float4(clamp(v, float3(0.0), float3(1.0)), a);
}

`;
/** When the filters are done already, only the dots are left. */
const PHOTO_DONE = `
float4 look(float2 p) { float4 c = float4(plain.eval(p)); return float4(c.a > 0.0 ? c.rgb / c.a : c.rgb, c.a); }
`;
const PHOTO_DOTS = `
// How much ink a screen of dots puts at p. Dots grow until they run into each other.
float2 turned(float2 p, float t) { return float2(p.x * cos(t) + p.y * sin(t), p.y * cos(t) - p.x * sin(t)); }
float2 cellOf(float2 p, float t) { return turned((floor(turned(p, t) / dotSize) + 0.5) * dotSize, -t); }
float spot(float2 p, float2 cell, float amount) {
  float r = dotSize * 0.7072 * sqrt(clamp(amount, 0.0, 1.0));
  return amount < 0.004 ? 0.0 : 1.0 - smoothstep(r - pixel, r + pixel, length(p - cell));
}
half4 main(float2 p) {
  if (dots < 0.5) { float4 v = look(p); return half4(half3(v.rgb * v.a), half(v.a)); }
  if (dots < 1.5) {
    float2 cell = cellOf(p, dotAngle);
    float4 v = look(cell);
    // The neighbours reach into this cell once dots are bigger than it.
    float on = 0.0;
    float2 right = turned(float2(dotSize, 0.0), -dotAngle);
    float2 down = turned(float2(0.0, dotSize), -dotAngle);
    for (int i = 0; i < 9; i++) {
      float2 n = cell + right * (mod(float(i), 3.0) - 1.0) + down * (floor(float(i) / 3.0) - 1.0);
      on = max(on, spot(p, n, 1.0 - dot(look(n).rgb, LUMA)));
    }
    return half4(half3(mix(paper, ink, on) * v.a), half(v.a));
  }
  if (dots < 2.5) {
    float2 q = turned(p, dotAngle);
    float mid = (floor(q.y / dotSize) + 0.5) * dotSize;
    float4 v = look(turned(float2(q.x, mid), -dotAngle));
    float half_ = dotSize * 0.5 * (1.0 - dot(v.rgb, LUMA));
    float on = half_ < 0.02 * dotSize ? 0.0 : 1.0 - smoothstep(half_ - pixel, half_ + pixel, abs(q.y - mid));
    return half4(half3(mix(paper, ink, on) * v.a), half(v.a));
  }
  float a = float(img.eval(p).a);
  float3 out_ = paper;
  float4 angles = float4(0.2618, 1.3090, 0.0, 0.7854) + dotAngle;
  for (int i = 0; i < 4; i++) {
    float t = i == 0 ? angles.x : i == 1 ? angles.y : i == 2 ? angles.z : angles.w;
    float2 cell = cellOf(p, t);
    float3 v = look(cell).rgb;
    float black = 1.0 - max(v.r, max(v.g, v.b));
    float3 cmy = (1.0 - v - black) / max(1.0 - black, 0.001);
    float amount = i == 0 ? cmy.r : i == 1 ? cmy.g : i == 2 ? cmy.b : black;
    float3 plate = i == 0 ? float3(0.0, 0.62, 0.89) : i == 1 ? float3(0.9, 0.0, 0.49) : i == 2 ? float3(1.0, 0.93, 0.0) : float3(0.11, 0.11, 0.12);
    out_ *= mix(float3(1.0), plate, spot(p, cell, amount));
  }
  return half4(half3(out_ * a), half(a));
}`;
const PHOTO_SHADER = PHOTO_START + PHOTO_LOOK + PHOTO_DOTS;
const DOTS_SHADER = PHOTO_START + PHOTO_DONE + PHOTO_DOTS;

/** How many even blurs a growing one is made of. */
const SOFT_STEPS = 6;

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
    difference: b.Difference, exclusion: b.Exclusion, hue: b.Hue, saturation: b.Saturation, color: b.Color, luminosity: b.Luminosity,
    'plus-lighter': b.Plus,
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
    // Some browsers imitate a graphics card with the processor, which is just as slow at filters.
    const gl = this.context && (this.canvas.getContext('webgl2') ?? this.canvas.getContext('webgl')) as WebGLRenderingContext | null;
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    this.engine.slow = this.software || (!!info && /swiftshader|llvmpipe|softpipe|basic render/i.test(String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL))));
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

  /** With `proof` the picture is shown in the colors that print can make. */
  draw(paint: (c: Canvas) => void, proof = false): void {
    if (this.lost) return;
    const { ck } = this.engine;
    if (!this.surface) {
      const { width, height } = this.canvas;
      if (this.context) {
        const useP3 = supportsDisplayP3() && ck.ColorSpace?.DISPLAY_P3;
        this.surface = (useP3 ? ck.MakeOnScreenGLSurface(this.context, width, height, ck.ColorSpace.DISPLAY_P3) : null)
          ?? ck.MakeOnScreenGLSurface(this.context, width, height, ck.ColorSpace.SRGB);
      } else if (this.software) this.surface = ck.MakeSWCanvasSurface(this.canvas);
    }
    if (!this.surface) return;
    paint(this.surface.getCanvas());
    if (proof) this.engine.drawProof(this.surface);
    this.surface.flush();
  }

  dispose(): void {
    this.release();
    if (this.gl) this.engine.ck.deleteContext(this.gl);
  }
}
